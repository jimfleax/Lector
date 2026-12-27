export interface DriveConnectStepProps {
  readonly busy?: boolean;
  readonly error?: string | null;
  readonly onConnect: () => void;
  readonly onSkip: () => void;
}

export function DriveConnectStep(props: DriveConnectStepProps) {
  const { busy = false, error = null, onConnect, onSkip } = props;

  return (
    <section
      aria-label="Connect Google Drive"
      style={{
        border: "1px solid #d4d4d8",
        borderRadius: 6,
        padding: "0.75rem",
        margin: "1rem 0",
      }}
    >
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}>Connect Google Drive (optional)</h2>
      <p style={{ margin: "0 0 0.5rem" }}>
        Connect your Google Drive to keep ebooks in your own cloud folder. You can skip this step
        and continue reading local files.
      </p>
      <p style={{ margin: "0 0 0.75rem", fontSize: "0.85rem", color: "#52525b" }}>
        Scope disclosure: Lector requests only the <code>drive.file</code> scope. Lector can only
        access files it creates or files you explicitly pick, and never scans unrelated Drive files.
      </p>
      {error && (
        <p role="alert" style={{ margin: "0 0 0.75rem", color: "#991b1b" }}>
          {error}
        </p>
      )}
      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <button type="button" disabled={busy} onClick={onConnect}>
          Connect Google Drive
        </button>
        <button type="button" disabled={busy} onClick={onSkip}>
          Skip for now
        </button>
      </div>
    </section>
  );
}
