// tests/unit/excel.test.ts
import { describe, expect, it } from 'vitest';
import { DATA_HEADERS, SHIPMENT_HEADERS, buildDataTemplateRows, buildShipmentTemplateRows, validateDataRows, validateShipmentRows } from '../../src/shared/excel';
import { makeSku } from '../helpers';

describe('data import validation', () => {
  const skus = [makeSku({ id: 1, code: 'A' }), makeSku({ id: 2, code: 'B' })];

  it('requires date, sku, 7-day sales and stock; allows blank 30/90', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': 70, '近30天销量': '', '近90天销量': null, FBA库存: 10 },
    ], skus, '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.rows[0]).toMatchObject({ skuId: 1, sales7d: 70, sales30d: null, sales90d: null, fbaStock: 10 });
  });

  it('reports unknown SKU, future date, missing required field and duplicates', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-03', SKU: 'A', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'ZZZ', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': '', FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'B', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: '2026-12-02', SKU: 'B', '近7天销量': 2, FBA库存: 1 },
    ], skus, '2026-12-02');
    expect(result.errors.map((error) => error.row)).toEqual([2, 3, 4, 6]);
    expect(result.errors.map((error) => error.message)).toEqual(expect.arrayContaining([
      expect.stringContaining('未来'), expect.stringContaining('SKU'), expect.stringContaining('近7天销量'), expect.stringContaining('重复'),
    ]));
  });

  it('warns when 30-day sales are below 7-day sales', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': 70, '近30天销量': 60, FBA库存: 10 },
    ], skus, '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.warnings[0].message).toContain('30 天销量小于 7 天销量');
  });

  it('ignores a fully blank row between valid rows', () => {
    const result = validateDataRows([
      { 数据日期: '2026-12-02', SKU: 'A', '近7天销量': 1, FBA库存: 1 },
      { 数据日期: null, SKU: null, '近7天销量': null, '近30天销量': null, '近90天销量': null, FBA库存: null },
      { 数据日期: '2026-12-02', SKU: 'B', '近7天销量': 2, FBA库存: 2 },
    ], skus, '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.rows.map((row) => row.row)).toEqual([2, 4]);
  });
});

describe('shipment import validation', () => {
  const skus = [makeSku({ id: 1, code: 'A' }), makeSku({ id: 2, code: 'B' })];

  it('groups rows by shipment number and requires a shared date', () => {
    const result = validateShipmentRows([
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 10 },
      { 发货单号: 'S1', 发货日期: '2026-12-02', SKU: 'B', 数量: 20 },
    ], skus, new Map(), '2026-12-02');
    expect(result.errors[0].message).toContain('发货日期');
  });

  it('rejects duplicate SKU lines, bad quantities and received shipments', () => {
    const result = validateShipmentRows([
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 10 },
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 5 },
      { 发货单号: 'S2', 发货日期: '2026-12-01', SKU: 'A', 数量: 0 },
      { 发货单号: 'S3', 发货日期: '2026-12-01', SKU: 'A', 数量: 1 },
    ], skus, new Map([['S3', 'received']]), '2026-12-02');
    expect(result.errors).toHaveLength(3);
  });

  it('ignores a fully blank row', () => {
    const result = validateShipmentRows([
      { 发货单号: null, 发货日期: null, SKU: null, 数量: null, 备注: null },
      { 发货单号: 'S1', 发货日期: '2026-12-01', SKU: 'A', 数量: 10, 备注: '' },
    ], skus, new Map(), '2026-12-02');
    expect(result.errors).toEqual([]);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].items.map((item) => item.row)).toEqual([3]);
  });
});

it('builds template headers and prefilled SKU rows', () => {
  expect(buildDataTemplateRows([makeSku({ code: 'A' })], '2026-12-02')[0]).toEqual(DATA_HEADERS);
  expect(buildDataTemplateRows([makeSku({ code: 'A' })], '2026-12-02')[1]).toEqual(['2026-12-02', 'A', null, null, null, null]);
  expect(buildShipmentTemplateRows()[0]).toEqual(SHIPMENT_HEADERS);
});
