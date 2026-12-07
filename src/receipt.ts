import { z } from 'zod';

/**
 * A disclosure receipt: everything a third party needs to check one payout
 * against the chain, and nothing that lets them spend or read anything else.
 *
 * `txViewingKey` is the per-transaction viewing key. It decrypts the outputs of
 * that single transaction only; it is not the treasury's wallet viewing key.
 * `claim` is what the payer asserts. The verifier recomputes every claimed
 * field from chain data and reports mismatches; `reference` is a free-text
 * label that is not on-chain and is shown as unverified.
 */
const hex = (bytes: number) =>
  z
    .string()
    .regex(new RegExp(`^[0-9a-f]{${bytes * 2}}$`), `expected ${bytes} bytes of lowercase hex`);

export const RECEIPT_VERSION = 1;

export const receiptSchema = z.object({
  v: z.literal(RECEIPT_VERSION),
  network: z.enum(['devnet', 'localnet']),
  signature: z.string().min(64).max(100),
  txViewingKey: hex(32),
  recipient: z.string().regex(/^[0-9a-f]+$/, 'shielded address as lowercase hex'),
  claim: z.object({
    mint: z.string().min(32).max(44),
    amount: z.string().regex(/^\d+$/, 'base units as an integer string'),
    decimals: z.number().int().min(0).max(18),
    symbol: z.string().max(12),
    reference: z.string().max(80),
  }),
});

export type Receipt = z.infer<typeof receiptSchema>;

export function encodeReceipt(receipt: Receipt): string {
  return Buffer.from(JSON.stringify(receiptSchema.parse(receipt)), 'utf8').toString('base64url');
}

/** Accepts the base64url form (as in a verify link) or raw JSON. */
export function decodeReceipt(input: string): Receipt {
  const text = input.trim();
  const json = text.startsWith('{') ? text : Buffer.from(text, 'base64url').toString('utf8');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('receipt is neither JSON nor base64url-encoded JSON');
  }
  return receiptSchema.parse(parsed);
}

export function verifyLink(baseUrl: string, receipt: Receipt): string {
  // The fragment never reaches a server in HTTP requests, so the link itself
  // does not leak the key to proxies or access logs.
  return `${baseUrl.replace(/\/$/, '')}/#r=${encodeReceipt(receipt)}`;
}

export const toHex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex');
export const fromHex = (value: string): Uint8Array => new Uint8Array(Buffer.from(value, 'hex'));
