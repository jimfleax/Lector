import type { AnnotationRecord } from "@lector/contracts";
import {
  AlertTriangle,
  Copy,
  CornerDownRight,
  Pencil,
  RefreshCw,
  Share2,
  Trash2,
} from "lucide-react";
import { type FormEvent, type MouseEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Textarea } from "../components/ui/textarea.js";
import { HIGHLIGHT_COLOR_STYLES, type SelectableHighlightColor } from "./SelectionPopover.js";
import type { QuoteCardPayload } from "./quote-card-renderer.js";

export interface AnnotationDraftProps {
  readonly selectedText?: string | undefined;
  readonly text: string;
  readonly onChangeText: (text: string) => void;
  readonly onSave: (event: FormEvent<HTMLFormElement>) => void;
  readonly onCancel: () => void;
}

export interface AnnotationPanelProps {
  readonly items: readonly AnnotationRecord[];
  readonly loading: boolean;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly nextCursor?: string | null | undefined;
  readonly loadingMore?: boolean | undefined;
  readonly draft?: AnnotationDraftProps | undefined;
  readonly onRefresh?: (() => void) | (() => Promise<unknown>) | undefined;
  readonly onLoadMore?: (() => void) | (() => Promise<unknown>) | undefined;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onUpdateNote?:
    | ((annotationId: string, note: string, baseRevision: number) => void)
    | ((annotationId: string, note: string, baseRevision: number) => Promise<unknown>)
    | undefined;
  readonly onDelete?:
    | ((annotationId: string) => void)
    | ((annotationId: string) => Promise<unknown>)
    | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onShareQuote?: ((payload: QuoteCardPayload) => void) | undefined;
}

export function AnnotationPanel(props: AnnotationPanelProps) {
  const {
    items,
    loading,
    busy,
    errorMessage,
    nextCursor = null,
    loadingMore = false,
    draft,
    onRefresh,
    onLoadMore,
    onJumpToAnchor,
    onUpdateNote,
    onDelete,
    onRepairAnchor,
    onShareQuote,
  } = props;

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
        id: `ann-jump-${annotation.publicId}`,
        label: "Jump to passage",
        icon: <CornerDownRight className="size-4" strokeWidth={1.9} />,
        disabled: busy,
        onSelect: () => onJumpToAnchor(annotation),
      });
    }
    if (onUpdateNote !== undefined && !isDeleted) {
      items.push({
        kind: "action",
        id: `ann-edit-${annotation.publicId}`,
        label: "Edit note",
        icon: <Pencil className="size-4" strokeWidth={1.9} />,
        disabled: busy,
        onSelect: () => startEdit(annotation),
      });
    }
    if (annotation.selectedText !== undefined && annotation.selectedText !== "") {
      const quote = annotation.selectedText;
      items.push({
        kind: "action",
        id: `ann-copy-quote-${annotation.publicId}`,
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
        id: `ann-copy-note-${annotation.publicId}`,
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
        id: `ann-repair-${annotation.publicId}`,
        label: "Re-link highlight",
        icon: <AlertTriangle className="size-4" strokeWidth={1.9} />,
        disabled: busy,
        onSelect: () => onRepairAnchor(annotation),
      });
    }
    if (onDelete !== undefined && !isDeleted) {
      if (items.length > 0) {
        items.push({ kind: "separator", id: `ann-sep-${annotation.publicId}` });
      }
      items.push({
        kind: "action",
        id: `ann-delete-${annotation.publicId}`,
        label: "Delete",
        icon: <Trash2 className="size-4" strokeWidth={1.9} />,
        destructive: true,
        disabled: busy,
        onSelect: () => {
          void onDelete(annotation.publicId);
        },
      });
    }
    if (items.length > 0) {
      openContextMenu(event, { items, label: "Annotation actions" });
    }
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
    if (!onUpdateNote) {
      return;
    }
    void Promise.resolve(onUpdateNote(annotation.publicId, draftNote, annotation.revision)).then(
      () => {
        setEditingId(null);
        setDraftNote("");
      },
    );
  };

  return (
    <aside aria-label="Annotations" className="flex w-full flex-col gap-4 font-sans">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2">
          <h2 className="m-0 font-[family-name:var(--font-display)] text-[1.375rem] font-medium leading-none tracking-[-0.01em] text-[var(--foreground)]">
            Annotations
          </h2>
          {!loading && items.length > 0 && (
            <span className="font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]">
              {items.length}
            </span>
          )}
        </div>
        {onRefresh !== undefined && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={loading || busy}
            onClick={() => void onRefresh()}
            className="text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            <RefreshCw aria-hidden="true" className="size-3.5" />
            Refresh
          </Button>
        )}
      </header>

      {errorMessage !== null && (
        <div
          role="alert"
          className="rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 text-[0.8125rem] leading-snug text-[var(--destructive)]"
        >
          {errorMessage}
        </div>
      )}

      {draft !== undefined && (
        <form
          aria-label="Add note"
          onSubmit={draft.onSave}
          className="flex flex-col gap-3 rounded-[14px] border border-[var(--reader-accent-ring,var(--border))] bg-[var(--reader-surface,var(--surface-soft))] p-3.5"
        >
          <span className="font-sans text-[0.6875rem] font-semibold uppercase tracking-[0.06em] text-[var(--reader-muted,var(--muted-foreground))]">
            New note
          </span>
          {draft.selectedText !== undefined && draft.selectedText !== "" && (
            <blockquote
              data-selectable="true"
              className="m-0 select-text border-l-2 border-[var(--reader-accent,var(--ns-accent))]/65 pl-3 font-[family-name:var(--font-serif)] text-[0.95rem] italic leading-relaxed text-[var(--reader-muted,var(--muted-foreground))]"
            >
              {draft.selectedText}
            </blockquote>
          )}
          <div className="flex flex-col gap-1.5">
            <label htmlFor="lector-new-note" className="sr-only">
              Note
            </label>
            <Textarea
              id="lector-new-note"
              rows={3}
              autoFocus
              placeholder="Write your note…"
              value={draft.text}
              disabled={busy}
              onChange={(event) => draft.onChangeText(event.target.value)}
              className="border-[var(--reader-border,var(--border))] bg-[var(--reader-canvas,var(--background))] text-[var(--reader-ink,var(--foreground))]"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={busy || draft.text.trim() === ""}>
              Save note
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={draft.onCancel}
            >
              Cancel
            </Button>
          </div>
        </form>
      )}

      {loading && items.length === 0 ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <span className="sr-only">Loading annotations…</span>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-soft)] p-3 sm:gap-2.5 sm:rounded-[16px] sm:p-4"
            >
              <div className="flex items-center gap-2">
                <Skeleton className="h-5 w-20 rounded-full" />
                <Skeleton className="h-4 w-14 rounded-full" />
              </div>
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-4/5" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="rounded-[14px] bg-[var(--surface-soft)] px-3.5 py-5 text-center sm:rounded-[16px] sm:px-4 sm:py-6">
          <p className="m-0 text-[0.875rem] text-[var(--muted-foreground)]">
            No highlights or notes yet.
          </p>
        </div>
      ) : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((annotation) => {
            const isEditing = editingId === annotation.publicId;
            const isUnresolved = annotation.anchorState === "unresolved";
            const isDeleted = annotation.deletedAt !== undefined && annotation.deletedAt !== null;
            const colorStyle =
              annotation.color !== "none"
                ? HIGHLIGHT_COLOR_STYLES[annotation.color as SelectableHighlightColor]
                : undefined;

            return (
              <li
                key={annotation.publicId}
                onContextMenu={(event) =>
                  handleAnnotationContextMenu(event, annotation, isUnresolved, isDeleted)
                }
                className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-soft)] p-3 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-2.5 sm:rounded-[16px] sm:p-4"
              >
                <div className="flex flex-wrap items-center gap-2 font-sans text-[0.75rem] tabular-nums">
                  <Badge variant="neutral" className="bg-[var(--background)]/70 capitalize">
                    {annotation.type}
                  </Badge>
                  {colorStyle !== undefined && (
                    <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
                      <span
                        aria-hidden="true"
                        className={`size-2 rounded-full ${colorStyle.dot}`}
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
                        disabled={busy}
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

                {annotation.selectedText !== undefined && annotation.selectedText !== "" && (
                  <blockquote
                    data-selectable="true"
                    className={`m-0 select-text border-l-2 pl-3 font-[family-name:var(--font-serif)] text-[1.0625rem] leading-[1.55] text-[var(--foreground)] ${
                      colorStyle?.quoteBorder ?? "border-l-[var(--border)]"
                    }`}
                  >
                    {annotation.selectedText}
                  </blockquote>
                )}

                {isEditing ? (
                  <form
                    onSubmit={(event) => handleSaveNote(event, annotation)}
                    className="flex flex-col gap-2"
                  >
                    <label
                      htmlFor={`annotation-note-${annotation.publicId}`}
                      className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
                    >
                      Note
                    </label>
                    <Textarea
                      id={`annotation-note-${annotation.publicId}`}
                      rows={3}
                      value={draftNote}
                      disabled={busy}
                      onChange={(event) => setDraftNote(event.target.value)}
                      className="bg-[var(--background)] focus-visible:bg-[var(--background)]"
                    />
                    <div className="flex items-center gap-2">
                      <Button type="submit" size="sm" disabled={busy}>
                        Save
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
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
                      className="m-0 select-text font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
                    >
                      {annotation.note}
                    </p>
                  )
                )}

                {(onJumpToAnchor !== undefined ||
                  (onShareQuote !== undefined &&
                    annotation.selectedText !== undefined &&
                    annotation.selectedText !== "") ||
                  (onUpdateNote !== undefined && !isEditing && !isDeleted) ||
                  (onDelete !== undefined && !isDeleted)) && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {onJumpToAnchor !== undefined && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => onJumpToAnchor(annotation)}
                        className="h-7 px-2 text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                      >
                        <CornerDownRight aria-hidden="true" className="size-3" />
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
                          disabled={busy}
                          onClick={() => onShareQuote({ text: annotation.selectedText ?? "" })}
                          className="h-7 px-2 text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                        >
                          <Share2 aria-hidden="true" className="size-3" />
                          Share
                        </Button>
                      )}
                    {onUpdateNote !== undefined && !isEditing && !isDeleted && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => startEdit(annotation)}
                        className="h-7 px-2 text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
                      >
                        <Pencil aria-hidden="true" className="size-3" />
                        Edit
                      </Button>
                    )}
                    {onDelete !== undefined && !isDeleted && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => void onDelete(annotation.publicId)}
                        className="h-7 px-2 text-[0.75rem] text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] pointer-coarse:min-h-10"
                      >
                        <Trash2 aria-hidden="true" className="size-3" />
                        Delete
                      </Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {nextCursor !== null && onLoadMore !== undefined && (
        <Button
          type="button"
          variant="secondary"
          disabled={loadingMore || busy}
          onClick={() => void onLoadMore()}
          className="w-full"
        >
          {loadingMore ? "Loading…" : "Load more"}
        </Button>
      )}
    </aside>
  );
}
