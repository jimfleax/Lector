/**
 * Offline CLI ingestor converting Project Gutenberg's weekly CSV catalog dump
 * (`pg_catalog.csv`) into normalized `@lector/domain` `CatalogEntry[]` JSON.
 *
 * Usage:
 *   tsx tooling/scripts/ingest-gutenberg-catalog.ts --input=pg_catalog.csv --output=seed.json --limit=500
 *
 * NEVER invoked during user request paths.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type CatalogAsset,
  type CatalogEntry,
  computeCatalogDedupeKey,
  normalizeCatalogTitle,
} from "../../packages/domain/src/catalog.js";

const GUTENBERG_LICENSE_LABEL = "Public Domain (US)";
const GUTENBERG_ATTRIBUTION_NOTICE =
  "Public Domain (US) via Project Gutenberg. Verify copyright status in your jurisdiction.";
const EXCLUDED_MARKERS_RE = /gutindex\.aus|not in the public domain|copyrighted/i;

/**
 * RFC 4180-compatible single CSV line parser handling quoted fields,
 * escaped double quotes (`""`), and embedded commas.
 */
export function parseGutenbergCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current);
      current = "";
    } else {
      current += ch;
    }
  }

  fields.push(current);
  return fields;
}

function buildAssets(ebookId: string, verifiedAt: string): readonly CatalogAsset[] {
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

function splitList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

/**
 * Parses Project Gutenberg weekly CSV content into normalized `CatalogEntry[]`.
 * Skips non-Text items, excludes `GUTINDEX.AUS` and ambiguous/copyrighted markers,
 * and enforces an optional `limit` (e.g. for Atlas M0 free-tier subsets).
 */
export function parseGutenbergCatalogCsv(
  csvText: string,
  options?: {
    readonly limit?: number | undefined;
    readonly verifiedAt?: string | undefined;
    readonly seedVersion?: string | undefined;
  },
): CatalogEntry[] {
  const lines = csvText.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length === 0) return [];

  const header = parseGutenbergCsvLine(lines[0] ?? "").map((col) => col.trim());
  const indexOf = (name: string) => header.indexOf(name);

  const idIdx = indexOf("Text#");
  const typeIdx = indexOf("Type");
  const issuedIdx = indexOf("Issued");
  const titleIdx = indexOf("Title");
  const langIdx = indexOf("Language");
  const authorsIdx = indexOf("Authors");
  const subjectsIdx = indexOf("Subjects");
  const bookshelvesIdx = indexOf("Bookshelves");

  if (idIdx === -1 || typeIdx === -1 || titleIdx === -1) {
    throw new Error("Invalid Gutenberg CSV header: missing Text#, Type, or Title column");
  }

  const maxItems =
    options?.limit !== undefined && Number.isFinite(options.limit) && options.limit >= 0
      ? Math.floor(options.limit)
      : Number.POSITIVE_INFINITY;
  const verifiedAt = options?.verifiedAt ?? new Date().toISOString();
  const entries: CatalogEntry[] = [];

  for (let i = 1; i < lines.length; i += 1) {
    if (entries.length >= maxItems) break;

    const cols = parseGutenbergCsvLine(lines[i] ?? "");
    const ebookId = (cols[idIdx] ?? "").trim();
    const itemType = (cols[typeIdx] ?? "").trim();
    const title = (cols[titleIdx] ?? "").trim();

    if (!/^\d+$/.test(ebookId) || itemType !== "Text" || title.length === 0) {
      continue;
    }

    const rawSubjects = subjectsIdx >= 0 ? (cols[subjectsIdx] ?? "") : "";
    const rawBookshelves = bookshelvesIdx >= 0 ? (cols[bookshelvesIdx] ?? "") : "";
    const rawIssued = issuedIdx >= 0 ? (cols[issuedIdx] ?? "") : "";
    const combinedFlags = `${title} ${rawSubjects} ${rawBookshelves}`;
    if (EXCLUDED_MARKERS_RE.test(combinedFlags)) {
      continue;
    }

    const languages = splitList(langIdx >= 0 ? cols[langIdx] : "en");
    const primaryLang = languages[0] ?? "en";
    const authors = splitList(authorsIdx >= 0 ? cols[authorsIdx] : "");
    const subjects = [...splitList(rawSubjects), ...splitList(rawBookshelves)];
    const yearMatch = /^(\d{4})/.exec(rawIssued.trim());
    const publicationYear = yearMatch?.[1] ? Number(yearMatch[1]) : undefined;

    entries.push({
      catalogId: `cat_gutenberg_${ebookId}`,
      source: "gutenberg",
      externalId: ebookId,
      title,
      normalizedTitle: normalizeCatalogTitle(title),
      authors: authors.length > 0 ? authors : ["Unknown"],
      languages: languages.length > 0 ? languages : ["en"],
      subjects,
      ...(publicationYear !== undefined ? { publicationYear } : {}),
      licenseStatus: "public_domain",
      attributionUrl: `https://www.gutenberg.org/ebooks/${ebookId}`,
      attributionNotice: GUTENBERG_ATTRIBUTION_NOTICE,
      assets: buildAssets(ebookId, verifiedAt),
      dedupeKey: computeCatalogDedupeKey(title, authors[0] ?? "", primaryLang),
      ...(options?.seedVersion ? { seedVersion: options.seedVersion } : {}),
      verifiedAt,
      expiresAt: null,
    });
  }

  return entries;
}

function getArgValue(name: string): string | undefined {
  const prefix = `--${name}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

function main(): void {
  const inputPath = getArgValue("input");
  const outputPath = getArgValue("output");
  const limitRaw = getArgValue("limit");
  const seedVersion = getArgValue("seed-version");

  if (!inputPath || !outputPath) {
    throw new Error(
      "Usage: tsx tooling/scripts/ingest-gutenberg-catalog.ts --input=<csv> --output=<json> [--limit=<n>]",
    );
  }

  const limit = limitRaw !== undefined ? Number(limitRaw) : undefined;
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
    throw new Error(`Invalid --limit value: "${limitRaw}"`);
  }

  const csvText = readFileSync(inputPath, "utf8");
  const entries = parseGutenbergCatalogCsv(csvText, { limit, seedVersion });
  writeFileSync(outputPath, JSON.stringify(entries, null, 2), "utf8");
  process.stdout.write(`Wrote ${entries.length} Gutenberg catalog entries to ${outputPath}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main();
}
