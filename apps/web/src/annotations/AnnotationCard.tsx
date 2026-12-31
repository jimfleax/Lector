import type { AnnotationRecord } from "@lector/contracts";
import { AlertTriangle, Copy, CornerDownRight, Pencil, Share2, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import type { ContextMenuItemDef } from "../components/ui/context-menu.js";
import { copyTextToClipboard } from "../lib/clipboard.js";
import { Textarea } from "../components/ui/textarea.js";
import { HIGHLIGHT_COLOR_STYLES, type SelectableHighlightColor } from "./highlight-colors.js";
import type { QuoteCardPayload } from "./quote-card-renderer.js";

export interface BuildAnnotationContextMenuOptions {
  readonly idPrefix: string;
  readonly annotation: AnnotationRecord;
  readonly isUnresolved: boolean;
  readonly isDeleted: boolean;
  readonly busy: boolean;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onStartEdit?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onDelete?: ((annotationId: string) => void) | undefined;
}

export function buildAnnotationContextMenuItems(
  options: BuildAnnotationContextMenuOptions,
): ContextMenuItemDef[] {
  const {
    idPrefix,
    annotation,
    isUnresolved,
    isDeleted,
    busy,
    onJumpToAnchor,
    onStartEdit,
    onRepairAnchor,
    onDelete,
  } = options;
  const items: ContextMenuItemDef[] = [];

  if (onJumpToAnchor !== undefined) {
    items.push({
      kind: "action",
      id: `${idPrefix}-jump-${annotation.publicId}`,
      label: "Jump to passage",
      icon: <CornerDownRight className="size-4" strokeWidth={1.9} />,
      disabled: busy,
      onSelect: () => onJumpToAnchor(annotation),
    });
  }
  if (onStartEdit !== undefined && !isDeleted) {
    items.push({
      kind: "action",
      id: `${idPrefix}-edit-${annotation.publicId}`,
      label: "Edit note",
      icon: <Pencil className="size-4" strokeWidth={1.9} />,
      disabled: busy,
      onSelect: () => onStartEdit(annotation),
    });
  }
  if (annotation.selectedText !== undefined && annotation.selectedText !== "") {
    const quote = annotation.selectedText;
    items.push({
      kind: "action",
      id: `${idPrefix}-copy-quote-${annotation.publicId}`,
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
      id: `${idPrefix}-copy-note-${annotation.publicId}`,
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
      id: `${idPrefix}-repair-${annotation.publicId}`,
      label: "Re-link highlight",
      icon: <AlertTriangle className="size-4" strokeWidth={1.9} />,
      disabled: busy,
      onSelect: () => onRepairAnchor(annotation),
    });
  }
  if (onDelete !== undefined && !isDeleted) {
    if (items.length > 0) {
      items.push({ kind: "separator", id: `${idPrefix}-sep-${annotation.publicId}` });
    }
    items.push({
      kind: "action",
      id: `${idPrefix}-delete-${annotation.publicId}`,
      label: "Delete",
      icon: <Trash2 className="size-4" strokeWidth={1.9} />,
      destructive: true,
      disabled: busy,
      onSelect: () => onDelete(annotation.publicId),
    });
  }
  return items;
}

export interface AnnotationCardProps {
  readonly annotation: AnnotationRecord;
  readonly density: "compact" | "review";
  readonly bookLabel?: string | undefined;
  readonly shareBookTitle?: string | undefined;
  readonly isEditing: boolean;
  readonly draftNote: string;
  readonly noteFieldId: string;
  readonly busy: boolean;
  readonly confirmDelete?: boolean | undefined;
  readonly onDraftNoteChange: (value: string) => void;
  readonly onStartEdit: (annotation: AnnotationRecord) => void;
  readonly onCancelEdit: () => void;
  readonly onSaveNote: (event: FormEvent<HTMLFormElement>, annotation: AnnotationRecord) => void;
  readonly onJumpToAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onRepairAnchor?: ((annotation: AnnotationRecord) => void) | undefined;
  readonly onShareQuote?: ((payload: QuoteCardPayload) => void) | undefined;
  readonly onDelete?: ((annotationId: string) => void) | undefined;
  readonly canEdit: boolean;
}

export function AnnotationCard(props: AnnotationCardProps) {
  const {
    annotation,
    density,
    bookLabel,
    shareBookTitle,
    isEditing,
    draftNote,
    noteFieldId,
    busy,
    confirmDelete = false,
    onDraftNoteChange,
    onStartEdit,
    onCancelEdit,
    onSaveNote,
    onJumpToAnchor,
    onRepairAnchor,
    onShareQuote,
    onDelete,
    canEdit,
  } = props;

  const [pendingDelete, setPendingDelete] = useState(false);

  const isUnresolved = annotation.anchorState === "unresolved";
  const isDeleted = annotation.deletedAt !== undefined && annotation.deletedAt !== null;
  const isCompact = density === "compact";
  const colorStyle =
    annotation.color !== "none"
      ? HIGHLIGHT_COLOR_STYLES[annotation.color as SelectableHighlightColor]
      : undefined;

  const hasShare =
    onShareQuote !== undefined &&
    annotation.selectedText !== undefined &&
    annotation.selectedText !== "";
  const showActionBar =
    onJumpToAnchor !== undefined ||
    hasShare ||
    (canEdit && !isEditing && !isDeleted) ||
    (onDelete !== undefined && !isDeleted);

  const actionButtonClass = isCompact
    ? "h-7 px-2 text-[0.75rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10"
    : "h-8 px-2.5 text-[0.8125rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)] pointer-coarse:min-h-10";
  const iconClass = isCompact ? "size-3" : "size-3.5";

  const badges = (
    <div className="flex flex-wrap items-center gap-2 font-sans text-[0.75rem] tabular-nums">
      <Badge
        variant="neutral"
        className={
          isCompact
            ? "bg-[var(--background)]/70 capitalize"
            : "bg-[var(--background)]/75 capitalize"
        }
      >
        {annotation.type}
      </Badge>
      {colorStyle !== undefined && (
        <span className="inline-flex items-center gap-1.5 text-[var(--muted-foreground)]">
          <span
            aria-hidden="true"
            className={`${isCompact ? "size-2" : "size-2.5"} rounded-full ${colorStyle.dot}`}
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
  );

  return (
    <>
      {bookLabel !== undefined ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <strong className="font-[family-name:var(--font-serif)] text-[1.1875rem] font-medium leading-snug text-[var(--foreground)]">
            {bookLabel}
          </strong>
          {badges}
        </div>
      ) : (
        badges
      )}

      {annotation.selectedText !== undefined && annotation.selectedText !== "" && (
        <blockquote
          data-selectable="true"
          className={`m-0 select-text border-l-2 font-[family-name:var(--font-serif)] text-[var(--foreground)] ${
            isCompact
              ? "pl-3 text-[1.0625rem] leading-[1.55]"
              : "pl-4 text-[1.125rem] leading-[1.6]"
          } ${colorStyle?.quoteBorder ?? "border-l-[var(--border)]"}`}
        >
          {annotation.selectedText}
        </blockquote>
      )}

      {isEditing ? (
        <form
          onSubmit={(event) => onSaveNote(event, annotation)}
          className={`flex flex-col ${isCompact ? "gap-2" : "gap-2.5"}`}
        >
          <label
            htmlFor={noteFieldId}
            className="text-[0.75rem] font-medium text-[var(--muted-foreground)]"
          >
            Note
          </label>
          <Textarea
            id={noteFieldId}
            rows={3}
            value={draftNote}
            disabled={busy}
            onChange={(event) => onDraftNoteChange(event.target.value)}
            className="bg-[var(--background)] focus-visible:bg-[var(--background)]"
          />
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Save
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onCancelEdit}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        annotation.note !== undefined &&
        annotation.note !== "" && (
          <p
            data-selectable="true"
            className={`m-0 select-text font-sans leading-relaxed text-[var(--muted-foreground)] ${
              isCompact ? "text-[0.875rem]" : "text-[0.9375rem]"
            }`}
          >
            {annotation.note}
          </p>
        )
      )}

      {showActionBar && (
        <div className={`flex flex-wrap items-center gap-1 pt-0.5 ${isCompact ? "" : "mt-auto"}`}>
          {onJumpToAnchor !== undefined && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onJumpToAnchor(annotation)}
              className={actionButtonClass}
            >
              <CornerDownRight aria-hidden="true" className={iconClass} />
              Jump
            </Button>
          )}
          {hasShare && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="Share quote card"
              disabled={busy}
              onClick={() =>
                onShareQuote({
                  text: annotation.selectedText ?? "",
                  ...(shareBookTitle !== undefined ? { bookTitle: shareBookTitle } : {}),
                })
              }
              className={actionButtonClass}
            >
              <Share2 aria-hidden="true" className={iconClass} />
              Share
            </Button>
          )}
          {canEdit && !isEditing && !isDeleted && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => onStartEdit(annotation)}
              className={actionButtonClass}
            >
              <Pencil aria-hidden="true" className={iconClass} />
              Edit
            </Button>
          )}
          {onDelete !== undefined &&
            !isDeleted &&
            (confirmDelete && pendingDelete ? (
              <fieldset
                aria-label="Confirm delete annotation"
                className="m-0 inline-flex items-center gap-1 rounded-[10px] border-0 bg-[var(--destructive-soft)] px-2 py-0.5"
              >
                <span className="font-sans text-[0.75rem] font-medium text-[var(--destructive)]">
                  Delete?
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setPendingDelete(false)}
                  className="h-6 px-2 text-[0.75rem] text-[var(--foreground)]"
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => {
                    setPendingDelete(false);
                    onDelete(annotation.publicId);
                  }}
                  className="h-6 px-2 text-[0.75rem] font-semibold text-[var(--destructive)] hover:bg-[var(--destructive)]/15"
                >
                  Confirm
                </Button>
              </fieldset>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => {
                  if (confirmDelete) {
                    setPendingDelete(true);
                  } else {
                    onDelete(annotation.publicId);
                  }
                }}
                className={`${
                  isCompact ? "h-7 px-2 text-[0.75rem]" : "h-8 px-2.5 text-[0.8125rem]"
                } text-[var(--muted-foreground)] hover:bg-[var(--destructive-soft)] hover:text-[var(--destructive)] pointer-coarse:min-h-10`}
              >
                <Trash2 aria-hidden="true" className={iconClass} />
                Delete
              </Button>
            ))}
        </div>
      )}
    </>
  );
}
