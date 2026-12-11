import { useState } from 'react';
import type { Shipment, ShipmentInput, Sku } from '../../../shared/types';
import { useAsync } from '../hooks/useAsync';

/** One editable detail line: the selected SKU id and the qty as input text. */
interface DraftLine {
  skuId: string;
  qty: string;
}

interface ShipmentDialogProps {
  /** null creates a new shipment; otherwise the shipment being edited. */
  shipment: Shipment | null;
  /** Every stored shipment number; uniqueness is case-insensitive (NOCASE). */
  existingNos: string[];
  /** True while the shipment list reloads; saving against the stale baseline is blocked. */
  listLoading: boolean;
  /** Persist the input; a rejection keeps the dialog open and shows the error. */
  onSave(input: ShipmentInput): Promise<void>;
  onClose(): void;
}

const EMPTY_LINE: DraftLine = { skuId: '', qty: '' };

const INPUT_CLASS =
  'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm focus:border-slate-500 focus:outline-none';

/**
 * Create/edit shipment modal: header fields (单号 / 日期 / 备注) plus SKU
 * detail lines that can be added and removed. Line state resets on every
 * mount because the parent conditionally renders the dialog per open.
 */
export default function ShipmentDialog({
  shipment,
  existingNos,
  listLoading,
  onSave,
  onClose,
}: ShipmentDialogProps) {
  const [shipmentNo, setShipmentNo] = useState(shipment?.shipmentNo ?? '');
  const [shipDate, setShipDate] = useState(shipment?.shipDate ?? '');
  const [note, setNote] = useState(shipment?.note ?? '');
  const [lines, setLines] = useState<DraftLine[]>(
    shipment === null
      ? [{ ...EMPTY_LINE }]
      : shipment.items.map((item) => ({ skuId: String(item.skuId), qty: String(item.qty) })),
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { data: skus, loading: skusLoading } = useAsync<Sku[]>(() => window.api.skus.list(), []);

  // The stored numbers minus this shipment's own number define the
  // case-insensitive uniqueness scope.
  const otherNos = existingNos.filter(
    (no) => shipment === null || no.toLowerCase() !== shipment.shipmentNo.toLowerCase(),
  );

  // Row numbers inside the errors follow the dialog line order, so any edit
  // clears them instead of leaving stale numbers behind.
  function clearErrors(): void {
    if (errors.length > 0 || serverError !== null) {
      setErrors([]);
      setServerError(null);
    }
  }

  function updateLine(index: number, patch: Partial<DraftLine>): void {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    clearErrors();
  }

  function addLine(): void {
    setLines((prev) => [...prev, { ...EMPTY_LINE }]);
    clearErrors();
  }

  function removeLine(index: number): void {
    setLines((prev) => prev.filter((_, i) => i !== index));
    clearErrors();
  }

  function validate(): string[] {
    const found: string[] = [];
    const no = shipmentNo.trim();
    if (no === '') {
      found.push('发货单号必填');
    } else if (otherNos.some((existing) => existing.toLowerCase() === no.toLowerCase())) {
      found.push(`发货单号已存在：${no}`);
    }
    if (shipDate === '') found.push('发货日期必填');
    if (lines.length === 0) found.push('请至少添加一行明细');
    const seen = new Set<string>();
    lines.forEach((line, index) => {
      const rowNo = index + 1;
      if (line.skuId === '') {
        found.push(`明细行 ${rowNo}：请选择 SKU`);
      } else if (seen.has(line.skuId)) {
        found.push(`明细行 ${rowNo}：SKU 不能重复`);
      }
      seen.add(line.skuId);
      const qty = Number(line.qty);
      if (line.qty === '' || !Number.isInteger(qty) || qty <= 0) {
        found.push(`明细行 ${rowNo}：数量必须为大于 0 的整数`);
      }
    });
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
      await onSave({
        shipmentNo: shipmentNo.trim(),
        shipDate,
        note,
        items: lines.map((line) => ({ skuId: Number(line.skuId), qty: Number(line.qty) })),
      });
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
        aria-label="发货单"
        className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <h2 className="text-base font-semibold">{shipment === null ? '新建发货单' : '编辑发货单'}</h2>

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

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block text-xs text-slate-500">
            发货单号
            <input
              type="text"
              value={shipmentNo}
              onChange={(event) => {
                setShipmentNo(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            发货日期
            <input
              type="date"
              value={shipDate}
              onChange={(event) => {
                setShipDate(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS}`}
            />
          </label>
          <label className="block text-xs text-slate-500">
            备注
            <textarea
              rows={1}
              value={note}
              onChange={(event) => {
                setNote(event.target.value);
                clearErrors();
              }}
              className={`mt-1 ${INPUT_CLASS} resize-none`}
            />
          </label>
        </div>

        <div className="mt-4 rounded-md border border-slate-200">
          <div className="flex items-center border-b border-slate-200 px-3 py-1.5 text-xs text-slate-500">
            <span className="flex-1">SKU</span>
            <span className="w-24">数量</span>
            <span className="w-16" />
          </div>
          {lines.map((line, index) => (
            <div
              key={index}
              className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 last:border-0"
            >
              <select
                aria-label="SKU"
                value={line.skuId}
                onChange={(event) => updateLine(index, { skuId: event.target.value })}
                className={`${INPUT_CLASS} flex-1`}
              >
                <option value="">请选择 SKU</option>
                {(skus ?? []).map((sku) => (
                  <option key={sku.id} value={String(sku.id)}>
                    {sku.name ? `${sku.code}（${sku.name}）` : sku.code}
                  </option>
                ))}
              </select>
              <input
                type="text"
                inputMode="numeric"
                aria-label="数量"
                className={`${INPUT_CLASS} w-24 text-right tabular-nums`}
                value={line.qty}
                onChange={(event) => updateLine(index, { qty: event.target.value.replace(/\D/g, '') })}
              />
              <button
                type="button"
                onClick={() => removeLine(index)}
                disabled={busy}
                className="shrink-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-600 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                删除行
              </button>
            </div>
          ))}
        </div>
        {skusLoading && <p className="mt-1 text-xs text-slate-400">正在加载 SKU…</p>}

        <div className="mt-4 flex items-center justify-between">
          <button
            type="button"
            onClick={addLine}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            添加一行
          </button>
          <div className="flex gap-2">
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
              {busy ? '正在保存…' : '保存发货单'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
