import type { AppApi, AppApiEvents } from '../shared/ipc';

declare global {
  interface Window {
    /** Typed bridge exposed by the preload script; see src/preload/index.ts. */
    api: AppApi & AppApiEvents;
  }
}
