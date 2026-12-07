import { mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { formatUnits, parseUnits } from './amount.ts';
import { decide, type PaymentStatus, type Policy } from './policy.ts';
import type { Receipt } from './receipt.ts';

/** What the agent is allowed to pay: invoices that arrived in the inbox, never free-form amounts. */
export const invoiceSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9._-]{1,40}$/),
  vendor: z.string().min(1).max(80),
  recipient: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/, 'Solana address'),
  amount: z.string(),
  due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  memo: z.string().max(200).default(''),
});
export type Invoice = z.infer<typeof invoiceSchema>;

async function readInvoice(path: string): Promise<Invoice | { error: string }> {
  try {
    const r = invoiceSchema.safeParse(JSON.parse(await readFile(path, 'utf8')));
    return r.success ? r.data : { error: r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export interface LedgerEntry {
  readonly invoiceId: string;
  readonly vendor: string;
  readonly recipient: string;
  readonly units: string;
  readonly status: PaymentStatus;
  readonly reason?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly signature?: string;
  readonly splitSignature?: string;
  readonly receipt?: Receipt;
}

export interface PaidTransfer {
  readonly signature: string;
  /** Present when the wallet first had to cut an exact note out of a larger one. */
  readonly splitSignature?: string;
  readonly receipt?: Receipt;
  /** Set when the payment landed but something after it (indexing, receipt) did not. */
  readonly warning?: string;
}

/** The private wallet as the service sees it; the devnet implementation lives in wallet.ts. */
export interface PrivateWallet {
  readonly address: string;
  balance(): Promise<bigint>;
  pay(input: { recipient: string; units: bigint; reference: string }): Promise<PaidTransfer>;
}

export interface ServiceOptions {
  readonly policy: Policy;
  readonly wallet: PrivateWallet;
  readonly inboxDir: string;
  readonly ledgerPath: string;
  readonly explorerTx: (signature: string) => string;
  readonly verifyLink: (receipt: Receipt) => string;
  readonly now?: () => number;
}

export type PayResult =
  | { status: 'sent'; invoiceId: string; amount: string; vendor: string; signature: string; explorer: string; note: string }
  | { status: 'pending_approval'; invoiceId: string; amount: string; vendor: string; reason: string; note: string }
  | { status: 'denied' | 'failed'; invoiceId: string; reason: string };

export class Ledger {
  constructor(private readonly path: string) {}

  async all(): Promise<LedgerEntry[]> {
    try {
      return JSON.parse(await readFile(this.path, 'utf8')) as LedgerEntry[];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
  }

  async upsert(entry: LedgerEntry): Promise<void> {
    const entries = (await this.all()).filter((e) => !(e.invoiceId === entry.invoiceId && isOpen(e.status)));
    entries.push(entry);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.tmp`;
    await writeFile(tmp, JSON.stringify(entries, null, 2) + '\n');
    await rename(tmp, this.path);
  }

  async latest(invoiceId: string): Promise<LedgerEntry | undefined> {
    return (await this.all()).filter((e) => e.invoiceId === invoiceId).at(-1);
  }
}

/** Open entries are replaced as the payment moves on; denied and failed attempts stay as history. */
const isOpen = (s: PaymentStatus) => s === 'pending_approval' || s === 'approved';

export class PaymentsService {
  readonly ledger: Ledger;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly o: ServiceOptions) {
    this.ledger = new Ledger(o.ledgerPath);
  }

  private now(): number {
    return this.o.now ? this.o.now() : Math.floor(Date.now() / 1000);
  }

  private fmt(units: bigint): string {
    return `${formatUnits(units, this.o.policy.decimals)} ${this.o.policy.symbol}`;
  }

  /** One payment at a time, so two tool calls cannot both pass the daily cap. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(fn, fn);
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async invoices(): Promise<Invoice[]> {
    let files: string[];
    try {
      files = (await readdir(this.o.inboxDir)).filter((f) => f.endsWith('.json')).sort();
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const parsed = await Promise.all(files.map(async (f) => readInvoice(join(this.o.inboxDir, f))));
    return parsed.filter((p): p is Invoice => !('error' in p));
  }

  /** Files in the inbox that are not valid invoices; listed so a human can see them, never payable. */
  async rejectedInvoices(): Promise<{ file: string; error: string }[]> {
    let files: string[];
    try {
      files = (await readdir(this.o.inboxDir)).filter((f) => f.endsWith('.json')).sort();
    } catch {
      return [];
    }
    const out: { file: string; error: string }[] = [];
    for (const f of files) {
      const p = await readInvoice(join(this.o.inboxDir, f));
      if ('error' in p) out.push({ file: f, error: p.error });
    }
    return out;
  }

  async listInvoices() {
    const ledger = await this.ledger.all();
    const invalid = (await this.rejectedInvoices()).map((r) => ({ file: r.file, status: 'invalid' as const, error: r.error }));
    const valid = (await this.invoices()).map((inv) => {
      const last = ledger.filter((e) => e.invoiceId === inv.id).at(-1);
      return {
        id: inv.id,
        vendor: inv.vendor,
        recipient: inv.recipient,
        amount: `${inv.amount} ${this.o.policy.symbol}`,
        due: inv.due,
        memo: inv.memo,
        status: last?.status ?? 'unpaid',
      };
    });
    return [...valid, ...invalid];
  }

  async balance() {
    const now = this.now();
    const spent = (await this.ledger.all())
      .filter((e) => e.status === 'sent' && now - e.updatedAt < 24 * 3600)
      .reduce((s, e) => s + BigInt(e.units), 0n);
    return {
      wallet: this.o.wallet.address,
      privateBalance: this.fmt(await this.o.wallet.balance()),
      sentLast24h: this.fmt(spent),
      dailyCap: this.fmt(this.o.policy.maxPerDay),
      autoApproveUpTo: this.fmt(this.o.policy.approvalAbove),
    };
  }

  payInvoice(invoiceId: string): Promise<PayResult> {
    return this.serial(() => this.#pay(invoiceId));
  }

  async #pay(invoiceId: string): Promise<PayResult> {
    const invoice = (await this.invoices()).find((i) => i.id === invoiceId);
    if (!invoice) return { status: 'denied', invoiceId, reason: 'no such invoice in the inbox' };
    const units = parseUnits(invoice.amount, this.o.policy.decimals);
    const amount = this.fmt(units);
    const vendor = this.o.policy.payees.get(invoice.recipient) ?? invoice.vendor;
    const all = await this.ledger.all();
    const previous = all.filter((e) => e.invoiceId === invoiceId).at(-1);
    const approved = previous?.status === 'approved';
    // The approved entry itself must not count as a duplicate of the payment it approves.
    const history = all
      .filter((e) => !(approved && e === previous))
      .map((e) => ({ invoiceId: e.invoiceId, units: BigInt(e.units), status: e.status, at: e.updatedAt }));
    const now = this.now();
    const base = { invoiceId, vendor, recipient: invoice.recipient, units: units.toString(), createdAt: previous?.createdAt ?? now };

    if (previous?.status === 'pending_approval') {
      return { status: 'pending_approval', invoiceId, amount, vendor, reason: previous.reason ?? 'awaiting approval', note: 'A human has not approved it yet.' };
    }
    if (approved && previous && (previous.units !== base.units || previous.recipient !== base.recipient)) {
      return { status: 'denied', invoiceId, reason: 'invoice changed after it was approved; it needs a new approval' };
    }

    const decision = decide({ invoiceId, recipient: invoice.recipient, units }, history, this.o.policy, now, approved);
    if (decision.outcome === 'deny') {
      await this.ledger.upsert({ ...base, status: 'denied', reason: decision.reason, updatedAt: now });
      return { status: 'denied', invoiceId, reason: decision.reason };
    }
    if (decision.outcome === 'needs_approval') {
      await this.ledger.upsert({ ...base, status: 'pending_approval', reason: decision.reason, updatedAt: now });
      return {
        status: 'pending_approval',
        invoiceId,
        amount,
        vendor,
        reason: decision.reason,
        note: `Ask your operator to run: pnpm approve ${invoiceId}. Then call pay_invoice again.`,
      };
    }

    try {
      const paid = await this.o.wallet.pay({ recipient: invoice.recipient, units, reference: invoiceId });
      await this.ledger.upsert({
        ...base,
        status: 'sent',
        updatedAt: this.now(),
        signature: paid.signature,
        ...(paid.splitSignature ? { splitSignature: paid.splitSignature } : {}),
        ...(paid.receipt ? { receipt: paid.receipt } : {}),
        ...(paid.warning ? { reason: paid.warning } : {}),
      });
      return {
        status: 'sent',
        invoiceId,
        amount,
        vendor,
        signature: paid.signature,
        explorer: this.o.explorerTx(paid.signature),
        note: paid.warning ?? 'Amount and asset are encrypted on-chain. Use get_receipt to give the vendor a proof of this payment only.',
      };
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      await this.ledger.upsert({ ...base, status: 'failed', reason, updatedAt: this.now() });
      return { status: 'failed', invoiceId, reason };
    }
  }

  async paymentStatus(invoiceId: string) {
    const e = await this.ledger.latest(invoiceId);
    if (!e) return { invoiceId, status: 'unpaid' as const };
    return {
      invoiceId,
      status: e.status,
      vendor: e.vendor,
      amount: this.fmt(BigInt(e.units)),
      ...(e.reason ? { reason: e.reason } : {}),
      ...(e.signature ? { signature: e.signature, explorer: this.o.explorerTx(e.signature) } : {}),
    };
  }

  async getReceipt(invoiceId: string) {
    const e = await this.ledger.latest(invoiceId);
    if (!e?.receipt) return { invoiceId, error: 'no receipt: the invoice has not been paid' };
    return {
      invoiceId,
      receipt: e.receipt,
      verifyLink: this.o.verifyLink(e.receipt),
      note: 'The receipt opens this one payment only. Share it with the vendor or an auditor, not publicly.',
    };
  }

  /** Human-only: not exposed as an MCP tool. */
  async approve(invoiceId: string): Promise<LedgerEntry> {
    return this.serial(async () => {
      const e = await this.ledger.latest(invoiceId);
      if (e?.status !== 'pending_approval') throw new Error(`${invoiceId} is not awaiting approval (status: ${e?.status ?? 'unpaid'})`);
      const next: LedgerEntry = { ...e, status: 'approved', reason: 'approved by operator', updatedAt: this.now() };
      await this.ledger.upsert(next);
      return next;
    });
  }
}
