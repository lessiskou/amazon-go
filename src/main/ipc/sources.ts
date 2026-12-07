import type { RankingSource } from '../../shared/calc';
import type { Sku, Snapshot, SnapshotWithSku } from '../../shared/types';

/**
 * Group snapshots by SKU and pair each SKU with the data the ranking and
 * dashboard builders need: the newest snapshot (`latest`), the one before it
 * (`previous`, null when there is only one or none), and the summed in-transit
 * quantity. Snapshots are sorted by date ascending (id as tiebreaker) so the
 * last row is always the latest regardless of the input order.
 */
export function buildRankingSources(
  skus: Sku[],
  snapshots: SnapshotWithSku[],
  inTransitBySku: Map<number, number>,
): RankingSource[] {
  const historyBySku = new Map<number, Snapshot[]>();
  for (const snapshot of snapshots) {
    const history = historyBySku.get(snapshot.skuId);
    if (history) {
      history.push(snapshot);
    } else {
      historyBySku.set(snapshot.skuId, [snapshot]);
    }
  }
  for (const history of historyBySku.values()) {
    history.sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate) || a.id - b.id);
  }

  return skus.map((sku) => {
    const history = historyBySku.get(sku.id) ?? [];
    const latest = history.length > 0 ? history[history.length - 1] : null;
    const previous = history.length > 1 ? history[history.length - 2] : null;
    return { sku, latest, previous, inTransit: inTransitBySku.get(sku.id) ?? 0 };
  });
}
