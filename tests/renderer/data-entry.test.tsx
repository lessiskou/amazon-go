// tests/renderer/data-entry.test.tsx
// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import DataEntryPage from '../../src/renderer/src/pages/DataEntryPage';

it('blocks a partially filled row and saves complete rows with the chosen date', async () => {
  window.api = {
    snapshots: {
      entryRows: vi.fn().mockResolvedValue([
        { sku: { id: 1, code: 'A', name: '产品 A', status: 'active' }, snapshot: null, lastSnapshot: null, dataAgeDays: null },
      ]),
      saveBatch: vi.fn().mockResolvedValue({ saved: 1 }),
    },
    excel: { previewDataImport: vi.fn(), commitDataImport: vi.fn() },
  } as any;
  render(<DataEntryPage initialDate="2026-12-02" />);
  await userEvent.type(await screen.findByLabelText('A 近7天销量'), '70');
  await userEvent.click(screen.getByText('保存全部'));
  expect(screen.getByText('第 1 行：FBA库存必填')).toBeTruthy();
  expect(window.api.snapshots.saveBatch).not.toHaveBeenCalled();
  await userEvent.type(screen.getByLabelText('A FBA库存'), '100');
  await userEvent.click(screen.getByText('保存全部'));
  expect(window.api.snapshots.saveBatch).toHaveBeenCalledWith([
    expect.objectContaining({ skuId: 1, snapshotDate: '2026-12-02', sales7d: 70, fbaStock: 100 }),
  ]);
});
