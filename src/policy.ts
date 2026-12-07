import { z } from 'zod';
import { parseUnits } from './amount.ts';

/**
 * Spending rules the agent cannot change: they live in a file the MCP server
 * reads at start-up, and no tool writes them. Amounts are decimal strings in
 * the token's units.
 */
export const policySchema = z.object({
  asset: z.object({ symbol: z.string(), decimals: z.number().int().min(0).max(18) }),
  /** Payments above this need a human `pnpm approve <id>`. */
  approvalAbove: z.string(),
  /** Hard cap per payment; above it the request is denied outright. */
  maxPerPayment: z.string(),
  /** Hard cap for everything sent in a rolling 24 h window, approved payments included. */
  maxPerDay: z.string(),
  /** Solana addresses the agent may pay, with a human-readable name. */
  payees: z.record(z.string(), z.string()),
});

export type PolicyFile = z.infer<typeof policySchema>;

export interface Policy {
  readonly symbol: string;
  readonly decimals: number;
  readonly approvalAbove: bigint;
  readonly maxPerPayment: bigint;
  readonly maxPerDay: bigint;
  readonly payees: ReadonlyMap<string, string>;
}

export function parsePolicy(raw: unknown): Policy {
  const p = policySchema.parse(raw);
  const units = (v: string) => parseUnits(v, p.asset.decimals);
  const policy = {
    symbol: p.asset.symbol,
    decimals: p.asset.decimals,
    approvalAbove: units(p.approvalAbove),
    maxPerPayment: units(p.maxPerPayment),
    maxPerDay: units(p.maxPerDay),
    payees: new Map(Object.entries(p.payees)),
  };
  if (policy.approvalAbove > policy.maxPerPayment) throw new Error('approvalAbove must not exceed maxPerPayment');
  return policy;
}

export interface PaymentRequest {
  readonly invoiceId: string;
  readonly recipient: string;
  readonly units: bigint;
}

export type PaymentStatus = 'sent' | 'pending_approval' | 'approved' | 'denied' | 'failed';

export interface PastPayment {
  readonly invoiceId: string;
  readonly units: bigint;
  readonly status: PaymentStatus;
  readonly at: number; // unix seconds
}

export type Decision =
  | { readonly outcome: 'allow' }
  | { readonly outcome: 'needs_approval'; readonly reason: string }
  | { readonly outcome: 'deny'; readonly reason: string };

const DAY = 24 * 3600;

/** Pure: the same inputs always give the same decision, so it is unit-tested exhaustively. */
export function decide(
  req: PaymentRequest,
  history: readonly PastPayment[],
  policy: Policy,
  now: number,
  /** A human already approved this exact request out of band; every hard limit still applies. */
  humanApproved = false,
): Decision {
  if (req.units <= 0n) return { outcome: 'deny', reason: 'amount must be positive' };
  if (!policy.payees.has(req.recipient)) return { outcome: 'deny', reason: 'recipient is not on the payee allowlist' };
  if (history.some((p) => p.invoiceId === req.invoiceId && (p.status === 'sent' || p.status === 'pending_approval' || p.status === 'approved'))) {
    return { outcome: 'deny', reason: `invoice ${req.invoiceId} is already paid or awaiting approval` };
  }
  if (req.units > policy.maxPerPayment) return { outcome: 'deny', reason: 'amount exceeds the per-payment cap' };
  const spent = history.filter((p) => p.status === 'sent' && now - p.at < DAY).reduce((s, p) => s + p.units, 0n);
  if (spent + req.units > policy.maxPerDay) return { outcome: 'deny', reason: 'amount would exceed the 24 h cap' };
  if (req.units > policy.approvalAbove && !humanApproved) return { outcome: 'needs_approval', reason: 'amount is above the auto-approval limit' };
  return { outcome: 'allow' };
}
