import { beforeAll, describe, expect, it } from 'vitest';
import { SOL_MINT, ShieldedKeypair, initializePoseidon } from '@heliuslabs/spr';
import { SOL_ASSET_ID } from '@heliuslabs/spr/transaction';
import { verifyDisclosure, type DisclosureInput } from '../src/disclose.ts';
import { offlineTransfer } from '../src/offline.ts';
import { decodeReceipt, encodeReceipt, toHex, type Receipt } from '../src/receipt.ts';

beforeAll(async () => {
  await initializePoseidon();
});

function scenario(opts: { inputAmount: bigint; payout: bigint }) {
  const treasury = ShieldedKeypair.generate();
  const contractor = ShieldedKeypair.generate();
  const { tx, firstNullifier } = offlineTransfer({
    sender: treasury,
    inputAmount: opts.inputAmount,
    outputs: [{ to: contractor.shieldedAddress(), amount: opts.payout }],
  });
  const receipt: Receipt = {
    v: 1,
    network: 'devnet',
    signature: tx.txSignature,
    txViewingKey: toHex(treasury.transactionViewingKey(firstNullifier as never).secretBytes()),
    recipient: toHex(contractor.shieldedAddress().toBytes()),
    claim: {
      mint: SOL_MINT,
      amount: opts.payout.toString(),
      decimals: 9,
      symbol: 'SOL',
      reference: '2026-12/C-001',
    },
  };
  const input: DisclosureInput = {
    receipt,
    transactions: [tx],
    assetIdOfMint: SOL_ASSET_ID,
    chainStatus: 'finalized',
  };
  return { treasury, contractor, tx, receipt, input };
}

const byId = (r: ReturnType<typeof verifyDisclosure>, id: string) => r.checks.find((c) => c.id === id);

describe('verifyDisclosure', () => {
  it('accepts an exact-UTXO payout and reveals nothing else', () => {
    const { input } = scenario({ inputAmount: 1_250_000_000n, payout: 1_250_000_000n });
    const r = verifyDisclosure(input);
    expect(r.checks.map((c) => [c.id, c.ok])).toEqual([
      ['onchain', true],
      ['key-matches-tx', true],
      ['recipient-output', true],
      ['commitment', true],
      ['asset', true],
      ['amount', true],
      ['scope', true],
    ]);
    expect(r.ok).toBe(true);
    expect(r.disclosed?.amount).toBe('1250000000');
  });

  it('flags that a payout with change also discloses the payer change', () => {
    const { input } = scenario({ inputAmount: 5_000_000_000n, payout: 1_250_000_000n });
    const r = verifyDisclosure(input);
    expect(byId(r, 'amount')?.ok).toBe(true);
    expect(byId(r, 'commitment')?.ok).toBe(true);
    expect(byId(r, 'scope')?.ok).toBe(false);
    expect(r.disclosed?.otherOutputsRevealed).toBe(1);
    expect(r.ok).toBe(false);
  });

  it('rejects an inflated claim', () => {
    const { input } = scenario({ inputAmount: 900n, payout: 900n });
    const r = verifyDisclosure({ ...input, receipt: { ...input.receipt, claim: { ...input.receipt.claim, amount: '9000' } } });
    expect(byId(r, 'amount')?.ok).toBe(false);
    expect(byId(r, 'commitment')?.ok).toBe(true);
    expect(r.ok).toBe(false);
  });

  it('rejects a receipt naming a different recipient', () => {
    const { input } = scenario({ inputAmount: 900n, payout: 900n });
    const stranger = ShieldedKeypair.generate();
    const r = verifyDisclosure({
      ...input,
      receipt: { ...input.receipt, recipient: toHex(stranger.shieldedAddress().toBytes()) },
    });
    expect(byId(r, 'recipient-output')?.ok).toBe(false);
    expect(r.ok).toBe(false);
  });

  it('rejects a key from another transaction', () => {
    const a = scenario({ inputAmount: 900n, payout: 900n });
    const b = scenario({ inputAmount: 700n, payout: 700n });
    const r = verifyDisclosure({ ...a.input, receipt: { ...a.input.receipt, txViewingKey: b.receipt.txViewingKey } });
    expect(byId(r, 'key-matches-tx')?.ok).toBe(false);
    expect(r.ok).toBe(false);
  });

  it('rejects a wrong asset', () => {
    const { input } = scenario({ inputAmount: 900n, payout: 900n });
    const r = verifyDisclosure({ ...input, assetIdOfMint: SOL_ASSET_ID + 1n });
    expect(byId(r, 'asset')?.ok).toBe(false);
  });

  it('rejects a transaction that has not landed', () => {
    const { input } = scenario({ inputAmount: 900n, payout: 900n });
    const r = verifyDisclosure({ ...input, chainStatus: undefined });
    expect(byId(r, 'onchain')?.ok).toBe(false);
    expect(r.ok).toBe(false);
  });

  it('the recipient alone (no receipt) cannot be swapped in: a forged ciphertext fails the commitment', () => {
    const { input, tx } = scenario({ inputAmount: 900n, payout: 900n });
    const forged = {
      ...tx,
      outputSlots: tx.outputSlots.map((s) => ({
        ...s,
        outputContext: { ...s.outputContext, hash: new Uint8Array(32) as typeof s.outputContext.hash },
      })),
    };
    const r = verifyDisclosure({ ...input, transactions: [forged] });
    expect(byId(r, 'commitment')?.ok).toBe(false);
  });
});

describe('receipt encoding', () => {
  it('round-trips through the link form and raw JSON', () => {
    const { receipt } = scenario({ inputAmount: 900n, payout: 900n });
    expect(decodeReceipt(encodeReceipt(receipt))).toEqual(receipt);
    expect(decodeReceipt(JSON.stringify(receipt))).toEqual(receipt);
  });

  it('refuses malformed receipts', () => {
    expect(() => decodeReceipt('not-a-receipt')).toThrow();
    expect(() => decodeReceipt(JSON.stringify({ v: 2 }))).toThrow();
  });
});
