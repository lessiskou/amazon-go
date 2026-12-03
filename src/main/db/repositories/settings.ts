import type BetterSqlite3 from 'better-sqlite3';
import { DEFAULT_SETTINGS, validateSettings } from '../../../shared/settings';
import type { Settings } from '../../../shared/types';

export interface SettingsRepository {
  get(): Settings;
  update(patch: Partial<Settings>): Settings;
  reset(): Settings;
}

interface SettingRow {
  key: string;
  value: string;
}

const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

function isSettingsKey(key: string): key is keyof Settings {
  return (SETTINGS_KEYS as string[]).includes(key);
}

export function createSettingsRepository(db: BetterSqlite3.Database): SettingsRepository {
  const selectAll = db.prepare('SELECT key, value FROM settings');
  const upsert = db.prepare(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
  );
  const deleteAll = db.prepare('DELETE FROM settings');
  const writeAll = db.transaction((settings: Settings) => {
    for (const key of SETTINGS_KEYS) {
      upsert.run(key, JSON.stringify(settings[key]));
    }
  });

  function get(): Settings {
    const overlay: Record<string, unknown> = {};
    for (const row of selectAll.all() as SettingRow[]) {
      if (isSettingsKey(row.key)) {
        overlay[row.key] = JSON.parse(row.value);
      }
    }
    return validateSettings(overlay as Partial<Settings>);
  }

  return {
    get,
    update(patch) {
      const merged = validateSettings({ ...get(), ...patch });
      writeAll(merged);
      return merged;
    },
    reset() {
      deleteAll.run();
      return validateSettings({});
    },
  };
}
