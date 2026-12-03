import { describe, expect, it } from 'vitest';
import { daysBetween, isValidISODate, todayISO } from '../../src/shared/dates';

describe('dates', () => {
  it('counts calendar days across boundaries', () => {
    expect(daysBetween('2026-11-30', '2026-12-02')).toBe(2);
    expect(daysBetween('2025-12-31', '2026-01-01')).toBe(1);
    expect(daysBetween('2024-02-28', '2024-03-01')).toBe(2);
    expect(daysBetween('2026-12-02', '2026-12-02')).toBe(0);
  });

  it('validates strict ISO dates', () => {
    expect(isValidISODate('2026-12-02')).toBe(true);
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-1-2')).toBe(false);
  });

  it('formats a local date without timezone shift', () => {
    expect(todayISO(new Date(2026, 11, 2, 12, 0, 0))).toBe('2026-12-02');
  });
});
