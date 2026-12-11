import { useState } from 'react';
import type { BackupPreview } from '../../../main/services/backup';
import { formatNumber } from '../lib/format';

type Notice = { kind: 'success' | 'error'; text: string } | null;

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', { hour12: false });
}

const BUTTON_SECONDARY =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const BUTTON_PRIMARY =
  'rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50';

interface BackupPanelProps {
  /**
   * Fired after every import commit attempt — success or failure — so the
   * page resyncs its settings/info display from storage.
   */
  onImported(): void;
}

/**
 * 备份面板：导出备份、导入备份（预览 → 二次确认 → 恢复）与打开备份文件夹。
 * 导入确认对话框内嵌在本面板（沿用发货管理页的页内确认模式）。
 */
export default function BackupPanel({ onImported }: BackupPanelProps) {
  const [notice, setNotice] = useState<Notice>(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [committing, setCommitting] = useState(false);

  async function handleExport(): Promise<void> {
    if (exporting) return;
    setExporting(true);
    try {
      const path = await window.api.backup.export();
      if (path !== null) setNotice({ kind: 'success', text: `备份已导出：${path}` });
    } catch (cause) {
      setNotice({ kind: 'error', text: `导出备份失败：${messageOf(cause)}` });
    } finally {
      setExporting(false);
    }
  }

  async function handleImportClick(): Promise<void> {
    if (importing) return;
    setImporting(true);
    try {
      const result = await window.api.backup.previewImport();
      if (result !== null) setPreview(result);
    } catch (cause) {
      setNotice({ kind: 'error', text: `选择备份文件失败：${messageOf(cause)}` });
    } finally {
      setImporting(false);
    }
  }

  async function handleImportConfirm(): Promise<void> {
    if (preview === null || committing) return;
    setCommitting(true);
    const token = preview.token;
    try {
      const result = await window.api.backup.commitImport(token);
      setPreview(null);
      setNotice({
        kind: 'success',
        text: `已恢复备份：SKU ${formatNumber(result.skus)} 个、快照 ${formatNumber(result.snapshots)} 条、发货单 ${formatNumber(result.shipments)} 票`,
      });
      onImported();
    } catch (cause) {
      // commitImport throws both before and after replaceAllData; the restore
      // may already have applied, so never claim the data is untouched —
      // warn about the ambiguity and resync the page regardless.
      setPreview(null);
      setNotice({
        kind: 'error',
        text: `导入失败：${messageOf(cause)}（若恢复已执行，数据可能已被替换，请核对当前数据）`,
      });
      onImported();
    } finally {
      setCommitting(false);
    }
  }

  async function handleOpenFolder(): Promise<void> {
    try {
      await window.api.backup.openFolder();
    } catch (cause) {
      setNotice({ kind: 'error', text: `打开备份文件夹失败：${messageOf(cause)}` });
    }
  }

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
        <h2 className="text-sm font-semibold">备份</h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className={BUTTON_SECONDARY}
          >
            {exporting ? '正在导出…' : '导出备份'}
          </button>
          <button
            type="button"
            onClick={() => void handleImportClick()}
            disabled={importing}
            className={BUTTON_SECONDARY}
          >
            {importing ? '正在读取…' : '导入备份'}
          </button>
          <button
            type="button"
            onClick={() => void handleOpenFolder()}
            className={BUTTON_SECONDARY}
          >
            打开备份文件夹
          </button>
        </div>
      </div>
      <div className="px-4 py-4 text-sm text-slate-500">
        每日首次启动自动备份一次（保留数见计算参数）；导入备份前会先自动写入一份导入前备份。
      </div>

      {notice !== null && (
        <div
          role="status"
          className={`mx-4 mb-4 rounded-md border px-4 py-2 text-sm ${
            notice.kind === 'success'
              ? 'border-green-200 bg-green-50 text-green-700'
              : 'border-red-200 bg-red-50 text-red-700'
          }`}
        >
          {notice.text}
        </div>
      )}

      {preview !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
          <div
            role="dialog"
            aria-label="导入备份确认"
            className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
          >
            <h3 className="text-base font-semibold">确认导入备份</h3>
            <p className="mt-2 text-sm text-slate-600">
              {`备份日期：${formatDateTime(preview.summary.exportedAt)}`}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {`SKU ${formatNumber(preview.summary.skus)} 个 · 快照 ${formatNumber(preview.summary.snapshots)} 条 · 发货单 ${formatNumber(preview.summary.shipments)} 票`}
            </p>
            {preview.warnings.length > 0 && (
              <div className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700">
                <ul className="space-y-0.5">
                  {preview.warnings.map((warning) => (
                    <li key={warning}>{warning}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="mt-3 text-sm font-medium text-red-600">
              将完全覆盖当前所有数据，且不可撤销
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreview(null)}
                disabled={committing}
                className={BUTTON_SECONDARY}
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleImportConfirm()}
                disabled={committing}
                className={BUTTON_PRIMARY}
              >
                {committing ? '正在导入…' : '确认导入'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
