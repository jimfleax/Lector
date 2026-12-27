import { type SyncUiStatus, deriveSyncStatusLabel } from "./useSync.js";

export interface SyncStatusBarProps {
  readonly status: SyncUiStatus;
  readonly pendingCount: number;
  readonly conflictCount: number;
  readonly lastSyncAt: string | null;
  readonly errorMessage: string | null;
  readonly onSyncNow: () => void;
}

export function SyncStatusBar(props: SyncStatusBarProps) {
  const { status, pendingCount, conflictCount, lastSyncAt, errorMessage, onSyncNow } = props;
  const label = deriveSyncStatusLabel(status);
  const syncing = status === "syncing";

  return (
    <section
      aria-label="Sync status"
      aria-live="polite"
      style={{
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "0.5rem",
        padding: "0.5rem 0.75rem",
        margin: "0.75rem 0",
        border: "1px solid #d4d4d8",
        borderRadius: 6,
      }}
    >
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "0.5rem" }}>
        <span
          data-status={status}
          style={{
            display: "inline-block",
            padding: "0.15rem 0.5rem",
            border: "1px solid #a1a1aa",
            borderRadius: 4,
            fontSize: "0.85rem",
            fontWeight: 600,
          }}
        >
          {label}
        </span>

        {pendingCount > 0 && <span>{pendingCount} pending</span>}
        {conflictCount > 0 && (
          <span>
            {conflictCount} {conflictCount === 1 ? "conflict" : "conflicts"}
          </span>
        )}
        {lastSyncAt && (
          <span style={{ fontSize: "0.85rem", color: "#52525b" }}>Last synced: {lastSyncAt}</span>
        )}
      </div>

      <button type="button" disabled={syncing} onClick={onSyncNow}>
        {syncing ? "Syncing…" : "Sync now"}
      </button>

      {errorMessage && (
        <p role="alert" style={{ width: "100%", margin: "0.25rem 0 0", color: "#991b1b" }}>
          {errorMessage}
        </p>
      )}
    </section>
  );
}
