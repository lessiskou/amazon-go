import { buildSkuMetrics, buildWarningRows } from './calc';
import type { RankingSource, WarningRow } from './calc';
import { buildSalesRanking, buildSlowRanking } from './rankings';
import type { SalesRankingRow, SlowRankingRow } from './rankings';
import type { Settings } from './types';

export interface StaleSku {
  id: number;
  code: string;
  name: string;
  /** Latest snapshot date, or null when the SKU has no snapshot at all. */
  lastSnapshotDate: string | null;
  dataAgeDays: number | null;
}

export interface DashboardData {
  cards: {
    sales7d: number;
    warningCount: number;
    inTransitQty: number;
    staleCount: number;
    activeSkuCount: number;
  };
  /** Window sizes from settings so headings can name the real scope. */
  warningWindowDays: number;
  salesRankingWindowDays: number;
  slowRankingWindowDays: number;
  warnings: WarningRow[];
  salesTop: SalesRankingRow[];
  slowTop: SlowRankingRow[];
  staleSkus: StaleSku[];
}

/**
 * Aggregate the dashboard: summary cards over fresh active SKUs, the first
 * warning rows, and the top lists from the sales/slow rankings.
 */
export function buildDashboardData(
  sources: RankingSource[],
  inTransitQty: number,
  today: string,
  settings: Settings,
): DashboardData {
  const warningGroups = buildWarningRows(sources, today, settings);
  const salesGroups = buildSalesRanking(sources, settings.salesRankingWindowDays, today, settings);
  const slowGroups = buildSlowRanking(sources, settings.slowRankingWindowDays, today, settings);

  let sales7d = 0;
  let activeSkuCount = 0;
  let staleCount = 0;
  const staleSkus: StaleSku[] = [];

  for (const { sku, latest, inTransit } of sources) {
    const metrics = buildSkuMetrics(sku, latest, inTransit, today, settings);
    const isActive = sku.status === 'active';

    if (isActive && metrics.dataState === 'fresh' && latest !== null) {
      activeSkuCount += 1;
      sales7d += latest.sales7d;
    }

    if (isActive && metrics.dataState !== 'fresh') {
      // Stale data or no snapshot at all.
      staleCount += 1;
      staleSkus.push({
        id: sku.id,
        code: sku.code,
        name: sku.name,
        lastSnapshotDate: latest === null ? null : latest.snapshotDate,
        dataAgeDays: metrics.dataAgeDays,
      });
    }
  }

  return {
    cards: {
      sales7d,
      warningCount: warningGroups.main.filter(
        (row) => row.alertLevel === 'urgent' || row.alertLevel === 'warning',
      ).length,
      inTransitQty,
      staleCount,
      activeSkuCount,
    },
    warningWindowDays: settings.warningWindowDays,
    salesRankingWindowDays: settings.salesRankingWindowDays,
    slowRankingWindowDays: settings.slowRankingWindowDays,
    warnings: warningGroups.main.slice(0, 10),
    salesTop: salesGroups.main.slice(0, 5),
    slowTop: slowGroups.main.slice(0, 5),
    staleSkus,
  };
}
