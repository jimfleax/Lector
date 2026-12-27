import type { BookRecord } from "@lector/contracts";
import { AppShell } from "@lector/ui";
import { useCallback, useMemo, useState } from "react";
import { ActivityView } from "./activity/ActivityView.js";
import { GoalsEditor } from "./activity/GoalsEditor.js";
import { type ActivityApiClient, createActivityApiClient } from "./activity/api.js";
import { useActivity } from "./activity/useActivity.js";
import { AnnotationsReviewView } from "./annotations/AnnotationsReviewView.js";
import { type AnnotationsApiClient, createAnnotationsApiClient } from "./annotations/api.js";
import { useAnnotations } from "./annotations/useAnnotations.js";
import { AuthPanel, type AuthView } from "./auth/AuthPanel.js";
import { getWebEnv } from "./env.js";
import { HomeView } from "./home/HomeView.js";
import { LibraryView } from "./library/LibraryView.js";
import { type LibraryApiClient, createLibraryApiClient } from "./library/api.js";
import { type SessionFileStore, createSessionFileStore } from "./library/session-file-store.js";
import { ReaderShell } from "./reader/ReaderShell.js";
import { VocabularyView } from "./vocabulary/VocabularyView.js";
import { type VocabularyApiClient, createVocabularyApiClient } from "./vocabulary/api.js";

export type AppTab = "home" | "library" | "annotations" | "vocabulary" | "activity";

const NAV_ITEMS: readonly { readonly id: AppTab; readonly label: string }[] = [
  { id: "home", label: "Home" },
  { id: "library", label: "Library" },
  { id: "annotations", label: "Annotations" },
  { id: "vocabulary", label: "Vocabulary" },
  { id: "activity", label: "Activity" },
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
  readonly fileStore: SessionFileStore;
  /** Defaults to false until e2e mocks POST /reading-sessions (unconfigured API returns 503). */
  readonly trackReadingActivity?: boolean;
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
    fileStore,
    trackReadingActivity = false,
  } = props;

  const annotations = useAnnotations(annotationsApi, { autoLoad: false });
  const activity = useActivity(activityApi, { autoLoad: false });

  return (
    <>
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
        <ReaderShell
          book={activeBook}
          api={libraryApi}
          fileStore={fileStore}
          onBack={onCloseBook}
          annotationsApi={annotationsApi}
          vocabularyApi={vocabularyApi}
          {...(trackReadingActivity ? { activityApi } : {})}
          autoLoadAnnotations={false}
        />
      ) : activeTab === "home" ? (
        <HomeView
          books={[]}
          summary={activity.summary}
          goals={activity.goals}
          onOpenBook={onOpenBook}
          onNavigate={onSelectTab}
        />
      ) : activeTab === "library" ? (
        <LibraryView
          api={libraryApi}
          fileStore={fileStore}
          onOpenBook={onOpenBook}
          autoLoad={false}
        />
      ) : activeTab === "annotations" ? (
        <AnnotationsReviewView annotations={annotations} />
      ) : activeTab === "vocabulary" ? (
        <VocabularyView api={vocabularyApi} autoLoad={false} />
      ) : (
        <>
          <ActivityView api={activityApi} activity={activity} autoLoad={false} />
          <GoalsEditor
            goals={activity.goals}
            saving={activity.savingGoals}
            errorMessage={activity.errorMessage}
            onSave={activity.saveGoals}
          />
        </>
      )}
    </>
  );
}

export function App() {
  const { apiBaseUrl, googleClientId } = getWebEnv();
  const [authView, setAuthView] = useState<AuthView>("signed_out");
  const [activeTab, setActiveTab] = useState<AppTab>("library");
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);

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
  const sessionFileStore = useMemo(() => createSessionFileStore(), []);

  const handleAuthStateChange = useCallback((view: AuthView) => {
    setAuthView(view);
    if (view !== "ready") {
      setActiveBook(null);
      setActiveTab("library");
    }
  }, []);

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
        {/* autoLoadSession stays false because unconfigured CI e2e API returns 503 on GET /auth/session */}
        <AuthPanel
          autoLoadSession={false}
          onAuthStateChange={handleAuthStateChange}
          {...(googleClientId !== undefined ? { googleClientId } : {})}
        />

        {authView === "ready" && (
          <AppWorkspace
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            activeBook={activeBook}
            onOpenBook={setActiveBook}
            onCloseBook={() => setActiveBook(null)}
            libraryApi={libraryApi}
            annotationsApi={annotationsApi}
            vocabularyApi={vocabularyApi}
            activityApi={activityApi}
            fileStore={sessionFileStore}
          />
        )}
      </main>
    </AppShell>
  );
}
