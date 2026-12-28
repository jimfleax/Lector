import { describe, expect, it } from "vitest";
import { ErrorCodeSchema } from "./auth.js";
import {
  CATALOG_ERROR_CODES,
  CatalogBookDtoSchema,
  CatalogDownloadQuerySchema,
  CatalogImportRequestSchema,
  CatalogSearchQuerySchema,
  CatalogSuggestionsQuerySchema,
} from "./catalog.js";
import { BookRecordSchema } from "./library.js";

const VALID_UUID = "550e8400-e29b-41d4-a716-446655440000";
const VALID_SHA256 = "a".repeat(64);
const NOW_ISO = "2026-12-28T12:00:00.000Z";

describe("catalog error codes", () => {
  it("registers all 10 catalog error codes on ErrorCodeSchema", () => {
    expect(CATALOG_ERROR_CODES).toHaveLength(10);
    for (const code of CATALOG_ERROR_CODES) {
      expect(ErrorCodeSchema.safeParse(code).success).toBe(true);
    }
  });
});

describe("CatalogSuggestionsQuerySchema", () => {
  it("applies defaults and validates author year range", () => {
    const parsed = CatalogSuggestionsQuerySchema.parse({});
    expect(parsed.limit).toBe(20);
    expect(parsed.sort).toBe("relevance");
    expect(parsed.excludeInLibrary).toBe(true);

    const validRange = CatalogSuggestionsQuerySchema.safeParse({
      authorYearStart: 1800,
      authorYearEnd: 1900,
      limit: 50,
    });
    expect(validRange.success).toBe(true);

    const badRange = CatalogSuggestionsQuerySchema.safeParse({
      authorYearStart: 1900,
      authorYearEnd: 1800,
    });
    expect(badRange.success).toBe(false);
  });

  it("rejects out-of-bounds limits and unknown fields", () => {
    expect(CatalogSuggestionsQuerySchema.safeParse({ limit: 51 }).success).toBe(false);
    expect(CatalogSuggestionsQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(CatalogSuggestionsQuerySchema.safeParse({ foo: "bar" }).success).toBe(false);
  });
});

describe("CatalogSearchQuerySchema", () => {
  it("requires at least one search criterion", () => {
    expect(CatalogSearchQuerySchema.safeParse({}).success).toBe(false);
    expect(CatalogSearchQuerySchema.safeParse({ q: "austen" }).success).toBe(true);
    expect(CatalogSearchQuerySchema.safeParse({ title: "Emma" }).success).toBe(true);
    expect(CatalogSearchQuerySchema.safeParse({ author: "Tagore" }).success).toBe(true);
    expect(CatalogSearchQuerySchema.safeParse({ isbn: "978-0-14-143951-8" }).success).toBe(true);
    expect(CatalogSearchQuerySchema.safeParse({ topic: "history" }).success).toBe(true);
  });

  it("enforces limit <= 30, q length bounds, and strict unknown field rejection", () => {
    expect(CatalogSearchQuerySchema.safeParse({ q: "a" }).success).toBe(false);
    expect(CatalogSearchQuerySchema.safeParse({ q: "austen", limit: 31 }).success).toBe(false);
    expect(CatalogSearchQuerySchema.safeParse({ q: "austen", extra: true }).success).toBe(false);
  });
});

describe("CatalogDownloadQuerySchema", () => {
  it("accepts enabled formats and optional mode/assetId", () => {
    expect(
      CatalogDownloadQuerySchema.safeParse({
        format: "epub",
        mode: "stream",
        assetId: "ast_pg_1342_epub",
      }).success,
    ).toBe(true);
    expect(CatalogDownloadQuerySchema.safeParse({ format: "cbz" }).success).toBe(false);
    expect(CatalogDownloadQuerySchema.safeParse({ format: "epub", url: "https://x" }).success).toBe(
      false,
    );
  });
});

describe("CatalogImportRequestSchema", () => {
  it("validates valid import requests and rejects unknown fields", () => {
    const valid = {
      operationId: VALID_UUID,
      assetId: "ast_pg_1342_epub",
      format: "epub",
      originalFilename: "pride-and-prejudice.epub",
      sha256: VALID_SHA256,
      byteSize: 512000,
      storageTarget: "local_only",
    };
    expect(CatalogImportRequestSchema.safeParse(valid).success).toBe(true);
    expect(CatalogImportRequestSchema.safeParse({ ...valid, ownerId: VALID_UUID }).success).toBe(
      false,
    );
    expect(CatalogImportRequestSchema.safeParse({ ...valid, sha256: "not-a-hash" }).success).toBe(
      false,
    );
    expect(CatalogImportRequestSchema.safeParse({ ...valid, byteSize: -1 }).success).toBe(false);
  });

  it("requires driveFileId when storageTarget is google_drive", () => {
    const base = {
      operationId: VALID_UUID,
      assetId: "ast_pg_1342_epub",
      format: "epub",
      originalFilename: "pride-and-prejudice.epub",
      sha256: VALID_SHA256,
      byteSize: 512000,
      storageTarget: "google_drive",
    };
    expect(CatalogImportRequestSchema.safeParse(base).success).toBe(false);
    expect(
      CatalogImportRequestSchema.safeParse({ ...base, driveFileId: "drive_file_123" }).success,
    ).toBe(true);
  });
});

describe("CatalogBookDtoSchema and BookRecordSchema", () => {
  it("validates catalog book DTO and rejects non-https attributionUrl", () => {
    const dto = {
      catalogId: "cat_gutenberg_1342",
      source: "gutenberg",
      externalId: "1342",
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      languages: ["en"],
      subjects: ["Fiction"],
      publicationYear: 1813,
      licenseStatus: "public_domain",
      attributionUrl: "https://www.gutenberg.org/ebooks/1342",
      assets: [
        {
          assetId: "ast_pg_1342_epub",
          format: "epub",
          mimeType: "application/epub+zip",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: NOW_ISO,
        },
      ],
    };
    expect(CatalogBookDtoSchema.safeParse(dto).success).toBe(true);
    expect(
      CatalogBookDtoSchema.safeParse({
        ...dto,
        attributionUrl: "http://www.gutenberg.org/ebooks/1342",
      }).success,
    ).toBe(false);
  });

  it("accepts additive optional sourceType and catalogProvenance on BookRecordSchema", () => {
    const book = {
      publicId: VALID_UUID,
      title: "Pride and Prejudice",
      authors: ["Jane Austen"],
      format: "epub",
      sources: [
        {
          kind: "web_upload",
          importedAt: NOW_ISO,
        },
      ],
      status: "want_to_read",
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "cat_gutenberg_1342",
        source: "gutenberg",
        externalId: "1342",
        assetId: "ast_pg_1342_epub",
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/1342",
        originalFilename: "pride-and-prejudice.epub",
        sha256: VALID_SHA256,
        importedAt: NOW_ISO,
      },
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    };
    expect(BookRecordSchema.safeParse(book).success).toBe(true);
  });
});
