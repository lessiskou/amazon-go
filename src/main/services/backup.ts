import fs from 'node:fs';
import path from 'node:path';
import type BetterSqlite3 from 'better-sqlite3';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { SettingsRepository } from '../db/repositories/settings';
import { isValidISODate } from '../../shared/dates';
import { DEFAULT_SETTINGS, validateSettings } from '../../shared/settings';
import type { Settings } from '../../shared/types';
import type { PendingStore } from './pendingImports';

/** Raw snake_case row of the `skus` table, exactly as stored in SQLite. */
export interface BackupSkuRow {
  id: number;
  code: string;
  name: string;
  status: string;
  note: string;
  created_at: string;
  updated_at: string;
}

/** Raw snake_case row of the `sku_snapshots` table. */
export interface BackupSnapshotRow {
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

/** Raw snake_case row of the `shipments` table. */
export interface BackupShipmentRow {
  id: number;
  shipment_no: string;
  ship_date: string;
  status: string;
  received_date: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

/** Raw snake_case row of the `shipment_items` table. */
export interface BackupShipmentItemRow {
  id: number;
  shipment_id: number;
  sku_id: number;
  qty: number;
}

/** Raw row of the `settings` table; `value` stays a JSON string. */
export interface BackupSettingRow {
  key: string;
  value: string;
}

/** Raw row of the `schema_meta` table. */
export interface BackupSchemaMetaRow {
  key: string;
  value: string | null;
}

/** Full database dump keyed by raw table name. */
export interface BackupData {
  skus: BackupSkuRow[];
  sku_snapshots: BackupSnapshotRow[];
  shipments: BackupShipmentRow[];
  shipment_items: BackupShipmentItemRow[];
  settings: BackupSettingRow[];
  schema_meta: BackupSchemaMetaRow[];
}

export interface BackupMeta {
  appVersion: string;
  schemaVersion: number;
  exportedAt: string;
  counts: Record<string, number>;
}

export interface BackupPreview {
  token: string;
  summary: {
    exportedAt: string;
    skus: number;
    snapshots: number;
    shipments: number;
    settings: number;
  };
  warnings: string[];
}

/** Payload held between previewImport and commitImport. */
export interface PendingBackupImport {
  data: BackupData;
  meta: BackupMeta;
}

export interface BackupDialogFilter {
  name: string;
  extensions: string[];
}

export interface BackupSaveDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: BackupDialogFilter[];
}

export interface BackupOpenDialogOptions {
  title?: string;
  filters?: BackupDialogFilter[];
}

/** Path-or-null dialog seams; Electron's dialog and shell are adapted onto these in wiring. */
export interface BackupDialogs {
  showSaveDialog(options: BackupSaveDialogOptions): Promise<string | null>;
  showOpenDialog(options: BackupOpenDialogOptions): Promise<string | null>;
  /** Optional seam for Electron's `shell.openPath`; resolves to an error message or null. */
  openPath?(path: string): Promise<string | null>;
}

export interface BackupServiceDeps {
  db: BetterSqlite3.Database;
  settingsRepo: SettingsRepository;
  backupDir: string;
  appVersion: string;
  pending: PendingStore<PendingBackupImport>;
  dialogs: BackupDialogs;
  /** Injected clock for timestamps and the once-per-day autoBackup rule. */
  now?: () => Date;
}

export interface BackupService {
  /** Save a backup package to a user-chosen path; null when the dialog is cancelled. */
  exportBackup(): Promise<string | null>;
  /** Parse a chosen backup package for confirmation; null when the dialog is cancelled. */
  previewImport(): Promise<BackupPreview | null>;
  /** Replace all data with the previewed backup after writing a pre-import backup. */
  commitImport(token: string): Promise<{ skus: number; snapshots: number; shipments: number }>;
  /** Write today's automatic backup at most once per day; null when it already exists. */
  autoBackup(): Promise<string | null>;
  /** Reveal the backup folder in the system file manager. */
  openBackupsFolder(): Promise<void>;
}

const BACKUP_FILE_PREFIX = 'amazon-inventory-backup-';
const BACKUP_FILTERS: BackupDialogFilter[] = [{ name: '备份文件', extensions: ['zip'] }];

/** Only version 1 packages can be parsed and restored by this code. */
const BACKUP_SCHEMA_VERSION = 1;

/** Key under which migrations record the live schema version in `schema_meta`. */
const SCHEMA_VERSION_KEY = 'schema_version';

const MANIFEST_FILE = 'manifest.json';
const DATA_FILE = 'data.json';

const BACKUP_TABLE_KEYS = [
  'skus',
  'sku_snapshots',
  'shipments',
  'shipment_items',
  'settings',
  'schema_meta',
] as const;

type FieldKind =
  | 'string'
  | 'stringOrNull'
  | 'isoDate'
  | 'isoDateOrNull'
  | 'positiveInt'
  | 'nonNegativeInt'
  | 'nonNegativeIntOrNull';

const KIND_LABELS: Record<FieldKind, string> = {
  string: '字符串',
  stringOrNull: '字符串或 null',
  isoDate: '有效的日期（YYYY-MM-DD）',
  isoDateOrNull: '有效的日期（YYYY-MM-DD）或 null',
  positiveInt: '正整数',
  nonNegativeInt: '非负整数',
  nonNegativeIntOrNull: '非负整数或 null',
};

/** Required columns and value ranges per table, mirroring the SQLite constraints. */
const TABLE_SPECS: Record<(typeof BACKUP_TABLE_KEYS)[number], Record<string, FieldKind>> = {
  skus: {
    id: 'positiveInt',
    code: 'string',
    name: 'string',
    status: 'string',
    note: 'string',
    created_at: 'string',
    updated_at: 'string',
  },
  sku_snapshots: {
    id: 'positiveInt',
    sku_id: 'positiveInt',
    snapshot_date: 'isoDate',
    sales_7d: 'nonNegativeInt',
    sales_30d: 'nonNegativeIntOrNull',
    sales_90d: 'nonNegativeIntOrNull',
    fba_stock: 'nonNegativeInt',
    created_at: 'string',
    updated_at: 'string',
  },
  shipments: {
    id: 'positiveInt',
    shipment_no: 'string',
    ship_date: 'isoDate',
    status: 'string',
    received_date: 'isoDateOrNull',
    note: 'string',
    created_at: 'string',
    updated_at: 'string',
  },
  shipment_items: {
    id: 'positiveInt',
    shipment_id: 'positiveInt',
    sku_id: 'positiveInt',
    qty: 'positiveInt',
  },
  settings: { key: 'string', value: 'string' },
  schema_meta: { key: 'string', value: 'stringOrNull' },
};

function isValidValue(value: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case 'string':
      return typeof value === 'string';
    case 'stringOrNull':
      return value === null || typeof value === 'string';
    case 'isoDate':
      return typeof value === 'string' && isValidISODate(value);
    case 'isoDateOrNull':
      return value === null || (typeof value === 'string' && isValidISODate(value));
    case 'positiveInt':
      return typeof value === 'number' && Number.isInteger(value) && value > 0;
    case 'nonNegativeInt':
      return typeof value === 'number' && Number.isInteger(value) && value >= 0;
    case 'nonNegativeIntOrNull':
      return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 0);
  }
}

function validateTableRows(table: string, rows: unknown[]): void {
  const spec = TABLE_SPECS[table as keyof typeof TABLE_SPECS];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    const position = `第 ${index + 1} 行`;
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new Error(`备份文件的数据表 ${table} ${position} 不是对象`);
    }
    const record = row as Record<string, unknown>;
    for (const [field, kind] of Object.entries(spec)) {
      const value = record[field];
      if (value === undefined) {
        throw new Error(`备份文件的数据表 ${table} ${position} 缺少字段 ${field}`);
      }
      if (!isValidValue(value, kind)) {
        throw new Error(
          `备份文件的数据表 ${table} ${position} 的字段 ${field} 不是${KIND_LABELS[kind]}`,
        );
      }
    }
  }
}

/** Known Settings keys; corrupt values for these reject the backup package. */
const SETTINGS_KEYS: ReadonlySet<string> = new Set(Object.keys(DEFAULT_SETTINGS));

/**
 * Reject settings rows whose value is not parseable JSON or whose overlay
 * over the defaults fails validateSettings. Unknown keys are preserved
 * as-is (forward compatibility), mirroring the settings repository.
 */
function validateSettingsRows(rows: unknown[]): void {
  const overlay: Record<string, unknown> = {};
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index] as BackupSettingRow;
    if (!SETTINGS_KEYS.has(row.key)) continue;
    try {
      overlay[row.key] = JSON.parse(row.value);
    } catch {
      throw new Error(`备份文件的 settings 表第 ${index + 1} 行的 value 不是有效的 JSON`);
    }
  }
  try {
    validateSettings(overlay as Partial<Settings>);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`备份文件的设置数据无效：${detail}`);
  }
}

/**
 * Zip the six-table dump and its metadata into a backup package with
 * `manifest.json` and `data.json` entries.
 */
export function createBackupPackage(data: BackupData, meta: BackupMeta): Uint8Array {
  return zipSync({
    [MANIFEST_FILE]: strToU8(JSON.stringify(meta)),
    [DATA_FILE]: strToU8(JSON.stringify(data)),
  });
}

/**
 * Unzip and fully validate a backup package: schema version 1, all six table
 * arrays, a `schema_version = 1` row in `schema_meta`, required columns and
 * non-negative numeric ranges, real calendar dates in the date columns, and
 * valid settings values for known keys. Throws Chinese errors on any
 * violation, before anything is written to the database.
 */
export function parseBackupPackage(bytes: Uint8Array): { data: BackupData; meta: BackupMeta } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('备份文件已损坏或不是有效的备份包');
  }
  const manifestRaw = files[MANIFEST_FILE];
  const dataRaw = files[DATA_FILE];
  if (!manifestRaw) throw new Error(`备份文件缺少 ${MANIFEST_FILE}`);
  if (!dataRaw) throw new Error(`备份文件缺少 ${DATA_FILE}`);

  let meta: BackupMeta;
  try {
    meta = JSON.parse(strFromU8(manifestRaw)) as BackupMeta;
  } catch {
    throw new Error(`备份文件的 ${MANIFEST_FILE} 不是有效的 JSON`);
  }
  if (
    typeof meta !== 'object' || meta === null ||
    typeof meta.schemaVersion !== 'number' ||
    typeof meta.appVersion !== 'string' ||
    typeof meta.exportedAt !== 'string'
  ) {
    throw new Error(`备份文件的 ${MANIFEST_FILE} 格式不正确`);
  }
  if (meta.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new Error(
      `备份文件的 schema 版本不受支持：${meta.schemaVersion}（仅支持版本 ${BACKUP_SCHEMA_VERSION}）`,
    );
  }

  let data: BackupData;
  try {
    data = JSON.parse(strFromU8(dataRaw)) as BackupData;
  } catch {
    throw new Error(`备份文件的 ${DATA_FILE} 不是有效的 JSON`);
  }
  if (typeof data !== 'object' || data === null) {
    throw new Error(`备份文件的 ${DATA_FILE} 格式不正确`);
  }
  for (const key of BACKUP_TABLE_KEYS) {
    if (!Array.isArray(data[key])) {
      throw new Error(`备份文件缺少数据表 ${key}`);
    }
  }
  const versionRow = (data.schema_meta as unknown[]).find(
    (row) => typeof row === 'object' && row !== null && (row as BackupSchemaMetaRow).key === SCHEMA_VERSION_KEY,
  ) as BackupSchemaMetaRow | undefined;
  if (!versionRow || String(versionRow.value) !== String(BACKUP_SCHEMA_VERSION)) {
    throw new Error('备份文件的 schema 版本信息缺失或不一致');
  }
  for (const key of BACKUP_TABLE_KEYS) {
    validateTableRows(key, data[key]);
  }
  validateSettingsRows(data.settings);
  return { data, meta };
}

/** Dump every row of all six tables with their raw snake_case fields. */
export function collectBackupData(db: BetterSqlite3.Database): BackupData {
  return {
    skus: db.prepare('SELECT * FROM skus ORDER BY id ASC').all() as BackupSkuRow[],
    sku_snapshots: db.prepare('SELECT * FROM sku_snapshots ORDER BY id ASC').all() as BackupSnapshotRow[],
    shipments: db.prepare('SELECT * FROM shipments ORDER BY id ASC').all() as BackupShipmentRow[],
    shipment_items: db.prepare('SELECT * FROM shipment_items ORDER BY id ASC').all() as BackupShipmentItemRow[],
    settings: db.prepare('SELECT * FROM settings ORDER BY key ASC').all() as BackupSettingRow[],
    schema_meta: db.prepare('SELECT * FROM schema_meta ORDER BY key ASC').all() as BackupSchemaMetaRow[],
  };
}

// Child-first delete order keeps foreign keys satisfiable while clearing.
const DELETE_TABLES = [
  'shipment_items',
  'shipments',
  'sku_snapshots',
  'skus',
  'settings',
  'schema_meta',
] as const;

// Parent-first insert order; ids are restored explicitly so cross-table
// references (sku_id, shipment_id) keep pointing at the same rows.
const INSERT_ROWS: Record<(typeof BACKUP_TABLE_KEYS)[number], (row: unknown) => unknown[]> = {
  skus: (row) => {
    const r = row as BackupSkuRow;
    return [r.id, r.code, r.name, r.status, r.note, r.created_at, r.updated_at];
  },
  sku_snapshots: (row) => {
    const r = row as BackupSnapshotRow;
    return [
      r.id, r.sku_id, r.snapshot_date, r.sales_7d, r.sales_30d, r.sales_90d,
      r.fba_stock, r.created_at, r.updated_at,
    ];
  },
  shipments: (row) => {
    const r = row as BackupShipmentRow;
    return [
      r.id, r.shipment_no, r.ship_date, r.status, r.received_date,
      r.note, r.created_at, r.updated_at,
    ];
  },
  shipment_items: (row) => {
    const r = row as BackupShipmentItemRow;
    return [r.id, r.shipment_id, r.sku_id, r.qty];
  },
  settings: (row) => {
    const r = row as BackupSettingRow;
    return [r.key, r.value];
  },
  schema_meta: (row) => {
    const r = row as BackupSchemaMetaRow;
    return [r.key, r.value];
  },
};

const INSERT_SQL: Record<(typeof BACKUP_TABLE_KEYS)[number], string> = {
  skus:
    'INSERT INTO skus (id, code, name, status, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  sku_snapshots:
    `INSERT INTO sku_snapshots (id, sku_id, snapshot_date, sales_7d, sales_30d, sales_90d, fba_stock, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  shipments:
    `INSERT INTO shipments (id, shipment_no, ship_date, status, received_date, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  shipment_items:
    'INSERT INTO shipment_items (id, shipment_id, sku_id, qty) VALUES (?, ?, ?, ?)',
  settings: 'INSERT INTO settings (key, value) VALUES (?, ?)',
  schema_meta: 'INSERT INTO schema_meta (key, value) VALUES (?, ?)',
};

/**
 * Replace the whole database content with the given dump in one transaction.
 * Foreign keys stay enabled: deletes run child-first and inserts parent-first
 * with the backed-up ids, so every constraint is checked as it is written and
 * any failure (foreign key, UNIQUE, CHECK) rolls back leaving the old data
 * untouched. `PRAGMA foreign_keys` cannot be toggled inside a transaction, so
 * enforcement is simply kept on — the end state matches the brief's
 * "re-enables foreign keys".
 */
export function replaceAllData(db: BetterSqlite3.Database, data: BackupData): void {
  db.pragma('foreign_keys = ON');
  const restore = db.transaction(() => {
    for (const table of DELETE_TABLES) {
      db.prepare(`DELETE FROM ${table}`).run();
    }
    for (const table of BACKUP_TABLE_KEYS) {
      const insert = db.prepare(INSERT_SQL[table]);
      for (const row of data[table]) {
        insert.run(...INSERT_ROWS[table](row));
      }
    }
  });
  try {
    restore();
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(`恢复备份失败，已保留原数据：${detail}`);
  }
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local-time YYYYMMDD / HHMMSS stamps for backup file names. */
function stampParts(at: Date): { date: string; time: string } {
  return {
    date: `${at.getFullYear()}${pad2(at.getMonth() + 1)}${pad2(at.getDate())}`,
    time: `${pad2(at.getHours())}${pad2(at.getMinutes())}${pad2(at.getSeconds())}`,
  };
}

function backupFileName(at: Date): string {
  const { date, time } = stampParts(at);
  return `${BACKUP_FILE_PREFIX}${date}-${time}.zip`;
}

/**
 * Delete the oldest `amazon-inventory-backup-*` files beyond the retention
 * count. File names embed YYYYMMDD-HHMMSS, so ascending name order is
 * chronological order.
 */
export function rotateBackups(dir: string, retention: number): void {
  if (!fs.existsSync(dir)) return;
  const names = fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.startsWith(BACKUP_FILE_PREFIX))
    .map((entry) => entry.name)
    .sort();
  const keep = Math.max(retention, 0);
  for (let index = 0; index < names.length - keep; index += 1) {
    fs.unlinkSync(path.join(dir, names[index]));
  }
}

export function createBackupService(deps: BackupServiceDeps): BackupService {
  const now = (): Date => (deps.now ? deps.now() : new Date());

  function schemaVersionOf(data: BackupData): number {
    const row = data.schema_meta.find((entry) => entry.key === SCHEMA_VERSION_KEY);
    const version = row && row.value !== null ? Number(row.value) : Number.NaN;
    if (!Number.isFinite(version)) {
      throw new Error('数据库缺少 schema 版本信息，无法生成备份');
    }
    return version;
  }

  function buildMeta(data: BackupData, at: Date): BackupMeta {
    return {
      appVersion: deps.appVersion,
      schemaVersion: schemaVersionOf(data),
      exportedAt: at.toISOString(),
      counts: {
        skus: data.skus.length,
        sku_snapshots: data.sku_snapshots.length,
        shipments: data.shipments.length,
        shipment_items: data.shipment_items.length,
        settings: data.settings.length,
        schema_meta: data.schema_meta.length,
      },
    };
  }

  function writeBackup(target: string, at: Date): void {
    const data = collectBackupData(deps.db);
    fs.mkdirSync(deps.backupDir, { recursive: true });
    fs.writeFileSync(target, createBackupPackage(data, buildMeta(data, at)));
  }

  function hasBackupOn(dateStamp: string): boolean {
    if (!fs.existsSync(deps.backupDir)) return false;
    const prefix = `${BACKUP_FILE_PREFIX}${dateStamp}-`;
    return fs.readdirSync(deps.backupDir).some((name) => name.startsWith(prefix));
  }

  return {
    async exportBackup(): Promise<string | null> {
      const at = now();
      const target = await deps.dialogs.showSaveDialog({
        title: '导出备份',
        defaultPath: backupFileName(at),
        filters: BACKUP_FILTERS,
      });
      if (!target) return null;
      writeBackup(target, at);
      return target;
    },

    async previewImport(): Promise<BackupPreview | null> {
      const file = await deps.dialogs.showOpenDialog({ title: '导入备份', filters: BACKUP_FILTERS });
      if (!file) return null;
      const { data, meta } = parseBackupPackage(fs.readFileSync(file));
      const warnings: string[] = [];
      if (meta.appVersion !== deps.appVersion) {
        warnings.push(`备份由不同版本的应用导出：${meta.appVersion}（当前 ${deps.appVersion}）`);
      }
      if (data.skus.length === 0) {
        warnings.push('备份不包含任何 SKU 数据，导入后将清空现有数据');
      }
      const summary = {
        exportedAt: meta.exportedAt,
        skus: data.skus.length,
        snapshots: data.sku_snapshots.length,
        shipments: data.shipments.length,
        settings: data.settings.length,
      };
      return { token: deps.pending.set({ data, meta }), summary, warnings };
    },

    async commitImport(token: string): Promise<{ skus: number; snapshots: number; shipments: number }> {
      const payload = deps.pending.take(token);
      if (!payload) throw new Error('导入预览已失效，请重新选择备份文件并预览');
      const at = now();
      // Retention is read before the restore so a settings failure surfaces
      // before any data is replaced; using pre-restore settings for this
      // one-time housekeeping is an accepted difference.
      const retention = deps.settingsRepo.get().autoBackupRetention;
      // Safety net: capture the current data before anything is replaced.
      writeBackup(path.join(deps.backupDir, backupFileName(at)), at);
      replaceAllData(deps.db, payload.data);
      try {
        rotateBackups(deps.backupDir, retention);
      } catch (error) {
        // Rotation is housekeeping; it must never turn a successful restore
        // into a reported import failure.
        console.error('恢复备份后轮转自动备份失败', error);
      }
      return {
        skus: payload.data.skus.length,
        snapshots: payload.data.sku_snapshots.length,
        shipments: payload.data.shipments.length,
      };
    },

    async autoBackup(): Promise<string | null> {
      const at = now();
      if (hasBackupOn(stampParts(at).date)) return null;
      const target = path.join(deps.backupDir, backupFileName(at));
      writeBackup(target, at);
      rotateBackups(deps.backupDir, deps.settingsRepo.get().autoBackupRetention);
      return target;
    },

    async openBackupsFolder(): Promise<void> {
      const openPath = deps.dialogs.openPath;
      if (!openPath) throw new Error('当前环境不支持打开备份文件夹');
      const error = await openPath(deps.backupDir);
      if (error) throw new Error(`打开备份文件夹失败：${error}`);
    },
  };
}
