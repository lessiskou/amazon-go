import { daysBetween } from './dates';
import type { SalesWindow, Settings, Sku, Snapshot } from './types';

export type DataState = 'fresh' | 'stale' | 'missing';

export type AlertLevel = 'urgent' | 'warning' | 'normal' | 'no_sales' | 'missing';

export type LastSaleBucket = 'within7' | '8to30' | '31to90' | 'over90' | 'unknown';

export interface RankingSource {
  sku: Sku;
  latest: Snapshot | null;
  previous: Snapshot | null;
  inTransit: number;
}

export interface SkuMetrics {
  dataState: DataState;
  dataAgeDays: number | null;
  daily: Record<SalesWindow, number | null>;
  coverCurrent: Record<SalesWindow, number | null>;
  coverInbound: Record<SalesWindow, number | null>;
  alertLevel: AlertLevel;
  suggestedQty: number | null;
}

export interface WarningRow {
  sku: Sku;
  snapshot: Snapshot;
  alertLevel: AlertLevel;
  daily: number;
  coverCurrent: number;
  coverInbound: number;
  inTransit: number;
  dataAgeDays: number;
}

export interface WarningGroups {
  main: WarningRow[];
  stale: WarningRow[];
  missing: Sku[];
}

const SALES_WINDOWS: readonly SalesWindow[] = [7, 30, 90];

/**
 * Compute per-SKU inventory metrics from the latest snapshot.
 * All arithmetic works on explicit dates only; nothing reads the system clock.
 */
export function buildSkuMetrics(
  _sku: Sku,
  latest: Snapshot | null,
  inTransit: number,
  today: string,
  settings: Settings,
): SkuMetrics {
  const daily: Record<SalesWindow, number | null> = { 7: null, 30: null, 90: null };
  const coverCurrent: Record<SalesWindow, number | null> = { 7: null, 30: null, 90: null };
  const coverInbound: Record<SalesWindow, number | null> = { 7: null, 30: null, 90: null };

  if (latest === null) {
    return {
      dataState: 'missing',
      dataAgeDays: null,
      daily,
      coverCurrent,
      coverInbound,
      alertLevel: 'missing',
      suggestedQty: null,
    };
  }

  const sales: Record<SalesWindow, number | null> = {
    7: latest.sales7d,
    30: latest.sales30d,
    90: latest.sales90d,
  };
  for (const days of SALES_WINDOWS) {
    const value = sales[days];
    if (value === null) continue;
    const rate = value / days;
    daily[days] = rate;
    // Cover days are undefined at a zero sales rate and stay null.
    if (rate > 0) {
      coverCurrent[days] = latest.fbaStock / rate;
      coverInbound[days] = (latest.fbaStock + inTransit) / rate;
    }
  }

  const dataAgeDays = daysBetween(latest.snapshotDate, today);
  const dataState: DataState = dataAgeDays > settings.staleAfterDays ? 'stale' : 'fresh';

  const windowDaily = daily[settings.warningWindowDays];
  const windowCover = coverInbound[settings.warningWindowDays];

  let alertLevel: AlertLevel;
  if (windowDaily === null) {
    alertLevel = 'missing';
  } else if (windowDaily === 0) {
    alertLevel = 'no_sales';
  } else if (windowCover !== null && windowCover < settings.urgentDays) {
    alertLevel = 'urgent';
  } else if (windowCover !== null && windowCover < settings.warningDays) {
    alertLevel = 'warning';
  } else {
    alertLevel = 'normal';
  }

  const suggestedQty: number | null =
    settings.suggestedQtyEnabled && windowDaily !== null && windowDaily > 0
      ? Math.max(
          0,
          Math.ceil(windowDaily * settings.targetCoverageDays) - latest.fbaStock - inTransit,
        )
      : null;

  return { dataState, dataAgeDays, daily, coverCurrent, coverInbound, alertLevel, suggestedQty };
}

/**
 * Group ranking sources into the three warning lists shown in the UI.
 * Main rows are ordered by inbound cover days (most at risk first).
 */
export function buildWarningRows(
  sources: RankingSource[],
  today: string,
  settings: Settings,
): WarningGroups {
  const main: WarningRow[] = [];
  const stale: WarningRow[] = [];
  const missing: Sku[] = [];
  const warningWindow = settings.warningWindowDays;

  for (const { sku, latest, inTransit } of sources) {
    const metrics = buildSkuMetrics(sku, latest, inTransit, today, settings);
    const daily = metrics.daily[warningWindow];
    if (latest === null || daily === null) {
      missing.push(sku);
      continue;
    }

    const row: WarningRow = {
      sku,
      snapshot: latest,
      alertLevel: metrics.alertLevel,
      daily,
      // Cover values are null only at a zero sales rate; rows still need numbers.
      coverCurrent: metrics.coverCurrent[warningWindow] ?? 0,
      coverInbound: metrics.coverInbound[warningWindow] ?? 0,
      inTransit,
      dataAgeDays: daysBetween(latest.snapshotDate, today),
    };

    if (metrics.dataState === 'stale') {
      stale.push(row);
    } else if (daily > 0) {
      main.push(row);
    }
    // Fresh rows with zero sales carry a no_sales alert in metrics; they are
    // not inventory warnings, so they land in none of these groups.
  }

  main.sort((a, b) => a.coverInbound - b.coverInbound);
  return { main, stale, missing };
}

/** Bucket how recently the SKU last sold, based on the 7/30/90-day sales. */
export function lastSaleBucket(snapshot: Snapshot): LastSaleBucket {
  if (snapshot.sales7d > 0) return 'within7';
  if (snapshot.sales30d === null) return 'unknown';
  if (snapshot.sales30d > 0) return '8to30';
  if (snapshot.sales90d === null) return 'unknown';
  if (snapshot.sales90d > 0) return '31to90';
  return 'over90';
}
