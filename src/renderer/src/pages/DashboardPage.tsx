import type { AlertLevel, WarningRow } from '../../../shared/calc';
import type { DashboardData, StaleSku } from '../../../shared/dashboard';
import type { SalesRankingRow, SlowRankingRow } from '../../../shared/rankings';
import StatusBadge from '../components/StatusBadge';
import { useAsync } from '../hooks/useAsync';
import { formatDays, formatNumber } from '../lib/format';

/** Row tint for the warning table: urgent red, warning amber, rest plain. */
const ROW_TONES: Record<AlertLevel, string> = {
  urgent: 'bg-red-50',
  warning: 'bg-amber-50',
  normal: '',
  no_sales: '',
  missing: '',
};

/** Centered placeholder shown when a section has nothing to display. */
function EmptyState({ message }: { message: string }) {
  return (
    <div className="rounded-lg border border-dashed border-slate-300 px-4 py-8 text-center text-sm text-slate-400">
      {message}
    </div>
  );
}

/** Clickable summary card that navigates to the matching page or list. */
function SummaryCard({
  label,
  value,
  unit,
  note,
  href,
}: {
  label: string;
  value: string;
  unit: string;
  note?: string;
  href: string;
}) {
  return (
    <a
      href={href}
      className="block rounded-lg border border-slate-200 bg-white p-4 transition hover:border-slate-300 hover:shadow-sm"
    >
      <div className="text-sm text-slate-500">{label}</div>
      <div className="mt-2 flex items-baseline gap-1">
        {/* The number stays its own text node so callers can assert on it. */}
        <span className="text-2xl font-semibold tabular-nums">{value}</span>
        <span className="text-sm text-slate-400">{unit}</span>
      </div>
      {note !== undefined && <div className="mt-1 text-xs text-slate-400">{note}</div>}
    </a>
  );
}

/** Inventory warning table sorted by inbound cover days ascending, max 10 rows. */
function WarningTable({ rows }: { rows: WarningRow[] }) {
  const sorted = [...rows].sort((a, b) => a.coverInbound - b.coverInbound).slice(0, 10);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
          <th className="py-2 pr-3 font-medium">SKU</th>
          <th className="py-2 pr-3 font-medium">名称</th>
          <th className="py-2 pr-3 text-right font-medium">现货可售天数</th>
          <th className="py-2 pr-3 text-right font-medium">含在途可售天数</th>
          <th className="py-2 pr-3 text-right font-medium">近7天日均</th>
          <th className="py-2 font-medium">状态</th>
        </tr>
      </thead>
      <tbody>
        {sorted.map((row) => (
          <tr key={row.sku.id} className={`border-b border-slate-100 last:border-0 ${ROW_TONES[row.alertLevel]}`}>
            <td className="py-2 pr-3 font-mono text-xs">{row.sku.code}</td>
            <td className="py-2 pr-3">{row.sku.name}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.coverCurrent)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.coverInbound)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.daily)}</td>
            <td className="py-2">
              <StatusBadge level={row.alertLevel} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Shared shape for the two Top 5 lists. */
function TopList({ rows, unit }: { rows: (SalesRankingRow | SlowRankingRow)[]; unit: string }) {
  if (rows.length === 0) return <EmptyState message="暂无上榜 SKU" />;
  return (
    <ol className="space-y-2">
      {rows.slice(0, 5).map((row, index) => (
        <li key={row.sku.id} className="flex items-baseline gap-2 text-sm">
          <span className="w-5 shrink-0 text-right text-slate-400 tabular-nums">{index + 1}</span>
          <a href={`#/skus/${row.sku.id}`} className="flex-1 truncate hover:underline">
            <span className="font-mono text-xs">{row.sku.code}</span>
            <span className="ml-2 text-slate-600">{row.sku.name}</span>
          </a>
          <span className="shrink-0 text-slate-800 tabular-nums">
            {formatNumber(row.sales)}
            <span className="ml-0.5 text-xs text-slate-400">{unit}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Stale SKUs listed with their last data date; they never enter the lists above. */
function StaleSkuList({ skus }: { skus: StaleSku[] }) {
  if (skus.length === 0) return <EmptyState message="没有待更新的 SKU" />;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
          <th className="py-2 pr-3 font-medium">SKU</th>
          <th className="py-2 pr-3 font-medium">名称</th>
          <th className="py-2 pr-3 font-medium">最后数据日期</th>
          <th className="py-2 font-medium">距今天数</th>
        </tr>
      </thead>
      <tbody>
        {skus.map((sku) => (
          <tr key={sku.id} className="border-b border-slate-100 last:border-0">
            <td className="py-2 pr-3 font-mono text-xs">{sku.code}</td>
            <td className="py-2 pr-3">{sku.name}</td>
            <td className="py-2 pr-3 tabular-nums">
              {sku.lastSnapshotDate === null ? '从未录入' : sku.lastSnapshotDate}
            </td>
            <td className="py-2 text-slate-500 tabular-nums">
              {sku.dataAgeDays === null ? '—' : `${sku.dataAgeDays} 天前`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Dashboard page: summary cards, warning table, Top 5 lists and stale SKUs. */
export default function DashboardPage() {
  const { data, loading, error, refresh } = useAsync<DashboardData>(
    () => window.api.dashboard.get(),
    [],
  );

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
    return <p className="py-16 text-center text-sm text-slate-400">正在加载工作台…</p>;
  }

  if (data === null) return null;

  const { cards, warnings, salesTop, slowTop, staleSkus } = data;
  const { warningWindowDays, salesRankingWindowDays, slowRankingWindowDays } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">工作台</h1>
        <div className="flex gap-2">
          <a
            href="#/entry"
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700"
          >
            录入数据
          </a>
          <a
            href="#/shipments"
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            新建发货单
          </a>
        </div>
      </div>

      {error !== null && (
        <div className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          刷新失败：{error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        <SummaryCard
          label="近7天销量"
          value={formatNumber(cards.sales7d)}
          unit="件"
          note={`基于 ${formatNumber(cards.activeSkuCount)} 个 SKU`}
          href="#/rankings"
        />
        <SummaryCard
          label="断货预警"
          value={formatNumber(cards.warningCount)}
          unit="个"
          href="#/skus"
        />
        <SummaryCard
          label="在途件数"
          value={formatNumber(cards.inTransitQty)}
          unit="件"
          href="#/shipments"
        />
        <SummaryCard
          label="待更新"
          value={formatNumber(cards.staleCount)}
          unit="个"
          href="#/entry"
        />
      </div>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">库存预警（按近 {warningWindowDays} 天日均，含在途）</h2>
          <a href="#/skus" className="text-xs text-slate-500 hover:text-slate-700">
            查看全部 →
          </a>
        </div>
        <div className="px-4 py-2">
          {warnings.length === 0 ? <EmptyState message="暂无库存预警" /> : <WarningTable rows={warnings} />}
        </div>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">销量排行 Top 5（近{salesRankingWindowDays}天）</h2>
            <a href="#/rankings" className="text-xs text-slate-500 hover:text-slate-700">
              查看全部 →
            </a>
          </div>
          <div className="px-4 py-3">
            <TopList rows={salesTop} unit="件" />
          </div>
        </section>
        <section className="rounded-lg border border-slate-200 bg-white">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="text-sm font-semibold">滞销排行 Top 5（近{slowRankingWindowDays}天）</h2>
            <a href="#/rankings" className="text-xs text-slate-500 hover:text-slate-700">
              查看全部 →
            </a>
          </div>
          <div className="px-4 py-3">
            <TopList rows={slowTop} unit="件" />
          </div>
        </section>
      </div>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">数据待更新（{staleSkus.length} 个 SKU）</h2>
          <p className="mt-1 text-xs text-slate-400">数据超过期限未录入，不参与上方预警和排行</p>
        </div>
        <div className="px-4 py-3">
          <StaleSkuList skus={staleSkus} />
        </div>
      </section>
    </div>
  );
}
