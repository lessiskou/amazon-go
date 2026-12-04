import type { SettingsRepository } from '../src/main/db/repositories/settings';
import { DEFAULT_SETTINGS, validateSettings } from '../src/shared/settings';
import type { Settings, Sku, Snapshot } from '../src/shared/types';

/** Build a Sku with fixed dates so tests never depend on the system clock. */
export function makeSku(overrides: Partial<Sku> = {}): Sku {
  return {
    id: 1,
    code: 'TEST-01',
    name: '测试商品',
    status: 'active',
    note: '',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

/** Build a Snapshot with fixed dates and steady 7/30/90-day sales. */
export function makeSnapshot(overrides: Partial<Snapshot> = {}): Snapshot {
  return {
    id: 1,
    skuId: 1,
    snapshotDate: '2026-12-02',
    sales7d: 70,
    sales30d: 300,
    sales90d: 900,
    fbaStock: 100,
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
    ...overrides,
  };
}

export function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...overrides };
}

/** In-memory settings repo fake mirroring the SQLite repository behaviour. */
export function makeSettingsRepo(initial: Partial<Settings> = {}): SettingsRepository {
  let current = makeSettings(initial);
  return {
    get: () => current,
    update(patch) {
      current = validateSettings({ ...current, ...patch });
      return current;
    },
    reset() {
      current = makeSettings();
      return current;
    },
  };
}
