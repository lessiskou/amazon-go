import type BetterSqlite3 from 'better-sqlite3';
import type {
  Shipment,
  ShipmentInput,
  ShipmentItem,
  ShipmentStatus,
} from '../../../shared/types';

export interface ShipmentRepository {
  list(): Shipment[];
  getById(id: number): Shipment | null;
  create(input: ShipmentInput): Shipment;
  /** One transaction: new numbers insert; existing in_transit replaced; received rejected. */
  importMany(inputs: ShipmentInput[]): number;
  update(id: number, input: ShipmentInput): Shipment;
  setStatus(id: number, status: ShipmentStatus, receivedDate: string | null): Shipment;
  delete(id: number): void;
  /** skuId -> summed qty over in-transit shipments only. */
  inTransitBySku(): Map<number, number>;
}

interface ShipmentRow {
  id: number;
  shipment_no: string;
  ship_date: string;
  status: ShipmentStatus;
  received_date: string | null;
  note: string;
  created_at: string;
  updated_at: string;
}

interface ShipmentItemRow {
  id: number;
  shipment_id: number;
  sku_id: number;
  qty: number;
}

interface InTransitTotalRow {
  sku_id: number;
  total: number;
}

function toShipment(row: ShipmentRow, items: ShipmentItem[]): Shipment {
  return {
    id: row.id,
    shipmentNo: row.shipment_no,
    shipDate: row.ship_date,
    status: row.status,
    receivedDate: row.received_date,
    note: row.note,
    items,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toShipmentItem(row: ShipmentItemRow): ShipmentItem {
  return {
    id: row.id,
    skuId: row.sku_id,
    qty: row.qty,
  };
}

function validateInput(input: ShipmentInput): void {
  const shipmentNo = input.shipmentNo.trim();
  if (!shipmentNo) {
    throw new Error('发货单号不能为空');
  }
  const seenSkuIds = new Set<number>();
  for (const item of input.items) {
    if (!Number.isInteger(item.qty) || item.qty <= 0) {
      throw new Error(`发货数量必须为大于 0 的整数：SKU ${item.skuId}`);
    }
    if (seenSkuIds.has(item.skuId)) {
      throw new Error(`发货单内 SKU 重复：${item.skuId}`);
    }
    seenSkuIds.add(item.skuId);
  }
}

export function createShipmentRepository(db: BetterSqlite3.Database): ShipmentRepository {
  const selectAll = db.prepare('SELECT * FROM shipments ORDER BY id ASC');
  const selectById = db.prepare('SELECT * FROM shipments WHERE id = ?');
  // `shipment_no` is declared COLLATE NOCASE, so this lookup is case-insensitive.
  const selectByShipmentNo = db.prepare('SELECT * FROM shipments WHERE shipment_no = ?');
  const selectAllItems = db.prepare(
    'SELECT * FROM shipment_items ORDER BY shipment_id ASC, id ASC',
  );
  const selectItemsByShipment = db.prepare(
    'SELECT * FROM shipment_items WHERE shipment_id = ? ORDER BY id ASC',
  );
  const insertShipment = db.prepare(
    `INSERT INTO shipments (shipment_no, ship_date, status, received_date, note, created_at, updated_at)
     VALUES (?, ?, 'in_transit', NULL, ?, ?, ?)`,
  );
  const insertItem = db.prepare(
    'INSERT INTO shipment_items (shipment_id, sku_id, qty) VALUES (?, ?, ?)',
  );
  const updateById = db.prepare(
    `UPDATE shipments SET shipment_no = ?, ship_date = ?, note = ?, updated_at = ?
     WHERE id = ?`,
  );
  const updateStatusById = db.prepare(
    `UPDATE shipments SET status = ?, received_date = ?, updated_at = ?
     WHERE id = ?`,
  );
  const deleteItemsByShipment = db.prepare('DELETE FROM shipment_items WHERE shipment_id = ?');
  const deleteById = db.prepare('DELETE FROM shipments WHERE id = ?');
  const selectInTransitTotals = db.prepare(
    `SELECT si.sku_id AS sku_id, SUM(si.qty) AS total
     FROM shipment_items si
     JOIN shipments s ON s.id = si.shipment_id
     WHERE s.status = 'in_transit'
     GROUP BY si.sku_id`,
  );

  function getById(id: number): Shipment | null {
    const row = selectById.get(id) as ShipmentRow | undefined;
    if (!row) {
      return null;
    }
    const items = (selectItemsByShipment.all(id) as ShipmentItemRow[]).map(toShipmentItem);
    return toShipment(row, items);
  }

  function list(): Shipment[] {
    const rows = selectAll.all() as ShipmentRow[];
    const itemRows = selectAllItems.all() as ShipmentItemRow[];
    const itemsByShipment = new Map<number, ShipmentItem[]>();
    for (const itemRow of itemRows) {
      const items = itemsByShipment.get(itemRow.shipment_id);
      if (items) {
        items.push(toShipmentItem(itemRow));
      } else {
        itemsByShipment.set(itemRow.shipment_id, [toShipmentItem(itemRow)]);
      }
    }
    return rows.map((row) => toShipment(row, itemsByShipment.get(row.id) ?? []));
  }

  function requireExisting(id: number): ShipmentRow {
    const row = selectById.get(id) as ShipmentRow | undefined;
    if (!row) {
      throw new Error(`发货单不存在：${id}`);
    }
    return row;
  }

  function requireAvailableShipmentNo(shipmentNo: string, selfId?: number): void {
    const existing = selectByShipmentNo.get(shipmentNo) as ShipmentRow | undefined;
    if (existing && existing.id !== selfId) {
      throw new Error(`发货单号已存在：${shipmentNo}`);
    }
  }

  const createOne = db.transaction((input: ShipmentInput): Shipment => {
    const shipmentNo = input.shipmentNo.trim();
    requireAvailableShipmentNo(shipmentNo);
    const now = new Date().toISOString();
    const result = insertShipment.run(shipmentNo, input.shipDate, input.note, now, now);
    const shipmentId = Number(result.lastInsertRowid);
    for (const item of input.items) {
      insertItem.run(shipmentId, item.skuId, item.qty);
    }
    return getById(shipmentId)!;
  });

  function create(input: ShipmentInput): Shipment {
    validateInput(input);
    return createOne(input);
  }

  const importAll = db.transaction((inputs: ShipmentInput[]): number => {
    for (const input of inputs) {
      validateInput(input);
      const shipmentNo = input.shipmentNo.trim();
      const existing = selectByShipmentNo.get(shipmentNo) as ShipmentRow | undefined;
      const now = new Date().toISOString();
      if (existing) {
        if (existing.status !== 'in_transit') {
          throw new Error(`发货单已到仓，不能导入：${existing.shipment_no}`);
        }
        // Replace date/note/items only; keep the stored shipment number untouched.
        updateById.run(existing.shipment_no, input.shipDate, input.note, now, existing.id);
        deleteItemsByShipment.run(existing.id);
        for (const item of input.items) {
          insertItem.run(existing.id, item.skuId, item.qty);
        }
      } else {
        const result = insertShipment.run(shipmentNo, input.shipDate, input.note, now, now);
        const shipmentId = Number(result.lastInsertRowid);
        for (const item of input.items) {
          insertItem.run(shipmentId, item.skuId, item.qty);
        }
      }
    }
    return inputs.length;
  });

  function importMany(inputs: ShipmentInput[]): number {
    return importAll(inputs);
  }

  const replaceOne = db.transaction((id: number, input: ShipmentInput): Shipment => {
    requireExisting(id);
    requireAvailableShipmentNo(input.shipmentNo.trim(), id);
    const now = new Date().toISOString();
    updateById.run(input.shipmentNo.trim(), input.shipDate, input.note, now, id);
    deleteItemsByShipment.run(id);
    for (const item of input.items) {
      insertItem.run(id, item.skuId, item.qty);
    }
    return getById(id)!;
  });

  function update(id: number, input: ShipmentInput): Shipment {
    validateInput(input);
    return replaceOne(id, input);
  }

  function setStatus(id: number, status: ShipmentStatus, receivedDate: string | null): Shipment {
    requireExisting(id);
    const now = new Date().toISOString();
    // Switching back to in_transit always clears the received date.
    updateStatusById.run(status, status === 'received' ? receivedDate : null, now, id);
    return getById(id)!;
  }

  function remove(id: number): void {
    deleteById.run(id);
  }

  function inTransitBySku(): Map<number, number> {
    const rows = selectInTransitTotals.all() as InTransitTotalRow[];
    return new Map(rows.map((row) => [row.sku_id, row.total]));
  }

  return {
    list,
    getById,
    create,
    importMany,
    update,
    setStatus,
    delete: remove,
    inTransitBySku,
  };
}
