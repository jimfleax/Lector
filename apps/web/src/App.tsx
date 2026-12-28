import type {
  BookRecord,
  BookReview,
  DeletionStatusData,
  DiscoveryInterest,
  DiscoverySuggestion,
  ExportJob,
  PrivacySettings,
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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { DiscoverView } from "./discover/DiscoverView.js";
import { type DiscoverApiClient, createDiscoverApiClient } from "./discover/discover-api.js";
import { DriveConnectStep } from "./drive/DriveConnectStep.js";
import { DrivePanel } from "./drive/DrivePanel.js";
import { type DriveApiClient, createDriveApiClient } from "./drive/api.js";
import { type DrivePickerLoader, createDrivePickerLoader } from "./drive/picker-loader.js";
import { type UseDriveState, useDrive } from "./drive/useDrive.js";
import { getWebEnv } from "./env.js";
import { HomeView } from "./home/HomeView.js";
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
import { SettingsView } from "./settings/SettingsView.js";
import { type SettingsApiClient, createSettingsApiClient } from "./settings/settings-api.js";
import { ConflictResolutionPanel } from "./sync/ConflictResolutionPanel.js";
import { LogoutWarningDialog } from "./sync/LogoutWarningDialog.js";
import { type OfflineStorageEntry, OfflineStoragePanel } from "./sync/OfflineStoragePanel.js";
import { SyncStatusBar } from "./sync/SyncStatusBar.js";
import { type SyncApiClient, createSyncApiClient } from "./sync/api.js";
import { type UseSyncResult, runLogoutGate, useSync } from "./sync/useSync.js";
import { VocabularyView } from "./vocabulary/VocabularyView.js";
import { type VocabularyApiClient, createVocabularyApiClient } from "./vocabulary/api.js";

export type AppTab =
  | "home"
  | "library"
  | "annotations"
  | "vocabulary"
  | "activity"
  | "drive"
  | "discover"
  | "settings";

const NAV_ITEMS: readonly { readonly id: AppTab; readonly label: string }[] = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
  { id: "annotations", label: "Annotations" },
  { id: "vocabulary", label: "Vocabulary" },
  { id: "activity", label: "Activity" },
  { id: "drive", label: "Drive" },
  { id: "discover", label: "Discover" },
  { id: "settings", label: "Settings" },
];

export interface AppWorkspaceProps {
  readonly activeTab: AppTab;
  readonly onSelectTab: (tab: AppTab) => void;
  readonly activeBook: BookRecord | null;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly onCloseBook: () => void;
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
  readonly reviewsApi?: ReviewsApiClient;
  readonly settingsApi?: SettingsApiClient;
  readonly onClearLocalData?: () => void;
  readonly accountId?: string | null;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly initialBooks?: readonly BookRecord[];
  readonly initialSuggestions?: readonly DiscoverySuggestion[];
  readonly initialPersonalizedHome?: boolean;
  /** Defaults to false until e2e mocks POST /reading-sessions (unconfigured API returns 503). */
  readonly trackReadingActivity?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected sync fetches. */
  readonly autoLoadSync?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected Drive fetches. */
  readonly autoLoadDrive?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected AI fetches. */
  readonly autoLoadAi?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected Phase 7 fetches on mount. */
  readonly autoLoadPhase7?: boolean;
}

function isPersistentFileStore(
  store: SessionFileStore | PersistentFileStore,
): store is PersistentFileStore {
  return "saveFile" in store && "clearCachedFile" in store && "getStorageQuota" in store;
}

export function AppWorkspace(props: AppWorkspaceProps) {
  const {
    activeTab,
    onSelectTab,
    activeBook,
    onOpenBook,
    onCloseBook,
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
    reviewsApi,
    settingsApi,
    onClearLocalData,
    accountId = null,
    fileStore,
    initialBooks,
    initialSuggestions = [],
    initialPersonalizedHome = true,
    trackReadingActivity = false,
    autoLoadSync = false,
    autoLoadDrive = false,
    autoLoadAi = false,
    autoLoadPhase7 = false,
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
    autoLoad: false,
  });
  const annotations = useAnnotations(annotationsApi, { autoLoad: false });
  const activity = useActivity(activityApi, { autoLoad: false });

  const homeBooks = library.books.length > 0 ? library.books : (initialBooks ?? []);

  const [quota, setQuota] = useState<StorageQuotaInfo | null>(null);
  const [persisted, setPersisted] = useState<boolean | "unsupported" | null>(null);
  const [binaryMetaList, setBinaryMetaList] = useState<readonly BinaryMetaRecord[]>([]);

  // Phase 7: Discover, Home personalization, Private Reviews, Settings (lazy-loaded per tab/book)
  const [taxonomy, setTaxonomy] = useState<readonly DiscoveryInterest[]>([]);
  const [selectedInterestIds, setSelectedInterestIds] = useState<readonly string[]>([]);
  const [suggestions, setSuggestions] =
    useState<readonly DiscoverySuggestion[]>(initialSuggestions);
  const [catalogVersion, setCatalogVersion] = useState<string | undefined>(undefined);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [discoverSaving, setDiscoverSaving] = useState(false);
  const [discoverError, setDiscoverError] = useState<string | null>(null);
  const [discoverLoaded, setDiscoverLoaded] = useState(false);

  const [personalizedHome, setPersonalizedHome] = useState<boolean>(initialPersonalizedHome);
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [loadedPrivacy, setLoadedPrivacy] = useState<PrivacySettings | undefined>(undefined);
  const [loadedExportJobs, setLoadedExportJobs] = useState<readonly ExportJob[]>([]);
  const [loadedDeletionStatus, setLoadedDeletionStatus] = useState<DeletionStatusData | null>(null);
  const [settingsLoaded, setSettingsLoaded] = useState(false);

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
      const [interestsData, suggestionsData] = await Promise.all([
        fallbackDiscoverApi.getInterests(),
        fallbackDiscoverApi.getSuggestions(),
      ]);
      setTaxonomy(interestsData.taxonomy);
      setSelectedInterestIds(interestsData.selectedInterestIds);
      setSuggestions(suggestionsData.suggestions);
      setCatalogVersion(suggestionsData.catalogVersion);
      setDiscoverLoaded(true);
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : "Failed to load discovery data.");
    } finally {
      setDiscoverLoading(false);
    }
  }, [fallbackDiscoverApi]);

  const handleSaveInterests = useCallback(
    (interestIds: string[]) => {
      setDiscoverSaving(true);
      setDiscoverError(null);
      void fallbackDiscoverApi
        .updateInterests(interestIds)
        .then(async (updated) => {
          setTaxonomy(updated.taxonomy);
          setSelectedInterestIds(updated.selectedInterestIds);
          const nextSuggestions = await fallbackDiscoverApi.getSuggestions();
          setSuggestions(nextSuggestions.suggestions);
          setCatalogVersion(nextSuggestions.catalogVersion);
        })
        .catch((err) => {
          setDiscoverError(err instanceof Error ? err.message : "Failed to save interests.");
        })
        .finally(() => {
          setDiscoverSaving(false);
        });
    },
    [fallbackDiscoverApi],
  );

  const refreshSettings = useCallback(async () => {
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
      setSettingsVersion((v) => v + 1);
    } catch {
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

  const handleLoadReview = useCallback(
    (bookId: string) => {
      setReviewError(null);
      void fallbackReviewsApi
        .getBookReview(bookId)
        .then((loaded) => {
          setActiveReview(loaded);
        })
        .catch(() => {
          setActiveReview(null);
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

  return (
    <>
      <SyncStatusBar
        status={sync.status}
        pendingCount={sync.pendingCount}
        conflictCount={sync.conflicts.length}
        lastSyncAt={sync.lastSyncAt}
        errorMessage={sync.errorMessage}
        onSyncNow={() => void sync.syncNow()}
      />

      <ConflictResolutionPanel
        conflicts={sync.conflicts}
        busy={sync.busy}
        onResolve={(conflictId, choice, expectedServerRevision, mergedPayload) => {
          void sync.resolveConflict(conflictId, choice, expectedServerRevision, mergedPayload);
        }}
      />

      <nav
        aria-label="Primary"
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          margin: "1rem 0",
        }}
      >
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={activeTab === item.id && activeBook === null ? "page" : undefined}
            onClick={() => {
              onCloseBook();
              onSelectTab(item.id);
            }}
          >
            {item.label}
          </button>
        ))}
      </nav>

      {activeBook ? (
        <>
          <ReaderShell
            book={activeBook}
            api={libraryApi}
            fileStore={fileStore}
            onBack={onCloseBook}
            annotationsApi={annotationsApi}
            vocabularyApi={vocabularyApi}
            {...(trackReadingActivity ? { activityApi } : {})}
            autoLoadAnnotations={false}
            onRequestAi={(draft) => void ai.requestWithConsent(draft)}
            aiBusy={ai.loading}
            {...(ai.result !== null ? { defaultAiDefinition: ai.result.outputText } : {})}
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
          summary={activity.summary}
          goals={activity.goals}
          suggestions={suggestions}
          personalizedHome={personalizedHome}
          onOpenBook={onOpenBook}
          onNavigate={onSelectTab}
        />
      ) : activeTab === "library" ? (
        <LibraryView
          api={libraryApi}
          fileStore={fileStore}
          library={library}
          onOpenBook={onOpenBook}
          autoLoad={false}
        />
      ) : activeTab === "annotations" ? (
        <AnnotationsReviewView annotations={annotations} />
      ) : activeTab === "vocabulary" ? (
        <VocabularyView api={vocabularyApi} autoLoad={false} />
      ) : activeTab === "drive" ? (
        <>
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
        </>
      ) : activeTab === "discover" ? (
        <DiscoverView
          taxonomy={taxonomy}
          selectedInterestIds={selectedInterestIds}
          suggestions={suggestions}
          {...(catalogVersion !== undefined ? { catalogVersion } : {})}
          loading={discoverLoading}
          saving={discoverSaving}
          error={discoverError}
          onSaveInterests={handleSaveInterests}
          onRefreshSuggestions={() => void refreshDiscover()}
        />
      ) : activeTab === "settings" ? (
        <SettingsView
          key={settingsVersion}
          api={wrappedSettingsApi}
          {...(loadedPrivacy !== undefined ? { initialPrivacy: loadedPrivacy } : {})}
          initialExportJobs={loadedExportJobs}
          initialDeletionStatus={loadedDeletionStatus}
          {...(onClearLocalData ? { onClearLocalData } : {})}
        />
      ) : (
        <>
          <ActivityView api={activityApi} activity={activity} autoLoad={false} />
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
        </>
      )}
    </>
  );
}

export interface AppProps {
  /** Defaults to getWebEnv().autoLoadSession (true unless VITE_AUTO_LOAD_SESSION=false/0). */
  readonly autoLoadSession?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected sync fetches. */
  readonly autoLoadSync?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected Drive fetches. */
  readonly autoLoadDrive?: boolean;
  /** Defaults to false so unconfigured CI e2e emits 0 unexpected AI fetches. */
  readonly autoLoadAi?: boolean;
}

export function App({
  autoLoadSession,
  autoLoadSync = false,
  autoLoadDrive = false,
  autoLoadAi = false,
}: AppProps = {}) {
  const {
    apiBaseUrl,
    googleClientId,
    googlePickerApiKey,
    autoLoadSession: envAutoLoadSession,
  } = getWebEnv();
  const resolvedAutoLoadSession = autoLoadSession ?? envAutoLoadSession;
  const [authView, setAuthView] = useState<AuthView>("signed_out");
  const [authUser, setAuthUser] = useState<UserProfile | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>("library");
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);
  const [logoutWarningOpen, setLogoutWarningOpen] = useState(false);

  const logoutResolverRef = useRef<((proceed: boolean) => void) | null>(null);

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
    autoLoadSync: authView === "ready" && autoLoadSync,
  });

  const drive = useDrive({
    driveApi,
    fileStore,
    pickerLoader: drivePickerLoader,
    autoLoad: authView === "ready" && autoLoadDrive,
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
    void drive.completeConnect({ code, state });
  }, [authView, drive]);

  const handleAuthStateChange = useCallback((view: AuthView, user: UserProfile | null) => {
    setAuthView(view);
    setAuthUser(user);
    if (view !== "ready") {
      setActiveBook(null);
      setActiveTab("library");
    }
  }, []);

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

  const handleClearLocalData = useCallback(() => {
    if (!accountId || typeof globalThis.indexedDB === "undefined") {
      return;
    }
    accountFileStore.close();
    void deleteAccountDatabase(accountId).catch(() => {});
  }, [accountFileStore, accountId]);

  return (
    <AppShell>
      <main
        style={{
          maxWidth: 720,
          margin: "4rem auto",
          padding: "0 1.5rem",
          boxSizing: "border-box",
        }}
      >
        <h1>Lector</h1>
        <p style={{ marginBottom: "1.5rem", color: "#52525b" }}>
          India-first, non-commercial alpha reading workspace.
        </p>
        {/* autoLoadSession defaults to true via getWebEnv() (CI e2e sets VITE_AUTO_LOAD_SESSION=false); autoLoadSync stays false by default */}
        <AuthPanel
          autoLoadSession={resolvedAutoLoadSession}
          onAuthStateChange={handleAuthStateChange}
          onBeforeLogout={handleBeforeLogout}
          {...(googleClientId !== undefined ? { googleClientId } : {})}
        />

        <LogoutWarningDialog
          open={logoutWarningOpen}
          pendingCount={sync.pendingCount}
          onCancel={handleCancelLogout}
          onConfirm={handleConfirmLogout}
        />

        {authView === "ready" && (
          <AppWorkspace
            key={authUser?.id ?? "signed-out"}
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            activeBook={activeBook}
            onOpenBook={setActiveBook}
            onCloseBook={() => setActiveBook(null)}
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
            reviewsApi={reviewsApi}
            settingsApi={settingsApi}
            onClearLocalData={handleClearLocalData}
            {...(localAiCache !== undefined ? { localAiCache } : {})}
            accountId={authUser?.id ?? null}
            fileStore={fileStore}
            autoLoadSync={autoLoadSync}
            autoLoadDrive={autoLoadDrive}
            autoLoadAi={autoLoadAi}
          />
        )}
      </main>
    </AppShell>
  );
}
