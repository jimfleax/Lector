import type {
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
} from "@lector/contracts";
import type { LocalAiCache } from "@lector/platform-web";
import { AppShell } from "@lector/ui";
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookA,
  Cloud,
  Compass,
  FileText,
  Highlighter,
  Home,
  Library,
  Monitor,
  Moon,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Sun,
} from "lucide-react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRoute } from "./AppLink.js";
import { SplashLoadingBar, SplashScreen, useLoaderSettled } from "./SplashScreen.js";
import { ActivityView } from "./activity/ActivityView.js";
import { GoalsEditor } from "./activity/GoalsEditor.js";
import type { ActivityApiClient } from "./activity/api.js";
import { useActivity } from "./activity/useActivity.js";
import { type AiApiClient, createAiApiClient } from "./ai/api.js";
import { type UseAiResult, useAi } from "./ai/useAi.js";
import { AnnotationsReviewView } from "./annotations/AnnotationsReviewView.js";
import { QuoteCardModal } from "./annotations/QuoteCardModal.js";
import type { QuoteCardPayload } from "./annotations/quote-card-renderer.js";
import type { AnnotationsApiClient } from "./annotations/api.js";
import { useAnnotations } from "./annotations/useAnnotations.js";
import { AuthPanel, type AuthView } from "./auth/AuthPanel.js";
import { DesktopAuthHandoffPage } from "./auth/DesktopAuthHandoffPage.js";
import { ReadingVideoPanel } from "./auth/ReadingVideoPanel.js";
import { type CatalogApiClient, createCatalogApiClient } from "./catalog/catalog-api.js";
import { reconcileCatalogBooksWithLibrary, useCatalog } from "./catalog/useCatalog.js";
import { ErrorBoundary } from "./components/ErrorBoundary.js";
import { type ContextMenuItemDef, ContextMenuProvider } from "./components/ui/context-menu.js";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./components/ui/sheet.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import { DiscoverView } from "./discover/DiscoverView.js";
import { type DiscoverApiClient, createDiscoverApiClient } from "./discover/discover-api.js";
import { DriveConnectStep } from "./drive/DriveConnectStep.js";
import { DriveOnboardingPage } from "./drive/DriveOnboardingPage.js";
import { DrivePanel } from "./drive/DrivePanel.js";
import { type DriveApiClient, createDriveApiClient } from "./drive/api.js";
import { clearDriveAccessHint, readDriveAccessHint } from "./drive/drive-access-hint.js";
import { downloadDriveBook } from "./drive/drive-downloader.js";
import { type DrivePickerLoader, createDrivePickerLoader } from "./drive/picker-loader.js";
import { type UseDriveState, useDrive } from "./drive/useDrive.js";
import { getWebEnv } from "./env.js";
import { BookNotFoundView, ErrorPageView } from "./errors/index.js";
import { HomeView } from "./home/HomeView.js";
import { PrivacyPolicyView } from "./legal/PrivacyPolicyView.js";
import { TermsOfServiceView } from "./legal/TermsOfServiceView.js";
import { LibraryView } from "./library/LibraryView.js";
import type { LibraryApiClient } from "./library/api.js";
import {
  createDesktopPersistentFileStore,
  getDesktopFileStoreBridge,
} from "./library/desktop-persistent-file-store.js";
import type { PersistentFileStore } from "./library/persistent-file-store.js";
import type { SessionFileStore } from "./library/session-file-store.js";
import { deleteAccountCoverCache } from "./library/cover-store.js";
import { useBookCovers } from "./library/useBookCovers.js";
import {
  hasGoogleDriveSource,
  isPersistentFileStore,
  useBookTransfers,
} from "./library/useBookTransfers.js";
import { useLibrary } from "./library/useLibrary.js";
import { ReaderShell } from "./reader/ReaderShell.js";
import { PwaBanners } from "./pwa/PwaBanners.js";
import { clearAccountLocalProgress } from "./reader/progress-store.js";
import { type ReviewsApiClient, createReviewsApiClient } from "./reviews/reviews-api.js";
import { type AppTab, type LegalRoute, navigateBack, navigateToRouteState } from "./router.js";
import { SettingsView } from "./settings/SettingsView.js";
import { type SettingsApiClient, createSettingsApiClient } from "./settings/settings-api.js";
import { SidebarNavContent, WorkspaceSidebar } from "./shell/WorkspaceSidebar.js";
import { WorkspaceTopNav } from "./shell/WorkspaceTopNav.js";
import { ConflictResolutionPanel } from "./sync/ConflictResolutionPanel.js";
import { LogoutWarningDialog } from "./sync/LogoutWarningDialog.js";
import { OfflineStoragePanel } from "./sync/OfflineStoragePanel.js";
import { type SyncApiClient, createSyncApiClient } from "./sync/api.js";
import { createOfflineActivityApi } from "./sync/offline-activity-api.js";
import { createOfflineAdapter } from "./sync/offline-adapter.js";
import { createOfflineLibraryApi } from "./sync/offline-library-api.js";
import {
  createOfflineAnnotationsApi,
  createOfflineVocabularyApi,
} from "./sync/offline-mutations.js";
import { type UseSyncResult, runLogoutGate, useSync } from "./sync/useSync.js";
import { useThemePreference } from "./theme/useThemePreference.js";
import { VocabularyView } from "./vocabulary/VocabularyView.js";
import type { VocabularyApiClient } from "./vocabulary/api.js";
import { useVocabulary } from "./vocabulary/useVocabulary.js";
import { AppServicesProvider, useAppServices } from "./workspace/AppServicesContext.js";
import { useAccountStorage } from "./workspace/useAccountStorage.js";
import type { DesktopSessionStatus } from "./desktop-bridge.js";
import { useDesktopBridge } from "./workspace/useDesktopBridge.js";
import { useDriveOAuthCallback } from "./workspace/useDriveOAuthCallback.js";
import { useOfflineRetention } from "./workspace/useOfflineRetention.js";
import { useProgressSync } from "./workspace/useProgressSync.js";

export type { AppTab };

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

  const fallbackSyncApi = useMemo(
    () => syncApi ?? createSyncApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [syncApi],
  );
  const internalSync = useSync({
    api: fallbackSyncApi,
    accountId,
    autoLoadSync: externalSync ? false : autoLoadSync,
  });
  const sync = externalSync ?? internalSync;

  const fallbackDriveApi = useMemo(
    () => driveApi ?? createDriveApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [driveApi],
  );
  const fallbackDrivePickerLoader = useMemo(
    () => drivePickerLoader ?? createDrivePickerLoader({ apiKey: getWebEnv().googlePickerApiKey }),
    [drivePickerLoader],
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
    () => aiApi ?? createAiApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [aiApi],
  );
  const fallbackDiscoverApi = useMemo(
    () => discoverApi ?? createDiscoverApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [discoverApi],
  );
  const fallbackCatalogApi = useMemo(
    () => catalogApi ?? createCatalogApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [catalogApi],
  );
  const fallbackReviewsApi = useMemo(
    () => reviewsApi ?? createReviewsApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [reviewsApi],
  );
  const fallbackSettingsApi = useMemo(
    () => settingsApi ?? createSettingsApiClient({ baseUrl: getWebEnv().apiBaseUrl }),
    [settingsApi],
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
    propRetentionDays ??
    (user?.preferences.offlineRetentionDays === 3 ||
    user?.preferences.offlineRetentionDays === 7 ||
    user?.preferences.offlineRetentionDays === 14 ||
    user?.preferences.offlineRetentionDays === 30
      ? user.preferences.offlineRetentionDays
      : 3);

  const refreshStorageStateRef = useRef<() => Promise<void>>(async () => {});
  const upsertBookRef = useRef<(book: BookRecord) => void>(() => {});
  const extractCoverRef = useRef<(book: BookRecord, file: File) => void>(() => {});
  const removeCoverRef = useRef<(bookId: string) => void>(() => {});

  const transfers = useBookTransfers({
    driveApi: fallbackDriveApi,
    fileStore,
    driveConnected,
    onUploadComplete: (result) => {
      upsertBookRef.current(result.book);
    },
  });

  const driveAutoUploadEnabled = propDriveAutoUpload ?? user?.preferences.driveAutoUpload !== false;

  const mirrorImportedBookToDesktop = useCallback((book: BookRecord, file: File) => {
    if (typeof window === "undefined") {
      return;
    }
    const desktopCandidate = (window as { lectorDesktop?: unknown }).lectorDesktop;
    if (typeof desktopCandidate !== "object" || desktopCandidate === null) {
      return;
    }
    const importBookBytes = (desktopCandidate as { importBookBytes?: unknown }).importBookBytes;
    if (typeof importBookBytes !== "function") {
      return;
    }
    void file
      .arrayBuffer()
      .then((buffer) => {
        const bytes = new Uint8Array(buffer);
        let binary = "";
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
          binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
        }
        const contentBase64 = btoa(binary);
        const originalFilename =
          book.originalFileName && book.originalFileName.trim().length > 0
            ? book.originalFileName
            : file.name || `${book.publicId}.${book.format}`;
        return (importBookBytes as (input: Record<string, unknown>) => Promise<unknown>)({
          originalFilename,
          contentBase64,
          ...(book.title ? { title: book.title } : {}),
          ...(book.authors[0] ? { author: book.authors[0] } : {}),
        });
      })
      .catch(() => {
        // Best-effort local desktop mirror; never block normal import flow.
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

  const unmarkCatalogBookRef = useRef<(bookId: string) => void>(() => {});
  const handleBookDeletedCleanup = useCallback((bookId: string) => {
    removeCoverRef.current(bookId);
    unmarkCatalogBookRef.current(bookId);
  }, []);

  const library = useLibrary({
    api: libraryApi,
    fileStore,
    autoLoad: autoLoadLibrary,
    onBookImported: handleBookImportedForUpload,
    onBookDeleted: handleBookDeletedCleanup,
    onLocalStorageChanged: () => {
      void refreshStorageStateRef.current();
    },
  });
  upsertBookRef.current = library.upsertBook;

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

  const catalog = useCatalog({
    apiClient: fallbackCatalogApi,
    ...(persistentStore !== undefined ? { fileStore: persistentStore } : {}),
    autoLoadSuggestions: false,
    onImported: (importedBook, savedFile) => {
      library.upsertBook(importedBook);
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
  });
  unmarkCatalogBookRef.current = catalog.unmarkLibraryBook;
  const rawCatalogSuggestions =
    catalog.suggestions.length > 0 ? catalog.suggestions : initialCatalogSuggestions;
  const libraryLoadStartedRef = useRef(false);
  useEffect(() => {
    if (library.loading) {
      libraryLoadStartedRef.current = true;
    }
  }, [library.loading]);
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
    if (autoLoadLibrary && (!libraryLoadStartedRef.current || library.loading)) {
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
    missingBookId,
    onResolvePendingBook,
    pendingBookId,
  ]);
  const annotations = useAnnotations(annotationsApi, { autoLoad: autoLoadAnnotations });
  const [activeQuoteCard, setActiveQuoteCard] = useState<QuoteCardPayload | null>(null);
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
    (autoLoadLibrary
      ? libraryLoadStartedRef.current && !library.loading
      : initialBooks !== undefined) && !library.hasMoreBooks;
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

  // Phase 7: Discover, Home personalization, Private Reviews, Settings (lazy-loaded per tab/book)
  const [taxonomy, setTaxonomy] = useState<readonly DiscoveryInterest[]>([]);
  const [selectedInterestIds, setSelectedInterestIds] = useState<readonly string[]>([]);
  const [suggestions] = useState<readonly DiscoverySuggestion[]>(initialSuggestions);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSaving, setDiscoverSaving] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);

  const [personalizedHome, setPersonalizedHome] = useState<boolean>(initialPersonalizedHome);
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
        return privacy;
      },
      async updatePrivacySettings(patch) {
        const updated = await fallbackSettingsApi.updatePrivacySettings(patch);
        setPersonalizedHome(updated.personalizedHome);
        setLoadedPrivacy(updated);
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

  useEffect(() => {
    if ((activeTab === "discover" || (activeTab === "home" && autoLoadPhase7)) && !discoverLoaded) {
      void refreshDiscover();
    }
  }, [activeTab, autoLoadPhase7, discoverLoaded, refreshDiscover]);

  useEffect(() => {
    if ((activeTab === "settings" || (activeTab === "home" && autoLoadPhase7)) && !settingsLoaded) {
      void refreshSettings();
    }
  }, [activeTab, autoLoadPhase7, settingsLoaded, refreshSettings]);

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
    if (!activeBookId) {
      setActiveReview(null);
      setReviewError(null);
      return;
    }
    if (!autoLoadPhase7) {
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
      .catch(() => {
        if (!cancelled) {
          setActiveReview(null);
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
  refreshStorageStateRef.current = refreshStorageState;

  const bookCovers = useBookCovers({
    accountId,
    books: homeBooks,
    fileStore,
    binaryMetaById,
    enabled: autoLoadLibrary,
    allowRemoteLookup: autoLoadLibrary,
  });
  extractCoverRef.current = (book, file) => {
    void bookCovers.extractCoverForBook(book, file);
  };
  removeCoverRef.current = (bookId) => {
    void bookCovers.removeCover(bookId);
  };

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
          .catch(() => {});
      }
    },
    [library, libraryApi, refreshStorageState],
  );

  const syncChipProps = {
    status: sync.status,
    pendingCount: sync.pendingCount,
    conflictCount: sync.conflicts.length,
    lastSyncAt: sync.lastSyncAt,
    errorMessage: sync.errorMessage,
    onSyncNow: () => void sync.syncNow(),
  };

  const isReading = activeBook !== null;
  const hasThemeHandler = props.onThemeChange !== undefined;

  const globalContextMenuItems = useMemo<ContextMenuItemDef[]>(() => {
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: "global-back",
        label: "Back",
        icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateBack({ kind: "app", tab: "home", bookId: null }),
      },
      {
        kind: "action",
        id: "global-forward",
        label: "Forward",
        icon: <ArrowRight className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined") {
            window.history.forward();
          }
        },
      },
      {
        kind: "action",
        id: "global-reload",
        label: "Reload",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined") {
            window.location.reload();
          }
        },
      },
      {
        kind: "action",
        id: "global-search",
        label: "Search",
        icon: <Search className="size-4" strokeWidth={1.75} />,
        shortcut: "Ctrl+K",
        onSelect: () => {
          if (typeof document !== "undefined") {
            document.dispatchEvent(
              new KeyboardEvent("keydown", { key: "k", ctrlKey: true, bubbles: true }),
            );
          }
        },
      },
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
            id: "global-go-activity",
            label: "Activity",
            icon: <Activity className="size-4" strokeWidth={1.75} />,
            checked: activeTab === "activity" && !isReading,
            onSelect: () => onSelectTab("activity"),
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
      items.push({
        kind: "submenu",
        id: "global-theme",
        label: "Theme",
        icon:
          theme === "dark" ? (
            <Moon className="size-4" strokeWidth={1.75} />
          ) : theme === "light" ? (
            <Sun className="size-4" strokeWidth={1.75} />
          ) : (
            <Monitor className="size-4" strokeWidth={1.75} />
          ),
        items: [
          {
            kind: "action",
            id: "global-theme-system",
            label: "System",
            icon: <Monitor className="size-4" strokeWidth={1.75} />,
            checked: theme === "system",
            disabled: accountBusy,
            onSelect: () => onThemeChange("system"),
          },
          {
            kind: "action",
            id: "global-theme-light",
            label: "Light",
            icon: <Sun className="size-4" strokeWidth={1.75} />,
            checked: theme === "light",
            disabled: accountBusy,
            onSelect: () => onThemeChange("light"),
          },
          {
            kind: "action",
            id: "global-theme-dark",
            label: "Dark",
            icon: <Moon className="size-4" strokeWidth={1.75} />,
            checked: theme === "dark",
            disabled: accountBusy,
            onSelect: () => onThemeChange("dark"),
          },
        ],
      });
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

  return (
    <ContextMenuProvider globalItems={globalContextMenuItems}>
      <TooltipProvider>
        <div
          className={
            isReading
              ? "flex h-[var(--app-viewport-h,100dvh)] w-full flex-col overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
              : "flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] text-[var(--foreground)]"
          }
        >
          {!isReaderModeFullBleed && (
            <WorkspaceTopNav
              user={user}
              theme={theme}
              accountBusy={accountBusy}
              libraryApi={libraryApi}
              vocabularyApi={vocabularyApi}
              annotationsApi={annotationsApi}
              onOpenMobileNav={() => setMobileNavOpen(true)}
              onSelectTab={onSelectTab}
              onOpenBook={onOpenBook}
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
                    sync={syncChipProps}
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
              <WorkspaceSidebar
                activeTab={activeTab}
                hasActiveBook={activeBook !== null}
                onSelectTab={onSelectTab}
                sync={syncChipProps}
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

              <ErrorBoundary
                resetKey={
                  activeBook
                    ? `book:${activeBook.publicId}`
                    : missingBookId
                      ? `missing:${missingBookId}`
                      : `tab:${activeTab}`
                }
                onGoHome={() => onSelectTab("home")}
              >
                <AnimatePresence mode="wait">
                  <motion.div
                    key={
                      activeBook
                        ? `book:${activeBook.publicId}`
                        : missingBookId
                          ? `missing:${missingBookId}`
                          : `tab:${activeTab}`
                    }
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                    className={isReading ? "flex min-h-0 flex-1 flex-col" : "flex flex-1 flex-col"}
                  >
                    {activeBook ? (
                      <ReaderShell
                        book={activeBook}
                        accountId={accountId}
                        api={libraryApi}
                        fileStore={fileStore}
                        coverUrl={bookCovers.coversById[activeBook.publicId] ?? null}
                        onBack={() => {
                          setReaderModeActive(false);
                          onCloseBook();
                        }}
                        onReaderModeChange={setReaderModeActive}
                        driveConnected={driveConnected}
                        driveLoading={driveLoading}
                        driveError={driveError}
                        onRetryDrive={handleRetryDrive}
                        onDownloadFromDrive={handleDownloadFromDriveForReader}
                        onBookOpened={handleBookOpenedInReader}
                        onFileAttached={handleBookImportedForUpload}
                        onConnectDrive={() => onSelectTab("drive")}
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
                    ) : missingBookId ? (
                      <BookNotFoundView
                        bookId={missingBookId}
                        onBackToLibrary={() => {
                          if (onDismissMissingBook) {
                            onDismissMissingBook();
                          } else {
                            onSelectTab("library");
                          }
                        }}
                        onDiscover={() => onSelectTab("discover")}
                        onGoHome={() => onSelectTab("home")}
                      />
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
                        loadingSuggestions={
                          discoverLoading ||
                          catalog.loadingSuggestions ||
                          (autoLoadPhase7 && !discoverLoaded)
                        }
                        importingCatalogId={catalog.importingId}
                        personalizedHome={personalizedHome}
                        userName={user?.displayName ?? null}
                        quoteAutoLoad={autoLoadLibrary}
                        onOpenBook={onOpenBook}
                        onNavigate={onSelectTab}
                        onOpenHighlight={(annotation) => {
                          const target = homeBooks.find((b) => b.publicId === annotation.bookId);
                          if (target) {
                            onOpenBook(target);
                          } else {
                            navigateToRouteState({
                              kind: "app",
                              tab: "library",
                              bookId: annotation.bookId,
                            });
                          }
                        }}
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
                          onRetryUpload={(bookId) => void transfers.retryUpload(bookId)}
                          onCancelTransfer={(bookId) => transfers.cancel(bookId)}
                          onBackUpLocalBooks={() => void transfers.backUpLocalBooks(library.books)}
                          onOpenBook={onOpenBook}
                          autoLoad={autoLoadLibrary}
                        />
                      </div>
                    ) : activeTab === "annotations" ? (
                      <div className="mx-auto w-full max-w-[1200px]">
                        <AnnotationsReviewView
                          annotations={annotations}
                          books={homeBooks}
                          onShareQuote={setActiveQuoteCard}
                          onJumpToAnchor={(annotation) => {
                            const target = homeBooks.find((b) => b.publicId === annotation.bookId);
                            if (target) {
                              onOpenBook(target);
                            } else {
                              navigateToRouteState({
                                kind: "app",
                                tab: "library",
                                bookId: annotation.bookId,
                              });
                            }
                          }}
                        />
                      </div>
                    ) : activeTab === "vocabulary" ? (
                      <div className="mx-auto w-full max-w-[1200px]">
                        <VocabularyView api={vocabularyApi} autoLoad={autoLoadVocabulary} />
                      </div>
                    ) : activeTab === "drive" ? (
                      <div className="mx-auto w-full max-w-[1200px]">
                        {!driveLoading &&
                          (!drive.status || drive.status.status === "disconnected") && (
                            <DriveConnectStep
                              busy={drive.isBusy || drive.isLoading}
                              error={drive.error}
                              unavailable={drive.isConfigured === false}
                              onConnect={() => {
                                void drive.beginConnect().then((res) => {
                                  if (res && typeof window !== "undefined") {
                                    window.location.assign(res.authorizationUrl);
                                  }
                                });
                              }}
                              onSkip={() => onSelectTab("library")}
                            />
                          )}
                        <DrivePanel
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
                      </div>
                    ) : activeTab === "discover" ? (
                      <div className="mx-auto w-full max-w-[1200px]">
                        <DiscoverView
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
                      </div>
                    ) : activeTab === "settings" ? (
                      <div className="mx-auto w-full max-w-[1200px]">
                        <SettingsView
                          api={wrappedSettingsApi}
                          {...(loadedPrivacy !== undefined
                            ? { initialPrivacy: loadedPrivacy }
                            : {})}
                          initialExportJobs={loadedExportJobs}
                          initialDeletionStatus={loadedDeletionStatus}
                          loadError={settingsError}
                          onRetryLoad={() => void refreshSettings()}
                          {...(onClearLocalData ? { onClearLocalData } : {})}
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
                      </div>
                    ) : (
                      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-6 sm:gap-8">
                        <ActivityView
                          api={activityApi}
                          activity={activity}
                          autoLoad={autoLoadActivity}
                          accountId={accountId}
                          globalReadingSpeedWpm={user?.preferences.readingSpeedWpm ?? null}
                          books={homeBooks}
                        />
                        <GoalsEditor
                          goals={activity.goals}
                          saving={activity.savingGoals}
                          errorMessage={activity.errorMessage}
                          onSave={activity.saveGoals}
                        />
                        <OfflineStoragePanel
                          quota={quota}
                          persisted={persisted}
                          entries={storageEntries}
                          retentionDays={effectiveRetentionDays}
                          onRunCleanup={() => void runOfflineRetentionCleanup()}
                          onRequestPersist={handleRequestPersist}
                          onClearCachedFile={handleClearCachedFile}
                          onReselectFile={handleReselectFile}
                        />
                      </div>
                    )}
                  </motion.div>
                </AnimatePresence>
              </ErrorBoundary>
            </main>
          </div>
        </div>
        <QuoteCardModal
          open={activeQuoteCard !== null}
          payload={activeQuoteCard}
          onOpenChange={(open) => {
            if (!open) {
              setActiveQuoteCard(null);
            }
          }}
        />
      </TooltipProvider>
    </ContextMenuProvider>
  );
}

export interface AppProps {
  /** Explicit initial tab override (useful for unit tests); otherwise derived from URL hash. */
  readonly initialTab?: AppTab;
  /** Defaults to getWebEnv().autoLoadSession (true unless VITE_AUTO_LOAD_SESSION=false/0). */
  readonly autoLoadSession?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadSync?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadDrive?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadAi?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadPhase7?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadLibrary?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadAnnotations?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadVocabulary?: boolean;
  /** Defaults to autoLoadSession so prod auto-loads while VITE_AUTO_LOAD_SESSION=false CI e2e stays isolated. */
  readonly autoLoadActivity?: boolean;
  /** Defaults to autoLoadSession so prod tracks reading activity while isolated CI e2e avoids unmocked 503s. */
  readonly trackReadingActivity?: boolean;
}

export function App(props: AppProps = {}) {
  const { apiBaseUrl, googlePickerApiKey } = getWebEnv();
  return (
    <AppServicesProvider apiBaseUrl={apiBaseUrl} googlePickerApiKey={googlePickerApiKey}>
      <AppInner {...props} />
    </AppServicesProvider>
  );
}

function AppInner({
  initialTab,
  autoLoadSession,
  autoLoadSync,
  autoLoadDrive,
  autoLoadAi,
  autoLoadPhase7,
  autoLoadLibrary,
  autoLoadAnnotations,
  autoLoadVocabulary,
  autoLoadActivity,
  trackReadingActivity,
}: AppProps = {}) {
  const { googleClientId, autoLoadSession: envAutoLoadSession } = getWebEnv();
  const {
    authApi,
    libraryApi,
    annotationsApi,
    vocabularyApi,
    activityApi,
    syncApi,
    driveApi,
    aiApi,
    discoverApi,
    catalogApi,
    reviewsApi,
    settingsApi,
    drivePickerLoader,
  } = useAppServices();
  const resolvedAutoLoadSession = autoLoadSession ?? envAutoLoadSession;
  const resolvedAutoLoadSync = autoLoadSync ?? resolvedAutoLoadSession;
  const resolvedAutoLoadDrive = autoLoadDrive ?? resolvedAutoLoadSession;
  const resolvedAutoLoadAi = autoLoadAi ?? resolvedAutoLoadSession;
  const resolvedAutoLoadPhase7 = autoLoadPhase7 ?? resolvedAutoLoadSession;
  const resolvedAutoLoadLibrary = autoLoadLibrary ?? resolvedAutoLoadSession;
  const resolvedAutoLoadAnnotations = autoLoadAnnotations ?? resolvedAutoLoadSession;
  const resolvedAutoLoadVocabulary = autoLoadVocabulary ?? resolvedAutoLoadSession;
  const resolvedAutoLoadActivity = autoLoadActivity ?? resolvedAutoLoadSession;
  const resolvedTrackReadingActivity = trackReadingActivity ?? resolvedAutoLoadSession;
  const [authView, setAuthView] = useState<AuthView>(() =>
    resolvedAutoLoadSession ? "loading" : "signed_out",
  );
  const [authUser, setAuthUser] = useState<UserProfile | null>(null);
  const [sessionChecked, setSessionChecked] = useState(!resolvedAutoLoadSession);
  const [accountBusy, setAccountBusy] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [pendingPostAuthDriveCheck, setPendingPostAuthDriveCheck] = useState(false);
  const handleDesktopSessionChanged = useCallback(
    (status: DesktopSessionStatus) => {
      if (status.signedIn) {
        void authApi
          .getSession()
          .then((session) => {
            if (session.authenticated) {
              prevAuthViewRef.current = "ready";
              setAuthUser(session.user);
              setAuthView("ready");
              setSessionChecked(true);
              setPendingPostAuthDriveCheck(true);
            }
          })
          .catch(() => {
            if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
              window.location.reload();
            }
          });
      } else {
        prevAuthViewRef.current = "signed_out";
        setAuthUser(null);
        setAuthView("signed_out");
        setSessionChecked(true);
      }
    },
    [authApi],
  );
  const desktop = useDesktopBridge(handleDesktopSessionChanged);
  const route = useRoute();
  const [tabOverride, setTabOverride] = useState<AppTab | undefined>(initialTab);
  const legalRoute: LegalRoute | null = route.kind === "legal" ? route.route : null;
  const errorRoute = route.kind === "error" ? route : null;
  const isDesktopAuthRoute = route.kind === "desktop-auth";
  const activeTab: AppTab = tabOverride ?? (route.kind === "app" ? route.tab : "home");
  const urlBookId: string | null = route.kind === "app" ? route.bookId : null;
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [missingBookId, setMissingBookId] = useState<string | null>(null);
  const effectiveActiveBook =
    urlBookId !== null && activeBook?.publicId === urlBookId ? activeBook : null;
  const pendingBookId = urlBookId !== null && effectiveActiveBook === null ? urlBookId : null;
  const prevAuthViewRef = useRef<AuthView>(authView);
  const [logoutWarningOpen, setLogoutWarningOpen] = useState(false);

  const logoutResolverRef = useRef<((proceed: boolean) => void) | null>(null);
  const accountId = authUser?.id ?? null;
  const clearExtraLocalData = useCallback(() => {
    if (accountId) {
      clearAccountLocalProgress(accountId);
      clearDriveAccessHint(accountId);
      void deleteAccountCoverCache(accountId);
    }
  }, [accountId]);
  const {
    fileStore,
    localAiCache,
    getIdbStore,
    clearLocalData: handleClearLocalData,
  } = useAccountStorage(accountId, clearExtraLocalData);
  const desktopFileStore = useMemo(() => {
    const desktopStoreBridge = getDesktopFileStoreBridge();
    return desktopStoreBridge ? createDesktopPersistentFileStore(desktopStoreBridge) : null;
  }, []);
  const effectiveFileStore = desktopFileStore ?? fileStore;

  const sync = useSync({
    api: syncApi,
    accountId,
    autoLoadSync: authView === "ready" && resolvedAutoLoadSync,
  });

  const refreshPendingCountRef = useRef<(() => Promise<void>) | undefined>(
    sync.refreshPendingCount,
  );
  refreshPendingCountRef.current = sync.refreshPendingCount;

  const offlineAdapter = useMemo(() => {
    if (!getIdbStore || !resolvedAutoLoadSync) {
      return null;
    }
    return createOfflineAdapter({
      getStore: async () => await getIdbStore().catch(() => null),
      onEnqueued: () => {
        void refreshPendingCountRef.current?.();
      },
    });
  }, [getIdbStore, resolvedAutoLoadSync]);

  const effectiveLibraryApi = useMemo(
    () => (offlineAdapter ? createOfflineLibraryApi(libraryApi, offlineAdapter) : libraryApi),
    [libraryApi, offlineAdapter],
  );
  const effectiveAnnotationsApi = useMemo(
    () =>
      offlineAdapter ? createOfflineAnnotationsApi(annotationsApi, offlineAdapter) : annotationsApi,
    [annotationsApi, offlineAdapter],
  );
  const effectiveVocabularyApi = useMemo(
    () =>
      offlineAdapter ? createOfflineVocabularyApi(vocabularyApi, offlineAdapter) : vocabularyApi,
    [offlineAdapter, vocabularyApi],
  );
  const effectiveActivityApi = useMemo(
    () => (offlineAdapter ? createOfflineActivityApi(activityApi, offlineAdapter) : activityApi),
    [activityApi, offlineAdapter],
  );

  const drive = useDrive({
    driveApi,
    accountId,
    fileStore: effectiveFileStore,
    pickerLoader: drivePickerLoader,
    autoLoad: authView === "ready" && resolvedAutoLoadDrive,
  });

  const hasStoredDriveAccess =
    drive.hasStoredDriveAccess === true || readDriveAccessHint(accountId) === true;

  const {
    driveOnboardingSkipped,
    driveCallbackError,
    setDriveCallbackError,
    continueWithoutDrive: handleContinueWithoutDrive,
    resetOnSignOut: resetDriveOnboardingOnSignOut,
  } = useDriveOAuthCallback({
    accountId,
    authReady: authView === "ready",
    drive,
    onClearTabOverride: () => setTabOverride(undefined),
  });

  useEffect(() => {
    if (urlBookId === null && activeBook !== null) {
      setActiveBook(null);
    }
    if (urlBookId === null && missingBookId !== null) {
      setMissingBookId(null);
    } else if (urlBookId !== null && missingBookId !== null && missingBookId !== urlBookId) {
      setMissingBookId(null);
    }
  }, [activeBook, missingBookId, urlBookId]);

  const handleLegalBack = useCallback(() => {
    if (authView === "ready") {
      setActiveBook(null);
      setMissingBookId(null);
    }
    navigateBack({ kind: "app", tab: "home", bookId: null });
  }, [authView]);

  const handleErrorGoHome = useCallback(() => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "home", bookId: null });
  }, []);

  const handleSelectTab = useCallback((tab: AppTab) => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab, bookId: null });
  }, []);

  const handleOpenBook = useCallback((book: BookRecord) => {
    setTabOverride(undefined);
    setActiveBook(book);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "library", bookId: book.publicId });
  }, []);

  const handleCloseBook = useCallback(() => {
    setActiveBook(null);
    setMissingBookId(null);
    navigateBack({ kind: "app", tab: activeTab, bookId: null });
  }, [activeTab]);

  const handleResolvePendingBook = useCallback(
    (book: BookRecord | null) => {
      if (book) {
        setMissingBookId(null);
        setActiveBook(book);
        return;
      }
      setTabOverride(undefined);
      setActiveBook(null);
      setMissingBookId(pendingBookId);
    },
    [pendingBookId],
  );

  const handleDismissMissingBook = useCallback(() => {
    setTabOverride(undefined);
    setActiveBook(null);
    setMissingBookId(null);
    navigateToRouteState({ kind: "app", tab: "library", bookId: null }, { replace: true });
  }, []);

  const handleErrorRetry = useCallback(() => {
    if (errorRoute?.code === "offline") {
      if (typeof navigator === "undefined" || navigator.onLine !== false) {
        navigateBack({ kind: "app", tab: "home", bookId: null });
      }
      return;
    }
    if (typeof window !== "undefined" && typeof window.location?.reload === "function") {
      window.location.reload();
    }
  }, [errorRoute?.code]);

  const handleAuthStateChange = useCallback((view: AuthView, user: UserProfile | null) => {
    const prevView = prevAuthViewRef.current;
    prevAuthViewRef.current = view;
    setAuthView(view);
    setAuthUser(user);
    if (view !== "loading") {
      setSessionChecked(true);
    }
    if (prevView === "ready" && view === "signed_out") {
      setWorkspaceReady(false);
      setPendingPostAuthDriveCheck(false);
      setActiveBook(null);
      setMissingBookId(null);
      setTabOverride(undefined);
      navigateToRouteState({ kind: "app", tab: "home", bookId: null }, { replace: true });
    } else if (prevView === "signed_out" && view === "ready") {
      setPendingPostAuthDriveCheck(true);
    } else if (view !== "ready") {
      setWorkspaceReady(false);
      setPendingPostAuthDriveCheck(false);
    }
  }, []);

  const handleWorkspaceReadinessChange = useCallback((ready: boolean) => {
    if (ready) {
      setWorkspaceReady(true);
    }
  }, []);

  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
  }, []);

  const handleOpenPrivacyFromOnboarding = useCallback(() => {
    navigateToRouteState({ kind: "legal", route: "privacy" });
  }, []);

  // When we already know Google Drive access is present for this account, do not
  // block the splash screen waiting for Drive status; load Drive asynchronously instead.
  const driveStatusPending =
    authView === "ready" &&
    resolvedAutoLoadDrive &&
    !driveOnboardingSkipped &&
    drive.status === null &&
    drive.error === null &&
    driveCallbackError === null;

  useEffect(() => {
    if (pendingPostAuthDriveCheck && !driveStatusPending) {
      setPendingPostAuthDriveCheck(false);
    }
  }, [driveStatusPending, pendingPostAuthDriveCheck]);

  const driveCheckPending = !hasStoredDriveAccess && driveStatusPending;

  const showDriveCheck =
    !showSplash && driveStatusPending && (pendingPostAuthDriveCheck || !hasStoredDriveAccess);

  const showDriveOnboarding =
    authView === "ready" &&
    resolvedAutoLoadDrive &&
    !driveOnboardingSkipped &&
    !driveStatusPending &&
    (drive.status !== null
      ? drive.status.status !== "connected"
      : !hasStoredDriveAccess && drive.error !== null);

  const isAppReady =
    legalRoute !== null ||
    errorRoute !== null ||
    isDesktopAuthRoute ||
    (authView !== "loading" &&
      (authView !== "ready" || showDriveOnboarding || (!driveCheckPending && workspaceReady)));
  const splashLoadingMessage =
    authView === "loading"
      ? "Checking your account…"
      : driveCheckPending
        ? "Checking Google Drive…"
        : authView === "ready" && !workspaceReady && !showDriveOnboarding
          ? "Preparing your library…"
          : undefined;

  const handleBeforeLogout = useCallback(async (): Promise<boolean> => {
    return runLogoutGate(sync.pendingCount, () => {
      return new Promise<boolean>((resolve) => {
        logoutResolverRef.current = resolve;
        setLogoutWarningOpen(true);
      });
    });
  }, [sync.pendingCount]);

  const handleCancelLogout = useCallback(() => {
    setLogoutWarningOpen(false);
    const resolve = logoutResolverRef.current;
    logoutResolverRef.current = null;
    resolve?.(false);
  }, []);

  const handleConfirmLogout = useCallback(() => {
    setLogoutWarningOpen(false);
    const resolve = logoutResolverRef.current;
    logoutResolverRef.current = null;
    resolve?.(true);
  }, []);

  const currentTheme: ThemePreference = authUser?.preferences.theme ?? "system";
  useThemePreference(currentTheme);

  const currentOfflineRetentionDays: OfflineRetentionDays =
    authUser?.preferences.offlineRetentionDays === 3 ||
    authUser?.preferences.offlineRetentionDays === 7 ||
    authUser?.preferences.offlineRetentionDays === 14 ||
    authUser?.preferences.offlineRetentionDays === 30
      ? authUser.preferences.offlineRetentionDays
      : 3;
  const [offlineRetentionSaving, setOfflineRetentionSaving] = useState(false);
  const [offlineRetentionError, setOfflineRetentionError] = useState<string | null>(null);

  const handleSaveOfflineRetentionDays = useCallback(
    (days: OfflineRetentionDays) => {
      if (!authUser || offlineRetentionSaving) {
        return;
      }
      setOfflineRetentionSaving(true);
      setOfflineRetentionError(null);
      void authApi
        .updateMe({
          preferences: {
            ...authUser.preferences,
            offlineRetentionDays: days,
          },
        })
        .then((updated) => {
          setAuthUser(updated);
        })
        .catch((err) => {
          setOfflineRetentionError(
            err instanceof Error
              ? err.message
              : "Couldn't save how long offline books are kept. Please try again.",
          );
        })
        .finally(() => {
          setOfflineRetentionSaving(false);
        });
    },
    [authApi, authUser, offlineRetentionSaving],
  );

  const currentDriveAutoUpload = authUser?.preferences.driveAutoUpload !== false;
  const [driveAutoUploadSaving, setDriveAutoUploadSaving] = useState(false);
  const [driveAutoUploadError, setDriveAutoUploadError] = useState<string | null>(null);

  const handleDriveAutoUploadChange = useCallback(
    (enabled: boolean) => {
      if (!authUser || driveAutoUploadSaving) {
        return;
      }
      setDriveAutoUploadSaving(true);
      setDriveAutoUploadError(null);
      void authApi
        .updateMe({
          preferences: {
            ...authUser.preferences,
            driveAutoUpload: enabled,
          },
        })
        .then((updated) => {
          setAuthUser(updated);
        })
        .catch((err) => {
          setDriveAutoUploadError(
            err instanceof Error
              ? err.message
              : "Couldn't save your Google Drive backup setting. Please try again.",
          );
        })
        .finally(() => {
          setDriveAutoUploadSaving(false);
        });
    },
    [authApi, authUser, driveAutoUploadSaving],
  );

  const handleThemeChange = useCallback(
    (nextTheme: ThemePreference) => {
      if (!authUser || accountBusy) {
        return;
      }
      setAccountBusy(true);
      void authApi
        .updateMe({
          preferences: {
            ...authUser.preferences,
            theme: nextTheme,
          },
        })
        .then((updated) => {
          setAuthUser(updated);
        })
        .catch(() => {})
        .finally(() => {
          setAccountBusy(false);
        });
    },
    [accountBusy, authApi, authUser],
  );

  const handleSyncUserReadingPreferences = useCallback(
    (patch: {
      readonly progressMetric?: NonNullable<typeof authUser>["preferences"]["progressMetric"];
      readonly readingSpeedWpm?: number;
    }) => {
      if (!authUser) {
        return;
      }
      void authApi
        .updateMe({
          preferences: {
            ...authUser.preferences,
            ...(patch.progressMetric !== undefined ? { progressMetric: patch.progressMetric } : {}),
            ...(patch.readingSpeedWpm !== undefined
              ? { readingSpeedWpm: patch.readingSpeedWpm }
              : {}),
          },
        })
        .then((updated) => {
          setAuthUser(updated);
        })
        .catch(() => {});
    },
    [authApi, authUser],
  );

  const handleSignOut = useCallback(() => {
    if (accountBusy) {
      return;
    }
    void (async () => {
      const allowed = await handleBeforeLogout();
      if (!allowed) {
        return;
      }
      setAccountBusy(true);
      try {
        await authApi.logout();
        resetDriveOnboardingOnSignOut();
        setAuthUser(null);
        setAuthView("signed_out");
      } catch {
        // Keep current session visible on failure so user can retry.
      } finally {
        setAccountBusy(false);
      }
    })();
  }, [accountBusy, authApi, handleBeforeLogout, resetDriveOnboardingOnSignOut]);

  const showAuthStage = authView !== "ready";
  const isWorkspaceRendered =
    legalRoute === null &&
    errorRoute === null &&
    !isDesktopAuthRoute &&
    !showAuthStage &&
    !showDriveCheck &&
    !showDriveOnboarding;

  const appGlobalContextMenuItems = useMemo<ContextMenuItemDef[]>(() => {
    const items: ContextMenuItemDef[] = [
      {
        kind: "action",
        id: "app-back",
        label: "Back",
        icon: <ArrowLeft className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateBack({ kind: "app", tab: "home", bookId: null }),
      },
      {
        kind: "action",
        id: "app-forward",
        label: "Forward",
        icon: <ArrowRight className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined") {
            window.history.forward();
          }
        },
      },
      {
        kind: "action",
        id: "app-reload",
        label: "Reload",
        icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          if (typeof window !== "undefined") {
            window.location.reload();
          }
        },
      },
      { kind: "separator", id: "app-nav-separator" },
      {
        kind: "action",
        id: "app-home",
        label: "Home",
        icon: <Home className="size-4" strokeWidth={1.75} />,
        onSelect: handleErrorGoHome,
      },
      {
        kind: "action",
        id: "app-privacy",
        label: "Privacy Policy",
        icon: <Shield className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "privacy" }),
      },
      {
        kind: "action",
        id: "app-terms",
        label: "Terms of Service",
        icon: <FileText className="size-4" strokeWidth={1.75} />,
        onSelect: () => navigateToRouteState({ kind: "legal", route: "terms" }),
      },
    ];

    if (authUser) {
      items.push(
        { kind: "separator", id: "app-theme-separator" },
        {
          kind: "submenu",
          id: "app-theme",
          label: "Theme",
          icon:
            currentTheme === "dark" ? (
              <Moon className="size-4" strokeWidth={1.75} />
            ) : currentTheme === "light" ? (
              <Sun className="size-4" strokeWidth={1.75} />
            ) : (
              <Monitor className="size-4" strokeWidth={1.75} />
            ),
          items: [
            {
              kind: "action",
              id: "app-theme-system",
              label: "System",
              icon: <Monitor className="size-4" strokeWidth={1.75} />,
              checked: currentTheme === "system",
              disabled: accountBusy,
              onSelect: () => handleThemeChange("system"),
            },
            {
              kind: "action",
              id: "app-theme-light",
              label: "Light",
              icon: <Sun className="size-4" strokeWidth={1.75} />,
              checked: currentTheme === "light",
              disabled: accountBusy,
              onSelect: () => handleThemeChange("light"),
            },
            {
              kind: "action",
              id: "app-theme-dark",
              label: "Dark",
              icon: <Moon className="size-4" strokeWidth={1.75} />,
              checked: currentTheme === "dark",
              disabled: accountBusy,
              onSelect: () => handleThemeChange("dark"),
            },
          ],
        },
      );
    }

    return items;
  }, [accountBusy, authUser, currentTheme, handleErrorGoHome, handleThemeChange]);

  return (
    <MotionConfig reducedMotion="user">
      <ContextMenuProvider globalItems={appGlobalContextMenuItems} disabled={isWorkspaceRendered}>
        <ErrorBoundary
          variant="standalone"
          title="Lector hit an unexpected error"
          description="Please try again to get back to your library."
          onGoHome={handleErrorGoHome}
        >
          <AppShell>
            <AnimatePresence>
              {showSplash && (
                <SplashScreen
                  key="lector-splash"
                  isAppReady={isAppReady}
                  loadingMessage={splashLoadingMessage}
                  onComplete={handleSplashComplete}
                />
              )}
            </AnimatePresence>

            {legalRoute === "privacy" ? (
              <PrivacyPolicyView onBack={handleLegalBack} />
            ) : legalRoute === "terms" ? (
              <TermsOfServiceView onBack={handleLegalBack} />
            ) : isDesktopAuthRoute ? (
              <DesktopAuthHandoffPage
                authClient={authApi}
                authView={authView}
                user={authUser}
                autoLoadSession={sessionChecked ? false : resolvedAutoLoadSession}
                onAuthStateChange={handleAuthStateChange}
                onCancel={handleErrorGoHome}
                {...(googleClientId !== undefined ? { googleClientId } : {})}
              />
            ) : errorRoute !== null ? (
              <ErrorPageView
                code={errorRoute.code}
                {...(errorRoute.requestedPath !== undefined
                  ? { requestedPath: errorRoute.requestedPath }
                  : {})}
                isAuthenticated={authView === "ready"}
                onGoHome={handleErrorGoHome}
                onBack={handleLegalBack}
                onNavigate={handleSelectTab}
                onRetry={handleErrorRetry}
                onSignIn={handleErrorGoHome}
                onSignOut={handleSignOut}
              />
            ) : showAuthStage ? (
              <div className="lector-split-shell grid h-[var(--app-viewport-h,100dvh)] w-full grid-cols-1 overflow-hidden lg:grid-cols-2">
                <motion.main
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                  className="relative box-border flex h-[var(--app-viewport-h,100dvh)] w-full flex-col overflow-y-auto px-4 py-4 sm:px-10 sm:py-8"
                >
                  <header className="lector-split-wordmark">
                    <h1>Lector</h1>
                  </header>

                  <div className="flex flex-1 flex-col items-center justify-center py-10 lg:py-8">
                    {/* autoLoad* and trackReadingActivity default to resolvedAutoLoadSession (true in prod, false when VITE_AUTO_LOAD_SESSION=false in CI e2e) */}
                    <AuthPanel
                      key="lector-auth-panel"
                      autoLoadSession={sessionChecked ? false : resolvedAutoLoadSession}
                      onAuthStateChange={handleAuthStateChange}
                      onBeforeLogout={handleBeforeLogout}
                      embedded
                      hideWhenReady
                      {...(googleClientId !== undefined ? { googleClientId } : {})}
                      {...(desktop.bridge
                        ? {
                            desktopSignIn: {
                              busy: desktop.oauthBusy,
                              message: desktop.oauthMessage,
                              warning:
                                desktop.storageStatus && !desktop.storageStatus.persistentAllowed
                                  ? (desktop.storageStatus.warning ??
                                    "Your device can't save your sign-in permanently, so you'll need to sign in again next time you open Lector.")
                                  : null,
                              onSignIn: desktop.startDesktopSignIn,
                            },
                          }
                        : {})}
                    />
                  </div>
                </motion.main>
                <aside
                  aria-hidden="true"
                  className="hidden box-border lg:block lg:h-[var(--app-viewport-h,100dvh)] lg:p-4 lg:pl-0"
                >
                  <ReadingVideoPanel />
                </aside>
              </div>
            ) : showDriveCheck ? (
              <div
                role="status"
                aria-label="Checking Google Drive connection"
                aria-busy="true"
                className="flex min-h-[var(--app-viewport-h,100dvh)] w-full flex-col bg-[var(--background)] px-3 py-4 font-sans text-[var(--foreground)] sm:px-8 sm:py-8 lg:px-[52px]"
              >
                <header className="mx-auto flex w-full max-w-[1200px] items-center justify-between gap-4">
                  <span className="font-display text-[1.5rem] leading-none tracking-[-0.02em] text-[var(--ns-accent)]">
                    Lector
                  </span>
                </header>
                <main className="mx-auto flex w-full max-w-[680px] flex-1 flex-col items-center justify-center py-10 text-center">
                  <SplashLoadingBar
                    label="Checking Google Drive…"
                    color="var(--ns-accent)"
                    trackColor="var(--dot-inactive)"
                    labelColor="var(--muted-foreground)"
                    width={120}
                  />
                </main>
              </div>
            ) : showDriveOnboarding ? (
              <DriveOnboardingPage
                user={authUser}
                busy={drive.isBusy || drive.isLoading || accountBusy}
                error={driveCallbackError ?? drive.error}
                unavailable={drive.isConfigured === false}
                onConnect={() => {
                  setDriveCallbackError(null);
                  void drive.beginConnect().then((res) => {
                    if (res && typeof window !== "undefined") {
                      window.location.assign(res.authorizationUrl);
                    }
                  });
                }}
                onContinueWithoutDrive={handleContinueWithoutDrive}
                onSignOut={handleSignOut}
                onOpenPrivacy={handleOpenPrivacyFromOnboarding}
              />
            ) : (
              <AppWorkspace
                key={authUser?.id ?? "signed-out"}
                user={authUser}
                theme={currentTheme}
                accountBusy={accountBusy}
                onThemeChange={handleThemeChange}
                offlineRetentionDays={currentOfflineRetentionDays}
                offlineRetentionSaving={offlineRetentionSaving}
                offlineRetentionError={offlineRetentionError}
                onSaveOfflineRetentionDays={handleSaveOfflineRetentionDays}
                driveAutoUpload={currentDriveAutoUpload}
                driveAutoUploadSaving={driveAutoUploadSaving}
                driveAutoUploadError={driveAutoUploadError}
                onDriveAutoUploadChange={handleDriveAutoUploadChange}
                onSyncUserReadingPreferences={handleSyncUserReadingPreferences}
                onSignOut={handleSignOut}
                activeTab={activeTab}
                onSelectTab={handleSelectTab}
                activeBook={effectiveActiveBook}
                onOpenBook={handleOpenBook}
                onCloseBook={handleCloseBook}
                pendingBookId={pendingBookId}
                missingBookId={missingBookId}
                onResolvePendingBook={handleResolvePendingBook}
                onDismissMissingBook={handleDismissMissingBook}
                libraryApi={effectiveLibraryApi}
                annotationsApi={effectiveAnnotationsApi}
                vocabularyApi={effectiveVocabularyApi}
                activityApi={effectiveActivityApi}
                syncApi={syncApi}
                sync={sync}
                driveApi={driveApi}
                drivePickerLoader={drivePickerLoader}
                drive={drive}
                driveLoading={
                  resolvedAutoLoadDrive && drive.status === null && drive.error === null
                }
                aiApi={aiApi}
                discoverApi={discoverApi}
                catalogApi={catalogApi}
                reviewsApi={reviewsApi}
                settingsApi={settingsApi}
                onClearLocalData={handleClearLocalData}
                {...(localAiCache !== undefined ? { localAiCache } : {})}
                accountId={authUser?.id ?? null}
                fileStore={effectiveFileStore}
                autoLoadSync={resolvedAutoLoadSync}
                autoLoadDrive={resolvedAutoLoadDrive}
                autoLoadAi={resolvedAutoLoadAi}
                autoLoadPhase7={resolvedAutoLoadPhase7}
                autoLoadLibrary={resolvedAutoLoadLibrary}
                autoLoadAnnotations={resolvedAutoLoadAnnotations}
                autoLoadVocabulary={resolvedAutoLoadVocabulary}
                autoLoadActivity={resolvedAutoLoadActivity}
                trackReadingActivity={resolvedTrackReadingActivity}
                onReadinessChange={handleWorkspaceReadinessChange}
              />
            )}

            <LogoutWarningDialog
              open={logoutWarningOpen}
              pendingCount={sync.pendingCount}
              onCancel={handleCancelLogout}
              onConfirm={handleConfirmLogout}
            />
            <PwaBanners />
          </AppShell>
        </ErrorBoundary>
      </ContextMenuProvider>
    </MotionConfig>
  );
}
