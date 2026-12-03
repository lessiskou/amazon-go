export type SkuStatus = 'active' | 'paused' | 'discontinued';

export type ShipmentStatus = 'in_transit' | 'received';

export type SalesWindow = 7 | 30 | 90;

export interface Sku {
  id: number;
  code: string;
  name: string;
  status: SkuStatus;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface SkuInput {
  code: string;
  name: string;
  status: SkuStatus;
  note: string;
}

export interface Snapshot {
  id: number;
  skuId: number;
  /** Actual data date in YYYY-MM-DD format. */
  snapshotDate: string;
  sales7d: number;
  sales30d: number | null;
  sales90d: number | null;
  fbaStock: number;
  createdAt: string;
  updatedAt: string;
}

export type SnapshotInput = Omit<Snapshot, 'id' | 'createdAt' | 'updatedAt'>;

export interface SnapshotWithSku extends Snapshot {
  sku: Sku;
}

export interface ShipmentItem {
  id: number;
  skuId: number;
  qty: number;
}

export interface ShipmentItemInput {
  skuId: number;
  qty: number;
}

export interface Shipment {
  id: number;
  shipmentNo: string;
  /** Ship date in YYYY-MM-DD format. */
  shipDate: string;
  status: ShipmentStatus;
  /** Received date in YYYY-MM-DD format, or null while in transit. */
  receivedDate: string | null;
  note: string;
  items: ShipmentItem[];
  createdAt: string;
  updatedAt: string;
}

export interface ShipmentInput {
  shipmentNo: string;
  shipDate: string;
  note: string;
  items: ShipmentItemInput[];
}

export type UpdateCheckResult =
  | 'latest'
  | 'update'
  | 'error'
  | 'no_release'
  | 'rate_limited'
  | 'skipped'
  | null;

export interface Settings {
  warningWindowDays: SalesWindow;
  urgentDays: number;
  warningDays: number;
  targetCoverageDays: number;
  salesRankingWindowDays: SalesWindow;
  slowRankingWindowDays: SalesWindow;
  staleAfterDays: number;
  suggestedQtyEnabled: boolean;
  autoBackupRetention: number;
  autoCheckUpdates: boolean;
  updateCheckIntervalHours: number;
  lastUpdateCheckAt: string | null;
  lastUpdateETag: string | null;
  lastUpdateCheckResult: UpdateCheckResult;
  dismissedUpdateVersion: string | null;
}
