import { describe, expect, it } from 'vitest';
import { buildSkuMetrics, buildWarningRows, lastSaleBucket } from '../../src/shared/calc';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('sku metrics', () => {
  it('computes daily rates, cover days and warning levels', () => {
    const sku = makeSku();
    const snapshot = makeSnapshot({ sales7d: 140, sales30d: 600, sales90d: 1800, fbaStock: 100 });
    const metrics = buildSkuMetrics(sku, snapshot, 200, '2026-12-02', DEFAULT_SETTINGS);
    expect(metrics.daily[7]).toBe(20);
    expect(metrics.daily[30]).toBe(20);
    expect(metrics.coverCurrent[7]).toBe(5);
    expect(metrics.coverInbound[7]).toBe(15);
    expect(metrics.alertLevel).toBe('warning');
    expect(metrics.suggestedQty).toBe(900); // ceil(20*60) - 100 - 200
  });

  it('marks exactly staleAfterDays as fresh and one more day as stale', () => {
    const sku = makeSku();
    expect(buildSkuMetrics(sku, makeSnapshot({ snapshotDate: '2026-11-25' }), 0, '2026-12-02', DEFAULT_SETTINGS).dataState).toBe('fresh');
    expect(buildSkuMetrics(sku, makeSnapshot({ snapshotDate: '2026-11-24' }), 0, '2026-12-02', DEFAULT_SETTINGS).dataState).toBe('stale');
  });

  it('handles zero sales, missing windows and stockout levels', () => {
    const sku = makeSku();
    const zero = buildSkuMetrics(sku, makeSnapshot({ sales7d: 0 }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(zero.alertLevel).toBe('no_sales');
    expect(zero.coverInbound[7]).toBeNull();
    const missing30 = buildSkuMetrics(sku, makeSnapshot({ sales30d: null }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(missing30.daily[30]).toBeNull();
    const urgent = buildSkuMetrics(sku, makeSnapshot({ fbaStock: 10, sales7d: 70 }), 0, '2026-12-02', DEFAULT_SETTINGS);
    expect(urgent.alertLevel).toBe('urgent');
  });
});

describe('warning rows and last-sale buckets', () => {
  it('splits fresh, stale and missing rows', () => {
    const fresh = { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1 }), previous: null, inTransit: 0 };
    const stale = { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, snapshotDate: '2026-11-20' }), previous: null, inTransit: 0 };
    const missing = { sku: makeSku({ id: 3 }), latest: null, previous: null, inTransit: 0 };
    const groups = buildWarningRows([fresh, stale, missing], '2026-12-02', DEFAULT_SETTINGS);
    expect(groups.main.map((row) => row.sku.id)).toEqual([1]);
    expect(groups.stale.map((row) => row.sku.id)).toEqual([2]);
    expect(groups.missing.map((sku) => sku.id)).toEqual([3]);
  });

  it('derives last-sale buckets from 7/30/90 values', () => {
    expect(lastSaleBucket(makeSnapshot({ sales7d: 1, sales30d: 1, sales90d: 1 }))).toBe('within7');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 5, sales90d: 5 }))).toBe('8to30');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 0, sales90d: 5 }))).toBe('31to90');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: 0, sales90d: 0 }))).toBe('over90');
    expect(lastSaleBucket(makeSnapshot({ sales7d: 0, sales30d: null, sales90d: 5 }))).toBe('unknown');
  });
});
