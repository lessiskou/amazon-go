import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';
import { createShipmentRepository } from '../../src/main/db/repositories/shipments';
import { createExcelService } from '../../src/main/services/excel';
import { createPendingStore } from '../../src/main/services/pendingImports';
import { DATA_HEADERS, SHIPMENT_HEADERS } from '../../src/shared/excel';

function writeDataFile(file: string, rows: unknown[][], sheetName = '数据录入') {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName);
  XLSX.writeFile(wb, file);
}

function sheetAoA(file: string, sheetName: string): unknown[][] {
  const wb = XLSX.readFile(file);
  return XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: null });
}

describe('excel service', () => {
  it('writes a template, rejects an invalid file and commits a valid file atomically', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-excel-'));
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
    const snapshots = createSnapshotRepository(db);
    const shipments = createShipmentRepository(db);
    const pathOut = path.join(tmp, 'template.xlsx');
    const validPath = path.join(tmp, 'valid.xlsx');
    const badPath = path.join(tmp, 'bad.xlsx');
    writeDataFile(validPath, [
      ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存'],
      ['2026-12-02', 'A', 70, 300, 900, 100],
    ]);
    writeDataFile(badPath, [
      ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存'],
      ['2026-12-02', 'UNKNOWN', 70, 300, 900, 100],
    ]);
    let openPath = validPath;
    const service = createExcelService({
      skus, snapshots, shipments,
      pending: createPendingStore(),
      dialogs: { showSaveDialog: async () => pathOut, showOpenDialog: async () => openPath },
      now: () => '2026-12-02',
    });
    expect(await service.saveDataTemplate()).toBe(pathOut);
    expect(fs.existsSync(pathOut)).toBe(true);
    expect(XLSX.readFile(pathOut).SheetNames).toEqual(['数据录入', '说明', '示例']);
    const templateRows = sheetAoA(pathOut, '数据录入');
    expect(templateRows[0]).toEqual([...DATA_HEADERS]);
    expect(templateRows[1]).toEqual(['2026-12-02', 'A', null, null, null, null]);

    openPath = badPath;
    const invalid = await service.previewDataImport();
    expect(invalid?.errors[0].message).toContain('SKU');
    expect(invalid?.summary).toEqual({ insert: 0, update: 0 });
    await expect(service.commitDataImport(invalid!.token)).rejects.toThrow();

    openPath = validPath;
    const preview = await service.previewDataImport();
    expect(preview?.errors).toEqual([]);
    expect(preview?.summary).toEqual({ insert: 1, update: 0 });
    expect(await service.commitDataImport(preview!.token)).toEqual({ saved: 1 });
    expect(snapshots.listAll()).toHaveLength(1);

    // Re-importing the same file updates the existing snapshot instead of duplicating it.
    const again = await service.previewDataImport();
    expect(again?.summary).toEqual({ insert: 0, update: 1 });
    expect(await service.commitDataImport(again!.token)).toEqual({ saved: 1 });
    expect(snapshots.listAll()).toHaveLength(1);
    db.close();
  });

  it('saves a shipment template and imports two lines of one shipment', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-excel-'));
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
    const b = skus.create({ code: 'B', name: '产品 B', status: 'active', note: '' });
    const snapshots = createSnapshotRepository(db);
    const shipments = createShipmentRepository(db);
    const templatePath = path.join(tmp, 'shipment-template.xlsx');
    const importPath = path.join(tmp, 'shipments.xlsx');
    writeDataFile(importPath, [
      ['发货单号', '发货日期', 'SKU', '数量', '备注'],
      ['SHP-1', '2026-12-01', 'A', 10, '海运'],
      ['SHP-1', '2026-12-01', 'B', 20, ''],
    ]);
    let openPath = importPath;
    const service = createExcelService({
      skus, snapshots, shipments,
      pending: createPendingStore(),
      dialogs: { showSaveDialog: async () => templatePath, showOpenDialog: async () => openPath },
      now: () => '2026-12-02',
    });
    expect(await service.saveShipmentTemplate()).toBe(templatePath);
    expect(fs.existsSync(templatePath)).toBe(true);
    expect(XLSX.readFile(templatePath).SheetNames).toEqual(['发货明细', '说明', '示例']);
    expect(sheetAoA(templatePath, '发货明细')[0]).toEqual([...SHIPMENT_HEADERS]);

    const preview = await service.previewShipmentImport();
    expect(preview?.errors).toEqual([]);
    expect(preview?.groups).toHaveLength(1);
    expect(preview?.groups[0]).toMatchObject({ shipmentNo: 'SHP-1', shipDate: '2026-12-01', note: '海运' });
    expect(preview?.groups[0].items.map((item) => item.qty)).toEqual([10, 20]);
    expect(await service.commitShipmentImport(preview!.token)).toEqual({ saved: 1 });

    const stored = shipments.list();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ shipmentNo: 'SHP-1', shipDate: '2026-12-01', status: 'in_transit' });
    expect(stored[0].items.map((item) => item.skuId)).toEqual([a.id, b.id]);
    expect(shipments.inTransitBySku().get(a.id)).toBe(10);

    // Importing the same shipment number replaces the in-transit lines.
    writeDataFile(importPath, [
      ['发货单号', '发货日期', 'SKU', '数量', '备注'],
      ['SHP-1', '2026-12-02', 'A', 60, ''],
      ['SHP-1', '2026-12-02', 'B', 40, ''],
    ]);
    const replaced = await service.previewShipmentImport();
    expect(replaced?.errors).toEqual([]);
    expect(await service.commitShipmentImport(replaced!.token)).toEqual({ saved: 1 });
    expect(shipments.list()).toHaveLength(1);
    expect(shipments.list()[0].items.map((item) => item.qty)).toEqual([60, 40]);
    expect(shipments.inTransitBySku().get(a.id)).toBe(60);
    db.close();
  });

  it('blocks importing an already received shipment without writing anything', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-excel-'));
    const db = openDatabase(':memory:');
    runMigrations(db);
    const skus = createSkuRepository(db);
    const a = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
    const snapshots = createSnapshotRepository(db);
    const shipments = createShipmentRepository(db);
    const received = shipments.create({ shipmentNo: 'SHP-R', shipDate: '2026-11-20', note: '', items: [{ skuId: a.id, qty: 10 }] });
    shipments.setStatus(received.id, 'received', '2026-12-01');
    const importPath = path.join(tmp, 'shipments.xlsx');
    writeDataFile(importPath, [
      ['发货单号', '发货日期', 'SKU', '数量', '备注'],
      ['SHP-R', '2026-12-01', 'A', 5, ''],
      ['SHP-2', '2026-12-01', 'A', 8, ''],
    ]);
    const service = createExcelService({
      skus, snapshots, shipments,
      pending: createPendingStore(),
      dialogs: { showSaveDialog: async () => null, showOpenDialog: async () => importPath },
      now: () => '2026-12-02',
    });
    const preview = await service.previewShipmentImport();
    expect(preview?.errors).toEqual([{ row: 2, message: '发货单已到仓，不能导入：SHP-R' }]);
    expect(preview?.groups).toHaveLength(1);
    expect(preview?.groups[0].shipmentNo).toBe('SHP-2');
    await expect(service.commitShipmentImport(preview!.token)).rejects.toThrow('存在错误行');
    expect(shipments.list()).toHaveLength(1);
    expect(shipments.list()[0].id).toBe(received.id);
    db.close();
  });
});
