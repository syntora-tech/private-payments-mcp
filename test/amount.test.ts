import { describe, expect, it } from 'vitest';
import { formatUnits, parseUnits } from '../src/amount.ts';

describe('amounts', () => {
  it('parses decimal strings to base units without floats', () => {
    expect(parseUnits('1250.5', 6)).toBe(1_250_500_000n);
    expect(parseUnits('0.000001', 6)).toBe(1n);
    expect(parseUnits('9007199254740993', 0)).toBe(9007199254740993n);
  });

  it('refuses ambiguous input', () => {
    for (const bad of ['', '-1', '1,000', '1e3', '01', '1.', '.5', '1.0000001']) {
      expect(() => parseUnits(bad, 6), bad).toThrow();
    }
  });

  it('formats base units', () => {
    expect(formatUnits(1_250_500_000n, 6)).toBe('1,250.50');
    expect(formatUnits(1n, 6)).toBe('0.000001');
    expect(formatUnits(3_000_000_000n, 6)).toBe('3,000.00');
    expect(formatUnits(42n, 0)).toBe('42');
  });
});
