import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';

describe('database bootstrap', () => {
  it('creates all tables and records schema version 1', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    expect(db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get())
      .toEqual({ value: '1' });
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all()
      .map((row: any) => row.name);
    expect(tables).toEqual(expect.arrayContaining([
      'skus', 'sku_snapshots', 'shipments', 'shipment_items', 'settings', 'schema_meta',
    ]));
    db.close();
  });

  it('is idempotent', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    runMigrations(db);
    expect(db.prepare("SELECT value FROM schema_meta WHERE key='schema_version'").get())
      .toEqual({ value: '1' });
    db.close();
  });
});
