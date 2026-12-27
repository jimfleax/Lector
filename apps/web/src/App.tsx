import { AppShell } from "@lector/ui";
import { AuthPanel } from "./auth/AuthPanel.js";
import { getWebEnv } from "./env.js";

export function App() {
  const { googleClientId } = getWebEnv();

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
          {...(googleClientId !== undefined ? { googleClientId } : {})}
        />
      </main>
    </AppShell>
  );
}
