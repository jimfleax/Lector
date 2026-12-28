import type {
  BookRecord,
  BookReview,
  CatalogBookDto,
  DeletionStatusData,
  DesktopAppInfo,
  DesktopAuthStorageStatus,
  DiscoveryInterest,
  DiscoverySuggestion,
  ExportJob,
  PrivacySettings,
  ThemePreference,
  UpsertBookReviewRequest,
  UserProfile,
} from "@lector/contracts";
import {
  type BinaryMetaRecord,
  type BinaryMetaStorePort,
  type IdbStore,
  type LocalAiCache,
  type StorageQuotaInfo,
  createLocalAiCache,
  deleteAccountDatabase,
  openIdbStore,
} from "@lector/platform-web";
import { AppShell } from "@lector/ui";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SplashScreen, useLoaderSettled } from "./SplashScreen.js";
import { ActivityView } from "./activity/ActivityView.js";
import { GoalsEditor } from "./activity/GoalsEditor.js";
import { type ActivityApiClient, createActivityApiClient } from "./activity/api.js";
import { useActivity } from "./activity/useActivity.js";
import { AiConsentDialog } from "./ai/AiConsentDialog.js";
import { AiResultPanel } from "./ai/AiResultPanel.js";
import { AiUnavailableBanner } from "./ai/AiUnavailableBanner.js";
import { type AiApiClient, createAiApiClient } from "./ai/api.js";
import { type UseAiResult, useAi } from "./ai/useAi.js";
import { AnnotationsReviewView } from "./annotations/AnnotationsReviewView.js";
import { type AnnotationsApiClient, createAnnotationsApiClient } from "./annotations/api.js";
import { useAnnotations } from "./annotations/useAnnotations.js";
import { AuthPanel, type AuthView } from "./auth/AuthPanel.js";
import { ReadingVideoPanel } from "./auth/ReadingVideoPanel.js";
import { createAuthApiClient } from "./auth/api-client.js";
import { type CatalogApiClient, createCatalogApiClient } from "./catalog/catalog-api.js";
import { useCatalog } from "./catalog/useCatalog.js";
import { Badge } from "./components/ui/badge.js";
import { Button } from "./components/ui/button.js";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "./components/ui/sheet.js";
import { TooltipProvider } from "./components/ui/tooltip.js";
import { type LectorDesktopBridge, getDesktopBridge } from "./desktop-bridge.js";
import { DiscoverView } from "./discover/DiscoverView.js";
import { type DiscoverApiClient, createDiscoverApiClient } from "./discover/discover-api.js";
import { DriveConnectStep } from "./drive/DriveConnectStep.js";
import { DrivePanel } from "./drive/DrivePanel.js";
import { type DriveApiClient, createDriveApiClient } from "./drive/api.js";
import { type DrivePickerLoader, createDrivePickerLoader } from "./drive/picker-loader.js";
import { type UseDriveState, useDrive } from "./drive/useDrive.js";
import { getWebEnv } from "./env.js";
import { HomeView } from "./home/HomeView.js";
import { sortBooksForHome } from "./home/home-helpers.js";
import { PrivacyPolicyView } from "./legal/PrivacyPolicyView.js";
import { TermsOfServiceView } from "./legal/TermsOfServiceView.js";
import { LibraryView } from "./library/LibraryView.js";
import { type LibraryApiClient, createLibraryApiClient } from "./library/api.js";
import {
  type PersistentFileStore,
  createPersistentFileStore,
} from "./library/persistent-file-store.js";
import type { SessionFileStore } from "./library/session-file-store.js";
import { useLibrary } from "./library/useLibrary.js";
import { ReaderShell } from "./reader/ReaderShell.js";
import { type ReviewsApiClient, createReviewsApiClient } from "./reviews/reviews-api.js";
import {
  type AppTab,
  type LegalRoute,
  navigateToRoute,
  parseLegalRoute,
  readCurrentRoute,
  subscribeRouteChange,
} from "./router.js";
import { SettingsView } from "./settings/SettingsView.js";
import { type SettingsApiClient, createSettingsApiClient } from "./settings/settings-api.js";
import { SidebarNavContent, WorkspaceSidebar } from "./shell/WorkspaceSidebar.js";
import { WorkspaceTopNav } from "./shell/WorkspaceTopNav.js";
import { ConflictResolutionPanel } from "./sync/ConflictResolutionPanel.js";
import { LogoutWarningDialog } from "./sync/LogoutWarningDialog.js";
import { type OfflineStorageEntry, OfflineStoragePanel } from "./sync/OfflineStoragePanel.js";
import { type SyncApiClient, createSyncApiClient } from "./sync/api.js";
import { type UseSyncResult, runLogoutGate, useSync } from "./sync/useSync.js";
import { useThemePreference } from "./theme/useThemePreference.js";
import { VocabularyView } from "./vocabulary/VocabularyView.js";
import { type VocabularyApiClient, createVocabularyApiClient } from "./vocabulary/api.js";
import { useVocabulary } from "./vocabulary/useVocabulary.js";

export type { AppTab };

export interface AppWorkspaceProps {
  readonly user?: UserProfile | null;
  readonly theme?: ThemePreference;
  readonly accountBusy?: boolean;
  readonly onThemeChange?: (theme: ThemePreference) => void;
  readonly onSignOut?: () => void;
  readonly activeTab: AppTab;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly activeBook: BookRecord | null;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onCloseBook: () => void;
  /** Book ID requested by URL hash (`#/books/<id>`), resolved once library books load. */
  readonly pendingBookId?: string | null;
  /** Called with the matched book when found, or `null` when missing/deleted after load. */
  readonly onResolvePendingBook?: (book: BookRecord | null) => void;
  readonly libraryApi: LibraryApiClient;
  readonly annotationsApi: AnnotationsApiClient;
  readonly vocabularyApi: VocabularyApiClient;
  readonly activityApi: ActivityApiClient;
  readonly syncApi?: SyncApiClient;
  readonly sync?: UseSyncResult;
  readonly driveApi?: DriveApiClient;
  readonly drivePickerLoader?: DrivePickerLoader;
  readonly drive?: UseDriveState;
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

function isPersistentFileStore(
  store: SessionFileStore | PersistentFileStore,
): store is PersistentFileStore {
  return "saveFile" in store && "clearCachedFile" in store && "getStorageQuota" in store;
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const {
    user = null,
    theme = user?.preferences.theme ?? "system",
    accountBusy = false,
    onThemeChange = () => {},
    onSignOut = () => {},
    activeTab,
    onSelectTab,
    activeBook,
    onOpenBook,
    onCloseBook,
    pendingBookId = null,
    onResolvePendingBook,
    libraryApi,
    annotationsApi,
    vocabularyApi,
    activityApi,
    syncApi,
    sync: externalSync,
    driveApi,
    drivePickerLoader,
    drive: externalDrive,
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

  const library = useLibrary({
    api: libraryApi,
    fileStore,
    autoLoad: autoLoadLibrary,
  });
  const catalog = useCatalog({
    apiClient: fallbackCatalogApi,
    ...(persistentStore !== undefined ? { fileStore: persistentStore } : {}),
    autoLoadSuggestions: false,
    onImported: () => {
      void library.refresh();
    },
  });
  const catalogSuggestions =
    catalog.suggestions.length > 0 ? catalog.suggestions : initialCatalogSuggestions;
  const libraryLoadStartedRef = useRef(false);
  useEffect(() => {
    if (library.loading) {
      libraryLoadStartedRef.current = true;
    }
  }, [library.loading]);
  useEffect(() => {
    if (!pendingBookId || !onResolvePendingBook) {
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
    onResolvePendingBook,
    pendingBookId,
  ]);
  const annotations = useAnnotations(annotationsApi, { autoLoad: autoLoadAnnotations });
  const activity = useActivity(activityApi, { autoLoad: autoLoadActivity });
  const homeVocab = useVocabulary(vocabularyApi, {
    autoLoad: autoLoadVocabulary,
    limit: 100,
  });
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [readerModeActive, setReaderModeActive] = useState(false);
  const isReaderModeFullBleed = activeBook !== null && readerModeActive;

  useEffect(() => {
    if (activeBook === null && readerModeActive) {
      setReaderModeActive(false);
    }
  }, [activeBook, readerModeActive]);

  const homeBooks = library.books.length > 0 ? library.books : (initialBooks ?? []);
  const homeSortedBookIds = useMemo(
    () =>
      sortBooksForHome(homeBooks)
        .slice(0, 6)
        .map((book) => book.publicId),
    [homeBooks],
  );
  const homeSortedBookIdsKey = homeSortedBookIds.join(",");
  const lastReadBook = useMemo(() => {
    const readingBooks = homeBooks.filter((book) => book.status === "reading");
    if (readingBooks.length === 0) {
      return null;
    }
    return readingBooks.reduce((latest, candidate) =>
      candidate.updatedAt > latest.updatedAt ? candidate : latest,
    );
  }, [homeBooks]);
  const [lastReadProgress, setLastReadProgress] = useState<number | null>(null);
  const [bookProgressById, setBookProgressById] = useState<Readonly<Record<string, number | null>>>(
    {},
  );
  const fetchedProgressIdsRef = useRef<Set<string>>(new Set());
  const lastReadBookId = lastReadBook?.publicId ?? null;

  useEffect(() => {
    if (!lastReadBookId || !autoLoadLibrary) {
      setLastReadProgress(null);
      return;
    }
    let cancelled = false;
    void libraryApi
      .getProgress(lastReadBookId)
      .then((record) => {
        if (!cancelled) {
          setLastReadProgress(record?.progress ?? null);
          setBookProgressById((prev) => ({
            ...prev,
            [lastReadBookId]: record?.progress ?? null,
          }));
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLastReadProgress(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [autoLoadLibrary, lastReadBookId, libraryApi]);

  useEffect(() => {
    if (!autoLoadLibrary || homeSortedBookIdsKey === "") {
      return;
    }
    const missingIds = homeSortedBookIdsKey
      .split(",")
      .filter((id) => id.length > 0 && !fetchedProgressIdsRef.current.has(id));
    if (missingIds.length === 0) {
      return;
    }
    for (const id of missingIds) {
      fetchedProgressIdsRef.current.add(id);
    }
    let cancelled = false;
    void Promise.allSettled(
      missingIds.map(async (bookId) => {
        const record = await libraryApi.getProgress(bookId);
        return [bookId, record?.progress ?? null] as const;
      }),
    ).then((results) => {
      if (cancelled) {
        return;
      }
      const updates: Record<string, number | null> = {};
      for (const result of results) {
        if (result.status === "fulfilled") {
          updates[result.value[0]] = result.value[1];
        }
      }
      if (Object.keys(updates).length > 0) {
        setBookProgressById((prev) => ({ ...prev, ...updates }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [autoLoadLibrary, homeSortedBookIdsKey, libraryApi]);

  const [quota, setQuota] = useState<StorageQuotaInfo | null>(null);
  const [persisted, setPersisted] = useState<boolean | "unsupported" | null>(null);
  const [binaryMetaList, setBinaryMetaList] = useState<readonly BinaryMetaRecord[]>([]);

  // Phase 7: Discover, Home personalization, Private Reviews, Settings (lazy-loaded per tab/book)
  const [taxonomy, setTaxonomy] = useState<readonly DiscoveryInterest[]>([]);
  const [selectedInterestIds, setSelectedInterestIds] = useState<readonly string[]>([]);
  const [suggestions] = useState<readonly DiscoverySuggestion[]>(initialSuggestions);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSaving, setDiscoverSaving] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);
  const [discoverSettled, setDiscoverSettled] = useState(false);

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
      setDiscoverError(err instanceof Error ? err.message : "Failed to load discovery data.");
    } finally {
      setDiscoverLoading(false);
      setDiscoverSettled(true);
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
          setDiscoverError(err instanceof Error ? err.message : "Failed to save interests.");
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
      setSettingsError(err instanceof Error ? err.message : "Failed to load settings.");
      setSettingsLoaded(true);
    }
  }, [fallbackSettingsApi]);

  useEffect(() => {
    if ((activeTab === "discover" || autoLoadPhase7) && !discoverLoaded) {
      void refreshDiscover();
    }
  }, [activeTab, autoLoadPhase7, discoverLoaded, refreshDiscover]);

  useEffect(() => {
    if ((activeTab === "settings" || autoLoadPhase7) && !settingsLoaded) {
      void refreshSettings();
    }
  }, [activeTab, autoLoadPhase7, settingsLoaded, refreshSettings]);

  const libraryReady = useLoaderSettled(autoLoadLibrary, library.loading);
  const annotationsReady = useLoaderSettled(autoLoadAnnotations, annotations.loading);
  const activityReady = useLoaderSettled(autoLoadActivity, activity.loading);
  const syncReady = useLoaderSettled(autoLoadSync, sync.status === "syncing");
  const driveReady = useLoaderSettled(autoLoadDrive, drive.isLoading);
  const aiReady = useLoaderSettled(autoLoadAi, ai.loading);
  const phase7Ready = !autoLoadPhase7 || (discoverSettled && settingsLoaded);
  const workspaceReadyRef = useRef(false);
  const allLoadersSettled =
    libraryReady &&
    annotationsReady &&
    activityReady &&
    syncReady &&
    driveReady &&
    aiReady &&
    phase7Ready;

  useEffect(() => {
    if (allLoadersSettled && !workspaceReadyRef.current) {
      workspaceReadyRef.current = true;
      onReadinessChange?.(true);
    }
  }, [allLoadersSettled, onReadinessChange]);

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
          setReviewError(err instanceof Error ? err.message : "Failed to load review.");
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
          setReviewError(err instanceof Error ? err.message : "Failed to save review.");
        })
        .finally(() => {
          setReviewSaving(false);
        });
    },
    [fallbackReviewsApi],
  );

  const refreshStorageState = useCallback(async () => {
    if (!isPersistentFileStore(fileStore)) {
      return;
    }
    const [nextQuota, nextMeta] = await Promise.all([
      fileStore.getStorageQuota(),
      fileStore.listBinaryMeta(),
    ]);
    setQuota(nextQuota);
    setBinaryMetaList(nextMeta);
  }, [fileStore]);

  useEffect(() => {
    if (!autoLoadSync && !(activeTab === "activity" && activeBook === null)) {
      return;
    }
    void refreshStorageState();
  }, [activeBook, activeTab, autoLoadSync, refreshStorageState]);

  const storageEntries: readonly OfflineStorageEntry[] = useMemo(() => {
    const titleById = new Map(homeBooks.map((book) => [book.publicId, book.title]));
    return binaryMetaList.map((meta) => ({
      publicId: meta.publicId,
      title: titleById.get(meta.publicId) ?? meta.publicId,
      status: meta.status,
      sizeBytes: meta.sizeBytes,
      updatedAt: meta.updatedAt,
    }));
  }, [binaryMetaList, homeBooks]);

  const handleRequestPersist = useCallback(() => {
    if (!isPersistentFileStore(fileStore)) {
      setPersisted("unsupported");
      return;
    }
    void fileStore.requestPersistentStorage().then((result) => {
      setPersisted(result);
    });
  }, [fileStore]);

  const handleClearCachedFile = useCallback(
    (publicId: string) => {
      if (!isPersistentFileStore(fileStore)) {
        fileStore.delete(publicId);
        return;
      }
      void fileStore.clearCachedFile(publicId).then(() => refreshStorageState());
    },
    [fileStore, refreshStorageState],
  );

  const handleReselectFile = useCallback(
    (publicId: string, file: File) => {
      if (!isPersistentFileStore(fileStore)) {
        void library.attachFileForBook(publicId, file);
        return;
      }
      void fileStore.saveFile(publicId, file).then(() => refreshStorageState());
    },
    [fileStore, library, refreshStorageState],
  );

  const syncChipProps = {
    status: sync.status,
    pendingCount: sync.pendingCount,
    conflictCount: sync.conflicts.length,
    lastSyncAt: sync.lastSyncAt,
    errorMessage: sync.errorMessage,
    onSyncNow: () => void sync.syncNow(),
  };

  return (
    <TooltipProvider>
      <div className="flex min-h-svh w-full flex-col bg-[var(--background)] text-[var(--foreground)]">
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

        <div className="flex flex-1 min-w-0">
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
                ? "min-w-0 flex-1 box-border p-0"
                : "min-w-0 flex-1 box-border px-6 py-8 sm:px-10 sm:py-10 lg:px-16 lg:py-12"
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

            <AnimatePresence mode="wait">
              <motion.div
                key={activeBook ? `book:${activeBook.publicId}` : `tab:${activeTab}`}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                {activeBook ? (
                  <>
                    <ReaderShell
                      book={activeBook}
                      api={libraryApi}
                      fileStore={fileStore}
                      onBack={() => {
                        setReaderModeActive(false);
                        onCloseBook();
                      }}
                      onReaderModeChange={setReaderModeActive}
                      annotationsApi={annotationsApi}
                      vocabularyApi={vocabularyApi}
                      {...(trackReadingActivity ? { activityApi } : {})}
                      autoLoadAnnotations={autoLoadAnnotations}
                      onRequestAi={(draft) => void ai.requestWithConsent(draft)}
                      aiBusy={ai.loading}
                      {...(ai.result?.task === "define"
                        ? { defaultAiDefinition: ai.result.outputText }
                        : {})}
                      review={activeReview}
                      reviewSaving={reviewSaving}
                      reviewError={reviewError}
                      onLoadReview={handleLoadReview}
                      onSaveReview={handleSaveReview}
                    />
                    {ai.error !== null && (
                      <AiUnavailableBanner
                        error={ai.error}
                        onRetry={() => void ai.confirmConsentAndSend()}
                        onDismiss={() => ai.clearResult()}
                      />
                    )}
                    {ai.pendingConsent !== null && (
                      <AiConsentDialog
                        pendingConsent={ai.pendingConsent}
                        loading={ai.loading}
                        onConfirm={() => void ai.confirmConsentAndSend()}
                        onCancel={() => ai.cancelConsent()}
                      />
                    )}
                    {ai.result !== null && (
                      <AiResultPanel result={ai.result} onClose={() => ai.clearResult()} />
                    )}
                  </>
                ) : activeTab === "home" ? (
                  <HomeView
                    books={homeBooks}
                    booksHasMore={library.hasMoreBooks}
                    lastReadBook={lastReadBook}
                    lastReadProgress={lastReadProgress}
                    bookProgressById={bookProgressById}
                    summary={activity.summary}
                    goals={activity.goals}
                    vocabEntries={homeVocab.entries}
                    vocabHasMore={homeVocab.nextCursor !== null}
                    suggestions={suggestions}
                    catalogSuggestions={catalogSuggestions}
                    importingCatalogId={catalog.importingId}
                    personalizedHome={personalizedHome}
                    userName={user?.displayName ?? null}
                    onOpenBook={onOpenBook}
                    onNavigate={onSelectTab}
                    onAddCatalogBook={(book, preferredFormat) => {
                      void catalog.addToLibrary(book, preferredFormat);
                    }}
                  />
                ) : activeTab === "library" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <LibraryView
                      api={libraryApi}
                      fileStore={fileStore}
                      library={library}
                      bookProgressById={bookProgressById}
                      onOpenBook={onOpenBook}
                      autoLoad={autoLoadLibrary}
                    />
                  </div>
                ) : activeTab === "annotations" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <AnnotationsReviewView
                      annotations={annotations}
                      books={homeBooks}
                      onJumpToAnchor={(annotation) => {
                        const target = homeBooks.find((b) => b.publicId === annotation.bookId);
                        if (target) {
                          onOpenBook(target);
                        } else {
                          navigateToRoute({ tab: "library", bookId: annotation.bookId });
                        }
                      }}
                    />
                  </div>
                ) : activeTab === "vocabulary" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <VocabularyView api={vocabularyApi} autoLoad={autoLoadVocabulary} />
                  </div>
                ) : activeTab === "drive" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    {(!drive.status || drive.status.status === "disconnected") && (
                      <DriveConnectStep
                        busy={drive.isBusy || drive.isLoading}
                        error={drive.error}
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
                      books={homeBooks}
                      onOpenBook={onOpenBook}
                      onBookImported={() => void library.refresh()}
                      onBookDownloaded={(book) => {
                        void refreshStorageState();
                        onOpenBook(book);
                      }}
                    />
                  </div>
                ) : activeTab === "discover" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <DiscoverView
                      taxonomy={taxonomy}
                      selectedInterestIds={selectedInterestIds}
                      suggestions={suggestions}
                      catalogSuggestions={catalogSuggestions}
                      catalogSearchResults={catalog.searchResults}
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
                      onLoadCatalogSuggestions={(filter) => void catalog.loadSuggestions(filter)}
                      onSearchCatalog={(query) => void catalog.search(query)}
                      onAddCatalogBook={(book, preferredFormat) => {
                        void catalog.addToLibrary(book, preferredFormat);
                      }}
                    />
                  </div>
                ) : activeTab === "settings" ? (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <SettingsView
                      api={wrappedSettingsApi}
                      {...(loadedPrivacy !== undefined ? { initialPrivacy: loadedPrivacy } : {})}
                      initialExportJobs={loadedExportJobs}
                      initialDeletionStatus={loadedDeletionStatus}
                      loadError={settingsError}
                      onRetryLoad={() => void refreshSettings()}
                      {...(onClearLocalData ? { onClearLocalData } : {})}
                    />
                  </div>
                ) : (
                  <div className="mx-auto w-full max-w-[1000px]">
                    <ActivityView
                      api={activityApi}
                      activity={activity}
                      autoLoad={autoLoadActivity}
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
                      onRequestPersist={handleRequestPersist}
                      onClearCachedFile={handleClearCachedFile}
                      onReselectFile={handleReselectFile}
                    />
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </main>
        </div>
      </div>
    </TooltipProvider>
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

export function App({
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
  const {
    apiBaseUrl,
    googleClientId,
    googlePickerApiKey,
    autoLoadSession: envAutoLoadSession,
  } = getWebEnv();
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
  const [desktopBridge] = useState<LectorDesktopBridge | null>(() => getDesktopBridge());
  const [desktopAppInfo, setDesktopAppInfo] = useState<DesktopAppInfo | null>(null);
  const [desktopStorageStatus, setDesktopStorageStatus] = useState<DesktopAuthStorageStatus | null>(
    null,
  );
  const [desktopOAuthBusy, setDesktopOAuthBusy] = useState(false);
  const [desktopOAuthMessage, setDesktopOAuthMessage] = useState<string | null>(null);
  const [legalRoute, setLegalRoute] = useState<LegalRoute | null>(() =>
    typeof window !== "undefined" ? parseLegalRoute(window.location.hash) : null,
  );
  const [activeTab, setActiveTab] = useState<AppTab>(() => initialTab ?? readCurrentRoute().tab);
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [pendingBookId, setPendingBookId] = useState<string | null>(
    () => readCurrentRoute().bookId,
  );
  const [logoutWarningOpen, setLogoutWarningOpen] = useState(false);

  const logoutResolverRef = useRef<((proceed: boolean) => void) | null>(null);

  const authApi = useMemo(() => createAuthApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const libraryApi = useMemo(() => createLibraryApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const annotationsApi = useMemo(
    () => createAnnotationsApiClient({ baseUrl: apiBaseUrl }),
    [apiBaseUrl],
  );
  const vocabularyApi = useMemo(
    () => createVocabularyApiClient({ baseUrl: apiBaseUrl }),
    [apiBaseUrl],
  );
  const activityApi = useMemo(() => createActivityApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const syncApi = useMemo(() => createSyncApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const driveApi = useMemo(() => createDriveApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const aiApi = useMemo(() => createAiApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const discoverApi = useMemo(() => createDiscoverApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const catalogApi = useMemo(() => createCatalogApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const reviewsApi = useMemo(() => createReviewsApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const settingsApi = useMemo(() => createSettingsApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const drivePickerLoader = useMemo(
    () => createDrivePickerLoader({ apiKey: googlePickerApiKey }),
    [googlePickerApiKey],
  );
  const accountId = authUser?.id ?? null;
  const accountFileStore = useMemo(() => {
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return {
        store: createPersistentFileStore(),
        localAiCache: undefined as LocalAiCache | undefined,
        close: () => {},
      };
    }
    let storePromise: Promise<IdbStore> | null = null;
    let aiCachePromise: Promise<LocalAiCache> | null = null;
    let closed = false;
    const getStore = (): Promise<IdbStore> => {
      if (storePromise === null) {
        const created = openIdbStore({ accountId });
        storePromise = created;
        return created;
      }
      return storePromise;
    };
    const getAiCache = (): Promise<LocalAiCache> => {
      if (aiCachePromise === null) {
        aiCachePromise = getStore().then((store) => createLocalAiCache(store));
      }
      return aiCachePromise;
    };
    const localAiCache: LocalAiCache = {
      async get(input, now) {
        return (await getAiCache()).get(input, now);
      },
      async set(input, value, ttlMs, now) {
        return (await getAiCache()).set(input, value, ttlMs, now);
      },
      async clear() {
        await (await getAiCache()).clear();
      },
      async pruneExpired(now) {
        return (await getAiCache()).pruneExpired(now);
      },
    };
    const metaStore: BinaryMetaStorePort = {
      async getBinaryMeta(publicId) {
        return (await getStore()).getBinaryMeta(publicId);
      },
      async putBinaryMeta(record) {
        await (await getStore()).putBinaryMeta(record);
      },
      async listBinaryMeta() {
        return (await getStore()).listBinaryMeta();
      },
      async deleteBinaryMeta(publicId) {
        await (await getStore()).deleteBinaryMeta(publicId);
      },
    };
    return {
      store: createPersistentFileStore({ metaStore }),
      localAiCache,
      close: () => {
        if (closed) return;
        closed = true;
        aiCachePromise = null;
        if (storePromise) {
          void storePromise.then((db) => db.close()).catch(() => {});
          storePromise = null;
        }
      },
    };
  }, [accountId]);
  const fileStore = accountFileStore.store;
  const localAiCache = accountFileStore.localAiCache;

  useEffect(() => {
    return () => {
      accountFileStore.close();
    };
  }, [accountFileStore]);

  const sync = useSync({
    api: syncApi,
    accountId,
    autoLoadSync: authView === "ready" && resolvedAutoLoadSync,
  });

  const drive = useDrive({
    driveApi,
    fileStore,
    pickerLoader: drivePickerLoader,
    autoLoad: authView === "ready" && resolvedAutoLoadDrive,
  });

  const handledDriveCallbackRef = useRef(false);
  useEffect(() => {
    if (authView !== "ready" || handledDriveCallbackRef.current) {
      return;
    }
    if (typeof window === "undefined") {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    const code = params.get("drive_code");
    const state = params.get("drive_state");
    if (!code || !state) {
      return;
    }
    handledDriveCallbackRef.current = true;
    params.delete("drive_code");
    params.delete("drive_state");
    const nextSearch = params.toString();
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(null, "", nextUrl);
    setActiveTab("drive");
    setPendingBookId(null);
    navigateToRoute({ tab: "drive", bookId: null }, { replace: true });
    void drive.completeConnect({ code, state });
  }, [authView, drive]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }
    const handleLegalHashChange = () => {
      setLegalRoute(parseLegalRoute(window.location.hash));
    };
    window.addEventListener("hashchange", handleLegalHashChange);
    window.addEventListener("popstate", handleLegalHashChange);
    return () => {
      window.removeEventListener("hashchange", handleLegalHashChange);
      window.removeEventListener("popstate", handleLegalHashChange);
    };
  }, []);

  useEffect(() => {
    return subscribeRouteChange((route) => {
      if (typeof window !== "undefined" && parseLegalRoute(window.location.hash) !== null) {
        return;
      }
      setActiveTab(route.tab);
      if (route.bookId === null) {
        setPendingBookId(null);
        setActiveBook(null);
        return;
      }
      setPendingBookId(route.bookId);
    });
  }, []);

  const handleLegalBack = useCallback(() => {
    const targetHash = authView === "ready" ? "#/home" : "#/";
    setLegalRoute(null);
    if (authView === "ready") {
      setActiveBook(null);
      setPendingBookId(null);
      setActiveTab("home");
    }
    if (typeof window !== "undefined") {
      window.location.hash = targetHash;
    }
  }, [authView]);

  const handleSelectTab = useCallback((tab: AppTab) => {
    setActiveBook(null);
    setPendingBookId(null);
    setActiveTab(tab);
    navigateToRoute({ tab, bookId: null });
  }, []);

  const handleOpenBook = useCallback((book: BookRecord) => {
    setPendingBookId(null);
    setActiveBook(book);
    navigateToRoute({ tab: "library", bookId: book.publicId });
  }, []);

  const handleCloseBook = useCallback(() => {
    setPendingBookId(null);
    setActiveBook(null);
    navigateToRoute({ tab: activeTab, bookId: null });
  }, [activeTab]);

  const handleResolvePendingBook = useCallback((book: BookRecord | null) => {
    setPendingBookId(null);
    if (book) {
      setActiveBook(book);
      return;
    }
    setActiveBook(null);
    setActiveTab("library");
    navigateToRoute({ tab: "library", bookId: null }, { replace: true });
  }, []);

  const handleAuthStateChange = useCallback((view: AuthView, user: UserProfile | null) => {
    setAuthView(view);
    setAuthUser(user);
    if (view !== "loading") {
      setSessionChecked(true);
    }
    if (view !== "ready") {
      setWorkspaceReady(false);
      setActiveBook(null);
      setPendingBookId(null);
      setActiveTab("home");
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

  const isAppReady =
    legalRoute !== null || (authView !== "loading" && (authView !== "ready" || workspaceReady));
  const splashLoadingMessage =
    authView === "loading"
      ? "Verifying session…"
      : authView === "ready" && !workspaceReady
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
        setAuthUser(null);
        setAuthView("signed_out");
      } catch {
        // Keep current session visible on failure so user can retry.
      } finally {
        setAccountBusy(false);
      }
    })();
  }, [accountBusy, authApi, handleBeforeLogout]);

  const handleClearLocalData = useCallback(() => {
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return;
    }
    accountFileStore.close();
    void deleteAccountDatabase(accountId).catch(() => {});
  }, [accountFileStore, accountId]);

  useEffect(() => {
    if (!desktopBridge) {
      return;
    }
    let cancelled = false;
    void desktopBridge
      .getAppInfo()
      .then((res) => {
        if (!cancelled && res.ok) {
          setDesktopAppInfo(res.data);
        }
      })
      .catch(() => {});
    void desktopBridge
      .getAuthStorageStatus()
      .then((res) => {
        if (!cancelled && res.ok) {
          setDesktopStorageStatus(res.data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [desktopBridge]);

  const handleDesktopSignIn = useCallback(() => {
    if (!desktopBridge || desktopOAuthBusy) {
      return;
    }
    setDesktopOAuthBusy(true);
    setDesktopOAuthMessage(null);
    void desktopBridge
      .startOAuth()
      .then((res) => {
        if (!res.ok) {
          setDesktopOAuthMessage("Desktop sign-in failed. Please try again.");
          return;
        }
        if (res.data.status === "unconfigured") {
          setDesktopOAuthMessage("Desktop Google sign-in is not configured in this build.");
        } else if (res.data.status === "failed") {
          setDesktopOAuthMessage("Desktop Google sign-in failed. Please try again.");
        } else if (res.data.status === "cancelled") {
          setDesktopOAuthMessage("Desktop Google sign-in was cancelled.");
        }
      })
      .catch(() => {
        setDesktopOAuthMessage("Desktop sign-in failed. Please try again.");
      })
      .finally(() => {
        setDesktopOAuthBusy(false);
      });
  }, [desktopBridge, desktopOAuthBusy]);

  const showAuthStage = authView !== "ready";

  return (
    <MotionConfig reducedMotion="user">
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
        ) : showAuthStage ? (
          <div className="lector-split-shell grid min-h-svh w-full grid-cols-1 lg:grid-cols-2">
            <motion.main
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
              className="relative box-border flex min-h-svh w-full flex-col px-6 py-6 sm:px-10 sm:py-8"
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
                />

                {desktopBridge && (
                  <aside
                    role="status"
                    className="mt-6 flex w-full max-w-[380px] flex-col items-center gap-2.5 rounded-[16px] bg-[var(--surface-soft)] px-4 py-3 text-center font-sans text-[0.8125rem] text-[var(--muted-foreground)]"
                  >
                    <Badge variant="neutral" className="bg-[var(--background)]/75">
                      Desktop ({desktopAppInfo?.signingStatus ?? "unsigned_alpha"})
                    </Badge>
                    {desktopStorageStatus && !desktopStorageStatus.persistentAllowed && (
                      <p className="m-0 text-[0.75rem] leading-snug text-[var(--muted-foreground)]">
                        {desktopStorageStatus.warning ??
                          "OS keyring unavailable; credentials are stored for this session only."}
                      </p>
                    )}
                    <Button
                      variant="secondary"
                      size="sm"
                      className="bg-[var(--background)] hover:bg-[var(--surface-hover)]"
                      onClick={handleDesktopSignIn}
                      disabled={desktopOAuthBusy}
                    >
                      Sign in with Google (Desktop)
                    </Button>
                    {desktopOAuthMessage && (
                      <p className="m-0 text-[0.75rem] text-[var(--muted-foreground)]">
                        {desktopOAuthMessage}
                      </p>
                    )}
                  </aside>
                )}
              </div>
            </motion.main>
            <aside
              aria-hidden="true"
              className="hidden box-border lg:block lg:h-svh lg:p-4 lg:pl-0"
            >
              <ReadingVideoPanel />
            </aside>
          </div>
        ) : (
          <AppWorkspace
            key={authUser?.id ?? "signed-out"}
            user={authUser}
            theme={currentTheme}
            accountBusy={accountBusy}
            onThemeChange={handleThemeChange}
            onSignOut={handleSignOut}
            activeTab={activeTab}
            onSelectTab={handleSelectTab}
            activeBook={activeBook}
            onOpenBook={handleOpenBook}
            onCloseBook={handleCloseBook}
            pendingBookId={pendingBookId}
            onResolvePendingBook={handleResolvePendingBook}
            libraryApi={libraryApi}
            annotationsApi={annotationsApi}
            vocabularyApi={vocabularyApi}
            activityApi={activityApi}
            syncApi={syncApi}
            sync={sync}
            driveApi={driveApi}
            drivePickerLoader={drivePickerLoader}
            drive={drive}
            aiApi={aiApi}
            discoverApi={discoverApi}
            catalogApi={catalogApi}
            reviewsApi={reviewsApi}
            settingsApi={settingsApi}
            onClearLocalData={handleClearLocalData}
            {...(localAiCache !== undefined ? { localAiCache } : {})}
            accountId={authUser?.id ?? null}
            fileStore={fileStore}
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
      </AppShell>
    </MotionConfig>
  );
}
