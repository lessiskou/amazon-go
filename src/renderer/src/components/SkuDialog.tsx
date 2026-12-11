import { useState } from 'react';
import type { Sku, SkuInput, SkuStatus } from '../../../shared/types';

interface SkuDialogProps {
  /** null creates a new SKU; otherwise the SKU being edited. */
  sku: Sku | null;
  /** Every stored SKU code; uniqueness is case-insensitive (NOCASE). */
  existingCodes: string[];
  /** True while the SKU list reloads; saving against the stale baseline is blocked. */
  listLoading: boolean;
  /** Persist the input; a rejection keeps the dialog open and shows the error. */
  onSave(input: SkuInput): Promise<void>;
  onClose(): void;
}

const STATUS_OPTIONS: { value: SkuStatus; label: string }[] = [
  { value: 'active', label: '在售' },
  { value: 'paused', label: '暂停' },
  { value: 'discontinued', label: '停售' },
];

const INPUT_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none';

/**
 * Create/edit SKU modal: 编码 / 名称 / 状态 / 备注. The code stays editable per
 * spec 7.5; changing it on an existing SKU shows the import-template warning
 * and uniqueness is checked against the other stored codes (the DB's UNIQUE
 * constraint remains the backstop behind the client-side check).
 */
export default function SkuDialog({ sku, existingCodes, listLoading, onSave, onClose }: SkuDialogProps) {
  const [code, setCode] = useState(sku?.code ?? '');
  const [name, setName] = useState(sku?.name ?? '');
  const [status, setStatus] = useState<SkuStatus>(sku?.status ?? 'active');
  const [note, setNote] = useState(sku?.note ?? '');
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // The stored codes minus this SKU's own original code define the
  // case-insensitive uniqueness scope.
  const otherCodes = existingCodes.filter(
    (existing) => sku === null || existing.toLowerCase() !== sku.code.toLowerCase(),
  );

  // 编辑时改了编码：导入模板里的 SKU 也要跟着改，必须先提醒（spec 7.5）。
  const codeChanged = sku !== null && code.trim() !== sku.code;

  function clearErrors(): void {
    if (errors.length > 0 || serverError !== null) {
      setErrors([]);
      setServerError(null);
    }
  }

  function validate(): string[] {
    const found: string[] = [];
    const trimmed = code.trim();
    if (trimmed === '') {
      found.push('SKU 编码必填');
    } else if (otherCodes.some((existing) => existing.toLowerCase() === trimmed.toLowerCase())) {
      found.push(`SKU 编码已存在：${trimmed}`);
    }
    return found;
  }

  async function handleSave(): Promise<void> {
    if (busy || listLoading) return;
    const found = validate();
    if (found.length > 0) {
      setErrors(found);
      return;
    }
    setErrors([]);
    setServerError(null);
    setBusy(true);
    try {
      await onSave({ code: code.trim(), name, status, note });
      onClose();
    } catch (cause) {
      setServerError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
      <div
        role="dialog"
        aria-label="SKU"
        className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <h2 className="text-base font-semibold">{sku === null ? '新建 SKU' : '编辑 SKU'}</h2>

        {(errors.length > 0 || serverError !== null) && (
          <div
            role="alert"
            className="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
          >
            {errors.map((message) => (
              <p key={message}>{message}</p>
            ))}
            {serverError !== null && <p>{serverError}</p>}
          </div>
        )}

        {codeChanged && (
          <div
            role="status"
            className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-700"
          >
            导入模板需改用新 SKU
          </div>
        )}

        <div className="mt-3 space-y-3">
          <label className="block text-xs text-slate-500">
            SKU 编码
            <input
              type="text"
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS} font-mono`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            名称
            <input
              type="text"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            状态
            <select
              value={status}
              onChange={(event) => {
                setStatus(event.target.value as SkuStatus);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS}`}
            >
              {STATUS_OPTIONS.map(({ value, label }) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-slate-500">
            备注
            <textarea
              rows={2}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS} resize-none`}
            />
          </label>
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy || listLoading}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? '正在保存…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
}
