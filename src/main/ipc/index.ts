import { buildSkuMetrics } from '../../shared/calc';
import type { RankingSource } from '../../shared/calc';
import { buildDashboardData } from '../../shared/dashboard';
import { daysBetween, isValidISODate, todayISO } from '../../shared/dates';
import { IPC, IPC_CHANNELS } from '../../shared/ipc';
import type { AppApi, AppInfo, EntryRow, SkuDetail, SkuListRow } from '../../shared/ipc';
import { buildSalesRanking, buildSlowRanking } from '../../shared/rankings';
import type { RankingOptions } from '../../shared/rankings';
import type { SnapshotInput, SnapshotWithSku } from '../../shared/types';
import type { BackupService } from '../services/backup';
import type { ExcelService } from '../services/excel';
import type { UpdateService } from '../services/updates';
import type { SettingsRepository } from '../db/repositories/settings';
import type { ShipmentRepository } from '../db/repositories/shipments';
import type { SkuRepository } from '../db/repositories/skus';
import type { SnapshotRepository } from '../db/repositories/snapshots';
import { buildRankingSources } from './sources';

/** Repositories the API reads and writes through; see the db repositories. */
export interface AppApiRepos {
  skus: SkuRepository;
  snapshots: SnapshotRepository;
  shipments: ShipmentRepository;
  settings: SettingsRepository;
}

/** Services the API delegates to; see the main services. */
export interface AppApiServices {
  excel: ExcelService;
  backup: BackupService;
  updates: UpdateService;
}

export interface AppApiDeps {
  repos: AppApiRepos;
  services: AppApiServices;
  appInfo: AppInfo;
  /** Injected "today" for metrics, dashboards and the received date; defaults to the local date. */
  today?: () => string;
}

/**
 * Loosely-typed Electron-free seam for `ipcMain`; the entry passes the real
 * one and tests pass a recorder.
 */
export interface IpcRegistrar {
  handle(channel: string, listener: (...args: any[]) => unknown): void;
}

/** An invoke handler extracted from the API; the event argument is stripped away. */
type IpcHandler = (...args: any[]) => unknown;

function requireNonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`快照数据无效：${label}`);
  }
  return value;
}

function requirePositiveInteger(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`快照数据无效：${label}`);
  }
  return value;
}

function requireNonNegativeIntegerOrNull(value: unknown, label: string): number | null {
  if (value !== null && (typeof value !== 'number' || !Number.isInteger(value) || value < 0)) {
    throw new Error(`快照数据无效：${label}`);
  }
  return value as number | null;
}

/**
 * Renderer rows are untrusted and the schema cannot reject bad dates or
 * TEXT-in-INTEGER-column values, so the IPC boundary validates the whole batch
 * before the repository is called: one bad row must never be written (the
 * latest snapshot then feeds `daysBetween` and would break every data view).
 * Strict `Number.isInteger` keeps strings, floats and NaN out.
 */
export function validateSnapshotRows(rows: unknown): SnapshotInput[] {
  if (!Array.isArray(rows)) {
    throw new Error('快照数据无效：必须是数组');
  }
  const validated: SnapshotInput[] = [];
  for (const [index, row] of rows.entries()) {
    const position = `第 ${index + 1} 行`;
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new Error(`快照数据无效：${position} 不是对象`);
    }
    const record = row as Record<string, unknown>;
    const snapshotDate = record.snapshotDate;
    if (typeof snapshotDate !== 'string' || !isValidISODate(snapshotDate)) {
      throw new Error(`快照数据无效：${position} snapshotDate`);
    }
    validated.push({
      skuId: requirePositiveInteger(record.skuId, `${position} skuId`),
      snapshotDate,
      sales7d: requireNonNegativeInteger(record.sales7d, `${position} sales7d`),
      sales30d: requireNonNegativeIntegerOrNull(record.sales30d, `${position} sales30d`),
      sales90d: requireNonNegativeIntegerOrNull(record.sales90d, `${position} sales90d`),
      fbaStock: requireNonNegativeInteger(record.fbaStock, `${position} fbaStock`),
    });
  }
  return validated;
}

/**
 * Build the domain API behind the IPC contract. Repositories and services are
 * injected; every method re-reads its sources so results are never cached
 * across calls.
 */
export function createAppApi(deps: AppApiDeps): AppApi {
  const { repos, services, appInfo } = deps;
  const today = (): string => (deps.today ? deps.today() : todayISO());

  /** Fresh ranking sources plus the total in-transit quantity across all SKUs. */
  function gatherSources(): { sources: RankingSource[]; inTransitQty: number } {
    const inTransit = repos.shipments.inTransitBySku();
    let inTransitQty = 0;
    for (const qty of inTransit.values()) {
      inTransitQty += qty;
    }
    const sources = buildRankingSources(repos.skus.list(), repos.snapshots.listAll(), inTransit);
    return { sources, inTransitQty };
  }

  /** One entry row per active/paused SKU joined with its snapshots for `date`. */
  function buildEntryRows(date: string): EntryRow[] {
    const forDate = new Map<number, SnapshotWithSku>();
    for (const snapshot of repos.snapshots.listForDate(date)) {
      forDate.set(snapshot.skuId, snapshot);
    }
    const latestBySku = new Map<number, SnapshotWithSku>();
    for (const snapshot of repos.snapshots.latestForAll()) {
      latestBySku.set(snapshot.skuId, snapshot);
    }
    const todayStr = today();
    const rows: EntryRow[] = [];
    for (const sku of repos.skus.list()) {
      if (sku.status === 'discontinued') continue;
      const lastSnapshot = latestBySku.get(sku.id) ?? null;
      rows.push({
        sku,
        snapshot: forDate.get(sku.id) ?? null,
        lastSnapshot,
        dataAgeDays: lastSnapshot === null ? null : daysBetween(lastSnapshot.snapshotDate, todayStr),
      });
    }
    return rows;
  }

  /** History, metrics and shipments that contain at least one line of this SKU. */
  function buildSkuDetail(id: number): SkuDetail {
    const sku = repos.skus.getById(id);
    if (sku === null) {
      throw new Error(`SKU 不存在：${id}`);
    }
    const { sources } = gatherSources();
    const source = sources.find((item) => item.sku.id === id);
    const latest = source ? source.latest : null;
    const inTransit = source ? source.inTransit : 0;
    const metrics = buildSkuMetrics(sku, latest, inTransit, today(), repos.settings.get());
    const shipments = repos.shipments
      .list()
      .filter((shipment) => shipment.items.some((item) => item.skuId === id));
    return { sku, snapshots: repos.snapshots.listBySku(id), metrics, shipments };
  }

  const api: AppApi = {
    skus: {
      list: async () => repos.skus.list(),
      get: async (id) => repos.skus.getById(id),
      listWithMetrics: async (): Promise<SkuListRow[]> => {
        const settings = repos.settings.get();
        const todayStr = today();
        return gatherSources().sources.map(({ sku, latest, inTransit }) => ({
          sku,
          latest,
          metrics: buildSkuMetrics(sku, latest, inTransit, todayStr, settings),
        }));
      },
      getDetail: async (id) => buildSkuDetail(id),
      create: async (input) => repos.skus.create(input),
      update: async (id, input) => repos.skus.update(id, input),
    },
    snapshots: {
      entryRows: async (date) => buildEntryRows(date),
      saveBatch: async (rows) => {
        const validated = validateSnapshotRows(rows);
        return { saved: repos.snapshots.upsertMany(validated) };
      },
      listBySku: async (skuId) => repos.snapshots.listBySku(skuId),
    },
    shipments: {
      list: async () => repos.shipments.list(),
      create: async (input) => repos.shipments.create(input),
      update: async (id, input) => repos.shipments.update(id, input),
      // The received date is always the current day; switching back to
      // in_transit passes null and the repository clears it anyway.
      setStatus: async (id, status) =>
        repos.shipments.setStatus(id, status, status === 'received' ? today() : null),
      delete: async (id) => {
        repos.shipments.delete(id);
      },
    },
    dashboard: {
      get: async () => {
        const { sources, inTransitQty } = gatherSources();
        return buildDashboardData(sources, inTransitQty, today(), repos.settings.get());
      },
    },
    rankings: {
      sales: async (days, options?: RankingOptions) =>
        buildSalesRanking(gatherSources().sources, days, today(), repos.settings.get(), options),
      slow: async (days, options?: RankingOptions) =>
        buildSlowRanking(gatherSources().sources, days, today(), repos.settings.get(), options),
    },
    settings: {
      get: async () => repos.settings.get(),
      update: async (patch) => repos.settings.update(patch),
      reset: async () => repos.settings.reset(),
      getInfo: async () => ({ ...appInfo }),
    },
    excel: {
      saveDataTemplate: () => services.excel.saveDataTemplate(),
      saveShipmentTemplate: () => services.excel.saveShipmentTemplate(),
      previewDataImport: () => services.excel.previewDataImport(),
      commitDataImport: (token) => services.excel.commitDataImport(token),
      previewShipmentImport: () => services.excel.previewShipmentImport(),
      commitShipmentImport: (token) => services.excel.commitShipmentImport(token),
      exportSales: (rows, days) => services.excel.exportSalesRanking(rows, days),
      exportSlow: (rows, days) => services.excel.exportSlowRanking(rows, days),
    },
    backup: {
      export: () => services.backup.exportBackup(),
      previewImport: () => services.backup.previewImport(),
      commitImport: (token) => services.backup.commitImport(token),
      openFolder: () => services.backup.openBackupsFolder(),
    },
    updates: {
      check: (mode) => services.updates.check(mode ?? 'manual'),
      getState: async () => services.updates.getState(),
      dismiss: (version) => services.updates.dismiss(version),
      openRelease: (url) => services.updates.openReleasePage(url),
    },
  };
  return api;
}

/**
 * Register every contract channel on `ipcMain`. Iterating `IPC_CHANNELS` both
 * drives the registration and validates that no handler is missing — a channel
 * without a handler aborts startup instead of failing silently per call.
 */
export function registerIpc(ipcMain: IpcRegistrar, api: AppApi): void {
  const handlers = new Map<string, IpcHandler>([
    [IPC.skus.list, api.skus.list],
    [IPC.skus.get, api.skus.get],
    [IPC.skus.listWithMetrics, api.skus.listWithMetrics],
    [IPC.skus.getDetail, api.skus.getDetail],
    [IPC.skus.create, api.skus.create],
    [IPC.skus.update, api.skus.update],
    [IPC.snapshots.entryRows, api.snapshots.entryRows],
    [IPC.snapshots.saveBatch, api.snapshots.saveBatch],
    [IPC.snapshots.listBySku, api.snapshots.listBySku],
    [IPC.shipments.list, api.shipments.list],
    [IPC.shipments.create, api.shipments.create],
    [IPC.shipments.update, api.shipments.update],
    [IPC.shipments.setStatus, api.shipments.setStatus],
    [IPC.shipments.delete, api.shipments.delete],
    [IPC.dashboard.get, api.dashboard.get],
    [IPC.rankings.sales, api.rankings.sales],
    [IPC.rankings.slow, api.rankings.slow],
    [IPC.settings.get, api.settings.get],
    [IPC.settings.update, api.settings.update],
    [IPC.settings.reset, api.settings.reset],
    [IPC.settings.getInfo, api.settings.getInfo],
    [IPC.excel.saveDataTemplate, api.excel.saveDataTemplate],
    [IPC.excel.saveShipmentTemplate, api.excel.saveShipmentTemplate],
    [IPC.excel.previewDataImport, api.excel.previewDataImport],
    [IPC.excel.commitDataImport, api.excel.commitDataImport],
    [IPC.excel.previewShipmentImport, api.excel.previewShipmentImport],
    [IPC.excel.commitShipmentImport, api.excel.commitShipmentImport],
    [IPC.excel.exportSales, api.excel.exportSales],
    [IPC.excel.exportSlow, api.excel.exportSlow],
    [IPC.backup.export, api.backup.export],
    [IPC.backup.previewImport, api.backup.previewImport],
    [IPC.backup.commitImport, api.backup.commitImport],
    [IPC.backup.openFolder, api.backup.openFolder],
    [IPC.updates.check, api.updates.check],
    [IPC.updates.getState, api.updates.getState],
    [IPC.updates.dismiss, api.updates.dismiss],
    [IPC.updates.openRelease, api.updates.openRelease],
  ]);

  for (const channel of IPC_CHANNELS) {
    const handler = handlers.get(channel);
    if (typeof handler !== 'function') {
      throw new Error(`IPC 处理器缺失：${channel}`);
    }
    // ipcMain.handle invokes the listener with the event first; the API
    // methods take only domain arguments, so the event is stripped here.
    ipcMain.handle(channel, (_event, ...args) => handler(...args));
  }
}
