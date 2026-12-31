import type {
  AnnotationRecord,
  BookRecord,
  CatalogBookDto,
  VocabularyEntry,
} from "@lector/contracts";
import type { LocalAiCache } from "@lector/platform-web";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { App, type AppProps, AppWorkspace as RawAppWorkspace, type AppTab } from "./App.js";
import { type AppWorkspaceProps, resolvePhase7AutoLoadPlan } from "./AppWorkspace.js";
import type { ActivityApiClient } from "./activity/api.js";
import type { AiApiClient } from "./ai/api.js";
import type { UseAiResult } from "./ai/useAi.js";
import type { AnnotationsApiClient } from "./annotations/api.js";
import type { UseAnnotationsResult } from "./annotations/useAnnotations.js";
import type { LibraryApiClient } from "./library/api.js";
import { createSessionFileStore } from "./library/session-file-store.js";
import { ContextMenuProvider } from "./components/ui/context-menu.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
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
import type { CatalogApiClient } from "./catalog/catalog-api.js";
import type { DiscoverApiClient } from "./discover/discover-api.js";
import type { ReviewsApiClient } from "./reviews/reviews-api.js";
import type { SettingsApiClient } from "./settings/settings-api.js";

// Mock lazy route wrappers with synchronous re-exports for renderToStaticMarkup tests;
// production code in routes/LazyViews.tsx uses React.lazy().
vi.mock("./routes/LazyViews.js", async () => {
  const [
    { ReaderShell: RS },
    { ActivityView: AV },
    { GoalsEditor: GE },
    { AnnotationsReviewView: ARV },
    { VocabularyView: VV },
    { DrivePanel: DP },
    { DriveOnboardingPage: DOP },
    { DiscoverView: DV },
    { SettingsView: SV },
    { OfflineStoragePanel: OSP },
    { QuoteCardModal: QCM },
    { PrivacyPolicyView: PPV },
    { TermsOfServiceView: TOSV },
    { BookNotFoundView: BNFV, ErrorPageView: EPV },
    { DesktopAuthHandoffPage: DAHP },
  ] = await Promise.all([
    import("./reader/ReaderShell.js"),
    import("./activity/ActivityView.js"),
    import("./activity/GoalsEditor.js"),
    import("./annotations/AnnotationsReviewView.js"),
    import("./vocabulary/VocabularyView.js"),
    import("./drive/DrivePanel.js"),
    import("./drive/DriveOnboardingPage.js"),
    import("./discover/DiscoverView.js"),
    import("./settings/SettingsView.js"),
    import("./sync/OfflineStoragePanel.js"),
    import("./annotations/QuoteCardModal.js"),
    import("./legal/PrivacyPolicyView.js"),
    import("./legal/TermsOfServiceView.js"),
    import("./errors/index.js"),
    import("./auth/DesktopAuthHandoffPage.js"),
  ]);
  return {
    LazyReaderShell: RS,
    LazyActivityView: AV,
    LazyGoalsEditor: GE,
    LazyAnnotationsReviewView: ARV,
    LazyVocabularyView: VV,
    LazyDrivePanel: DP,
    LazyDriveOnboardingPage: DOP,
    LazyDiscoverView: DV,
    LazySettingsView: SV,
    LazyOfflineStoragePanel: OSP,
    LazyQuoteCardModal: QCM,
    LazyPrivacyPolicyView: PPV,
    LazyTermsOfServiceView: TOSV,
    LazyBookNotFoundView: BNFV,
    LazyErrorPageView: EPV,
    LazyDesktopAuthHandoffPage: DAHP,
    LazyBoundary: ({ children }: { readonly children: ReactNode }) => children,
    RouteFallback: ({ label }: { readonly label?: string }) =>
      createElement("div", { role: "status" }, label ?? "Loading…"),
  };
});

function AppWorkspace(props: AppWorkspaceProps) {
  return createElement(
    ContextMenuProvider,
    null,
    createElement(TooltipProvider, null, createElement(RawAppWorkspace, props)),
  );
}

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
    downloadProgress: null,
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
    cancelDownload: () => {},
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

function makeStubAiApi(): AiApiClient {
  return {
    requestAi: vi.fn(async () => ({
      requestId: BOOK_ID,
      task: "define" as const,
      outputText: "Short definition",
      cacheScope: "shared_public" as const,
      cacheTier: "none" as const,
      cacheHit: false,
      modelId: "test-model",
      providerSlug: "test-provider",
      retentionClass: "safety_only_disclosed" as const,
    })),
    getCapabilities: vi.fn(async () => ({
      available: true,
      consentVersion: "2026-12-v1",
      policyVersion: "v1",
      tasks: { define: true, explain: true, translate: true, summarize: true },
      limits: {
        defineMaxChars: 120,
        explainMaxChars: 1500,
        translateMaxChars: 1500,
        summarizeMaxChars: 6000,
        longPassageThresholdChars: 1200,
        maxContextBeforeChars: 400,
        maxContextAfterChars: 400,
        maxCombinedInputChars: 6800,
      },
      retentionDisclosure: "Only the selected snippet is sent.",
      disclosureWarnings: [],
    })),
    getUsage: vi.fn(async () => ({
      available: true,
      policyVersion: "v1",
      dateUtc: "2026-12-27",
      tasks: {
        define: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
        explain: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
        translate: { used: 0, limit: 10, remaining: 10, cacheHits: 0 },
        summarize: { used: 0, limit: 5, remaining: 5, cacheHits: 0 },
      },
      tokens: { used: 0, limit: 10000, remaining: 10000 },
    })),
  };
}

function makeStubLocalAiCache(): LocalAiCache {
  return {
    get: vi.fn(async () => null),
    set: vi.fn(async (input, value) => ({
      cacheKey: `${input.task}:${input.selectedText}`,
      task: input.task,
      responseText: value.responseText,
      modelId: value.modelId,
      providerSlug: value.providerSlug,
      promptVersion: input.promptVersion,
      policyVersion: input.policyVersion,
      createdAt: ISO_NOW,
      expiresAt: ISO_NOW,
    })),
    clear: vi.fn(async () => {}),
    pruneExpired: vi.fn(async () => 0),
  };
}

function makeStubAi(overrides: Partial<UseAiResult> = {}): UseAiResult {
  return {
    capabilities: null,
    usage: null,
    result: null,
    streamingText: "",
    error: null,
    loading: false,
    pendingConsent: null,
    activeDraft: null,
    acceptedConsentVersion: null,
    requestWithConsent: vi.fn(async () => null),
    confirmConsentAndSend: vi.fn(async () => null),
    cancelConsent: vi.fn(),
    revokeConsent: vi.fn(),
    cancelActiveRequest: vi.fn(),
    loadCapabilities: vi.fn(async () => null),
    loadUsage: vi.fn(async () => null),
    clearResult: vi.fn(),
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
      expect(html).toContain("Checking your account…");
      expect(fetchSpy).not.toHaveBeenCalled();

      const signedOutHtml = renderToStaticMarkup(
        createElement<AppProps>(App, { autoLoadSession: false }),
      );
      expect(signedOutHtml).toContain("A quiet home for every book you read.");
      expect(signedOutHtml).toContain("Designed for unhurried reading.");
      expect(signedOutHtml).toContain('data-slot="button"');
      expect(signedOutHtml).toContain("Sign in");
      expect(signedOutHtml).not.toContain("lector-split-shell");
      expect(signedOutHtml).not.toContain("<hr");
      expect(signedOutHtml).not.toMatch(/India-first/i);

      const signInShellHtml = renderToStaticMarkup(
        createElement<AppProps>(App, { autoLoadSession: false, initialTab: "library" }),
      );
      expect(signInShellHtml).toContain("<h1>Lector</h1>");
      expect(signInShellHtml).toContain("lector-split-shell");
      expect(signInShellHtml).toContain("lg:grid-cols-2");
      expect(signInShellHtml).toContain("/media/reading-poster-v1.webp");
      expect(signInShellHtml).toContain('aria-label="Sign in to Lector"');
      expect(signInShellHtml).toContain("Read without distraction");
      expect(signInShellHtml).toContain("By signing in, you agree to our");
      expect(signInShellHtml).toContain("Privacy Policy");
      expect(signInShellHtml).toContain("Terms of Service");
      expect(signInShellHtml).not.toMatch(/Your library and notes stay private/i);
      expect(signInShellHtml).not.toContain("<hr");
      expect(signInShellHtml).not.toMatch(/India-first/i);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("renders primary nav and switches between all 8 workspace views without auto-fetching", () => {
    const libraryApi = makeStubLibraryApi();
    const annotationsApi = makeStubAnnotationsApi();
    const vocabularyApi = makeStubVocabularyApi();
    const activityApi = makeStubActivityApi();
    const drive = makeStubDrive();
    const discoverApi: DiscoverApiClient = {
      getInterests: vi.fn(async () => ({ selectedInterestIds: [], taxonomy: [] })),
      updateInterests: vi.fn(async () => ({ selectedInterestIds: [], taxonomy: [] })),
      getSuggestions: vi.fn(async () => ({
        catalogVersion: "2026-12-v1",
        selectedInterestIds: [],
        suggestions: [],
      })),
    };
    const reviewsApi: ReviewsApiClient = {
      getBookReview: vi.fn(async () => null),
      upsertBookReview: vi.fn(async () => ({
        publicId: "99999999-9999-4999-8999-999999999999",
        bookId: BOOK_ID,
        rating: 5,
        isPrivate: true as const,
        schemaVersion: 1,
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
      })),
    };
    const settingsApi: SettingsApiClient = {
      getPrivacySettings: vi.fn(async () => ({
        personalizedHome: true,
        includeAiHistoryInExport: false,
        minimalDiagnosticsOnly: true,
        shareAnonymousCrashReports: false,
      })),
      updatePrivacySettings: vi.fn(async () => ({
        personalizedHome: true,
        includeAiHistoryInExport: false,
        minimalDiagnosticsOnly: true,
        shareAnonymousCrashReports: false,
      })),
      listExportJobs: vi.fn(async () => []),
      downloadExportZip: vi.fn(async () => ({
        blob: new Blob(),
        jobId: undefined,
        filename: undefined,
      })),
      startAccountDeletion: vi.fn(async () => {
        throw new Error("not expected");
      }),
      getDeletionStatus: vi.fn(async () => ({
        job: null,
        backupRetentionDisclosure: "Backups expire in 30 days.",
        localCleanupInstructions: [],
      })),
      resumeAccountDeletion: vi.fn(async () => {
        throw new Error("not expected");
      }),
    };
    const fileStore = createSessionFileStore();

    const expectedSnippets: Record<AppTab, string> = {
      home: 'aria-label="Home"',
      library: 'aria-label="Library"',
      annotations: 'aria-label="Annotations review"',
      vocabulary: 'aria-label="Vocabulary"',
      progress: 'aria-label="Reading Progress"',
      drive: 'aria-label="Google Drive"',
      discover: 'id="discover-heading"',
      settings: 'id="settings-heading"',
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
          discoverApi,
          reviewsApi,
          settingsApi,
          fileStore,
        }),
      );

      expect(html).toContain('aria-label="Primary"');
      expect(html).not.toContain('aria-label="Sync status"');
      expect(html).toContain("Home");
      expect(html).toContain("Library");
      expect(html).toContain("Annotations");
      expect(html).toContain("Vocabulary");
      expect(html).toContain("Progress");
      expect(html).toContain("Drive");
      expect(html).toContain("Discover");
      expect(html).toContain("Settings");
      expect(html).toContain(snippet);
      if (tab === "progress") {
        expect(html).toContain('aria-label="Reading Goals"');
        expect(html).toContain('aria-label="Offline storage"');
      }
      if (tab === "drive") {
        expect(html).toContain('aria-label="Google Drive"');
        expect(html).not.toContain('aria-label="Connect Google Drive"');
      }
    }

    expect(libraryApi.listBooks).not.toHaveBeenCalled();
    expect(annotationsApi.listAnnotations).not.toHaveBeenCalled();
    expect(vocabularyApi.listVocabulary).not.toHaveBeenCalled();
    expect(activityApi.getReadingActivity).not.toHaveBeenCalled();
    expect(activityApi.getReadingGoals).not.toHaveBeenCalled();
    expect(drive.refreshStatus).not.toHaveBeenCalled();
    expect(discoverApi.getInterests).not.toHaveBeenCalled();
    expect(discoverApi.getSuggestions).not.toHaveBeenCalled();
    expect(reviewsApi.getBookReview).not.toHaveBeenCalled();
    expect(settingsApi.getPrivacySettings).not.toHaveBeenCalled();
    expect(settingsApi.listExportJobs).not.toHaveBeenCalled();
    expect(settingsApi.getDeletionStatus).not.toHaveBeenCalled();

    const syncingHtml = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "home",
        onSelectTab: () => {},
        activeBook: null,
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi,
        annotationsApi,
        vocabularyApi,
        activityApi,
        syncApi: makeStubSyncApi(),
        sync: makeStubSync({ status: "syncing" }),
        drive,
        discoverApi,
        reviewsApi,
        settingsApi,
        fileStore,
      }),
    );

    expect(syncingHtml).toContain('data-slot="avatar-sync-spinner"');
    expect(syncingHtml).toContain('data-syncing="true"');
    expect(syncingHtml).not.toContain('aria-label="Sync status"');
  });

  it("passes loaded books and computed lastReadBook into HomeView Continue Reading", () => {
    const finishedBook = makeBook({
      publicId: "11111111-1111-4111-8111-111111111111",
      title: "Older Finished Book",
      status: "finished",
      updatedAt: "2026-12-28T12:00:00.000Z",
    });
    const olderReading = makeBook({
      publicId: "22222222-2222-4222-8222-222222222222",
      title: "Earlier Reading Book",
      status: "reading",
      updatedAt: "2026-12-26T10:00:00.000Z",
    });
    const latestReading = makeBook({
      title: "Gitanjali",
      authors: ["Rabindranath Tagore"],
      status: "reading",
      updatedAt: "2026-12-27T10:00:00.000Z",
    });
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
        initialBooks: [finishedBook, olderReading, latestReading],
      }),
    );

    expect(html).toContain('aria-label="Home"');
    expect(html).toContain("Continue reading");
    expect(html).toContain("Gitanjali");
    expect(html).toContain("Rabindranath Tagore");
    expect(html).not.toContain("No books on your shelf yet.");
  });
});

describe("ReaderShell Phase 3 wiring", () => {
  it("remains backward-compatible when Phase 3 API clients are omitted", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController(),
        }),
      ),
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
      createElement(
        ContextMenuProvider,
        null,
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
      ),
    );

    expect(html).toContain("Bookmark");
    expect(html).toContain('aria-label="Selection actions"');
    expect(html).toContain('aria-label="More selection actions"');
    expect(html).toContain('aria-label="Annotations"');
    expect(html).toContain('data-testid="reader-surface"');
  });

  it("keeps right lookup sidebar closed by default even when ai.result is present", () => {
    const aiStub: UseAiResult = {
      capabilities: null,
      usage: null,
      result: {
        requestId: "00000000-0000-4000-8000-000000000001",
        task: "define",
        outputText: "Lasting for a very short time.",
        cacheScope: "shared_public",
        cacheTier: "client_idb",
        cacheHit: true,
        modelId: "test-model",
        providerSlug: "test-provider",
        retentionClass: "safety_only_disclosed",
      },
      streamingText: "",
      error: null,
      loading: false,
      pendingConsent: null,
      activeDraft: null,
      acceptedConsentVersion: "2026-12-v1",
      requestWithConsent: async () => null,
      confirmConsentAndSend: async () => null,
      cancelConsent: () => {},
      revokeConsent: () => {},
      cancelActiveRequest: () => {},
      loadCapabilities: async () => null,
      loadUsage: async () => null,
      clearResult: () => {},
    };

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          ai: aiStub,
          controller: makeController(),
        }),
      ),
    );

    expect(html).not.toContain('aria-label="Lookup sidebar"');
  });

  it("surfaces annotation errors in ReaderShell even when the annotations panel is closed", () => {
    const annotations: UseAnnotationsResult = {
      items: [],
      filters: { bookId: BOOK_ID },
      nextCursor: null,
      loading: false,
      loadingMore: false,
      busy: false,
      errorMessage: "Unable to complete the annotation request. Please try again.",
      setFilters: () => {},
      clearError: () => {},
      load: async () => {},
      loadMore: async () => {},
      createAnnotation: async () => null,
      updateAnnotation: async () => null,
      deleteAnnotation: async () => false,
    };

    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          annotations,
          defaultShowAnnotations: false,
          controller: makeController(),
        }),
      ),
    );

    expect(html).not.toContain('<aside aria-label="Annotations"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Unable to complete the annotation request. Please try again.");
    expect(html).toContain("Dismiss");
  });

  it("keeps reader-surface mounted (hidden) when missingFile is true", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          annotationsApi: makeStubAnnotationsApi(),
          vocabularyApi: makeStubVocabularyApi(),
          controller: makeController({ status: "missing_file", missingFile: true }),
        }),
      ),
    );

    expect(html).toContain('data-testid="reader-surface"');
    expect(html).toContain("hidden");
    expect(html).toContain('aria-label="Re-select local book file"');
  });
});

describe("Phase 6 AI wiring", () => {
  it("defaults autoLoadAi to false and makes zero AI fetches on mount", () => {
    const aiApi = makeStubAiApi();
    const localAiCache = makeStubLocalAiCache();

    const html = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "library",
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
        drive: makeStubDrive(),
        aiApi,
        localAiCache,
        accountId: "account-a",
        fileStore: createSessionFileStore(),
      }),
    );

    expect(html).toContain('aria-label="Library"');
    expect(aiApi.getCapabilities).not.toHaveBeenCalled();
    expect(aiApi.getUsage).not.toHaveBeenCalled();
    expect(aiApi.requestAi).not.toHaveBeenCalled();
    expect(localAiCache.get).not.toHaveBeenCalled();
  });

  it("renders floating selection strip AI actions in ReaderShell only when onRequestAi or ai is provided", () => {
    const selection = {
      text: "ephemeral",
      locator: {
        format: "txt" as const,
        engine: "text",
        progression: 0.25,
        native: {
          kind: "txt" as const,
          startOffset: 10,
          endOffset: 19,
          textQuote: { exact: "ephemeral" },
        },
      },
    };

    const withoutAi = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController({ selection }),
        }),
      ),
    );
    expect(withoutAi).not.toContain(">Define<");

    const withAi = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController({ selection }),
          onRequestAi: () => {},
        }),
      ),
    );
    expect(withAi).toContain('role="toolbar"');
    expect(withAi).toContain('aria-label="Define"');
    expect(withAi).toContain('aria-label="More selection actions"');
    expect(withAi).not.toContain('aria-label="Dismiss selection"');
  });

  it("keeps right Lookup sidebar closed by default inside active book view even when AI state exists", () => {
    const aiWithConsentAndError = makeStubAi({
      pendingConsent: {
        draft: { task: "define", selectedText: "ephemeral" },
        requestId: BOOK_ID,
        consentVersion: "2026-12-v1",
        snippetPreview: "ephemeral",
        isTruncated: false,
        retentionDisclosure: "Only the selected snippet is sent.",
        disclosureWarnings: ["External provider processing applies."],
      },
      error: {
        code: "AI_QUOTA_EXCEEDED",
        message: "Daily quota reached.",
        status: 429,
        retryAfterSeconds: 60,
      },
    });

    const consentHtml = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "library",
        onSelectTab: () => {},
        activeBook: makeBook(),
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi: makeStubLibraryApi(),
        annotationsApi: makeStubAnnotationsApi(),
        vocabularyApi: makeStubVocabularyApi(),
        activityApi: makeStubActivityApi(),
        syncApi: makeStubSyncApi(),
        sync: makeStubSync(),
        drive: makeStubDrive(),
        ai: aiWithConsentAndError,
        accountId: "account-a",
        fileStore: createSessionFileStore(),
      }),
    );

    expect(consentHtml).not.toContain('aria-label="Lookup sidebar"');
    expect(consentHtml).toContain('aria-label="Lookup"');

    const aiWithResult = makeStubAi({
      result: {
        requestId: BOOK_ID,
        task: "define",
        outputText: "Lasting for a very short time.",
        cacheScope: "shared_public",
        cacheTier: "client_idb",
        cacheHit: true,
        modelId: "test-model",
        providerSlug: "test-provider",
        retentionClass: "safety_only_disclosed",
      },
    });

    const resultHtml = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "library",
        onSelectTab: () => {},
        activeBook: makeBook(),
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi: makeStubLibraryApi(),
        annotationsApi: makeStubAnnotationsApi(),
        vocabularyApi: makeStubVocabularyApi(),
        activityApi: makeStubActivityApi(),
        syncApi: makeStubSyncApi(),
        sync: makeStubSync(),
        drive: makeStubDrive(),
        ai: aiWithResult,
        accountId: "account-a",
        fileStore: createSessionFileStore(),
      }),
    );

    expect(resultHtml).not.toContain('aria-label="Lookup sidebar"');
    expect(resultHtml).not.toContain("<pre");
  });
});

describe("Phase 7 wiring", () => {
  it("mounts optional BookReviewCard inside the ReaderShell overflow Sheet drawer only when onSaveReview is provided", () => {
    const withoutReview = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController(),
        }),
      ),
    );
    expect(withoutReview).not.toContain("Private — only visible to you");

    const withReview = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
        createElement(ReaderShell, {
          book: makeBook(),
          api: makeStubLibraryApi(),
          fileStore: createSessionFileStore(),
          onBack: () => {},
          controller: makeController(),
          review: {
            publicId: "99999999-9999-4999-8999-999999999999",
            bookId: BOOK_ID,
            rating: 4,
            note: "Thoughtful essay.",
            isPrivate: true,
            schemaVersion: 1,
            createdAt: ISO_NOW,
            updatedAt: ISO_NOW,
          },
          onSaveReview: () => {},
        }),
      ),
    );
    // In v2 Reading Studio, BookReviewCard lives inside an overlay Sheet drawer
    // (accessible via the "More reader options" overflow menu) so it does not
    // clutter the reading surface while closed.
    expect(withReview).toContain('aria-label="More reader options"');
    expect(withReview).not.toContain("Thoughtful essay.");
  });

  it("wires catalogApi into DiscoverView and HomeView without calling legacy discover suggestions", () => {
    const catalogApi: CatalogApiClient = {
      getSuggestions: vi.fn(async () => ({
        data: { items: [], appliedFilters: { sort: "relevance" as const }, sourcesStatus: [] },
        page: { limit: 20, nextCursor: null },
      })),
      searchCatalog: vi.fn(async () => ({
        data: { items: [], appliedFilters: { sort: "relevance" as const }, sourcesStatus: [] },
        page: { limit: 20, nextCursor: null },
      })),
      downloadCatalogItemStream: vi.fn(async () => {
        throw new Error("not expected");
      }),
      getCatalogDownloadManifest: vi.fn(async () => {
        throw new Error("not expected");
      }),
      importCatalogBook: vi.fn(async () => {
        throw new Error("not expected");
      }),
    };
    const sampleCatalogBook: CatalogBookDto = {
      catalogId: "gutenberg:1342",
      source: "gutenberg",
      externalId: "1342",
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      languages: ["en"],
      subjects: ["Fiction"],
      licenseStatus: "public_domain",
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      assets: [
        {
          assetId: "txt-1342",
          format: "txt",
          mimeType: "text/plain",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: ISO_NOW,
        },
      ],
      alreadyInLibrary: false,
    };

    const discoverHtml = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "discover",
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
        drive: makeStubDrive(),
        catalogApi,
        initialCatalogSuggestions: [sampleCatalogBook],
        fileStore: createSessionFileStore(),
      }),
    );

    expect(discoverHtml).toContain('aria-label="Catalog suggestions"');
    expect(discoverHtml).toContain('aria-label="Catalog search"');
    expect(discoverHtml).toContain("Pride and Prejudice");
    expect(catalogApi.getSuggestions).not.toHaveBeenCalled();

    const homeHtml = renderToStaticMarkup(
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
        drive: makeStubDrive(),
        catalogApi,
        initialCatalogSuggestions: [sampleCatalogBook],
        fileStore: createSessionFileStore(),
      }),
    );

    expect(homeHtml).toContain('aria-label="Curated suggestions"');
    expect(homeHtml).toContain("Pride and Prejudice");
  });

  it("loads privacy only then curated suggestions on Home while keeping Settings endpoints lazy", () => {
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "home",
        autoLoadPhase7: false,
        privacyChecked: false,
        personalizedHome: true,
        discoverLoaded: false,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: false, loadDiscover: false, loadSettings: false });

    // Initial Home mount checks privacy settings only (no export/deletion burst)
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "home",
        autoLoadPhase7: true,
        privacyChecked: false,
        personalizedHome: true,
        discoverLoaded: false,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: true, loadDiscover: false, loadSettings: false });

    // After privacy confirms personalizedHome: true, load curated suggestions on Home
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "home",
        autoLoadPhase7: true,
        privacyChecked: true,
        personalizedHome: true,
        discoverLoaded: false,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: false, loadDiscover: true, loadSettings: false });

    // After privacy confirms personalizedHome: false, skip curated suggestions on Home
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "home",
        autoLoadPhase7: true,
        privacyChecked: true,
        personalizedHome: false,
        discoverLoaded: false,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: false, loadDiscover: false, loadSettings: false });

    // Discover always loads taxonomy + suggestions regardless of personalizedHome
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "discover",
        autoLoadPhase7: true,
        privacyChecked: true,
        personalizedHome: false,
        discoverLoaded: false,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: false, loadDiscover: true, loadSettings: false });

    // Settings loads full settings bundle only when opened
    expect(
      resolvePhase7AutoLoadPlan({
        activeTab: "settings",
        autoLoadPhase7: true,
        privacyChecked: true,
        personalizedHome: true,
        discoverLoaded: true,
        settingsLoaded: false,
      }),
    ).toEqual({ loadPrivacyOnly: false, loadDiscover: false, loadSettings: true });
  });
});

describe("Audit core bug regressions", () => {
  it("guards defaultAiDefinition in AppWorkspace to task === define and defaults autoLoad flags safely", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const appSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "AppWorkspace.tsx"),
      "utf8",
    );
    const indexHtml = fs.readFileSync(path.resolve(import.meta.dirname, "../index.html"), "utf8");

    // FE-01 & FE-02: AppWorkspace defaults autoLoad* and trackReadingActivity to true
    expect(appSource).toContain("autoLoadLibrary = true");
    expect(appSource).toContain("autoLoadAnnotations = true");
    expect(appSource).toContain("autoLoadVocabulary = true");
    expect(appSource).toContain("autoLoadActivity = true");
    expect(appSource).toContain("trackReadingActivity = true");
    expect(appSource).toContain("autoLoadSync = true");
    expect(appSource).toContain("autoLoadDrive = true");
    expect(appSource).toContain("autoLoadAi = true");
    expect(appSource).toContain("autoLoadPhase7 = true");

    // FE-05: Only define task pre-fills defaultAiDefinition
    expect(appSource).toContain('ai.result?.task === "define"');

    // FE-13: No destructive key={settingsVersion} remount
    expect(appSource).not.toContain("key={settingsVersion}");

    // FE-09: No YOUR_DOMAIN placeholder in index.html
    expect(indexHtml).not.toContain("YOUR_DOMAIN");
  });
});

describe("URL History API router wiring", () => {
  it("keeps App wired to single-source-of-truth router hooks and helpers", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const appSource = fs.readFileSync(path.resolve(import.meta.dirname, "AppRoot.tsx"), "utf8");

    expect(appSource).toContain("useRoute()");
    expect(appSource).toContain("navigateToRouteState");
    expect(appSource).toContain("navigateBack");
    expect(appSource).toContain("onResolvePendingBook");
    expect(appSource).not.toContain("window.location.hash =");
    // Reload bug guard: auth state transitions only reset route on explicit ready -> signed_out
    expect(appSource).toContain('prevView === "ready" && view === "signed_out"');
  });

  it("renders App with explicit initialTab override without touching window", () => {
    const html = renderToStaticMarkup(
      createElement<AppProps>(App, { autoLoadSession: false, initialTab: "settings" }),
    );
    expect(html).toContain("<h1>Lector</h1>");
  });
});

describe("Desktop bridge wiring", () => {
  it("renders zero extra desktop DOM in a regular web browser", () => {
    const html = renderToStaticMarkup(createElement<AppProps>(App, { autoLoadSession: false }));
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain("Sign in with Google (Desktop)");
    expect(html).not.toContain("unsigned_alpha");
  });

  it("renders a single desktop Google sign-in button with no alpha badge when window.lectorDesktop is present", () => {
    const originalWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      location: {
        protocol: "file:",
        hash: "",
        pathname: "/app/dist/renderer/index.html",
        search: "",
      },
      lectorDesktop: {
        getAppInfo: vi.fn(),
        listBooks: vi.fn(),
        importBook: vi.fn(),
        readBook: vi.fn(),
        deleteBook: vi.fn(),
        getAuthStorageStatus: vi.fn(),
        startOAuth: vi.fn(),
        getSessionStatus: vi.fn(),
        signOut: vi.fn(),
      },
    };
    try {
      const html = renderToStaticMarkup(createElement<AppProps>(App, { autoLoadSession: false }));
      const buttonMatches = html.match(/Sign in with Google/g) ?? [];
      expect(buttonMatches).toHaveLength(1);
      expect(html).not.toContain("unsigned_alpha");
      expect(html).not.toContain("Alpha");
      expect(html).not.toContain("Sign in with Google (Desktop)");
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    }
  });
});

describe("P4 app wiring (legal routes, annotations, transitions, chrome hygiene)", () => {
  it("renders PrivacyPolicyView and TermsOfServiceView for /privacy, /terms, and legacy hashes", async () => {
    const { getRouteSnapshot } = await import("./router.js");
    expect(
      getRouteSnapshot({
        location: { protocol: "http:", pathname: "/privacy", search: "", hash: "" },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    ).toEqual({ kind: "legal", route: "privacy" });
    expect(
      getRouteSnapshot({
        location: { protocol: "http:", pathname: "/terms", search: "", hash: "" },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    ).toEqual({ kind: "legal", route: "terms" });
    expect(
      getRouteSnapshot({
        location: { protocol: "http:", pathname: "/", search: "", hash: "#/privacy" },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    ).toEqual({ kind: "legal", route: "privacy" });

    // renderToStaticMarkup uses getServerRouteSnapshot (/) cleanly without crashing
    expect(
      getRouteSnapshot({
        location: { protocol: "http:", pathname: "/signin", search: "", hash: "" },
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    ).toEqual({ kind: "signin" });
    const html = renderToStaticMarkup(createElement<AppProps>(App, { autoLoadSession: false }));
    expect(html).toContain("A quiet home for every book you read.");
    expect(html).toContain('data-slot="button"');
    expect(html).toContain("Sign in");
  });

  it("wires legal routes for both signed-in and signed-out states and unlocks splash", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const appRootSource = fs.readFileSync(path.resolve(import.meta.dirname, "AppRoot.tsx"), "utf8");
    const appWorkspaceSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "AppWorkspace.tsx"),
      "utf8",
    );
    const appSource = `${appRootSource}\n${appWorkspaceSource}`;

    expect(appSource).toContain("useRoute");
    expect(appSource).toContain("PrivacyPolicyView");
    expect(appSource).toContain("TermsOfServiceView");
    expect(appSource).toContain("legalRoute !== null");
    expect(appSource).toContain('navigateBack({ kind: "app", tab: "home", bookId: null })');
    expect(appSource).toContain('AnimatePresence mode="wait"');
    expect(appSource).toContain("bookProgressById={bookProgressById}");
    expect(appSource).toContain("onJumpToAnchor");
  });

  it("passes books into AnnotationsReviewView for the Book filter dropdown", () => {
    const book = makeBook({ title: "The Guide" });
    const html = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "annotations",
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
        drive: makeStubDrive(),
        fileStore: createSessionFileStore(),
        initialBooks: [book],
      }),
    );

    expect(html).toContain('aria-label="Annotations review"');
    expect(html).toContain("All books");
    expect(html).toContain('id="review-filter-book"');
    expect(html).toContain('role="combobox"');
    expect(html).not.toMatch(/<select(?![^>]*aria-hidden="true")/);
  });

  it("keeps forbidden alpha/18+/India labels out of signed-out and workspace chrome", () => {
    const signedOutHtml = renderToStaticMarkup(
      createElement<AppProps>(App, { autoLoadSession: false }),
    );
    expect(signedOutHtml).not.toMatch(/alpha|18\+|India-first/i);

    const workspaceHtml = renderToStaticMarkup(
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
        drive: makeStubDrive(),
        fileStore: createSessionFileStore(),
      }),
    );
    expect(workspaceHtml).not.toMatch(/unsigned_alpha|alpha-v1|18\+|India-first/i);
  });

  it("renders BookNotFoundView when missingBookId is passed and wires ErrorPageView in App", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const appRootSource = fs.readFileSync(path.resolve(import.meta.dirname, "AppRoot.tsx"), "utf8");
    const appWorkspaceSource = fs.readFileSync(
      path.resolve(import.meta.dirname, "AppWorkspace.tsx"),
      "utf8",
    );
    const appSource = `${appRootSource}\n${appWorkspaceSource}`;

    expect(appSource).toContain("ErrorPageView");
    expect(appSource).toContain("errorRoute !== null");
    expect(appSource).toContain("BookNotFoundView");
    expect(appSource).toContain("missingBookId");

    const html = renderToStaticMarkup(
      createElement(AppWorkspace, {
        activeTab: "library",
        onSelectTab: () => {},
        activeBook: null,
        missingBookId: "missing-id-42",
        onOpenBook: () => {},
        onCloseBook: () => {},
        libraryApi: makeStubLibraryApi(),
        annotationsApi: makeStubAnnotationsApi(),
        vocabularyApi: makeStubVocabularyApi(),
        activityApi: makeStubActivityApi(),
        syncApi: makeStubSyncApi(),
        sync: makeStubSync(),
        drive: makeStubDrive(),
        fileStore: createSessionFileStore(),
      }),
    );

    expect(html).toContain("Book not found");
    expect(html).toContain("missing-id-42");
    expect(html).toContain("Back to library");
  });

  it("enforces Wave 2 split invariants: single root providers, lazy views, and clean wiring", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const rootSource = fs.readFileSync(path.resolve(import.meta.dirname, "AppRoot.tsx"), "utf8");
    const wsSource = fs.readFileSync(path.resolve(import.meta.dirname, "AppWorkspace.tsx"), "utf8");
    const lazySource = fs.readFileSync(
      path.resolve(import.meta.dirname, "routes/LazyViews.tsx"),
      "utf8",
    );

    expect(rootSource.match(/<MotionConfig\b/g)).toHaveLength(1);
    expect(rootSource.match(/<ContextMenuProvider\b/g)).toHaveLength(1);
    expect(rootSource.match(/<TooltipProvider\b/g)).toHaveLength(1);
    expect(wsSource).toContain("if (hasRootContextMenuRegistrar)");
    expect(wsSource).not.toContain("<DriveConnectStep");
    expect(rootSource).not.toMatch(/aria-hidden="true"[^>]*>[\s\S]{0,120}<ReadingVideoPanel/);

    expect(wsSource).toContain("useOptionalAppServices");
    expect(wsSource).toContain("onOpenVocabularyEntry={handleOpenVocabularyFromSearch}");
    expect(wsSource).toContain("onOpenAnnotation={handleJumpToAnnotation}");
    expect(wsSource).toContain("onUploadBook={handleUploadBookToDrive}");
    expect(wsSource).toContain("booksError={library.errorMessage}");
    expect(wsSource).toContain("suggestionsError={discoverError ?? catalog.suggestionsError}");
    expect(wsSource).toContain("initialAnchor: initialAnchorForActiveBook");
    expect(wsSource).toContain("resolvePhase7AutoLoadPlan({");
    expect(wsSource).toContain("phase7Plan.loadPrivacyOnly");
    expect(wsSource).toContain("phase7Plan.loadDiscover");
    expect(wsSource).toContain("phase7Plan.loadSettings");

    expect(lazySource).toContain("lazy(");
    expect(lazySource).toContain("LazyReaderShell");
    expect(lazySource).toContain("LazyActivityView");
    expect(lazySource).toContain("LazyDrivePanel");

    const { runWithConcurrency } = await import("./workspace/useProgressSync.js");
    let active = 0;
    let peak = 0;
    const seen: number[] = [];
    await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      seen.push(n);
      active -= 1;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(seen.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  });
});
