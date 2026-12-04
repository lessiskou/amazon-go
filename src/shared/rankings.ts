import { buildSkuMetrics, lastSaleBucket } from './calc';
import type { LastSaleBucket, RankingSource, SkuMetrics } from './calc';
import type { SalesWindow, Settings, Sku, SkuStatus, Snapshot } from './types';

/** Three-way grouping shared by every ranking view. */
export interface RankingGroups<T> {
  main: T[];
  stale: T[];
  missing: T[];
}

export interface RankingOptions {
  includePaused?: boolean;
  includeDiscontinued?: boolean;
}

export interface SalesRankingRow {
  sku: Sku;
  snapshot: Snapshot;
  sales: number;
  daily: number;
  fbaStock: number;
  coverInbound: number | null;
  dataAgeDays: number;
  trendPct: number | null;
}

export type SlowTag = 'window_zero' | 'stock_no_sales' | 'zero_30d' | 'zero_90d';

export interface SlowRankingRow {
  sku: Sku;
  snapshot: Snapshot;
  sales: number;
  daily: number;
  fbaStock: number;
  coverInbound: number | null;
  clearDays: number | null;
  lastSaleBucket: LastSaleBucket;
  tags: SlowTag[];
  dataAgeDays: number;
}

/**
 * A ranking source without a usable row: either no snapshot at all or no
 * sales value for the selected window, so full metrics cannot be built.
 */
export interface MissingRankingRow {
  sku: Sku;
  snapshot: Snapshot | null;
  dataAgeDays: number | null;
}

// The missing group cannot carry full rows (no snapshot or no window sales),
// so only main/stale keep the pinned row type.
export type SalesRankingGroups = Omit<RankingGroups<SalesRankingRow>, 'missing'> & {
  missing: MissingRankingRow[];
};

export type SlowRankingGroups = Omit<RankingGroups<SlowRankingRow>, 'missing'> & {
  missing: MissingRankingRow[];
};

interface ClassifiedSource {
  source: RankingSource;
  metrics: SkuMetrics;
  /** Narrowed: always present for classified (main/stale) sources. */
  latest: Snapshot;
  /** Selected-window sales, non-null for classified sources. */
  sales: number;
}

function windowSales(snapshot: Snapshot, window: SalesWindow): number | null {
  if (window === 7) return snapshot.sales7d;
  if (window === 30) return snapshot.sales30d;
  return snapshot.sales90d;
}

function resolveOptions(
  options: RankingOptions | undefined,
  defaults: Required<RankingOptions>,
): Required<RankingOptions> {
  return {
    includePaused: options?.includePaused ?? defaults.includePaused,
    includeDiscontinued: options?.includeDiscontinued ?? defaults.includeDiscontinued,
  };
}

function isStatusIncluded(status: SkuStatus, options: Required<RankingOptions>): boolean {
  if (status === 'paused') return options.includePaused;
  if (status === 'discontinued') return options.includeDiscontinued;
  return true;
}

function classifySources(
  sources: RankingSource[],
  window: SalesWindow,
  today: string,
  settings: Settings,
  options: Required<RankingOptions>,
): { fresh: ClassifiedSource[]; stale: ClassifiedSource[]; missing: MissingRankingRow[] } {
  const fresh: ClassifiedSource[] = [];
  const stale: ClassifiedSource[] = [];
  const missing: MissingRankingRow[] = [];

  for (const source of sources) {
    // The status options govern the whole ranking view, not just the main list.
    if (!isStatusIncluded(source.sku.status, options)) continue;

    const metrics = buildSkuMetrics(source.sku, source.latest, source.inTransit, today, settings);
    const sales = source.latest === null ? null : windowSales(source.latest, window);
    if (source.latest === null || sales === null) {
      missing.push({ sku: source.sku, snapshot: source.latest, dataAgeDays: metrics.dataAgeDays });
      continue;
    }

    const entry: ClassifiedSource = { source, metrics, latest: source.latest, sales };
    if (metrics.dataState === 'stale') {
      stale.push(entry);
    } else {
      fresh.push(entry);
    }
  }

  return { fresh, stale, missing };
}

/** Trend vs the previous snapshot, only when that snapshot has the same window's sales. */
function computeTrendPct(sales: number, previous: Snapshot | null, window: SalesWindow): number | null {
  if (previous === null) return null;
  const previousSales = windowSales(previous, window);
  if (previousSales === null || previousSales <= 0) return null;
  return ((sales - previousSales) / previousSales) * 100;
}

/**
 * Build the sales ranking. Main holds fresh SKUs sorted by the selected
 * window's sales descending; stale keeps the last values; missing holds
 * sources without a snapshot or without the window's sales.
 */
export function buildSalesRanking(
  sources: RankingSource[],
  window: SalesWindow,
  today: string,
  settings: Settings,
  options?: RankingOptions,
): SalesRankingGroups {
  const resolved = resolveOptions(options, { includePaused: false, includeDiscontinued: false });
  const { fresh, stale, missing } = classifySources(sources, window, today, settings, resolved);

  const toRow = (entry: ClassifiedSource): SalesRankingRow => {
    const { source, metrics, latest, sales } = entry;
    return {
      sku: source.sku,
      snapshot: latest,
      sales,
      daily: metrics.daily[window] ?? 0, // window sales exist, so the rate is never null
      fbaStock: latest.fbaStock,
      coverInbound: metrics.coverInbound[window],
      dataAgeDays: metrics.dataAgeDays ?? 0, // a snapshot exists, so the age is never null
      trendPct: computeTrendPct(sales, source.previous, window),
    };
  };

  const bySalesDesc = (a: SalesRankingRow, b: SalesRankingRow): number => b.sales - a.sales;
  return {
    main: fresh.map(toRow).sort(bySalesDesc),
    stale: stale.map(toRow).sort(bySalesDesc),
    missing,
  };
}

/**
 * Build the slow-moving ranking. Main holds fresh SKUs sorted by the selected
 * window's sales ascending (then stock descending); zero-sales rows get tags.
 */
export function buildSlowRanking(
  sources: RankingSource[],
  window: SalesWindow,
  today: string,
  settings: Settings,
  options?: RankingOptions,
): SlowRankingGroups {
  const resolved = resolveOptions(options, { includePaused: true, includeDiscontinued: false });
  const { fresh, stale, missing } = classifySources(sources, window, today, settings, resolved);

  const toRow = (entry: ClassifiedSource): SlowRankingRow => {
    const { source, metrics, latest, sales } = entry;
    const tags: SlowTag[] = [];
    if (sales === 0) tags.push('window_zero');
    if (sales === 0 && latest.fbaStock > 0) tags.push('stock_no_sales');
    if (window !== 30 && latest.sales30d === 0) tags.push('zero_30d');
    if (window !== 90 && latest.sales90d === 0) tags.push('zero_90d');
    const daily = metrics.daily[window] ?? 0; // window sales exist, so the rate is never null
    return {
      sku: source.sku,
      snapshot: latest,
      sales,
      daily,
      fbaStock: latest.fbaStock,
      coverInbound: metrics.coverInbound[window],
      clearDays: daily > 0 ? latest.fbaStock / daily : null,
      lastSaleBucket: lastSaleBucket(latest),
      tags,
      dataAgeDays: metrics.dataAgeDays ?? 0, // a snapshot exists, so the age is never null
    };
  };

  const bySlowest = (a: SlowRankingRow, b: SlowRankingRow): number =>
    a.sales - b.sales || b.fbaStock - a.fbaStock;
  return {
    main: fresh.map(toRow).sort(bySlowest),
    stale: stale.map(toRow).sort(bySlowest),
    missing,
  };
}
