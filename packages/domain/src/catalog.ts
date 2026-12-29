/**
 * @lector/domain — Open-Source Ebook Catalog models, allowlists, and invariants.
 *
 * RULE: Pure domain module — zero node, zod, framework, database, browser, or app imports.
 */

import type { BookFormat } from "./library.js";

/** Tier 1 enabled Open Catalog sources (ADR 0018). */
export const CATALOG_SOURCES = ["gutenberg", "doab", "openlibrary_ia", "wikisource"] as const;

/** All known catalog sources, including Stage 4 opt-in `arxiv`. */
export const ALL_CATALOG_SOURCES = [...CATALOG_SOURCES, "arxiv"] as const;

export type Tier1CatalogSource = (typeof CATALOG_SOURCES)[number];
export type CatalogSource = (typeof ALL_CATALOG_SOURCES)[number];

/** Alpha Format Capability Matrix subset enabled for Open Catalog (ADR 0018). */
export const ENABLED_CATALOG_FORMATS: readonly BookFormat[] = ["epub", "pdf", "txt", "html"];

export const CATALOG_LIMITS = {
  streamMaxBytes: 50 * 1024 * 1024,
  manifestMaxBytes: 100 * 1024 * 1024,
  suggestionsMaxLimit: 50,
  searchMaxLimit: 30,
  maxRedirects: 3,
  adapterTimeoutMs: 5500,
  searchBudgetMs: 8000,
  mdapiVerifyCap: 6,
} as const;

/** Exact HTTPS hostnames permitted for Open Catalog outbound requests (ADR 0018). */
export const CATALOG_ALLOWED_HOSTS = [
  "www.gutenberg.org",
  "gutenberg.org",
  "openlibrary.org",
  "covers.openlibrary.org",
  "archive.org",
  "directory.doabooks.org",
  "library.oapen.org",
  "ws-export.wmcloud.org",
] as const;

const ARXIV_ALLOWED_HOSTS: ReadonlySet<string> = new Set(["export.arxiv.org", "arxiv.org"]);
const EXACT_ALLOWED_HOST_SET: ReadonlySet<string> = new Set(CATALOG_ALLOWED_HOSTS);
const IA_DOWNLOAD_HOST_RE = /^ia\d+\.us\.archive\.org$/;
const WIKISOURCE_HOST_RE = /^[a-z]{2,3}\.wikisource\.org$/;

export type CatalogLicenseStatus = "public_domain" | "open_access";
export type CatalogDeliveryMode = "stream" | "manifest";
export type CatalogSourceStatusValue =
  "ok" | "cached" | "timeout" | "rate_limited" | "unavailable" | "skipped";

export type BookSourceType = "upload" | "drive_picker" | "open_catalog";

export interface CatalogAsset {
  readonly assetId: string;
  readonly format: BookFormat;
  readonly mimeType: string;
  readonly downloadUrl?: string | undefined;
  readonly estimatedSizeBytes?: number | undefined;
  readonly deliveryMode: CatalogDeliveryMode;
  readonly directCorsAllowed: boolean;
  readonly requiresGeneration: boolean;
  readonly licenseLabel: string;
  readonly verifiedAt: string;
}

export interface CatalogEntry {
  readonly catalogId: string;
  readonly source: CatalogSource;
  readonly externalId: string;
  readonly title: string;
  readonly normalizedTitle: string;
  readonly authors: readonly string[];
  readonly languages: readonly string[];
  readonly subjects: readonly string[];
  readonly description?: string | undefined;
  readonly publicationYear?: number | undefined;
  readonly coverUrl?: string | undefined;
  readonly licenseStatus: CatalogLicenseStatus;
  readonly attributionUrl: string;
  readonly attributionNotice?: string | undefined;
  readonly assets: readonly CatalogAsset[];
  readonly dedupeKey: string;
  readonly popularityScore?: number | undefined;
  readonly seedVersion?: string | undefined;
  readonly verifiedAt: string;
  readonly expiresAt?: string | null | undefined;
}

export interface CatalogProvenance {
  readonly catalogId: string;
  readonly source: CatalogSource;
  readonly externalId: string;
  readonly assetId: string;
  readonly licenseStatus: CatalogLicenseStatus;
  readonly attributionUrl: string;
  readonly originalFilename: string;
  readonly sha256: string;
  readonly importedAt: string;
}

export interface CatalogFilter {
  readonly topics?: readonly string[] | undefined;
  readonly languages?: readonly string[] | undefined;
  readonly formats?: readonly BookFormat[] | undefined;
  readonly sources?: readonly CatalogSource[] | undefined;
  readonly authorYearStart?: number | undefined;
  readonly authorYearEnd?: number | undefined;
  readonly publicDomainOnly?: boolean | undefined;
  readonly excludeInLibrary?: boolean | undefined;
  readonly sort?: "relevance" | "popular" | "newest" | "random" | undefined;
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}

export interface CatalogSourceStatus {
  readonly source: CatalogSource;
  readonly status: CatalogSourceStatusValue;
  readonly itemCount: number;
  readonly retryAfterSec?: number | undefined;
}

export function normalizeCatalogTitle(title: string): string {
  const withoutSubtitle = title.split(":")[0] ?? title;
  return withoutSubtitle
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeAuthorSurname(author: string): string {
  const trimmed = author.trim().toLowerCase();
  if (trimmed.length === 0) return "";
  if (trimmed.includes(",")) {
    return (trimmed.split(",")[0] ?? "").replace(/[^\p{L}\p{N}]+/gu, "").trim();
  }
  const parts = trimmed.split(/\s+/).filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  return last.replace(/[^\p{L}\p{N}]+/gu, "").trim();
}

function normalizeIsbn(isbn: string | undefined): string | null {
  if (!isbn) return null;
  const cleaned = isbn.replace(/[-\s]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(cleaned) || /^\d{13}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function computeCatalogDedupeKey(
  title: string,
  primaryAuthor: string,
  language: string,
  isbn?: string,
): string {
  const normalizedIsbn = normalizeIsbn(isbn);
  if (normalizedIsbn !== null) {
    return `isbn:${normalizedIsbn}`;
  }
  const normalizedTitle = normalizeCatalogTitle(title);
  const surname = normalizeAuthorSurname(primaryAuthor);
  const lang = language.trim().toLowerCase().slice(0, 8);
  return `meta:${normalizedTitle}|${surname}|${lang}`;
}

export function isFormatEnabled(format: string): format is BookFormat {
  return (ENABLED_CATALOG_FORMATS as readonly string[]).includes(format);
}

export function isPublicCatalogLicense(status: string): status is CatalogLicenseStatus {
  return status === "public_domain" || status === "open_access";
}

export function isAllowedCatalogHost(
  hostname: string,
  options?: { readonly allowArxiv?: boolean | undefined },
): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");
  if (normalized.length === 0) return false;
  if (EXACT_ALLOWED_HOST_SET.has(normalized)) return true;
  if (IA_DOWNLOAD_HOST_RE.test(normalized)) return true;
  if (WIKISOURCE_HOST_RE.test(normalized)) return true;
  if (options?.allowArxiv === true && ARXIV_ALLOWED_HOSTS.has(normalized)) return true;
  return false;
}

const PLACEHOLDER_AUTHORS: ReadonlySet<string> = new Set([
  "unknown",
  "anonymous",
  "various",
  "various authors",
  "wikisource contributors",
]);

const ISO_639_2_TO_1: Readonly<Record<string, string>> = {
  ara: "ar",
  ben: "bn",
  chi: "zh",
  deu: "de",
  eng: "en",
  fra: "fr",
  fre: "fr",
  ger: "de",
  guj: "gu",
  hin: "hi",
  ita: "it",
  jpn: "ja",
  kan: "kn",
  mal: "ml",
  mar: "mr",
  pan: "pa",
  por: "pt",
  rus: "ru",
  san: "sa",
  spa: "es",
  tam: "ta",
  tel: "te",
  urd: "ur",
  zho: "zh",
};

/** Minimal library book shape needed to check whether a catalog book is already owned. */
export interface LibraryBookMatchCandidate {
  readonly publicId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly language?: string | undefined;
  readonly deletedAt?: Date | string | null | undefined;
  readonly catalogProvenance?:
    | {
        readonly catalogId: string;
        readonly source?: string | undefined;
        readonly externalId?: string | undefined;
      }
    | undefined;
}

/** Minimal catalog entry shape needed to match against owned library books. */
export interface CatalogMatchTarget {
  readonly catalogId: string;
  readonly source?: string | undefined;
  readonly externalId?: string | undefined;
  readonly title: string;
  readonly authors: readonly string[];
  readonly languages: readonly string[];
  readonly alternateSources?:
    | readonly {
        readonly catalogId: string;
        readonly source?: string | undefined;
        readonly externalId?: string | undefined;
      }[]
    | undefined;
}

export type LibraryBookMatchReason =
  "catalog_id" | "alternate_source" | "source_external_id" | "metadata";

export interface LibraryBookMatch {
  readonly publicId: string;
  readonly reason: LibraryBookMatchReason;
}

export interface LibraryBookMatcher {
  match(target: CatalogMatchTarget): LibraryBookMatch | null;
}

function normalizeMatchLanguage(value: string | undefined): string | null {
  if (!value) return null;
  const primary = value.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  if (primary.length === 0) return null;
  return ISO_639_2_TO_1[primary] ?? primary;
}

function normalizeMatchTitle(title: string): string {
  return normalizeCatalogTitle(title.replace(/\s*&\s*/g, " and "));
}

function extractValidAuthorSurnames(authors: readonly string[]): string[] {
  const surnames: string[] = [];
  for (const author of authors) {
    const collapsed = author.trim().toLowerCase().replace(/\s+/g, " ");
    if (collapsed.length === 0 || PLACEHOLDER_AUTHORS.has(collapsed)) continue;
    const surname = normalizeAuthorSurname(author);
    if (surname.length > 0) {
      surnames.push(surname);
    }
  }
  return surnames;
}

function buildSourceExternalKey(
  source: string | undefined,
  externalId: string | undefined,
): string | null {
  const normalizedSource = source?.trim().toLowerCase();
  const normalizedExternalId = externalId?.trim();
  if (!normalizedSource || !normalizedExternalId) return null;
  return `${normalizedSource}\0${normalizedExternalId}`;
}

interface IndexedMetadataCandidate {
  readonly publicId: string;
  readonly authorSurnames: ReadonlySet<string>;
  readonly language: string | null;
}

/**
 * Builds an indexed matcher over active (non-deleted) library books.
 * Matching precedence:
 * 1. Exact `catalogProvenance.catalogId`
 * 2. Merged `alternateSources[].catalogId`
 * 3. Exact `catalogProvenance.(source, externalId)`
 * 4. Normalized title + non-placeholder author surname + compatible language
 */
export function createLibraryBookMatcher(
  books: readonly LibraryBookMatchCandidate[],
): LibraryBookMatcher {
  const byCatalogId = new Map<string, string>();
  const bySourceExternalId = new Map<string, string>();
  const byNormalizedTitle = new Map<string, IndexedMetadataCandidate[]>();

  for (const book of books) {
    if (book.deletedAt !== null && book.deletedAt !== undefined) continue;

    const provenance = book.catalogProvenance;
    if (provenance) {
      const catId = provenance.catalogId.trim();
      if (catId.length > 0 && !byCatalogId.has(catId)) {
        byCatalogId.set(catId, book.publicId);
      }
      const sourceKey = buildSourceExternalKey(provenance.source, provenance.externalId);
      if (sourceKey !== null && !bySourceExternalId.has(sourceKey)) {
        bySourceExternalId.set(sourceKey, book.publicId);
      }
    }

    const titleKey = normalizeMatchTitle(book.title);
    const surnames = extractValidAuthorSurnames(book.authors);
    if (titleKey.length > 0 && surnames.length > 0) {
      const entry: IndexedMetadataCandidate = {
        publicId: book.publicId,
        authorSurnames: new Set(surnames),
        language: normalizeMatchLanguage(book.language),
      };
      const existing = byNormalizedTitle.get(titleKey);
      if (existing) {
        existing.push(entry);
      } else {
        byNormalizedTitle.set(titleKey, [entry]);
      }
    }
  }

  return {
    match(target: CatalogMatchTarget): LibraryBookMatch | null {
      const targetCatalogId = target.catalogId.trim();
      if (targetCatalogId.length > 0) {
        const directMatch = byCatalogId.get(targetCatalogId);
        if (directMatch !== undefined) {
          return { publicId: directMatch, reason: "catalog_id" };
        }
      }

      if (target.alternateSources) {
        for (const alt of target.alternateSources) {
          const altCatalogId = alt.catalogId.trim();
          if (altCatalogId.length > 0) {
            const altMatch = byCatalogId.get(altCatalogId);
            if (altMatch !== undefined) {
              return { publicId: altMatch, reason: "alternate_source" };
            }
          }
        }
      }

      const targetSourceKey = buildSourceExternalKey(target.source, target.externalId);
      if (targetSourceKey !== null) {
        const sourceMatch = bySourceExternalId.get(targetSourceKey);
        if (sourceMatch !== undefined) {
          return { publicId: sourceMatch, reason: "source_external_id" };
        }
      }

      if (target.alternateSources) {
        for (const alt of target.alternateSources) {
          const altSourceKey = buildSourceExternalKey(alt.source, alt.externalId);
          if (altSourceKey !== null) {
            const altSourceMatch = bySourceExternalId.get(altSourceKey);
            if (altSourceMatch !== undefined) {
              return { publicId: altSourceMatch, reason: "alternate_source" };
            }
          }
        }
      }

      const titleKey = normalizeMatchTitle(target.title);
      if (titleKey.length === 0) return null;
      const candidates = byNormalizedTitle.get(titleKey);
      if (!candidates || candidates.length === 0) return null;

      const targetSurnames = extractValidAuthorSurnames(target.authors);
      if (targetSurnames.length === 0) return null;

      const targetLanguages = new Set<string>();
      for (const lang of target.languages) {
        const normalized = normalizeMatchLanguage(lang);
        if (normalized !== null) {
          targetLanguages.add(normalized);
        }
      }

      for (const candidate of candidates) {
        const hasAuthorOverlap = targetSurnames.some((surname) =>
          candidate.authorSurnames.has(surname),
        );
        if (!hasAuthorOverlap) continue;

        const languageCompatible =
          candidate.language === null ||
          targetLanguages.size === 0 ||
          targetLanguages.has(candidate.language);
        if (!languageCompatible) continue;

        return { publicId: candidate.publicId, reason: "metadata" };
      }

      return null;
    },
  };
}

/** Convenience wrapper for checking a single catalog item against a list of library books. */
export function matchCatalogBookInLibrary(
  target: CatalogMatchTarget,
  books: readonly LibraryBookMatchCandidate[],
): LibraryBookMatch | null {
  return createLibraryBookMatcher(books).match(target);
}
