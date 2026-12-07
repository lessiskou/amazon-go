// tests/unit/ipc.test.ts
import { describe, expect, it, vi } from 'vitest';
import { IPC } from '../../src/shared/ipc';
import { createAppApi, registerIpc } from '../../src/main/ipc';
import { buildRankingSources } from '../../src/main/ipc/sources';
import { makeSettings, makeSku, makeSnapshot } from '../helpers';

const api = createAppApi({
  repos: {
    skus: { list: () => [makeSku()] } as any,
    snapshots: { listAll: () => [], latestForAll: () => [] } as any,
    shipments: { list: () => [], inTransitBySku: () => new Map() } as any,
    settings: { get: () => makeSettings(), update: vi.fn(), reset: vi.fn() } as any,
  },
  services: { excel: {} as any, backup: {} as any, updates: {} as any },
  appInfo: { version: '0.1.0', schemaVersion: 1, dbPath: ':memory:', backupDir: 'backups' },
  today: () => '2026-12-02',
});

it('exposes domain methods and registers the expected channels', async () => {
  expect(await api.skus.list()).toHaveLength(1);
  const handlers = new Map<string, Function>();
  registerIpc({ handle: vi.fn((channel, fn) => handlers.set(channel, fn)) } as any, api);
  expect(handlers.has(IPC.skus.list)).toBe(true);
  expect(handlers.has(IPC.skus.getDetail)).toBe(true);
  expect(handlers.has(IPC.snapshots.saveBatch)).toBe(true);
  expect(handlers.has(IPC.settings.getInfo)).toBe(true);
  expect(handlers.has(IPC.updates.check)).toBe(true);
});

describe('buildRankingSources', () => {
  it('groups snapshots by SKU, sorts by date and derives latest/previous/inTransit', () => {
    const sku1 = makeSku({ id: 1 });
    const sku2 = makeSku({ id: 2, code: 'TEST-02' });
    const snap = (id: number, skuId: number, date: string) => ({
      ...makeSnapshot({ id, skuId, snapshotDate: date }),
      sku: skuId === 1 ? sku1 : sku2,
    });
    // Deliberately out of order to prove the builder sorts internally.
    const snapshots = [snap(12, 1, '2026-12-03'), snap(11, 1, '2026-12-01'), snap(13, 2, '2026-11-20')];

    const sources = buildRankingSources([sku1, sku2], snapshots, new Map([[1, 30]]));

    expect(sources).toHaveLength(2);
    expect(sources[0].latest?.id).toBe(12);
    expect(sources[0].previous?.id).toBe(11);
    expect(sources[0].inTransit).toBe(30);
    expect(sources[1].latest?.id).toBe(13);
    expect(sources[1].previous).toBeNull();
    expect(sources[1].inTransit).toBe(0);
  });

  it('keeps a source for every SKU even without snapshots', () => {
    const sources = buildRankingSources([makeSku()], [], new Map());
    expect(sources).toHaveLength(1);
    expect(sources[0].latest).toBeNull();
    expect(sources[0].previous).toBeNull();
  });
});

describe('createAppApi domain handlers', () => {
  function makeApi(reposOverride: Record<string, unknown> = {}, today = () => '2026-12-05') {
    return createAppApi({
      repos: {
        skus: { list: () => [], getById: () => null, create: vi.fn(), update: vi.fn() },
        snapshots: { listForDate: () => [], latestForAll: () => [], listAll: () => [], listBySku: () => [], upsertMany: vi.fn() },
        shipments: { list: () => [], inTransitBySku: () => new Map(), setStatus: vi.fn() },
        settings: { get: () => makeSettings(), update: vi.fn(), reset: vi.fn() },
        ...reposOverride,
      },
      services: { excel: {}, backup: {}, updates: {} },
      appInfo: { version: '0.1.0', schemaVersion: 1, dbPath: ':memory:', backupDir: 'backups' },
      today,
    } as any) as any;
  }

  it('entryRows joins active/paused SKUs with their date snapshot, latest snapshot and data age', async () => {
    const sku1 = makeSku({ id: 1 });
    const sku2 = makeSku({ id: 2, code: 'TEST-02' });
    const sku3 = makeSku({ id: 3, code: 'TEST-03', status: 'discontinued' });
    const dated = { ...makeSnapshot({ id: 11, skuId: 1, snapshotDate: '2026-12-01' }), sku: sku1 };
    const latest = { ...makeSnapshot({ id: 12, skuId: 1, snapshotDate: '2026-12-02' }), sku: sku1 };
    const api = makeApi({
      skus: { list: () => [sku1, sku2, sku3] },
      snapshots: { listForDate: () => [dated], latestForAll: () => [latest] },
    });

    const rows = await api.snapshots.entryRows('2026-12-01');

    // Discontinued SKUs are excluded from the entry grid.
    expect(rows.map((row: any) => row.sku.id)).toEqual([1, 2]);
    expect(rows[0].snapshot?.id).toBe(11);
    expect(rows[0].lastSnapshot?.id).toBe(12);
    expect(rows[0].dataAgeDays).toBe(3); // 2026-12-02 → today 2026-12-05
    expect(rows[1].snapshot).toBeNull();
    expect(rows[1].lastSnapshot).toBeNull();
    expect(rows[1].dataAgeDays).toBeNull();
  });

  it('getDetail filters shipments to those containing the SKU and rejects unknown ids', async () => {
    const sku = makeSku({ id: 1 });
    const snapshot = { ...makeSnapshot(), sku };
    const shipments = [
      { id: 1, items: [{ id: 1, skuId: 1, qty: 10 }] },
      { id: 2, items: [{ id: 2, skuId: 2, qty: 5 }] },
      { id: 3, items: [{ id: 3, skuId: 2, qty: 5 }, { id: 4, skuId: 1, qty: 2 }] },
    ];
    const api = makeApi({
      skus: { list: () => [sku], getById: (id: number) => (id === 1 ? sku : null) },
      snapshots: { listAll: () => [snapshot], latestForAll: () => [snapshot], listBySku: () => [makeSnapshot()] },
      shipments: { list: () => shipments, inTransitBySku: () => new Map() },
    });

    const detail = await api.skus.getDetail(1);
    expect(detail.sku.id).toBe(1);
    expect(detail.snapshots).toHaveLength(1);
    expect(detail.metrics).not.toBeNull();
    expect(detail.metrics.alertLevel).toBe('urgent'); // cover 100/10 = 10 < urgentDays 15
    expect(detail.shipments.map((shipment: any) => shipment.id)).toEqual([1, 3]);

    await expect(api.skus.getDetail(999)).rejects.toThrow('SKU 不存在：999');
  });

  it('setStatus hands the repo today as receivedDate when receiving and null otherwise', async () => {
    const setStatus = vi.fn();
    const api = makeApi({ shipments: { list: () => [], inTransitBySku: () => new Map(), setStatus } });

    await api.shipments.setStatus(1, 'received');
    expect(setStatus).toHaveBeenCalledWith(1, 'received', '2026-12-05');

    await api.shipments.setStatus(1, 'in_transit');
    expect(setStatus).toHaveBeenCalledWith(1, 'in_transit', null);
  });

  it('saveBatch writes rows via upsertMany and reports the saved count', async () => {
    const upsertMany = vi.fn(() => 3);
    const api = makeApi({ snapshots: { listForDate: () => [], latestForAll: () => [], listAll: () => [], listBySku: () => [], upsertMany } });
    const rows = [{ skuId: 1, snapshotDate: '2026-12-01', sales7d: 1, sales30d: null, sales90d: null, fbaStock: 2 }];

    await expect(api.snapshots.saveBatch(rows)).resolves.toEqual({ saved: 3 });
    expect(upsertMany).toHaveBeenCalledWith(rows);
  });

  it('saveBatch rejects garbage rows with a Chinese error and writes nothing', async () => {
    const upsertMany = vi.fn(() => 1);
    const api = makeApi({ snapshots: { listForDate: () => [], latestForAll: () => [], listAll: () => [], listBySku: () => [], upsertMany } });

    // (a) garbage snapshotDate
    await expect(
      api.snapshots.saveBatch([{ skuId: 1, snapshotDate: '2026-13-99', sales7d: 1, sales30d: null, sales90d: null, fbaStock: 2 }]),
    ).rejects.toThrow('快照数据无效：第 1 行 snapshotDate');
    // (b) string sales value
    await expect(
      api.snapshots.saveBatch([{ skuId: 1, snapshotDate: '2026-12-01', sales7d: '70', sales30d: null, sales90d: null, fbaStock: 2 }]),
    ).rejects.toThrow('快照数据无效：第 1 行 sales7d');
    // A bad second row rejects the whole batch and no write may have happened.
    await expect(
      api.snapshots.saveBatch([
        { skuId: 1, snapshotDate: '2026-12-01', sales7d: 1, sales30d: null, sales90d: null, fbaStock: 2 },
        { skuId: 1, snapshotDate: 'bad', sales7d: 1, sales30d: null, sales90d: null, fbaStock: 2 },
      ]),
    ).rejects.toThrow('快照数据无效：第 2 行 snapshotDate');
    expect(upsertMany).not.toHaveBeenCalled();
  });
});

describe('registerIpc', () => {
  it('strips the IPC event so handlers receive only domain arguments', async () => {
    const getById = vi.fn(() => makeSku());
    const api = createAppApi({
      repos: {
        skus: { list: () => [], getById },
        snapshots: { listAll: () => [], latestForAll: () => [] },
        shipments: { list: () => [], inTransitBySku: () => new Map() },
        settings: { get: () => makeSettings(), update: vi.fn(), reset: vi.fn() },
      },
      services: { excel: {}, backup: {}, updates: {} },
      appInfo: { version: '0.1.0', schemaVersion: 1, dbPath: ':memory:', backupDir: 'backups' },
      today: () => '2026-12-02',
    } as any);
    const listeners = new Map<string, Function>();
    registerIpc({ handle: (channel: string, fn: Function) => listeners.set(channel, fn) } as any, api);

    await listeners.get(IPC.skus.get)!({ sender: {} }, 42);
    expect(getById).toHaveBeenCalledWith(42);
    expect(getById).toHaveBeenCalledTimes(1);
  });
});
