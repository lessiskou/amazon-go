import BetterSqlite3 from 'better-sqlite3';
import { runMigrations } from './migrations';

export { runMigrations };

/**
 * Open the SQLite database. Foreign key enforcement is per-connection and must
 * be enabled on every connection. WAL mode is only applied to file-backed
 * databases; in-memory databases do not support it.
 */
export function openDatabase(path: string): BetterSqlite3.Database {
  const db = new BetterSqlite3(path);
  db.pragma('foreign_keys = ON');
  if (path !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }
  return db;
}
