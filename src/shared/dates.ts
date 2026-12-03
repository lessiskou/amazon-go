import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import utc from 'dayjs/plugin/utc';

dayjs.extend(customParseFormat);
dayjs.extend(utc);

export const ISO_DATE_FORMAT = 'YYYY-MM-DD';

/**
 * Strictly validate a YYYY-MM-DD calendar date (rejects e.g. 2026-02-30 and
 * non-zero-padded parts). Timezone is irrelevant because only the date is parsed.
 */
export function isValidISODate(value: string): boolean {
  if (typeof value !== 'string' || value.length !== 10) return false;
  return dayjs(value, ISO_DATE_FORMAT, true).isValid();
}

/**
 * Format a Date using its local year/month/day so that local midnight stays on
 * the same calendar day (unlike toISOString().slice(0, 10)).
 */
export function todayISO(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Number of calendar days from `fromISO` to `toISO`. Both dates are anchored to
 * UTC midnight so DST transitions never change the count.
 */
export function daysBetween(fromISO: string, toISO: string): number {
  const from = dayjs.utc(fromISO, ISO_DATE_FORMAT, true);
  const to = dayjs.utc(toISO, ISO_DATE_FORMAT, true);
  if (!from.isValid()) throw new Error(`无效日期：${fromISO}`);
  if (!to.isValid()) throw new Error(`无效日期：${toISO}`);
  return to.diff(from, 'day');
}
