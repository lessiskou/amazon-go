import type { AlertLevel } from '../../../shared/calc';

/** Per-level label and pill colors: urgent red, warning amber, normal green/gray. */
const LEVEL_META: Record<AlertLevel, { label: string; className: string }> = {
  urgent: { label: '紧急', className: 'border-red-200 bg-red-100 text-red-700' },
  warning: { label: '预警', className: 'border-amber-200 bg-amber-100 text-amber-700' },
  normal: { label: '正常', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
  no_sales: { label: '无销量', className: 'border-slate-200 bg-slate-100 text-slate-600' },
  missing: { label: '缺数据', className: 'border-slate-200 bg-slate-100 text-slate-500' },
};

/** Colored pill describing a warning row's alert level. */
export default function StatusBadge({ level }: { level: AlertLevel }) {
  const meta = LEVEL_META[level];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}
