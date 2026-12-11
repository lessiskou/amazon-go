import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ShipmentImportPreview } from '../../../main/services/excel';
import type { Shipment, ShipmentInput, ShipmentStatus } from '../../../shared/types';
import ImportPreviewDialog from '../components/ImportPreviewDialog';
import ShipmentDialog from '../components/ShipmentDialog';
import { formatNumber } from '../lib/format';

type StatusFilter = 'all' | ShipmentStatus;

type Notice = { kind: 'success' | 'error'; text: string } | null;

/** Which destructive row action the confirmation modal stands for. */
type ConfirmAction =
  | { kind: 'receive'; shipment: Shipment }
  | { kind: 'undo'; shipment: Shipment }
  | { kind: 'delete'; shipment: Shipment };

/** null keeps the dialog closed; create and edit share one modal instance. */
type DialogState = { mode: 'create' } | { mode: 'edit'; shipment: Shipment } | null;

const STATUS_META: Record<ShipmentStatus, { label: string; className: string }> = {
  in_transit: { label: '在途', className: 'border-sky-200 bg-sky-50 text-sky-700' },
  received: { label: '已到仓', className: 'border-emerald-200 bg-emerald-50 text-emerald-700' },
};

const FILTERS: { value: StatusFilter; label: string }[] = [
  { value: 'all', label: '全部' },
  { value: 'in_transit', label: '在途' },
  { value: 'received', label: '已到仓' },
];

const ROW_BUTTON =
  'rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';
const ROW_BUTTON_DANGER =
  'rounded-md border border-red-200 bg-white px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50';

function shipmentQty(shipment: Shipment): number {
  return shipment.items.reduce((sum, item) => sum + item.qty, 0);
}

/** Double-confirm copy; the received hint steers FBA stock to the entry page. */
function confirmMessage(action: ConfirmAction): string {
  const no = action.shipment.shipmentNo;
  if (action.kind === 'receive') {
    return `确认将发货单 ${no} 标记为已到仓吗？FBA库存请在下一次数据录入中更新。`;
  }
  if (action.kind === 'undo') {
    return `确认将发货单 ${no} 撤销到仓、恢复为在途吗？`;
  }
  return `确认删除发货单 ${no} 吗？明细将一并删除，在途数量随之减少。`;
}

/** Centered placeholder shown when the list has nothing to display. */
function EmptyState({ message }: { message: string }) {
  return <div className="px-4 py-8 text-center text-sm text-slate-400">{message}</div>;
}

/** Status pill for 在途 / 已到仓. */
function ShipmentStatusBadge({ status }: { status: ShipmentStatus }) {
  const meta = STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}
    >
      {meta.label}
    </span>
  );
}

/** Modal two-button confirmation for the destructive row actions. */
function ActionConfirmDialog({
  action,
  busy,
  onCancel,
  onConfirm,
}: {
  action: ConfirmAction | null;
  busy: boolean;
  onCancel(): void;
  onConfirm(): void;
}) {
  if (action === null) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4">
      <div
        role="dialog"
        aria-label="操作确认"
        className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-5 shadow-lg"
      >
        <p className="text-sm text-slate-700">{confirmMessage(action)}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            确认
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Shipment management page: ticket list with status filter, in-transit
 * summary, create/edit dialog, mark-received/undo/delete confirmations and
 * the shipment Excel import flow.
 */
export default function ShipmentsPage() {
  const [shipments, setShipments] = useState<Shipment[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [notice, setNotice] = useState<Notice>(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [preview, setPreview] = useState<ShipmentImportPreview | null>(null);
  const [committing, setCommitting] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [acting, setActing] = useState(false);
  const loadRunRef = useRef(0);

  /**
   * List loader with the shared `useAsync` stale-run semantics (superseded
   * runs never write state), but awaitable: unlike the hook's refresh the
   * reload runs inline after each mutation, so the saved/reloaded rows are
   * committed before the handler resolves. The hook's effect-based refresh
   * makes that timing racy (the row could lag the dialog close by a
   * macrotask) and the hook exposes no way to write its cache directly.
   * Errors land in `error` instead of rejecting, so callers only handle
   * their own mutation failures.
   */
  const loadShipments = useCallback(async (): Promise<void> => {
    const run = ++loadRunRef.current;
    setLoading(true);
    setError(null);
    try {
      const rows = await window.api.shipments.list();
      if (run !== loadRunRef.current) return;
      setShipments(rows);
    } catch (cause) {
      if (run !== loadRunRef.current) return;
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (run === loadRunRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadShipments();
  }, [loadShipments]);

  const data = shipments;

  const existingNos = useMemo(
    () => (data ?? []).map((shipment) => shipment.shipmentNo),
    [data],
  );

  const visibleShipments = useMemo(() => {
    if (data === null) return [];
    return [...data]
      .filter((shipment) => statusFilter === 'all' || shipment.status === statusFilter)
      .sort((a, b) => b.shipDate.localeCompare(a.shipDate));
  }, [data, statusFilter]);

  const inTransit = useMemo(() => {
    const rows = (data ?? []).filter((shipment) => shipment.status === 'in_transit');
    return {
      count: rows.length,
      qty: rows.reduce((sum, shipment) => sum + shipmentQty(shipment), 0),
    };
  }, [data]);

  async function handleSaveShipment(input: ShipmentInput): Promise<void> {
    // The dialog owns validation and the busy guard; a rejection surfaces in
    // the dialog and keeps it open.
    if (dialog !== null && dialog.mode === 'edit') {
      await window.api.shipments.update(dialog.shipment.id, input);
    } else {
      await window.api.shipments.create(input);
    }
    setNotice({ kind: 'success', text: `发货单 ${input.shipmentNo} 已保存` });
    await loadShipments();
  }

  async function handleConfirmAction(): Promise<void> {
    // While a reload is in flight the rows on screen may not match storage.
    if (confirmAction === null || acting || loading) return;
    const { kind, shipment } = confirmAction;
    setActing(true);
    try {
      if (kind === 'receive') {
        await window.api.shipments.setStatus(shipment.id, 'received');
      } else if (kind === 'undo') {
        await window.api.shipments.setStatus(shipment.id, 'in_transit');
      } else {
        await window.api.shipments.delete(shipment.id);
      }
      setConfirmAction(null);
      setNotice({
        kind: 'success',
        text:
          kind === 'receive'
            ? `发货单 ${shipment.shipmentNo} 已标记为已到仓`
            : kind === 'undo'
              ? `发货单 ${shipment.shipmentNo} 已恢复为在途`
              : `发货单 ${shipment.shipmentNo} 已删除`,
      });
      await loadShipments();
    } catch (cause) {
      setConfirmAction(null);
      setNotice({
        kind: 'error',
        text: `操作失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    } finally {
      setActing(false);
    }
  }

  async function handleTemplate(): Promise<void> {
    try {
      const path = await window.api.excel.saveShipmentTemplate();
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
      const result = await window.api.excel.previewShipmentImport();
      if (result !== null) setPreview(result);
    } catch (cause) {
      setNotice({
        kind: 'error',
        text: `导入失败：${cause instanceof Error ? cause.message : String(cause)}`,
      });
    }
  }

  async function handleImportConfirm(): Promise<void> {
    if (preview === null || committing || loading) return;
    setCommitting(true);
    try {
      const { saved } = await window.api.excel.commitShipmentImport(preview.token);
      setPreview(null);
      setNotice({ kind: 'success', text: `已导入 ${saved} 条` });
      await loadShipments();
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
          onClick={() => void loadShipments()}
          className="mt-3 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
        >
          重试
        </button>
      </section>
    );
  }

  if (loading && data === null) {
    return <p className="py-16 text-center text-sm text-slate-400">正在加载发货单…</p>;
  }

  if (data === null) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">发货管理</h1>
          <p className="mt-1 text-sm text-slate-500">
            在途发货单 {inTransit.count} 票 / 在途件数 {inTransit.qty}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
          <button
            type="button"
            onClick={() => setDialog({ mode: 'create' })}
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white hover:bg-slate-700"
          >
            新建发货单
          </button>
          <button
            type="button"
            onClick={handleImportClick}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            导入发货 Excel
          </button>
          <button
            type="button"
            onClick={handleTemplate}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
          >
            下载发货模板
          </button>
        </div>
      </div>

      {error !== null && data !== null && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
          <p>刷新失败：{error}</p>
          <button
            type="button"
            onClick={() => void loadShipments()}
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
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
              <th className="py-2 pr-3 font-medium">发货单号</th>
              <th className="py-2 pr-3 font-medium">发货日期</th>
              <th className="py-2 pr-3 text-right font-medium">SKU 数</th>
              <th className="py-2 pr-3 text-right font-medium">总件数</th>
              <th className="py-2 pr-3 font-medium">状态</th>
              <th className="py-2 pr-3 font-medium">备注</th>
              <th className="py-2 font-medium">操作</th>
            </tr>
          </thead>
          <tbody>
            {visibleShipments.map((shipment) => (
              <tr key={shipment.id} className="border-b border-slate-100 last:border-0">
                <td className="py-2 pr-3 font-mono text-xs">{shipment.shipmentNo}</td>
                <td className="py-2 pr-3 tabular-nums">{shipment.shipDate}</td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {formatNumber(shipment.items.length)}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums">
                  {formatNumber(shipmentQty(shipment))}
                </td>
                <td className="py-2 pr-3">
                  <ShipmentStatusBadge status={shipment.status} />
                </td>
                <td className="py-2 pr-3 text-slate-500">
                  {shipment.note === '' ? '—' : shipment.note}
                </td>
                <td className="py-2">
                  <div className="flex gap-1">
                    {shipment.status === 'in_transit' ? (
                      <button
                        type="button"
                        disabled={loading || acting}
                        onClick={() => setConfirmAction({ kind: 'receive', shipment })}
                        className={ROW_BUTTON}
                      >
                        标记已到仓
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={loading || acting}
                        onClick={() => setConfirmAction({ kind: 'undo', shipment })}
                        className={ROW_BUTTON}
                      >
                        撤销到仓
                      </button>
                    )}
                    {/* Editing is gated to in-transit shipments; a received
                        record is reopened deliberately via 撤销到仓 first
                        (spec 8.3: received shipments are immutable). */}
                    {shipment.status === 'in_transit' && (
                      <button
                        type="button"
                        disabled={loading}
                        onClick={() => setDialog({ mode: 'edit', shipment })}
                        className={ROW_BUTTON}
                      >
                        编辑
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={loading || acting}
                      onClick={() => setConfirmAction({ kind: 'delete', shipment })}
                      className={ROW_BUTTON_DANGER}
                    >
                      删除
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {visibleShipments.length === 0 && (
          <EmptyState message={data.length === 0 ? '暂无发货单' : '没有符合条件的发货单'} />
        )}
      </section>

      {dialog !== null && (
        <ShipmentDialog
          shipment={dialog.mode === 'edit' ? dialog.shipment : null}
          existingNos={existingNos}
          listLoading={loading}
          onSave={handleSaveShipment}
          onClose={() => setDialog(null)}
        />
      )}

      <ImportPreviewDialog
        preview={preview}
        committing={committing}
        onCancel={() => setPreview(null)}
        onConfirm={handleImportConfirm}
      />

      <ActionConfirmDialog
        action={confirmAction}
        busy={acting || loading}
        onCancel={() => setConfirmAction(null)}
        onConfirm={handleConfirmAction}
      />
    </div>
  );
}
