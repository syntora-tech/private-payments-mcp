import type { Signature } from '@solana/kit';
import { SOL_MINT, ShieldedKeypair, type ShieldedAddress } from '@heliuslabs/spr';
import type { IndexedShieldedTransaction } from '@heliuslabs/spr/internal';
import { AssetRegistry, ConfidentialTransfer, ProofInputUtxo, Utxo } from '@heliuslabs/spr/transaction';

/**
 * Offline stand-in for "prove, send, index": signs a real ConfidentialTransfer
 * with the SDK (real encryption, real commitments) and shapes its published
 * data the way the indexer returns it. No proof is generated and nothing is
 * sent, so this exercises the disclosure path without network or API key.
 */
export function offlineTransfer(opts: {
  sender: ShieldedKeypair;
  inputAmount: bigint;
  outputs: readonly { to: ShieldedAddress; amount: bigint }[];
  signature?: string;
}): { tx: IndexedShieldedTransaction; firstNullifier: Uint8Array } {
  const blinding = new Uint8Array(32);
  crypto.getRandomValues(blinding.subarray(1));
  const utxo = new Utxo({
    owner: opts.sender.signingPublicKey(),
    asset: SOL_MINT,
    amount: opts.inputAmount,
    blinding: blinding as ConstructorParameters<typeof Utxo>[0]['blinding'],
  });
  const transfer = new ConfidentialTransfer(
    opts.sender.shieldedAddress(),
    [ProofInputUtxo.fromKeypair(utxo, opts.sender)],
    opts.sender.toSolanaSigner().address,
  );
  for (const o of opts.outputs) transfer.send(o.to, SOL_MINT, o.amount);
  const proofInputs = transfer.sign(opts.sender, new AssetRegistry());
  const ed = proofInputs.externalData;
  const tx: IndexedShieldedTransaction = {
    slot: 1n,
    txSignature: (opts.signature ?? 'offline'.padEnd(88, '1')) as Signature,
    txViewingPublicKey: ed.txViewingPublicKey,
    salt: ed.salt,
    outputSlots: ed.outputs.map((o, i) => ({
      viewTag: o.ownerTag.kind === 'inline' ? o.ownerTag.value : ed.resolvedOwnerTags[o.ownerTag.index]!,
      outputContext: { hash: o.utxoHash, tree: SOL_MINT, treeId: 0, leafIndex: BigInt(i) },
      payload: o.data ?? new Uint8Array(),
    })),
    messages: [],
    nullifiers: [proofInputs.firstNullifier()],
    proofless: false,
  };
  return { tx, firstNullifier: proofInputs.firstNullifier() };
}
