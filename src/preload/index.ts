import { contextBridge } from 'electron';

// Placeholder bridge; IPC methods are added in a later task.
contextBridge.exposeInMainWorld('api', {});
