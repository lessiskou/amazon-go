// tests/renderer/shipments.test.tsx
// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ShipmentsPage from '../../src/renderer/src/pages/ShipmentsPage';

// RTL's auto-cleanup needs global afterEach, which vitest does not provide
// with `globals: false`; without this, every test in the file shares one DOM.
afterEach(cleanup);

it('creates a shipment with multiple SKU lines and marks it received', async () => {
  const created = { id: 1, shipmentNo: 'S1', shipDate: '2026-12-02', status: 'in_transit', items: [] };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([created]),
      create: vi.fn().mockResolvedValue(created),
      setStatus: vi.fn().mockResolvedValue({ ...created, status: 'received' }),
      update: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([{ id: 1, code: 'A' }, { id: 2, code: 'B' }]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('新建发货单');
  await userEvent.click(screen.getByText('新建发货单'));
  await userEvent.type(screen.getByLabelText('发货单号'), 'S1');
  await userEvent.type(screen.getByLabelText('发货日期'), '2026-12-02');
  await userEvent.selectOptions(screen.getByLabelText('SKU'), '1');
  await userEvent.type(screen.getByLabelText('数量'), '10');
  await userEvent.click(screen.getByText('添加一行'));
  await userEvent.selectOptions(screen.getAllByLabelText('SKU')[1], '2');
  await userEvent.type(screen.getAllByLabelText('数量')[1], '20');
  await userEvent.click(screen.getByText('保存发货单'));
  expect(window.api.shipments.create).toHaveBeenCalledWith({
    shipmentNo: 'S1', shipDate: '2026-12-02', note: '', items: [{ skuId: 1, qty: 10 }, { skuId: 2, qty: 20 }],
  });
  await userEvent.click(screen.getByText('标记已到仓'));
  await userEvent.click(screen.getByText('确认'));
  expect(window.api.shipments.setStatus).toHaveBeenCalledWith(1, 'received');
});

it('blocks saving when the same SKU appears on two lines', async () => {
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValue([]),
      create: vi.fn(),
      update: vi.fn(),
      setStatus: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([{ id: 1, code: 'A' }, { id: 2, code: 'B' }]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await userEvent.click(await screen.findByText('新建发货单'));
  await userEvent.type(screen.getByLabelText('发货单号'), 'S1');
  await userEvent.type(screen.getByLabelText('发货日期'), '2026-12-02');
  await userEvent.selectOptions(screen.getByLabelText('SKU'), '1');
  await userEvent.type(screen.getByLabelText('数量'), '10');
  await userEvent.click(screen.getByText('添加一行'));
  await userEvent.selectOptions(screen.getAllByLabelText('SKU')[1], '1');
  await userEvent.type(screen.getAllByLabelText('数量')[1], '20');
  await userEvent.click(screen.getByText('保存发货单'));
  expect(screen.getByText('明细行 2：SKU 不能重复')).toBeTruthy();
  expect(window.api.shipments.create).not.toHaveBeenCalled();
});

it('undoes a received shipment back to in transit after confirmation', async () => {
  const received = {
    id: 2,
    shipmentNo: 'S2',
    shipDate: '2026-12-01',
    status: 'received',
    receivedDate: '2026-12-05',
    note: '',
    items: [{ id: 1, skuId: 1, qty: 5 }],
  };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValue([received]),
      create: vi.fn(),
      update: vi.fn(),
      setStatus: vi.fn().mockResolvedValue({ ...received, status: 'in_transit' }),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('S2');
  // A received row offers 撤销到仓 instead of 标记已到仓.
  expect(screen.queryByText('标记已到仓')).toBeNull();
  await userEvent.click(screen.getByText('撤销到仓'));
  await userEvent.click(screen.getByText('确认'));
  expect(window.api.shipments.setStatus).toHaveBeenCalledWith(2, 'in_transit');
});

it('deletes a shipment only after confirming the cascade warning', async () => {
  const shipment = {
    id: 3,
    shipmentNo: 'S3',
    shipDate: '2026-12-02',
    status: 'in_transit',
    note: '',
    items: [{ id: 1, skuId: 1, qty: 5 }],
  };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValue([shipment]),
      create: vi.fn(),
      update: vi.fn(),
      setStatus: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    },
    skus: { list: vi.fn().mockResolvedValue([]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('S3');
  await userEvent.click(screen.getByText('删除'));
  expect(screen.getByText(/明细将一并删除，在途数量随之减少/)).toBeTruthy();
  await userEvent.click(screen.getByText('确认'));
  expect(window.api.shipments.delete).toHaveBeenCalledWith(3);
});

it('imports a shipment Excel through preview and commit', async () => {
  const imported = {
    id: 9,
    shipmentNo: 'IMP1',
    shipDate: '2026-12-01',
    status: 'in_transit',
    note: '导入',
    items: [{ id: 1, skuId: 1, qty: 3 }],
  };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValueOnce([]).mockResolvedValue([imported]),
      create: vi.fn(),
      update: vi.fn(),
      setStatus: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([]) },
    excel: {
      previewShipmentImport: vi.fn().mockResolvedValue({
        kind: 'shipments',
        groups: [],
        errors: [],
        warnings: [],
        token: 'tok-1',
      }),
      commitShipmentImport: vi.fn().mockResolvedValue({ saved: 1 }),
    },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('导入发货 Excel');
  await userEvent.click(screen.getByText('导入发货 Excel'));
  await screen.findByText('导入预览');
  await userEvent.click(screen.getByText('确认导入'));
  expect(window.api.excel.commitShipmentImport).toHaveBeenCalledWith('tok-1');
  await screen.findByText('已导入 1 条');
  await screen.findByText('IMP1');
});

it('edits a shipment with prefilled fields and saves via update', async () => {
  const shipment = {
    id: 5,
    shipmentNo: 'S5',
    shipDate: '2026-12-02',
    status: 'in_transit',
    note: '海运',
    items: [
      { id: 1, skuId: 1, qty: 10 },
      { id: 2, skuId: 2, qty: 20 },
    ],
  };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValue([shipment]),
      create: vi.fn(),
      update: vi.fn().mockResolvedValue({ ...shipment, note: '海运加急' }),
      setStatus: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([{ id: 1, code: 'A' }, { id: 2, code: 'B' }]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('S5');
  await userEvent.click(screen.getByText('编辑'));
  expect(screen.getByLabelText('发货单号')).toHaveValue('S5');
  expect(screen.getByLabelText('发货日期')).toHaveValue('2026-12-02');
  expect(screen.getByLabelText('备注')).toHaveValue('海运');
  expect(screen.getAllByLabelText('数量')[0]).toHaveValue('10');
  expect(screen.getAllByLabelText('数量')[1]).toHaveValue('20');
  await userEvent.type(screen.getByLabelText('备注'), '加急');
  await userEvent.click(screen.getByText('保存发货单'));
  expect(window.api.shipments.update).toHaveBeenCalledWith(5, {
    shipmentNo: 'S5', shipDate: '2026-12-02', note: '海运加急', items: [{ skuId: 1, qty: 10 }, { skuId: 2, qty: 20 }],
  });
});

it('offers editing only on in-transit rows, not on received ones', async () => {
  const received = {
    id: 2,
    shipmentNo: 'S2',
    shipDate: '2026-12-01',
    status: 'received',
    receivedDate: '2026-12-05',
    note: '',
    items: [{ id: 1, skuId: 1, qty: 5 }],
  };
  const inTransit = {
    id: 3,
    shipmentNo: 'S3',
    shipDate: '2026-12-02',
    status: 'in_transit',
    note: '',
    items: [{ id: 1, skuId: 1, qty: 5 }],
  };
  window.api = {
    shipments: {
      list: vi.fn().mockResolvedValue([received, inTransit]),
      create: vi.fn(),
      update: vi.fn(),
      setStatus: vi.fn(),
      delete: vi.fn(),
    },
    skus: { list: vi.fn().mockResolvedValue([]) },
    excel: { previewShipmentImport: vi.fn(), commitShipmentImport: vi.fn() },
  } as any;
  render(<ShipmentsPage />);
  await screen.findByText('S2');
  // Received rows keep 撤销到仓 + 删除; editing must go through 撤销到仓 first.
  const receivedRow = screen.getByText('S2').closest('tr') as HTMLTableRowElement;
  expect(within(receivedRow).getByText('撤销到仓')).toBeTruthy();
  expect(within(receivedRow).getByText('删除')).toBeTruthy();
  expect(within(receivedRow).queryByText('编辑')).toBeNull();
  // In-transit rows keep the full action set.
  const transitRow = screen.getByText('S3').closest('tr') as HTMLTableRowElement;
  expect(within(transitRow).getByText('标记已到仓')).toBeTruthy();
  expect(within(transitRow).getByText('编辑')).toBeTruthy();
  expect(within(transitRow).getByText('删除')).toBeTruthy();
});
