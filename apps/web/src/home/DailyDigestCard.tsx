import type { AnnotationRecord, VocabularyEntry } from "@lector/contracts";
import { ArrowUpRight, Share2, Shuffle } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { type DigestItem, formatDigestDate, selectDailyDigestItems } from "./daily-digest.js";

export interface DailyDigestCardProps {
  readonly highlights?: readonly AnnotationRecord[];
  readonly vocabEntries?: readonly VocabularyEntry[];
  readonly bookTitlesById?: Readonly<Record<string, string>>;
  readonly bookAuthorsById?: Readonly<Record<string, string>>;
  readonly now?: Date;
  readonly onOpenHighlight?: (annotation: AnnotationRecord) => void;
  readonly onShareQuote?: (quote: { text: string; bookTitle?: string; author?: string }) => void;
  readonly onNavigateAnnotations?: () => void;
  readonly onNavigateVocabulary?: () => void;
}

const DIGEST_EASE = [0.22, 1, 0.36, 1] as const;

export function DailyDigestCard({
  highlights = [],
  vocabEntries = [],
  bookTitlesById,
  bookAuthorsById,
  now,
  onOpenHighlight,
  onShareQuote,
  onNavigateAnnotations,
  onNavigateVocabulary,
}: DailyDigestCardProps) {
  const prefersReducedMotion = useReducedMotion() === true;
  const [shuffleSeed, setShuffleSeed] = useState(0);

  const items = useMemo(
    () =>
      selectDailyDigestItems({
        highlights,
        vocab: vocabEntries,
        ...(now !== undefined ? { now } : {}),
        shuffleSeed,
      }),
    [highlights, now, shuffleSeed, vocabEntries],
  );

  const formattedDate = formatDigestDate(now);

  if (items.length === 0) {
    return null;
  }

  const handleJump = (item: DigestItem) => {
    if (item.kind === "highlight") {
      if (onOpenHighlight) {
        onOpenHighlight(item.annotation);
        return;
      }
      onNavigateAnnotations?.();
      return;
    }
    onNavigateVocabulary?.();
  };

  const handleShare = (item: DigestItem) => {
    if (!onShareQuote) {
      return;
    }
    const bookTitle = item.bookId ? bookTitlesById?.[item.bookId] : undefined;
    const author = item.bookId ? bookAuthorsById?.[item.bookId] : undefined;
    const text =
      item.kind === "highlight"
        ? (item.annotation.selectedText?.trim() ?? item.text)
        : item.definition
          ? `${item.term} — ${item.definition}`
          : item.term;
    onShareQuote({
      text,
      ...(bookTitle ? { bookTitle } : {}),
      ...(author ? { author } : {}),
    });
  };

  return (
    <section
      aria-label="Daily digest"
      className="flex flex-col gap-3 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-4 sm:rounded-[20px] sm:p-6"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h3 className="m-0 font-sans text-[0.84rem] font-medium tracking-[0.01em] text-[var(--muted-foreground)]">
            Daily digest
          </h3>
          <span className="font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]/80">
            {formattedDate}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setShuffleSeed((seed) => seed + 1)}
          aria-label="Shuffle daily digest"
          title="Shuffle"
          className="inline-flex cursor-pointer appearance-none items-center gap-1.5 rounded-full border-0 bg-transparent px-2 py-1 font-sans text-[0.75rem] text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <Shuffle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
          <span>Shuffle</span>
        </button>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        <motion.ul
          key={shuffleSeed}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.22, ease: DIGEST_EASE }}
          className="m-0 flex list-none flex-col gap-2 p-0"
        >
          {items.map((item) => {
            const bookTitle = item.bookId ? bookTitlesById?.[item.bookId] : undefined;
            const author = item.bookId ? bookAuthorsById?.[item.bookId] : undefined;
            const canJump =
              item.kind === "highlight"
                ? Boolean(onOpenHighlight || onNavigateAnnotations)
                : Boolean(onNavigateVocabulary);
            const sourceLabel = item.kind === "highlight" ? "Highlight" : "Vocabulary";

            return (
              <li
                key={item.id}
                className="group flex flex-col gap-2 rounded-[12px] px-3 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)] sm:px-3.5 sm:py-3"
              >
                {item.kind === "highlight" ? (
                  <p
                    data-selectable="true"
                    className="m-0 select-text text-[0.98rem] italic leading-[1.5] text-[var(--foreground)] sm:text-[1.03rem]"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    “{item.text}”
                  </p>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    <span
                      data-selectable="true"
                      className="select-text text-[1rem] font-medium leading-snug text-[var(--foreground)] sm:text-[1.05rem]"
                      style={{ fontFamily: "var(--font-serif)" }}
                    >
                      {item.term}
                    </span>
                    {item.definition && (
                      <p
                        data-selectable="true"
                        className="m-0 select-text font-sans text-[0.8rem] leading-[1.45] text-[var(--muted-foreground)]"
                      >
                        {item.definition}
                      </p>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2 font-sans text-[0.74rem] text-[var(--muted-foreground)]">
                    <span className="shrink-0 rounded-full bg-[var(--background)]/70 px-2 py-0.5 text-[0.7rem] font-medium text-[var(--muted-foreground)]">
                      {sourceLabel}
                    </span>
                    {bookTitle && (
                      <span className="truncate">
                        {bookTitle}
                        {author ? ` · ${author}` : ""}
                      </span>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    {onShareQuote && (
                      <button
                        type="button"
                        onClick={() => handleShare(item)}
                        aria-label={
                          item.kind === "highlight" ? "Share quote" : `Share ${item.term}`
                        }
                        title="Share quote"
                        className="inline-flex size-7 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)]/70 hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        <Share2 className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    )}
                    {canJump && (
                      <button
                        type="button"
                        onClick={() => handleJump(item)}
                        aria-label={
                          item.kind === "highlight"
                            ? "Jump to passage"
                            : `Open ${item.term} in vocabulary`
                        }
                        title="Jump to passage"
                        className="inline-flex size-7 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--background)]/70 hover:text-[var(--ns-accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
                      >
                        <ArrowUpRight className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </motion.ul>
      </AnimatePresence>
    </section>
  );
}
