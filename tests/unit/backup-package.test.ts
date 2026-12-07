import { describe, expect, it } from 'vitest';
import { createBackupPackage, parseBackupPackage } from '../../src/main/services/backup';

const empty = {
  skus: [],
  sku_snapshots: [],
  shipments: [],
  shipment_items: [],
  settings: [],
  schema_meta: [{ key: 'schema_version', value: '1' }],
};

it('round-trips a backup package', () => {
  const data = { ...empty, skus: [{ id: 1, code: 'A', name: '', status: 'active', note: '', created_at: 'x', updated_at: 'x' }] };
  const bytes = createBackupPackage(data, { appVersion: '1.0.0', schemaVersion: 1, exportedAt: '2026-12-02T00:00:00Z', counts: { skus: 1 } });
  const parsed = parseBackupPackage(bytes);
  expect(parsed.meta.schemaVersion).toBe(1);
  expect(parsed.data.skus).toHaveLength(1);
  expect(parsed.data.schema_meta[0].value).toBe('1');
});

it('rejects corrupt or wrong-schema packages', () => {
  expect(() => parseBackupPackage(new Uint8Array([1, 2, 3]))).toThrow();
  const wrong = createBackupPackage({ ...empty, schema_meta: [{ key: 'schema_version', value: '2' }] }, { appVersion: '1', schemaVersion: 2, exportedAt: 'x', counts: {} });
  expect(() => parseBackupPackage(wrong)).toThrow(/schema/i);
});

it('rejects packages with missing tables or invalid row values', () => {
  const meta = { appVersion: '1.0.0', schemaVersion: 1, exportedAt: 'x', counts: {} };
  const missingTable = createBackupPackage({ ...empty, settings: undefined } as unknown as typeof empty, meta);
  expect(() => parseBackupPackage(missingTable)).toThrow(/settings/);
  const negative = createBackupPackage(
    {
      ...empty,
      sku_snapshots: [{ id: 1, sku_id: 1, snapshot_date: '2026-12-01', sales_7d: -5, sales_30d: null, sales_90d: null, fba_stock: 0, created_at: 'x', updated_at: 'x' }],
    } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(negative)).toThrow(/非负/);
});
