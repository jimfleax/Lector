import type { BookRecord, BookSource } from "@lector/contracts";
import { useState } from "react";
import {
  REVOCATION_PENDING_MESSAGE,
  type UseDriveState,
  formatDriveStatusMessage,
} from "./useDrive.js";

export interface DrivePanelProps {
  readonly drive: UseDriveState;
  readonly books: readonly BookRecord[];
  readonly onOpenBook?: (book: BookRecord) => void;
  readonly onBookImported?: (book: BookRecord) => void;
  readonly onBookDownloaded?: (book: BookRecord) => void;
  readonly onConnect?: () => void;
  readonly initialPendingDeleteFileId?: string | null;
}

function formatBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return "Unknown";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function findDriveSource(book: BookRecord): BookSource | undefined {
  return book.sources.find((s) => s.kind === "google_drive" && typeof s.driveFileId === "string");
}

function resolveBookFileName(book: BookRecord): string {
  if (book.originalFileName && book.originalFileName.trim().length > 0) {
    return book.originalFileName;
  }
  const safeTitle = book.title.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "book";
  return `${safeTitle}.${book.format}`;
}

export function DrivePanel(props: DrivePanelProps) {
  const {
    drive,
    books,
    onOpenBook,
    onBookImported,
    onBookDownloaded,
    onConnect,
    initialPendingDeleteFileId = null,
  } = props;

  const [pendingDeleteFileId, setPendingDeleteFileId] = useState<string | null>(
    initialPendingDeleteFileId,
  );
  const [confirmDeleteChecked, setConfirmDeleteChecked] = useState(false);

  const statusValue = drive.status?.status ?? "disconnected";
  const isConnected = statusValue === "connected" && Boolean(drive.status?.hasRequiredScope);
  const isRevocationPending =
    statusValue === "revocation_pending" || Boolean(drive.status?.revocationPending);
  const actionsDisabled = !isConnected || drive.isBusy || drive.isLoading;
  const pickerDisabled = actionsDisabled || !drive.pickerConfigured;

  const progress = drive.downloadProgress;
  const progressPercent =
    progress?.fraction !== null && progress?.fraction !== undefined
      ? `${Math.round(progress.fraction * 100)}%`
      : null;

  const handleConnect = () => {
    if (onConnect) {
      onConnect();
      return;
    }
    void drive.beginConnect().then((res) => {
      if (res && typeof window !== "undefined") {
        window.location.assign(res.authorizationUrl);
      }
    });
  };

  const handlePickFile = () => {
    void drive.importFromPicker().then((book) => {
      if (book) {
        onBookImported?.(book);
      }
    });
  };

  const handleDownloadBook = (book: BookRecord) => {
    void drive
      .downloadBook({
        bookId: book.publicId,
        fileName: resolveBookFileName(book),
        ...(book.contentFingerprint !== undefined
          ? { expectedSha256: book.contentFingerprint }
          : {}),
      })
      .then((result) => {
        if (result) {
          onBookDownloaded?.(book);
        }
      });
  };

  const handleConfirmDelete = (driveFileId: string) => {
    if (!confirmDeleteChecked) {
      return;
    }
    void drive.deleteManagedFile(driveFileId, { confirmed: true }).then((result) => {
      if (result) {
        setPendingDeleteFileId(null);
        setConfirmDeleteChecked(false);
      }
    });
  };

  return (
    <section
      aria-label="Google Drive"
      style={{
        border: "1px solid #d4d4d8",
        borderRadius: 6,
        padding: "0.75rem",
        margin: "1rem 0",
      }}
    >
      <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.1rem" }}>Google Drive</h2>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.75rem", marginBottom: "0.5rem" }}>
        <span>
          Status: <strong>{statusValue}</strong>
        </span>
        <span>{formatDriveStatusMessage(drive.status)}</span>
      </div>

      {drive.status && drive.status.scopes.length > 0 && (
        <p style={{ margin: "0 0 0.5rem", fontSize: "0.85rem", color: "#52525b" }}>
          Scopes: {drive.status.scopes.join(", ")}
        </p>
      )}

      {(drive.status?.folderId || drive.status?.booksFolderId) && (
        <p style={{ margin: "0 0 0.5rem", fontSize: "0.85rem", color: "#52525b" }}>
          {drive.status.folderId ? `Root folder: ${drive.status.folderId}` : ""}
          {drive.status.folderId && drive.status.booksFolderId ? " · " : ""}
          {drive.status.booksFolderId ? `Books folder: ${drive.status.booksFolderId}` : ""}
        </p>
      )}

      {isRevocationPending && (
        <div
          role="status"
          style={{
            border: "1px solid #b45309",
            borderRadius: 4,
            padding: "0.5rem",
            marginBottom: "0.75rem",
          }}
        >
          <p style={{ margin: "0 0 0.5rem" }}>
            {drive.revocationPendingMessage ?? REVOCATION_PENDING_MESSAGE}
          </p>
          <button
            type="button"
            disabled={drive.isBusy || drive.isLoading}
            onClick={() => void drive.retryRevoke()}
          >
            Retry revocation
          </button>
        </div>
      )}

      {drive.error && (
        <p role="alert" style={{ margin: "0 0 0.75rem", color: "#991b1b" }}>
          {drive.error}
        </p>
      )}

      <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "0.75rem" }}>
        <button
          type="button"
          disabled={drive.isBusy || drive.isLoading}
          onClick={() => void drive.refreshStatus()}
        >
          Refresh status
        </button>

        {!isConnected && !isRevocationPending && (
          <button type="button" disabled={drive.isBusy || drive.isLoading} onClick={handleConnect}>
            Connect Google Drive
          </button>
        )}

        {(isConnected || isRevocationPending) && (
          <button
            type="button"
            disabled={drive.isBusy || drive.isLoading}
            onClick={() => void drive.disconnect()}
          >
            Disconnect
          </button>
        )}

        <button type="button" disabled={actionsDisabled} onClick={() => void drive.ensureFolder()}>
          Ensure Lector folder
        </button>

        <button type="button" disabled={pickerDisabled} onClick={handlePickFile}>
          Open Google Picker
        </button>
      </div>

      {!drive.pickerConfigured && (
        <p style={{ margin: "0 0 0.75rem", fontSize: "0.85rem", color: "#52525b" }}>
          Google Picker is disabled because VITE_GOOGLE_PICKER_API_KEY is not configured.
        </p>
      )}

      {progress && (
        <div
          role="status"
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: "0.5rem",
            marginBottom: "0.75rem",
          }}
        >
          <span>
            Downloading: {formatBytes(progress.loadedBytes)}
            {progress.totalBytes !== null ? ` / ${formatBytes(progress.totalBytes)}` : ""}
            {progressPercent ? ` (${progressPercent})` : ""}
          </span>
          <button type="button" onClick={drive.cancelDownload}>
            Cancel download
          </button>
        </div>
      )}

      <h3 style={{ margin: "0.75rem 0 0.5rem", fontSize: "1rem" }}>Drive books</h3>
      {books.length === 0 ? (
        <p style={{ margin: 0 }}>No books available yet.</p>
      ) : (
        <ul style={{ listStyle: "none", padding: 0, margin: 0 }}>
          {books.map((book) => {
            const driveSource = findDriveSource(book);
            const driveFileId = driveSource?.driveFileId;
            const isLectorManaged = driveSource?.isLectorManaged === true;
            const isConfirmingDelete =
              isLectorManaged && driveFileId !== undefined && pendingDeleteFileId === driveFileId;

            return (
              <li
                key={book.publicId}
                style={{
                  borderTop: "1px solid #e4e4e7",
                  padding: "0.5rem 0",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.4rem",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "0.5rem",
                  }}
                >
                  <div>
                    <strong>{book.title}</strong>{" "}
                    <span style={{ fontSize: "0.85rem", color: "#52525b" }}>
                      ({book.format}
                      {driveSource
                        ? isLectorManaged
                          ? " · Lector-managed Drive file"
                          : " · Picked Drive file"
                        : " · Local book"}
                      )
                    </span>
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
                    {onOpenBook && (
                      <button type="button" onClick={() => onOpenBook(book)}>
                        Open
                      </button>
                    )}

                    {driveSource && (
                      <button
                        type="button"
                        disabled={actionsDisabled}
                        onClick={() => handleDownloadBook(book)}
                      >
                        Download to offline
                      </button>
                    )}

                    <label
                      style={{
                        fontSize: "0.85rem",
                        cursor: actionsDisabled ? "default" : "pointer",
                      }}
                    >
                      Upload local book to Drive{" "}
                      <input
                        type="file"
                        accept=".epub,.pdf,.txt,.html,.htm"
                        disabled={actionsDisabled}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) {
                            void drive.uploadBook(book.publicId, file, file.name);
                          }
                        }}
                      />
                    </label>

                    {isLectorManaged && driveFileId && !isConfirmingDelete && (
                      <button
                        type="button"
                        disabled={actionsDisabled}
                        onClick={() => {
                          setPendingDeleteFileId(driveFileId);
                          setConfirmDeleteChecked(false);
                        }}
                      >
                        Delete Drive file
                      </button>
                    )}
                  </div>
                </div>

                {isConfirmingDelete && driveFileId && (
                  <fieldset
                    aria-label={`Confirm deletion of ${book.title}`}
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      alignItems: "center",
                      gap: "0.5rem",
                      padding: "0.4rem",
                      margin: 0,
                      border: "1px solid #991b1b",
                      borderRadius: 4,
                    }}
                  >
                    <label style={{ display: "flex", alignItems: "center", gap: "0.35rem" }}>
                      <input
                        type="checkbox"
                        checked={confirmDeleteChecked}
                        onChange={(event) => setConfirmDeleteChecked(event.target.checked)}
                      />
                      I confirm deleting this Lector-managed Drive file
                    </label>
                    <button
                      type="button"
                      disabled={actionsDisabled || !confirmDeleteChecked}
                      onClick={() => handleConfirmDelete(driveFileId)}
                    >
                      Confirm delete
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingDeleteFileId(null);
                        setConfirmDeleteChecked(false);
                      }}
                    >
                      Cancel
                    </button>
                  </fieldset>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
