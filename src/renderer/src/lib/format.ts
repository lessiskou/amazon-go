/** zh-CN number formatting shared by every page. */
const numberFormatter = new Intl.NumberFormat('zh-CN');

/**
 * Grouped number display ("1,234"). null/undefined render as the em dash
 * placeholder used across tables.
 */
export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return numberFormatter.format(value);
}

/**
 * Coverage days with one decimal ("6.7"). null/undefined render as the em
 * dash placeholder used across tables.
 */
export function formatDays(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return value.toFixed(1);
}
