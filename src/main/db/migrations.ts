import type BetterSqlite3 from 'better-sqlite3';

export const SCHEMA_VERSION = '1';

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS skus (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'discontinued')),
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sku_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sku_id INTEGER NOT NULL REFERENCES skus(id),
  snapshot_date TEXT NOT NULL,
  sales_7d INTEGER NOT NULL CHECK (sales_7d >= 0),
  sales_30d INTEGER NULL CHECK (sales_30d >= 0),
  sales_90d INTEGER NULL CHECK (sales_90d >= 0),
  fba_stock INTEGER NOT NULL CHECK (fba_stock >= 0),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (sku_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_no TEXT NOT NULL COLLATE NOCASE UNIQUE,
  ship_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_transit', 'received')),
  received_date TEXT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipment_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  shipment_id INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  sku_id INTEGER NOT NULL REFERENCES skus(id),
  qty INTEGER NOT NULL CHECK (qty > 0),
  UNIQUE (shipment_id, sku_id)
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idx_sku_snapshots_snapshot_date
  ON sku_snapshots(snapshot_date);

CREATE INDEX IF NOT EXISTS idx_shipments_status
  ON shipments(status);
`;

/**
 * Apply the schema idempotently and record the schema version. Safe to call
 * more than once on the same database.
 */
export function runMigrations(db: BetterSqlite3.Database): void {
  db.exec(SCHEMA_SQL);
  db.prepare(
    `INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  ).run(SCHEMA_VERSION);
}
