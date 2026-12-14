import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSkuRepository } from '../../src/main/db/repositories/skus';
import { createSnapshotRepository } from '../../src/main/db/repositories/snapshots';
import { createSettingsRepository } from '../../src/main/db/repositories/settings';
import { createPendingStore } from '../../src/main/services/pendingImports';
import { collectBackupData, createBackupPackage, createBackupService, replaceAllData, rotateBackups } from '../../src/main/services/backup';
import type { BackupData } from '../../src/main/services/backup';

it('restores all rows atomically and rotates backups', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-backup-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  const snapshots = createSnapshotRepository(db);
  const settings = createSettingsRepository(db);
  const original = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: original.id, snapshotDate: '2026-12-02', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 }]);
  settings.update({ autoBackupRetention: 3 });
  const backup = collectBackupData(db);
  skus.update(original.id, { code: 'CHANGED', name: '', status: 'active', note: '' });
  replaceAllData(db, backup);
  expect(skus.list()[0].code).toBe('A');
  expect(snapshots.listAll()).toHaveLength(1);
  expect(settings.get().autoBackupRetention).toBe(3);

  for (let i = 0; i < 6; i++) {
    fs.writeFileSync(path.join(dir, `amazon-inventory-backup-2026-12-0${i}-120000.zip`), 'x');
  }
  rotateBackups(dir, 3);
  expect(fs.readdirSync(dir).filter((name) => name.startsWith('amazon-inventory-backup-'))).toHaveLength(3);

  const exportPath = path.join(dir, 'export.zip');
  const service = createBackupService({
    db, settingsRepo: settings, backupDir: dir, appVersion: '1.0.0', pending: createPendingStore(),
    dialogs: { showSaveDialog: async () => exportPath, showOpenDialog: async () => exportPath },
    now: () => new Date('2026-12-02T12:00:00Z'),
  });
  expect(await service.exportBackup()).toBe(exportPath);
  expect(fs.existsSync(exportPath)).toBe(true);
  db.close();
});

it('rolls back and keeps old data when restored rows violate constraints', () => {
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  const snapshots = createSnapshotRepository(db);
  const created = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: created.id, snapshotDate: '2026-12-02', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 }]);
  const good = collectBackupData(db);
  // shipment_items references a SKU id that does not exist in the restored data.
  const bad: BackupData = {
    ...good,
    shipments: [{ id: 1, shipment_no: 'SHP-X', ship_date: '2026-12-01', status: 'in_transit', received_date: null, note: '', created_at: 'x', updated_at: 'x' }],
    shipment_items: [{ id: 1, shipment_id: 1, sku_id: 999, qty: 5 }],
  };
  expect(() => replaceAllData(db, bad)).toThrow(/保留原数据/);
  expect(skus.list()[0].code).toBe('A');
  expect(snapshots.listAll()).toHaveLength(1);
  db.close();
});

it('auto-backs up once per day with rotation and commits an import after a pre-import backup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-backup-svc-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  const snapshots = createSnapshotRepository(db);
  const settings = createSettingsRepository(db);
  const original = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: original.id, snapshotDate: '2026-12-01', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 }]);
  settings.update({ autoBackupRetention: 3 });

  let current = new Date(2026, 11, 2, 12);
  let savePath: string | null = null;
  let openPathValue: string | null = null;
  const service = createBackupService({
    db, settingsRepo: settings, backupDir: dir, appVersion: '1.0.0', pending: createPendingStore(),
    dialogs: { showSaveDialog: async () => savePath, showOpenDialog: async () => openPathValue },
    now: () => current,
  });

  const firstBackup = await service.autoBackup();
  expect(firstBackup).toBeTruthy();
  expect(fs.existsSync(firstBackup!)).toBe(true);
  expect(await service.autoBackup()).toBeNull();

  const exportPath = path.join(dir, 'export.zip');
  savePath = exportPath;
  expect(await service.exportBackup()).toBe(exportPath);
  skus.update(original.id, { code: 'CHANGED', name: '', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: original.id, snapshotDate: '2026-12-03', sales7d: 1, sales30d: null, sales90d: null, fbaStock: 2 }]);

  openPathValue = exportPath;
  const preview = await service.previewImport();
  expect(preview?.warnings).toEqual([]);
  expect(preview?.summary).toMatchObject({ skus: 1, snapshots: 1, shipments: 0 });
  expect(preview!.summary.settings).toBeGreaterThan(0);
  // A different second keeps the pre-import backup's file name distinct from
  // the auto backup written earlier on the same day.
  current = new Date(2026, 11, 2, 12, 0, 1);
  expect(await service.commitImport(preview!.token)).toEqual({ skus: 1, snapshots: 1, shipments: 0 });
  expect(skus.list()[0].code).toBe('A');
  expect(snapshots.listAll()).toHaveLength(1);
  const restoredSchemaVersion = db.prepare("SELECT value FROM schema_meta WHERE key = 'schema_version'").get() as { value: string };
  expect(restoredSchemaVersion.value).toBe('1');
  // The pre-import backup landed in the backup folder next to the auto backup.
  const backupsAfterCommit = fs.readdirSync(dir).filter((name) => name.startsWith('amazon-inventory-backup-'));
  expect(backupsAfterCommit).toHaveLength(2);

  for (const day of [4, 5, 6, 7]) {
    current = new Date(2026, 11, day, 12);
    expect(await service.autoBackup()).toBeTruthy();
  }
  const kept = fs.readdirSync(dir).filter((name) => name.startsWith('amazon-inventory-backup-')).sort();
  expect(kept).toHaveLength(3);
  expect(fs.existsSync(firstBackup!)).toBe(false);
  db.close();
});

it('keeps the restore result stable when post-restore rotation fails', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amz-backup-rot-'));
  const db = openDatabase(':memory:');
  runMigrations(db);
  const skus = createSkuRepository(db);
  const snapshots = createSnapshotRepository(db);
  const settings = createSettingsRepository(db);
  const original = skus.create({ code: 'A', name: '产品 A', status: 'active', note: '' });
  snapshots.upsertMany([{ skuId: original.id, snapshotDate: '2026-12-01', sales7d: 70, sales30d: 300, sales90d: 900, fbaStock: 100 }]);
  // Retention 3 is part of the restored data, so rotation runs with it after
  // the restore regardless of when commitImport reads the setting.
  settings.update({ autoBackupRetention: 3 });
  const backup = collectBackupData(db);
  skus.update(original.id, { code: 'CHANGED', name: '', status: 'active', note: '' });

  const exportPath = path.join(dir, 'export.zip');
  fs.writeFileSync(
    exportPath,
    createBackupPackage(backup, { appVersion: '1.0.0', schemaVersion: 1, exportedAt: 'x', counts: {} }),
  );
  const service = createBackupService({
    db, settingsRepo: settings, backupDir: dir, appVersion: '1.0.0', pending: createPendingStore(),
    dialogs: { showSaveDialog: async () => null, showOpenDialog: async () => exportPath },
    now: () => new Date(2026, 11, 2, 12, 0, 1),
  });
  // Four expired auto backups with retention 3: rotation must try to delete.
  for (let i = 1; i <= 4; i++) {
    fs.writeFileSync(path.join(dir, `amazon-inventory-backup-2026110${i}-120000.zip`), 'x');
  }

  // A failing unlink makes rotation throw (works on every platform, unlike
  // real file locks); restoreMocks:true in vitest.config undoes both spies.
  const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementation(() => {
    throw new Error('模拟轮转失败');
  });
  const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const preview = await service.previewImport();
  expect(await service.commitImport(preview!.token)).toEqual({ skus: 1, snapshots: 1, shipments: 0 });
  expect(unlinkSpy).toHaveBeenCalled();
  expect(consoleSpy).toHaveBeenCalled();
  expect(skus.list()[0].code).toBe('A');
  expect(snapshots.listAll()).toHaveLength(1);
  db.close();
});
