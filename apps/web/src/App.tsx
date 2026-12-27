import type { BookRecord } from "@lector/contracts";
import { AppShell } from "@lector/ui";
import { useCallback, useMemo, useState } from "react";
import { AuthPanel, type AuthView } from "./auth/AuthPanel.js";
import { getWebEnv } from "./env.js";
import { LibraryView } from "./library/LibraryView.js";
import { createLibraryApiClient } from "./library/api.js";
import { createSessionFileStore } from "./library/session-file-store.js";
import { ReaderShell } from "./reader/ReaderShell.js";

export function App() {
  const { apiBaseUrl, googleClientId } = getWebEnv();
  const [authView, setAuthView] = useState<AuthView>("signed_out");
  const [activeBook, setActiveBook] = useState<BookRecord | null>(null);

  const libraryApi = useMemo(() => createLibraryApiClient({ baseUrl: apiBaseUrl }), [apiBaseUrl]);
  const sessionFileStore = useMemo(() => createSessionFileStore(), []);

  const handleAuthStateChange = useCallback((view: AuthView) => {
    setAuthView(view);
    if (view !== "ready") {
      setActiveBook(null);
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
        <AuthPanel
          autoLoadSession={false}
          onAuthStateChange={handleAuthStateChange}
          {...(googleClientId !== undefined ? { googleClientId } : {})}
        />

        {authView === "ready" &&
          (activeBook ? (
            <ReaderShell
              book={activeBook}
              api={libraryApi}
              fileStore={sessionFileStore}
              onBack={() => setActiveBook(null)}
            />
          ) : (
            <LibraryView
              api={libraryApi}
              fileStore={sessionFileStore}
              onOpenBook={setActiveBook}
              autoLoad={false}
            />
          ))}
      </main>
    </AppShell>
  );
}
