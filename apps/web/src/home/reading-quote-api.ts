import type { ReadingQuote } from "@lector/contracts";
import { formatUtcDateKey, pickFallbackReadingQuote } from "@lector/domain";
import { getWebEnv } from "../env.js";

const QUOTE_CACHE_STORAGE_KEY = "lector.dailyReadingQuote.v1";
const QUOTE_OFFSET_STORAGE_KEY = "lector.readingQuoteOffset.v1";

function buildQuoteEndpoint(apiBaseUrl: string, refresh: boolean): string {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  const suffix = refresh ? "?refresh=1" : "";
  return `${normalizedBase}/discover/quote${suffix}`;
}

export function nextFallbackQuoteOffset(): number {
  if (typeof window === "undefined") {
    return 1;
  }
  try {
    const raw = window.localStorage.getItem(QUOTE_OFFSET_STORAGE_KEY);
    const current = raw ? Number.parseInt(raw, 10) : 0;
    const next = Number.isFinite(current) && current >= 0 ? current + 1 : 1;
    window.localStorage.setItem(QUOTE_OFFSET_STORAGE_KEY, String(next));
    return next;
  } catch {
    return Math.floor(Date.now() / 1000);
  }
}

export function getInstantFallbackQuote(now: Date = new Date(), offset = 0): ReadingQuote {
  const dateKey = formatUtcDateKey(now);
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

export function readCachedDailyQuote(now: Date = new Date()): ReadingQuote | null {
  if (typeof window === "undefined") {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(QUOTE_CACHE_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(raw) as Partial<ReadingQuote> | null;
    if (
      !parsed ||
      typeof parsed.quote !== "string" ||
      typeof parsed.author !== "string" ||
      typeof parsed.dateKey !== "string" ||
      !Array.isArray(parsed.categories)
    ) {
      return null;
    }
    const todayKey = formatUtcDateKey(now);
    if (parsed.dateKey !== todayKey) {
      return null;
    }
    return {
      quote: parsed.quote,
      author: parsed.author,
      ...(typeof parsed.work === "string" && parsed.work.trim().length > 0
        ? { work: parsed.work }
        : {}),
      categories: parsed.categories.filter((c): c is string => typeof c === "string"),
      source: parsed.source === "api_ninjas" ? "api_ninjas" : "fallback",
      dateKey: parsed.dateKey,
      cachedAt: typeof parsed.cachedAt === "string" ? parsed.cachedAt : now.toISOString(),
    };
  } catch {
    return null;
  }
}

export function writeCachedDailyQuote(quote: ReadingQuote): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(QUOTE_CACHE_STORAGE_KEY, JSON.stringify(quote));
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export async function fetchReadingQuote(options?: {
  readonly apiBaseUrl?: string;
  readonly refresh?: boolean;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
}): Promise<ReadingQuote> {
  const apiBaseUrl = options?.apiBaseUrl ?? getWebEnv().apiBaseUrl;
  const refresh = options?.refresh === true;
  const fetchImpl = options?.fetchImpl ?? fetch;

  const response = await fetchImpl(buildQuoteEndpoint(apiBaseUrl, refresh), {
    method: "GET",
    headers: {
      Accept: "application/json",
    },
    credentials: "omit",
    ...(options?.signal ? { signal: options.signal } : {}),
  });

  if (!response.ok) {
    throw new Error("Couldn’t load a new quote right now.");
  }

  const body = (await response.json()) as { readonly data?: unknown };
  const data = body?.data as Partial<ReadingQuote> | undefined;
  if (
    !data ||
    typeof data.quote !== "string" ||
    data.quote.trim().length === 0 ||
    typeof data.author !== "string" ||
    data.author.trim().length === 0
  ) {
    throw new Error("Couldn’t load a new quote right now.");
  }

  const quote: ReadingQuote = {
    quote: data.quote.trim(),
    author: data.author.trim(),
    ...(typeof data.work === "string" && data.work.trim().length > 0
      ? { work: data.work.trim() }
      : {}),
    categories: Array.isArray(data.categories)
      ? data.categories.filter((c): c is string => typeof c === "string")
      : [],
    source: data.source === "api_ninjas" ? "api_ninjas" : "fallback",
    dateKey: typeof data.dateKey === "string" ? data.dateKey : formatUtcDateKey(),
    cachedAt: typeof data.cachedAt === "string" ? data.cachedAt : new Date().toISOString(),
  };

  if (quote.source === "api_ninjas") {
    writeCachedDailyQuote(quote);
  }
  return quote;
}
