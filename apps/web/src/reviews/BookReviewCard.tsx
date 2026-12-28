import {
  type BookReview,
  REVIEW_MAX_NOTE_LENGTH,
  type UpsertBookReviewRequest,
} from "@lector/contracts";
import { type FormEvent, useEffect, useState } from "react";

export interface BookReviewCardProps {
  readonly bookId: string;
  readonly initialReview?: BookReview | null;
  readonly saving?: boolean;
  readonly error?: string | null;
  readonly onSave: (bookId: string, input: UpsertBookReviewRequest) => void;
}

const RATING_OPTIONS = [1, 2, 3, 4, 5] as const;

export function BookReviewCard(props: BookReviewCardProps) {
  const { bookId, initialReview = null, saving = false, error = null, onSave } = props;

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

  return (
    <section aria-labelledby={`review-heading-${bookId}`}>
      <h3 id={`review-heading-${bookId}`}>Your review</h3>
      <p>Private — only visible to you</p>

      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor={`review-rating-${bookId}`}>Rating</label>{" "}
          <select
            id={`review-rating-${bookId}`}
            name="rating"
            value={rating}
            disabled={saving}
            onChange={(event) => setRating(Number(event.target.value))}
          >
            {RATING_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value} / 5
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor={`review-note-${bookId}`}>Notes (optional)</label>
          <textarea
            id={`review-note-${bookId}`}
            name="note"
            rows={4}
            maxLength={REVIEW_MAX_NOTE_LENGTH}
            value={note}
            disabled={saving}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        {error && <p role="alert">{error}</p>}

        <button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save review"}
        </button>
      </form>
    </section>
  );
}
