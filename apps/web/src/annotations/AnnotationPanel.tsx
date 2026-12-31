import type { AnnotationRecord } from "@lector/contracts";
import { RefreshCw } from "lucide-react";
import { type FormEvent, type MouseEvent, useState } from "react";
import { Button } from "../components/ui/button.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "../components/ui/context-menu.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Textarea } from "../components/ui/textarea.js";
import { AnnotationCard, buildAnnotationContextMenuItems } from "./AnnotationCard.js";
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
  const [saveError, setSaveError] = useState<string | null>(null);

  const startEdit = (annotation: AnnotationRecord) => {
    setSaveError(null);
    setEditingId(annotation.publicId);
    setDraftNote(annotation.note ?? "");
  };

  const cancelEdit = () => {
    setSaveError(null);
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
      idPrefix: "ann",
      annotation,
      isUnresolved,
      isDeleted,
      busy,
      onJumpToAnchor,
      onStartEdit: onUpdateNote !== undefined ? startEdit : undefined,
      onRepairAnchor,
      onDelete:
        onDelete !== undefined
          ? (id) => {
              void onDelete(id);
            }
          : undefined,
    });
    if (menuItems.length > 0) {
      openContextMenu(event, { items: menuItems, label: "Annotation actions" });
    }
  };

  const handleSaveNote = (event: FormEvent<HTMLFormElement>, annotation: AnnotationRecord) => {
    event.preventDefault();
    if (!onUpdateNote) {
      return;
    }
    setSaveError(null);
    void Promise.resolve()
      .then(() => onUpdateNote(annotation.publicId, draftNote, annotation.revision))
      .then((result) => {
        if (result === null || result === false) {
          return;
        }
        setEditingId(null);
        setDraftNote("");
      })
      .catch(() => {
        setSaveError("Couldn't save your note. Your draft is still here — please try again.");
      });
  };

  const activeError = saveError ?? errorMessage;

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

      {activeError !== null && (
        <div
          role="alert"
          className="rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 text-[0.8125rem] leading-snug text-[var(--destructive)]"
        >
          {activeError}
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

            return (
              <li
                key={annotation.publicId}
                onContextMenu={(event) =>
                  handleAnnotationContextMenu(event, annotation, isUnresolved, isDeleted)
                }
                className="flex flex-col gap-2 rounded-[14px] bg-[var(--surface-soft)] p-3 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:gap-2.5 sm:rounded-[16px] sm:p-4"
              >
                <AnnotationCard
                  annotation={annotation}
                  density="compact"
                  isEditing={isEditing}
                  draftNote={draftNote}
                  noteFieldId={`annotation-note-${annotation.publicId}`}
                  busy={busy}
                  canEdit={onUpdateNote !== undefined}
                  onDraftNoteChange={setDraftNote}
                  onStartEdit={startEdit}
                  onCancelEdit={cancelEdit}
                  onSaveNote={handleSaveNote}
                  onJumpToAnchor={onJumpToAnchor}
                  onRepairAnchor={onRepairAnchor}
                  onShareQuote={onShareQuote}
                  onDelete={
                    onDelete !== undefined
                      ? (id) => {
                          void onDelete(id);
                        }
                      : undefined
                  }
                />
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
