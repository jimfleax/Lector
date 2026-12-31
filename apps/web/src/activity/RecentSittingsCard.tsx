import type { BookRecord } from "@lector/contracts";
import { BookOpen, Copy, Globe, Monitor } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useMemo, useState } from "react";
import { Button } from "../components/ui/button.js";
import { shouldAllowNativeContextMenu, useContextMenu } from "../components/ui/context-menu.js";
import { NEO_SWISS_EASE } from "../components/ui/motion-primitives.js";
import { BookPoster } from "../components/BookPoster.js";
import {
  type ResolvedSitting,
  formatDurationMs,
  formatPercent,
  groupSittingsByDay,
} from "./progress-helpers.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

const INITIAL_VISIBLE_SITTINGS = 5;

export interface RecentSittingsCardProps {
  readonly sittings: readonly ResolvedSitting[];
  readonly hiddenEmptyCount?: number;
  readonly hasMultipleSources?: boolean;
  readonly booksById?: ReadonlyMap<string, BookRecord>;
  readonly coversById?: Readonly<Record<string, string>>;
  readonly onOpenBook?: ((book: BookRecord) => void) | undefined;
}

export function RecentSittingsCard({
  sittings,
  hiddenEmptyCount = 0,
  hasMultipleSources = false,
  booksById,
  coversById,
  onOpenBook,
}: RecentSittingsCardProps) {
  const reducedMotion = useReducedMotion();
  const { openContextMenu } = useContextMenu();
  const [showAll, setShowAll] = useState(false);

  const visibleSittings = showAll ? sittings : sittings.slice(0, INITIAL_VISIBLE_SITTINGS);
  const hasOverflow = sittings.length > INITIAL_VISIBLE_SITTINGS;
  const groups = useMemo(() => groupSittingsByDay(visibleSittings), [visibleSittings]);

  if (sittings.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="Recent reading sittings"
      className="flex flex-col gap-5 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:rounded-[20px] sm:p-8"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h3 className="m-0 font-sans text-[0.9375rem] font-medium text-[var(--foreground)]">
            Recent reading sittings
          </h3>
          <p className="m-0 mt-0.5 font-sans text-[0.8125rem] text-[var(--muted-foreground)]">
            When you read and how far each sitting carried you
          </p>
        </div>
        <span className="font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
          {visibleSittings.length} of {sittings.length}
        </span>
      </div>

      <div className="flex flex-col gap-5">
        <AnimatePresence initial={false}>
          {groups.map((group) => (
            <motion.div
              key={group.dateKey}
              layout={!reducedMotion}
              initial={reducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={
                reducedMotion ? { duration: 0 } : { duration: 0.22, ease: NEO_SWISS_EASE }
              }
              className="flex flex-col gap-2"
            >
              <h4 className="m-0 px-2 font-sans text-[0.75rem] font-medium text-[var(--muted-foreground)]">
                {group.dayLabel}
              </h4>

              <ul className="m-0 flex list-none flex-col gap-1 p-0">
                {group.items.map((sitting) => {
                  const matchedBook = booksById?.get(sitting.bookId);
                  const canOpen = Boolean(onOpenBook && matchedBook);
                  const hasProgressSpan =
                    sitting.startProgress !== undefined &&
                    sitting.endProgress !== undefined &&
                    sitting.endProgress >= sitting.startProgress;
                  const spanLeftPct = hasProgressSpan
                    ? Math.round(Math.max(0, Math.min(1, sitting.startProgress ?? 0)) * 100)
                    : 0;
                  const spanRightPct = hasProgressSpan
                    ? Math.round(Math.max(0, Math.min(1, sitting.endProgress ?? 0)) * 100)
                    : 0;
                  const spanWidthPct = Math.max(3, spanRightPct - spanLeftPct);

                  const rowBody = (
                    <>
                      <BookPoster
                        title={sitting.title}
                        coverUrl={coversById?.[sitting.bookId] ?? null}
                        size="xs"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                        <div className="flex min-w-0 flex-col gap-0.5">
                          <span
                            data-selectable="true"
                            className="select-text truncate text-[0.95rem] leading-tight text-[var(--foreground)]"
                            style={{ fontFamily: "var(--font-display)" }}
                          >
                            {sitting.title}
                          </span>
                          <div className="flex items-center gap-2 font-sans text-[0.75rem] text-[var(--muted-foreground)] tabular-nums">
                            {sitting.timeRange && <span>{sitting.timeRange}</span>}
                            {hasMultipleSources && (
                              <span
                                title={sitting.source === "desktop" ? "Desktop app" : "Web reader"}
                                className="inline-flex items-center"
                              >
                                {sitting.source === "desktop" ? (
                                  <Monitor
                                    className="size-3"
                                    strokeWidth={1.75}
                                    aria-hidden="true"
                                  />
                                ) : (
                                  <Globe className="size-3" strokeWidth={1.75} aria-hidden="true" />
                                )}
                                <span className="sr-only">
                                  {sitting.source === "desktop" ? "Desktop app" : "Web reader"}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1.5 font-sans text-[0.78rem] tabular-nums">
                          {/* Proportional duration bar */}
                          <div className="flex items-center gap-2">
                            <div
                              aria-hidden="true"
                              className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-[var(--background)] sm:block"
                            >
                              <motion.div
                                className="h-full w-full rounded-full"
                                style={{
                                  backgroundColor: "var(--chart-2)",
                                  transformOrigin: "left",
                                }}
                                initial={
                                  reducedMotion ? { scaleX: sitting.durationRatio } : { scaleX: 0 }
                                }
                                animate={{ scaleX: sitting.durationRatio }}
                                transition={
                                  reducedMotion
                                    ? { duration: 0 }
                                    : { duration: 0.36, ease: NEO_SWISS_EASE }
                                }
                              />
                            </div>
                            <span className="font-medium text-[var(--foreground)]">
                              {formatDurationMs(sitting.durationMs)}
                            </span>
                          </div>

                          {/* Reading progress range indicator */}
                          {hasProgressSpan && (
                            <div className="flex items-center gap-2 text-[0.75rem] text-[var(--muted-foreground)]">
                              <div
                                aria-hidden="true"
                                className="relative h-1.5 w-14 overflow-hidden rounded-full bg-[var(--background)]"
                              >
                                <div
                                  className="absolute top-0 bottom-0 rounded-full"
                                  style={{
                                    left: `${spanLeftPct}%`,
                                    width: `${spanWidthPct}%`,
                                    backgroundColor: "var(--ns-accent)",
                                  }}
                                />
                              </div>
                              <span>
                                {formatPercent(sitting.startProgress ?? 0)} to{" "}
                                {formatPercent(sitting.endProgress ?? 0)}
                              </span>
                            </div>
                          )}

                          {sitting.pagesRead > 0 && (
                            <span className="text-[var(--muted-foreground)]">
                              {sitting.pagesRead} {sitting.pagesRead === 1 ? "page" : "pages"}
                            </span>
                          )}
                        </div>
                      </div>
                    </>
                  );

                  return (
                    <li
                      key={sitting.publicId}
                      onContextMenu={(event) => {
                        if (shouldAllowNativeContextMenu(event.target)) {
                          return;
                        }
                        openContextMenu(event, {
                          label: sitting.title,
                          items: [
                            ...(canOpen && matchedBook
                              ? [
                                  {
                                    kind: "action" as const,
                                    id: `open-sitting-book-${sitting.publicId}`,
                                    label: "Open book",
                                    icon: <BookOpen className="size-4" strokeWidth={1.9} />,
                                    onSelect: () => onOpenBook?.(matchedBook),
                                  },
                                ]
                              : []),
                            {
                              kind: "action",
                              id: `copy-session-book-id-${sitting.publicId}`,
                              label: "Copy book ID",
                              icon: <Copy className="size-4" strokeWidth={1.9} />,
                              onSelect: () => {
                                void copyTextToClipboard(sitting.bookId);
                              },
                            },
                            {
                              kind: "action",
                              id: `copy-session-date-${sitting.publicId}`,
                              label: "Copy date",
                              icon: <Copy className="size-4" strokeWidth={1.9} />,
                              onSelect: () => {
                                void copyTextToClipboard(sitting.startedAt);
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
                          className="flex w-full cursor-pointer appearance-none items-center gap-3 rounded-[12px] border-0 bg-transparent px-2.5 py-2.5 text-left transition-colors duration-150 hover:bg-[var(--surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ns-accent)]"
                        >
                          {rowBody}
                        </button>
                      ) : (
                        <div className="flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2.5 transition-colors duration-150 hover:bg-[var(--surface-hover)]">
                          {rowBody}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {hasOverflow ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowAll((current) => !current)}
            className="h-8 px-2.5 text-[0.78rem] text-[var(--muted-foreground)] hover:text-[var(--foreground)]"
          >
            {showAll ? "Show fewer sittings" : `Show all ${sittings.length} sittings`}
          </Button>
        ) : (
          <span />
        )}
        {hiddenEmptyCount > 0 && (
          <span className="font-sans text-[0.72rem] text-[var(--muted-foreground)]">
            {hiddenEmptyCount} brief {hiddenEmptyCount === 1 ? "open" : "opens"} with no reading
            hidden
          </span>
        )}
      </div>
    </section>
  );
}
