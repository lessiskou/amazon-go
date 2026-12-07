import * as XLSX from 'xlsx';
import { todayISO } from '../../shared/dates';
import {
  DATA_HEADERS,
  SHIPMENT_HEADERS,
  buildDataTemplateRows,
  buildShipmentTemplateRows,
  validateDataRows,
  validateShipmentRows,
} from '../../shared/excel';
import type { LastSaleBucket } from '../../shared/calc';
import type { SalesRankingRow, SlowRankingRow, SlowTag } from '../../shared/rankings';
import type { SalesWindow, ShipmentInput, ShipmentStatus } from '../../shared/types';
import type { SkuRepository } from '../db/repositories/skus';
import type { SnapshotRepository } from '../db/repositories/snapshots';
import type { ShipmentRepository } from '../db/repositories/shipments';
import type {
  PendingDataImport,
  PendingImport,
  PendingShipmentImport,
  PendingStore,
} from './pendingImports';

export interface ExcelDialogFilter {
  name: string;
  extensions: string[];
}

export interface ExcelSaveDialogOptions {
  title?: string;
  defaultPath?: string;
  filters?: ExcelDialogFilter[];
}

export interface ExcelOpenDialogOptions {
  title?: string;
  filters?: ExcelDialogFilter[];
}

/** Path-or-null dialog seams; Electron's dialog is adapted onto these in wiring. */
export interface ExcelDialogs {
  showSaveDialog(options: ExcelSaveDialogOptions): Promise<string | null>;
  showOpenDialog(options: ExcelOpenDialogOptions): Promise<string | null>;
}

export interface DataImportPreview extends PendingDataImport {
  token: string;
  summary: { insert: number; update: number };
}

export interface ShipmentImportPreview extends PendingShipmentImport {
  token: string;
}

export interface ExcelServiceDeps {
  snapshots: SnapshotRepository;
  shipments: ShipmentRepository;
  skus: SkuRepository;
  pending: PendingStore<PendingImport>;
  dialogs: ExcelDialogs;
  /** Injected "today" for validators and templates; defaults to the local date. */
  now?: () => string;
}

export interface ExcelService {
  saveDataTemplate(): Promise<string | null>;
  saveShipmentTemplate(): Promise<string | null>;
  previewDataImport(): Promise<DataImportPreview | null>;
  commitDataImport(token: string): Promise<{ saved: number }>;
  previewShipmentImport(): Promise<ShipmentImportPreview | null>;
  commitShipmentImport(token: string): Promise<{ saved: number }>;
  exportSalesRanking(rows: SalesRankingRow[], window: SalesWindow): Promise<string | null>;
  exportSlowRanking(rows: SlowRankingRow[], window: SalesWindow): Promise<string | null>;
}

const XLSX_FILTERS: ExcelDialogFilter[] = [{ name: 'Excel 工作簿', extensions: ['xlsx'] }];

const DATA_TEMPLATE_NOTES: string[][] = [
  ['数据导入说明'],
  ['1. 请勿修改首行表头的列名、列数或列顺序。'],
  ['2. 数据日期为 YYYY-MM-DD 格式的文本，不能是未来日期；不同 SKU 可以使用不同日期。'],
  ['3. SKU 编码必须已存在于系统中。'],
  ['4. 近7天销量、FBA库存为必填，是大于等于 0 的整数；近30天/近90天销量选填，留空表示未提供。'],
  ['5. 同一 SKU 同一数据日期只能出现一行；重复导入会覆盖该日期已有数据。'],
  ['6. 完全空白的行会被忽略。'],
  ['7. 导入时先预览错误与警告，确认后才会一次性写入全部数据。'],
];

const DATA_TEMPLATE_EXAMPLE: (string | number | null)[][] = [
  [...DATA_HEADERS],
  ['2026-12-01', 'ABC-001', 70, 300, 900, 100],
  ['2026-12-01', 'ABC-002', 12, 60, null, 40],
  ['2026-12-02', 'ABC-001', 65, 290, null, 96],
];

const SHIPMENT_TEMPLATE_NOTES: string[][] = [
  ['发货导入说明'],
  ['1. 请勿修改首行表头的列名、列数或列顺序。'],
  ['2. 发货单号必填；同一发货单号的多行会合并为一票发货单。'],
  ['3. 发货日期为 YYYY-MM-DD 格式，同一发货单的所有行日期必须一致。'],
  ['4. SKU 编码必须已存在于系统中，且同一发货单内不能重复。'],
  ['5. 数量为大于 0 的整数。'],
  ['6. 已到仓的发货单不能再次导入；在途发货单将被本次内容整单替换。'],
  ['7. 导入时先预览错误与警告，确认后才会一次性写入全部发货单。'],
];

const SHIPMENT_TEMPLATE_EXAMPLE: (string | number | null)[][] = [
  [...SHIPMENT_HEADERS],
  ['SHP-001', '2026-12-01', 'ABC-001', 100, '海运'],
  ['SHP-001', '2026-12-01', 'ABC-002', 50, ''],
  ['SHP-002', '2026-12-02', 'ABC-001', 30, '补货'],
];

const LAST_SALE_LABELS: Record<LastSaleBucket, string> = {
  within7: '近 7 天内',
  '8to30': '8-30 天前',
  '31to90': '31-90 天前',
  over90: '90 天以上',
  unknown: '无法判断（未提供近 30/90 天销量）',
};

function slowTagLabel(tag: SlowTag, window: SalesWindow): string {
  if (tag === 'window_zero') return `近${window}天零销量`;
  if (tag === 'stock_no_sales') return '有库存无销量';
  if (tag === 'zero_30d') return '近30天零销量';
  return '近90天零销量';
}

/** Ranking exports report rates and cover days with one decimal, like the UI. */
function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

interface TemplateSheet {
  name: string;
  rows: (string | number | null)[][];
}

function buildWorkbook(sheets: TemplateSheet[]): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sheet.rows), sheet.name);
  }
  return wb;
}

export function createExcelService(deps: ExcelServiceDeps): ExcelService {
  const today = (): string => (deps.now ? deps.now() : todayISO());

  async function saveFile(defaultName: string, title: string, sheets: TemplateSheet[]): Promise<string | null> {
    const target = await deps.dialogs.showSaveDialog({
      title,
      defaultPath: defaultName,
      filters: XLSX_FILTERS,
    });
    if (!target) return null;
    XLSX.writeFile(buildWorkbook(sheets), target);
    return target;
  }

  function readFirstSheetRows(file: string): Record<string, unknown>[] {
    const wb = XLSX.readFile(file);
    const firstSheet = wb.SheetNames[0];
    const ws = firstSheet ? wb.Sheets[firstSheet] : undefined;
    if (!ws) return [];
    // blankrows keeps fully blank rows as all-null objects so the Task 7
    // validators see one object per Excel row and row numbers stay accurate.
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: null, blankrows: true });
  }

  /**
   * Status of every stored shipment keyed by its trimmed number, matching the
   * validator's exact-trimmed lookup. The repo keeps numbers unique
   * case-insensitively (COLLATE NOCASE), so a case-differing file value simply
   * misses this map at preview time and is still rejected at commit by the
   * repo's NOCASE lookup — which keeps the whole import atomic.
   */
  function existingStatusMap(): Map<string, ShipmentStatus> {
    const statuses = new Map<string, ShipmentStatus>();
    for (const shipment of deps.shipments.list()) {
      const shipmentNo = shipment.shipmentNo.trim();
      if (shipmentNo) statuses.set(shipmentNo, shipment.status);
    }
    return statuses;
  }

  async function previewDataImport(): Promise<DataImportPreview | null> {
    const file = await deps.dialogs.showOpenDialog({ title: '导入数据 Excel', filters: XLSX_FILTERS });
    if (!file) return null;
    const result = validateDataRows(readFirstSheetRows(file), deps.skus.list(), today());

    const existingKeys = new Set(
      deps.snapshots.listAll().map((snapshot) => `${snapshot.skuId}|${snapshot.snapshotDate}`),
    );
    let update = 0;
    for (const row of result.rows) {
      if (existingKeys.has(`${row.skuId}|${row.snapshotDate}`)) update += 1;
    }
    const summary = { insert: result.rows.length - update, update };

    const payload: PendingDataImport = {
      kind: 'data',
      rows: result.rows,
      errors: result.errors,
      warnings: result.warnings,
    };
    return { token: deps.pending.set(payload), summary, ...payload };
  }

  async function commitDataImport(token: string): Promise<{ saved: number }> {
    const payload = deps.pending.take(token);
    if (!payload) throw new Error('导入预览已失效，请重新选择文件并预览');
    if (payload.kind !== 'data') throw new Error('导入类型不匹配，请重新预览数据文件');
    if (payload.errors.length > 0) throw new Error('导入失败：存在错误行，未写入任何数据');
    const saved = deps.snapshots.upsertMany(payload.rows.map(({ row: _row, ...input }) => input));
    return { saved };
  }

  async function previewShipmentImport(): Promise<ShipmentImportPreview | null> {
    const file = await deps.dialogs.showOpenDialog({ title: '导入发货 Excel', filters: XLSX_FILTERS });
    if (!file) return null;
    const result = validateShipmentRows(
      readFirstSheetRows(file),
      deps.skus.list(),
      existingStatusMap(),
      today(),
    );
    const payload: PendingShipmentImport = {
      kind: 'shipments',
      groups: result.groups,
      errors: result.errors,
      warnings: result.warnings,
    };
    return { token: deps.pending.set(payload), ...payload };
  }

  async function commitShipmentImport(token: string): Promise<{ saved: number }> {
    const payload = deps.pending.take(token);
    if (!payload) throw new Error('导入预览已失效，请重新选择文件并预览');
    if (payload.kind !== 'shipments') throw new Error('导入类型不匹配，请重新预览发货文件');
    if (payload.errors.length > 0) throw new Error('导入失败：存在错误行，未写入任何数据');
    const inputs: ShipmentInput[] = payload.groups.map((group) => ({
      shipmentNo: group.shipmentNo,
      shipDate: group.shipDate,
      note: group.note,
      items: group.items.map(({ row: _row, skuId, qty }) => ({ skuId, qty })),
    }));
    const saved = deps.shipments.importMany(inputs);
    return { saved };
  }

  async function exportSalesRanking(rows: SalesRankingRow[], window: SalesWindow): Promise<string | null> {
    const aoa: (string | number | null)[][] = [
      ['排名', 'SKU', '名称', `近${window}天销量`, `近${window}天日均`, 'FBA库存', '含在途可售天数', '数据日期', '距今天数', '较上次变化（%）'],
      ...rows.map((row, index) => [
        index + 1,
        row.sku.code,
        row.sku.name,
        row.sales,
        round1(row.daily),
        row.fbaStock,
        row.coverInbound === null ? null : round1(row.coverInbound),
        row.snapshot.snapshotDate,
        row.dataAgeDays,
        row.trendPct === null ? null : round1(row.trendPct),
      ]),
    ];
    return saveFile(`销量排行-近${window}天.xlsx`, '导出销量排行', [{ name: '销量排行', rows: aoa }]);
  }

  async function exportSlowRanking(rows: SlowRankingRow[], window: SalesWindow): Promise<string | null> {
    const aoa: (string | number | null)[][] = [
      ['排名', 'SKU', '名称', `近${window}天销量`, `近${window}天日均`, 'FBA库存', '清货所需天数', '最后有销量时间', '数据日期', '距今天数', '标签'],
      ...rows.map((row, index) => [
        index + 1,
        row.sku.code,
        row.sku.name,
        row.sales,
        round1(row.daily),
        row.fbaStock,
        row.clearDays === null ? null : round1(row.clearDays),
        LAST_SALE_LABELS[row.lastSaleBucket],
        row.snapshot.snapshotDate,
        row.dataAgeDays,
        row.tags.length > 0 ? row.tags.map((tag) => slowTagLabel(tag, window)).join('、') : null,
      ]),
    ];
    return saveFile(`滞销排行-近${window}天.xlsx`, '导出滞销排行', [{ name: '滞销排行', rows: aoa }]);
  }

  return {
    async saveDataTemplate(): Promise<string | null> {
      return saveFile('数据录入模板.xlsx', '保存数据录入模板', [
        { name: '数据录入', rows: buildDataTemplateRows(deps.skus.list(), today()) },
        { name: '说明', rows: DATA_TEMPLATE_NOTES },
        { name: '示例', rows: DATA_TEMPLATE_EXAMPLE },
      ]);
    },
    async saveShipmentTemplate(): Promise<string | null> {
      return saveFile('发货导入模板.xlsx', '保存发货导入模板', [
        { name: '发货明细', rows: buildShipmentTemplateRows() },
        { name: '说明', rows: SHIPMENT_TEMPLATE_NOTES },
        { name: '示例', rows: SHIPMENT_TEMPLATE_EXAMPLE },
      ]);
    },
    previewDataImport,
    commitDataImport,
    previewShipmentImport,
    commitShipmentImport,
    exportSalesRanking,
    exportSlowRanking,
  };
}
