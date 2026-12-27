import type { AnnotationRecord, BookRecord, VocabularyEntry } from "@lector/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { App, type AppProps, AppWorkspace, type AppTab } from "./App.js";
import type { ActivityApiClient } from "./activity/api.js";
import type { AnnotationsApiClient } from "./annotations/api.js";
import type { UseAnnotationsResult } from "./annotations/useAnnotations.js";
import type { LibraryApiClient } from "./library/api.js";
import { createSessionFileStore } from "./library/session-file-store.js";
import { ReaderShell } from "./reader/ReaderShell.js";
import {
  EMPTY_CAPABILITIES,
  type UseReaderControllerResult,
  deriveControlVisibility,
} from "./reader/useReaderController.js";
import type { VocabularyApiClient } from "./vocabulary/api.js";
import type { UseVocabularyResult } from "./vocabulary/useVocabulary.js";
import type { SyncApiClient } from "./sync/api.js";
import type { UseSyncResult } from "./sync/useSync.js";
import type { UseDriveState } from "./drive/useDrive.js";

const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ANNOTATION_ID = "55555555-5555-4555-8555-555555555555";
const VOCAB_ID = "66666666-6666-4666-8666-666666666666";
const ISO_NOW = "2026-12-27T10:00:00.000Z";

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Discovery of India",
    authors: ["Jawaharlal Nehru"],
    format: "txt",
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function makeController(
  overrides: Partial<UseReaderControllerResult> = {},
): UseReaderControllerResult {
  return {
    status: "ready",
    missingFile: false,
    capabilities: { ...EMPTY_CAPABILITIES, textSelection: true, fontAdjustment: true },
    controls: deriveControlVisibility({
      ...EMPTY_CAPABILITIES,
      textSelection: true,
      fontAdjustment: true,
    }),
    locator: {
      format: "txt",
      engine: "text",
      progression: 0.25,
      native: { kind: "txt", startOffset: 10, endOffset: 20, textQuote: { exact: "hello world" } },
    },
    progress: 0.25,
    toc: [],
    selection: null,
    presentation: {},
    zoom: { mode: "fit-width" },
    errorMessage: null,
    mountRef: () => {},
    open: async () => {},
    close: async () => {},
    reselectFile: async () => {},
    goTo: async () => {},
    applyPresentation: async () => {},
    setZoom: async () => {},
    stepPage: async () => {},
    clearSelection: () => {},
    applyDecorations: async () => {},
    ...overrides,
  };
}

function makeStubLibraryApi(): LibraryApiClient {
  return {
    listBooks: vi.fn(async () => ({ items: [], nextCursor: null })),
    getBook: vi.fn(async () => makeBook()),
    createBook: vi.fn(async () => makeBook()),
    updateBook: vi.fn(async () => makeBook()),
    deleteBook: vi.fn(async () => undefined),
    listCollections: vi.fn(async () => ({ items: [], nextCursor: null })),
    createCollection: vi.fn(async () => ({
      publicId: BOOK_ID,
      name: "Default",
      bookCount: 0,
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })),
    updateCollection: vi.fn(async () => ({
      publicId: BOOK_ID,
      name: "Default",
      bookCount: 0,
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })),
    deleteCollection: vi.fn(async () => undefined),
    getBookPreferences: vi.fn(async () => ({
      bookId: BOOK_ID,
      format: "txt" as const,
      theme: "system" as const,
      updatedAt: ISO_NOW,
    })),
    updateBookPreferences: vi.fn(async () => ({
      bookId: BOOK_ID,
      format: "txt" as const,
      theme: "system" as const,
      updatedAt: ISO_NOW,
    })),
    addBookToCollection: vi.fn(async () => ({
      bookId: BOOK_ID,
      collectionId: BOOK_ID,
      addedAt: ISO_NOW,
    })),
    removeBookFromCollection: vi.fn(async () => undefined),
    getProgress: vi.fn(async () => null),
    upsertProgress: vi.fn(async () => ({
      bookId: BOOK_ID,
      format: "txt" as const,
      progress: 0,
      revision: 1,
      lastReadAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })),
  };
}

function makeStubAnnotationsApi(): AnnotationsApiClient {
  const sample: AnnotationRecord = {
    publicId: ANNOTATION_ID,
    bookId: BOOK_ID,
    type: "highlight",
    color: "yellow",
    location: { kind: "txt", offset: 10, startOffset: 10, endOffset: 20 },
    selectedText: "hello world",
    anchorState: "resolved",
    schemaVersion: 1,
    revision: 1,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
  return {
    listAnnotations: vi.fn(async () => ({ items: [], nextCursor: null })),
    listBookAnnotations: vi.fn(async () => ({ items: [], nextCursor: null })),
    createAnnotation: vi.fn(async () => sample),
    updateAnnotation: vi.fn(async () => sample),
    deleteAnnotation: vi.fn(async () => ({
      publicId: ANNOTATION_ID,
      deleted: true as const,
      deletedAt: ISO_NOW,
      revision: 2,
    })),
  };
}

function makeStubVocabularyApi(): VocabularyApiClient {
  const sample: VocabularyEntry = {
    publicId: VOCAB_ID,
    term: "ephemeral",
    normalizedTerm: "ephemeral",
    reviewStatus: "new",
    schemaVersion: 1,
    revision: 1,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
  return {
    listVocabulary: vi.fn(async () => ({ items: [], nextCursor: null })),
    createVocabularyEntry: vi.fn(async () => sample),
    updateVocabularyEntry: vi.fn(async () => sample),
    deleteVocabularyEntry: vi.fn(async () => ({
      publicId: VOCAB_ID,
      deleted: true as const,
      deletedAt: ISO_NOW,
      revision: 2,
    })),
  };
}

function makeStubActivityApi(): ActivityApiClient {
  return {
    startReadingSession: vi.fn(async () => ({
      publicId: BOOK_ID,
      bookId: BOOK_ID,
      source: "web" as const,
      startedAt: ISO_NOW,
      endedAt: ISO_NOW,
      durationMs: 1000,
      activeEventCount: 1,
      idleCapSeconds: 120,
      estimationMethod: "active_events_capped_idle_v1" as const,
      schemaVersion: 1,
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })),
    updateReadingSession: vi.fn(async () => ({
      publicId: BOOK_ID,
      bookId: BOOK_ID,
      source: "web" as const,
      startedAt: ISO_NOW,
      endedAt: ISO_NOW,
      durationMs: 2000,
      activeEventCount: 2,
      idleCapSeconds: 120,
      estimationMethod: "active_events_capped_idle_v1" as const,
      schemaVersion: 1,
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    })),
    getReadingActivity: vi.fn(async () => ({
      summary: {
        totalDurationMs: 0,
        totalSessions: 0,
        totalPagesRead: 0,
        totalProgressDelta: 0,
        activeDays: 0,
        currentStreakDays: 0,
        dailyBuckets: [],
        goalProgress: {},
      },
      sessions: [],
      nextCursor: null,
    })),
    getReadingGoals: vi.fn(async () => ({
      timezone: "UTC",
      updatedAt: ISO_NOW,
      revision: 1,
    })),
    upsertReadingGoals: vi.fn(async () => ({
      timezone: "UTC",
      updatedAt: ISO_NOW,
      revision: 2,
    })),
  };
}

function makeStubSyncApi(): SyncApiClient {
  return {
    pushSyncOperations: vi.fn(async () => ({ results: [], serverTime: ISO_NOW })),
    pullSyncChanges: vi.fn(async () => ({
      items: [],
      nextCursor: null,
      hasMore: false,
      serverTime: ISO_NOW,
    })),
    getSyncStatus: vi.fn(async () => ({
      serverTime: ISO_NOW,
      openConflictCount: 0,
      lastAppliedAt: null,
      serverSchemaVersion: 1,
    })),
    listSyncConflicts: vi.fn(async () => ({ items: [], nextCursor: null })),
    resolveSyncConflict: vi.fn(async () => {
      throw new Error("not expected");
    }),
  };
}

function makeStubSync(overrides: Partial<UseSyncResult> = {}): UseSyncResult {
  return {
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
    ...overrides,
  };
}

function makeStubDrive(overrides: Partial<UseDriveState> = {}): UseDriveState {
  return {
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
    ...overrides,
  };
}

describe("App wiring", () => {
  it("renders Lector heading and defaults autoLoadSession to getWebEnv() (true) with zero SSR fetches", () => {
    const fetchSpy = vi.fn();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = fetchSpy as typeof fetch;
    try {
      const html = renderToStaticMarkup(createElement(App));
      expect(html).toContain("<h1>Lector</h1>");
      expect(html).toContain("Checking your session");
      expect(fetchSpy).not.toHaveBeenCalled();

      const signedOutHtml = renderToStaticMarkup(
        createElement<AppProps>(App, { autoLoadSession: false }),
      );
      expect(signedOutHtml).toContain("<h1>Lector</h1>");
      expect(signedOutHtml).toContain('aria-label="Sign in to Lector"');
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("renders primary nav and switches between all 6 workspace views without auto-fetching", () => {
    const libraryApi = makeStubLibraryApi();
    const annotationsApi = makeStubAnnotationsApi();
    const vocabularyApi = makeStubVocabularyApi();
    const activityApi = makeStubActivityApi();
    const drive = makeStubDrive();
    const fileStore = createSessionFileStore();

    const expectedSnippets: Record<AppTab, string> = {
      home: 'aria-label="Home"',
      library: 'aria-label="Library"',
      annotations: 'aria-label="Annotations review"',
      vocabulary: 'aria-label="Vocabulary"',
      activity: 'aria-label="Reading Activity"',
      drive: 'aria-label="Google Drive"',
    };

    for (const [tab, snippet] of Object.entries(expectedSnippets) as [AppTab, string][]) {
      const html = renderToStaticMarkup(
        createElement(AppWorkspace, {
          activeTab: tab,
          onSelectTab: () => {},
          activeBook: null,
          onOpenBook: () => {},
          onCloseBook: () => {},
          libraryApi,
          annotationsApi,
          vocabularyApi,
          activityApi,
          syncApi: makeStubSyncApi(),
          sync: makeStubSync(),
          drive,
          fileStore,
        }),
      );

      expect(html).toContain('aria-label="Primary"');
      expect(html).toContain('aria-label="Sync status"');
      expect(html).toContain("Home");
      expect(html).toContain("Library");
      expect(html).toContain("Annotations");
      expect(html).toContain("Vocabulary");
      expect(html).toContain("Activity");
      expect(html).toContain("Drive");
      expect(html).toContain(snippet);
      if (tab === "activity") {
        expect(html).toContain('aria-label="Reading Goals"');
        expect(html).toContain('aria-label="Offline storage"');
      }
      if (tab === "drive") {
        expect(html).toContain('aria-label="Connect Google Drive"');
        expect(html).toContain("drive.file");
      }
    }

    expect(libraryApi.listBooks).not.toHaveBeenCalled();
    expect(annotationsApi.listAnnotations).not.toHaveBeenCalled();
    expect(vocabularyApi.listVocabulary).not.toHaveBeenCalled();
    expect(activityApi.getReadingActivity).not.toHaveBeenCalled();
    expect(activityApi.getReadingGoals).not.toHaveBeenCalled();
    expect(drive.refreshStatus).not.toHaveBeenCalled();
  });

  it("passes loaded books into HomeView instead of an empty array", () => {
    const book = makeBook({ title: "Gitanjali", authors: ["Rabindranath Tagore"] });
    const html = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "home",
        onSelectTab: () => {},
        activeBook: null,
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi: makeStubLibraryApi(),
        annotationsApi: makeStubAnnotationsApi(),
        vocabularyApi: makeStubVocabularyApi(),
        activityApi: makeStubActivityApi(),
        syncApi: makeStubSyncApi(),
        sync: makeStubSync(),
        fileStore: createSessionFileStore(),
        initialBooks: [book],
      }),
    );

    expect(html).toContain('aria-label="Home"');
    expect(html).toContain("Gitanjali");
    expect(html).toContain("Rabindranath Tagore");
  });
});

describe("ReaderShell Phase 3 wiring", () => {
  it("remains backward-compatible when Phase 3 API clients are omitted", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderShell, {
        book: makeBook(),
        api: makeStubLibraryApi(),
        fileStore: createSessionFileStore(),
        onBack: () => {},
        controller: makeController(),
      }),
    );

    expect(html).toContain('data-testid="reader-surface"');
    expect(html).toContain("Back to library");
    expect(html).not.toContain('aria-label="Selection actions"');
    expect(html).not.toContain('aria-label="Save vocabulary entry"');
  });

  it("renders Bookmark, Annotations toggle, and SelectionPopover when Phase 3 props are provided", () => {
    const annotations: UseAnnotationsResult = {
      items: [],
      filters: { bookId: BOOK_ID },
      nextCursor: null,
      loading: false,
      loadingMore: false,
      busy: false,
      errorMessage: null,
      setFilters: () => {},
      clearError: () => {},
      load: async () => {},
      loadMore: async () => {},
      createAnnotation: async () => null,
      updateAnnotation: async () => null,
      deleteAnnotation: async () => false,
    };
    const vocabulary: UseVocabularyResult = {
      entries: [],
      q: "",
      nextCursor: null,
      loading: false,
      busy: false,
      errorMessage: null,
      conflict: false,
      setQuery: () => {},
      setReviewStatus: () => {},
      setBookId: () => {},
      clearError: () => {},
      refresh: async () => {},
      loadMore: async () => {},
      createEntry: async () => null,
      updateEntry: async () => null,
      deleteEntry: async () => false,
    };

    const html = renderToStaticMarkup(
      createElement(ReaderShell, {
        book: makeBook(),
        api: makeStubLibraryApi(),
        fileStore: createSessionFileStore(),
        onBack: () => {},
        annotations,
        vocabulary,
        defaultShowAnnotations: true,
        controller: makeController({
          selection: {
            text: "ephemeral",
            locator: {
              format: "txt",
              engine: "text",
              progression: 0.25,
              native: {
                kind: "txt",
                startOffset: 10,
                endOffset: 19,
                textQuote: { exact: "ephemeral" },
              },
            },
          },
        }),
      }),
    );

    expect(html).toContain("Bookmark");
    expect(html).toContain('aria-label="Selection actions"');
    expect(html).toContain("Save Word");
    expect(html).toContain("Add Note");
    expect(html).toContain('aria-label="Annotations"');
    expect(html).toContain('data-testid="reader-surface"');
  });

  it("keeps reader-surface mounted (hidden) when missingFile is true", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderShell, {
        book: makeBook(),
        api: makeStubLibraryApi(),
        fileStore: createSessionFileStore(),
        onBack: () => {},
        annotationsApi: makeStubAnnotationsApi(),
        vocabularyApi: makeStubVocabularyApi(),
        controller: makeController({ status: "missing_file", missingFile: true }),
      }),
    );

    expect(html).toContain('data-testid="reader-surface"');
    expect(html).toContain("hidden");
    expect(html).toContain('aria-label="Re-select local book file"');
  });
});
