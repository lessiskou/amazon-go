import type BetterSqlite3 from 'better-sqlite3';
import type {
  Sku,
  SkuStatus,
  Snapshot,
  SnapshotInput,
  SnapshotWithSku,
} from '../../../shared/types';

export interface SnapshotRepository {
  upsertMany(rows: SnapshotInput[]): number;
  listForDate(date: string): SnapshotWithSku[];
  listBySku(skuId: number): Snapshot[];
  listAll(): SnapshotWithSku[];
  latestForAll(): SnapshotWithSku[];
}

interface SnapshotRow {
  id: number;
  sku_id: number;
  snapshot_date: string;
  sales_7d: number;
  sales_30d: number | null;
  sales_90d: number | null;
  fba_stock: number;
  created_at: string;
  updated_at: string;
}

interface SnapshotWithSkuRow extends SnapshotRow {
  sku_code: string;
  sku_name: string;
  sku_status: SkuStatus;
  sku_note: string;
  sku_created_at: string;
  sku_updated_at: string;
}

function toSnapshot(row: SnapshotRow): Snapshot {
  return {
    id: row.id,
    skuId: row.sku_id,
    snapshotDate: row.snapshot_date,
    sales7d: row.sales_7d,
    sales30d: row.sales_30d,
    sales90d: row.sales_90d,
    fbaStock: row.fba_stock,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toSnapshotWithSku(row: SnapshotWithSkuRow): SnapshotWithSku {
  const sku: Sku = {
    id: row.sku_id,
    code: row.sku_code,
    name: row.sku_name,
    status: row.sku_status,
    note: row.sku_note,
    createdAt: row.sku_created_at,
    updatedAt: row.sku_updated_at,
  };
  return { ...toSnapshot(row), sku };
}

const SELECT_WITH_SKU = `
  SELECT
    s.id, s.sku_id, s.snapshot_date, s.sales_7d, s.sales_30d, s.sales_90d,
    s.fba_stock, s.created_at, s.updated_at,
    k.code AS sku_code, k.name AS sku_name, k.status AS sku_status,
    k.note AS sku_note, k.created_at AS sku_created_at, k.updated_at AS sku_updated_at
  FROM sku_snapshots s
  JOIN skus k ON k.id = s.sku_id
`;

export function createSnapshotRepository(db: BetterSqlite3.Database): SnapshotRepository {
  const selectBySku = db.prepare(
    `SELECT * FROM sku_snapshots WHERE sku_id = ?
     ORDER BY snapshot_date ASC, id ASC`,
  );
  const selectForDate = db.prepare(
    `${SELECT_WITH_SKU}
     WHERE s.snapshot_date = ?
     ORDER BY s.sku_id ASC`,
  );
  const selectAll = db.prepare(
    `${SELECT_WITH_SKU}
     ORDER BY s.snapshot_date ASC, s.sku_id ASC`,
  );
  const selectLatestPerSku = db.prepare(
    `${SELECT_WITH_SKU}
     WHERE s.snapshot_date = (
       SELECT MAX(latest.snapshot_date)
       FROM sku_snapshots latest
       WHERE latest.sku_id = s.sku_id
     )
     ORDER BY s.sku_id ASC`,
  );
  const upsert = db.prepare(
    `INSERT INTO sku_snapshots
       (sku_id, snapshot_date, sales_7d, sales_30d, sales_90d, fba_stock, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(sku_id, snapshot_date) DO UPDATE SET
       sales_7d = excluded.sales_7d,
       sales_30d = excluded.sales_30d,
       sales_90d = excluded.sales_90d,
       fba_stock = excluded.fba_stock,
       updated_at = excluded.updated_at`,
  );
  const upsertAll = db.transaction((rows: SnapshotInput[]): number => {
    const now = new Date().toISOString();
    for (const row of rows) {
      upsert.run(
        row.skuId,
        row.snapshotDate,
        row.sales7d,
        row.sales30d,
        row.sales90d,
        row.fbaStock,
        now,
        now,
      );
    }
    return rows.length;
  });

  return {
    upsertMany(rows) {
      return upsertAll(rows);
    },
    listForDate(date) {
      return (selectForDate.all(date) as SnapshotWithSkuRow[]).map(toSnapshotWithSku);
    },
    listBySku(skuId) {
      return (selectBySku.all(skuId) as SnapshotRow[]).map(toSnapshot);
    },
    listAll() {
      return (selectAll.all() as SnapshotWithSkuRow[]).map(toSnapshotWithSku);
    },
    latestForAll() {
      return (selectLatestPerSku.all() as SnapshotWithSkuRow[]).map(toSnapshotWithSku);
    },
  };
}
