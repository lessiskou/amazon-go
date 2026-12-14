import { expect, it } from 'vitest';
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

it('accepts valid date columns including a null received_date', () => {
  const meta = { appVersion: '1.0.0', schemaVersion: 1, exportedAt: 'x', counts: {} };
  const valid = createBackupPackage(
    {
      ...empty,
      sku_snapshots: [{ id: 1, sku_id: 1, snapshot_date: '2026-12-01', sales_7d: 0, sales_30d: null, sales_90d: null, fba_stock: 0, created_at: 'x', updated_at: 'x' }],
      shipments: [{ id: 1, shipment_no: 'SHP-1', ship_date: '2026-12-01', status: 'received', received_date: null, note: '', created_at: 'x', updated_at: 'x' }],
      settings: [{ key: 'urgentDays', value: '15' }],
    } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(valid)).not.toThrow();
});

it('rejects garbage dates in the date columns', () => {
  const meta = { appVersion: '1.0.0', schemaVersion: 1, exportedAt: 'x', counts: {} };
  const snapshotRow = (snapshotDate: string) =>
    ({ id: 1, sku_id: 1, snapshot_date: snapshotDate, sales_7d: 0, sales_30d: null, sales_90d: null, fba_stock: 0, created_at: 'x', updated_at: 'x' });
  const shipmentRow = (shipDate: string, receivedDate: string | null) =>
    ({ id: 1, shipment_no: 'SHP-1', ship_date: shipDate, status: 'received', received_date: receivedDate, note: '', created_at: 'x', updated_at: 'x' });
  const badSnapshot = createBackupPackage(
    { ...empty, sku_snapshots: [snapshotRow('2026-13-45')] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(badSnapshot)).toThrow(/snapshot_date/);
  const badShip = createBackupPackage(
    { ...empty, shipments: [shipmentRow('2026/12/01', null)] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(badShip)).toThrow(/ship_date/);
  const badReceived = createBackupPackage(
    { ...empty, shipments: [shipmentRow('2026-12-01', '2026-02-30')] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(badReceived)).toThrow(/received_date/);
});

it('rejects invalid values for known settings keys but keeps unknown keys', () => {
  const meta = { appVersion: '1.0.0', schemaVersion: 1, exportedAt: 'x', counts: {} };
  const nonJson = createBackupPackage(
    { ...empty, settings: [{ key: 'urgentDays', value: '{oops' }] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(nonJson)).toThrow(/JSON/);
  const outOfRange = createBackupPackage(
    { ...empty, settings: [{ key: 'urgentDays', value: '0' }] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(outOfRange)).toThrow(/设置数据无效/);
  const unknownKey = createBackupPackage(
    { ...empty, settings: [{ key: 'customExtension', value: '{not-json' }] } as unknown as typeof empty,
    meta,
  );
  expect(() => parseBackupPackage(unknownKey)).not.toThrow();
});
