/**
 * Exact, non-rounding locale formatters so every metric displays real data as-is.
 */
const idExactFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 2,
});

const idDecimalFormatter = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return idExactFormatter.format(value);
}

/**
 * Preserved export name, intentionally returning exact unrounded numbers
 * per client requirement ("data jangan dibulatkan").
 */
export function formatCompactNumber(value: number | null | undefined): string {
  return formatNumber(value);
}

export function formatCurrencyIdr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `Rp ${idExactFormatter.format(value)}`;
}

export function formatPercent(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (decimals === 2) return `${idDecimalFormatter.format(value)}%`;
  return `${value.toFixed(decimals)}%`;
}
