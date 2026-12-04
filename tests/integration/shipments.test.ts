import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createShipmentRepository } from '../../src/main/db/repositories/shipments';

describe('shipment repository', () => {
  it('creates a multi-SKU shipment, sums in-transit and excludes received ones', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const b = skus.create({ code: 'B', name: '', status: 'active', note: '' });
    const repo = createShipmentRepository(db);
    const shipment = repo.create({
      shipmentNo: 'SHP-001', shipDate: '2026-11-20', note: '',
      items: [{ skuId: a.id, qty: 100 }, { skuId: b.id, qty: 50 }],
    });
    expect(shipment.items).toHaveLength(2);
    expect(repo.inTransitBySku().get(a.id)).toBe(100);
    repo.setStatus(shipment.id, 'received', '2026-12-02');
    expect(repo.inTransitBySku().size).toBe(0);
    expect(repo.getById(shipment.id)?.status).toBe('received');
    repo.delete(shipment.id);
    expect(repo.list()).toHaveLength(0);
    db.close();
  });

  it('rejects duplicate shipment numbers and duplicate SKUs in one shipment', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createShipmentRepository(db);
    repo.create({ shipmentNo: 'SHP-001', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] });
    expect(() => repo.create({ shipmentNo: 'shp-001', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] })).toThrow();
    expect(() => repo.create({ shipmentNo: 'SHP-002', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }, { skuId: a.id, qty: 5 }] })).toThrow();
    repo.importMany([{ shipmentNo: 'SHP-001', shipDate: '2026-12-01', note: '导入更新', items: [{ skuId: a.id, qty: 20 }] }]);
    expect(repo.getById(repo.list().find((item) => item.shipmentNo === 'SHP-001')!.id)?.items[0].qty).toBe(20);
    const received = repo.create({ shipmentNo: 'SHP-R', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] });
    repo.setStatus(received.id, 'received', '2026-12-02');
    expect(() => repo.importMany([{ shipmentNo: 'SHP-R', shipDate: '2026-12-01', note: '', items: [{ skuId: a.id, qty: 1 }] }])).toThrow();
    db.close();
  });

  it('rejects non-integer quantities', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '', status: 'active', note: '' });
    const repo = createShipmentRepository(db);
    expect(() => repo.create({ shipmentNo: 'SHP-F', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 2.5 }] })).toThrow();
    expect(() => repo.importMany([{ shipmentNo: 'SHP-F2', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 2.5 }] }])).toThrow();
    expect(repo.list()).toHaveLength(0);
    db.close();
  });
});
