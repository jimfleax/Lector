import type {
  AnnotationRecord,
  BookRecord,
  BookReview,
  CatalogBookDto,
  DeletionStatusData,
  DiscoveryInterest,
  DiscoverySuggestion,
  ExportJob,
  OfflineRetentionDays,
  PrivacySettings,
  ThemePreference,
  UpsertBookReviewRequest,
  UserProfile,
  VocabularyEntry,
} from "@lector/contracts";
import type { LocalAiCache } from "@lector/platform-web";
import type { ReaderAnchor } from "@lector/reader-core";
import {
  BarChart3,
  BookA,
  Cloud,
  Compass,
  Highlighter,
  Home,
  Library,
  RefreshCw,
  Settings,
} from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLoaderSettled } from "./SplashScreen.js";
import type { ActivityApiClient } from "./activity/api.js";
import { useActivity } from "./activity/useActivity.js";
import { type AiApiClient, createAiApiClient } from "./ai/api.js";
import { type UseAiResult, useAi } from "./ai/useAi.js";
import type { AnnotationsApiClient } from "./annotations/api.js";
import type { QuoteCardPayload } from "./annotations/quote-card-renderer.js";
import { useAnnotations } from "./annotations/useAnnotations.js";
import { type CatalogApiClient, createCatalogApiClient } from "./catalog/catalog-api.js";
import { reconcileCatalogBooksWithLibrary, useCatalog } from "./catalog/useCatalog.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { type ContextMenuItemDef, ContextMenuProvider } from "./components/ui/context-menu.js";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./components/ui/sheet.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import { getDesktopBridge } from "./desktop-bridge.js";
import { type DiscoverApiClient, createDiscoverApiClient } from "./discover/discover-api.js";
import { type DriveApiClient, createDriveApiClient } from "./drive/api.js";
import { downloadDriveBook } from "./drive/drive-downloader.js";
import { type DrivePickerLoader, createDrivePickerLoader } from "./drive/picker-loader.js";
import { type UseDriveState, useDrive } from "./drive/useDrive.js";
import { getWebEnv } from "./env.js";
import { HomeView } from "./home/HomeView.js";
import { LibraryView } from "./library/LibraryView.js";
import type { LibraryApiClient } from "./library/api.js";
import type { PersistentFileStore } from "./library/persistent-file-store.js";
import type { SessionFileStore } from "./library/session-file-store.js";
import { useBookCovers } from "./library/useBookCovers.js";
import {
  hasGoogleDriveSource,
  isPersistentFileStore,
  useBookTransfers,
} from "./library/useBookTransfers.js";
import { useLibrary } from "./library/useLibrary.js";
import { type ReviewsApiClient, createReviewsApiClient } from "./reviews/reviews-api.js";
import { type AppTab, navigateToRouteState } from "./router.js";
import {
  LazyActivityView,
  LazyAnnotationsReviewView,
  LazyBookNotFoundView,
  LazyBoundary,
  LazyDiscoverView,
  LazyDrivePanel,
  LazyGoalsEditor,
  LazyOfflineStoragePanel,
  LazyQuoteCardModal,
  LazyReaderShell,
  LazySettingsView,
  LazyVocabularyView,
} from "./routes/LazyViews.js";
import { type SettingsApiClient, createSettingsApiClient } from "./settings/settings-api.js";
import { SidebarNavContent, WorkspaceSidebar } from "./shell/WorkspaceSidebar.js";
import { WorkspaceTopNav } from "./shell/WorkspaceTopNav.js";
import { ConflictResolutionPanel } from "./sync/ConflictResolutionPanel.js";
import { type SyncApiClient, createSyncApiClient } from "./sync/api.js";
import { type UseSyncResult, useSync } from "./sync/useSync.js";
import type { VocabularyApiClient } from "./vocabulary/api.js";
import { useVocabulary } from "./vocabulary/useVocabulary.js";
import { useOptionalAppServices } from "./workspace/AppServicesContext.js";
import { useOfflineRetention } from "./workspace/useOfflineRetention.js";
import { useProgressSync } from "./workspace/useProgressSync.js";
import {
  WorkspaceContextMenuRegistrarContext,
  buildNavHistoryMenuItems,
  buildThemeMenuItem,
  normalizeOfflineRetentionDays,
  useRegisterWorkspaceContextMenuItems,
} from "./workspace/workspace-menu-helpers.js";

const MemoWorkspaceTopNav = memo(WorkspaceTopNav);
const MemoWorkspaceSidebar = memo(WorkspaceSidebar);

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof FileReader !== "undefined") {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const commaIndex = result.indexOf(",");
        resolve(commaIndex >= 0 ? result.slice(commaIndex + 1) : result);
      };
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
      reader.readAsDataURL(file);
      return;
    }
    void file.arrayBuffer().then((buffer) => {
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      resolve(btoa(binary));
    }, reject);
  });
}

function triggerGlobalSearch(): void {
  if (typeof document === "undefined") {
    return;
  }
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search Lector"]');
  if (input) {
    input.focus();
    return;
  }
  const trigger = document.querySelector<HTMLButtonElement>('button[aria-label="Search"]');
  trigger?.click();
}

export interface Phase7AutoLoadState {
  readonly activeTab: AppTab;
  readonly autoLoadPhase7: boolean;
  readonly privacyChecked: boolean;
  readonly personalizedHome: boolean;
  readonly discoverLoaded: boolean;
  readonly settingsLoaded: boolean;
}

export interface Phase7AutoLoadPlan {
  readonly loadPrivacyOnly: boolean;
  readonly loadDiscover: boolean;
  readonly loadSettings: boolean;
}

/**
 * Decides which background Phase 7 fetches should run for the active tab:
 * - On Home, check privacy settings alone first (skipping export/deletion endpoints)
 *   and load curated suggestions only when `personalizedHome` is enabled.
 * - On Discover, always load taxonomy and suggestions.
 * - On Settings, lazily load privacy, export jobs, and deletion status.
 */
export function resolvePhase7AutoLoadPlan(state: Phase7AutoLoadState): Phase7AutoLoadPlan {
  if (!state.autoLoadPhase7) {
    return { loadPrivacyOnly: false, loadDiscover: false, loadSettings: false };
  }
  const loadSettings = state.activeTab === "settings" && !state.settingsLoaded;
  const loadPrivacyOnly =
    state.activeTab === "home" && !state.privacyChecked && !state.settingsLoaded;
  const loadDiscover =
    !state.discoverLoaded &&
    (state.activeTab === "discover" ||
      (state.activeTab === "home" && state.privacyChecked && state.personalizedHome));
  return { loadPrivacyOnly, loadDiscover, loadSettings };
}

export interface AppWorkspaceProps {
  readonly user?: UserProfile | null;
  readonly theme?: ThemePreference;
  readonly accountBusy?: boolean;
  readonly onThemeChange?: (theme: ThemePreference) => void;
  readonly offlineRetentionDays?: OfflineRetentionDays;
  readonly offlineRetentionSaving?: boolean;
  readonly offlineRetentionError?: string | null;
  readonly onSaveOfflineRetentionDays?: (days: OfflineRetentionDays) => void;
  readonly driveAutoUpload?: boolean;
  readonly driveAutoUploadSaving?: boolean;
  readonly driveAutoUploadError?: string | null;
  readonly onDriveAutoUploadChange?: (enabled: boolean) => void;
  readonly onSyncUserReadingPreferences?: (patch: {
    readonly progressMetric?: UserProfile["preferences"]["progressMetric"];
    readonly readingSpeedWpm?: number;
  }) => void;
  readonly onSignOut?: () => void;
  readonly activeTab: AppTab;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly activeBook: BookRecord | null;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onCloseBook: () => void;
  /** Book ID requested by URL hash (`#/books/<id>`), resolved once library books load. */
  readonly pendingBookId?: string | null;
  /** Book ID confirmed missing/deleted after library load so a 404 panel is rendered. */
  readonly missingBookId?: string | null;
  /** Called with the matched book when found, or `null` when missing/deleted after load. */
  readonly onResolvePendingBook?: (book: BookRecord | null) => void;
  /** Called when the user dismisses the missing-book 404 view back to the library. */
  readonly onDismissMissingBook?: () => void;
  readonly libraryApi: LibraryApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly activityApi: ActivityApiClient;
  readonly syncApi?: SyncApiClient;
  readonly sync?: UseSyncResult;
  readonly driveApi?: DriveApiClient;
  readonly drivePickerLoader?: DrivePickerLoader;
  readonly drive?: UseDriveState;
  readonly driveLoading?: boolean;
  readonly aiApi?: AiApiClient;
  readonly localAiCache?: LocalAiCache;
  readonly ai?: UseAiResult;
  readonly discoverApi?: DiscoverApiClient;
  readonly catalogApi?: CatalogApiClient;
  readonly reviewsApi?: ReviewsApiClient;
  readonly settingsApi?: SettingsApiClient;
  readonly onClearLocalData?: () => void;
  readonly onAccountDeleted?: () => void;
  readonly accountId?: string | null;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly initialBooks?: readonly BookRecord[];
  readonly initialSuggestions?: readonly DiscoverySuggestion[];
  readonly initialCatalogSuggestions?: readonly CatalogBookDto[];
  readonly initialPersonalizedHome?: boolean;
  /** Defaults to true so authenticated users auto-load their library on mount. */
  readonly autoLoadLibrary?: boolean;
  /** Defaults to true so authenticated users auto-load annotations on mount. */
  readonly autoLoadAnnotations?: boolean;
  /** Defaults to true so authenticated users auto-load vocabulary on mount. */
  readonly autoLoadVocabulary?: boolean;
  /** Defaults to true so authenticated users auto-load reading activity on mount. */
  readonly autoLoadActivity?: boolean;
  /** Defaults to true so ReaderShell records reading sessions in production. */
  readonly trackReadingActivity?: boolean;
  /** Defaults to true so authenticated users auto-load sync status on mount. */
  readonly autoLoadSync?: boolean;
  /** Defaults to true so authenticated users auto-load Drive status on mount. */
  readonly autoLoadDrive?: boolean;
  /** Defaults to true so authenticated users auto-load AI capabilities on mount. */
  readonly autoLoadAi?: boolean;
  /** Defaults to true so authenticated users auto-load Discover, Settings, and book reviews. */
  readonly autoLoadPhase7?: boolean;
  /** Called when initial background loaders for the workspace have settled. */
  readonly onReadinessChange?: (ready: boolean) => void;
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const {
    user = null,
    theme = user?.preferences.theme ?? "system",
    accountBusy = false,
    onThemeChange = () => {},
    offlineRetentionDays: propRetentionDays,
    offlineRetentionSaving = false,
    offlineRetentionError = null,
    onSaveOfflineRetentionDays,
    driveAutoUpload: propDriveAutoUpload,
    driveAutoUploadSaving = false,
    driveAutoUploadError = null,
    onDriveAutoUploadChange,
    onSyncUserReadingPreferences,
    onSignOut = () => {},
    activeTab,
    onSelectTab,
    activeBook,
    onOpenBook,
    onCloseBook,
    pendingBookId = null,
    missingBookId = null,
    onResolvePendingBook,
    onDismissMissingBook,
    libraryApi,
    annotationsApi,
    vocabularyApi,
    activityApi,
    syncApi,
    sync: externalSync,
    driveApi,
    drivePickerLoader,
    drive: externalDrive,
    driveLoading: externalDriveLoading,
    aiApi,
    localAiCache,
    ai: externalAi,
    discoverApi,
    catalogApi,
    reviewsApi,
    settingsApi,
    onClearLocalData,
    onAccountDeleted,
    accountId = null,
    fileStore,
    initialBooks,
    initialSuggestions = [],
    initialCatalogSuggestions = [],
    initialPersonalizedHome = true,
    autoLoadLibrary = true,
    autoLoadAnnotations = true,
    autoLoadVocabulary = true,
    autoLoadActivity = true,
    trackReadingActivity = true,
    autoLoadSync = true,
    autoLoadDrive = true,
    autoLoadAi = true,
    autoLoadPhase7 = true,
    onReadinessChange,
  } = props;

  // Reuse AppServicesProvider instances when mounted under AppRoot (US-13);
  // keep standalone test rendering working when props are omitted outside AppRoot.
  const appServices = useOptionalAppServices();

  const fallbackSyncApi = useMemo(
    () =>
      syncApi ?? appServices?.syncApi ?? createSyncApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.syncApi, syncApi],
  );
  const internalSync = useSync({
    api: fallbackSyncApi,
    accountId,
    autoLoadSync: externalSync ? false : autoLoadSync,
  });
  const sync = externalSync ?? internalSync;

  const fallbackDriveApi = useMemo(
    () =>
      driveApi ??
      appServices?.driveApi ??
      createDriveApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.driveApi, driveApi],
  );
  const fallbackDrivePickerLoader = useMemo(
    () =>
      drivePickerLoader ??
      appServices?.drivePickerLoader ??
      createDrivePickerLoader({ apiKey: getWebEnv().googlePickerApiKey }),
    [appServices?.drivePickerLoader, drivePickerLoader],
  );
  const persistentStore = isPersistentFileStore(fileStore) ? fileStore : undefined;
  const internalDrive = useDrive({
    driveApi: fallbackDriveApi,
    accountId,
    ...(persistentStore !== undefined ? { fileStore: persistentStore } : {}),
    pickerLoader: fallbackDrivePickerLoader,
    autoLoad: externalDrive ? false : autoLoadDrive,
  });
  const drive = externalDrive ?? internalDrive;

  const fallbackAiApi = useMemo(
    () => aiApi ?? appServices?.aiApi ?? createAiApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [aiApi, appServices?.aiApi],
  );
  const fallbackDiscoverApi = useMemo(
    () =>
      discoverApi ??
      appServices?.discoverApi ??
      createDiscoverApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.discoverApi, discoverApi],
  );
  const fallbackCatalogApi = useMemo(
    () =>
      catalogApi ??
      appServices?.catalogApi ??
      createCatalogApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.catalogApi, catalogApi],
  );
  const fallbackReviewsApi = useMemo(
    () =>
      reviewsApi ??
      appServices?.reviewsApi ??
      createReviewsApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.reviewsApi, reviewsApi],
  );
  const fallbackSettingsApi = useMemo(
    () =>
      settingsApi ??
      appServices?.settingsApi ??
      createSettingsApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [appServices?.settingsApi, settingsApi],
  );
  const internalAi = useAi({
    apiClient: fallbackAiApi,
    ...(localAiCache !== undefined ? { localCache: localAiCache } : {}),
    autoLoadCapabilities: externalAi ? false : autoLoadAi,
  });
  const ai = externalAi ?? internalAi;

  const driveLoading =
    externalDriveLoading ??
    (autoLoadDrive &&
      drive.status === null &&
      drive.error === null &&
      (externalDrive ? drive.isLoading : true));
  const driveError = drive.status === null && drive.error !== null ? drive.error : null;
  const driveConnected =
    !driveLoading &&
    drive.isConfigured !== false &&
    drive.status?.status === "connected" &&
    Boolean(drive.status.hasRequiredScope);
  const handleRetryDrive = useCallback(() => {
    void drive.refreshStatus();
  }, [drive]);

  const effectiveRetentionDays: OfflineRetentionDays =
    propRetentionDays ?? normalizeOfflineRetentionDays(user?.preferences.offlineRetentionDays);

  const refreshStorageStateRef = useRef<() => Promise<unknown>>(async () => null);
  const upsertBookRef = useRef<(book: BookRecord) => void>(() => {});
  const extractCoverRef = useRef<(book: BookRecord, file: File) => void>(() => {});
  const removeCoverRef = useRef<(bookId: string) => void>(() => {});
  const unmarkCatalogBookRef = useRef<(bookId: string) => void>(() => {});

  const handleUploadComplete = useCallback((result: { readonly book: BookRecord }) => {
    upsertBookRef.current(result.book);
  }, []);
  const transfers = useBookTransfers({
    driveApi: fallbackDriveApi,
    fileStore,
    driveConnected,
    onUploadComplete: handleUploadComplete,
  });

  const driveAutoUploadEnabled = propDriveAutoUpload ?? user?.preferences.driveAutoUpload !== false;

  const mirrorImportedBookToDesktop = useCallback((book: BookRecord, file: File) => {
    const bridge = getDesktopBridge();
    if (!bridge?.importBookBytes) {
      return;
    }
    const importBookBytes = bridge.importBookBytes.bind(bridge);
    void fileToBase64(file)
      .then((contentBase64) => {
        const originalFilename =
          book.originalFileName && book.originalFileName.trim().length > 0
            ? book.originalFileName
            : file.name || `${book.publicId}.${book.format}`;
        return importBookBytes({
          originalFilename,
          contentBase64,
          ...(book.title ? { title: book.title } : {}),
          ...(book.authors[0] ? { author: book.authors[0] } : {}),
        });
      })
      .catch((err) => {
        console.warn("[desktop-mirror] Failed to mirror imported book:", err);
      });
  }, []);

  const handleBookImportedForUpload = useCallback(
    (book: BookRecord, file: File) => {
      extractCoverRef.current(book, file);
      mirrorImportedBookToDesktop(book, file);
      if (driveConnected && driveAutoUploadEnabled && !hasGoogleDriveSource(book)) {
        void transfers.startUpload(book.publicId, file);
      }
    },
    [driveAutoUploadEnabled, driveConnected, mirrorImportedBookToDesktop, transfers],
  );

  const handleBookDeletedCleanup = useCallback((bookId: string) => {
    removeCoverRef.current(bookId);
    unmarkCatalogBookRef.current(bookId);
  }, []);

  const handleLocalStorageChanged = useCallback(() => {
    void refreshStorageStateRef.current();
  }, []);

  const library = useLibrary({
    api: libraryApi,
    fileStore,
    autoLoad: autoLoadLibrary,
    onBookImported: handleBookImportedForUpload,
    onBookDeleted: handleBookDeletedCleanup,
    onLocalStorageChanged: handleLocalStorageChanged,
  });
  useEffect(() => {
    upsertBookRef.current = library.upsertBook;
  }, [library.upsertBook]);

  // Refresh library when a sync cycle completes so books and Google Drive sources
  // added on other devices become visible immediately.
  const lastObservedSyncAtRef = useRef<string | null>(null);
  useEffect(() => {
    if (!autoLoadLibrary || !sync.lastSyncAt) {
      return;
    }
    if (lastObservedSyncAtRef.current === sync.lastSyncAt) {
      return;
    }
    lastObservedSyncAtRef.current = sync.lastSyncAt;
    void library.refresh(undefined, { silent: true });
  }, [autoLoadLibrary, library.refresh, sync.lastSyncAt]);

  const handleCatalogImported = useCallback(
    (importedBook: BookRecord, savedFile?: File) => {
      upsertBookRef.current(importedBook);
      void refreshStorageStateRef.current();
      if (savedFile) {
        extractCoverRef.current(importedBook, savedFile);
        mirrorImportedBookToDesktop(importedBook, savedFile);
      }
      if (
        savedFile &&
        driveConnected &&
        driveAutoUploadEnabled &&
        !hasGoogleDriveSource(importedBook)
      ) {
        void transfers.startUpload(importedBook.publicId, savedFile);
      }
    },
    [driveAutoUploadEnabled, driveConnected, mirrorImportedBookToDesktop, transfers],
  );

  const catalog = useCatalog({
    apiClient: fallbackCatalogApi,
    ...(persistentStore !== undefined ? { fileStore: persistentStore } : {}),
    autoLoadSuggestions: false,
    onImported: handleCatalogImported,
  });
  useEffect(() => {
    unmarkCatalogBookRef.current = catalog.unmarkLibraryBook;
  }, [catalog.unmarkLibraryBook]);

  const rawCatalogSuggestions =
    catalog.suggestions.length > 0 ? catalog.suggestions : initialCatalogSuggestions;
  const [libraryLoadStarted, setLibraryLoadStarted] = useState(false);
  useEffect(() => {
    if (library.loading && !libraryLoadStarted) {
      setLibraryLoadStarted(true);
    }
  }, [library.loading, libraryLoadStarted]);

  useEffect(() => {
    if (!pendingBookId || !onResolvePendingBook || missingBookId === pendingBookId) {
      return;
    }
    if (activeBook?.publicId === pendingBookId) {
      onResolvePendingBook(activeBook);
      return;
    }
    const candidates = library.books.length > 0 ? library.books : (initialBooks ?? []);
    const match = candidates.find((book) => book.publicId === pendingBookId);
    if (match) {
      onResolvePendingBook(match);
      return;
    }
    if (autoLoadLibrary && (!libraryLoadStarted || library.loading)) {
      return;
    }
    if (!autoLoadLibrary && !initialBooks) {
      return;
    }
    onResolvePendingBook(null);
  }, [
    activeBook,
    autoLoadLibrary,
    initialBooks,
    library.books,
    library.loading,
    libraryLoadStarted,
    missingBookId,
    onResolvePendingBook,
    pendingBookId,
  ]);

  const annotations = useAnnotations(annotationsApi, { autoLoad: autoLoadAnnotations });
  const [activeQuoteCard, setActiveQuoteCard] = useState<QuoteCardPayload | null>(null);
  const [pendingReaderAnchor, setPendingReaderAnchor] = useState<{
    readonly bookId: string;
    readonly anchor: ReaderAnchor;
  } | null>(null);
  const homeHighlights = useMemo(
    () => annotations.items.filter((item) => item.type === "highlight" && !item.deletedAt),
    [annotations.items],
  );
  const activity = useActivity(activityApi, { autoLoad: autoLoadActivity });
  const homeVocab = useVocabulary(vocabularyApi, {
    autoLoad: autoLoadVocabulary,
    limit: 100,
  });

  const lastHandledSyncVersionRef = useRef(0);
  useEffect(() => {
    const version = sync.remoteSyncVersion ?? 0;
    const changes = sync.lastRemoteChanges;
    if (version <= lastHandledSyncVersionRef.current || !changes) {
      return;
    }
    lastHandledSyncVersionRef.current = version;
    if (changes.annotations && autoLoadAnnotations) {
      void annotations.load();
    }
    if (changes.vocabulary && autoLoadVocabulary) {
      void homeVocab.refresh();
    }
    if (changes.library && autoLoadLibrary) {
      void library.refresh();
    }
    if (changes.activity && autoLoadActivity) {
      void activity.refresh();
    }
  }, [
    activity,
    annotations,
    autoLoadActivity,
    autoLoadAnnotations,
    autoLoadLibrary,
    autoLoadVocabulary,
    homeVocab,
    library,
    sync.lastRemoteChanges,
    sync.remoteSyncVersion,
  ]);

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [readerModeActive, setReaderModeActive] = useState(false);
  const isReaderModeFullBleed = activeBook !== null && readerModeActive;

  useEffect(() => {
    if (activeBook === null && readerModeActive) {
      setReaderModeActive(false);
    }
  }, [activeBook, readerModeActive]);

  const homeBooks = library.books.length > 0 ? library.books : (initialBooks ?? []);
  const bookTitlesById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const book of homeBooks) {
      map[book.publicId] = book.title;
    }
    return map;
  }, [homeBooks]);
  const bookAuthorsById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const book of homeBooks) {
      if (book.authors[0]) {
        map[book.publicId] = book.authors[0];
      }
    }
    return map;
  }, [homeBooks]);
  const libraryComplete =
    (autoLoadLibrary ? libraryLoadStarted && !library.loading : initialBooks !== undefined) &&
    !library.hasMoreBooks;
  const catalogSuggestions = useMemo(
    () =>
      reconcileCatalogBooksWithLibrary(rawCatalogSuggestions, homeBooks, {
        libraryComplete,
      }),
    [homeBooks, libraryComplete, rawCatalogSuggestions],
  );
  const catalogSearchResults = useMemo(
    () =>
      reconcileCatalogBooksWithLibrary(catalog.searchResults, homeBooks, {
        libraryComplete,
      }),
    [catalog.searchResults, homeBooks, libraryComplete],
  );
  const { bookProgressById, lastReadBook, lastReadProgress } = useProgressSync({
    accountId,
    books: homeBooks,
    activeTab,
    libraryApi,
    autoLoadLibrary,
  });

  // Discover, Home personalization, Private Reviews, Settings (lazy-loaded per active tab/book)
  const [taxonomy, setTaxonomy] = useState<readonly DiscoveryInterest[]>([]);
  const [selectedInterestIds, setSelectedInterestIds] = useState<readonly string[]>([]);
  const [suggestions] = useState<readonly DiscoverySuggestion[]>(initialSuggestions);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSaving, setDiscoverSaving] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);

  const [personalizedHome, setPersonalizedHome] = useState<boolean>(initialPersonalizedHome);
  const [privacyChecked, setPrivacyChecked] = useState(false);
  const [loadedPrivacy, setLoadedPrivacy] = useState<PrivacySettings | undefined>(undefined);
  const [loadedExportJobs, setLoadedExportJobs] = useState<readonly ExportJob[]>([]);
  const [loadedDeletionStatus, setLoadedDeletionStatus] = useState<DeletionStatusData | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);

  const [activeReview, setActiveReview] = useState<BookReview | null>(null);
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const wrappedSettingsApi: SettingsApiClient = useMemo(
    () => ({
      ...fallbackSettingsApi,
      async getPrivacySettings() {
        const privacy = await fallbackSettingsApi.getPrivacySettings();
        setPersonalizedHome(privacy.personalizedHome);
        setLoadedPrivacy(privacy);
        setPrivacyChecked(true);
        return privacy;
      },
      async updatePrivacySettings(patch) {
        const updated = await fallbackSettingsApi.updatePrivacySettings(patch);
        setPersonalizedHome(updated.personalizedHome);
        setLoadedPrivacy(updated);
        setPrivacyChecked(true);
        return updated;
      },
    }),
    [fallbackSettingsApi],
  );

  const refreshDiscover = useCallback(async () => {
    setDiscoverLoading(true);
    setDiscoverError(null);
    try {
      const interestsData = await fallbackDiscoverApi.getInterests();
      setTaxonomy(interestsData.taxonomy);
      setSelectedInterestIds(interestsData.selectedInterestIds);
      const topics =
        interestsData.selectedInterestIds.length > 0
          ? interestsData.selectedInterestIds.join(",")
          : undefined;
      await catalog.loadSuggestions(topics ? { topics } : undefined);
      setDiscoverLoaded(true);
    } catch (err) {
      setDiscoverError(
        err instanceof Error ? err.message : "Couldn't load book suggestions. Please try again.",
      );
    } finally {
      setDiscoverLoading(false);
    }
  }, [catalog.loadSuggestions, fallbackDiscoverApi]);

  const handleSaveInterests = useCallback(
    (interestIds: string[]) => {
      setDiscoverSaving(true);
      setDiscoverError(null);
      void fallbackDiscoverApi
        .updateInterests(interestIds)
        .then(async (updated) => {
          setTaxonomy(updated.taxonomy);
          setSelectedInterestIds(updated.selectedInterestIds);
          const topics =
            updated.selectedInterestIds.length > 0
              ? updated.selectedInterestIds.join(",")
              : undefined;
          await catalog.loadSuggestions(topics ? { topics } : undefined);
        })
        .catch((err) => {
          setDiscoverError(
            err instanceof Error ? err.message : "Couldn't save your interests. Please try again.",
          );
        })
        .finally(() => {
          setDiscoverSaving(false);
        });
    },
    [catalog.loadSuggestions, fallbackDiscoverApi],
  );

  const refreshSettings = useCallback(async () => {
    setSettingsError(null);
    try {
      const [privacy, jobs, deletion] = await Promise.all([
        fallbackSettingsApi.getPrivacySettings(),
        fallbackSettingsApi.listExportJobs(),
        fallbackSettingsApi.getDeletionStatus(),
      ]);
      setLoadedPrivacy(privacy);
      setPersonalizedHome(privacy.personalizedHome);
      setPrivacyChecked(true);
      setLoadedExportJobs(jobs);
      setLoadedDeletionStatus(deletion);
      setSettingsLoaded(true);
    } catch (err) {
      setSettingsError(
        err instanceof Error ? err.message : "Couldn't load your settings. Please try again.",
      );
      setSettingsLoaded(true);
    }
  }, [fallbackSettingsApi]);

  const phase7Plan = resolvePhase7AutoLoadPlan({
    activeTab,
    autoLoadPhase7,
    privacyChecked,
    personalizedHome,
    discoverLoaded,
    settingsLoaded,
  });

  useEffect(() => {
    if (!phase7Plan.loadPrivacyOnly) {
      return;
    }
    let cancelled = false;
    void fallbackSettingsApi
      .getPrivacySettings()
      .then((privacy) => {
        if (cancelled) {
          return;
        }
        setLoadedPrivacy(privacy);
        setPersonalizedHome(privacy.personalizedHome);
      })
      .catch(() => {
        // Keep initialPersonalizedHome fallback on transient settings errors.
      })
      .finally(() => {
        if (!cancelled) {
          setPrivacyChecked(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fallbackSettingsApi, phase7Plan.loadPrivacyOnly]);

  useEffect(() => {
    if (phase7Plan.loadDiscover) {
      void refreshDiscover();
    }
  }, [phase7Plan.loadDiscover, refreshDiscover]);

  useEffect(() => {
    if (phase7Plan.loadSettings) {
      void refreshSettings();
    }
  }, [phase7Plan.loadSettings, refreshSettings]);

  const libraryReady = useLoaderSettled(autoLoadLibrary, library.loading);
  const workspaceReadyRef = useRef(false);
  const initialReadinessSettled =
    activeTab === "home" || activeTab === "library" ? libraryReady : true;

  useEffect(() => {
    if (initialReadinessSettled && !workspaceReadyRef.current) {
      workspaceReadyRef.current = true;
      onReadinessChange?.(true);
    }
  }, [initialReadinessSettled, onReadinessChange]);

  const handleLoadReview = useCallback(
    (bookId: string) => {
      setReviewError(null);
      void fallbackReviewsApi
        .getBookReview(bookId)
        .then((loaded) => {
          setActiveReview(loaded);
        })
        .catch((err) => {
          setActiveReview(null);
          setReviewError(
            err instanceof Error ? err.message : "Couldn't load your review. Please try again.",
          );
        });
    },
    [fallbackReviewsApi],
  );

  const activeBookId = activeBook?.publicId ?? null;
  useEffect(() => {
    if (!activeBookId || !autoLoadPhase7) {
      setActiveReview(null);
      setReviewError(null);
      return;
    }
    let cancelled = false;
    setReviewError(null);
    void fallbackReviewsApi
      .getBookReview(activeBookId)
      .then((loaded) => {
        if (!cancelled) {
          setActiveReview(loaded);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setActiveReview(null);
          setReviewError(
            err instanceof Error ? err.message : "Couldn't load your review. Please try again.",
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeBookId, autoLoadPhase7, fallbackReviewsApi]);

  const handleSaveReview = useCallback(
    (bookId: string, input: UpsertBookReviewRequest) => {
      setReviewSaving(true);
      setReviewError(null);
      void fallbackReviewsApi
        .upsertBookReview(bookId, input)
        .then((saved) => {
          setActiveReview(saved);
        })
        .catch((err) => {
          setReviewError(
            err instanceof Error ? err.message : "Couldn't save your review. Please try again.",
          );
        })
        .finally(() => {
          setReviewSaving(false);
        });
    },
    [fallbackReviewsApi],
  );

  const {
    quota,
    persisted,
    binaryMetaById,
    storageEntries,
    storageError,
    refreshStorageState,
    runOfflineRetentionCleanup,
    handleRequestPersist,
    handleClearCachedFile,
    handleReselectFile,
  } = useOfflineRetention({
    fileStore,
    books: homeBooks,
    activeBook,
    activeTransferIds: transfers.activeTransferIds,
    retentionDays: effectiveRetentionDays,
    autoLoadLibrary,
    autoLoadSync,
    libraryReady,
    activeTab,
    onAttachFileForBook: (publicId, file) => {
      void library.attachFileForBook(publicId, file);
    },
  });
  useEffect(() => {
    refreshStorageStateRef.current = refreshStorageState;
  }, [refreshStorageState]);

  const bookCovers = useBookCovers({
    accountId,
    books: homeBooks,
    fileStore,
    binaryMetaById,
    enabled: autoLoadLibrary,
    allowRemoteLookup: autoLoadLibrary,
  });
  useEffect(() => {
    extractCoverRef.current = (book, file) => {
      void bookCovers.extractCoverForBook(book, file);
    };
    removeCoverRef.current = (bookId) => {
      void bookCovers.removeCover(bookId);
    };
  }, [bookCovers]);

  const handleDownloadFromDriveForReader = useCallback(
    async (
      book: BookRecord,
      signal: AbortSignal,
      onProgress: (p: {
        loadedBytes: number;
        totalBytes: number | null;
        fraction: number | null;
      }) => void,
    ): Promise<File | null> => {
      if (!isPersistentFileStore(fileStore)) {
        return null;
      }
      const fileName =
        book.originalFileName && book.originalFileName.trim().length > 0
          ? book.originalFileName
          : `${book.publicId}.${book.format}`;
      await downloadDriveBook({
        driveApi: fallbackDriveApi,
        fileStore,
        bookId: book.publicId,
        fileName,
        ...(book.contentFingerprint !== undefined
          ? { expectedSha256: book.contentFingerprint }
          : {}),
        signal,
        onProgress,
      });
      await refreshStorageState();
      const downloaded = (await fileStore.getFileAsync(book.publicId)) ?? null;
      if (downloaded) {
        extractCoverRef.current(book, downloaded);
      }
      return downloaded;
    },
    [fallbackDriveApi, fileStore, refreshStorageState],
  );

  const handleBookOpenedInReader = useCallback(
    (book: BookRecord) => {
      void refreshStorageState();
      if (book.status === "want_to_read") {
        void libraryApi
          .updateBook(book.publicId, { status: "reading" })
          .then((updated) => {
            library.upsertBook(updated);
          })
          .catch((err) => {
            console.warn("[library] Failed to mark book as reading:", err);
          });
      }
    },
    [library, libraryApi, refreshStorageState],
  );

  const handleJumpToAnnotation = useCallback(
    (annotation: AnnotationRecord) => {
      const target = homeBooks.find((b) => b.publicId === annotation.bookId);
      if (target) {
        setPendingReaderAnchor({
          bookId: target.publicId,
          anchor: {
            format: target.format,
            version: 1,
            payload:
              annotation.location.kind === "pdf" && annotation.location.rects !== undefined
                ? {
                    ...annotation.location,
                    rects: annotation.location.rects.map(
                      (r) => [r.x, r.y, r.x + r.width, r.y + r.height] as const,
                    ),
                  }
                : (annotation.location as ReaderAnchor["payload"]),
          },
        });
        onOpenBook(target);
      } else {
        navigateToRouteState({
          kind: "app",
          tab: "library",
          bookId: annotation.bookId,
        });
      }
    },
    [homeBooks, onOpenBook],
  );

  const handleOpenVocabularyFromSearch = useCallback(
    (_entry: VocabularyEntry) => {
      onSelectTab("vocabulary");
    },
    [onSelectTab],
  );

  const handleUploadBookToDrive = useCallback(
    (book: BookRecord) => {
      if (!driveConnected || hasGoogleDriveSource(book)) {
        return;
      }
      const readFile = isPersistentFileStore(fileStore)
        ? fileStore.getFileAsync(book.publicId)
        : Promise.resolve(fileStore.get(book.publicId) ?? null);
      void readFile
        .then((file) => {
          if (file) {
            void transfers.startUpload(book.publicId, file);
          }
        })
        .catch((err: unknown) => {
          console.warn("[transfers] Failed to read local file for Drive upload:", err);
        });
    },
    [driveConnected, fileStore, transfers],
  );

  const handleOpenMobileNav = useCallback(() => {
    setMobileNavOpen(true);
  }, []);

  const handleCloseBookFromReader = useCallback(() => {
    setReaderModeActive(false);
    setPendingReaderAnchor(null);
    onCloseBook();
  }, [onCloseBook]);

  const handleDismissMissing = useCallback(() => {
    if (onDismissMissingBook) {
      onDismissMissingBook();
    } else {
      onSelectTab("library");
    }
  }, [onDismissMissingBook, onSelectTab]);

  const handleConnectDriveTab = useCallback(() => {
    onSelectTab("drive");
  }, [onSelectTab]);

  const handleGoHomeTab = useCallback(() => {
    onSelectTab("home");
  }, [onSelectTab]);

  const handleGoDiscoverTab = useCallback(() => {
    onSelectTab("discover");
  }, [onSelectTab]);

  const isReading = activeBook !== null;
  const hasThemeHandler = props.onThemeChange !== undefined;

  const globalContextMenuItems = useMemo<ContextMenuItemDef[]>(() => {
    const items: ContextMenuItemDef[] = [
      ...buildNavHistoryMenuItems({
        idPrefix: "global",
        onSearch: triggerGlobalSearch,
      }),
      { kind: "separator", id: "global-nav-separator" },
      {
        kind: "submenu",
        id: "global-go-to",
        label: "Go to",
        icon: <Compass className="size-4" strokeWidth={1.75} />,
        items: [
          {
            kind: "action",
            id: "global-go-home",
            label: "Home",
            icon: <Home className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "home" && !isReading,
            onSelect: () => onSelectTab("home"),
          },
          {
            kind: "action",
            id: "global-go-library",
            label: "Library",
            icon: <Library className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "library" && !isReading,
            onSelect: () => onSelectTab("library"),
          },
          {
            kind: "action",
            id: "global-go-annotations",
            label: "Annotations",
            icon: <Highlighter className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "annotations" && !isReading,
            onSelect: () => onSelectTab("annotations"),
          },
          {
            kind: "action",
            id: "global-go-vocabulary",
            label: "Vocabulary",
            icon: <BookA className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "vocabulary" && !isReading,
            onSelect: () => onSelectTab("vocabulary"),
          },
          {
            kind: "action",
            id: "global-go-progress",
            label: "Progress",
            icon: <BarChart3 className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "progress" && !isReading,
            onSelect: () => onSelectTab("progress"),
          },
          {
            kind: "action",
            id: "global-go-discover",
            label: "Discover",
            icon: <Compass className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "discover" && !isReading,
            onSelect: () => onSelectTab("discover"),
          },
          {
            kind: "action",
            id: "global-go-drive",
            label: "Drive",
            icon: <Cloud className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "drive" && !isReading,
            onSelect: () => onSelectTab("drive"),
          },
          {
            kind: "action",
            id: "global-go-settings",
            label: "Settings",
            icon: <Settings className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "settings" && !isReading,
            onSelect: () => onSelectTab("settings"),
          },
        ],
      },
    ];

    if (hasThemeHandler) {
      items.push(
        buildThemeMenuItem({
          idPrefix: "global",
          theme,
          disabled: accountBusy,
          onThemeChange,
        }),
      );
    }

    if (sync?.syncNow) {
      items.push({
        kind: "action",
        id: "global-sync-now",
        label: "Sync now",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        disabled: sync.status === "syncing",
        onSelect: () => {
          void sync.syncNow();
        },
      });
    }

    return items;
  }, [accountBusy, activeTab, hasThemeHandler, isReading, onSelectTab, onThemeChange, sync, theme]);

  useRegisterWorkspaceContextMenuItems(globalContextMenuItems);
  const hasRootContextMenuRegistrar = useContext(WorkspaceContextMenuRegistrarContext) !== null;

  const initialAnchorForActiveBook =
    activeBook && pendingReaderAnchor?.bookId === activeBook.publicId
      ? pendingReaderAnchor.anchor
      : undefined;

  const viewKey = activeBook
    ? `book:${activeBook.publicId}`
    : missingBookId
      ? `missing:${missingBookId}`
      : `tab:${activeTab}`;

  const content = (
    <>
      <div
        className={
          isReading
            ? "flex h-[var(--app-viewport-h,100dvh)] w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
            : "flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] text-[var(--foreground)]"
        }
      >
        {!isReaderModeFullBleed && (
          <MemoWorkspaceTopNav
            user={user}
            theme={theme}
            accountBusy={accountBusy}
            syncing={sync.status === "syncing"}
            libraryApi={libraryApi}
            vocabularyApi={vocabularyApi}
            annotationsApi={annotationsApi}
            onOpenMobileNav={handleOpenMobileNav}
            onSelectTab={onSelectTab}
            onOpenBook={onOpenBook}
            onOpenVocabularyEntry={handleOpenVocabularyFromSearch}
            onOpenAnnotation={handleJumpToAnnotation}
            onThemeChange={onThemeChange}
            onSignOut={onSignOut}
          />
        )}

        {!isReaderModeFullBleed && (
          <Sheet open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
            <SheetContent side="left">
              <SheetHeader>
                <SheetTitle>Lector</SheetTitle>
              </SheetHeader>
              <div className="flex-1 overflow-y-auto">
                <SidebarNavContent
                  activeTab={activeTab}
                  hasActiveBook={activeBook !== null}
                  onSelectTab={onSelectTab}
                  onNavigateComplete={() => setMobileNavOpen(false)}
                />
              </div>
            </SheetContent>
          </Sheet>
        )}

        <div
          className={
            isReading ? "flex min-h-0 flex-1 min-w-0 overflow-hidden" : "flex flex-1 min-w-0"
          }
        >
          {!isReaderModeFullBleed && (
            <MemoWorkspaceSidebar
              activeTab={activeTab}
              hasActiveBook={activeBook !== null}
              onSelectTab={onSelectTab}
            />
          )}
          <main
            className={
              isReaderModeFullBleed
                ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden box-border p-0"
                : isReading
                  ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden box-border p-0 md:px-5 md:py-4"
                  : "flex min-w-0 flex-1 flex-col box-border px-3 py-3 sm:px-6 sm:py-6 lg:px-[52px] lg:py-10"
            }
          >
            <ConflictResolutionPanel
              conflicts={sync.conflicts}
              busy={sync.busy}
              onResolve={(conflictId, choice, expectedServerRevision, mergedPayload) => {
                void sync.resolveConflict(
                  conflictId,
                  choice,
                  expectedServerRevision,
                  mergedPayload,
                );
              }}
            />

            <ErrorBoundary resetKey={viewKey} onGoHome={handleGoHomeTab}>
              <AnimatePresence mode="wait">
                <motion.div
                  key={viewKey}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className={isReading ? "flex min-h-0 flex-1 flex-col" : "flex flex-1 flex-col"}
                >
                  {activeBook ? (
                    <LazyBoundary label="Opening book…">
                      <LazyReaderShell
                        book={activeBook}
                        accountId={accountId}
                        api={libraryApi}
                        fileStore={fileStore}
                        coverUrl={bookCovers.coversById[activeBook.publicId] ?? null}
                        {...(initialAnchorForActiveBook !== undefined
                          ? { initialAnchor: initialAnchorForActiveBook }
                          : {})}
                        onBack={handleCloseBookFromReader}
                        onReaderModeChange={setReaderModeActive}
                        driveConnected={driveConnected}
                        driveLoading={driveLoading}
                        driveError={driveError}
                        onRetryDrive={handleRetryDrive}
                        onDownloadFromDrive={handleDownloadFromDriveForReader}
                        onBookOpened={handleBookOpenedInReader}
                        onFileAttached={handleBookImportedForUpload}
                        onConnectDrive={handleConnectDriveTab}
                        annotationsApi={annotationsApi}
                        vocabularyApi={vocabularyApi}
                        {...(trackReadingActivity
                          ? {
                              activityApi,
                              onActivityFlushed: () => void activity.refresh(),
                            }
                          : {})}
                        autoLoadAnnotations={autoLoadAnnotations}
                        onRequestAi={(draft, options) => void ai.requestWithConsent(draft, options)}
                        ai={ai}
                        aiBusy={ai.loading}
                        {...(ai.result?.task === "define"
                          ? { defaultAiDefinition: ai.result.outputText }
                          : {})}
                        review={activeReview}
                        reviewSaving={reviewSaving}
                        reviewError={reviewError}
                        onLoadReview={handleLoadReview}
                        onSaveReview={handleSaveReview}
                        remoteProgressMetric={user?.preferences.progressMetric}
                        remoteReadingSpeedWpm={user?.preferences.readingSpeedWpm}
                        onSyncUserReadingPreferences={onSyncUserReadingPreferences}
                        onShareQuote={setActiveQuoteCard}
                      />
                    </LazyBoundary>
                  ) : missingBookId ? (
                    <LazyBoundary label="Loading…">
                      <LazyBookNotFoundView
                        bookId={missingBookId}
                        onBackToLibrary={handleDismissMissing}
                        onDiscover={handleGoDiscoverTab}
                        onGoHome={handleGoHomeTab}
                      />
                    </LazyBoundary>
                  ) : activeTab === "home" ? (
                    <HomeView
                      books={homeBooks}
                      booksHasMore={library.hasMoreBooks}
                      lastReadBook={lastReadBook}
                      lastReadProgress={lastReadProgress}
                      bookProgressById={bookProgressById}
                      coversById={bookCovers.coversById}
                      summary={activity.summary}
                      goals={activity.goals}
                      vocabEntries={homeVocab.entries}
                      vocabHasMore={homeVocab.nextCursor !== null}
                      highlights={homeHighlights}
                      bookTitlesById={bookTitlesById}
                      bookAuthorsById={bookAuthorsById}
                      suggestions={suggestions}
                      catalogSuggestions={catalogSuggestions}
                      loadingBooks={autoLoadLibrary && library.loading}
                      loadingSuggestions={discoverLoading || catalog.loadingSuggestions}
                      booksError={library.errorMessage}
                      suggestionsError={discoverError ?? catalog.suggestionsError}
                      importingCatalogId={catalog.importingId}
                      personalizedHome={personalizedHome}
                      userName={user?.displayName ?? null}
                      quoteAutoLoad={autoLoadLibrary}
                      onOpenBook={onOpenBook}
                      onNavigate={onSelectTab}
                      onOpenHighlight={handleJumpToAnnotation}
                      onShareQuote={setActiveQuoteCard}
                      onAddCatalogBook={(book, preferredFormat) => {
                        void catalog.addToLibrary(book, preferredFormat);
                      }}
                    />
                  ) : activeTab === "library" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LibraryView
                        api={libraryApi}
                        fileStore={fileStore}
                        library={library}
                        bookProgressById={bookProgressById}
                        coversById={bookCovers.coversById}
                        binaryMetaById={binaryMetaById}
                        transfersByBookId={transfers.transfersByBookId}
                        driveConnected={driveConnected}
                        driveLoading={driveLoading}
                        driveError={driveError}
                        onRetryDrive={handleRetryDrive}
                        onUploadBook={handleUploadBookToDrive}
                        onRetryUpload={(bookId) => void transfers.retryUpload(bookId)}
                        onCancelTransfer={(bookId) => transfers.cancel(bookId)}
                        onBackUpLocalBooks={() => void transfers.backUpLocalBooks(library.books)}
                        onOpenBook={onOpenBook}
                        autoLoad={autoLoadLibrary}
                      />
                    </div>
                  ) : activeTab === "annotations" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LazyBoundary label="Loading annotations…">
                        <LazyAnnotationsReviewView
                          annotations={annotations}
                          books={homeBooks}
                          onShareQuote={setActiveQuoteCard}
                          onJumpToAnchor={handleJumpToAnnotation}
                        />
                      </LazyBoundary>
                    </div>
                  ) : activeTab === "vocabulary" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LazyBoundary label="Loading vocabulary…">
                        <LazyVocabularyView api={vocabularyApi} autoLoad={autoLoadVocabulary} />
                      </LazyBoundary>
                    </div>
                  ) : activeTab === "drive" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LazyBoundary label="Loading Google Drive…">
                        <LazyDrivePanel
                          drive={drive}
                          driveLoading={driveLoading}
                          books={homeBooks}
                          onOpenBook={onOpenBook}
                          onBookImported={() => void library.refresh()}
                          onBackUpLocalBooks={() => void transfers.backUpLocalBooks(library.books)}
                          onBookDownloaded={(book) => {
                            void refreshStorageState();
                            onOpenBook(book);
                          }}
                        />
                      </LazyBoundary>
                    </div>
                  ) : activeTab === "discover" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LazyBoundary label="Loading Discover…">
                        <LazyDiscoverView
                          taxonomy={taxonomy}
                          selectedInterestIds={selectedInterestIds}
                          suggestions={suggestions}
                          catalogSuggestions={catalogSuggestions}
                          catalogSearchResults={catalogSearchResults}
                          sourcesStatus={catalog.sourcesStatus}
                          loading={discoverLoading}
                          loadingCatalog={discoverLoading || catalog.loadingSuggestions}
                          loadingCatalogSearch={catalog.loadingSearch}
                          importingCatalogId={catalog.importingId}
                          catalogError={catalog.error}
                          saving={discoverSaving}
                          error={discoverError}
                          onSaveInterests={handleSaveInterests}
                          onRefreshSuggestions={() => void refreshDiscover()}
                          onLoadCatalogSuggestions={(filter) =>
                            void catalog.loadSuggestions(filter)
                          }
                          onSearchCatalog={(query) => void catalog.search(query)}
                          onAddCatalogBook={(book, preferredFormat) => {
                            void catalog.addToLibrary(book, preferredFormat);
                          }}
                        />
                      </LazyBoundary>
                    </div>
                  ) : activeTab === "settings" ? (
                    <div className="mx-auto w-full max-w-[1200px]">
                      <LazyBoundary label="Loading settings…">
                        <LazySettingsView
                          api={wrappedSettingsApi}
                          {...(loadedPrivacy !== undefined
                            ? { initialPrivacy: loadedPrivacy }
                            : {})}
                          initialExportJobs={loadedExportJobs}
                          initialDeletionStatus={loadedDeletionStatus}
                          loadError={settingsError}
                          onRetryLoad={() => void refreshSettings()}
                          {...(onClearLocalData ? { onClearLocalData } : {})}
                          {...(onAccountDeleted ? { onAccountDeleted } : {})}
                          offlineRetentionDays={effectiveRetentionDays}
                          offlineRetentionSaving={offlineRetentionSaving}
                          offlineRetentionError={offlineRetentionError}
                          {...(onSaveOfflineRetentionDays ? { onSaveOfflineRetentionDays } : {})}
                          driveConnected={driveConnected}
                          driveAutoUpload={driveAutoUploadEnabled}
                          driveAutoUploadSaving={driveAutoUploadSaving}
                          driveAutoUploadError={driveAutoUploadError}
                          {...(onDriveAutoUploadChange ? { onDriveAutoUploadChange } : {})}
                        />
                      </LazyBoundary>
                    </div>
                  ) : activeTab === "progress" ? (
                    <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 sm:gap-8">
                      <LazyBoundary label="Loading progress…">
                        <LazyActivityView
                          api={activityApi}
                          activity={activity}
                          autoLoad={autoLoadActivity}
                          accountId={accountId}
                          globalReadingSpeedWpm={user?.preferences.readingSpeedWpm ?? null}
                          books={homeBooks}
                          coversById={bookCovers.coversById}
                          timeZone={activity.goals?.timezone}
                          onOpenBook={onOpenBook}
                        />
                        <LazyGoalsEditor
                          goals={activity.goals}
                          saving={activity.savingGoals}
                          errorMessage={activity.errorMessage}
                          onSave={activity.saveGoals}
                        />
                        {storageError && (
                          <p
                            role="alert"
                            className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] text-[var(--destructive)]"
                          >
                            {storageError}
                          </p>
                        )}
                        <LazyOfflineStoragePanel
                          quota={quota}
                          persisted={persisted}
                          entries={storageEntries}
                          retentionDays={effectiveRetentionDays}
                          onRunCleanup={() => void runOfflineRetentionCleanup()}
                          onRequestPersist={handleRequestPersist}
                          onClearCachedFile={handleClearCachedFile}
                          onReselectFile={handleReselectFile}
                        />
                      </LazyBoundary>
                    </div>
                  ) : null}
                </motion.div>
              </AnimatePresence>
            </ErrorBoundary>
          </main>
        </div>
      </div>
      {activeQuoteCard !== null && (
        <LazyBoundary label="Preparing quote card…" fullViewport={false}>
          <LazyQuoteCardModal
            open
            payload={activeQuoteCard}
            onOpenChange={(open) => {
              if (!open) {
                setActiveQuoteCard(null);
              }
            }}
          />
        </LazyBoundary>
      )}
    </>
  );

  // Under AppRoot, single root providers live in AppRoot; wrap only when mounted standalone.
  if (hasRootContextMenuRegistrar) {
    return content;
  }
  return (
    <ContextMenuProvider globalItems={globalContextMenuItems}>
      <TooltipProvider>{content}</TooltipProvider>
    </ContextMenuProvider>
  );
}
