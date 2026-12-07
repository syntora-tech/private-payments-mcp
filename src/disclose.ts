import type { Address } from '@solana/kit';
import { ShieldedAddress } from '@heliuslabs/spr';
import { ViewingKey, X25519PublicKey } from '@heliuslabs/spr/keypair';
import { AssetRegistry } from '@heliuslabs/spr/transaction';
// The sender-side slot decryption is not re-exported from a public entry point
// in 0.9.0-alpha; the SDK's own wallet sync uses exactly these functions.
import {
  confidentialUtxo,
  decryptConfidentialAsSender,
  readOutputData,
  type IndexedShieldedTransaction,
} from '@heliuslabs/spr/internal';
import { EncryptedScheme } from '@heliuslabs/spr/transaction';
import { formatUnits } from './amount.ts';
import { fromHex, type Receipt } from './receipt.ts';

export type CheckId =
  | 'onchain'
  | 'key-matches-tx'
  | 'recipient-output'
  | 'commitment'
  | 'asset'
  | 'amount'
  | 'scope';

export interface Check {
  readonly id: CheckId;
  readonly ok: boolean;
  readonly label: string;
  readonly detail: string;
}

export interface DisclosureResult {
  readonly ok: boolean;
  readonly checks: readonly Check[];
  /** What the chain says, independent of the receipt's claim. */
  readonly disclosed?: {
    readonly amount: string;
    readonly amountFormatted: string;
    readonly assetId: string;
    readonly slotIndex: number;
    readonly otherOutputsRevealed: number;
  };
}

export interface DisclosureInput {
  readonly receipt: Receipt;
  /** Indexer response for `receipt.signature`. */
  readonly transactions: readonly IndexedShieldedTransaction[];
  /** Privacy Rings asset id registered for `receipt.claim.mint`. */
  readonly assetIdOfMint: bigint | undefined;
  /** Solana commitment status of the signature, `undefined` when not found. */
  readonly chainStatus: 'processed' | 'confirmed' | 'finalized' | undefined;
}

const isConfidential = (scheme: EncryptedScheme) =>
  scheme === EncryptedScheme.confidential || scheme === EncryptedScheme.ringConfidential;

/**
 * Pure check of one disclosure receipt against already-fetched chain data.
 *
 * Decryption alone proves nothing: whoever built the ciphertext chose what it
 * says. The decisive check is `commitment`: the decrypted (asset, amount,
 * blinding) re-hashed for the claimed recipient must equal the commitment the
 * shielded-pool program appended to its Merkle tree, which the transfer's ZK
 * proof bound to the spent inputs.
 */
export function verifyDisclosure(input: DisclosureInput): DisclosureResult {
  const { receipt } = input;
  const checks: Check[] = [];
  const push = (id: CheckId, ok: boolean, label: string, detail: string) => {
    checks.push({ id, ok, label, detail });
    return ok;
  };
  const done = (disclosed?: DisclosureResult['disclosed']): DisclosureResult => ({
    ok: checks.every((c) => c.ok),
    checks,
    ...(disclosed ? { disclosed } : {}),
  });

  const landed = input.chainStatus === 'confirmed' || input.chainStatus === 'finalized';
  push(
    'onchain',
    landed,
    'Transaction landed on Solana',
    landed ? `status: ${input.chainStatus}` : `status: ${input.chainStatus ?? 'not found'}`,
  );

  let txKey: ViewingKey;
  let recipient: ShieldedAddress;
  try {
    txKey = ViewingKey.fromBytes(fromHex(receipt.txViewingKey) as Parameters<typeof ViewingKey.fromBytes>[0]);
    recipient = ShieldedAddress.fromBytes(fromHex(receipt.recipient));
  } catch (e) {
    push('key-matches-tx', false, 'Receipt keys are well-formed', (e as Error).message);
    return done();
  }

  const txViewingPublicKey = txKey.publicKey();
  const tx = input.transactions.find((t) => t.txViewingPublicKey?.equals(txViewingPublicKey));
  if (
    !push(
      'key-matches-tx',
      tx !== undefined,
      'Viewing key belongs to this transaction',
      tx
        ? 'the key reproduces the transaction viewing public key published on-chain'
        : `no shielded event in ${receipt.signature.slice(0, 12)}… was encrypted under this key`,
    ) ||
    !tx
  ) {
    return done();
  }
  if (!tx.salt) {
    push('recipient-output', false, 'Output addressed to the recipient', 'transaction carries no salt');
    return done();
  }

  const opened: { slotIndex: number; recipientKey: X25519PublicKey; plaintext: ReturnType<typeof decryptConfidentialAsSender> }[] = [];
  tx.outputSlots.forEach((slot, slotIndex) => {
    try {
      const frame = readOutputData(slot.payload);
      if (frame.encoding !== 'encrypted' || !isConfidential(frame.scheme)) return;
      const plaintext = decryptConfidentialAsSender(txKey, frame.body, tx.salt!, slotIndex);
      opened.push({ slotIndex, recipientKey: X25519PublicKey.fromBytes(frame.body.slice(0, 33)), plaintext });
    } catch {
      // Padding slots are random bytes and fail authenticated decryption.
    }
  });

  const mine = opened.find((o) => o.recipientKey.equals(recipient.viewingPublicKey));
  if (
    !push(
      'recipient-output',
      mine !== undefined,
      'Output addressed to the recipient',
      mine
        ? `output #${mine.slotIndex} is encrypted to the recipient's viewing key`
        : `${opened.length} output(s) opened, none for this recipient`,
    ) ||
    !mine
  ) {
    return done();
  }

  const slot = tx.outputSlots[mine.slotIndex]!;
  const registry = new AssetRegistry();
  if (input.assetIdOfMint !== undefined) {
    try {
      registry.register(input.assetIdOfMint, receipt.claim.mint as Address);
    } catch {
      // Conflicts with a built-in binding (SOL); the asset check below reports it.
    }
  }
  let commitmentOk = false;
  let commitmentDetail: string;
  try {
    const utxo = confidentialUtxo(mine.plaintext, recipient.signingPublicKey, registry);
    const hash = utxo.hash(recipient.nullifierPublicKey, slot.outputContext.treeId ?? 0);
    commitmentOk = Buffer.from(hash).equals(Buffer.from(slot.outputContext.hash));
    commitmentDetail = commitmentOk
      ? `matches on-chain leaf ${slot.outputContext.leafIndex} in tree ${slot.outputContext.tree}`
      : 'decrypted values do not hash to the on-chain commitment';
  } catch (e) {
    commitmentDetail = `cannot rebuild the output: ${(e as Error).message}`;
  }
  push('commitment', commitmentOk, 'Decrypted values match the on-chain commitment', commitmentDetail);

  const assetOk = input.assetIdOfMint !== undefined && mine.plaintext.assetId === input.assetIdOfMint;
  push(
    'asset',
    assetOk,
    `Asset is ${receipt.claim.symbol}`,
    input.assetIdOfMint === undefined
      ? `mint ${receipt.claim.mint} is not registered with Privacy Rings`
      : `on-chain asset id ${mine.plaintext.assetId}, mint ${receipt.claim.mint} has id ${input.assetIdOfMint}`,
  );

  const claimed = BigInt(receipt.claim.amount);
  const actual = mine.plaintext.amount;
  push(
    'amount',
    actual === claimed,
    `Amount is ${formatUnits(claimed, receipt.claim.decimals)} ${receipt.claim.symbol}`,
    `on-chain amount ${formatUnits(actual, receipt.claim.decimals)} ${receipt.claim.symbol}`,
  );

  const others = opened.length - 1;
  push(
    'scope',
    others === 0,
    'Receipt reveals this payout only',
    others === 0
      ? 'no other output of the transaction opens with this key'
      : `${others} other output(s) (e.g. payer change) also open with this key`,
  );

  return done({
    amount: actual.toString(),
    amountFormatted: formatUnits(actual, receipt.claim.decimals),
    assetId: mine.plaintext.assetId.toString(),
    slotIndex: mine.slotIndex,
    otherOutputsRevealed: others,
  });
}
