// tests/unit/dashboard.test.ts
import { describe, expect, it } from 'vitest';
import { buildDashboardData } from '../../src/shared/dashboard';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import { makeSku, makeSnapshot } from '../helpers';

describe('dashboard', () => {
  it('aggregates cards and top lists', () => {
    const sources = [
      { sku: makeSku({ id: 1 }), latest: makeSnapshot({ skuId: 1, sales7d: 100, sales30d: 300, fbaStock: 50 }), previous: null, inTransit: 100 },
      { sku: makeSku({ id: 2, status: 'active' }), latest: makeSnapshot({ skuId: 2, sales7d: 50, sales30d: 20, fbaStock: 200 }), previous: null, inTransit: 0 },
      { sku: makeSku({ id: 3 }), latest: makeSnapshot({ skuId: 3, snapshotDate: '2026-11-20', sales7d: 40 }), previous: null, inTransit: 0 },
    ];
    const dashboard = buildDashboardData(sources, 100, '2026-12-02', DEFAULT_SETTINGS);
    expect(dashboard.cards.sales7d).toBe(150);
    expect(dashboard.cards.activeSkuCount).toBe(2);
    expect(dashboard.cards.warningCount).toBeGreaterThanOrEqual(1);
    expect(dashboard.cards.inTransitQty).toBe(100);
    expect(dashboard.cards.staleCount).toBe(1);
    expect(dashboard.salesTop.length).toBeGreaterThan(0);
    expect(dashboard.warnings.length).toBeGreaterThan(0);
  });
});
