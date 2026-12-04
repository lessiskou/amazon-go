// tests/unit/rankings.test.ts
import { describe, expect, it } from 'vitest';
import { buildSalesRanking, buildSlowRanking } from '../../src/shared/rankings';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('sales ranking', () => {
  it('sorts fresh rows by the selected window and separates stale/missing', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales7d: 100 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, sales7d: 200 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 3 }), latest: makeSnapshot({ skuId: 3, snapshotDate: '2026-11-20', sales7d: 300 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 4 }), latest: null, previous: null, inTransit: 0 },
    ];
    const result = buildSalesRanking(sources, 7, '2026-12-02', DEFAULT_SETTINGS);
    expect(result.main.map((row) => row.sku.id)).toEqual([2, 1]);
    expect(result.stale.map((row) => row.sku.id)).toEqual([3]);
    expect(result.missing.map((row) => row.sku.id)).toEqual([4]);
  });

  it('computes trend only when the previous snapshot has the same window', () => {
    const source = {
      sku: makeSku({ id: 1 }),
      latest: makeSnapshot({ skuId: 1, sales7d: 140 }),
      previous: makeSnapshot({ skuId: 1, snapshotDate: '2026-11-25', sales7d: 70 }),
      inTransit: 0,
    };
    expect(buildSalesRanking([source], 7, '2026-12-02', DEFAULT_SETTINGS).main[0].trendPct).toBe(100);
  });
});

describe('slow ranking', () => {
  it('sorts ascending and adds zero/stock tags', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales30d: 0, fbaStock: 50 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 2 }), latest: makeSnapshot({ skuId: 2, sales30d: 30 }), previous: null, inTransit: 0 },
    ];
    const result = buildSlowRanking(sources, 30, '2026-12-02', DEFAULT_SETTINGS);
    expect(result.main[0].sku.id).toBe(1);
    expect(result.main[0].tags).toEqual(expect.arrayContaining(['window_zero', 'stock_no_sales']));
    expect(result.main[0].tags).not.toContain('zero_30d'); // merged into the selected-window tag
    expect(result.main[0].clearDays).toBeNull();
  });
});
