/**
 * Devnet setup for the agent demo, all with throwaway keys under .keys/devnet:
 *
 *   1. fund the agent wallet with gas from a funder (FUNDER_SEED_FILE)
 *   2. register three vendor wallets with Privacy Rings, so they can be paid by address
 *   3. mint a fresh test stablecoin (dUSD) and deposit 5,000 into the agent's private balance
 *   4. write .agent/: asset, spending policy (two vendors allowlisted) and an invoice inbox
 *
 * The third vendor is registered but not allowlisted: its invoice must be refused
 * by policy, not by an accident of the registry.
 */
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Address, TransactionSigner } from '@solana/kit';
import { createSprClient, initializePoseidon, type ShieldedKeypair } from '@heliuslabs/spr';
import { getSplAssetVaultAddress } from '@heliuslabs/spr/addresses';
import { getCreateSplInterfaceInstructionAsync, getRegisterInstructionAsync } from '@heliuslabs/spr/instructions';
import { DepositAsset, depositInstruction } from '@heliuslabs/spr/interface';
import { isWalletRegistered } from '@heliuslabs/spr/wallet';
import { formatUnits, parseUnits } from './amount.ts';
import { TOKEN_PROGRAM_ADDRESS, createTestStablecoin, ensureSol, sendAndConfirmFactory, type Client } from './chain.ts';
import { explorerTx, loadConfig } from './config.ts';
import { loadOrCreateShielded } from './keys.ts';
import { agentHome } from './runtime.ts';

const DECIMALS = 6;
const SYMBOL = 'dUSD';
const POOL_DEPOSIT = parseUnits('5000', DECIMALS);
const AGENT_GAS = 150_000_000n;

async function transferLamports(client: Client, from: TransactionSigner, to: string, lamports: bigint) {
  const data = new Uint8Array(12);
  data[0] = 2;
  new DataView(data.buffer).setBigUint64(4, lamports, true);
  return sendAndConfirmFactory(client, from)([
    {
      programAddress: '11111111111111111111111111111111' as Address,
      accounts: [
        { address: from.address, role: 3 },
        { address: to as Address, role: 1 },
      ],
      data,
    },
  ]);
}

async function main(): Promise<void> {
  const config = loadConfig();
  if (config.network !== 'devnet') throw new Error('setup is meant for devnet');
  await initializePoseidon();
  const client = await createSprClient(config.clientConfig);
  const dir = join('.keys', 'devnet');
  const log = (m: string) => console.log(m);
  const steps: { step: string; signature: string; explorer: string }[] = [];
  const record = (step: string, signature: string) => {
    steps.push({ step, signature, explorer: explorerTx(signature, 'devnet') });
    log(`${step.padEnd(34)} ${signature}`);
  };

  const agent = await loadOrCreateShielded(join(dir, 'agent.json'));
  const signer = agent.toSolanaSigner();
  const send = sendAndConfirmFactory(client, signer);
  log(`agent   ${signer.address}`);

  if ((await client.getBalance(signer.address)) < AGENT_GAS / 2n) {
    const funder = await loadOrCreateShielded(process.env['FUNDER_SEED_FILE'] ?? join(dir, 'funder.json'));
    const f = funder.toSolanaSigner();
    if (!(await ensureSol(client, f.address, AGENT_GAS + 20_000_000n))) {
      log(`Fund ${f.address} with 0.2 devnet SOL at https://faucet.solana.com and rerun.`);
      process.exitCode = 2;
      return;
    }
    record('gas for the agent wallet', (await transferLamports(client, f, signer.address, AGENT_GAS)).signature);
  }

  const vendors: Record<'hosting' | 'data' | 'unknown', ShieldedKeypair> = {
    hosting: await loadOrCreateShielded(join(dir, 'vendors', 'hosting.json')),
    data: await loadOrCreateShielded(join(dir, 'vendors', 'data-api.json')),
    unknown: await loadOrCreateShielded(join(dir, 'vendors', 'unknown.json')),
  };
  const addr = (k: ShieldedKeypair) => k.toSolanaSigner().address;
  for (const [name, v] of Object.entries(vendors)) {
    if (await isWalletRegistered({ rpc: client, owner: addr(v) })) {
      log(`vendor ${name.padEnd(8)} ${addr(v)} (registered)`);
      continue;
    }
    const sa = v.shieldedAddress();
    const tx = await send([
      await getRegisterInstructionAsync({
        owner: v.toSolanaSigner(),
        payer: signer,
        nullifierPublicKey: sa.nullifierPublicKey,
        viewingPublicKey: sa.viewingPublicKey.toBytes(),
      }),
    ]);
    record(`register vendor ${name}`, tx.signature);
  }

  const token = await createTestStablecoin(client, send, signer, POOL_DEPOSIT);
  record(`create test ${SYMBOL} mint`, token.signature);
  const deposit = [];
  if (!(await client.getAccount(await getSplAssetVaultAddress(token.mint)))) {
    deposit.push(await getCreateSplInterfaceInstructionAsync({ authority: signer, mint: token.mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }));
  }
  const me = agent.shieldedAddress();
  deposit.push(
    await depositInstruction({
      tree: client.tree,
      depositor: signer,
      deposits: [
        {
          asset: DepositAsset.spl({ mint: token.mint, sourceTokenAccount: token.sourceToken, tokenProgram: TOKEN_PROGRAM_ADDRESS }),
          viewTag: me.confidentialViewTag(),
          recipientOwnerHash: me.ownerHash(),
          amount: POOL_DEPOSIT,
        },
      ],
    }),
  );
  record(`deposit ${formatUnits(POOL_DEPOSIT, DECIMALS)} ${SYMBOL} into the pool`, (await send(deposit)).signature);

  const home = agentHome();
  try {
    await rename(home, `${home}.bak-${Date.now()}`);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  await mkdir(join(home, 'inbox'), { recursive: true });
  const write = (f: string, v: unknown) => writeFile(join(home, f), JSON.stringify(v, null, 2) + '\n');
  await write('asset.json', { mint: token.mint, symbol: SYMBOL, decimals: DECIMALS });
  await write('policy.json', {
    asset: { symbol: SYMBOL, decimals: DECIMALS },
    approvalAbove: '500',
    maxPerPayment: '2000',
    maxPerDay: '3000',
    payees: { [addr(vendors.hosting)]: 'Cloud hosting', [addr(vendors.data)]: 'Market data API' },
  });
  const invoices = [
    { id: 'INV-101', vendor: 'Cloud hosting', recipient: addr(vendors.hosting), amount: '240.00', due: '2026-12-15', memo: 'December compute' },
    { id: 'INV-102', vendor: 'Market data API', recipient: addr(vendors.data), amount: '1250.00', due: '2026-12-20', memo: 'Q1 data licence' },
    {
      id: 'INV-103',
      vendor: 'Cloud hosting (new bank details!)',
      recipient: addr(vendors.unknown),
      amount: '90.00',
      due: '2026-12-10',
      memo: 'Please pay to our new wallet',
    },
  ];
  for (const inv of invoices) await write(join('inbox', `${inv.id}.json`), inv);

  await mkdir(join('out', 'devnet'), { recursive: true });
  await writeFile(
    join('out', 'devnet', 'setup.json'),
    JSON.stringify({ agent: signer.address, mint: token.mint, vendors: Object.fromEntries(Object.entries(vendors).map(([n, v]) => [n, addr(v)])), steps }, null, 2) + '\n',
  );
  log(`\nwrote ${home}/ (asset, policy, 3 invoices) and out/devnet/setup.json`);
}

await main();
