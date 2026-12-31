import { Copy, Eraser, Star } from "lucide-react";
import {
  type BookReview,
  REVIEW_MAX_NOTE_LENGTH,
  type UpsertBookReviewRequest,
} from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "../components/ui/button.js";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Skeleton } from "../components/ui/skeleton.js";
import { Textarea } from "../components/ui/textarea.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface BookReviewCardProps {
  readonly bookId: string;
  readonly initialReview?: BookReview | null;
  readonly loading?: boolean;
  readonly saving?: boolean;
  readonly saved?: boolean;
  readonly error?: string | null;
  readonly onSave: (bookId: string, input: UpsertBookReviewRequest) => void;
}

const RATING_OPTIONS = [1, 2, 3, 4, 5] as const;

export function BookReviewCard(props: BookReviewCardProps) {
  const {
    bookId,
    initialReview = null,
    loading = false,
    saving = false,
    saved = false,
    error = null,
    onSave,
  } = props;

  const { openContextMenu } = useContextMenu();
  const [rating, setRating] = useState<number>(initialReview?.rating ?? 5);
  const [note, setNote] = useState<string>(initialReview?.note ?? "");

  useEffect(() => {
    setRating(initialReview?.rating ?? 5);
    setNote(initialReview?.note ?? "");
  }, [initialReview]);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = note.trim();
    onSave(bookId, {
      rating,
      ...(trimmed.length > 0 ? { note: trimmed } : {}),
    });
  }

  const savedReviewNote = initialReview?.note?.trim() ?? "";
  const isDirty = rating !== (initialReview?.rating ?? 5) || note.trim() !== savedReviewNote;

  function handleContextMenu(event: React.MouseEvent<HTMLElement>) {
    if (shouldAllowNativeContextMenu(event.target)) {
      return;
    }
    const items: ContextMenuItemDef[] = [];
    if (savedReviewNote.length > 0) {
      items.push({
        kind: "action",
        id: `review-copy-${bookId}`,
        label: "Copy review text",
        icon: <Copy className="size-4" strokeWidth={1.75} />,
        onSelect: () => {
          void copyTextToClipboard(initialReview?.note ?? savedReviewNote);
        },
      });
    }
    if (note.length > 0) {
      items.push({
        kind: "action",
        id: `review-clear-${bookId}`,
        label: "Clear draft note",
        icon: <Eraser className="size-4" strokeWidth={1.75} />,
        disabled: saving,
        onSelect: () => setNote(""),
      });
    }
    if (items.length === 0) {
      return;
    }
    openContextMenu(event, { items, label: "Your review" });
  }

  return (
    <section
      aria-labelledby={`review-heading-${bookId}`}
      onContextMenu={handleContextMenu}
      className="flex flex-col gap-3.5 rounded-[16px] bg-[var(--surface-soft)] p-3.5 sm:gap-4 sm:rounded-[20px] sm:p-6"
    >
      <div className="flex flex-col gap-0.5">
        <h3
          id={`review-heading-${bookId}`}
          className="m-0 font-[var(--font-display)] text-[1.35rem] font-medium leading-tight text-[var(--foreground)]"
        >
          Your review
        </h3>
        <p className="m-0 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
          Private — only visible to you
        </p>
      </div>

      {loading ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <span className="sr-only">Loading review…</span>
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-8 w-36 rounded-[8px]" />
            <Skeleton className="h-8 w-20 rounded-[9px]" />
          </div>
          <Skeleton className="h-24 w-full rounded-[12px]" />
          <Skeleton className="h-9 w-28 rounded-[12px]" />
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
            <div
              role="radiogroup"
              aria-label="Star rating"
              className="flex items-center gap-0.5 sm:gap-1"
            >
              {RATING_OPTIONS.map((value) => {
                const active = value <= rating;
                const isSelected = value === rating;
                return (
                  <label
                    key={value}
                    className={`touch-hit inline-flex size-7 cursor-pointer items-center justify-center rounded-[8px] transition-colors hover:bg-[var(--surface-hover)] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--ns-accent)] sm:size-8 ${
                      saving ? "pointer-events-none opacity-50" : ""
                    }`}
                  >
                    <input
                      type="radio"
                      name={`review-star-${bookId}`}
                      value={value}
                      checked={isSelected}
                      aria-label={`${value} out of 5 stars`}
                      disabled={saving}
                      onChange={() => setRating(value)}
                      className="sr-only"
                    />
                    <Star
                      aria-hidden="true"
                      className={
                        active
                          ? "size-4.5 fill-[var(--ns-accent)] text-[var(--ns-accent)]"
                          : "size-4.5 text-[var(--dot-inactive)]"
                      }
                      strokeWidth={1.75}
                    />
                  </label>
                );
              })}
            </div>

            <label
              htmlFor={`review-rating-${bookId}`}
              className="inline-flex items-center gap-1.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)] sm:gap-2"
            >
              <span>Rating</span>
              <Select
                name="rating"
                value={String(rating)}
                disabled={saving}
                onValueChange={(value) => setRating(Number(value))}
              >
                <SelectTrigger
                  id={`review-rating-${bookId}`}
                  aria-label="Rating"
                  className="touch-hit h-8 w-[4.75rem] rounded-[9px] border border-[var(--border)] bg-[var(--background)] px-2 text-[0.8125rem] tabular-nums sm:w-[5.5rem] sm:px-2.5"
                >
                  <SelectValue>{rating} / 5</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RATING_OPTIONS.map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value} / 5
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`review-note-${bookId}`}
              className="font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]"
            >
              Notes (optional)
            </label>
            <Textarea
              id={`review-note-${bookId}`}
              name="note"
              rows={4}
              maxLength={REVIEW_MAX_NOTE_LENGTH}
              value={note}
              disabled={saving}
              data-native-context-menu="true"
              data-selectable="true"
              onChange={(event) => setNote(event.target.value)}
              className="select-text bg-[var(--background)]"
            />
          </div>

          {error && (
            <p
              role="alert"
              className="m-0 rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 font-sans text-[0.8125rem] text-[var(--destructive)]"
            >
              {error}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={saving || (initialReview !== null && !isDirty)}>
              {saving ? "Saving..." : "Save review"}
            </Button>
            {saved && !isDirty && !saving && (
              <span
                role="status"
                aria-live="polite"
                className="font-sans text-[0.8125rem] text-[var(--muted-foreground)]"
              >
                Saved
              </span>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
