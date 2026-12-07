/**
 * The human side of the policy: `pnpm approve` lists payments waiting for
 * approval, `pnpm approve <invoiceId>` approves one. The agent has no tool for
 * this; it can only call pay_invoice again afterwards.
 */
import { Ledger } from './payments.ts';
import { formatUnits } from './amount.ts';
import { createService, loadRuntime } from './runtime.ts';
import { join } from 'node:path';

const rt = await loadRuntime();
const id = process.argv[2];
const fmt = (u: string) => `${formatUnits(BigInt(u), rt.policy.decimals)} ${rt.policy.symbol}`;

if (!id) {
  const pending = (await new Ledger(join(rt.home, 'ledger.json')).all()).filter((e) => e.status === 'pending_approval');
  if (pending.length === 0) console.log('Nothing is waiting for approval.');
  for (const e of pending) console.log(`${e.invoiceId}  ${fmt(e.units)} to ${e.vendor} (${e.recipient})  – ${e.reason}`);
} else {
  // Approval never touches the wallet, so a stub is enough here.
  const service = createService(rt, { address: '', balance: async () => 0n, pay: async () => { throw new Error('unreachable'); } });
  const e = await service.approve(id);
  console.log(`Approved ${e.invoiceId}: ${fmt(e.units)} to ${e.vendor}. The agent can now call pay_invoice again.`);
}
