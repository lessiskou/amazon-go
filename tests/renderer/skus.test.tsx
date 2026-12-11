// tests/renderer/skus.test.tsx
// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SkusPage from '../../src/renderer/src/pages/SkusPage';
import SkuDetailPage from '../../src/renderer/src/pages/SkuDetailPage';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

describe('SkusPage', () => {
  it('creates a SKU and renders its detail metrics', async () => {
    const created = { id: 1, code: 'A', name: '产品 A', status: 'active', note: '' };
    window.api = { skus: {
      listWithMetrics: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue(created),
      getDetail: vi.fn().mockResolvedValue({
        sku: created, snapshots: [], shipments: [],
        metrics: { dataState: 'fresh', dataAgeDays: 0, daily: { 7: 10, 30: null, 90: null }, coverCurrent: { 7: 5, 30: null, 90: null }, coverInbound: { 7: 6, 30: null, 90: null }, alertLevel: 'normal', suggestedQty: 500 },
      }),
      update: vi.fn(),
    } } as any;
    render(<SkusPage />);
    await userEvent.click(screen.getAllByText('新建 SKU')[0]);
    await userEvent.type(screen.getByLabelText('SKU 编码'), 'A');
    await userEvent.type(screen.getByLabelText('名称'), '产品 A');
    await userEvent.click(screen.getByText('保存'));
    expect(window.api.skus.create).toHaveBeenCalledWith({ code: 'A', name: '产品 A', status: 'active', note: '' });

    render(<SkuDetailPage skuId={1} />);
    expect(await screen.findByText('近7天日均')).toBeTruthy();
    expect(screen.getByText('10.0')).toBeTruthy();
    expect(screen.getAllByText(/—（未提供近 30 天销量）/).length).toBeGreaterThan(0);
    expect(screen.getByTestId('sku-chart')).toBeTruthy();
  });
});
