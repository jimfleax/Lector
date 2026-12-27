import type { OfflineBinaryStatus, StorageQuotaInfo } from "@lector/platform-web";

export interface OfflineStorageEntry {
  readonly publicId: string;
  readonly title: string;
  readonly status: OfflineBinaryStatus;
  readonly sizeBytes?: number | undefined;
  readonly updatedAt: string;
}

export interface OfflineStoragePanelProps {
  readonly quota: StorageQuotaInfo | null;
  readonly persisted: boolean | "unsupported" | null;
  readonly entries: readonly OfflineStorageEntry[];
  readonly busy?: boolean;
  readonly onRequestPersist: () => void;
  readonly onClearCachedFile: (publicId: string) => void;
  readonly onReselectFile: (publicId: string, file: File) => void;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function statusBadgeLabel(status: OfflineBinaryStatus): string {
  switch (status) {
    case "downloaded":
      return "Cached";
    case "evicted":
      return "Evicted";
    case "missing":
      return "Re-select needed";
    case "downloading":
      return "Downloading";
    case "partial":
      return "Partial";
    case "failed":
      return "Failed";
  }
}

export function OfflineStoragePanel(props: OfflineStoragePanelProps) {
  const {
    quota,
    persisted,
    entries,
    busy = false,
    onRequestPersist,
    onClearCachedFile,
    onReselectFile,
  } = props;

  const persistedLabel =
    persisted === true
      ? "Persistent storage enabled"
      : persisted === "unsupported"
        ? "Persistent storage unsupported"
        : "Not persistent";

  return (
    <section
      aria-label="Offline storage"
      style={{
        border: "1px solid #d4d4d8",
        borderRadius: 6,
        padding: "0.75rem",
        margin: "1rem 0",
      }}
    >
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}>Offline storage</h2>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.5rem" }}>
        <span>
          Quota:{" "}
          {quota?.supported
            ? `${formatBytes(quota.usage)} / ${formatBytes(quota.quota)}`
            : "Unavailable"}
        </span>
        <span>{persistedLabel}</span>
        {quota?.lowStorage && <strong style={{ color: "#991b1b" }}>Low storage</strong>}
      </div>

      <div style={{ marginBottom: "0.75rem" }}>
        <button type="button" disabled={busy} onClick={onRequestPersist}>
          Request persistent storage
        </button>
      </div>

      <p style={{ fontSize: "0.85rem", color: "#52525b", margin: "0 0 0.75rem" }}>
        Clearing a cached file removes only the local book binary; your notes, vocabulary, and
        reading progress stay safe.
      </p>

      {entries.length === 0 ? (
        <p style={{ margin: 0 }}>No cached book files yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {entries.map((entry) => {
            const needsReselect =
              entry.status === "evicted" || entry.status === "missing" || entry.status === "failed";
            return (
              <li
                key={entry.publicId}
                style={{
                  borderTop: "1px solid #e4e4e7",
                  padding: "0.5rem 0",
                  display: "flex",
                  flexWrap: "wrap",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "0.5rem",
                }}
              >
                <div>
                  <strong>{entry.title}</strong>{" "}
                  <span
                    style={{
                      display: "inline-block",
                      padding: "0.1rem 0.4rem",
                      border: "1px solid #a1a1aa",
                      borderRadius: 4,
                      fontSize: "0.8rem",
                    }}
                  >
                    {statusBadgeLabel(entry.status)}
                  </span>
                  {entry.sizeBytes !== undefined && (
                    <span style={{ fontSize: "0.85rem", color: "#52525b" }}>
                      {" "}
                      · {formatBytes(entry.sizeBytes)}
                    </span>
                  )}
                </div>

                <div
                  style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", alignItems: "center" }}
                >
                  {needsReselect && (
                    <label style={{ fontSize: "0.85rem", cursor: "pointer" }}>
                      Re-select file{" "}
                      <input
                        type="file"
                        accept=".epub,.pdf,.txt,.html,.htm"
                        disabled={busy}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) {
                            onReselectFile(entry.publicId, file);
                          }
                        }}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onClearCachedFile(entry.publicId)}
                  >
                    Clear cached file
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
