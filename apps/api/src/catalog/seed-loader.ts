import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type CatalogAsset,
  type CatalogEntry,
  computeCatalogDedupeKey,
  normalizeCatalogTitle,
  validateDiscoveryCatalog,
} from "@lector/domain";
import { bundledDiscoveryCatalogJson } from "../config-data.js";

const GUTENBERG_EBOOK_URL_RE = /^https:\/\/www\.gutenberg\.org\/ebooks\/(\d+)\/?$/;
const GUTENBERG_LICENSE_LABEL = "Public Domain (US)";
const GUTENBERG_ATTRIBUTION_NOTICE =
  "Public Domain (US) via Project Gutenberg. Verify copyright status in your jurisdiction.";

/**
 * Resolves the default `config/discovery-catalog.json` path relative to this module.
 * Works identically under `tsx` (`apps/api/src/catalog/`) and compiled output (`apps/api/dist/catalog/`).
 */
export function defaultCatalogSeedPath(): string {
  return fileURLToPath(new URL("../../../../config/discovery-catalog.json", import.meta.url));
}

function buildGutenbergAssets(ebookId: string, verifiedAt: string): readonly CatalogAsset[] {
  return [
    {
      assetId: `pg-${ebookId}-epub`,
      format: "epub",
      mimeType: "application/epub+zip",
      downloadUrl: `https://www.gutenberg.org/ebooks/${ebookId}.epub3.images`,
      deliveryMode: "stream",
      directCorsAllowed: false,
      requiresGeneration: false,
      licenseLabel: GUTENBERG_LICENSE_LABEL,
      verifiedAt,
    },
    {
      assetId: `pg-${ebookId}-txt`,
      format: "txt",
      mimeType: "text/plain; charset=utf-8",
      downloadUrl: `https://www.gutenberg.org/files/${ebookId}/${ebookId}-0.txt`,
      deliveryMode: "stream",
      directCorsAllowed: false,
      requiresGeneration: false,
      licenseLabel: GUTENBERG_LICENSE_LABEL,
      verifiedAt,
    },
    {
      assetId: `pg-${ebookId}-html`,
      format: "html",
      mimeType: "text/html; charset=utf-8",
      downloadUrl: `https://www.gutenberg.org/ebooks/${ebookId}.html.images`,
      deliveryMode: "stream",
      directCorsAllowed: false,
      requiresGeneration: false,
      licenseLabel: GUTENBERG_LICENSE_LABEL,
      verifiedAt,
    },
  ];
}

/**
 * Loads `config/discovery-catalog.json`, validates it, and converts each verified
 * Project Gutenberg `pg-*` suggestion into a seeded `CatalogEntry`.
 * Never emits `gutendex.com` URLs.
 */
export function loadGutenbergSeedCatalogEntries(
  filePath?: string,
  options?: { readonly verifiedAt?: string | undefined },
): CatalogEntry[] {
  let parsed: unknown;
  if (filePath === undefined) {
    parsed = bundledDiscoveryCatalogJson;
  } else {
    let rawText: string;
    try {
      rawText = readFileSync(filePath, "utf8");
    } catch {
      throw new Error(`Failed to read discovery catalog seed file at ${filePath}`);
    }

    try {
      parsed = JSON.parse(rawText);
    } catch {
      throw new Error(`Invalid JSON in discovery catalog seed file at ${filePath}`);
    }
  }

  const catalog = validateDiscoveryCatalog(parsed);
  const verifiedAt = options?.verifiedAt ?? catalog.updatedAt;
  const entries: CatalogEntry[] = [];

  for (const suggestion of catalog.suggestions) {
    if (!suggestion.id.startsWith("pg-") || !suggestion.publicDomain || !suggestion.sourceUrl) {
      continue;
    }

    const match = GUTENBERG_EBOOK_URL_RE.exec(suggestion.sourceUrl);
    const ebookId = match?.[1];
    if (!ebookId) continue;

    entries.push({
      catalogId: `cat_gutenberg_${ebookId}`,
      source: "gutenberg",
      externalId: ebookId,
      title: suggestion.title,
      normalizedTitle: normalizeCatalogTitle(suggestion.title),
      authors: [...suggestion.authors],
      languages: [suggestion.language],
      subjects: [...suggestion.interestIds],
      description: suggestion.summary,
      licenseStatus: "public_domain",
      coverUrl: `https://www.gutenberg.org/cache/epub/${ebookId}/pg${ebookId}.cover.medium.jpg`,
      attributionUrl: `https://www.gutenberg.org/ebooks/${ebookId}`,
      attributionNotice: GUTENBERG_ATTRIBUTION_NOTICE,
      assets: buildGutenbergAssets(ebookId, verifiedAt),
      dedupeKey: computeCatalogDedupeKey(
        suggestion.title,
        suggestion.authors[0] ?? "",
        suggestion.language,
      ),
      seedVersion: catalog.version,
      verifiedAt,
      expiresAt: null,
    });
  }

  return entries;
}
