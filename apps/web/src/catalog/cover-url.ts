import type { CatalogBookDto, DiscoverySuggestion } from "@lector/contracts";
import { isSafeHttpsUrl } from "../discover/discover-api.js";
import { getWebEnv } from "../env.js";

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.endsWith("/") ? baseUrl.slice(0, -1) : baseUrl;
}

/**
 * Returns the same-origin API proxy URL for an Open Catalog item's cover art
 * when the item carries a validated HTTPS `coverUrl`; otherwise returns `null`.
 */
export function resolveCatalogCoverUrl(
  book: Pick<CatalogBookDto, "catalogId" | "coverUrl">,
  apiBaseUrl?: string,
): string | null {
  if (!isSafeHttpsUrl(book.coverUrl)) {
    return null;
  }
  const baseUrl = normalizeBaseUrl(apiBaseUrl ?? getWebEnv().apiBaseUrl);
  return `${baseUrl}/catalog/items/${encodeURIComponent(book.catalogId)}/cover`;
}

/**
 * Returns the same-origin API proxy URL for a legacy `DiscoverySuggestion` cover
 * when it carries a validated HTTPS `coverUrl`; otherwise returns `null`.
 */
export function resolveSuggestionCoverUrl(
  item: Pick<DiscoverySuggestion, "id" | "coverUrl">,
  apiBaseUrl?: string,
): string | null {
  if (!isSafeHttpsUrl(item.coverUrl)) {
    return null;
  }
  const baseUrl = normalizeBaseUrl(apiBaseUrl ?? getWebEnv().apiBaseUrl);
  return `${baseUrl}/catalog/items/${encodeURIComponent(item.id)}/cover`;
}

/**
 * Builds the same-origin remote cover lookup URL for a library book missing embedded cover art.
 */
export function buildCoverLookupUrl(
  book: { readonly title: string; readonly authors?: readonly string[] },
  apiBaseUrl?: string,
): string | null {
  const title = book.title.trim();
  if (title.length === 0) {
    return null;
  }
  const baseUrl = normalizeBaseUrl(apiBaseUrl ?? getWebEnv().apiBaseUrl);
  const params = new URLSearchParams();
  params.set("title", title.slice(0, 200));
  const author = book.authors?.[0]?.trim();
  if (author && author.length > 0) {
    params.set("author", author.slice(0, 200));
  }
  return `${baseUrl}/catalog/cover-lookup?${params.toString()}`;
}
