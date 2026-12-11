import { useMemo, useState } from 'react';
import type { SkuListRow } from '../../../shared/ipc';
import type { SkuInput, SkuStatus } from '../../../shared/types';
import SkuDialog from '../components/SkuDialog';
import { useAsync } from '../hooks/useAsync';
import { formatDays, formatNumber } from '../lib/format';

type StatusFilter = 'all' | SkuStatus;

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** null keeps the dialog closed; create and edit share one modal instance. */
type DialogState = { mode: 'create' } | { mode: 'edit'; row: SkuListRow } | null;

// 与 ShipmentsPage 的发货单状态徽章同理：在售绿、暂停黄、停售灰。
const SKU_STATUS_META: Record<SkuStatus, { label: string; className: string }> = {
  active: { label: '在售', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  paused: { label: '暂停', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  discontinued: { label: '停售', className: 'border-slate-200 bg-slate-100 text-slate-500' },
};

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'active', label: '在售' },
  { value: 'paused', label: '暂停' },
  { value: 'discontinued', label: '停售' },
  { value: 'all', label: '全部' },
];

const ROW_BUTTON =
  'rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

/** Centered placeholder shown when the list has nothing to display. */
function EmptyState({ message }: { message: string }) {
  return <div className="px-4 py-8 text-center text-sm text-slate-400">{message}</div>;
}

/** 状态徽章：在售 / 暂停 / 停售。 */
function SkuStatusBadge({ status }: { status: SkuStatus }) {
  const meta = SKU_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

/**
 * SKU 管理页面：列表（搜索、状态筛选）、新建/编辑弹窗。表头和“新建 SKU”按钮
 * 在数据加载完成前就渲染——否则首屏只能看到加载占位，入口按钮无从点击。
 */
export default function SkusPage() {
  const { data, loading, error, refresh } = useAsync<SkuListRow[]>(
    () => window.api.skus.listWithMetrics(),
    [],
  );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  const existingCodes = useMemo(() => (data ?? []).map((row) => row.sku.code), [data]);

  const visibleRows = useMemo(() => {
    if (data === null) return [];
    const query = search.trim().toLowerCase();
    return data.filter((row) => {
      if (statusFilter !== 'all' && row.sku.status !== statusFilter) return false;
      if (
        query !== '' &&
        !row.sku.code.toLowerCase().includes(query) &&
        !row.sku.name.toLowerCase().includes(query)
      ) {
        return false;
      }
      return true;
    });
  }, [data, search, statusFilter]);

  async function handleSaveSku(input: SkuInput): Promise<void> {
    // The dialog owns validation and the busy guard; a rejection surfaces in
    // the dialog and keeps it open.
    if (dialog !== null && dialog.mode === 'edit') {
      await window.api.skus.update(dialog.row.sku.id, input);
    } else {
      await window.api.skus.create(input);
    }
    setNotice({ kind: 'success', text: `SKU ${input.code} 已保存` });
    refresh();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">SKU 管理</h1>
        <button
          type="button"
          onClick={() => setDialog({ mode: 'create' })}
          className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700"
        >
          新建 SKU
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          aria-label="搜索"
          placeholder="搜索编码或名称"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="w-56 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
        />
        <div
          role="group"
          aria-label="状态筛选"
          className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-sm"
        >
          {FILTERS.map(({ value, label }) => (
            <button
              key={value}
              type="button"
              onClick={() => setStatusFilter(value)}
              className={`px-3 py-1.5 ${
                statusFilter === value
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {error !== null && data !== null && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          <p>刷新失败：{error}</p>
          <button
            type="button"
            onClick={refresh}
            className="shrink-0 rounded-md border border-red-300 bg-white px-3 py-1 text-sm text-red-700 hover:bg-red-50"
          >
            重试
          </button>
        </div>
      )}

      {notice !== null && (
        <div
          role="status"
          className={`rounded-md border px-4 py-2 text-sm ${
            notice.kind === 'success'
              ? 'border-green-200 bg-green-50 text-green-700'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      {error !== null && data === null ? (
        <section className="rounded-lg border border-red-200 bg-white p-6 text-center">
          <p className="text-sm text-red-600">加载失败：{error}</p>
          <button
            type="button"
            onClick={refresh}
            className="mt-3 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            重试
          </button>
        </section>
      ) : data === null ? (
        loading && <p className="py-16 text-center text-sm text-slate-400">正在加载 SKU…</p>
      ) : (
        <section className="rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">SKU</th>
                <th className="py-2 pr-3 font-medium">名称</th>
                <th className="py-2 pr-3 font-medium">状态</th>
                <th className="py-2 pr-3 text-right font-medium">最新 FBA 库存</th>
                {/* 列名与详情页指标“近7天日均”仅差空格，保持 spec 7.5 的写法。 */}
                <th className="py-2 pr-3 text-right font-medium">近 7 天日均</th>
                <th className="py-2 pr-3 text-right font-medium">含在途可售天数</th>
                <th className="py-2 pr-3 font-medium">数据日期</th>
                <th className="py-2 pr-3 font-medium">距今天数</th>
                <th className="py-2 pr-3 font-medium">备注</th>
                <th className="py-2 font-medium">操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.sku.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  <td className="py-2 pr-3 font-mono text-xs">
                    <a href={`#/skus/${row.sku.id}`} className="hover:underline">
                      {row.sku.code}
                    </a>
                  </td>
                  <td className="py-2 pr-3">
                    <a href={`#/skus/${row.sku.id}`} className="hover:underline">
                      {row.sku.name}
                    </a>
                  </td>
                  <td className="py-2 pr-3">
                    <SkuStatusBadge status={row.sku.status} />
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatNumber(row.latest === null ? null : row.latest.fbaStock)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.metrics.daily[7])}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatDays(row.metrics.coverInbound[7])}
                  </td>
                  <td className="py-2 pr-3 text-slate-500 tabular-nums">
                    {row.latest === null ? '从未录入' : row.latest.snapshotDate}
                  </td>
                  <td className="py-2 pr-3 text-slate-500 tabular-nums">
                    {row.metrics.dataAgeDays === null ? '—' : `${row.metrics.dataAgeDays} 天前`}
                  </td>
                  <td className="py-2 pr-3 text-slate-500">
                    {row.sku.note === '' ? '—' : row.sku.note}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => setDialog({ mode: 'edit', row })}
                      className={ROW_BUTTON}
                    >
                      编辑
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visibleRows.length === 0 && (
            <EmptyState message={data.length === 0 ? '暂无 SKU，点击右上角新建' : '没有符合条件的 SKU'} />
          )}
        </section>
      )}

      {dialog !== null && (
        <SkuDialog
          sku={dialog.mode === 'edit' ? dialog.row.sku : null}
          existingCodes={existingCodes}
          listLoading={loading}
          onSave={handleSaveSku}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}
