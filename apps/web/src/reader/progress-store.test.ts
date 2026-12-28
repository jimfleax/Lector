import type { BookRecord, ReadingProgress } from "@lector/contracts";
import type { ReaderEvent } from "@lector/reader-core";
import { textCapabilities } from "@lector/reader-text";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppWorkspace } from "../App.js";
import type { ActivityApiClient } from "../activity/api.js";
import type { AnnotationsApiClient } from "../annotations/api.js";
import type { UseDriveState } from "../drive/useDrive.js";
import type { LibraryApiClient } from "../library/api.js";
import { createSessionFileStore } from "../library/session-file-store.js";
import type { SyncApiClient } from "../sync/api.js";
import type { UseSyncResult } from "../sync/useSync.js";
import type { VocabularyApiClient } from "../vocabulary/api.js";
import {
  type LocalProgressChangeEvent,
  clearAccountLocalProgress,
  flushPendingLocalProgress,
  getLocalProgressStorageKey,
  listPendingLocalProgress,
  markLocalProgressSynced,
  readAllLocalProgress,
  readLocalProgress,
  reconcileServerProgress,
  removeLocalProgress,
  subscribeLocalProgress,
  toProgressNumberMap,
  writeLocalProgress,
} from "./progress-store.js";
import { bindReaderEngineEvents, createProgressSyncScheduler } from "./useReaderController.js";

const BOOK_A = "11111111-1111-4111-8111-111111111111";
const BOOK_B = "22222222-2222-4222-8222-222222222222";
const ACC_1 = "account-alpha";
const ACC_2 = "account-beta";

function makeMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

function makeServerProgress(overrides: Partial<ReadingProgress> = {}): ReadingProgress {
  return {
    bookId: BOOK_A,
    format: "epub",
    progress: 0.4,
    anchor: { kind: "epub", href: "ch1.xhtml", progression: 0.4 },
    revision: 2,
    lastReadAt: "2026-12-28T10:00:00.000Z",
    updatedAt: "2026-12-28T10:00:00.000Z",
    ...overrides,
  };
}

let storageListeners: Set<(event: StorageEvent) => void>;
let originalWindow: unknown;
let originalNavigator: unknown;
let mockStorage: Storage;
let mockOnline = true;

beforeEach(() => {
  originalWindow = (globalThis as { window?: unknown }).window;
  originalNavigator = (globalThis as { navigator?: unknown }).navigator;
  storageListeners = new Set();
  mockStorage = makeMemoryStorage();
  mockOnline = true;

  (globalThis as { window?: unknown }).window = {
    localStorage: mockStorage,
    addEventListener(type: string, listener: EventListener) {
      if (type === "storage") {
        storageListeners.add(listener as (event: StorageEvent) => void);
      }
    },
    removeEventListener(type: string, listener: EventListener) {
      if (type === "storage") {
        storageListeners.delete(listener as (event: StorageEvent) => void);
      }
    },
  };
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      get onLine() {
        return mockOnline;
      },
    },
  });
});

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  if (originalNavigator === undefined) {
    delete (globalThis as { navigator?: unknown }).navigator;
  } else {
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: originalNavigator,
    });
  }
  vi.useRealTimers();
});

describe("progress-store", () => {
  it("isolates progress per account and ignores unscoped keys when reading scoped maps", () => {
    writeLocalProgress(
      BOOK_A,
      { progress: 0.25, clientTimestamp: "2026-12-28T08:00:00.000Z" },
      ACC_1,
    );
    writeLocalProgress(
      BOOK_A,
      { progress: 0.75, clientTimestamp: "2026-12-28T09:00:00.000Z" },
      ACC_2,
    );
    writeLocalProgress(
      BOOK_B,
      { progress: 0.5, clientTimestamp: "2026-12-28T09:30:00.000Z" },
      null,
    );

    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(0.25);
    expect(readLocalProgress(BOOK_A, ACC_2)?.progress).toBe(0.75);
    expect(readLocalProgress(BOOK_B, ACC_1)).toBeNull();

    expect(Object.keys(readAllLocalProgress(ACC_1))).toEqual([BOOK_A]);
    expect(Object.keys(readAllLocalProgress(ACC_2))).toEqual([BOOK_A]);
    expect(Object.keys(readAllLocalProgress(null))).toEqual([BOOK_B]);

    clearAccountLocalProgress(ACC_1);
    expect(readLocalProgress(BOOK_A, ACC_1)).toBeNull();
    expect(readLocalProgress(BOOK_A, ACC_2)?.progress).toBe(0.75);
    expect(readLocalProgress(BOOK_B, null)?.progress).toBe(0.5);
  });

  it("clamps invalid progress, skips corrupt JSON, and migrates pre-upgrade entries as pendingSync", () => {
    writeLocalProgress(
      BOOK_A,
      { progress: 1.8, clientTimestamp: "2026-12-28T08:00:00.000Z" },
      ACC_1,
    );
    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(1);

    mockStorage.setItem(getLocalProgressStorageKey(BOOK_B, ACC_1), "{bad-json");
    expect(readLocalProgress(BOOK_B, ACC_1)).toBeNull();

    mockStorage.setItem(
      getLocalProgressStorageKey(BOOK_B, ACC_1),
      JSON.stringify({ progress: 0.33, clientTimestamp: "2026-12-28T07:00:00.000Z" }),
    );
    expect(readLocalProgress(BOOK_B, ACC_1)?.pendingSync).toBe(true);
  });

  it("prevents stale PUT acks from overwriting newer local progress", () => {
    writeLocalProgress(
      BOOK_A,
      { progress: 0.65, clientTimestamp: "2026-12-28T11:00:00.000Z", pendingSync: true },
      ACC_1,
    );

    const afterStaleAck = markLocalProgressSynced(
      BOOK_A,
      makeServerProgress({ progress: 0.4, lastReadAt: "2026-12-28T10:00:00.000Z" }),
      ACC_1,
    );
    expect(afterStaleAck?.progress).toBe(0.65);
    expect(afterStaleAck?.pendingSync).toBe(true);

    const afterFreshAck = markLocalProgressSynced(
      BOOK_A,
      makeServerProgress({ progress: 0.65, lastReadAt: "2026-12-28T11:00:00.000Z" }),
      ACC_1,
    );
    expect(afterFreshAck?.progress).toBe(0.65);
    expect(afterFreshAck?.pendingSync).toBe(false);
  });

  it("reconciles server and local records with timestamp-ordered last-write-wins semantics", () => {
    // 1. Server newer than clean local -> server wins
    writeLocalProgress(
      BOOK_A,
      { progress: 0.2, clientTimestamp: "2026-12-28T09:00:00.000Z", pendingSync: false },
      ACC_1,
    );
    const serverNewer = reconcileServerProgress(
      BOOK_A,
      makeServerProgress({ progress: 0.5, lastReadAt: "2026-12-28T10:00:00.000Z" }),
      ACC_1,
    );
    expect(serverNewer).toMatchObject({ winner: "server", shouldPush: false });
    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(0.5);
    expect(readLocalProgress(BOOK_A, ACC_1)?.pendingSync).toBe(false);

    // 2. Dirty local newer than server -> local wins & shouldPush
    writeLocalProgress(
      BOOK_A,
      { progress: 0.8, clientTimestamp: "2026-12-28T12:00:00.000Z", pendingSync: true },
      ACC_1,
    );
    const localNewer = reconcileServerProgress(
      BOOK_A,
      makeServerProgress({ progress: 0.5, lastReadAt: "2026-12-28T10:00:00.000Z" }),
      ACC_1,
    );
    expect(localNewer).toMatchObject({ winner: "local", shouldPush: true });
    expect(localNewer.snapshot?.progress).toBe(0.8);

    // 3. Server strictly newer than dirty local -> server wins
    const remoteWins = reconcileServerProgress(
      BOOK_A,
      makeServerProgress({ progress: 0.9, lastReadAt: "2026-12-28T13:00:00.000Z" }),
      ACC_1,
    );
    expect(remoteWins).toMatchObject({ winner: "server", shouldPush: false });
    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(0.9);
    expect(readLocalProgress(BOOK_A, ACC_1)?.pendingSync).toBe(false);

    // 4. Server 404 + clean local -> clears local
    expect(reconcileServerProgress(BOOK_A, null, ACC_1)).toEqual({
      winner: "server",
      snapshot: null,
      shouldPush: false,
    });
    expect(readLocalProgress(BOOK_A, ACC_1)).toBeNull();

    // 5. Server 404 + dirty local -> keeps local and pushes
    writeLocalProgress(
      BOOK_A,
      { progress: 0.3, clientTimestamp: "2026-12-28T14:00:00.000Z", pendingSync: true },
      ACC_1,
    );
    const keepDirty = reconcileServerProgress(BOOK_A, null, ACC_1);
    expect(keepDirty).toMatchObject({ winner: "local", shouldPush: true });
    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(0.3);
  });

  it("flushes pending snapshots when online, keeps failures dirty, and skips while offline", async () => {
    writeLocalProgress(
      BOOK_A,
      { progress: 0.4, clientTimestamp: "2026-12-28T10:00:00.000Z", pendingSync: true },
      ACC_1,
    );
    writeLocalProgress(
      BOOK_B,
      { progress: 0.6, clientTimestamp: "2026-12-28T11:00:00.000Z", pendingSync: true },
      ACC_1,
    );

    const upsertProgress = vi.fn(
      async (bookId: string, payload: { progress: number; clientTimestamp?: string }) => {
        if (bookId === BOOK_B) {
          throw new Error("network blip");
        }
        return makeServerProgress({
          bookId,
          progress: payload.progress,
          lastReadAt: payload.clientTimestamp ?? "2026-12-28T10:00:00.000Z",
        });
      },
    );

    mockOnline = false;
    expect(await flushPendingLocalProgress({ upsertProgress }, ACC_1)).toBe(0);
    expect(upsertProgress).not.toHaveBeenCalled();

    mockOnline = true;
    expect(await flushPendingLocalProgress({ upsertProgress }, ACC_1)).toBe(1);
    expect(readLocalProgress(BOOK_A, ACC_1)?.pendingSync).toBe(false);
    expect(readLocalProgress(BOOK_B, ACC_1)?.pendingSync).toBe(true);
    expect(listPendingLocalProgress(ACC_1).map((s) => s.bookId)).toEqual([BOOK_B]);
  });

  it("broadcasts same-tab mutations and cross-tab storage events filtered by account", () => {
    const events: LocalProgressChangeEvent[] = [];
    const unsubscribe = subscribeLocalProgress((evt) => events.push(evt), ACC_1);

    writeLocalProgress(
      BOOK_A,
      { progress: 0.42, clientTimestamp: "2026-12-28T10:00:00.000Z" },
      ACC_1,
    );
    writeLocalProgress(
      BOOK_A,
      { progress: 0.99, clientTimestamp: "2026-12-28T10:00:01.000Z" },
      ACC_2,
    );

    // Cross-tab update for ACC_1
    const crossTabPayload = JSON.stringify({
      bookId: BOOK_B,
      progress: 0.77,
      clientTimestamp: "2026-12-28T10:05:00.000Z",
      lastReadAt: "2026-12-28T10:05:00.000Z",
      pendingSync: false,
    });
    for (const listener of storageListeners) {
      listener({
        key: getLocalProgressStorageKey(BOOK_B, ACC_1),
        newValue: crossTabPayload,
        storageArea: mockStorage,
      } as StorageEvent);
    }

    removeLocalProgress(BOOK_A, ACC_1);
    unsubscribe();

    expect(events).toHaveLength(3);
    expect(events[0]).toMatchObject({ type: "set", bookId: BOOK_A, snapshot: { progress: 0.42 } });
    expect(events[1]).toMatchObject({ type: "set", bookId: BOOK_B, snapshot: { progress: 0.77 } });
    expect(events[2]).toMatchObject({ type: "remove", bookId: BOOK_A });
    expect(storageListeners.size).toBe(0);
    expect(toProgressNumberMap(readAllLocalProgress(ACC_2))).toEqual({ [BOOK_A]: 0.99 });
  });

  it("writes pending local progress on locationchange and skips PUT when offline", async () => {
    vi.useFakeTimers();
    const listeners = new Set<(event: ReaderEvent) => void>();
    const engine = {
      format: "txt" as const,
      capabilities: textCapabilities,
      open: async () => {},
      close: async () => {},
      goTo: async () => {},
      getCurrentLocation: async () => null,
      getProgress: async () => null,
      applyPresentation: async () => {},
      subscribe: (listener: (event: ReaderEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
    const upsertProgress = vi.fn(
      async (bookId: string, payload: { progress: number; clientTimestamp?: string }) =>
        makeServerProgress({
          bookId,
          progress: payload.progress,
          lastReadAt: payload.clientTimestamp ?? "2026-12-28T10:00:00.000Z",
        }),
    );

    const scheduler = createProgressSyncScheduler({ upsertProgress }, 100, undefined, ACC_1);
    const unsub = bindReaderEngineEvents({
      bookId: BOOK_A,
      accountId: ACC_1,
      engine,
      scheduler,
      onCapabilitiesChange: () => {},
      onLocatorChange: () => {},
      onProgressChange: () => {},
      onSelectionChange: () => {},
      onError: () => {},
    });

    mockOnline = false;
    for (const listener of listeners) {
      listener({
        type: "locationchange",
        locator: {
          format: "txt",
          engine: "reader-text",
          native: { kind: "txt", startOffset: 50, endOffset: 60 },
          progression: 0.55,
        },
      });
    }

    expect(readLocalProgress(BOOK_A, ACC_1)?.progress).toBe(0.55);
    expect(readLocalProgress(BOOK_A, ACC_1)?.pendingSync).toBe(true);

    await vi.advanceTimersByTimeAsync(200);
    expect(upsertProgress).not.toHaveBeenCalled();

    mockOnline = true;
    await flushPendingLocalProgress({ upsertProgress }, ACC_1);
    expect(upsertProgress).toHaveBeenCalledTimes(1);
    expect(readLocalProgress(BOOK_A, ACC_1)?.pendingSync).toBe(false);
    unsub();
  });

  it("hydrates AppWorkspace HomeView immediately from cached local progress on first paint", () => {
    const book: BookRecord = {
      publicId: BOOK_A,
      title: "Gitanjali",
      authors: ["Rabindranath Tagore"],
      format: "epub",
      sources: [{ kind: "web_upload", importedAt: "2026-12-27T10:00:00.000Z" }],
      status: "reading",
      createdAt: "2026-12-27T10:00:00.000Z",
      updatedAt: "2026-12-27T10:00:00.000Z",
    };

    writeLocalProgress(
      BOOK_A,
      { progress: 0.68, clientTimestamp: "2026-12-28T12:00:00.000Z", pendingSync: true },
      ACC_1,
    );

    const libraryApi = {
      listBooks: vi.fn(async () => ({ items: [book], nextCursor: null })),
      getBook: vi.fn(async () => book),
      createBook: vi.fn(async () => book),
      updateBook: vi.fn(async () => book),
      deleteBook: vi.fn(async () => undefined),
      listCollections: vi.fn(async () => ({ items: [], nextCursor: null })),
      createCollection: vi.fn(),
      updateCollection: vi.fn(),
      deleteCollection: vi.fn(),
      getBookPreferences: vi.fn(),
      updateBookPreferences: vi.fn(),
      addBookToCollection: vi.fn(),
      removeBookFromCollection: vi.fn(),
      getProgress: vi.fn(async () => null),
      upsertProgress: vi.fn(),
    } as unknown as LibraryApiClient;

    const stubSync: UseSyncResult = {
      status: "idle",
      pendingCount: 0,
      conflicts: [],
      lastSyncAt: null,
      pausedReason: null,
      errorMessage: null,
      busy: false,
      syncNow: async () => {},
      refreshConflicts: async () => {},
      resolveConflict: async () => true,
      resume: () => {},
    };

    const stubDrive: UseDriveState = {
      status: null,
      isLoading: false,
      isBusy: false,
      error: null,
      revocationPendingMessage: null,
      downloadProgress: null,
      pickerConfigured: false,
      refreshStatus: vi.fn(async () => null),
      beginConnect: vi.fn(async () => null),
      completeConnect: vi.fn(async () => null),
      ensureFolder: vi.fn(async () => null),
      importFile: vi.fn(async () => null),
      importFromPicker: vi.fn(async () => null),
      downloadBook: vi.fn(async () => null),
      cancelDownload: vi.fn(),
      uploadBook: vi.fn(async () => null),
      disconnect: vi.fn(async () => null),
      retryRevoke: vi.fn(async () => null),
      deleteManagedFile: vi.fn(async () => null),
      clearError: vi.fn(),
    };

    const html = renderToStaticMarkup(
      createElement(AppWorkspace, {
        accountId: ACC_1,
        activeTab: "home",
        onSelectTab: () => {},
        activeBook: null,
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi,
        annotationsApi: {} as AnnotationsApiClient,
        vocabularyApi: {} as VocabularyApiClient,
        activityApi: {} as ActivityApiClient,
        syncApi: {} as SyncApiClient,
        sync: stubSync,
        drive: stubDrive,
        fileStore: createSessionFileStore(),
        initialBooks: [book],
        autoLoadLibrary: false,
        autoLoadAnnotations: false,
        autoLoadVocabulary: false,
        autoLoadActivity: false,
        autoLoadSync: false,
        autoLoadDrive: false,
        autoLoadAi: false,
        autoLoadPhase7: false,
      }),
    );

    expect(html).toContain("68%");
    expect(html).toContain('aria-valuenow="68"');
  });
});
