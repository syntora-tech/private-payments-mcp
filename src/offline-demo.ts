/**
 * The whole agent flow with an in-memory wallet: no network, no keys. Shows the
 * policy at work (auto-pay, human approval, refusal) through the real MCP
 * server and client, over an in-memory transport.
 */
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { PaymentsService, type PrivateWallet } from './payments.ts';
import { parsePolicy } from './policy.ts';
import type { Receipt } from './receipt.ts';
import { buildServer } from './server.ts';
import { scriptedSession, transcript } from './session.ts';
import { readFile } from 'node:fs/promises';

const home = await mkdtemp(join(tmpdir(), 'agent-'));
await mkdir(join(home, 'inbox'));
const policyFile = JSON.parse(await readFile('examples/policy.example.json', 'utf8')) as { payees: Record<string, string> };
const policy = parsePolicy(policyFile);
for (const f of ['INV-101.json', 'INV-102.json', 'INV-103.json']) {
  await writeFile(join(home, 'inbox', f), await readFile(join('examples', 'inbox', f), 'utf8'));
}

let balance = 5_000_000_000n;
const wallet: PrivateWallet = {
  address: 'AgentWa11et1111111111111111111111111111111',
  balance: async () => balance,
  pay: async ({ units, reference }) => {
    balance -= units;
    const signature = `offline-${reference}`;
    return { signature, receipt: { v: 1, network: 'devnet', signature, txViewingKey: '00'.repeat(32), recipient: '', claim: { mint: '', amount: units.toString(), decimals: 6, symbol: 'dUSD', reference } } as Receipt };
  },
};
const service = new PaymentsService({
  policy,
  wallet,
  inboxDir: join(home, 'inbox'),
  ledgerPath: join(home, 'ledger.json'),
  explorerTx: (s) => `(offline) ${s}`,
  verifyLink: () => 'http://localhost:8787/#r=…',
});

const [a, b] = InMemoryTransport.createLinkedPair();
await buildServer(service).connect(a);
const client = new Client({ name: 'scripted-agent', version: '0.1.0' });
await client.connect(b);
const steps = await scriptedSession(client, async (id) => {
  const e = await service.approve(id);
  return `Approved ${e.invoiceId}`;
});
await client.close();
console.log(transcript(steps));

const statuses = steps.filter((s) => s.call.startsWith('pay_invoice')).map((s) => (s.result as { status: string }).status);
const expected = ['sent', 'pending_approval', 'denied', 'sent'];
if (JSON.stringify(statuses) !== JSON.stringify(expected)) {
  console.error(`unexpected outcomes ${statuses.join(', ')}`);
  process.exitCode = 1;
}
