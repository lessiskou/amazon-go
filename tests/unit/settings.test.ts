import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, validateSettings } from '../../src/shared/settings';

describe('settings', () => {
  it('uses the spec defaults', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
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
    });
  });

  it('rejects invalid judgment days', () => {
    expect(() => validateSettings({ urgentDays: 30, warningDays: 30 }))
      .toThrow(/紧急天数必须小于预警天数/);
    expect(() => validateSettings({ warningWindowDays: 14 as never })).toThrow();
    expect(() => validateSettings({ staleAfterDays: 0 })).toThrow();
    expect(() => validateSettings({ targetCoverageDays: 0 })).toThrow();
    expect(() => validateSettings({ autoBackupRetention: 2 })).toThrow();
  });

  it('merges a valid patch with defaults', () => {
    const settings = validateSettings({ warningWindowDays: 30, urgentDays: 20, warningDays: 45 });
    expect(settings.warningWindowDays).toBe(30);
    expect(settings.urgentDays).toBe(20);
    expect(settings.warningDays).toBe(45);
  });
});
