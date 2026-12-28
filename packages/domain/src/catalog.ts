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
