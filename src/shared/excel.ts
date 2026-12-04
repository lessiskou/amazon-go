import { daysBetween, isValidISODate } from './dates';
import type { ShipmentStatus, Sku } from './types';

/** 数据导入模板表头（列名即单元格读取键）。 */
export const DATA_HEADERS: string[] = ['数据日期', 'SKU', '近7天销量', '近30天销量', '近90天销量', 'FBA库存'];

/** 发货导入模板表头。 */
export const SHIPMENT_HEADERS: string[] = ['发货单号', '发货日期', 'SKU', '数量', '备注'];

export interface DataImportRow {
  row: number;
  skuId: number;
  snapshotDate: string;
  sales7d: number;
  sales30d: number | null;
  sales90d: number | null;
  fbaStock: number;
}

export interface RowError {
  row: number;
  message: string;
}

export interface DataValidationResult {
  rows: DataImportRow[];
  errors: RowError[];
  warnings: RowError[];
}

export interface ShipmentImportGroup {
  shipmentNo: string;
  shipDate: string;
  note: string;
  items: { row: number; skuId: number; qty: number }[];
}

export interface ShipmentValidationResult {
  groups: ShipmentImportGroup[];
  errors: RowError[];
  warnings: RowError[];
}

/** Read a cell as trimmed text; null/undefined become ''. */
function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

/** Blank cells: null, undefined or whitespace-only text. */
function isBlank(value: unknown): boolean {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '');
}

/** Parse a cell as an integer; null when it is not one. Blank text stays null. */
function toCount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isInteger(value) ? value : null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (!text) return null;
    const parsed = Number(text);
    return Number.isInteger(parsed) ? parsed : null;
  }
  return null;
}

type RequiredCount = { value: number } | { error: string };

/** Required non-negative integer cell (e.g. 近7天销量, FBA库存). */
function parseNonNegativeCount(value: unknown, label: string): RequiredCount {
  if (isBlank(value)) return { error: `${label}不能为空` };
  const parsed = toCount(value);
  if (parsed === null || parsed < 0) {
    return { error: `${label}必须为大于等于 0 的整数：${cellText(value)}` };
  }
  return { value: parsed };
}

/** Required positive integer cell (shipment 数量). */
function parsePositiveCount(value: unknown, label: string): RequiredCount {
  if (isBlank(value)) return { error: `${label}不能为空` };
  const parsed = toCount(value);
  if (parsed === null || parsed <= 0) {
    return { error: `${label}必须为大于 0 的整数：${cellText(value)}` };
  }
  return { value: parsed };
}

/** Optional non-negative integer cell (近30天/近90天销量); blank means null. */
function parseOptionalCount(value: unknown, label: string): { value: number | null } | { error: string } {
  if (isBlank(value)) return { value: null };
  const parsed = toCount(value);
  if (parsed === null || parsed < 0) {
    return { error: `${label}必须为大于等于 0 的整数：${cellText(value)}` };
  }
  return { value: parsed };
}

/** Case-insensitive exact SKU lookup keyed by trimmed code. */
function skuLookup(skus: Sku[]): Map<string, Sku> {
  const lookup = new Map<string, Sku>();
  for (const sku of skus) {
    lookup.set(sku.code.trim().toLowerCase(), sku);
  }
  return lookup;
}

/**
 * Validate data-import rows (one object per Excel row keyed by 数据日期).
 * Row numbers include the header row, so data starts at Excel row 2.
 * Each row reports at most one error; only fully valid rows land in `rows`.
 * Fully blank rows (all mapped cells empty) are ignored — they still consume
 * their Excel row number but produce neither error nor row.
 */
export function validateDataRows(
  rawRows: Record<string, unknown>[],
  skus: Sku[],
  today: string,
): DataValidationResult {
  const lookup = skuLookup(skus);
  const rows: DataImportRow[] = [];
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const seen = new Set<string>();

  rawRows.forEach((raw, index) => {
    const row = index + 2;

    // A partially filled row is NOT blank and goes through the normal rules.
    if (DATA_HEADERS.every((header) => isBlank(raw[header]))) return;

    const date = cellText(raw[DATA_HEADERS[0]]);
    if (!date) {
      errors.push({ row, message: '数据日期不能为空' });
      return;
    }
    if (!isValidISODate(date)) {
      errors.push({ row, message: `数据日期无效，应为 YYYY-MM-DD：${date}` });
      return;
    }
    if (daysBetween(date, today) < 0) {
      errors.push({ row, message: `数据日期不能是未来日期：${date}` });
      return;
    }

    const code = cellText(raw[DATA_HEADERS[1]]);
    const sku = code ? lookup.get(code.toLowerCase()) : undefined;
    if (!sku) {
      errors.push({ row, message: code ? `未知 SKU：${code}` : 'SKU 不能为空' });
      return;
    }

    const sales7 = parseNonNegativeCount(raw[DATA_HEADERS[2]], DATA_HEADERS[2]);
    if ('error' in sales7) {
      errors.push({ row, message: sales7.error });
      return;
    }
    const sales30 = parseOptionalCount(raw[DATA_HEADERS[3]], DATA_HEADERS[3]);
    if ('error' in sales30) {
      errors.push({ row, message: sales30.error });
      return;
    }
    const sales90 = parseOptionalCount(raw[DATA_HEADERS[4]], DATA_HEADERS[4]);
    if ('error' in sales90) {
      errors.push({ row, message: sales90.error });
      return;
    }
    const stock = parseNonNegativeCount(raw[DATA_HEADERS[5]], DATA_HEADERS[5]);
    if ('error' in stock) {
      errors.push({ row, message: stock.error });
      return;
    }

    const key = `${sku.id}|${date}`;
    if (seen.has(key)) {
      errors.push({ row, message: `SKU ${sku.code} 在 ${date} 重复出现` });
      return;
    }
    seen.add(key);

    rows.push({
      row,
      skuId: sku.id,
      snapshotDate: date,
      sales7d: sales7.value,
      sales30d: sales30.value,
      sales90d: sales90.value,
      fbaStock: stock.value,
    });
  });

  for (const row of rows) {
    if (row.sales30d !== null && row.sales30d < row.sales7d) {
      warnings.push({ row: row.row, message: `30 天销量小于 7 天销量（${row.sales30d} < ${row.sales7d}）` });
    }
    if (row.sales30d !== null && row.sales90d !== null && row.sales90d < row.sales30d) {
      warnings.push({ row: row.row, message: `90 天销量小于 30 天销量（${row.sales90d} < ${row.sales30d}）` });
    }
  }

  return { rows, errors, warnings };
}

/** Rows that passed per-cell checks, kept in file order for grouping. */
interface StagedShipmentRow {
  row: number;
  date: string;
  skuId: number;
  skuCode: string;
  qty: number;
  note: string;
}

/**
 * Validate shipment-import rows and group them by trimmed shipment number.
 * `existingStatus` maps a shipment number to its stored status: `received`
 * shipments are rejected, `in_transit` ones stay importable (the service
 * replaces their lines). `today` is reserved for signature symmetry with
 * validateDataRows — planned ship dates may legitimately be in the future,
 * so ship dates get no not-in-the-future rule.
 * Fully blank rows (all mapped cells empty) are ignored — they still consume
 * their Excel row number but produce neither error nor group.
 */
export function validateShipmentRows(
  rawRows: Record<string, unknown>[],
  skus: Sku[],
  existingStatus: Map<string, ShipmentStatus>,
  _today: string,
): ShipmentValidationResult {
  const lookup = skuLookup(skus);
  const errors: RowError[] = [];
  const warnings: RowError[] = [];
  const groups: ShipmentImportGroup[] = [];
  const grouped = new Map<string, StagedShipmentRow[]>();

  rawRows.forEach((raw, index) => {
    const row = index + 2;

    // A partially filled row is NOT blank and goes through the normal rules.
    if (SHIPMENT_HEADERS.every((header) => isBlank(raw[header]))) return;

    const shipmentNo = cellText(raw[SHIPMENT_HEADERS[0]]);
    if (!shipmentNo) {
      errors.push({ row, message: '发货单号不能为空' });
      return;
    }

    const date = cellText(raw[SHIPMENT_HEADERS[1]]);
    if (!date) {
      errors.push({ row, message: '发货日期不能为空' });
      return;
    }
    if (!isValidISODate(date)) {
      errors.push({ row, message: `发货日期无效，应为 YYYY-MM-DD：${date}` });
      return;
    }

    const code = cellText(raw[SHIPMENT_HEADERS[2]]);
    const sku = code ? lookup.get(code.toLowerCase()) : undefined;
    if (!sku) {
      errors.push({ row, message: code ? `未知 SKU：${code}` : 'SKU 不能为空' });
      return;
    }

    const qty = parsePositiveCount(raw[SHIPMENT_HEADERS[3]], SHIPMENT_HEADERS[3]);
    if ('error' in qty) {
      errors.push({ row, message: qty.error });
      return;
    }

    const staged: StagedShipmentRow = {
      row,
      date,
      skuId: sku.id,
      skuCode: sku.code,
      qty: qty.value,
      note: cellText(raw[SHIPMENT_HEADERS[4]]),
    };
    const existing = grouped.get(shipmentNo);
    if (existing) {
      existing.push(staged);
    } else {
      grouped.set(shipmentNo, [staged]);
    }
  });

  for (const [shipmentNo, groupRows] of grouped) {
    if (existingStatus.get(shipmentNo) === 'received') {
      errors.push({ row: groupRows[0].row, message: `发货单已到仓，不能导入：${shipmentNo}` });
      continue;
    }

    // Group checks run against the first row's date; any conflict, duplicate
    // SKU line or received status drops the whole group (all-or-nothing).
    const shipDate = groupRows[0].date;
    const items: { row: number; skuId: number; qty: number }[] = [];
    const seenSkus = new Set<number>();
    let note = '';
    let hasGroupError = false;

    for (const staged of groupRows) {
      if (!note && staged.note) note = staged.note;
      if (staged.date !== shipDate) {
        errors.push({ row: staged.row, message: `发货单 ${shipmentNo} 的发货日期不一致：${staged.date} ≠ ${shipDate}` });
        hasGroupError = true;
        continue;
      }
      if (seenSkus.has(staged.skuId)) {
        errors.push({ row: staged.row, message: `发货单内 SKU 重复：${staged.skuCode}` });
        hasGroupError = true;
        continue;
      }
      seenSkus.add(staged.skuId);
      items.push({ row: staged.row, skuId: staged.skuId, qty: staged.qty });
    }

    if (!hasGroupError && items.length > 0) {
      groups.push({ shipmentNo, shipDate, note, items });
    }
  }

  return { groups, errors, warnings };
}

/**
 * Data template: header row plus one row per active SKU with the date and
 * code prefilled; metric cells stay null.
 */
export function buildDataTemplateRows(skus: Sku[], date: string): (string | number | null)[][] {
  const rows: (string | number | null)[][] = [[...DATA_HEADERS]];
  for (const sku of skus) {
    if (sku.status !== 'active') continue;
    rows.push([date, sku.code, null, null, null, null]);
  }
  return rows;
}

/** Shipment template: header row only. */
export function buildShipmentTemplateRows(): (string | number | null)[][] {
  return [[...SHIPMENT_HEADERS]];
}
