import type { RowError } from '../../../shared/excel';

/**
 * Structural preview shape accepted by the dialog so both the data import
 * (Task 13) and the shipment import (Task 14) can reuse it. `summary` is only
 * present for data imports.
 */
export interface ImportPreviewData {
  errors: RowError[];
  warnings: RowError[];
  summary?: { insert: number; update: number };
}

interface ImportPreviewDialogProps {
  preview: ImportPreviewData | null;
  /** True while the commit call is in flight; disables the confirm button. */
  committing?: boolean;
  onCancel(): void;
  onConfirm(): void;
}

/** Row-level issue list rendered with its Excel row number. */
function IssueList({ issues, tone }: { issues: RowError[]; tone: 'error' | 'warning' }) {
  const toneClass =
    tone === 'error'
      ? 'border-red-200 bg-red-50 text-red-700'
      : 'border-amber-200 bg-amber-50 text-amber-700';
  return (
    <div className={`rounded-md border px-3 py-2 text-sm ${toneClass}`}>
      <p className="font-medium">{tone === 'error' ? '存在错误行，不能导入' : '警告'}</p>
      <ul className="mt-1 space-y-0.5">
        {issues.map((issue) => (
          <li key={`${issue.row}-${issue.message}`}>{`第 ${issue.row} 行：${issue.message}`}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Modal preview shown between "选择文件" and commit: summary counts plus the
 * validator's errors and warnings. Confirming is blocked while errors exist.
 */
export default function ImportPreviewDialog({
  preview,
  committing = false,
  onCancel,
  onConfirm,
}: ImportPreviewDialogProps) {
  if (preview === null) return null;
  const hasErrors = preview.errors.length > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
      <div
        role="dialog"
        aria-label="导入预览"
        className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <h2 className="text-base font-semibold">导入预览</h2>
        {preview.summary !== undefined && (
          <p className="mt-2 text-sm text-slate-600">
            新增 {preview.summary.insert} 条，覆盖 {preview.summary.update} 条
          </p>
        )}
        <div className="mt-3 space-y-2">
          {preview.errors.length > 0 && <IssueList issues={preview.errors} tone="error" />}
          {preview.warnings.length > 0 && <IssueList issues={preview.warnings} tone="warning" />}
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={hasErrors || committing}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {committing ? '正在导入…' : '确认导入'}
          </button>
        </div>
      </div>
    </div>
  );
}
