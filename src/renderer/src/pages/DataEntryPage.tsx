import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { DataImportPreview } from '../../../main/services/excel';
import { todayISO } from '../../../shared/dates';
import type { EntryRow } from '../../../shared/ipc';
import type { Snapshot, SnapshotInput } from '../../../shared/types';
import ImportPreviewDialog from '../components/ImportPreviewDialog';
import { useAsync } from '../hooks/useAsync';

/** Editable grid columns; label suffixes double as the per-input aria-labels. */
const FIELDS = [
  { key: 'sales7d', label: '近7天销量' },
  { key: 'sales30d', label: '近30天销量' },
  { key: 'sales90d', label: '近90天销量' },
  { key: 'fbaStock', label: 'FBA库存' },
] as const;

type FieldKey = (typeof FIELDS)[number]['key'];

type Draft = Record<FieldKey, string>;

const EMPTY_DRAFT: Draft = { sales7d: '', sales30d: '', sales90d: '', fbaStock: '' };

type StatusFilter = 'active' | 'all';

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** Draft strings for what is already stored for the entry date. */
function storedDraft(snapshot: Snapshot | null): Draft {
  if (snapshot === null) return EMPTY_DRAFT;
  return {
    sales7d: String(snapshot.sales7d),
    sales30d: snapshot.sales30d === null ? '' : String(snapshot.sales30d),
    sales90d: snapshot.sales90d === null ? '' : String(snapshot.sales90d),
    fbaStock: String(snapshot.fbaStock),
  };
}

/** '' stays null (missing); otherwise the value is a digits-only string. */
function parseDraft(draft: Draft): Record<FieldKey, number | null> {
  const parsed = {} as Record<FieldKey, number | null>;
  for (const { key } of FIELDS) {
    parsed[key] = draft[key] === '' ? null : Number(draft[key]);
  }
  return parsed;
}

/** Centered placeholder shown when the grid has nothing to display. */
function EmptyState({ message }: { message: string }) {
  return (
    <div className="px-4 py-8 text-center text-sm text-slate-400">{message}</div>
  );
}

/**
 * Manual data-entry grid for one date: per-SKU sales/stock inputs with
 * partial-row blocking, Excel template download/import, and status/search
 * filters. Hidden rows keep their drafts; 保存全部 saves every row with
 * filled drafts in full-grid order, which is also the numbering used in row
 * error messages regardless of the active filters.
 */
export default function DataEntryPage({ initialDate }: { initialDate?: string }) {
  const [date, setDate] = useState(initialDate ?? todayISO());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [drafts, setDrafts] = useState<Map<number, Draft>>(new Map());
  const [saveErrors, setSaveErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<Notice>(null);
  const [preview, setPreview] = useState<DataImportPreview | null>(null);
  const [saving, setSaving] = useState(false);
  const [committing, setCommitting] = useState(false);
  const gridRefs = useRef(new Map<string, HTMLInputElement>());

  const { data, loading, error, refresh } = useAsync<EntryRow[]>(
    () => window.api.snapshots.entryRows(date),
    [date],
  );

  // Reset the grid to stored values whenever a load (date change, refresh
  // after save) brings new rows.
  useEffect(() => {
    if (data === null) return;
    const next = new Map<number, Draft>();
    for (const row of data) next.set(row.sku.id, storedDraft(row.snapshot));
    setDrafts(next);
    setSaveErrors([]);
  }, [data]);

  const visibleRows = useMemo(() => {
    if (data === null) return [];
    const query = search.trim().toLowerCase();
    return data.filter((row) => {
      if (statusFilter === 'active' && row.sku.status !== 'active') return false;
      if (query === '') return true;
      return (
        row.sku.code.toLowerCase().includes(query) || row.sku.name.toLowerCase().includes(query)
      );
    });
  }, [data, statusFilter, search]);

  const hasUnsavedChanges = useMemo(() => {
    if (data === null) return false;
    return data.some((row) => {
      const draft = drafts.get(row.sku.id);
      if (draft === undefined) return false;
      const stored = storedDraft(row.snapshot);
      return FIELDS.some(({ key }) => draft[key] !== stored[key]);
    });
  }, [data, drafts]);

  // Keep the window from closing mid-edit; in-page date changes go through
  // the confirm in handleDateChange.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const handler = (event: BeforeUnloadEvent): void => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [hasUnsavedChanges]);

  // Row numbers in saveErrors follow the full grid order, so they stay
  // correct no matter which rows the filters hide.
  function clearSaveErrors(): void {
    if (saveErrors.length > 0) setSaveErrors([]);
  }

  function setInputRef(rowIndex: number, key: FieldKey) {
    return (element: HTMLInputElement | null): void => {
      const refKey = `${rowIndex}:${key}`;
      if (element === null) gridRefs.current.delete(refKey);
      else gridRefs.current.set(refKey, element);
    };
  }

  /** Enter moves to the same field one visible row down, like a spreadsheet. */
  function handleGridKeyDown(rowIndex: number, key: FieldKey) {
    return (event: ReactKeyboardEvent<HTMLInputElement>): void => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const target = gridRefs.current.get(`${rowIndex + 1}:${key}`);
      if (target !== undefined) target.focus();
    };
  }

  function handleFieldChange(skuId: number, key: FieldKey, raw: string): void {
    const digits = raw.replace(/\D/g, '');
    setDrafts((prev) => {
      const next = new Map(prev);
      next.set(skuId, { ...(prev.get(skuId) ?? EMPTY_DRAFT), [key]: digits });
      return next;
    });
    clearSaveErrors();
  }

  function handleDateChange(next: string): void {
    if (next === '' || next === date) return;
    if (next > todayISO()) {
      setNotice({ kind: 'error', text: '不能选择未来日期' });
      return;
    }
    if (
      hasUnsavedChanges &&
      !window.confirm('当前有未保存的修改，切换日期会丢失这些修改。确定要继续吗？')
    ) {
      return;
    }
    setNotice(null);
    setDate(next);
  }

  async function handleSave(): Promise<void> {
    // While a reload is in flight the grid shows the previous baseline, so
    // saving would stamp those drafts under the new date.
    if (saving || loading) return;
    if (data === null) return;
    const errors: string[] = [];
    const batch: SnapshotInput[] = [];
    // Save from ALL rows with filled drafts, in full-grid order — filters
    // must not leave hidden drafts unsaved.
    data.forEach((row, index) => {
      const rowNo = index + 1;
      const values = parseDraft(drafts.get(row.sku.id) ?? EMPTY_DRAFT);
      const filled = FIELDS.some(({ key }) => values[key] !== null);
      if (!filled) return;
      if (values.sales7d === null) errors.push(`第 ${rowNo} 行：近7天销量必填`);
      if (values.fbaStock === null) errors.push(`第 ${rowNo} 行：FBA库存必填`);
      if (values.sales7d === null || values.fbaStock === null) return;
      batch.push({
        skuId: row.sku.id,
        snapshotDate: date,
        sales7d: values.sales7d,
        sales30d: values.sales30d,
        sales90d: values.sales90d,
        fbaStock: values.fbaStock,
      });
    });
    if (errors.length > 0) {
      setSaveErrors(errors);
      return;
    }
    setSaveErrors([]);
    setSaving(true);
    try {
      const { saved } = await window.api.snapshots.saveBatch(batch);
      setNotice({ kind: 'success', text: `已保存 ${saved} 条` });
      refresh();
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `保存失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleTemplate(): Promise<void> {
    try {
      const path = await window.api.excel.saveDataTemplate();
      if (path !== null) setNotice({ kind: 'success', text: `模板已保存：${path}` });
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `下载模板失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    }
  }

  async function handleImportClick(): Promise<void> {
    try {
      const result = await window.api.excel.previewDataImport();
      if (result !== null) setPreview(result);
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `导入失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    }
  }

  async function handleImportConfirm(): Promise<void> {
    if (preview === null) return;
    setCommitting(true);
    try {
      const { saved } = await window.api.excel.commitDataImport(preview.token);
      setPreview(null);
      setNotice({ kind: 'success', text: `已导入 ${saved} 条` });
      refresh();
    } catch (cause) {
      setPreview(null);
      setNotice({
        kind: 'error',
        text: `导入失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    } finally {
      setCommitting(false);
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
    return <p className="py-16 text-center text-sm text-slate-400">正在加载录入数据…</p>;
  }

  if (data === null) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">数据录入</h1>
        <div className="flex flex-wrap items-center gap-2">
          <label htmlFor="entry-date" className="text-sm text-slate-500">
            数据日期
          </label>
          <input
            id="entry-date"
            type="date"
            value={date}
            max={todayISO()}
            onChange={(event) => handleDateChange(event.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
          />
          <input
            type="text"
            aria-label="搜索"
            placeholder="搜索 SKU / 名称"
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              clearSaveErrors();
            }}
            className="w-44 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
          />
          <div
            role="group"
            aria-label="状态筛选"
            className="flex overflow-hidden rounded-md border border-slate-300 bg-white text-sm"
          >
            <button
              type="button"
              onClick={() => {
                setStatusFilter('active');
                clearSaveErrors();
              }}
              className={`px-3 py-1.5 ${
                statusFilter === 'active'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              在售
            </button>
            <button
              type="button"
              onClick={() => {
                setStatusFilter('all');
                clearSaveErrors();
              }}
              className={`px-3 py-1.5 ${
                statusFilter === 'all'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              在售+暂停
            </button>
          </div>
          <button
            type="button"
            onClick={handleTemplate}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            下载模板
          </button>
          <button
            type="button"
            onClick={handleImportClick}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            导入 Excel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            保存全部
          </button>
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

      {saveErrors.length > 0 && (
        <div
          role="alert"
          className="rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700"
        >
          {saveErrors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}

      <section className="rounded-lg border border-slate-200 bg-white">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">SKU</th>
              <th className="py-2 pr-3 font-medium">名称</th>
              <th className="py-2 pr-3 font-medium">最后数据日期</th>
              {FIELDS.map((field) => (
                <th key={field.key} className="py-2 pr-3 font-medium">
                  {field.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, index) => {
              const draft = drafts.get(row.sku.id) ?? EMPTY_DRAFT;
              return (
                <tr key={row.sku.id} className="border-b border-slate-100 last:border-0">
                  <td className="py-2 pr-3 font-mono text-xs">{row.sku.code}</td>
                  <td className="py-2 pr-3">{row.sku.name}</td>
                  <td className="py-2 pr-3 text-slate-500">
                    <div className="tabular-nums">
                      {row.lastSnapshot === null ? '从未录入' : row.lastSnapshot.snapshotDate}
                    </div>
                    <div className="text-xs text-slate-400 tabular-nums">
                      {row.dataAgeDays === null ? '' : `${row.dataAgeDays} 天前`}
                    </div>
                  </td>
                  {FIELDS.map((field) => (
                    <td key={field.key} className="py-2 pr-3">
                      <input
                        ref={setInputRef(index, field.key)}
                        type="text"
                        inputMode="numeric"
                        aria-label={`${row.sku.code} ${field.label}`}
                        className="w-20 rounded-md border border-slate-300 px-2 py-1 text-right text-sm tabular-nums focus:border-slate-500 focus:outline-none"
                        value={draft[field.key]}
                        onChange={(event) =>
                          handleFieldChange(row.sku.id, field.key, event.target.value)
                        }
                        onKeyDown={handleGridKeyDown(index, field.key)}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        {visibleRows.length === 0 && <EmptyState message="没有符合条件的 SKU" />}
      </section>

      <ImportPreviewDialog
        preview={preview}
        committing={committing}
        onCancel={() => setPreview(null)}
        onConfirm={handleImportConfirm}
      />
    </div>
  );
}
