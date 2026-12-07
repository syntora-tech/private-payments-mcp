/**
 * Token amounts are bigint base units end to end. Decimal strings exist only at
 * the edges (payroll file, receipts, UI), so no float ever touches money.
 */

const DECIMAL = /^(0|[1-9]\d*)(?:\.(\d+))?$/;

export function parseUnits(value: string, decimals: number): bigint {
  const match = DECIMAL.exec(value.trim());
  if (!match) throw new Error(`not a non-negative decimal amount: "${value}"`);
  const whole = match[1]!;
  const fraction = match[2] ?? '';
  if (fraction.length > decimals) {
    throw new Error(`"${value}" has more than ${decimals} decimal places`);
  }
  return BigInt(whole + fraction.padEnd(decimals, '0'));
}

export function formatUnits(units: bigint, decimals: number): string {
  if (units < 0n) throw new Error('negative amount');
  const digits = units.toString().padStart(decimals + 1, '0');
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = decimals === 0 ? '' : digits.slice(-decimals);
  const trimmed = fraction.replace(/0+$/, '');
  const shown = trimmed.length < 2 && decimals >= 2 ? trimmed.padEnd(2, '0') : trimmed;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return shown ? `${grouped}.${shown}` : grouped;
}
