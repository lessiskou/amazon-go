import { join } from 'node:path';
import type { AppInfo } from '../shared/ipc';
import { SCHEMA_VERSION } from './db/migrations';

/** Database file inside the userData directory. */
export const DB_FILE_NAME = 'data.db';

/** Automatic-backup folder inside the userData directory. */
export const BACKUP_DIR_NAME = 'backups';

/**
 * Assemble the AppInfo contract from the user-data directory and the app
 * version. All data lives under userData (`%APPDATA%\AmazonInventoryManager`)
 * so nothing is scattered across the user profile.
 */
export function createAppInfo(userDataDir: string, version: string): AppInfo {
  return {
    version,
    schemaVersion: Number(SCHEMA_VERSION),
    dbPath: join(userDataDir, DB_FILE_NAME),
    backupDir: join(userDataDir, BACKUP_DIR_NAME),
  };
}
