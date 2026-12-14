// tests/renderer/dashboard.test.tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DashboardPage from '../../src/renderer/src/pages/DashboardPage';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

describe('DashboardPage', () => {
  it('renders cards, warnings and stale section', async () => {
    window.api = { dashboard: { get: vi.fn().mockResolvedValue({
      warningWindowDays: 7,
      salesRankingWindowDays: 7,
      slowRankingWindowDays: 30,
      cards: { sales7d: 1234, warningCount: 6, inTransitQty: 2400, staleCount: 8, activeSkuCount: 12 },
      warnings: [{
        sku: { id: 1, code: 'ABC-01', name: 'X', status: 'active' },
        snapshot: { id: 1, skuId: 1, snapshotDate: '2026-12-01', sales7d: 42, sales30d: 180, sales90d: 540, fbaStock: 120 },
        alertLevel: 'urgent', daily: 6, coverCurrent: 6.7, coverInbound: 6.7, inTransit: 0, dataAgeDays: 1,
      }],
      salesTop: [], slowTop: [], staleSkus: [{ id: 9, code: 'OLD-9', name: '旧品', lastSnapshotDate: '2026-11-20', dataAgeDays: 12 }],
    }) } } as any;
    render(<DashboardPage />);
    expect(await screen.findByText('1,234')).toBeTruthy();
    expect(screen.getByText('紧急')).toBeTruthy();
    expect(screen.getByText(/数据待更新/)).toBeTruthy();
  });

  it('labels the three sections from the configured windows', async () => {
    window.api = { dashboard: { get: vi.fn().mockResolvedValue({
      warningWindowDays: 30,
      salesRankingWindowDays: 30,
      slowRankingWindowDays: 90,
      cards: { sales7d: 0, warningCount: 0, inTransitQty: 0, staleCount: 0, activeSkuCount: 0 },
      warnings: [], salesTop: [], slowTop: [], staleSkus: [],
    }) } } as any;
    render(<DashboardPage />);
    expect(await screen.findByText('库存预警（按近 30 天日均，含在途）')).toBeTruthy();
    expect(screen.getByText('销量排行 Top 5（近30天）')).toBeTruthy();
    expect(screen.getByText('滞销排行 Top 5（近90天）')).toBeTruthy();
  });
});
