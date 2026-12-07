/**
 * Fast, locale-consistent formatters with zero Intl re-instantiation overhead.
 */
const idIntFormatter = new Intl.NumberFormat("id-ID", {
  maximumFractionDigits: 0,
});

const idDecimalFormatter = new Intl.NumberFormat("id-ID", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return idIntFormatter.format(Math.round(value));
}

export function formatCompactNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return idIntFormatter.format(Math.round(value));
}

export function formatCurrencyIdr(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `Rp ${idIntFormatter.format(Math.round(value))}`;
}

export function formatPercent(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  if (decimals === 2) return `${idDecimalFormatter.format(value)}%`;
  return `${value.toFixed(decimals)}%`;
}
