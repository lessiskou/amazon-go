// tests/renderer/dashboard.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import DashboardPage from '../../src/renderer/src/pages/DashboardPage';

describe('DashboardPage', () => {
  it('renders cards, warnings and stale section', async () => {
    window.api = { dashboard: { get: vi.fn().mockResolvedValue({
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
});
