// tests/renderer/data-entry.test.tsx
// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import DataEntryPage from '../../src/renderer/src/pages/DataEntryPage';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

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

const ROW = {
  sku: { id: 1, code: 'A', name: '产品 A', status: 'active' },
  snapshot: null,
  lastSnapshot: null,
  dataAgeDays: null,
};

it('saves every dirty row even when filters hide some from the grid', async () => {
  window.api = {
    snapshots: {
      entryRows: vi.fn().mockResolvedValue([
        ROW,
        { sku: { id: 2, code: 'B', name: '产品 B', status: 'active' }, snapshot: null, lastSnapshot: null, dataAgeDays: null },
      ]),
      saveBatch: vi.fn().mockResolvedValue({ saved: 2 }),
    },
    excel: {},
  } as any;
  render(<DataEntryPage initialDate="2026-12-02" />);
  await userEvent.type(await screen.findByLabelText('A 近7天销量'), '70');
  await userEvent.type(screen.getByLabelText('A FBA库存'), '100');
  await userEvent.type(await screen.findByLabelText('B 近7天销量'), '50');
  await userEvent.type(screen.getByLabelText('B FBA库存'), '80');
  // Hide row B from the grid; its draft must still be saved.
  await userEvent.type(screen.getByLabelText('搜索'), 'A');
  expect(screen.queryByLabelText('B 近7天销量')).toBeNull();
  await userEvent.click(screen.getByText('保存全部'));
  expect(screen.getByText('已保存 2 条')).toBeTruthy();
  expect(window.api.snapshots.saveBatch).toHaveBeenCalledWith([
    expect.objectContaining({ skuId: 1, sales7d: 70, fbaStock: 100 }),
    expect.objectContaining({ skuId: 2, sales7d: 50, fbaStock: 80 }),
  ]);
});

it('blocks save while a date-change reload is in flight', async () => {
  let resolveReload: ((rows: unknown) => void) | null = null;
  const entryRows = vi
    .fn()
    .mockResolvedValueOnce([ROW])
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReload = resolve;
        }),
    );
  const saveBatch = vi.fn().mockResolvedValue({ saved: 1 });
  window.api = {
    snapshots: { entryRows, saveBatch },
    excel: {},
  } as any;
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  render(<DataEntryPage initialDate="2026-12-02" />);
  await userEvent.type(await screen.findByLabelText('A 近7天销量'), '70');
  await userEvent.type(screen.getByLabelText('A FBA库存'), '100');
  fireEvent.change(screen.getByLabelText('数据日期'), { target: { value: '2026-12-01' } });
  // The reload is still pending and the grid still shows the old date's
  // complete drafts; saving must be blocked so they cannot be stamped
  // under the new date.
  await userEvent.click(screen.getByText('保存全部'));
  expect(saveBatch).not.toHaveBeenCalled();
  resolveReload!([ROW]);
  await waitFor(() => expect(screen.getByLabelText('A 近7天销量')).toHaveValue(''));
  await userEvent.type(screen.getByLabelText('A 近7天销量'), '70');
  await userEvent.type(screen.getByLabelText('A FBA库存'), '100');
  entryRows.mockResolvedValueOnce([ROW]);
  await userEvent.click(screen.getByText('保存全部'));
  expect(saveBatch).toHaveBeenCalledWith([
    expect.objectContaining({ skuId: 1, snapshotDate: '2026-12-01', sales7d: 70, fbaStock: 100 }),
  ]);
});

it('surfaces a failed reload with retry while old data stays visible', async () => {
  const entryRows = vi
    .fn()
    .mockResolvedValueOnce([ROW])
    .mockRejectedValueOnce(new Error('数据库错误'));
  window.api = {
    snapshots: { entryRows, saveBatch: vi.fn() },
    excel: {},
  } as any;
  render(<DataEntryPage initialDate="2026-12-02" />);
  await screen.findByLabelText('A 近7天销量');
  fireEvent.change(screen.getByLabelText('数据日期'), { target: { value: '2026-12-01' } });
  expect(await screen.findByText('刷新失败：数据库错误')).toBeTruthy();
  expect(screen.getByText('重试')).toBeTruthy();
  // The old grid must stay on screen next to the error banner.
  expect(screen.getByLabelText('A 近7天销量')).toBeTruthy();
  entryRows.mockResolvedValueOnce([ROW]);
  await userEvent.click(screen.getByText('重试'));
  await waitFor(() => expect(entryRows).toHaveBeenCalledTimes(3));
});
