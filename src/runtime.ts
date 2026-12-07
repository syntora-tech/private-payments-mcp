import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Address } from '@solana/kit';
import { z } from 'zod';
import { explorerTx } from './config.ts';
import { PaymentsService, type PrivateWallet } from './payments.ts';
import { parsePolicy, type Policy } from './policy.ts';
import { verifyLink } from './receipt.ts';

/**
 * Everything the server needs lives under AGENT_HOME (default `.agent`,
 * git-ignored): the asset, the spending policy, the invoice inbox and the
 * payment ledger. `pnpm setup:devnet` writes it.
 */
export const agentHome = () => process.env['AGENT_HOME']?.trim() || '.agent';

const assetSchema = z.object({ mint: z.string(), symbol: z.string(), decimals: z.number().int() });

export interface Runtime {
  readonly home: string;
  readonly asset: { mint: Address; symbol: string; decimals: number };
  readonly policy: Policy;
}

export async function loadRuntime(home = agentHome()): Promise<Runtime> {
  const read = async (f: string) => JSON.parse(await readFile(join(home, f), 'utf8')) as unknown;
  const asset = assetSchema.parse(await read('asset.json'));
  const policy = parsePolicy(await read('policy.json'));
  if (policy.symbol !== asset.symbol || policy.decimals !== asset.decimals) throw new Error('policy.json asset does not match asset.json');
  return { home, asset: { ...asset, mint: asset.mint as Address }, policy };
}

export function createService(rt: Runtime, wallet: PrivateWallet): PaymentsService {
  const verifyBase = process.env['VERIFY_BASE_URL']?.trim() || `http://localhost:${process.env['PORT'] ?? 8787}`;
  return new PaymentsService({
    policy: rt.policy,
    wallet,
    inboxDir: join(rt.home, 'inbox'),
    ledgerPath: join(rt.home, 'ledger.json'),
    explorerTx: (s) => explorerTx(s, 'devnet'),
    verifyLink: (r) => verifyLink(verifyBase, r),
  });
}
