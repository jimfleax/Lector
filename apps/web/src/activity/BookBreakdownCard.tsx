import type { ActivityBookBreakdownItem, BookRecord } from "@lector/contracts";
import { ArrowUpRight, BookOpen, Copy } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { Button } from "../components/ui/button.js";
import {
  copyTextToClipboard,
  shouldAllowNativeContextMenu,
  useContextMenu,
} from "../components/ui/context-menu.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { BookPoster } from "../home/BookPoster.js";
import { cn } from "../lib/utils.js";
import {
  type BookBreakdownMetric,
  computeBookShares,
  formatDurationMs,
} from "./progress-helpers.js";

const INITIAL_VISIBLE_BOOKS = 6;

const BOOK_METRIC_OPTIONS: readonly { readonly id: BookBreakdownMetric; readonly label: string }[] =
  [
    { id: "time", label: "Time" },
    { id: "pages", label: "Pages" },
  ];

export interface BookBreakdownCardProps {
  readonly items: readonly ActivityBookBreakdownItem[];
  readonly booksById?: ReadonlyMap<string, BookRecord>;
  readonly coversById?: Readonly<Record<string, string>>;
  readonly calibratedWpmByBookId?: ReadonlyMap<string, number>;
  readonly onOpenBook?: ((book: BookRecord) => void) | undefined;
}

export function BookBreakdownCard({
  items,
  booksById,
  coversById,
  calibratedWpmByBookId,
  onOpenBook,
}: BookBreakdownCardProps) {
  const reducedMotion = useReducedMotion();
  const { openContextMenu } = useContextMenu();
  const [metric, setMetric] = useState<BookBreakdownMetric>("time");
  const [showAll, setShowAll] = useState(false);

  const ranked = useMemo(
    () => computeBookShares(items, metric, calibratedWpmByBookId),
    [calibratedWpmByBookId, items, metric],
  );

  const hasOverflow = ranked.length > INITIAL_VISIBLE_BOOKS;
  const visible = showAll ? ranked : ranked.slice(0, INITIAL_VISIBLE_BOOKS);

  return (
    <section
      aria-label="Reading by book"
      className="flex h-full flex-col gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
            By book
          </h3>
          <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            Where your reading {metric === "time" ? "time" : "pages"} went
          </p>
        </div>

        <div
          role="radiogroup"
          aria-label="Book ranking metric"
          data-slot="toggle-group"
          className="inline-flex w-fit items-center gap-0.5 rounded-[12px] bg-[var(--background)] p-1"
        >
          {BOOK_METRIC_OPTIONS.map((option) => {
            const active = metric === option.id;
            return (
              <button
                key={option.id}
                type="button"
                role="radio"
                aria-checked={active}
                data-state={active ? "on" : "off"}
                onClick={() => setMetric(option.id)}
                className={cn(
                  "touch-hit relative inline-flex cursor-pointer appearance-none items-center justify-center rounded-[8px] border-0 bg-transparent px-3 py-1 font-sans text-[0.75rem] font-medium transition-colors duration-150",
                  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]",
                  active
                    ? "text-[var(--sidebar-active-fg)]"
                    : "text-[var(--muted-foreground)] hover:text-[var(--foreground)]",
                )}
              >
                {active && (
                  <motion.span
                    layoutId="book-breakdown-metric-pill"
                    transition={
                      reducedMotion
                        ? { duration: 0 }
                        : { duration: 0.24, ease: NEO_SWISS_EASE }
                    }
                    className="absolute inset-0 rounded-[8px] bg-[var(--sidebar-active)]"
                  />
                )}
                <span className="relative z-10">{option.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
        <AnimatePresence initial={false}>
          {visible.map((item) => {
            const matchedBook = booksById?.get(item.bookId);
            const canOpen = Boolean(onOpenBook && matchedBook);
            const primaryLabel =
              metric === "time"
                ? formatDurationMs(item.durationMs)
                : `${item.pagesRead} ${item.pagesRead === 1 ? "page" : "pages"}`;
            const secondaryParts: string[] = [];
            if (metric === "time") {
              secondaryParts.push(`${item.pagesRead} ${item.pagesRead === 1 ? "page" : "pages"}`);
            } else {
              secondaryParts.push(formatDurationMs(item.durationMs));
            }
            secondaryParts.push(
              `${item.sessionCount} ${item.sessionCount === 1 ? "sitting" : "sittings"}`,
            );

            const rowContent = (
              <>
                <BookPoster
                  title={item.title}
                  coverUrl={coversById?.[item.bookId] ?? null}
                  size="sm"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span
                        data-selectable="true"
                        className="select-text truncate text-[1rem] leading-tight text-[var(--foreground)]"
                        style={{ fontFamily: "var(--font-display)" }}
                      >
                        {item.title}
                      </span>
                      {canOpen && (
                        <ArrowUpRight
                          className="size-3.5 shrink-0 text-[var(--ns-accent)] opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <span className="shrink-0 font-sans text-[0.84rem] font-medium text-[var(--foreground)] tabular-nums">
                      {primaryLabel}
                    </span>
                  </div>

                  {/* Proportional GPU-composited share bar */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--background)]">
                    <motion.div
                      className="h-full w-full rounded-full"
                      style={{
                        backgroundColor: "var(--ns-accent)",
                        transformOrigin: "left",
                      }}
                      initial={reducedMotion ? { scaleX: item.barRatio } : { scaleX: 0 }}
                      animate={{ scaleX: item.barRatio }}
                      transition={
                        reducedMotion
                          ? { duration: 0 }
                          : { duration: 0.42, ease: NEO_SWISS_EASE }
                      }
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 font-sans text-[0.72rem] text-[var(--muted-foreground)] tabular-nums">
                    <div className="flex items-center gap-2">
                      <span className="uppercase tracking-wide">{item.format}</span>
                      {item.calibratedWpm !== null && (
                        <span>{item.calibratedWpm} WPM</span>
                      )}
                    </div>
                    <span>{secondaryParts.join(", ")}</span>
                  </div>
                </div>
              </>
            );

            return (
              <motion.li
                key={item.bookId}
                layout={!reducedMotion}
                initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                transition={reducedMotion ? { duration: 0 } : { duration: 0.22, ease: NEO_SWISS_EASE }}
                onContextMenu={(event) => {
                  if (shouldAllowNativeContextMenu(event.target)) {
                    return;
                  }
                  openContextMenu(event, {
                    label: item.title,
                    items: [
                      ...(canOpen && matchedBook
                        ? [
                            {
                              kind: "action" as const,
                              id: `open-book-${item.bookId}`,
                              label: "Open book",
                              icon: <BookOpen className="size-4" strokeWidth={1.9} />,
                              onSelect: () => onOpenBook?.(matchedBook),
                            },
                          ]
                        : []),
                      {
                        kind: "action",
                        id: `copy-book-id-${item.bookId}`,
                        label: "Copy book ID",
                        icon: <Copy className="size-4" strokeWidth={1.9} />,
                        onSelect: () => {
                          void copyTextToClipboard(item.bookId);
                        },
                      },
                    ],
                  });
                }}
              >
                {canOpen && matchedBook ? (
                  <button
                    type="button"
                    onClick={() => onOpenBook?.(matchedBook)}
                    className="group flex w-full cursor-pointer appearance-none items-center gap-3.5 rounded-[12px] border-0 bg-transparent px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
                  >
                    {rowContent}
                  </button>
                ) : (
                  <div className="flex w-full items-center gap-3.5 rounded-[12px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)]">
                    {rowContent}
                  </div>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>

      {hasOverflow && (
        <div className="pt-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAll((current) => !current)}
            className="h-8 px-2.5 text-[0.78rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            {showAll ? "Show fewer books" : `Show all ${ranked.length} books`}
          </Button>
        </div>
      )}
    </section>
  );
}
