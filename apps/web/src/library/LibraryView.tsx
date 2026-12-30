import type { BookRecord } from "@lector/contracts";
import type { BinaryMetaRecord } from "@lector/platform-web";
import {
  BookOpen,
  Cloud,
  CloudUpload,
  Copy,
  FolderPlus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Input } from "../components/ui/input.js";
import { Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import { Progress } from "../components/ui/progress.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group.js";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip.js";
import { BookPoster } from "../home/BookPoster.js";
import { DottedProgressBar } from "../home/DottedProgressBar.js";
import { computeShelfLengthScale } from "../home/home-helpers.js";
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

  const { openContextMenu } = useContextMenu();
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
      className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 py-1.5 sm:gap-10 sm:py-4"
    >
      <Reveal duration={0.32} yOffset={6}>
        <header className="flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between sm:gap-5">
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
            Connecting to Google Drive… Backup and downloads will be ready in a moment.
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
          className="flex flex-col gap-3 sm:gap-4 md:flex-row md:flex-wrap md:items-center md:justify-between"
        >
          {library.collections.length > 0 && (
            <ToggleGroup
              type="single"
              aria-label="Filter by collection"
              value={library.activeCollectionId ?? "__all__"}
              onValueChange={(value) => {
                if (value) {
                  handleSelectCollection(value === "__all__" ? null : value);
                }
              }}
            >
              <ToggleGroupItem
                value="__all__"
                className="py-1.5 data-[state=on]:bg-[var(--background)] data-[state=on]:text-[var(--foreground)] data-[state=on]:shadow-xs dark:data-[state=on]:bg-[var(--surface-hover)]"
              >
                <span>All books</span>
              </ToggleGroupItem>
              {library.collections.map((collection) => (
                <ToggleGroupItem
                  key={collection.publicId}
                  value={collection.publicId}
                  className="py-1.5 data-[state=on]:bg-[var(--background)] data-[state=on]:text-[var(--foreground)] data-[state=on]:shadow-xs dark:data-[state=on]:bg-[var(--surface-hover)]"
                >
                  <span>{collection.name}</span>
                  <span className="text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
                    {collection.bookCount}
                  </span>
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}

          <form
            onSubmit={handleCreateCollection}
            className="flex w-full items-center gap-2 sm:w-auto sm:flex-nowrap"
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
              className="min-w-0 flex-1 sm:w-[200px] sm:flex-none"
            />
            <Button
              type="submit"
              variant="secondary"
              disabled={library.busy || newCollectionName.trim() === ""}
              className="shrink-0 px-3 sm:px-4"
            >
              <FolderPlus className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>
                Create<span className="sr-only sm:not-sr-only"> collection</span>
              </span>
            </Button>
          </form>
        </nav>
      </Reveal>

      <Reveal delay={0.08} duration={0.36} yOffset={8}>
        <div className="flex flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8">
          {library.loading && library.books.length === 0 ? (
            <div className="flex flex-col gap-4" aria-busy="true">
              <p className="m-0 font-sans text-[0.875rem] text-[var(--muted-foreground)]">
                Loading library…
              </p>
              <div className="flex flex-col gap-2.5">
                {[0, 1, 2].map((index) => (
                  <div
                    key={index}
                    className="flex items-center gap-3 rounded-[14px] px-2.5 py-2.5 sm:gap-4 sm:px-3.5 sm:py-3.5"
                  >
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
            <TooltipProvider delayDuration={200}>
              {(() => {
                const shelfScale = computeShelfLengthScale(library.books);
                return (
                  <StaggerList>
                    <ul aria-label="Books" className="m-0 flex list-none flex-col gap-2 p-0">
                      {library.books.map((book) => {
                        const meta = binaryMetaById?.[book.publicId];
                        const hasLocalFile =
                          library.hasSessionFile(book.publicId) || meta?.status === "downloaded";
                        const inDrive = hasGoogleDriveSource(book);
                        const driveLabel = hasLocalFile
                          ? "In Google Drive"
                          : "In Google Drive (cloud only)";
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
                        const hasProgress = progress !== null && progress !== undefined;
                        const showStatusBadge =
                          book.status !== "want_to_read" &&
                          !(book.status === "reading" && hasProgress);
                        const statusLabel =
                          book.status === "want_to_read"
                            ? "Want to read"
                            : book.status === "reading"
                              ? "Reading"
                              : book.status === "finished"
                                ? "Finished"
                                : book.status.replace(/_/g, " ");
                        const titleAndAuthor =
                          book.authors.length > 0
                            ? `${book.title} — ${book.authors.join(", ")}`
                            : book.title;
                        const rowMenuItems: ContextMenuItemDef[] = [
                          {
                            kind: "action",
                            id: `lib-open-${book.publicId}`,
                            label: "Open",
                            icon: <BookOpen className="size-4" strokeWidth={1.75} />,
                            onSelect: () => onOpenBook(book),
                          },
                          {
                            kind: "action",
                            id: `lib-copy-${book.publicId}`,
                            label: "Copy title & author",
                            icon: <Copy className="size-4" strokeWidth={1.75} />,
                            onSelect: () => {
                              void copyTextToClipboard(titleAndAuthor);
                            },
                          },
                        ];
                        if (uploadFailed && driveConnected && onRetryUpload) {
                          rowMenuItems.push({
                            kind: "action",
                            id: `lib-retry-upload-${book.publicId}`,
                            label: "Retry upload",
                            icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
                            onSelect: () => onRetryUpload(book.publicId),
                          });
                        } else if (
                          !inDrive &&
                          hasLocalFile &&
                          driveConnected &&
                          onBackUpLocalBooks &&
                          !isUploading
                        ) {
                          rowMenuItems.push({
                            kind: "action",
                            id: `lib-upload-${book.publicId}`,
                            label: "Upload to Drive",
                            icon: <CloudUpload className="size-4" strokeWidth={1.75} />,
                            disabled: library.busy,
                            onSelect: onBackUpLocalBooks,
                          });
                        }
                        if (isUploading && onCancelTransfer) {
                          rowMenuItems.push({
                            kind: "action",
                            id: `lib-cancel-${book.publicId}`,
                            label: "Cancel transfer",
                            icon: <X className="size-4" strokeWidth={1.75} />,
                            onSelect: () => onCancelTransfer(book.publicId),
                          });
                        }
                        rowMenuItems.push(
                          { kind: "separator", id: `lib-sep-${book.publicId}` },
                          {
                            kind: "action",
                            id: `lib-delete-${book.publicId}`,
                            label: "Delete",
                            icon: <Trash2 className="size-4" strokeWidth={1.75} />,
                            destructive: true,
                            disabled: library.busy,
                            onSelect: () => {
                              void library.deleteBook(book.publicId);
                            },
                          },
                        );

                        return (
                          <li
                            key={book.publicId}
                            onContextMenu={(event) =>
                              openContextMenu(event, { items: rowMenuItems, label: book.title })
                            }
                          >
                            <StaggerItem className="flex flex-col gap-3 rounded-[14px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:flex-row sm:items-center sm:justify-between sm:gap-6 sm:px-3.5 sm:py-3.5">
                              <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
                                <BookPoster
                                  title={book.title}
                                  coverUrl={coversById?.[book.publicId] ?? null}
                                />
                                <div className="min-w-0 flex-1">
                                  <p
                                    data-selectable="true"
                                    className="m-0 select-text truncate text-[1.125rem] leading-snug text-[var(--foreground)]"
                                    style={{ fontFamily: "var(--font-serif)" }}
                                  >
                                    {book.title}
                                  </p>
                                  {book.authors.length > 0 && (
                                    <p
                                      data-selectable="true"
                                      className="m-0 mt-0.5 select-text truncate font-sans text-[0.8125rem] text-[var(--muted-foreground)]"
                                    >
                                      {book.authors.join(", ")}
                                    </p>
                                  )}
                                  <div className="mt-2 flex flex-wrap items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
                                    <Badge variant="neutral" className="bg-[var(--background)]/75">
                                      {book.format.toUpperCase()}
                                    </Badge>
                                    {showStatusBadge && (
                                      <Badge variant={getStatusBadgeVariant(book.status)}>
                                        {statusLabel}
                                      </Badge>
                                    )}
                                    {inDrive && (
                                      <Tooltip>
                                        <TooltipTrigger asChild>
                                          <span
                                            role="img"
                                            aria-label={driveLabel}
                                            className="inline-flex items-center text-[var(--muted-foreground)]"
                                          >
                                            <Cloud
                                              className={
                                                hasLocalFile
                                                  ? "size-3.5 shrink-0 text-[var(--ns-accent)]"
                                                  : "size-3.5 shrink-0 opacity-75"
                                              }
                                              strokeWidth={1.75}
                                              aria-hidden="true"
                                            />
                                          </span>
                                        </TooltipTrigger>
                                        <TooltipContent side="top">{driveLabel}</TooltipContent>
                                      </Tooltip>
                                    )}
                                    {isUploading && (
                                      <Badge variant="accent">
                                        Uploading…
                                        {uploadPercent !== null ? ` ${uploadPercent}%` : ""}
                                      </Badge>
                                    )}
                                    {uploadFailed && <Badge variant="warning">Upload failed</Badge>}
                                    {!hasLocalFile && !inDrive && (
                                      <Badge variant="warning">File needed to open</Badge>
                                    )}
                                  </div>

                                  {isUploading && (
                                    <div className="mt-2 flex max-w-[320px] items-center gap-2">
                                      <Progress
                                        aria-label={`Uploading ${book.title} to Google Drive`}
                                        value={uploadPercent ?? 15}
                                        max={100}
                                        className="h-1.5 flex-1"
                                      />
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

                              <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 sm:flex-nowrap sm:justify-start sm:gap-4 sm:pl-0">
                                {hasProgress && (
                                  <DottedProgressBar
                                    title={book.title}
                                    progress={progress}
                                    fileSizeBytes={book.fileSizeBytes}
                                    format={book.format}
                                    shelfScale={shelfScale}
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
                );
              })()}
            </TooltipProvider>
          )}
        </div>
      </Reveal>
    </section>
  );
}
