import type { SalesWindow, Settings, UpdateCheckResult } from './types';

const SALES_WINDOWS: readonly SalesWindow[] = [7, 30, 90];

const UPDATE_CHECK_RESULTS = [
  'latest',
  'update',
  'error',
  'no_release',
  'rate_limited',
  'skipped',
  null,
] as const;

export const DEFAULT_SETTINGS: Settings = {
  warningWindowDays: 7,
  urgentDays: 15,
  warningDays: 30,
  targetCoverageDays: 60,
  salesRankingWindowDays: 7,
  slowRankingWindowDays: 30,
  staleAfterDays: 7,
  suggestedQtyEnabled: true,
  autoBackupRetention: 10,
  autoCheckUpdates: true,
  updateCheckIntervalHours: 24,
  lastUpdateCheckAt: null,
  lastUpdateETag: null,
  lastUpdateCheckResult: null,
  dismissedUpdateVersion: null,
};

function assertSalesWindow(value: unknown, label: string): asserts value is SalesWindow {
  if (!SALES_WINDOWS.includes(value as SalesWindow)) {
    throw new Error(`${label}只能是近 7/30/90 天`);
  }
}

function assertIntegerInRange(
  value: unknown,
  min: number,
  max: number,
  label: string,
): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${label}必须为 ${min}–${max} 的整数`);
  }
}

function assertNullableString(value: unknown, label: string): asserts value is string | null {
  if (value !== null && typeof value !== 'string') {
    throw new Error(`${label}必须为字符串或 null`);
  }
}

function assertBoolean(value: unknown, label: string): asserts value is boolean {
  if (typeof value !== 'boolean') {
    throw new Error(`${label}必须为布尔值`);
  }
}

function assertUpdateCheckResult(value: unknown): asserts value is UpdateCheckResult {
  if (!UPDATE_CHECK_RESULTS.includes(value as UpdateCheckResult)) {
    throw new Error('上次检查结果无效');
  }
}

/**
 * Merge a partial settings patch into the defaults and validate the result.
 * Throws an Error with a Chinese message for any invalid value.
 */
export function validateSettings(patch: Partial<Settings>): Settings {
  const merged: Settings = { ...DEFAULT_SETTINGS, ...patch };

  assertSalesWindow(merged.warningWindowDays, '预警销量窗口');
  assertSalesWindow(merged.salesRankingWindowDays, '销量排行窗口');
  assertSalesWindow(merged.slowRankingWindowDays, '滞销排行窗口');

  assertIntegerInRange(merged.urgentDays, 1, 365, '紧急天数');
  assertIntegerInRange(merged.warningDays, 1, 365, '预警天数');
  if (merged.urgentDays >= merged.warningDays) {
    throw new Error('紧急天数必须小于预警天数');
  }

  assertIntegerInRange(merged.targetCoverageDays, 1, 365, '目标覆盖天数');
  assertIntegerInRange(merged.staleAfterDays, 1, 365, '数据过期天数');
  assertIntegerInRange(merged.autoBackupRetention, 3, 30, '自动备份保留数');
  assertIntegerInRange(merged.updateCheckIntervalHours, 1, 168, '检查更新间隔');

  assertBoolean(merged.suggestedQtyEnabled, '建议发货量开关');
  assertBoolean(merged.autoCheckUpdates, '自动检查更新开关');

  assertNullableString(merged.lastUpdateCheckAt, '上次检查更新时间');
  assertNullableString(merged.lastUpdateETag, '上次检查 ETag');
  assertNullableString(merged.dismissedUpdateVersion, '已忽略版本号');
  assertUpdateCheckResult(merged.lastUpdateCheckResult);

  return merged;
}
