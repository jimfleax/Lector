import type { AnnotationRecord, AnnotationType } from "@lector/contracts";
import { Highlighter, RefreshCw } from "lucide-react";
import { type FormEvent, type MouseEvent, useMemo, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Checkbox } from "../components/ui/checkbox.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "../components/ui/context-menu.js";
import { Input } from "../components/ui/input.js";
import { Reveal, StaggerItem, StaggerList } from "../components/ui/motion-primitives.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { AnnotationCard, buildAnnotationContextMenuItems } from "./AnnotationCard.js";
import type { QuoteCardPayload } from "./quote-card-renderer.js";
import type { AnnotationFilters, UseAnnotationsResult } from "./useAnnotations.js";

export interface ReviewBookOption {
  readonly publicId: string;
  readonly title: string;
}

export interface AnnotationsReviewViewProps {
  readonly annotations: UseAnnotationsResult;
  readonly books?: readonly ReviewBookOption[] | undefined;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onShareQuote?: ((payload: QuoteCardPayload) => void) | undefined;
}

export function AnnotationsReviewView(props: AnnotationsReviewViewProps) {
  const { annotations, books, onJumpToAnchor, onRepairAnchor, onShareQuote } = props;
  const { filters } = annotations;

  const { openContextMenu } = useContextMenu();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftNote, setDraftNote] = useState("");

  const startEdit = (annotation: AnnotationRecord) => {
    setEditingId(annotation.publicId);
    setDraftNote(annotation.note ?? "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftNote("");
  };

  const handleAnnotationContextMenu = (
    event: MouseEvent<HTMLLIElement>,
    annotation: AnnotationRecord,
    isUnresolved: boolean,
    isDeleted: boolean,
  ) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const menuItems = buildAnnotationContextMenuItems({
      idPrefix: "review-ann",
      annotation,
      isUnresolved,
      isDeleted,
      busy: annotations.busy,
      onJumpToAnchor,
      onStartEdit: startEdit,
      onRepairAnchor,
      onDelete: (id) => {
        void annotations.deleteAnnotation(id);
      },
    });
    if (menuItems.length > 0) {
      openContextMenu(event, { items: menuItems, label: "Annotation actions" });
    }
  };

  const bookTitleById = useMemo(
    () => new Map((books ?? []).map((book) => [book.publicId, book.title])),
    [books],
  );

  const hasActiveFilters = Boolean(
    (filters.bookId && filters.bookId.trim() !== "") ||
      filters.type !== undefined ||
      (filters.q && filters.q.trim() !== "") ||
      filters.anchorState !== undefined,
  );

  const applyFilterPatch = (patch: Partial<AnnotationFilters>) => {
    const nextFilters: AnnotationFilters = { ...filters, ...patch };
    annotations.setFilters(nextFilters);
    void annotations.load(nextFilters);
  };

  const clearFilters = () => {
    const cleared: AnnotationFilters = {
      bookId: undefined,
      type: undefined,
      q: "",
      anchorState: undefined,
    };
    annotations.setFilters(cleared);
    void annotations.load(cleared);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void annotations.load(filters);
  };

  const handleSaveNote = (event: FormEvent<HTMLFormElement>, annotation: AnnotationRecord) => {
    event.preventDefault();
    void annotations
      .updateAnnotation(annotation.publicId, {
        note: draftNote,
        baseRevision: annotation.revision,
      })
      .then((updated) => {
        if (updated !== null) {
          setEditingId(null);
          setDraftNote("");
        }
      });
  };

  return (
    <Reveal className="w-full">
      <section
        aria-label="Annotations review"
        className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 font-sans sm:gap-8"
      >
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h2 className="m-0 font-[family-name:var(--font-display)] text-[clamp(1.5rem,2.8vw,2.35rem)] font-medium leading-[1.12] tracking-[-0.015em] text-[var(--foreground)]">
              Annotations review
            </h2>
            {!annotations.loading && annotations.items.length > 0 && (
              <p className="m-0 font-sans text-[0.875rem] tabular-nums text-[var(--muted-foreground)]">
                {annotations.items.length}{" "}
                {annotations.items.length === 1 ? "annotation" : "annotations"}
              </p>
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={annotations.loading || annotations.refreshing || annotations.busy}
            onClick={() => void annotations.load()}
          >
            <RefreshCw
              aria-hidden="true"
              className={`size-3.5 ${annotations.loading || annotations.refreshing ? "animate-spin" : ""}`}
            />
            Refresh
          </Button>
        </header>

        <form
          onSubmit={handleSearchSubmit}
          className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-6"
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-[1fr_1fr_1.5fr]">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="review-filter-book"
                className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
              >
                Book
              </label>
              {books !== undefined && books.length > 0 ? (
                <Select
                  value={filters.bookId ?? "__all__"}
                  onValueChange={(value) =>
                    applyFilterPatch({ bookId: value === "__all__" ? undefined : value })
                  }
                >
                  <SelectTrigger id="review-filter-book" className="bg-[var(--background)]">
                    <SelectValue placeholder="All books">
                      {filters.bookId
                        ? (bookTitleById.get(filters.bookId) ?? filters.bookId)
                        : "All books"}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All books</SelectItem>
                    {books.map((book) => (
                      <SelectItem key={book.publicId} value={book.publicId}>
                        {book.title}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Input
                  id="review-filter-book"
                  type="text"
                  placeholder="Book ID"
                  value={filters.bookId ?? ""}
                  onChange={(event) =>
                    annotations.setFilters({
                      ...filters,
                      bookId: event.target.value || undefined,
                    })
                  }
                  className="bg-[var(--background)] focus-visible:bg-[var(--background)]"
                />
              )}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="review-filter-type"
                className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
              >
                Type
              </label>
              <Select
                value={filters.type ?? "__all__"}
                onValueChange={(value) =>
                  applyFilterPatch({
                    type: value === "__all__" ? undefined : (value as AnnotationType),
                  })
                }
              >
                <SelectTrigger id="review-filter-type" className="bg-[var(--background)]">
                  <SelectValue placeholder="All types">
                    {filters.type === "highlight"
                      ? "Highlight"
                      : filters.type === "note"
                        ? "Note"
                        : filters.type === "bookmark"
                          ? "Bookmark"
                          : "All types"}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__all__">All types</SelectItem>
                  <SelectItem value="highlight">Highlight</SelectItem>
                  <SelectItem value="note">Note</SelectItem>
                  <SelectItem value="bookmark">Bookmark</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2 lg:col-span-1">
              <label
                htmlFor="review-filter-search"
                className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
              >
                Search
              </label>
              <Input
                id="review-filter-search"
                type="search"
                placeholder="Search annotations"
                value={filters.q ?? ""}
                onChange={(event) => annotations.setFilters({ ...filters, q: event.target.value })}
                className="bg-[var(--background)] focus-visible:bg-[var(--background)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2 font-sans text-[0.8125rem] text-[var(--foreground)] select-none">
              <Checkbox
                id="review-unresolved-only"
                checked={filters.anchorState === "unresolved"}
                onCheckedChange={(checked) =>
                  applyFilterPatch({
                    anchorState: checked === true ? "unresolved" : undefined,
                  })
                }
              />
              <label htmlFor="review-unresolved-only" className="cursor-pointer">
                Needs re-linking only
              </label>
            </div>

            <div className="flex items-center gap-2">
              {hasActiveFilters && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={annotations.loading}
                  onClick={clearFilters}
                >
                  Clear filters
                </Button>
              )}
              <Button type="submit" size="sm" disabled={annotations.loading}>
                Apply
              </Button>
            </div>
          </div>
        </form>

        {annotations.errorMessage !== null && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] leading-snug text-[var(--destructive)]"
          >
            <span>{annotations.errorMessage}</span>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={annotations.loading || annotations.refreshing}
              onClick={() => void annotations.load()}
            >
              Try again
            </Button>
          </div>
        )}

        {annotations.loading && annotations.items.length === 0 ? (
          <div className="grid grid-cols-1 gap-3.5 2xl:grid-cols-2" aria-busy="true">
            <span className="sr-only">Loading annotations…</span>
            {[0, 1, 2, 3].map((index) => (
              <div
                key={index}
                className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-6"
              >
                <div className="flex items-center gap-2.5">
                  <Skeleton className="h-6 w-40 max-w-[60%]" />
                  <Skeleton className="h-5 w-16 rounded-full" />
                </div>
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-5/6" />
                <Skeleton className="h-4 w-2/5" />
              </div>
            ))}
          </div>
        ) : annotations.items.length === 0 && annotations.errorMessage === null ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-[16px] bg-[var(--surface-soft)] px-4 py-10 text-center sm:rounded-[20px] sm:px-6 sm:py-14">
            <Highlighter aria-hidden="true" className="size-6 text-[var(--muted-foreground)]" />
            <p className="m-0 font-[family-name:var(--font-serif)] text-[1.25rem] text-[var(--foreground)]">
              No matching annotations.
            </p>
            {hasActiveFilters && (
              <Button type="button" variant="secondary" size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            )}
          </div>
        ) : annotations.items.length === 0 ? null : (
          <StaggerList>
            <ul className="m-0 grid list-none grid-cols-1 gap-3.5 p-0 2xl:grid-cols-2">
              {annotations.items.map((annotation) => {
                const isEditing = editingId === annotation.publicId;
                const isUnresolved = annotation.anchorState === "unresolved";
                const isDeleted =
                  annotation.deletedAt !== undefined && annotation.deletedAt !== null;
                const resolvedTitle = bookTitleById.get(annotation.bookId);
                const bookLabel = resolvedTitle ?? annotation.bookId;

                return (
                  <li
                    key={annotation.publicId}
                    className="h-full"
                    onContextMenu={(event) =>
                      handleAnnotationContextMenu(event, annotation, isUnresolved, isDeleted)
                    }
                  >
                    <StaggerItem className="flex h-full flex-col gap-2.5 rounded-[16px] bg-[var(--surface-soft)] p-4 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-3 sm:rounded-[20px] sm:p-6">
                      <AnnotationCard
                        annotation={annotation}
                        density="review"
                        bookLabel={bookLabel}
                        shareBookTitle={resolvedTitle}
                        isEditing={isEditing}
                        draftNote={draftNote}
                        noteFieldId={`review-note-${annotation.publicId}`}
                        busy={annotations.busy}
                        confirmDelete
                        canEdit
                        onDraftNoteChange={setDraftNote}
                        onStartEdit={startEdit}
                        onCancelEdit={cancelEdit}
                        onSaveNote={handleSaveNote}
                        onJumpToAnchor={onJumpToAnchor}
                        onRepairAnchor={onRepairAnchor}
                        onShareQuote={onShareQuote}
                        onDelete={(id) => {
                          void annotations.deleteAnnotation(id);
                        }}
                      />
                    </StaggerItem>
                  </li>
                );
              })}
            </ul>
          </StaggerList>
        )}

        {annotations.nextCursor !== null && (
          <div className="flex justify-center">
            <Button
              type="button"
              variant="secondary"
              disabled={annotations.loadingMore || annotations.busy}
              onClick={() => void annotations.loadMore()}
            >
              {annotations.loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        )}
      </section>
    </Reveal>
  );
}
