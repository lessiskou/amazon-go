import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';

function makeRepo() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return { db, skus: createSkuRepository(db), repo: createSnapshotRepository(db) };
}

describe('snapshot repository', () => {
  it('upserts by sku and date and preserves null 30/90 values', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const sku = createSkuRepository(db).create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createSnapshotRepository(db);
    const base = { skuId: sku.id, snapshotDate: '2026-12-02', sales7d: 70, sales30d: null, sales90d: null, fbaStock: 100 };
    repo.upsertMany([base]);
    repo.upsertMany([{ ...base, sales7d: 140 }]);
    expect(repo.listBySku(sku.id)).toHaveLength(1);
    expect(repo.listBySku(sku.id)[0].sales7d).toBe(140);
    expect(repo.listBySku(sku.id)[0].sales30d).toBeNull();
    expect(repo.listBySku(sku.id)[0].sales90d).toBeNull();
    db.close();
  });

  it('returns latest per SKU across different dates', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const sku = createSkuRepository(db).create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createSnapshotRepository(db);
    repo.upsertMany([
      { skuId: sku.id, snapshotDate: '2026-11-25', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 },
      { skuId: sku.id, snapshotDate: '2026-12-02', sales7d: 140, sales30d: 600, sales90d: 1800, fbaStock: 120 },
    ]);
    expect(repo.latestForAll()[0].sales7d).toBe(140);
    expect(repo.listAll()).toHaveLength(2);
    db.close();
  });

  it('joins SKUs for a date and orders reads deterministically', () => {
    const { db, skus, repo } = makeRepo();
    const a = skus.create({ code: 'A', name: '甲', status: 'active', note: '' });
    const b = skus.create({ code: 'B', name: '乙', status: 'paused', note: 'n' });
    repo.upsertMany([
      { skuId: b.id, snapshotDate: '2026-12-02', sales7d: 10, sales30d: 40, sales90d: null, fbaStock: 50 },
      { skuId: a.id, snapshotDate: '2026-12-02', sales7d: 20, sales30d: null, sales90d: 60, fbaStock: 70 },
      { skuId: a.id, snapshotDate: '2026-11-25', sales7d: 5, sales30d: 15, sales90d: 45, fbaStock: 80 },
    ]);

    const forDate = repo.listForDate('2026-12-02');
    expect(forDate.map((row) => row.sku.code)).toEqual(['A', 'B']);
    expect(forDate[0]).toMatchObject({ skuId: a.id, sales7d: 20, sales30d: null, sales90d: 60 });
    expect(forDate[0].sku).toMatchObject({
      id: a.id,
      code: 'A',
      name: '甲',
      status: 'active',
      note: '',
    });

    expect(repo.listBySku(a.id).map((row) => row.snapshotDate)).toEqual([
      '2026-11-25',
      '2026-12-02',
    ]);
    expect(repo.listAll().map((row) => [row.snapshotDate, row.skuId])).toEqual([
      ['2026-11-25', a.id],
      ['2026-12-02', a.id],
      ['2026-12-02', b.id],
    ]);
    db.close();
  });

  it('returns exactly one latest row per SKU that has snapshots', () => {
    const { db, skus, repo } = makeRepo();
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const b = skus.create({ code: 'B', name: '', status: 'active', note: '' });
    skus.create({ code: 'C', name: '无快照', status: 'active', note: '' });
    repo.upsertMany([
      { skuId: a.id, snapshotDate: '2026-11-25', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 },
      { skuId: b.id, snapshotDate: '2026-11-20', sales7d: 30, sales30d: 120, sales90d: 360, fbaStock: 40 },
      { skuId: a.id, snapshotDate: '2026-12-02', sales7d: 140, sales30d: 600, sales90d: 1800, fbaStock: 120 },
      { skuId: b.id, snapshotDate: '2026-11-27', sales7d: 35, sales30d: 140, sales90d: 420, fbaStock: 45 },
    ]);

    const latest = repo.latestForAll();
    expect(latest.map((row) => row.skuId)).toEqual([a.id, b.id]);
    expect(latest.map((row) => row.snapshotDate)).toEqual(['2026-12-02', '2026-11-27']);
    expect(latest[0].sales7d).toBe(140);
    expect(latest[1].sku.code).toBe('B');
    db.close();
  });

  it('returns the number of processed rows and rolls back a failing batch', () => {
    const { db, skus, repo } = makeRepo();
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const base = { skuId: a.id, sales7d: 10, sales30d: null, sales90d: null, fbaStock: 5 };

    expect(repo.upsertMany([])).toBe(0);
    expect(
      repo.upsertMany([
        { ...base, snapshotDate: '2026-12-01' },
        { ...base, snapshotDate: '2026-12-02' },
      ]),
    ).toBe(2);
    expect(() =>
      repo.upsertMany([
        { ...base, snapshotDate: '2026-12-03' },
        { ...base, snapshotDate: '2026-12-04', sales7d: -1 },
      ]),
    ).toThrow();
    expect(repo.listBySku(a.id).map((row) => row.snapshotDate)).toEqual([
      '2026-12-01',
      '2026-12-02',
    ]);
    db.close();
  });
});
