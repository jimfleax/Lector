/**
 * @lector/platform-web
 * Browser platform adapters: IndexedDB metadata store, OPFS binary store,
 * and connectivity monitor (Phase 4).
 */
export const PLATFORM_WEB_ADAPTER = "web" as const;

export * from "./ai-cache-store.js";
export * from "./connectivity.js";
export * from "./idb-store.js";
export * from "./offline-retention.js";
export * from "./opfs-binary-store.js";
