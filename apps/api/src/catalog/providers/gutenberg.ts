import type { CatalogEntry } from "@lector/domain";

export interface CatalogProviderSearchOptions {
  readonly query: string;
  readonly language?: string | undefined;
  readonly limit?: number | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly verifiedAt?: string | undefined;
}

export interface CatalogProviderAdapter {
  readonly source: CatalogEntry["source"];
  search(options: CatalogProviderSearchOptions): Promise<CatalogEntry[]>;
}

/**
 * Index-based Project Gutenberg adapter backed solely by seeded/ingested `CatalogEntry[]`.
 * Intentionally makes zero live network calls (no dependency on `gutendex.com`).
 */
export function createGutenbergIndexAdapter(
  entries: readonly CatalogEntry[],
): CatalogProviderAdapter {
  return {
    source: "gutenberg",
    async search(options: CatalogProviderSearchOptions): Promise<CatalogEntry[]> {
      const limit = Math.max(0, options.limit ?? 20);
      if (limit === 0) return [];

      const tokens = options.query
        .toLowerCase()
        .split(/\s+/)
        .map((t) => t.trim())
        .filter((t) => t.length > 0);
      const lang = options.language?.trim().toLowerCase();

      const matches: CatalogEntry[] = [];
      for (const entry of entries) {
        if (lang && !entry.languages.some((l) => l.toLowerCase() === lang)) {
          continue;
        }
        if (tokens.length > 0) {
          const haystack = [
            entry.title,
            entry.normalizedTitle,
            entry.externalId,
            ...entry.authors,
            ...entry.subjects,
            entry.description ?? "",
          ]
            .join(" ")
            .toLowerCase();
          if (!tokens.every((token) => haystack.includes(token))) {
            continue;
          }
        }
        matches.push(entry);
        if (matches.length >= limit) break;
      }

      return matches;
    },
  };
}
