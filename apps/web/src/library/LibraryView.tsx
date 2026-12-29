import type { BookRecord } from "@lector/contracts";
import type { BinaryMetaRecord } from "@lector/platform-web";
import { BookOpen, Cloud, CloudUpload, FolderPlus, RefreshCw, Trash2, Upload } from "lucide-react";
import { type ChangeEvent, type FormEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import { Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { BookPoster } from "../home/BookPoster.js";
import { DottedProgressBar } from "../home/DottedProgressBar.js";
import type { LibraryApiClient } from "./api.js";
import type { PersistentFileStore } from "./persistent-file-store.js";
import type { SessionFileStore } from "./session-file-store.js";
import { type BookTransferState, hasGoogleDriveSource } from "./useBookTransfers.js";
import { type UseLibraryResult, useLibrary } from "./useLibrary.js";

export interface LibraryViewProps {
  readonly api: LibraryApiClient;
  readonly fileStore: SessionFileStore | PersistentFileStore;
  readonly onOpenBook: (book: BookRecord) => void;
  readonly autoLoad?: boolean;
  /** Optional externally-managed hook result for tests or custom shells. */
  readonly library?: UseLibraryResult;
  /** Optional per-book reading progress (0..1) for DottedProgressBar. */
  readonly bookProgressById?: Readonly<Record<string, number | null>>;
  /** Optional local cover thumbnail object URLs keyed by book publicId. */
  readonly coversById?: Readonly<Record<string, string>>;
  /** Reactive OPFS binary metadata map keyed by book publicId. */
  readonly binaryMetaById?: Readonly<Record<string, BinaryMetaRecord>>;
  /** Live per-book Drive upload/download transfer state. */
  readonly transfersByBookId?: Readonly<Record<string, BookTransferState>>;
  /** Whether Google Drive is connected for auto-backup/backfill actions. */
  readonly driveConnected?: boolean;
  /** Whether Google Drive connection status is still loading asynchronously. */
  readonly driveLoading?: boolean;
  /** Error message when Google Drive connection failed asynchronously. */
  readonly driveError?: string | null;
  readonly onRetryDrive?: () => void;
  readonly onRetryUpload?: (bookId: string) => void;
  readonly onCancelTransfer?: (bookId: string) => void;
  readonly onBackUpLocalBooks?: () => void;
}

function getStatusBadgeVariant(status: BookRecord["status"]): "accent" | "success" | "neutral" {
  if (status === "reading") {
    return "accent";
  }
  if (status === "finished") {
    return "success";
  }
  return "neutral";
}

function formatFileSize(bytes: number | undefined): string | null {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  if (bytes < 1024) {
    return `${Math.round(bytes)} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${Math.round(kb)} KB`;
  }
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function LibraryView(props: LibraryViewProps) {
  const {
    api,
    fileStore,
    onOpenBook,
    autoLoad = true,
    library: externalLibrary,
    bookProgressById,
    coversById,
    binaryMetaById,
    transfersByBookId,
    driveConnected = false,
    driveLoading = false,
    driveError = null,
    onRetryDrive,
    onRetryUpload,
    onCancelTransfer,
    onBackUpLocalBooks,
  } = props;
  const internalLibrary = useLibrary({
    api,
    fileStore,
    autoLoad: externalLibrary ? false : autoLoad,
  });
  const library = externalLibrary ?? internalLibrary;

  const [newCollectionName, setNewCollectionName] = useState("");

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void library.importFile(file);
  };

  const handleCreateCollection = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const name = newCollectionName.trim();
    if (!name) {
      return;
    }
    void library.createCollection(name).then((created) => {
      if (created) {
        setNewCollectionName("");
      }
    });
  };

  const handleSelectCollection = (collectionId: string | null) => {
    library.setActiveCollectionId(collectionId);
    void library.refresh(collectionId);
  };

  const localOnlyCachedCount = library.books.filter((book) => {
    const hasLocal =
      library.hasSessionFile(book.publicId) ||
      binaryMetaById?.[book.publicId]?.status === "downloaded";
    return hasLocal && !hasGoogleDriveSource(book);
  }).length;

  const bookCountLabel =
    library.books.length === 1
      ? "1 book"
      : `${library.books.length}${library.hasMoreBooks ? "+" : ""} books`;

  return (
    <section
      aria-label="Library"
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-8 py-2 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0">
            <h2
              className="m-0 font-normal leading-[1.1] tracking-[-0.02em] text-[var(--foreground)]"
              style={{
                fontFamily: "var(--font-display)",
                fontSize: "clamp(1.85rem, 2.8vw, 2.4rem)",
              }}
            >
              Library
            </h2>
            {!library.loading && library.books.length > 0 && (
              <p className="m-0 mt-1.5 font-sans text-[0.84rem] text-[var(--muted-foreground)] tabular-nums">
                {bookCountLabel}
                {library.activeCollectionId !== null && (
                  <>
                    {" · "}
                    {library.collections.find((c) => c.publicId === library.activeCollectionId)
                      ?.name ?? "Filtered"}
                  </>
                )}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className={`relative inline-flex rounded-[12px] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)] ${
                library.busy ? "pointer-events-none opacity-50" : ""
              }`}
            >
              <label
                htmlFor="lector-import-file"
                className="inline-flex h-9.5 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[12px] bg-[var(--primary)] px-4 font-sans text-[0.875rem] font-medium text-[var(--primary-foreground)] transition-[opacity,transform] duration-150 select-none hover:opacity-92 active:scale-[0.99]"
              >
                <Upload className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Import book</span>
              </label>
              <input
                id="lector-import-file"
                type="file"
                accept=".epub,.pdf,.txt,.html,.htm"
                disabled={library.busy}
                onChange={handleFileChange}
                className="sr-only"
              />
            </div>

            <Button
              type="button"
              variant="secondary"
              disabled={library.loading || library.refreshing || library.busy}
              onClick={() => void library.refresh()}
            >
              <RefreshCw
                className={`size-4 shrink-0 ${library.loading || library.refreshing ? "animate-spin" : ""}`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
              <span>Refresh</span>
            </Button>

            {driveConnected && onBackUpLocalBooks && localOnlyCachedCount > 0 && (
              <Button
                type="button"
                variant="secondary"
                disabled={library.busy}
                onClick={onBackUpLocalBooks}
              >
                <CloudUpload className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Back up {localOnlyCachedCount} to Drive</span>
              </Button>
            )}
          </div>
        </header>
      </Reveal>

      {library.errorMessage !== null && (
        <Reveal duration={0.24} yOffset={4}>
          <div
            role="alert"
            className="rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {library.errorMessage}
          </div>
        </Reveal>
      )}

      {driveLoading && (
        <Reveal duration={0.24} yOffset={4}>
          <div
            role="status"
            className="rounded-[14px] bg-[var(--surface-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--muted-foreground)]"
          >
            Connecting to Google Drive… Cloud backup and remote book downloads will be ready
            shortly.
          </div>
        </Reveal>
      )}

      {!driveLoading && driveError && (
        <Reveal duration={0.24} yOffset={4}>
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            <span>{driveError}</span>
            {onRetryDrive && (
              <Button type="button" variant="secondary" size="sm" onClick={onRetryDrive}>
                Retry connection
              </Button>
            )}
          </div>
        </Reveal>
      )}

      <Reveal delay={0.04} duration={0.34} yOffset={6}>
        <nav
          aria-label="Collections"
          className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-center md:justify-between"
        >
          {library.collections.length > 0 && (
            <div className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-[12px] bg-[var(--surface-soft)] p-1">
              <button
                type="button"
                aria-pressed={library.activeCollectionId === null}
                onClick={() => handleSelectCollection(null)}
                className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border-0 px-3 py-1.5 font-sans text-[0.8125rem] font-medium transition-[background-color,color,box-shadow] duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] ${
                  library.activeCollectionId === null
                    ? "bg-[var(--background)] text-[var(--foreground)] shadow-xs dark:bg-[var(--surface-hover)]"
                    : "bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                }`}
              >
                <span>All books</span>
              </button>
              {library.collections.map((collection) => {
                const isActive = library.activeCollectionId === collection.publicId;
                return (
                  <button
                    key={collection.publicId}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => handleSelectCollection(collection.publicId)}
                    className={`inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-[9px] border-0 px-3 py-1.5 font-sans text-[0.8125rem] font-medium transition-[background-color,color,box-shadow] duration-150 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] ${
                      isActive
                        ? "bg-[var(--background)] text-[var(--foreground)] shadow-xs dark:bg-[var(--surface-hover)]"
                        : "bg-transparent text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                    }`}
                  >
                    <span>{collection.name}</span>
                    <span className="text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
                      {collection.bookCount}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleCreateCollection}
            className="flex flex-wrap items-center gap-2 sm:flex-nowrap"
          >
            <label htmlFor="lector-new-collection" className="sr-only">
              New collection name
            </label>
            <Input
              id="lector-new-collection"
              type="text"
              placeholder="New collection"
              value={newCollectionName}
              disabled={library.busy}
              onChange={(event) => setNewCollectionName(event.target.value)}
              className="w-full sm:w-[200px]"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={library.busy || newCollectionName.trim() === ""}
            >
              <FolderPlus className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>Create collection</span>
            </Button>
          </form>
        </nav>
      </Reveal>

      <Reveal delay={0.08} duration={0.36} yOffset={8}>
        <div className="flex flex-col gap-5 rounded-[20px] bg-[var(--surface-soft)] p-6 sm:p-8">
          {library.loading && library.books.length === 0 ? (
            <div className="flex flex-col gap-4" aria-busy="true">
              <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
                Loading library…
              </p>
              <div className="flex flex-col gap-2.5">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="flex items-center gap-4 rounded-[14px] px-3.5 py-3.5">
                    <Skeleton className="h-[56px] w-[40px] shrink-0 rounded-[6px]" />
                    <div className="flex flex-1 flex-col gap-2">
                      <Skeleton className="h-4 w-48 max-w-[60%]" />
                      <Skeleton className="h-3 w-32 max-w-[40%]" />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : library.books.length === 0 ? (
            <div className="flex flex-col items-start gap-2.5 px-1 py-8">
              <BookOpen
                className="size-5 text-[var(--muted-foreground)]"
                strokeWidth={1.6}
                aria-hidden="true"
              />
              <p className="m-0 max-w-[46ch] font-sans text-[0.9rem] leading-relaxed text-[var(--muted-foreground)]">
                No books yet. Import an EPUB, PDF, TXT, or HTML file to start reading.
              </p>
            </div>
          ) : (
            <StaggerList>
              <ul aria-label="Books" className="m-0 flex list-none flex-col gap-2 p-0">
                {library.books.map((book) => {
                  const meta = binaryMetaById?.[book.publicId];
                  const hasLocalFile =
                    library.hasSessionFile(book.publicId) || meta?.status === "downloaded";
                  const inDrive = hasGoogleDriveSource(book);
                  const transfer = transfersByBookId?.[book.publicId];
                  const isUploading =
                    transfer?.status === "in_progress" && transfer.kind === "upload";
                  const uploadFailed =
                    (transfer?.status === "failed" || transfer?.status === "cancelled") &&
                    transfer.kind === "upload";
                  const uploadPercent =
                    transfer?.fraction !== null && transfer?.fraction !== undefined
                      ? Math.round(transfer.fraction * 100)
                      : null;
                  const progress = bookProgressById?.[book.publicId] ?? null;
                  const sizeLabel = formatFileSize(book.fileSizeBytes);
                  const statusLabel = book.status.replace(/_/g, " ");

                  return (
                    <li key={book.publicId}>
                      <StaggerItem className="flex flex-col gap-4 rounded-[14px] px-3.5 py-3.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                        <div className="flex min-w-0 flex-1 items-center gap-4">
                          <BookPoster
                            title={book.title}
                            coverUrl={coversById?.[book.publicId] ?? null}
                          />
                          <div className="min-w-0 flex-1">
                            <p
                              className="m-0 truncate text-[1.125rem] leading-snug text-[var(--foreground)]"
                              style={{ fontFamily: "var(--font-serif)" }}
                            >
                              {book.title}
                            </p>
                            {book.authors.length > 0 && (
                              <p className="m-0 mt-0.5 truncate font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
                                {book.authors.join(", ")}
                              </p>
                            )}
                            <div className="mt-2 flex flex-wrap items-center gap-1.5 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                              <Badge variant="neutral" className="bg-[var(--background)]/75">
                                {book.format.toUpperCase()}
                              </Badge>
                              <Badge variant={getStatusBadgeVariant(book.status)}>
                                {statusLabel}
                              </Badge>
                              {sizeLabel !== null && (
                                <span className="px-1 tabular-nums">{sizeLabel}</span>
                              )}
                              {hasLocalFile && (
                                <Badge variant="success">
                                  {book.status === "reading" ? "Pinned offline" : "Saved offline"}
                                </Badge>
                              )}
                              {inDrive && (
                                <Badge variant="neutral" className="inline-flex items-center gap-1">
                                  <Cloud
                                    className="size-3 shrink-0"
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                  <span>In Drive</span>
                                </Badge>
                              )}
                              {isUploading && (
                                <Badge variant="accent">
                                  Uploading…{uploadPercent !== null ? ` ${uploadPercent}%` : ""}
                                </Badge>
                              )}
                              {uploadFailed && <Badge variant="warning">Upload failed</Badge>}
                              {!hasLocalFile && inDrive && (
                                <Badge variant="neutral">Cloud only</Badge>
                              )}
                              {!hasLocalFile && !inDrive && (
                                <Badge variant="warning">File needed to open</Badge>
                              )}
                            </div>

                            {isUploading && (
                              <div className="mt-2 flex max-w-[320px] items-center gap-2">
                                <div
                                  role="progressbar"
                                  aria-label={`Uploading ${book.title} to Google Drive`}
                                  aria-valuenow={uploadPercent ?? 0}
                                  aria-valuemin={0}
                                  aria-valuemax={100}
                                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--dot-inactive)]"
                                >
                                  <div
                                    className="h-full rounded-full bg-[var(--ns-accent)] transition-[width] duration-150"
                                    style={{ width: `${uploadPercent ?? 15}%` }}
                                  />
                                </div>
                                {onCancelTransfer && (
                                  <button
                                    type="button"
                                    onClick={() => onCancelTransfer(book.publicId)}
                                    className="cursor-pointer border-0 bg-transparent p-0 font-sans text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </div>
                            )}

                            {uploadFailed && transfer?.errorMessage && (
                              <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                                <span>{transfer.errorMessage}</span>
                                {driveConnected && onRetryUpload && (
                                  <button
                                    type="button"
                                    onClick={() => onRetryUpload(book.publicId)}
                                    className="cursor-pointer border-0 bg-transparent p-0 font-medium text-[var(--ns-accent)] underline underline-offset-2"
                                  >
                                    Retry upload
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-3 pl-[56px] sm:flex-nowrap sm:gap-4 sm:pl-0">
                          {progress !== null && progress !== undefined && (
                            <DottedProgressBar
                              title={book.title}
                              progress={progress}
                              fileSizeBytes={book.fileSizeBytes}
                            />
                          )}
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              onClick={() => onOpenBook(book)}
                            >
                              Open
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={library.busy}
                              onClick={() => void library.deleteBook(book.publicId)}
                              className="text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)]"
                            >
                              <Trash2
                                className="size-3.5 shrink-0"
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>Delete</span>
                            </Button>
                          </div>
                        </div>
                      </StaggerItem>
                    </li>
                  );
                })}
              </ul>
            </StaggerList>
          )}
        </div>
      </Reveal>
    </section>
  );
}
