/**
 * Devnet run of the agent flow: starts the real MCP server over stdio, runs the
 * scripted session (operator approval through the real `pnpm approve` CLI),
 * then checks the result from the outside:
 *   - the INV-101 receipt verifies against the chain on its own;
 *   - each vendor's wallet decrypts exactly its amount with its own keys;
 *   - the receipt opens nothing but that one payment.
 * Writes docs/agent-transcript.md, docs/devnet-run.md and docs/sample-receipt.json.
 */
import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createSprClient, initializePoseidon } from '@heliuslabs/spr';
import { atSlot } from '@heliuslabs/spr/client';
import { AssetRegistry, decryptToBalances } from '@heliuslabs/spr/transaction';
import { formatUnits } from './amount.ts';
import { explorerAddress, explorerTx, loadConfig } from './config.ts';
import { loadOrCreateShielded } from './keys.ts';
import { Ledger } from './payments.ts';
import { loadRuntime } from './runtime.ts';
import { scriptedSession, transcript } from './session.ts';
import { assetIdOf, fetchAndVerify } from './verify.ts';

const run = promisify(execFile);
const rt = await loadRuntime();
const setup = JSON.parse(await readFile(join('out', 'devnet', 'setup.json'), 'utf8')) as {
  agent: string;
  mint: string;
  vendors: Record<string, string>;
  steps: { step: string; signature: string; explorer: string }[];
};

const transport = new StdioClientTransport({ command: 'pnpm', args: ['-s', 'exec', 'tsx', 'src/server.ts'], stderr: 'inherit' });
const client = new Client({ name: 'scripted-agent', version: '0.1.0' });
await client.connect(transport);
const steps = await scriptedSession(client, async (id) => (await run('pnpm', ['-s', 'exec', 'tsx', 'src/approve.ts', id])).stdout.trim());
await client.close();

const ledger = await new Ledger(join(rt.home, 'ledger.json')).all();
const sent = ledger.filter((e) => e.status === 'sent');
const fmt = (u: string | bigint) => `${formatUnits(BigInt(u), rt.asset.decimals)} ${rt.asset.symbol}`;

// Independent checks, outside the server process.
const config = loadConfig();
await initializePoseidon();
const spr = await createSprClient(config.clientConfig);
const assets = new AssetRegistry();
assets.insert((await assetIdOf(spr, rt.asset.mint))!, rt.asset.mint);
const checks: string[] = [];
const vendorKeys: Record<string, string> = { [setup.vendors['hosting']!]: 'hosting.json', [setup.vendors['data']!]: 'data-api.json' };
for (const e of sent) {
  const vendor = await loadOrCreateShielded(join('.keys', 'devnet', 'vendors', vendorKeys[e.recipient]!));
  const txs = (await spr.getShieldedTransactionsBySignature(e.signature! as never, atSlot(0n))).transactions.map((t) => t.transaction);
  const seen = (await decryptToBalances({ keypair: vendor, registry: assets, transactions: txs })).balance(rt.asset.mint).amount;
  checks.push(`${e.invoiceId}: vendor wallet decrypts ${fmt(seen)} with its own keys (invoice ${fmt(e.units)}) – ${seen === BigInt(e.units) ? 'ok' : 'MISMATCH'}`);
  if (e.receipt) {
    const v = await fetchAndVerify(spr, e.receipt);
    checks.push(`${e.invoiceId}: receipt ${v.ok ? 'VERIFIED' : 'NOT VERIFIED'} (${v.checks.filter((c) => c.ok).length}/${v.checks.length} checks)`);
  }
}

const first = sent.find((e) => e.invoiceId === 'INV-101');
if (first?.receipt) await writeFile(join('docs', 'sample-receipt.json'), JSON.stringify(first.receipt, null, 2) + '\n');
await writeFile(join('docs', 'agent-transcript.md'), `# Agent session on devnet\n\nTool calls and the server's answers, verbatim. Receipts are shortened here because they carry a viewing key; the INV-101 receipt is published in full in [sample-receipt.json](sample-receipt.json).\n\n${transcript(steps)}`);

const rows = [
  ...setup.steps.map((s) => `| ${s.step} | [\`${s.signature.slice(0, 8)}…\`](${s.explorer}) | public |`),
  ...ledger.flatMap((e) => {
    const out: string[] = [];
    if (e.splitSignature) out.push(`| ${e.invoiceId}: cut an exact note (self-transfer) | [\`${e.splitSignature.slice(0, 8)}…\`](${explorerTx(e.splitSignature, 'devnet')}) | agent → agent, amounts encrypted |`);
    if (e.signature) out.push(`| ${e.invoiceId}: pay ${e.vendor} | [\`${e.signature.slice(0, 8)}…\`](${explorerTx(e.signature, 'devnet')}) | agent → vendor, asset and amount encrypted |`);
    else out.push(`| ${e.invoiceId}: ${e.status.replace('_', ' ')} | – | no transaction (${e.reason ?? ''}) |`);
    return out;
  }),
];
await writeFile(
  join('docs', 'devnet-run.md'),
  `# Devnet run\n\nAgent wallet [\`${setup.agent}\`](${explorerAddress(setup.agent, 'devnet')}), test token ${rt.asset.symbol} [\`${setup.mint}\`](${explorerAddress(setup.mint, 'devnet')}).\n\n| Step | Transaction | Explorer shows |\n| --- | --- | --- |\n${rows.join('\n')}\n\n## Checks from outside the server\n\n${checks.map((c) => `- ${c}`).join('\n')}\n\nSent in total: ${fmt(sent.reduce((s, e) => s + BigInt(e.units), 0n))}.\n`,
);
console.log(checks.join('\n'));
console.log('\nwrote docs/agent-transcript.md, docs/devnet-run.md, docs/sample-receipt.json');
if (checks.some((c) => c.includes('MISMATCH') || c.includes('NOT VERIFIED'))) process.exitCode = 1;
