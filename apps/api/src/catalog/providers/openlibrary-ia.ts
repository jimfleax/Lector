import {
  type BookFormat,
  CATALOG_LIMITS,
  type CatalogAsset,
  type CatalogEntry,
  computeCatalogDedupeKey,
  isFormatEnabled,
  normalizeCatalogTitle,
} from "@lector/domain";
import type { SafeOutboundFetcher } from "../safe-outbound-fetcher.js";
import type { CatalogProviderAdapter, CatalogProviderSearchOptions } from "./gutenberg.js";

interface OpenLibraryDoc {
  readonly key?: string;
  readonly title?: string;
  readonly author_name?: readonly string[];
  readonly language?: readonly string[];
  readonly subject?: readonly string[];
  readonly first_publish_year?: number;
  readonly isbn?: readonly string[];
  readonly ia?: readonly string[];
  readonly ebook_access?: string;
  readonly cover_i?: number;
  readonly edition_count?: number;
}

interface IaFile {
  readonly name?: string;
  readonly format?: string;
  readonly size?: string | number;
}

interface IaMetadataResponse {
  readonly metadata?: Record<string, unknown>;
  readonly files?: readonly IaFile[];
}

function isRestrictedIaItem(metadata: Record<string, unknown> | undefined): boolean {
  if (!metadata) return false;
  const restrictedFlag = metadata["access-restricted-item"];
  if (restrictedFlag === true || restrictedFlag === "true") return true;
  const collection = metadata.collection;
  if (typeof collection === "string" && collection.includes("access-restricted-item")) {
    return true;
  }
  if (Array.isArray(collection)) {
    return collection.some(
      (entry) => typeof entry === "string" && entry.trim() === "access-restricted-item",
    );
  }
  return false;
}

function resolveIaFileFormat(file: IaFile): { format: BookFormat; mimeType: string } | null {
  const name = (file.name ?? "").toLowerCase();
  const fmt = (file.format ?? "").toLowerCase();
  if (!name || name.includes("_encrypted")) return null;

  let candidate: string | null = null;
  let mimeType = "application/octet-stream";
  if (name.endsWith(".epub") || fmt === "epub") {
    candidate = "epub";
    mimeType = "application/epub+zip";
  } else if (name.endsWith(".pdf") || fmt.includes("pdf")) {
    candidate = "pdf";
    mimeType = "application/pdf";
  } else if (name.endsWith(".txt") || fmt === "djvutxt") {
    candidate = "txt";
    mimeType = "text/plain; charset=utf-8";
  } else if (name.endsWith(".html") || name.endsWith(".htm")) {
    candidate = "html";
    mimeType = "text/html; charset=utf-8";
  }
  if (!candidate || !isFormatEnabled(candidate)) return null;
  return { format: candidate, mimeType };
}

function extractWorkSlug(key: string): string {
  const parts = key.split("/").filter(Boolean);
  return (parts[parts.length - 1] ?? key).replace(/[^a-zA-Z0-9_-]/g, "_");
}

/**
 * Open Library + Internet Archive adapter.
 * Requires `ebook_access === "public"` and verifies each candidate via bounded
 * IA MDAPI calls (capped at `CATALOG_LIMITS.mdapiVerifyCap` = 6), rejecting any
 * item carrying `access-restricted-item`.
 */
export function createOpenLibraryIaAdapter(deps: {
  readonly fetcher: SafeOutboundFetcher;
  readonly mdapiVerifyCap?: number | undefined;
}): CatalogProviderAdapter {
  const maxMdapiCalls = Math.max(
    0,
    Math.min(deps.mdapiVerifyCap ?? CATALOG_LIMITS.mdapiVerifyCap, CATALOG_LIMITS.mdapiVerifyCap),
  );

  return {
    source: "openlibrary_ia",
    async search(options: CatalogProviderSearchOptions): Promise<CatalogEntry[]> {
      const limit = Math.max(0, options.limit ?? 20);
      if (limit === 0) return [];

      const trimmedQuery = options.query.trim();
      if (trimmedQuery.length === 0) return [];

      const searchUrl = new URL("https://openlibrary.org/search.json");
      searchUrl.searchParams.set("q", trimmedQuery);
      searchUrl.searchParams.set(
        "fields",
        "key,title,author_name,language,subject,first_publish_year,isbn,ia,ebook_access,cover_i,edition_count",
      );
      searchUrl.searchParams.set("limit", String(limit));

      const response = await deps.fetcher.fetch(searchUrl.toString(), {
        signal: options.signal,
      });
      if (!response.ok) {
        throw new Error(`Open Library search failed with status ${response.status}`);
      }

      const payload = (await response.json()) as { docs?: readonly OpenLibraryDoc[] };
      const docs = Array.isArray(payload.docs) ? payload.docs : [];
      const verifiedAt = options.verifiedAt ?? new Date().toISOString();
      const entries: CatalogEntry[] = [];
      let mdapiCalls = 0;

      for (const doc of docs) {
        if (entries.length >= limit || mdapiCalls >= maxMdapiCalls) break;
        if (doc.ebook_access !== "public") continue;
        if (!doc.key || !doc.title || !Array.isArray(doc.ia) || doc.ia.length === 0) continue;

        const iaId = doc.ia[0]?.trim();
        if (!iaId) continue;

        mdapiCalls += 1;
        const mdapiUrl = `https://archive.org/metadata/${encodeURIComponent(iaId)}`;
        const mdapiRes = await deps.fetcher.fetch(mdapiUrl, { signal: options.signal });
        if (!mdapiRes.ok) continue;

        const iaData = (await mdapiRes.json()) as IaMetadataResponse;
        if (isRestrictedIaItem(iaData.metadata)) continue;

        const assets: CatalogAsset[] = [];
        const seenFormats = new Set<BookFormat>();
        for (const file of iaData.files ?? []) {
          const resolved = resolveIaFileFormat(file);
          if (!resolved || !file.name || seenFormats.has(resolved.format)) continue;
          seenFormats.add(resolved.format);

          const rawSize = typeof file.size === "string" ? Number(file.size) : file.size;
          assets.push({
            assetId: `ia-${iaId}-${resolved.format}`,
            format: resolved.format,
            mimeType: resolved.mimeType,
            downloadUrl: `https://archive.org/download/${encodeURIComponent(iaId)}/${encodeURIComponent(file.name)}`,
            ...(typeof rawSize === "number" && Number.isFinite(rawSize) && rawSize > 0
              ? { estimatedSizeBytes: rawSize }
              : {}),
            deliveryMode: "stream",
            directCorsAllowed: false,
            requiresGeneration: false,
            licenseLabel: "Public Domain (Internet Archive)",
            verifiedAt,
          });
        }

        if (assets.length === 0) continue;

        const slug = extractWorkSlug(doc.key);
        const authors =
          Array.isArray(doc.author_name) && doc.author_name.length > 0
            ? doc.author_name
            : ["Unknown"];
        const languages =
          Array.isArray(doc.language) && doc.language.length > 0 ? doc.language : ["en"];

        entries.push({
          catalogId: `cat_openlibrary_ia_${slug}`,
          source: "openlibrary_ia",
          externalId: iaId,
          title: doc.title,
          normalizedTitle: normalizeCatalogTitle(doc.title),
          authors,
          languages,
          subjects: Array.isArray(doc.subject) ? doc.subject.slice(0, 12) : [],
          ...(typeof doc.first_publish_year === "number"
            ? { publicationYear: doc.first_publish_year }
            : {}),
          ...(typeof doc.cover_i === "number"
            ? { coverUrl: `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` }
            : {}),
          licenseStatus: "public_domain",
          attributionUrl: `https://openlibrary.org${doc.key}`,
          assets,
          dedupeKey: computeCatalogDedupeKey(
            doc.title,
            authors[0] ?? "",
            languages[0] ?? "en",
            doc.isbn?.[0],
          ),
          ...(typeof doc.edition_count === "number" ? { popularityScore: doc.edition_count } : {}),
          verifiedAt,
        });
      }

      return entries;
    },
  };
}
