import type { Clock, LoggerPort } from "@lector/application";
import type { ReadingQuote } from "@lector/contracts";
import { formatUtcDateKey, pickFallbackReadingQuote } from "@lector/domain";
import { z } from "zod";

const API_NINJAS_QUOTES_URL = "https://api.api-ninjas.com/v2/quotes";
const DEFAULT_CATEGORIES = ["reading", "books"] as const;
const UPSTREAM_TIMEOUT_MS = 4500;
const MAX_QUOTE_LENGTH = 360;
const REFRESH_COOLDOWN_MS = 10_000;

const ApiNinjasQuoteItemSchema = z.object({
  quote: z.string().trim().min(1),
  author: z.string().trim().min(1),
  work: z.string().optional(),
  categories: z.array(z.string()).optional(),
});

const ApiNinjasQuotesResponseSchema = z.array(ApiNinjasQuoteItemSchema);

export interface ReadingQuoteServiceOptions {
  readonly apiKey?: string | undefined;
  readonly categoryOverride?: string | undefined;
  readonly clock: Clock;
  readonly logger?: LoggerPort | undefined;
  readonly fetchImpl?: typeof fetch | undefined;
  readonly timeoutMs?: number | undefined;
  readonly refreshCooldownMs?: number | undefined;
}

export interface ReadingQuoteService {
  getQuote(options?: { readonly refresh?: boolean }): Promise<ReadingQuote>;
}

function chooseCategoryForDate(dateKey: string, override?: string): string {
  const cleaned = override?.trim().toLowerCase();
  if (cleaned && /^[a-z0-9_-]+$/.test(cleaned)) {
    return cleaned;
  }
  const dayNumber = Number.parseInt(dateKey.slice(-2), 10);
  const index = Number.isFinite(dayNumber) ? dayNumber % DEFAULT_CATEGORIES.length : 0;
  return DEFAULT_CATEGORIES[index] ?? "reading";
}

function normalizeWork(work: string | undefined, author: string): string | undefined {
  const trimmed = work?.trim();
  if (!trimmed) {
    return undefined;
  }
  if (trimmed.toLowerCase() === author.trim().toLowerCase()) {
    return undefined;
  }
  return trimmed.slice(0, 240);
}

function buildFallbackQuote(dateKey: string, now: Date, offset = 0): ReadingQuote {
  const item = pickFallbackReadingQuote(dateKey, offset);
  return {
    quote: item.quote,
    author: item.author,
    ...(item.work ? { work: item.work } : {}),
    categories: [...item.categories],
    source: "fallback",
    dateKey,
    cachedAt: now.toISOString(),
  };
}

export function createReadingQuoteService(
  options: ReadingQuoteServiceOptions,
): ReadingQuoteService {
  const {
    apiKey,
    categoryOverride,
    clock,
    logger,
    fetchImpl = fetch,
    timeoutMs = UPSTREAM_TIMEOUT_MS,
    refreshCooldownMs = REFRESH_COOLDOWN_MS,
  } = options;

  let cachedQuote: ReadingQuote | null = null;
  let lastUpstreamFetchMs = 0;
  let fallbackOffset = 0;
  let inflight: Promise<ReadingQuote> | null = null;

  const fetchFromApiNinjas = async (dateKey: string, now: Date): Promise<ReadingQuote | null> => {
    const trimmedKey = apiKey?.trim();
    if (!trimmedKey) {
      return null;
    }

    const category = chooseCategoryForDate(dateKey, categoryOverride);
    const url = new URL(API_NINJAS_QUOTES_URL);
    url.searchParams.set("categories", category);

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, timeoutMs);

    try {
      const response = await fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          "X-Api-Key": trimmedKey,
          Accept: "application/json",
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        logger?.warn("reading_quote_upstream_http_error", {
          status: response.status,
          category,
        });
        return null;
      }

      const raw: unknown = await response.json();
      const parsed = ApiNinjasQuotesResponseSchema.safeParse(raw);
      if (!parsed.success || parsed.data.length === 0) {
        logger?.warn("reading_quote_upstream_invalid_payload", { category });
        return null;
      }

      const candidate = parsed.data.find((entry) => entry.quote.length <= MAX_QUOTE_LENGTH);
      if (!candidate) {
        logger?.warn("reading_quote_upstream_too_long", { category });
        return null;
      }

      const work = normalizeWork(candidate.work, candidate.author);
      const categories = (candidate.categories ?? [category])
        .map((c) => c.trim())
        .filter((c) => c.length > 0)
        .slice(0, 12);

      return {
        quote: candidate.quote.slice(0, 600),
        author: candidate.author.slice(0, 160),
        ...(work !== undefined ? { work } : {}),
        categories: categories.length > 0 ? categories : [category],
        source: "api_ninjas",
        dateKey,
        cachedAt: now.toISOString(),
      };
    } catch (error) {
      logger?.warn("reading_quote_upstream_failed", {
        category,
        errorName: error instanceof Error ? error.name : "Error",
      });
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  return {
    async getQuote(reqOptions) {
      const refresh = reqOptions?.refresh === true;
      const now = clock.now();
      const nowMs = now.getTime();
      const dateKey = formatUtcDateKey(now);

      if (!refresh && cachedQuote !== null && cachedQuote.dateKey === dateKey) {
        return cachedQuote;
      }

      if (
        refresh &&
        cachedQuote !== null &&
        cachedQuote.dateKey === dateKey &&
        nowMs - lastUpstreamFetchMs < refreshCooldownMs
      ) {
        return cachedQuote;
      }

      if (inflight !== null) {
        return inflight;
      }

      inflight = (async () => {
        try {
          lastUpstreamFetchMs = nowMs;
          const fetched = await fetchFromApiNinjas(dateKey, now);
          if (fetched !== null) {
            cachedQuote = fetched;
            return fetched;
          }

          if (refresh) {
            fallbackOffset += 1;
          }
          const fallback = buildFallbackQuote(dateKey, now, fallbackOffset);
          // Only cache fallback for the current day when we don't have a live quote yet.
          if (cachedQuote === null || cachedQuote.dateKey !== dateKey || !refresh) {
            cachedQuote = fallback;
          }
          return fallback;
        } finally {
          inflight = null;
        }
      })();

      return inflight;
    },
  };
}
