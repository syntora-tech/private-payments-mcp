import { describe, expect, it } from 'vitest';
import { decide, parsePolicy, type PastPayment } from '../src/policy.ts';

const VENDOR = 'Vend0r1111111111111111111111111111111111111';
const policy = parsePolicy({
  asset: { symbol: 'dUSD', decimals: 6 },
  approvalAbove: '500',
  maxPerPayment: '2000',
  maxPerDay: '3000',
  payees: { [VENDOR]: 'Hosting provider' },
});
const u = (x: number) => BigInt(x) * 1_000_000n;
const now = 1_800_000_000;
const req = (units: bigint, invoiceId = 'INV-1', recipient = VENDOR) => ({ invoiceId, recipient, units });

describe('policy', () => {
  it('allows a small payment to a known payee', () => {
    expect(decide(req(u(120)), [], policy, now)).toEqual({ outcome: 'allow' });
  });

  it('asks a human above the auto-approval limit', () => {
    expect(decide(req(u(800)), [], policy, now).outcome).toBe('needs_approval');
  });

  it('denies unknown payees, oversize payments and non-positive amounts', () => {
    expect(decide(req(u(10), 'INV-1', 'Str4nger111111111111111111111111111111111111'), [], policy, now).outcome).toBe('deny');
    expect(decide(req(u(2001)), [], policy, now).outcome).toBe('deny');
    expect(decide(req(0n), [], policy, now).outcome).toBe('deny');
  });

  it('refuses to pay the same invoice twice', () => {
    const paid: PastPayment[] = [{ invoiceId: 'INV-1', units: u(100), status: 'sent', at: now - 60 }];
    expect(decide(req(u(100)), paid, policy, now)).toEqual({ outcome: 'deny', reason: 'invoice INV-1 is already paid or awaiting approval' });
    const pending: PastPayment[] = [{ invoiceId: 'INV-1', units: u(900), status: 'pending_approval', at: now - 60 }];
    expect(decide(req(u(900)), pending, policy, now).outcome).toBe('deny');
    const failed: PastPayment[] = [{ invoiceId: 'INV-1', units: u(100), status: 'failed', at: now - 60 }];
    expect(decide(req(u(100)), failed, policy, now).outcome).toBe('allow');
  });

  it('enforces the rolling 24 h cap', () => {
    const history: PastPayment[] = [
      { invoiceId: 'A', units: u(1500), status: 'sent', at: now - 3600 },
      { invoiceId: 'B', units: u(1400), status: 'sent', at: now - 7200 },
      { invoiceId: 'OLD', units: u(2000), status: 'sent', at: now - 25 * 3600 },
    ];
    expect(decide(req(u(200), 'C'), history, policy, now).outcome).toBe('deny');
    expect(decide(req(u(100), 'C'), history, policy, now).outcome).toBe('allow');
  });

  it('rejects inconsistent policy files', () => {
    expect(() => parsePolicy({ asset: { symbol: 'x', decimals: 6 }, approvalAbove: '10', maxPerPayment: '5', maxPerDay: '5', payees: {} })).toThrow();
  });
});

describe('human approval', () => {
  it('lets an approved payment through but keeps the hard caps', () => {
    expect(decide(req(u(800)), [], policy, now, true)).toEqual({ outcome: 'allow' });
    expect(decide(req(u(2500)), [], policy, now, true).outcome).toBe('deny');
    const history: PastPayment[] = [{ invoiceId: 'A', units: u(2500), status: 'sent', at: now - 60 }];
    expect(decide(req(u(800), 'B'), history, policy, now, true).outcome).toBe('deny');
  });
});
