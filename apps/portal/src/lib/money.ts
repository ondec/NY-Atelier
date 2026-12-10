/** Amounts at a glance: GHS 950, GHS 1.2k, GHS 118.1k, GHS 2.5m. Use the exact format for receipts, forms and payments. */
export function compactMoney(minor: number, currency = "GHS"): string {
  const value = minor / 100, size = Math.abs(value), sign = value < 0 ? "-" : "";
  const exact = new Intl.NumberFormat("en-GH", { maximumFractionDigits: size < 1000 && !Number.isInteger(value) ? 2 : 0, minimumFractionDigits: size < 1000 && !Number.isInteger(value) ? 2 : 0 }).format(size);
  if (size < 1000) return `${sign}${currency} ${exact}`;
  const units: [number, string][] = [[1e9, "bn"], [1e6, "m"], [1e3, "k"]];
  for (const [index, [unit, suffix]] of units.entries()) {
    if (size < unit) continue;
    const rounded = Math.round(size / unit * 10) / 10;
    // 999,960 rounds to 1000.0k, so it moves up to the next unit (1m).
    if (rounded >= 1000 && index > 0) return `${sign}${currency} ${(Math.round(size / units[index - 1][0] * 10) / 10).toString()}${units[index - 1][1]}`;
    return `${sign}${currency} ${rounded.toString()}${suffix}`;
  }
  return `${sign}${currency} ${exact}`;
}
