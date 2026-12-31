import type { ReadingQuote as ReadingQuoteData } from "@lector/contracts";
import { Check, Copy, RefreshCw } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ContextMenuItemDef, useContextMenu } from "../components/ui/context-menu.js";
import {
  fetchReadingQuote,
  getInstantFallbackQuote,
  nextFallbackQuoteOffset,
  readCachedDailyQuote,
} from "./reading-quote-api.js";
import { copyTextToClipboard } from "../lib/clipboard.js";

export interface ReadingQuoteProps {
  /** Optional pre-populated quote (useful for deterministic SSR/tests). */
  readonly initialQuote?: ReadingQuoteData | null;
  /** Whether to fetch the live daily quote from the API on mount. */
  readonly autoLoad?: boolean;
  /** Override API base URL (defaults to `VITE_API_BASE_URL` / `/api/v1`). */
  readonly apiBaseUrl?: string;
  /** Optional deterministic date for SSR fallback selection. */
  readonly now?: Date;
}

const QUOTE_EASE = [0.22, 1, 0.36, 1] as const;

export function ReadingQuote({
  initialQuote = null,
  autoLoad = true,
  apiBaseUrl,
  now,
}: ReadingQuoteProps) {
  const { openContextMenu } = useContextMenu();
  const prefersReducedMotion = useReducedMotion() === true;
  const [quote, setQuote] = useState<ReadingQuoteData>(
    () => initialQuote ?? readCachedDailyQuote(now) ?? getInstantFallbackQuote(now),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusAnnouncement, setStatusAnnouncement] = useState("");
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      refreshAbortRef.current?.abort();
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!autoLoad) {
      return;
    }

    const controller = new AbortController();
    void fetchReadingQuote({
      ...(apiBaseUrl !== undefined ? { apiBaseUrl } : {}),
      signal: controller.signal,
    })
      .then((next) => {
        if (controller.signal.aborted) {
          return;
        }
        setQuote(next);
      })
      .catch(() => {
        // Keep the instant cached/fallback quote on transient mount fetch errors.
      });

    return () => {
      controller.abort();
    };
  }, [apiBaseUrl, autoLoad]);

  const attribution = quote.work ? `${quote.author}, ${quote.work}` : quote.author;
  const formattedQuote = `“${quote.quote}” — ${attribution}`;

  const handleRefresh = useCallback(() => {
    if (refreshing) {
      return;
    }
    refreshAbortRef.current?.abort();
    const controller = new AbortController();
    refreshAbortRef.current = controller;
    setRefreshing(true);
    setStatusAnnouncement("");
    void fetchReadingQuote({
      ...(apiBaseUrl !== undefined ? { apiBaseUrl } : {}),
      refresh: true,
      signal: controller.signal,
    })
      .then((next) => {
        if (controller.signal.aborted || !mountedRef.current) {
          return;
        }
        const resolved =
          next.quote === quote.quote
            ? getInstantFallbackQuote(new Date(), nextFallbackQuoteOffset())
            : next;
        setQuote(resolved);
        setStatusAnnouncement(`New quote by ${resolved.author}.`);
      })
      .catch(() => {
        if (controller.signal.aborted || !mountedRef.current) {
          return;
        }
        const fallback = getInstantFallbackQuote(new Date(), nextFallbackQuoteOffset());
        setQuote(fallback);
        setStatusAnnouncement(`New quote by ${fallback.author}.`);
      })
      .finally(() => {
        if (refreshAbortRef.current === controller) {
          refreshAbortRef.current = null;
        }
        if (mountedRef.current) {
          setRefreshing(false);
        }
      });
  }, [apiBaseUrl, quote.quote, refreshing]);

  const copyQuoteWithFeedback = useCallback(() => {
    void copyTextToClipboard(formattedQuote).then((ok) => {
      if (!ok || !mountedRef.current) return;
      setCopied(true);
      setStatusAnnouncement("Quote copied.");
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          setCopied(false);
        }
      }, 1600);
    });
  }, [formattedQuote]);

  const handleContextMenu = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      const items: ContextMenuItemDef[] = [
        {
          kind: "action",
          id: "quote-copy",
          label: "Copy quote",
          icon: <Copy className="size-4" strokeWidth={1.75} />,
          onSelect: copyQuoteWithFeedback,
        },
        {
          kind: "action",
          id: "quote-copy-attribution",
          label: "Copy attribution",
          icon: <Copy className="size-4" strokeWidth={1.75} />,
          onSelect: () => {
            void copyTextToClipboard(attribution).then((ok) => {
              if (ok && mountedRef.current) {
                setStatusAnnouncement("Attribution copied.");
              }
            });
          },
        },
        {
          kind: "action",
          id: "quote-refresh",
          label: "Another quote",
          icon: <RefreshCw className="size-4" strokeWidth={1.75} />,
          disabled: refreshing,
          onSelect: handleRefresh,
        },
      ];
      openContextMenu(event, { items, label: "Daily reading quote" });
    },
    [attribution, copyQuoteWithFeedback, handleRefresh, openContextMenu, refreshing],
  );

  return (
    <aside
      aria-label="Daily reading quote"
      onContextMenu={handleContextMenu}
      className="group mx-auto mt-auto flex w-full max-w-[60ch] flex-col items-center px-1 pt-5 pb-2 text-center sm:px-2 sm:pt-8"
    >
      <span aria-hidden="true" className="mb-4 block h-px w-10 bg-[var(--border)] sm:mb-6" />

      <AnimatePresence mode="wait" initial={false}>
        <motion.figure
          key={`${quote.dateKey}:${quote.quote}`}
          initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.28, ease: QUOTE_EASE }}
          className="m-0 flex flex-col items-center gap-3"
        >
          <blockquote
            data-selectable="true"
            className="m-0 select-text text-[clamp(0.9375rem,4vw,1.0625rem)] font-normal italic leading-[1.65] tracking-[-0.005em] text-[var(--foreground)]/85 sm:text-[clamp(1.0625rem,1.5vw,1.1875rem)]"
            style={{
              fontFamily: "var(--font-serif)",
            }}
          >
            “{quote.quote}”
          </blockquote>

          <figcaption
            data-selectable="true"
            className="flex select-text flex-wrap items-center justify-center gap-2 font-sans text-[0.8rem] text-[var(--muted-foreground)]"
          >
            <span>
              — {quote.author}
              {quote.work ? (
                <>
                  , <cite className="font-serif text-[0.875rem] italic">{quote.work}</cite>
                </>
              ) : null}
            </span>
          </figcaption>
        </motion.figure>
      </AnimatePresence>

      <p role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </p>

      <div className="mt-3 flex items-center gap-1 opacity-70 transition-opacity duration-200 hover-none:opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100">
        <button
          type="button"
          onClick={copyQuoteWithFeedback}
          aria-label={copied ? "Quote copied" : "Copy quote"}
          title={copied ? "Copied" : "Copy quote"}
          className="touch-hit inline-flex size-7 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          {copied ? (
            <Check
              className="size-3.5 text-[var(--ns-accent)]"
              strokeWidth={1.9}
              aria-hidden="true"
            />
          ) : (
            <Copy className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing}
          aria-label="Show another reading quote"
          title="Another quote"
          className="touch-hit inline-flex size-7 cursor-pointer appearance-none items-center justify-center rounded-full border-0 bg-transparent p-0 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--ring)]"
        >
          <RefreshCw
            className={`size-3.5 ${refreshing ? "animate-spin" : ""}`}
            strokeWidth={1.75}
            aria-hidden="true"
          />
        </button>
      </div>
    </aside>
  );
}
