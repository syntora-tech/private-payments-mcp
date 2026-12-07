import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { PaymentsService, type PrivateWallet } from '../src/payments.ts';
import { parsePolicy } from '../src/policy.ts';
import type { Receipt } from '../src/receipt.ts';

const HOSTING = 'Ho5ting111111111111111111111111111111111111';
const DATA = 'DataAp1111111111111111111111111111111111111';
const STRANGER = 'Str4nger111111111111111111111111111111111111';

const policy = parsePolicy({
  asset: { symbol: 'dUSD', decimals: 6 },
  approvalAbove: '500',
  maxPerPayment: '2000',
  maxPerDay: '3000',
  payees: { [HOSTING]: 'Hosting provider', [DATA]: 'Market data API' },
});

class FakeWallet implements PrivateWallet {
  readonly address = 'Agent11111111111111111111111111111111111111';
  paid: { recipient: string; units: bigint; reference: string }[] = [];
  fail = false;
  constructor(public units: bigint) {}
  async balance() {
    return this.units;
  }
  async pay(input: { recipient: string; units: bigint; reference: string }) {
    if (this.fail) throw new Error('prover unavailable');
    this.paid.push(input);
    this.units -= input.units;
    const receipt = { v: 1, network: 'devnet', signature: `sig-${input.reference}` } as unknown as Receipt;
    return { signature: `sig-${input.reference}`, receipt };
  }
}

let dir: string;
let wallet: FakeWallet;
let service: PaymentsService;
let clock = 1_800_000_000;

async function invoice(id: string, recipient: string, amount: string) {
  await writeFile(join(dir, 'inbox', `${id}.json`), JSON.stringify({ id, vendor: 'Vendor', recipient, amount, due: '2026-12-31' }));
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'apm-'));
  await mkdir(join(dir, 'inbox'));
  wallet = new FakeWallet(5_000_000_000n);
  service = new PaymentsService({
    policy,
    wallet,
    inboxDir: join(dir, 'inbox'),
    ledgerPath: join(dir, 'ledger.json'),
    explorerTx: (s) => `https://explorer/${s}`,
    verifyLink: (r) => `https://verify/#${r.signature}`,
    now: () => clock,
  });
});

describe('payments service', () => {
  it('pays a small invoice from an allowlisted vendor and keeps a receipt', async () => {
    await invoice('INV-1', HOSTING, '240.00');
    const r = await service.payInvoice('INV-1');
    expect(r).toMatchObject({ status: 'sent', vendor: 'Hosting provider', amount: '240.00 dUSD', signature: 'sig-INV-1' });
    expect(wallet.paid).toEqual([{ recipient: HOSTING, units: 240_000_000n, reference: 'INV-1' }]);
    expect(await service.getReceipt('INV-1')).toMatchObject({ verifyLink: 'https://verify/#sig-INV-1' });
    expect((await service.listInvoices())[0]!.status).toBe('sent');
  });

  it('never pays the same invoice twice', async () => {
    await invoice('INV-1', HOSTING, '240.00');
    await service.payInvoice('INV-1');
    expect(await service.payInvoice('INV-1')).toMatchObject({ status: 'denied' });
    expect(wallet.paid).toHaveLength(1);
  });

  it('holds a large invoice until a human approves it, then pays it', async () => {
    await invoice('INV-2', DATA, '1250.00');
    expect(await service.payInvoice('INV-2')).toMatchObject({ status: 'pending_approval' });
    expect(await service.payInvoice('INV-2')).toMatchObject({ status: 'pending_approval' });
    expect(wallet.paid).toHaveLength(0);
    await service.approve('INV-2');
    expect(await service.payInvoice('INV-2')).toMatchObject({ status: 'sent', amount: '1,250.00 dUSD' });
    expect(await service.payInvoice('INV-2')).toMatchObject({ status: 'denied' });
    expect(wallet.paid).toHaveLength(1);
  });

  it('refuses a vendor outside the allowlist and unknown invoices', async () => {
    await invoice('INV-3', STRANGER, '90.00');
    expect(await service.payInvoice('INV-3')).toMatchObject({ status: 'denied', reason: 'recipient is not on the payee allowlist' });
    expect(await service.payInvoice('NOPE')).toMatchObject({ status: 'denied' });
    expect(wallet.paid).toHaveLength(0);
  });

  it('re-approves when the invoice changes after approval', async () => {
    await invoice('INV-2', DATA, '1250.00');
    await service.payInvoice('INV-2');
    await service.approve('INV-2');
    await invoice('INV-2', DATA, '1900.00');
    expect(await service.payInvoice('INV-2')).toMatchObject({ status: 'denied' });
    expect(wallet.paid).toHaveLength(0);
  });

  it('enforces the daily cap across payments, including approved ones', async () => {
    for (const [id, amount] of [['A', '500'], ['B', '500'], ['C', '500'], ['D', '500'], ['E', '500'], ['F', '500']] as const) {
      await invoice(id, HOSTING, amount);
      expect((await service.payInvoice(id)).status).toBe('sent');
    }
    await invoice('G', HOSTING, '0.01');
    expect(await service.payInvoice('G')).toMatchObject({ status: 'denied', reason: 'amount would exceed the 24 h cap' });
    clock += 24 * 3600;
    expect((await service.payInvoice('G')).status).toBe('sent');
  });

  it('records a failed send and allows a retry', async () => {
    await invoice('INV-1', HOSTING, '240.00');
    wallet.fail = true;
    expect(await service.payInvoice('INV-1')).toMatchObject({ status: 'failed', reason: 'prover unavailable' });
    wallet.fail = false;
    expect((await service.payInvoice('INV-1')).status).toBe('sent');
  });

  it('serialises concurrent calls so the cap cannot be raced', async () => {
    for (const id of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) await invoice(id, HOSTING, '500');
    const results = await Promise.all(['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((id) => service.payInvoice(id)));
    expect(results.filter((r) => r.status === 'sent')).toHaveLength(6);
    expect(wallet.paid).toHaveLength(6);
  });

  it('reports balance and what was sent in the last 24 h', async () => {
    await invoice('INV-1', HOSTING, '240.00');
    await service.payInvoice('INV-1');
    expect(await service.balance()).toMatchObject({ privateBalance: '4,760.00 dUSD', sentLast24h: '240.00 dUSD', dailyCap: '3,000.00 dUSD' });
  });
});

describe('inbox', () => {
  it('lists malformed invoice files as invalid and never pays them', async () => {
    await writeFile(join(dir, 'inbox', 'bad.json'), JSON.stringify({ id: 'BAD', vendor: 'x', recipient: 'not-an-address', amount: '1', due: '2026-12-31' }));
    const list = await service.listInvoices();
    expect(list).toEqual([expect.objectContaining({ file: 'bad.json', status: 'invalid' })]);
    expect(await service.payInvoice('BAD')).toMatchObject({ status: 'denied', reason: 'no such invoice in the inbox' });
  });
});
