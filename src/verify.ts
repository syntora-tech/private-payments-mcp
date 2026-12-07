import type { Address, Signature } from '@solana/kit';
import { SOL_MINT } from '@heliuslabs/spr';
import { getSplAssetRegistryAddress } from '@heliuslabs/spr/addresses';
import { decodeSplAssetRegistry } from '@heliuslabs/spr/interface';
import { SOL_ASSET_ID } from '@heliuslabs/spr/transaction';
import type { Client } from './chain.ts';
import { verifyDisclosure, type DisclosureResult } from './disclose.ts';
import type { Receipt } from './receipt.ts';

export async function assetIdOf(client: Client, mint: Address): Promise<bigint | undefined> {
  if (mint === SOL_MINT) return SOL_ASSET_ID;
  const account = await client.getAccount(await getSplAssetRegistryAddress(mint));
  return account ? decodeSplAssetRegistry(account.data).assetId : undefined;
}

/** Fetches what the receipt points at from Solana and the indexer, then checks it. */
export async function fetchAndVerify(client: Client, receipt: Receipt): Promise<DisclosureResult> {
  const signature = receipt.signature as Signature;
  const [statuses, indexed, assetIdOfMint] = await Promise.all([
    client.solanaRpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send(),
    client.getShieldedTransactionsBySignature(signature).catch(() => ({ transactions: [] })),
    assetIdOf(client, receipt.claim.mint as Address),
  ]);
  const status = statuses.value[0];
  return verifyDisclosure({
    receipt,
    transactions: indexed.transactions.map((t) => t.transaction),
    assetIdOfMint,
    chainStatus: status && !status.err ? (status.confirmationStatus ?? undefined) : undefined,
  });
}
