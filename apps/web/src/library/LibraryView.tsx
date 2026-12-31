import type { BookRecord } from "@lector/contracts";
import type { BinaryMetaRecord } from "@lector/platform-web";
import { BookOpen, CloudUpload, RefreshCw, Upload } from "lucide-react";
import { type ChangeEvent, useCallback, useId, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../components/ui/alert-dialog.js";
import { Button, buttonVariants } from "../components/ui/button.js";
import { Reveal, StaggerList } from "../components/ui/motion-primitives.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { ToggleGroup, ToggleGroupItem } from "../components/ui/toggle-group.js";
import { TooltipProvider } from "../components/ui/tooltip.js";
import { computeShelfLengthScale } from "../home/home-helpers.js";
import { LibraryBookRow } from "./LibraryBookRow.js";
import { NewCollectionForm } from "./NewCollectionForm.js";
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
  readonly onUploadBook?: (book: BookRecord) => void;
  readonly onBackUpLocalBooks?: () => void;
}

const LIBRARY_SKELETON_KEYS = ["lib-sk-0", "lib-sk-1", "lib-sk-2"] as const;

interface LibraryViewContentProps extends Omit<LibraryViewProps, "api" | "fileStore" | "library"> {
  readonly library: UseLibraryResult;
}

function LibraryViewContent(props: LibraryViewContentProps) {
  const {
    onOpenBook,
    autoLoad = true,
    library,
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
    onUploadBook,
    onBackUpLocalBooks,
  } = props;

  const importFileId = useId();
  const [pendingDeleteBook, setPendingDeleteBook] = useState<BookRecord | null>(null);

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) {
      return;
    }
    void library.importFile(file);
  };

  const handleSelectCollection = (collectionId: string | null) => {
    library.setActiveCollectionId(collectionId);
    // When autoLoad is active, useLibrary's effect handles the collection-driven refresh.
    if (!autoLoad) {
      void library.refresh(collectionId);
    }
  };

  const handleRequestDelete = useCallback((book: BookRecord) => {
    setPendingDeleteBook(book);
  }, []);

  const handleConfirmDelete = useCallback(() => {
    if (!pendingDeleteBook) {
      return;
    }
    const targetId = pendingDeleteBook.publicId;
    setPendingDeleteBook(null);
    void library.deleteBook(targetId);
  }, [library, pendingDeleteBook]);

  const localOnlyCachedCount = useMemo(
    () =>
      library.books.filter((book) => {
        const hasLocal =
          library.hasSessionFile(book.publicId) ||
          binaryMetaById?.[book.publicId]?.status === "downloaded";
        return hasLocal && !hasGoogleDriveSource(book);
      }).length,
    [binaryMetaById, library],
  );

  const shelfScale = useMemo(() => computeShelfLengthScale(library.books), [library.books]);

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
                htmlFor={importFileId}
                className="inline-flex h-9.5 shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-[12px] bg-[var(--primary)] px-4 font-sans text-[0.875rem] font-medium text-[var(--primary-foreground)] transition-[opacity,transform] duration-150 select-none hover:opacity-92 active:scale-[0.99]"
              >
                <Upload className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
                <span>Import book</span>
              </label>
              <input
                id={importFileId}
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

          <NewCollectionForm busy={library.busy} onCreateCollection={library.createCollection} />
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
                {LIBRARY_SKELETON_KEYS.map((key) => (
                  <div
                    key={key}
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
              <StaggerList>
                <ul aria-label="Books" className="m-0 flex list-none flex-col gap-2 p-0">
                  {library.books.map((book) => {
                    const meta = binaryMetaById?.[book.publicId];
                    const hasLocalFile =
                      library.hasSessionFile(book.publicId) || meta?.status === "downloaded";
                    return (
                      <LibraryBookRow
                        key={book.publicId}
                        book={book}
                        coverUrl={coversById?.[book.publicId] ?? null}
                        hasLocalFile={hasLocalFile}
                        progress={bookProgressById?.[book.publicId] ?? null}
                        shelfScale={shelfScale}
                        transfer={transfersByBookId?.[book.publicId]}
                        driveConnected={driveConnected}
                        busy={library.busy}
                        onOpenBook={onOpenBook}
                        onRequestDelete={handleRequestDelete}
                        onRetryUpload={onRetryUpload}
                        onCancelTransfer={onCancelTransfer}
                        onUploadBook={onUploadBook}
                        onBackUpLocalBooks={onBackUpLocalBooks}
                      />
                    );
                  })}
                </ul>
              </StaggerList>
            </TooltipProvider>
          )}
        </div>
      </Reveal>

      <AlertDialog
        open={pendingDeleteBook !== null}
        onOpenChange={(open) => {
          if (!open) {
            setPendingDeleteBook(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete book?</AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDeleteBook
                ? `Remove “${pendingDeleteBook.title}” from your library and delete its local copy on this device? This action can’t be undone.`
                : "Remove this book from your library? This action can’t be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className={buttonVariants({ variant: "destructive" })}
            >
              Delete book
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/**
 * Self-contained container that instantiates `useLibrary` when callers do not
 * supply an external `library` state handle.
 */
export function LibraryViewContainer(props: Omit<LibraryViewProps, "library">) {
  const { api, fileStore, autoLoad = true, ...rest } = props;
  const library = useLibrary({ api, fileStore, autoLoad });
  return <LibraryViewContent library={library} autoLoad={autoLoad} {...rest} />;
}

export function LibraryView(props: LibraryViewProps) {
  if (props.library) {
    const { api: _api, fileStore: _fileStore, library, ...rest } = props;
    return <LibraryViewContent library={library} {...rest} />;
  }
  const { library: _unused, ...containerProps } = props;
  return <LibraryViewContainer {...containerProps} />;
}
