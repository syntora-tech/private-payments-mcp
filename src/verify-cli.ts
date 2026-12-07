import { readFile } from 'node:fs/promises';
import { createSprClient, initializePoseidon } from '@heliuslabs/spr';
import { loadConfig } from './config.ts';
import { decodeReceipt } from './receipt.ts';
import { fetchAndVerify } from './verify.ts';

const arg = process.argv[2];
if (!arg) {
  console.error('usage: pnpm verify <receipt.json | base64url receipt | verify link>');
  process.exit(64);
}
const text = arg.includes('#r=') ? arg.slice(arg.indexOf('#r=') + 3) : arg.endsWith('.json') ? await readFile(arg, 'utf8') : arg;
const receipt = decodeReceipt(text);
await initializePoseidon();
const client = await createSprClient(loadConfig().clientConfig);
const result = await fetchAndVerify(client, receipt);
console.log(`receipt ${receipt.claim.reference} (unverified label), tx ${receipt.signature}`);
for (const c of result.checks) console.log(`  ${c.ok ? 'ok  ' : 'FAIL'} ${c.label} – ${c.detail}`);
console.log(result.ok ? '\nVERIFIED' : '\nNOT VERIFIED');
process.exitCode = result.ok ? 0 : 1;
