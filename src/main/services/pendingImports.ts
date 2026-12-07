import { randomUUID } from 'node:crypto';
import type { DataImportRow, RowError, ShipmentImportGroup } from '../../shared/excel';

/** Validated data-import payload held between preview and commit. */
export interface PendingDataImport {
  kind: 'data';
  rows: DataImportRow[];
  errors: RowError[];
  warnings: RowError[];
}

/** Validated shipment-import payload held between preview and commit. */
export interface PendingShipmentImport {
  kind: 'shipments';
  groups: ShipmentImportGroup[];
  errors: RowError[];
  warnings: RowError[];
}

export type PendingImport = PendingDataImport | PendingShipmentImport;

export interface PendingStore<T> {
  /** Store a value under a fresh token and start its TTL. */
  set(value: T): string;
  /** Return and delete the value; null when the token is unknown or expired. */
  take(token: string): T | null;
}

const DEFAULT_TTL_MS = 15 * 60 * 1000;

/**
 * One-shot token store for the preview → commit flow. Each token commits at
 * most once and never after its TTL, so a stale preview can never write data.
 * `Date.now()` is read for TTL bookkeeping only — business-date logic keeps
 * its explicit date injection.
 */
export function createPendingStore<T = PendingImport>(ttlMs: number = DEFAULT_TTL_MS): PendingStore<T> {
  const entries = new Map<string, { value: T; expiresAt: number }>();

  function pruneExpired(): void {
    const nowMs = Date.now();
    for (const [token, entry] of entries) {
      if (entry.expiresAt <= nowMs) entries.delete(token);
    }
  }

  return {
    set(value: T): string {
      pruneExpired();
      const token = randomUUID();
      entries.set(token, { value, expiresAt: Date.now() + ttlMs });
      return token;
    },
    take(token: string): T | null {
      const entry = entries.get(token);
      if (!entry) return null;
      entries.delete(token);
      if (entry.expiresAt <= Date.now()) return null;
      return entry.value;
    },
  };
}
