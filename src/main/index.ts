import { join } from 'node:path';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { createAppInfo } from './config';
import { UPDATES_STATE_CHANGED_CHANNEL } from '../shared/ipc';
import type { UpdateState } from '../shared/ipc';
import { openDatabase, runMigrations } from './db/connection';
import { createSettingsRepository } from './db/repositories/settings';
import { createShipmentRepository } from './db/repositories/shipments';
import { createSnapshotRepository } from './db/repositories/snapshots';
import { createSkuRepository } from './db/repositories/skus';
import { createAppApi, registerIpc } from './ipc';
import { createBackupService } from './services/backup';
import type { BackupDialogs, PendingBackupImport } from './services/backup';
import { createExcelService } from './services/excel';
import type { ExcelDialogs } from './services/excel';
import { createPendingStore } from './services/pendingImports';
import type { PendingImport } from './services/pendingImports';
import { createUpdateService } from './services/updates';

// Must be set before any app.getPath('userData') call so data lives under
// %APPDATA%\AmazonInventoryManager.
app.setName('AmazonInventoryManager');

function createWindow(): BrowserWindow {
  const mainWindow = new BrowserWindow({
    width: 1200,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    title: '亚马逊库存管家',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.on('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'));
  }
  return mainWindow;
}

app.whenReady().then(() => {
  const appInfo = createAppInfo(app.getPath('userData'), app.getVersion());

  const db = openDatabase(appInfo.dbPath);
  runMigrations(db);

  const repos = {
    skus: createSkuRepository(db),
    snapshots: createSnapshotRepository(db),
    shipments: createShipmentRepository(db),
    settings: createSettingsRepository(db),
  };

  // Adapt Electron's dialog and shell onto the path-or-null service seams.
  const dialogs: ExcelDialogs & BackupDialogs = {
    async showSaveDialog(options) {
      const result = await dialog.showSaveDialog(options);
      return result.canceled || result.filePath === undefined ? null : result.filePath;
    },
    async showOpenDialog(options) {
      const result = await dialog.showOpenDialog(options);
      return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
    },
    async openPath(target) {
      const error = await shell.openPath(target);
      return error ? error : null;
    },
  };

  const services = {
    excel: createExcelService({
      snapshots: repos.snapshots,
      shipments: repos.shipments,
      skus: repos.skus,
      pending: createPendingStore<PendingImport>(),
      dialogs,
    }),
    backup: createBackupService({
      db,
      settingsRepo: repos.settings,
      backupDir: appInfo.backupDir,
      appVersion: appInfo.version,
      pending: createPendingStore<PendingBackupImport>(),
      dialogs,
    }),
    updates: createUpdateService({
      fetchImpl: fetch,
      settingsRepo: repos.settings,
      currentVersion: appInfo.version,
      openExternal: (url) => shell.openExternal(url),
    }),
  };

  const api = createAppApi({ repos, services, appInfo });
  registerIpc(ipcMain, api);

  const mainWindow = createWindow();

  // Startup housekeeping runs after window creation and never blocks it.
  // `autoBackup` respects the once-per-day rule and rotation internally.
  void services.backup.autoBackup().catch((error: unknown) => {
    console.error('启动自动备份失败', error);
  });

  // `check('auto')` gates itself on the autoCheckUpdates setting and the
  // configured interval, returning { status: 'skipped' } when suppressed —
  // only a real result is pushed to the renderer.
  void services.updates
    .check('auto')
    .then((state: UpdateState) => {
      if (state.status === 'skipped') return;
      mainWindow.webContents.send(UPDATES_STATE_CHANGED_CHANNEL, state);
    })
    .catch((error: unknown) => {
      console.error('启动自动检查更新失败', error);
    });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
