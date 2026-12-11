// tests/renderer/rankings.test.tsx
// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import RankingsPage from '../../src/renderer/src/pages/RankingsPage';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

describe('RankingsPage', () => {
  it('switches ranking windows and renders zero-sales tags', async () => {
    window.api = {
      settings: { get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS) },
      rankings: {
        sales: vi.fn().mockResolvedValue({ main: [], stale: [], missing: [] }),
        slow: vi.fn().mockResolvedValue({ main: [{
          sku: { id: 1, code: 'OLD-9', name: '旧品', status: 'active' },
          snapshot: { id: 1, skuId: 1, snapshotDate: '2026-12-02', sales7d: 0, sales30d: 0, sales90d: 0, fbaStock: 50 },
          sales: 0, daily: 0, fbaStock: 50, coverInbound: null, clearDays: null, lastSaleBucket: 'over90', tags: ['window_zero'], dataAgeDays: 0,
        }], stale: [], missing: [] }),
      },
      excel: { exportSales: vi.fn(), exportSlow: vi.fn() },
    } as any;
    render(<RankingsPage />);
    await userEvent.click(screen.getByText('滞销排行'));
    expect(await screen.findByText('OLD-9')).toBeTruthy();
    expect(screen.getByText(/近30天零销量/)).toBeTruthy();
    await userEvent.click(screen.getByText('近90天'));
    expect(window.api.rankings.slow).toHaveBeenCalledWith(90, expect.objectContaining({ includePaused: true }));
    await userEvent.click(screen.getByText('包含暂停/停售'));
    expect(window.api.rankings.slow).toHaveBeenLastCalledWith(90, { includePaused: true, includeDiscontinued: true });
  });

  it('shows data date and age on the slow table and a dash for missing rows', async () => {
    window.api = {
      settings: { get: vi.fn().mockResolvedValue(DEFAULT_SETTINGS) },
      rankings: {
        sales: vi.fn().mockResolvedValue({ main: [], stale: [], missing: [] }),
        slow: vi.fn().mockResolvedValue({
          main: [{
            sku: { id: 1, code: 'OLD-9', name: '旧品', status: 'active' },
            snapshot: { id: 1, skuId: 1, snapshotDate: '2026-12-02', sales7d: 0, sales30d: 0, sales90d: 0, fbaStock: 50 },
            sales: 0, daily: 0, fbaStock: 50, coverInbound: null, clearDays: null, lastSaleBucket: 'over90', tags: ['window_zero'], dataAgeDays: 45,
          }],
          stale: [],
          missing: [{
            sku: { id: 2, code: 'NEW-1', name: '新品', status: 'active' },
            snapshot: null,
            dataAgeDays: null,
          }],
        }),
      },
      excel: { exportSales: vi.fn(), exportSlow: vi.fn() },
    } as any;
    render(<RankingsPage />);
    await userEvent.click(screen.getByText('滞销排行'));
    expect(await screen.findByText('OLD-9')).toBeTruthy();
    // 主榜行显示数据日期与距今天数：45 天前的零销量不能和新鲜零销量一样看。
    expect(screen.getByText('2026-12-02')).toBeTruthy();
    expect(screen.getByText('45 天前')).toBeTruthy();
    // 缺数据行（从未录入）的距今天数显示占位符。
    const missingRow = screen.getByText('NEW-1').closest('tr') as HTMLTableRowElement;
    expect(within(missingRow).getByText('从未录入')).toBeTruthy();
    expect(within(missingRow).getByText('—')).toBeTruthy();
  });
});
