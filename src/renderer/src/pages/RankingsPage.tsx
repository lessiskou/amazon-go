import { useState } from 'react';
import type { LastSaleBucket } from '../../../shared/calc';
import type {
  MissingRankingRow,
  RankingOptions,
  SalesRankingGroups,
  SalesRankingRow,
  SlowRankingGroups,
  SlowRankingRow,
  SlowTag,
} from '../../../shared/rankings';
import type { SalesWindow, Settings } from '../../../shared/types';
import { useAsync } from '../hooks/useAsync';
import { formatDays, formatNumber } from '../lib/format';

type Tab = 'sales' | 'slow';

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** Payload carries the tab it was fetched for, so rendering can narrow safely. */
type SalesPayload = { tab: 'sales'; groups: SalesRankingGroups };
type SlowPayload = { tab: 'slow'; groups: SlowRankingGroups };

const WINDOWS: readonly SalesWindow[] = [7, 30, 90];

// 滞销标签与最后有销量时间的文案和 Excel 导出（src/main/services/excel.ts）保持一致。
function slowTagLabel(tag: SlowTag, days: SalesWindow): string {
  if (tag === 'window_zero') return `近${days}天零销量`;
  if (tag === 'stock_no_sales') return '有库存无销量';
  if (tag === 'zero_30d') return '近30天零销量';
  return '近90天零销量';
}

const LAST_SALE_LABELS: Record<LastSaleBucket, string> = {
  within7: '近 7 天内',
  '8to30': '8-30 天前',
  '31to90': '31-90 天前',
  over90: '90 天以上',
  unknown: '无法判断（未提供近 30/90 天销量）',
};

const TAG_PILL =
  'inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700';

/** Centered placeholder shown when a section has nothing to display. */
function EmptyState({ message }: { message: string }) {
  return <div className="px-4 py-8 text-center text-sm text-slate-400">{message}</div>;
}

/** 较上次变化：带正负号的一位小数百分比，无上次快照时显示占位符。 */
function TrendCell({ value }: { value: number | null }) {
  if (value === null) return <span className="text-slate-400">—</span>;
  const sign = value > 0 ? '+' : value < 0 ? '-' : '';
  const tone = value > 0 ? 'text-emerald-600' : value < 0 ? 'text-red-600' : 'text-slate-500';
  return <span className={`tabular-nums ${tone}`}>{`${sign}${Math.abs(value).toFixed(1)}%`}</span>;
}

/** SKU 编号与名称都可点击进入 SKU 详情。 */
function SkuCodeCell({ id, code }: { id: number; code: string }) {
  return (
    <td className="py-2 pr-3 font-mono text-xs">
      <a href={`#/skus/${id}`} className="hover:underline">
        {code}
      </a>
    </td>
  );
}

function SkuNameCell({ id, name }: { id: number; name: string }) {
  return (
    <td className="py-2 pr-3">
      <a href={`#/skus/${id}`} className="hover:underline">
        {name}
      </a>
    </td>
  );
}

/** 数据日期 + 距今天数合并单元格；无数据龄（从未录入）时显示占位符。 */
function DataDateCell({ snapshotDate, ageDays }: { snapshotDate: string; ageDays: number | null }) {
  return (
    <td className="py-2 pr-3 text-slate-500">
      <div className="tabular-nums">{snapshotDate}</div>
      <div className="text-xs text-slate-400 tabular-nums">
        {ageDays === null ? '—' : `${ageDays} 天前`}
      </div>
    </td>
  );
}

/** 销量排行表：主榜与数据待更新共用同一列结构。 */
function SalesTable({ rows, days }: { rows: SalesRankingRow[]; days: SalesWindow }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
          <th className="py-2 pr-3 font-medium">排名</th>
          <th className="py-2 pr-3 font-medium">SKU</th>
          <th className="py-2 pr-3 font-medium">名称</th>
          <th className="py-2 pr-3 text-right font-medium">近{days}天销量</th>
          <th className="py-2 pr-3 text-right font-medium">日均</th>
          <th className="py-2 pr-3 text-right font-medium">FBA库存</th>
          <th className="py-2 pr-3 text-right font-medium">含在途可售天数</th>
          <th className="py-2 pr-3 font-medium">数据日期</th>
          <th className="py-2 font-medium">较上次变化（%）</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={row.sku.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
            <td className="py-2 pr-3 text-slate-400 tabular-nums">{index + 1}</td>
            <SkuCodeCell id={row.sku.id} code={row.sku.code} />
            <SkuNameCell id={row.sku.id} name={row.sku.name} />
            <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.sales)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.daily)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.fbaStock)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.coverInbound)}</td>
            <DataDateCell snapshotDate={row.snapshot.snapshotDate} ageDays={row.dataAgeDays} />
            <td className="py-2">
              <TrendCell value={row.trendPct} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 滞销排行表：主榜与数据待更新共用同一列结构。 */
function SlowTable({ rows, days }: { rows: SlowRankingRow[]; days: SalesWindow }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
          <th className="py-2 pr-3 font-medium">排名</th>
          <th className="py-2 pr-3 font-medium">SKU</th>
          <th className="py-2 pr-3 font-medium">名称</th>
          <th className="py-2 pr-3 text-right font-medium">近{days}天销量</th>
          <th className="py-2 pr-3 text-right font-medium">日均</th>
          <th className="py-2 pr-3 text-right font-medium">FBA库存</th>
          <th className="py-2 pr-3 text-right font-medium">清货所需天数</th>
          <th className="py-2 pr-3 font-medium">最后有销量时间</th>
          <th className="py-2 pr-3 font-medium">数据日期</th>
          <th className="py-2 font-medium">标签</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <tr key={row.sku.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50">
            <td className="py-2 pr-3 text-slate-400 tabular-nums">{index + 1}</td>
            <SkuCodeCell id={row.sku.id} code={row.sku.code} />
            <SkuNameCell id={row.sku.id} name={row.sku.name} />
            <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.sales)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.daily)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatNumber(row.fbaStock)}</td>
            <td className="py-2 pr-3 text-right tabular-nums">{formatDays(row.clearDays)}</td>
            <td className="py-2 pr-3 text-slate-500">{LAST_SALE_LABELS[row.lastSaleBucket]}</td>
            <DataDateCell snapshotDate={row.snapshot.snapshotDate} ageDays={row.dataAgeDays} />
            <td className="py-2">
              {row.tags.length === 0 ? (
                <span className="text-slate-400">—</span>
              ) : (
                <div className="flex flex-wrap gap-1">
                  {row.tags.map((tag) => (
                    <span key={tag} className={TAG_PILL}>
                      {slowTagLabel(tag, days)}
                    </span>
                  ))}
                </div>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** 未提供窗口销量的 SKU：从未录入，或录入时没有填写该窗口的数字。 */
function MissingTable({ rows }: { rows: MissingRankingRow[] }) {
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
        {rows.map((row) => (
          <tr key={row.sku.id} className="border-b border-slate-100 last:border-0">
            <td className="py-2 pr-3 font-mono text-xs">{row.sku.code}</td>
            <td className="py-2 pr-3">{row.sku.name}</td>
            <td className="py-2 pr-3 text-slate-500 tabular-nums">
              {row.snapshot === null ? '从未录入' : row.snapshot.snapshotDate}
            </td>
            <td className="py-2 text-slate-500 tabular-nums">
              {row.dataAgeDays === null ? '—' : `${row.dataAgeDays} 天前`}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * 榜单正文：仅负责当前页签的数据获取与展示。页签或窗口变化时组件以新的
 * key 重新挂载（旧数据不会带着新窗口的列标题出现）；包含暂停/停售只切换
 * 筛选口径，在原位重新加载。导出始终使用当前主榜数据和当前窗口。
 */
function RankingContent({
  tab,
  days,
  includeAll,
}: {
  tab: Tab;
  days: SalesWindow;
  includeAll: boolean;
}) {
  const [notice, setNotice] = useState<Notice>(null);
  const { data, loading, error, refresh } = useAsync<SalesPayload | SlowPayload>(async () => {
    // 各榜默认口径不同：销量榜默认仅在售，滞销榜默认含暂停（见 shared/rankings
    // 的 builder 默认值）；开关打开时把两类状态都放开，选项始终完整传递。
    const options: RankingOptions =
      tab === 'sales'
        ? { includePaused: includeAll, includeDiscontinued: includeAll }
        : { includePaused: true, includeDiscontinued: includeAll };
    const payload: SalesPayload | SlowPayload =
      tab === 'sales'
        ? { tab: 'sales', groups: await window.api.rankings.sales(days, options) }
        : { tab: 'slow', groups: await window.api.rankings.slow(days, options) };
    return payload;
  }, [tab, days, includeAll]);

  async function handleExport(): Promise<void> {
    // 重新加载进行中时屏幕上的主榜可能不是最新数据，导出必须等待。
    if (data === null || loading) return;
    try {
      const path =
        data.tab === 'sales'
          ? await window.api.excel.exportSales(data.groups.main, days)
          : await window.api.excel.exportSlow(data.groups.main, days);
      if (path !== null) setNotice({ kind: 'success', text: `已导出：${path}` });
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `导出失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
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
    return <p className="py-16 text-center text-sm text-slate-400">正在加载排行数据…</p>;
  }

  if (data === null) return null;

  const { groups } = data;

  return (
    <div className="space-y-6">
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

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">
            {data.tab === 'sales' ? `销量排行（近${days}天）` : `滞销排行（近${days}天）`}
          </h2>
          <div className="flex items-center gap-3">
            <span className="text-xs text-slate-400">共 {formatNumber(groups.main.length)} 个</span>
            <button
              type="button"
              onClick={() => void handleExport()}
              disabled={loading}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
            >
              导出 Excel
            </button>
          </div>
        </div>
        <div className="px-4 py-2">
          {groups.main.length === 0 ? (
            <EmptyState message="暂无上榜 SKU" />
          ) : data.tab === 'sales' ? (
            <SalesTable rows={data.groups.main} days={days} />
          ) : (
            <SlowTable rows={data.groups.main} days={days} />
          )}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">数据待更新（{groups.stale.length} 个 SKU）</h2>
          <a href="#/entry" className="text-xs text-slate-500 hover:text-slate-700">
            去录入
          </a>
        </div>
        <div className="px-4 py-2">
          <p className="pb-2 pt-1 text-xs text-slate-400">
            数据超过期限未录入，以下按最后录入的数据显示
          </p>
          {groups.stale.length === 0 ? (
            <EmptyState message="没有待更新的 SKU" />
          ) : data.tab === 'sales' ? (
            <SalesTable rows={data.groups.stale} days={days} />
          ) : (
            <SlowTable rows={data.groups.stale} days={days} />
          )}
        </div>
      </section>

      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold">
            未提供近 {days} 天销量（{groups.missing.length} 个 SKU）
          </h2>
          <a href="#/entry" className="text-xs text-slate-500 hover:text-slate-700">
            去录入
          </a>
        </div>
        <div className="px-4 py-2">
          <p className="pb-2 pt-1 text-xs text-slate-400">补录该窗口销量后即可进入主榜</p>
          {groups.missing.length === 0 ? (
            <EmptyState message="没有缺少销量数据的 SKU" />
          ) : (
            <MissingTable rows={groups.missing} />
          )}
        </div>
      </section>
    </div>
  );
}

/**
 * 排行榜页面：销量 / 滞销两个页签共用窗口切换与状态开关。页签和窗口按钮
 * 在设置加载完成前就渲染（默认窗口来自设置，加载完成前内容区先显示占位）。
 */
export default function RankingsPage() {
  const [tab, setTab] = useState<Tab>('sales');
  const [daysOverride, setDaysOverride] = useState<SalesWindow | null>(null);
  const [includeAll, setIncludeAll] = useState(false);
  const settings = useAsync<Settings>(() => window.api.settings.get(), []);

  function switchTab(next: Tab): void {
    if (next === tab) return;
    // 每个榜回到自己的默认窗口与状态口径（销量榜仅在售，滞销榜含暂停）。
    setTab(next);
    setDaysOverride(null);
    setIncludeAll(false);
  }

  const defaultDays =
    settings.data === null
      ? null
      : tab === 'sales'
        ? settings.data.salesRankingWindowDays
        : settings.data.slowRankingWindowDays;
  const days = daysOverride ?? defaultDays;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">排行榜</h1>
        <div
          role="group"
          aria-label="排行类型"
          className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-sm"
        >
          <button
            type="button"
            onClick={() => switchTab('sales')}
            className={`px-3 py-1.5 ${
              tab === 'sales' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            销量排行
          </button>
          <button
            type="button"
            onClick={() => switchTab('slow')}
            className={`px-3 py-1.5 ${
              tab === 'slow' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            滞销排行
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div
          role="group"
          aria-label="统计窗口"
          className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-sm"
        >
          {WINDOWS.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => setDaysOverride(value)}
              className={`px-3 py-1.5 ${
                days === value ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {`近${value}天`}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-pressed={includeAll}
          onClick={() => setIncludeAll((value) => !value)}
          className={`rounded-md border px-3 py-1.5 text-sm ${
            includeAll
              ? 'border-slate-900 bg-slate-900 text-white hover:bg-slate-700'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          包含暂停/停售
        </button>
      </div>

      {settings.data === null && settings.error !== null ? (
        <section className="rounded-lg border border-red-200 bg-white p-6 text-center">
          <p className="text-sm text-red-600">加载失败：{settings.error}</p>
          <button
            type="button"
            onClick={settings.refresh}
            className="mt-3 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            重试
          </button>
        </section>
      ) : days === null ? (
        <p className="py-16 text-center text-sm text-slate-400">正在加载排行榜…</p>
      ) : (
        <RankingContent key={`${tab}:${days}`} tab={tab} days={days} includeAll={includeAll} />
      )}
    </div>
  );
}
