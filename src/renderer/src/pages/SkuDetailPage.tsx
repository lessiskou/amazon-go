import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, Tooltip, XAxis, YAxis } from 'recharts';
import type { SkuMetrics } from '../../../shared/calc';
import type { SkuDetail } from '../../../shared/ipc';
import type {
  SalesWindow,
  ShipmentStatus,
  SkuInput,
  SkuStatus,
  Snapshot,
} from '../../../shared/types';
import SkuDialog from '../components/SkuDialog';
import StatusBadge from '../components/StatusBadge';
import { useAsync } from '../hooks/useAsync';
import { formatDays, formatNumber } from '../lib/format';

type Notice = { kind: 'success' | 'error'; text: string } | null;

const WINDOWS: readonly SalesWindow[] = [7, 30, 90];

// 与 SkusPage 的 SKU 状态徽章保持一致：在售绿、暂停黄、停售灰。
const SKU_STATUS_META: Record<SkuStatus, { label: string; className: string }> = {
  active: { label: '在售', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  paused: { label: '暂停', className: 'border-amber-200 bg-amber-50 text-amber-700' },
  discontinued: { label: '停售', className: 'border-slate-200 bg-slate-100 text-slate-500' },
};

const SHIPMENT_STATUS_META: Record<ShipmentStatus, { label: string; className: string }> = {
  in_transit: { label: '在途', className: 'border-sky-200 bg-sky-50 text-sky-700' },
  received: { label: '已到仓', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
};

/** Centered placeholder shown when a section has nothing to display. */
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

/** 发货单状态徽章：在途 / 已到仓。 */
function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  const meta = SHIPMENT_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

/** 顶部摘要卡：纯展示，无跳转。 */
function SummaryTile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-sm text-slate-500">{label}</div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
      {note !== undefined && <div className="mt-1 text-xs text-slate-400 tabular-nums">{note}</div>}
    </div>
  );
}

/**
 * 单窗口指标卡。日均缺失时整段给出“未提供近 N 天销量”的说明文案（保持一个
 * 文本节点，便于按整句断言）；可售天数为 null（零销量或缺数据）时显示 —。
 */
function WindowTile({ days, metrics }: { days: SalesWindow; metrics: SkuMetrics }) {
  const daily = metrics.daily[days];
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="text-sm text-slate-500">{`近${days}天日均`}</div>
      {daily === null ? (
        <div className="mt-2 text-sm text-slate-400">{`—（未提供近 ${days} 天销量）`}</div>
      ) : (
        <div className="mt-2 text-2xl font-semibold tabular-nums">{formatDays(daily)}</div>
      )}
      <div className="mt-1 text-xs text-slate-400 tabular-nums">
        现货可售 {formatDays(metrics.coverCurrent[days])} 天 · 含在途可售{' '}
        {formatDays(metrics.coverInbound[days])} 天
      </div>
    </div>
  );
}

/** 趋势图数据点：来自最近最多 12 条快照。 */
interface ChartPoint {
  date: string;
  sales7d: number;
  sales30d: number | null;
  sales90d: number | null;
  stock: number;
}

/**
 * SKU 详情页：顶部指标、快照趋势图、快照记录与相关发货单，并提供编辑与
 * 标记停售/恢复在售操作（spec 7.5，不提供硬删除）。
 */
export default function SkuDetailPage({ skuId }: { skuId: number }) {
  const { data, loading, error, refresh } = useAsync<SkuDetail>(
    () => window.api.skus.getDetail(skuId),
    [skuId],
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editCodes, setEditCodes] = useState<string[]>([]);
  const [acting, setActing] = useState(false);

  // 快照按数据日期升序排列；图表取时间正序的最近 12 条，表格取倒序。
  const ordered = useMemo(
    () =>
      data === null
        ? []
        : [...data.snapshots].sort((a, b) => a.snapshotDate.localeCompare(b.snapshotDate)),
    [data],
  );
  const latest: Snapshot | null = ordered.length > 0 ? ordered[ordered.length - 1] : null;
  const recentFirst = useMemo(() => [...ordered].reverse(), [ordered]);
  const chartData = useMemo<ChartPoint[]>(
    () =>
      ordered.slice(-12).map((snapshot) => ({
        date: snapshot.snapshotDate,
        sales7d: snapshot.sales7d,
        sales30d: snapshot.sales30d,
        sales90d: snapshot.sales90d,
        stock: snapshot.fbaStock,
      })),
    [ordered],
  );
  const recentShipments = useMemo(
    () =>
      data === null
        ? []
        : [...data.shipments].sort((a, b) => b.shipDate.localeCompare(a.shipDate)),
    [data],
  );
  // 详情契约不含在途数量，从相关发货单按在途状态汇总本 SKU 的件数。
  const inTransit = useMemo(
    () =>
      data === null
        ? 0
        : data.shipments.reduce(
            (sum, shipment) =>
              shipment.status === 'in_transit'
                ? sum +
                  shipment.items.reduce(
                    (qty, item) => (item.skuId === skuId ? qty + item.qty : qty),
                    0,
                  )
                : sum,
            0,
          ),
    [data, skuId],
  );

  async function handleSaveSku(input: SkuInput): Promise<void> {
    await window.api.skus.update(skuId, input);
    setNotice({ kind: 'success', text: `SKU ${input.code} 已保存` });
    refresh();
  }

  async function openEditDialog(): Promise<void> {
    // 编辑弹窗需要全部编码做唯一校验；详情页没有列表数据，打开时现取。
    try {
      const all = await window.api.skus.list();
      setEditCodes(all.map((item) => item.code));
    } catch {
      // 取不到列表时跳过客户端校验，数据库 UNIQUE 约束兜底。
      setEditCodes([]);
    }
    setDialogOpen(true);
  }

  async function handleToggleStatus(): Promise<void> {
    // 刷新进行中时屏幕上的 SKU 可能不是最新数据，先挡住操作。
    if (data === null || loading || acting) return;
    setActing(true);
    try {
      const next = data.sku.status === 'discontinued' ? 'active' : 'discontinued';
      await window.api.skus.update(skuId, {
        code: data.sku.code,
        name: data.sku.name,
        status: next,
        note: data.sku.note,
      });
      setNotice({
        kind: 'success',
        text:
          next === 'discontinued'
            ? `SKU ${data.sku.code} 已标记停售`
            : `SKU ${data.sku.code} 已恢复在售`,
      });
      refresh();
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `操作失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    } finally {
      setActing(false);
    }
  }

  if (error !== null && data === null) {
    return (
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
    );
  }

  if (loading && data === null) {
    return <p className="py-16 text-center text-sm text-slate-400">正在加载 SKU 详情…</p>;
  }

  if (data === null) return null;

  const { sku, metrics } = data;
  const discontinued = sku.status === 'discontinued';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <a href="#/skus" className="text-xs text-slate-500 hover:text-slate-700">
            ← 返回列表
          </a>
          <div className="mt-1 flex items-center gap-2">
            <h1 className="text-xl font-semibold">
              <span className="font-mono text-base">{sku.code}</span>
              <span className="ml-2">{sku.name === '' ? '—' : sku.name}</span>
            </h1>
            <SkuStatusBadge status={sku.status} />
          </div>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void openEditDialog()}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            编辑
          </button>
          <button
            type="button"
            disabled={loading || acting}
            onClick={() => void handleToggleStatus()}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {discontinued ? '恢复在售' : '标记停售'}
          </button>
        </div>
      </div>

      {error !== null && (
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

      {/* metrics 类型上可空但主进程总返回对象（Task 11 评审遗留）：无快照的
          SKU 带着数据状态 missing 的指标对象，因此按 dataState 分支展示。 */}
      {metrics !== null && (
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">库存指标</h2>
            <StatusBadge level={metrics.alertLevel} />
          </div>
          <div className="space-y-4 px-4 py-4">
            {metrics.dataState === 'missing' && (
              <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                该 SKU 尚未录入快照数据
              </p>
            )}
            <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
              <SummaryTile
                label="最新 FBA 库存"
                value={latest === null ? '—' : formatNumber(latest.fbaStock)}
              />
              <SummaryTile label="在途件数" value={formatNumber(inTransit)} />
              <SummaryTile label="建议发货量" value={formatNumber(metrics.suggestedQty)} />
              <SummaryTile
                label="数据日期"
                value={latest === null ? '从未录入' : latest.snapshotDate}
                note={metrics.dataAgeDays === null ? '—' : `${metrics.dataAgeDays} 天前`}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              {WINDOWS.map((days) => (
                <WindowTile key={days} days={days} metrics={metrics} />
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">销量与库存趋势</h2>
        </div>
        <div className="px-4 py-3">
          {/* 空数据时只渲染占位，Recharts 不挂载；图表用固定尺寸避免容器测量。 */}
          <div data-testid="sku-chart">
            {chartData.length === 0 ? (
              <EmptyState message="暂无快照数据，录入后显示趋势图" />
            ) : (
              <div className="overflow-x-auto">
                <LineChart
                  width={880}
                  height={280}
                  data={chartData}
                  margin={{ top: 8, right: 16, bottom: 8, left: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Line type="monotone" dataKey="sales7d" name="近7天销量" stroke="#0284c7" strokeWidth={2} />
                  <Line
                    type="monotone"
                    dataKey="sales30d"
                    name="近30天销量"
                    stroke="#7c3aed"
                    strokeWidth={2}
                    connectNulls
                  />
                  <Line
                    type="monotone"
                    dataKey="sales90d"
                    name="近90天销量"
                    stroke="#d97706"
                    strokeWidth={2}
                    connectNulls
                  />
                  <Line type="monotone" dataKey="stock" name="FBA库存" stroke="#059669" strokeWidth={2} />
                </LineChart>
              </div>
            )}
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">最近快照记录</h2>
        </div>
        <div className="px-4 py-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">数据日期</th>
                <th className="py-2 pr-3 text-right font-medium">近7天销量</th>
                <th className="py-2 pr-3 text-right font-medium">近30天销量</th>
                <th className="py-2 pr-3 text-right font-medium">近90天销量</th>
                <th className="py-2 text-right font-medium">FBA库存</th>
              </tr>
            </thead>
            <tbody>
              {recentFirst.map((snapshot) => (
                <tr key={snapshot.id} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 tabular-nums">{snapshot.snapshotDate}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(snapshot.sales7d)}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatNumber(snapshot.sales30d)}
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatNumber(snapshot.sales90d)}
                  </td>
                  <td className="py-2 text-right tabular-nums">{formatNumber(snapshot.fbaStock)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {recentFirst.length === 0 && <EmptyState message="暂无快照记录" />}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">相关发货单</h2>
        </div>
        <div className="px-4 py-2">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th className="py-2 pr-3 font-medium">发货单号</th>
                <th className="py-2 pr-3 font-medium">发货日期</th>
                <th className="py-2 pr-3 font-medium">状态</th>
                <th className="py-2 pr-3 text-right font-medium">本 SKU 件数</th>
                <th className="py-2 font-medium">备注</th>
              </tr>
            </thead>
            <tbody>
              {recentShipments.map((shipment) => (
                <tr key={shipment.id} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 font-mono text-xs">{shipment.shipmentNo}</td>
                  <td className="py-2 pr-3 tabular-nums">{shipment.shipDate}</td>
                  <td className="py-2 pr-3">
                    <ShipmentStatusBadge status={shipment.status} />
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">
                    {formatNumber(
                      shipment.items.reduce(
                        (qty, item) => (item.skuId === skuId ? qty + item.qty : qty),
                        0,
                      ),
                    )}
                  </td>
                  <td className="py-2 text-slate-500">
                    {shipment.note === '' ? '—' : shipment.note}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {recentShipments.length === 0 && <EmptyState message="没有相关发货单" />}
        </div>
      </section>

      {dialogOpen && (
        <SkuDialog
          sku={sku}
          existingCodes={editCodes}
          listLoading={loading}
          onSave={handleSaveSku}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  );
}
