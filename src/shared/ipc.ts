import type { SkuMetrics } from './calc';
import type { DashboardData } from './dashboard';
import type { RankingOptions, SalesRankingGroups, SalesRankingRow, SlowRankingGroups, SlowRankingRow } from './rankings';
import type {
  SalesWindow,
  Settings,
  Shipment,
  ShipmentInput,
  ShipmentStatus,
  Sku,
  SkuInput,
  Snapshot,
  SnapshotInput,
} from './types';
import type { DataImportPreview, ShipmentImportPreview } from '../main/services/excel';
import type { BackupPreview } from '../main/services/backup';
import type { UpdateState } from '../main/services/updates';

export type { UpdateState };

/**
 * IPC channel names shared by the main handlers, the preload bridge and the
 * renderer. Channel strings are part of the app contract and never renamed.
 */
export const IPC = {
  skus: {
    list: 'skus:list',
    get: 'skus:get',
    listWithMetrics: 'skus:listWithMetrics',
    getDetail: 'skus:getDetail',
    create: 'skus:create',
    update: 'skus:update',
  },
  snapshots: {
    entryRows: 'snapshots:entryRows',
    saveBatch: 'snapshots:saveBatch',
    listBySku: 'snapshots:listBySku',
  },
  shipments: {
    list: 'shipments:list',
    create: 'shipments:create',
    update: 'shipments:update',
    setStatus: 'shipments:setStatus',
    delete: 'shipments:delete',
  },
  dashboard: {
    get: 'dashboard:get',
  },
  rankings: {
    sales: 'rankings:sales',
    slow: 'rankings:slow',
  },
  settings: {
    get: 'settings:get',
    update: 'settings:update',
    reset: 'settings:reset',
    getInfo: 'settings:getInfo',
  },
  excel: {
    saveDataTemplate: 'excel:saveDataTemplate',
    saveShipmentTemplate: 'excel:saveShipmentTemplate',
    previewDataImport: 'excel:previewDataImport',
    commitDataImport: 'excel:commitDataImport',
    previewShipmentImport: 'excel:previewShipmentImport',
    commitShipmentImport: 'excel:commitShipmentImport',
    exportSales: 'excel:exportSales',
    exportSlow: 'excel:exportSlow',
  },
  backup: {
    export: 'backup:export',
    previewImport: 'backup:previewImport',
    commitImport: 'backup:commitImport',
    openFolder: 'backup:openFolder',
  },
  updates: {
    check: 'updates:check',
    getState: 'updates:getState',
    dismiss: 'updates:dismiss',
    openRelease: 'updates:openRelease',
  },
} as const;

/** Flat list of every invoke channel; registerIpc validates against it. */
export const IPC_CHANNELS: readonly string[] = Object.values(IPC).flatMap((group) =>
  Object.values(group),
);

/**
 * Event channel pushed from main to the renderer whenever the update state
 * changes (e.g. after the startup auto-check). Main only sends it; the preload
 * bridge subscribes via `window.api.onUpdateStateChanged`.
 */
export const UPDATES_STATE_CHANGED_CHANNEL = 'updates:stateChanged';

/** Version, schema and data locations reported by `settings.getInfo`. */
export interface AppInfo {
  version: string;
  schemaVersion: number;
  dbPath: string;
  backupDir: string;
}

/** One row of the manual data-entry grid for the chosen date. */
export interface EntryRow {
  sku: Sku;
  /** Snapshot stored for the requested date; null when none exists yet. */
  snapshot: Snapshot | null;
  /** Most recent snapshot of any date, used to prefill and show staleness. */
  lastSnapshot: Snapshot | null;
  /** Days from the last snapshot date to today; null without any snapshot. */
  dataAgeDays: number | null;
}

/** One row of the SKU list: the SKU, its latest snapshot and full metrics. */
export interface SkuListRow {
  sku: Sku;
  latest: Snapshot | null;
  metrics: SkuMetrics;
}

/** Detail payload of a single SKU: history, metrics and related shipments. */
export interface SkuDetail {
  sku: Sku;
  snapshots: Snapshot[];
  metrics: SkuMetrics | null;
  shipments: Shipment[];
}

/**
 * The typed contract the renderer calls through the preload bridge. Every
 * method maps 1:1 onto an `IPC` channel and returns a promise because IPC
 * round-trips are always asynchronous.
 */
export interface AppApi {
  skus: {
    list(): Promise<Sku[]>;
    get(id: number): Promise<Sku | null>;
    listWithMetrics(): Promise<SkuListRow[]>;
    getDetail(id: number): Promise<SkuDetail>;
    create(input: SkuInput): Promise<Sku>;
    update(id: number, input: SkuInput): Promise<Sku>;
  };
  snapshots: {
    entryRows(date: string): Promise<EntryRow[]>;
    saveBatch(rows: SnapshotInput[]): Promise<{ saved: number }>;
    listBySku(skuId: number): Promise<Snapshot[]>;
  };
  shipments: {
    list(): Promise<Shipment[]>;
    create(input: ShipmentInput): Promise<Shipment>;
    update(id: number, input: ShipmentInput): Promise<Shipment>;
    /** Marks a shipment received with today as the received date. */
    setStatus(id: number, status: ShipmentStatus): Promise<Shipment>;
    delete(id: number): Promise<void>;
  };
  dashboard: {
    get(): Promise<DashboardData>;
  };
  rankings: {
    sales(days: SalesWindow, options?: RankingOptions): Promise<SalesRankingGroups>;
    slow(days: SalesWindow, options?: RankingOptions): Promise<SlowRankingGroups>;
  };
  settings: {
    get(): Promise<Settings>;
    update(patch: Partial<Settings>): Promise<Settings>;
    reset(): Promise<Settings>;
    getInfo(): Promise<AppInfo>;
  };
  excel: {
    saveDataTemplate(): Promise<string | null>;
    saveShipmentTemplate(): Promise<string | null>;
    previewDataImport(): Promise<DataImportPreview | null>;
    commitDataImport(token: string): Promise<{ saved: number }>;
    previewShipmentImport(): Promise<ShipmentImportPreview | null>;
    commitShipmentImport(token: string): Promise<{ saved: number }>;
    exportSales(rows: SalesRankingRow[], days: SalesWindow): Promise<string | null>;
    exportSlow(rows: SlowRankingRow[], days: SalesWindow): Promise<string | null>;
  };
  backup: {
    export(): Promise<string | null>;
    previewImport(): Promise<BackupPreview | null>;
    commitImport(token: string): Promise<{ skus: number; snapshots: number; shipments: number }>;
    openFolder(): Promise<void>;
  };
  updates: {
    check(mode?: 'auto' | 'manual'): Promise<UpdateState>;
    getState(): Promise<UpdateState>;
    dismiss(version: string): Promise<void>;
    openRelease(url: string): Promise<boolean>;
  };
}

/**
 * Renderer-only members the preload bridge adds on top of `AppApi`: the
 * main process pushes `UPDATES_STATE_CHANGED_CHANNEL` events that have no
 * invoke handler.
 */
export interface AppApiEvents {
  /** Subscribe to update-state pushes; the returned function unsubscribes. */
  onUpdateStateChanged(callback: (state: UpdateState) => void): () => void;
}
