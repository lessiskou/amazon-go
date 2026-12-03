import { describe, expect, it } from 'vitest';
import { openDatabase, runMigrations } from '../../src/main/db/connection';
import { createSettingsRepository } from '../../src/main/db/repositories/settings';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';

function makeRepo() {
  const db = openDatabase(':memory:');
  runMigrations(db);
  return { db, repo: createSettingsRepository(db) };
}

describe('settings repository', () => {
  it('returns defaults, persists patches and validates them', () => {
    const db = openDatabase(':memory:');
    runMigrations(db);
    const repo = createSettingsRepository(db);
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);
    const updated = repo.update({ urgentDays: 20, warningDays: 45 });
    expect(updated.urgentDays).toBe(20);
    expect(repo.get().warningDays).toBe(45);
    expect(() => repo.update({ urgentDays: 50, warningDays: 50 })).toThrow(/紧急天数/);
    repo.reset();
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);
    db.close();
  });

  it('does not write anything when a patch fails validation', () => {
    const { db, repo } = makeRepo();
    const saved = repo.update({ urgentDays: 20, warningDays: 45 });
    expect(() => repo.update({ urgentDays: 50, warningDays: 50 })).toThrow(/紧急天数/);
    expect(repo.get()).toEqual(saved);
    db.close();
  });

  it('ignores unknown stored keys and round-trips nullable JSON values', () => {
    const { db, repo } = makeRepo();
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run('unknownKey', '{"x":1}');
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);

    const updated = repo.update({
      lastUpdateCheckAt: '2026-12-02T08:00:00.000Z',
      lastUpdateETag: 'etag-1',
      lastUpdateCheckResult: 'latest',
      dismissedUpdateVersion: 'v1.2.3',
    });
    expect(repo.get()).toEqual(updated);
    expect(repo.get().lastUpdateCheckResult).toBe('latest');

    repo.update({ lastUpdateETag: null });
    expect(repo.get().lastUpdateETag).toBeNull();
    db.close();
  });

  it('reset deletes stored settings and returns a fresh default object', () => {
    const { db, repo } = makeRepo();
    repo.update({ urgentDays: 20, warningDays: 45 });
    const reset = repo.reset();
    expect(reset).toEqual(DEFAULT_SETTINGS);
    expect(reset).not.toBe(DEFAULT_SETTINGS);
    reset.urgentDays = 999;
    expect(DEFAULT_SETTINGS.urgentDays).toBe(15);
    expect(repo.get()).toEqual(DEFAULT_SETTINGS);
    db.close();
  });
});
