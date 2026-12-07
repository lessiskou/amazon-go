import { contextBridge, ipcRenderer } from 'electron';
import type { IpcRendererEvent } from 'electron';
import { IPC, UPDATES_STATE_CHANGED_CHANNEL } from '../shared/ipc';
import type { AppApi, AppApiEvents, UpdateState } from '../shared/ipc';

/**
 * Typed window.api bridge: every invoke wrapper sends its channel constant
 * plus plain-serializable arguments; the update-state event is subscribed with
 * `ipcRenderer.on` and unsubscribed through the returned function.
 */
const api: AppApi & AppApiEvents = {
  skus: {
    list: () => ipcRenderer.invoke(IPC.skus.list),
    get: (id) => ipcRenderer.invoke(IPC.skus.get, id),
    listWithMetrics: () => ipcRenderer.invoke(IPC.skus.listWithMetrics),
    getDetail: (id) => ipcRenderer.invoke(IPC.skus.getDetail, id),
    create: (input) => ipcRenderer.invoke(IPC.skus.create, input),
    update: (id, input) => ipcRenderer.invoke(IPC.skus.update, id, input),
  },
  snapshots: {
    entryRows: (date) => ipcRenderer.invoke(IPC.snapshots.entryRows, date),
    saveBatch: (rows) => ipcRenderer.invoke(IPC.snapshots.saveBatch, rows),
    listBySku: (skuId) => ipcRenderer.invoke(IPC.snapshots.listBySku, skuId),
  },
  shipments: {
    list: () => ipcRenderer.invoke(IPC.shipments.list),
    create: (input) => ipcRenderer.invoke(IPC.shipments.create, input),
    update: (id, input) => ipcRenderer.invoke(IPC.shipments.update, id, input),
    setStatus: (id, status) => ipcRenderer.invoke(IPC.shipments.setStatus, id, status),
    delete: (id) => ipcRenderer.invoke(IPC.shipments.delete, id),
  },
  dashboard: {
    get: () => ipcRenderer.invoke(IPC.dashboard.get),
  },
  rankings: {
    sales: (days, options) => ipcRenderer.invoke(IPC.rankings.sales, days, options),
    slow: (days, options) => ipcRenderer.invoke(IPC.rankings.slow, days, options),
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC.settings.get),
    update: (patch) => ipcRenderer.invoke(IPC.settings.update, patch),
    reset: () => ipcRenderer.invoke(IPC.settings.reset),
    getInfo: () => ipcRenderer.invoke(IPC.settings.getInfo),
  },
  excel: {
    saveDataTemplate: () => ipcRenderer.invoke(IPC.excel.saveDataTemplate),
    saveShipmentTemplate: () => ipcRenderer.invoke(IPC.excel.saveShipmentTemplate),
    previewDataImport: () => ipcRenderer.invoke(IPC.excel.previewDataImport),
    commitDataImport: (token) => ipcRenderer.invoke(IPC.excel.commitDataImport, token),
    previewShipmentImport: () => ipcRenderer.invoke(IPC.excel.previewShipmentImport),
    commitShipmentImport: (token) => ipcRenderer.invoke(IPC.excel.commitShipmentImport, token),
    exportSales: (rows, days) => ipcRenderer.invoke(IPC.excel.exportSales, rows, days),
    exportSlow: (rows, days) => ipcRenderer.invoke(IPC.excel.exportSlow, rows, days),
  },
  backup: {
    export: () => ipcRenderer.invoke(IPC.backup.export),
    previewImport: () => ipcRenderer.invoke(IPC.backup.previewImport),
    commitImport: (token) => ipcRenderer.invoke(IPC.backup.commitImport, token),
    openFolder: () => ipcRenderer.invoke(IPC.backup.openFolder),
  },
  updates: {
    check: (mode) => ipcRenderer.invoke(IPC.updates.check, mode),
    getState: () => ipcRenderer.invoke(IPC.updates.getState),
    dismiss: (version) => ipcRenderer.invoke(IPC.updates.dismiss, version),
    openRelease: (url) => ipcRenderer.invoke(IPC.updates.openRelease, url),
  },
  onUpdateStateChanged(callback): () => void {
    const listener = (_event: IpcRendererEvent, state: UpdateState): void => callback(state);
    ipcRenderer.on(UPDATES_STATE_CHANGED_CHANNEL, listener);
    return () => {
      ipcRenderer.removeListener(UPDATES_STATE_CHANGED_CHANNEL, listener);
    };
  },
};

contextBridge.exposeInMainWorld('api', api);
