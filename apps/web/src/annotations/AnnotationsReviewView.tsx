import type { AnnotationRecord, AnnotationType } from "@lector/contracts";
import {
  AlertTriangle,
  Copy,
  CornerDownRight,
  Highlighter,
  Pencil,
  RefreshCw,
  Share2,
  Trash2,
} from "lucide-react";
import { type FormEvent, type MouseEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Checkbox } from "../components/ui/checkbox.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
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
import { Textarea } from "../components/ui/textarea.js";
import { HIGHLIGHT_COLOR_STYLES, type SelectableHighlightColor } from "./SelectionPopover.js";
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

  const handleAnnotationContextMenu = (
    event: MouseEvent<HTMLLIElement>,
    annotation: AnnotationRecord,
    isUnresolved: boolean,
    isDeleted: boolean,
  ) => {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const items: ContextMenuItemDef[] = [];
    if (onJumpToAnchor !== undefined) {
      items.push({
        kind: "action",
        id: `review-ann-jump-${annotation.publicId}`,
        label: "Jump to passage",
        icon: <CornerDownRight className="size-4" strokeWidth={1.9} />,
        disabled: annotations.busy,
        onSelect: () => onJumpToAnchor(annotation),
      });
    }
    if (!isDeleted) {
      items.push({
        kind: "action",
        id: `review-ann-edit-${annotation.publicId}`,
        label: "Edit note",
        icon: <Pencil className="size-4" strokeWidth={1.9} />,
        disabled: annotations.busy,
        onSelect: () => startEdit(annotation),
      });
    }
    if (annotation.selectedText !== undefined && annotation.selectedText !== "") {
      const quote = annotation.selectedText;
      items.push({
        kind: "action",
        id: `review-ann-copy-quote-${annotation.publicId}`,
        label: "Copy quote",
        icon: <Copy className="size-4" strokeWidth={1.9} />,
        onSelect: () => {
          void copyTextToClipboard(quote);
        },
      });
    }
    if (annotation.note !== undefined && annotation.note !== "") {
      const note = annotation.note;
      items.push({
        kind: "action",
        id: `review-ann-copy-note-${annotation.publicId}`,
        label: "Copy note",
        icon: <Copy className="size-4" strokeWidth={1.9} />,
        onSelect: () => {
          void copyTextToClipboard(note);
        },
      });
    }
    if (isUnresolved && onRepairAnchor !== undefined) {
      items.push({
        kind: "action",
        id: `review-ann-repair-${annotation.publicId}`,
        label: "Re-link highlight",
        icon: <AlertTriangle className="size-4" strokeWidth={1.9} />,
        disabled: annotations.busy,
        onSelect: () => onRepairAnchor(annotation),
      });
    }
    if (!isDeleted) {
      if (items.length > 0) {
        items.push({ kind: "separator", id: `review-ann-sep-${annotation.publicId}` });
      }
      items.push({
        kind: "action",
        id: `review-ann-delete-${annotation.publicId}`,
        label: "Delete",
        icon: <Trash2 className="size-4" strokeWidth={1.9} />,
        destructive: true,
        disabled: annotations.busy,
        onSelect: () => {
          void annotations.deleteAnnotation(annotation.publicId);
        },
      });
    }
    if (items.length > 0) {
      openContextMenu(event, { items, label: "Annotation actions" });
    }
  };

  const bookTitleById = new Map((books ?? []).map((book) => [book.publicId, book.title]));

  const applyFilterPatch = (patch: Partial<AnnotationFilters>) => {
    const nextFilters: AnnotationFilters = { ...filters, ...patch };
    annotations.setFilters(nextFilters);
    void annotations.load(nextFilters);
  };

  const handleSearchSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void annotations.load(filters);
  };

  const startEdit = (annotation: AnnotationRecord) => {
    setEditingId(annotation.publicId);
    setDraftNote(annotation.note ?? "");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftNote("");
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

            <Button type="submit" size="sm" disabled={annotations.loading}>
              Apply
            </Button>
          </div>
        </form>

        {annotations.errorMessage !== null && (
          <div
            role="alert"
            className="rounded-[14px] bg-[var(--destructive-soft)] px-4 py-3 text-[0.875rem] leading-snug text-[var(--destructive)]"
          >
            {annotations.errorMessage}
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
        ) : annotations.items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2.5 rounded-[16px] bg-[var(--surface-soft)] px-4 py-10 text-center sm:rounded-[20px] sm:px-6 sm:py-14">
            <Highlighter aria-hidden="true" className="size-6 text-[var(--muted-foreground)]" />
            <p className="m-0 font-[family-name:var(--font-serif)] text-[1.25rem] text-[var(--foreground)]">
              No matching annotations.
            </p>
          </div>
        ) : (
          <StaggerList>
            <ul className="m-0 grid list-none grid-cols-1 gap-3.5 p-0 2xl:grid-cols-2">
              {annotations.items.map((annotation) => {
                const isEditing = editingId === annotation.publicId;
                const isUnresolved = annotation.anchorState === "unresolved";
                const isDeleted =
                  annotation.deletedAt !== undefined && annotation.deletedAt !== null;
                const bookLabel = bookTitleById.get(annotation.bookId) ?? annotation.bookId;
                const colorStyle =
                  annotation.color !== "none"
                    ? HIGHLIGHT_COLOR_STYLES[annotation.color as SelectableHighlightColor]
                    : undefined;

                return (
                  <li
                    key={annotation.publicId}
                    className="h-full"
                    onContextMenu={(event) =>
                      handleAnnotationContextMenu(event, annotation, isUnresolved, isDeleted)
                    }
                  >
                    <StaggerItem className="flex h-full flex-col gap-2.5 rounded-[16px] bg-[var(--surface-soft)] p-4 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-3 sm:rounded-[20px] sm:p-6">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                        <strong className="font-[family-name:var(--font-serif)] text-[1.1875rem] font-medium leading-snug text-[var(--foreground)]">
                          {bookLabel}
                        </strong>
                        <div className="flex flex-wrap items-center gap-2 font-sans text-[0.75rem] tabular-nums">
                          <Badge variant="neutral" className="bg-[var(--background)]/75 capitalize">
                            {annotation.type}
                          </Badge>
                          {colorStyle !== undefined && (
                            <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
                              <span
                                aria-hidden="true"
                                className={`size-2.5 rounded-full ${colorStyle.dot}`}
                              />
                              <span className="sr-only">(</span>
                              {annotation.color}
                              <span className="sr-only">)</span>
                            </span>
                          )}
                          {isDeleted && <Badge variant="destructive">Deleted</Badge>}
                          {isUnresolved &&
                            (onRepairAnchor !== undefined ? (
                              <button
                                type="button"
                                disabled={annotations.busy}
                                onClick={() => onRepairAnchor(annotation)}
                                className="inline-flex items-center gap-1 rounded-full border-0 bg-[var(--warning-soft)] px-2.5 py-0.5 font-sans text-[0.75rem] font-medium text-[var(--warning)] transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)] disabled:pointer-events-none disabled:opacity-50"
                              >
                                <AlertTriangle aria-hidden="true" className="size-3" />
                                Needs re-linking — Fix
                              </button>
                            ) : (
                              <Badge variant="warning">
                                <AlertTriangle aria-hidden="true" className="size-3" />
                                Needs re-linking — Fix
                              </Badge>
                            ))}
                        </div>
                      </div>

                      {annotation.selectedText !== undefined && annotation.selectedText !== "" && (
                        <blockquote
                          data-selectable="true"
                          className={`m-0 select-text border-l-2 pl-4 font-[family-name:var(--font-serif)] text-[1.125rem] leading-[1.6] text-[var(--foreground)] ${
                            colorStyle?.quoteBorder ?? "border-l-[var(--border)]"
                          }`}
                        >
                          {annotation.selectedText}
                        </blockquote>
                      )}

                      {isEditing ? (
                        <form
                          onSubmit={(event) => handleSaveNote(event, annotation)}
                          className="flex flex-col gap-2.5"
                        >
                          <label
                            htmlFor={`review-note-${annotation.publicId}`}
                            className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
                          >
                            Note
                          </label>
                          <Textarea
                            id={`review-note-${annotation.publicId}`}
                            rows={3}
                            value={draftNote}
                            disabled={annotations.busy}
                            onChange={(event) => setDraftNote(event.target.value)}
                            className="bg-[var(--background)] focus-visible:bg-[var(--background)]"
                          />
                          <div className="flex items-center gap-2">
                            <Button type="submit" size="sm" disabled={annotations.busy}>
                              Save
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={annotations.busy}
                              onClick={cancelEdit}
                            >
                              Cancel
                            </Button>
                          </div>
                        </form>
                      ) : (
                        annotation.note !== undefined &&
                        annotation.note !== "" && (
                          <p
                            data-selectable="true"
                            className="m-0 select-text font-sans text-[0.9375rem] leading-relaxed text-[var(--muted-foreground)]"
                          >
                            {annotation.note}
                          </p>
                        )
                      )}

                      {(onJumpToAnchor !== undefined ||
                        (onShareQuote !== undefined &&
                          annotation.selectedText !== undefined &&
                          annotation.selectedText !== "") ||
                        (!isEditing && !isDeleted) ||
                        !isDeleted) && (
                        <div className="mt-auto flex flex-wrap items-center gap-1 pt-0.5">
                          {onJumpToAnchor !== undefined && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={annotations.busy}
                              onClick={() => onJumpToAnchor(annotation)}
                              className="h-8 px-2.5 text-[0.8125rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                            >
                              <CornerDownRight aria-hidden="true" className="size-3.5" />
                              Jump
                            </Button>
                          )}
                          {onShareQuote !== undefined &&
                            annotation.selectedText !== undefined &&
                            annotation.selectedText !== "" && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                aria-label="Share quote card"
                                disabled={annotations.busy}
                                onClick={() =>
                                  onShareQuote({
                                    text: annotation.selectedText ?? "",
                                    bookTitle: bookTitleById.get(annotation.bookId),
                                  })
                                }
                                className="h-8 px-2.5 text-[0.8125rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                              >
                                <Share2 aria-hidden="true" className="size-3.5" />
                                Share
                              </Button>
                            )}
                          {!isEditing && !isDeleted && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={annotations.busy}
                              onClick={() => startEdit(annotation)}
                              className="h-8 px-2.5 text-[0.8125rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                            >
                              <Pencil aria-hidden="true" className="size-3.5" />
                              Edit
                            </Button>
                          )}
                          {!isDeleted && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={annotations.busy}
                              onClick={() => void annotations.deleteAnnotation(annotation.publicId)}
                              className="h-8 px-2.5 text-[0.8125rem] text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] pointer-coarse:min-h-10"
                            >
                              <Trash2 aria-hidden="true" className="size-3.5" />
                              Delete
                            </Button>
                          )}
                        </div>
                      )}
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
