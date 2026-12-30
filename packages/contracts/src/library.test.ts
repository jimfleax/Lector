import { describe, expect, it } from "vitest";
import {
  BookCoverSchema,
  BookEnvelopeSchema,
  BookFormatSchema,
  BookLayoutSchema,
  BookListEnvelopeSchema,
  BookListQuerySchema,
  BookPreferencesEnvelopeSchema,
  BookPreferencesSchema,
  BookRecordSchema,
  BookSourceKindSchema,
  BookSourceSchema,
  BookThemeSchema,
  CollectionEnvelopeSchema,
  CollectionListEnvelopeSchema,
  CollectionMembershipEnvelopeSchema,
  CollectionMembershipSchema,
  CollectionSchema,
  CreateBookRequestSchema,
  CreateCollectionRequestSchema,
  ErrorCodeSchema,
  EpubAnchorSchema,
  HtmlAnchorSchema,
  NormalizedRectSchema,
  PdfAnchorSchema,
  ReaderAnchorSchema,
  ReadingProgressEnvelopeSchema,
  ReadingProgressSchema,
  ReadingStatusSchema,
  TextQuoteAnchorSchema,
  TxtAnchorSchema,
  UpdateBookPreferencesRequestSchema,
  UpdateBookRequestSchema,
  UpdateCollectionRequestSchema,
  UpsertReadingProgressRequestSchema,
} from "./index.js";

const VALID_UUID = "550e8400-e293-41d4-a716-446655440000";
const VALID_BOOK_UUID = "660e8400-e293-41d4-a716-446655440001";
const VALID_COLLECTION_UUID = "770e8400-e293-41d4-a716-446655440002";
const VALID_TIMESTAMP = "2026-12-27T10:00:00.000Z";
const VALID_SHA256 = "a".repeat(64);

function makeValidBook() {
  return {
    publicId: VALID_BOOK_UUID,
    title: "The Analytical Engine",
    authors: ["Ada Lovelace"],
    description: "Notes on the Analytical Engine.",
    language: "en",
    format: "epub" as const,
    originalFileName: "analytical-engine.epub",
    fileSizeBytes: 123456,
    contentFingerprint: VALID_SHA256,
    cover: { source: "embedded" },
    sources: [
      {
        kind: "web_upload" as const,
        importedAt: VALID_TIMESTAMP,
      },
    ],
    status: "reading" as const,
    createdAt: VALID_TIMESTAMP,
    updatedAt: VALID_TIMESTAMP,
  };
}

function makeValidCollection() {
  return {
    publicId: VALID_COLLECTION_UUID,
    name: "Favorites",
    description: "Top books",
    bookCount: 3,
    createdAt: VALID_TIMESTAMP,
    updatedAt: VALID_TIMESTAMP,
  };
}

describe("ErrorCodeSchema CONFLICT", () => {
  it("accepts CONFLICT alongside existing Phase 1 error codes", () => {
    expect(ErrorCodeSchema.safeParse("CONFLICT").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("NOT_FOUND").success).toBe(true);
    expect(ErrorCodeSchema.safeParse("VALIDATION_ERROR").success).toBe(true);
  });
});

describe("Library enums", () => {
  it("validates BookFormatSchema for supported formats only", () => {
    for (const format of ["epub", "pdf", "txt", "html"]) {
      expect(BookFormatSchema.safeParse(format).success).toBe(true);
    }
    for (const unsupported of ["docx", "rtf", "fb2", "mobi", "azw3", "cbz"]) {
      expect(BookFormatSchema.safeParse(unsupported).success).toBe(false);
    }
  });

  it("validates ReadingStatusSchema", () => {
    for (const status of ["want_to_read", "reading", "finished", "archived"]) {
      expect(ReadingStatusSchema.safeParse(status).success).toBe(true);
    }
    expect(ReadingStatusSchema.safeParse("paused").success).toBe(false);
  });

  it("validates BookSourceKindSchema, BookLayoutSchema, and BookThemeSchema", () => {
    for (const kind of ["google_drive", "desktop_local", "web_upload"]) {
      expect(BookSourceKindSchema.safeParse(kind).success).toBe(true);
    }
    expect(BookSourceKindSchema.safeParse("dropbox").success).toBe(false);

    expect(BookLayoutSchema.safeParse("paginated").success).toBe(true);
    expect(BookLayoutSchema.safeParse("scroll").success).toBe(true);
    expect(BookLayoutSchema.safeParse("masonry").success).toBe(false);

    for (const theme of ["light", "dark", "sepia", "system"]) {
      expect(BookThemeSchema.safeParse(theme).success).toBe(true);
    }
    expect(BookThemeSchema.safeParse("neon").success).toBe(false);
  });
});

describe("BookSourceSchema, BookCoverSchema, and BookRecordSchema", () => {
  it("accepts valid BookSource and rejects unknown fields like localPath", () => {
    expect(
      BookSourceSchema.safeParse({
        kind: "google_drive",
        driveFileId: "drive-file-1",
        driveRevisionId: "rev-1",
        isLectorManaged: true,
        importedAt: VALID_TIMESTAMP,
      }).success,
    ).toBe(true);

    expect(
      BookSourceSchema.safeParse({
        kind: "desktop_local",
        localPath: "/home/user/book.epub",
        importedAt: VALID_TIMESTAMP,
      }).success,
    ).toBe(false);
  });

  it("accepts valid BookCover and rejects extra fields", () => {
    expect(BookCoverSchema.safeParse({ source: "embedded" }).success).toBe(true);
    expect(BookCoverSchema.safeParse({ source: "drive", driveFileId: "abc" }).success).toBe(true);
    expect(BookCoverSchema.safeParse({ source: "drive", extra: 1 }).success).toBe(false);
  });

  it("accepts valid BookRecord and envelope wrappers", () => {
    const book = makeValidBook();
    expect(BookRecordSchema.safeParse(book).success).toBe(true);
    expect(
      BookEnvelopeSchema.safeParse({
        data: book,
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
    expect(
      BookListEnvelopeSchema.safeParse({
        data: [book],
        meta: { requestId: VALID_UUID, nextCursor: "cursor-1" },
      }).success,
    ).toBe(true);
    expect(
      BookListEnvelopeSchema.safeParse({
        data: [book],
        meta: { requestId: VALID_UUID, nextCursor: null },
      }).success,
    ).toBe(true);
  });

  it("rejects _id, ownerId, and non-UUID publicId on BookRecordSchema", () => {
    expect(
      BookRecordSchema.safeParse({ ...makeValidBook(), _id: "507f1f77bcf86cd799439011" }).success,
    ).toBe(false);
    expect(BookRecordSchema.safeParse({ ...makeValidBook(), ownerId: VALID_UUID }).success).toBe(
      false,
    );
    expect(BookRecordSchema.safeParse({ ...makeValidBook(), publicId: "not-a-uuid" }).success).toBe(
      false,
    );
  });
});

describe("CreateBookRequestSchema, UpdateBookRequestSchema, and BookListQuerySchema", () => {
  it("applies defaults and validates SHA-256 hex fingerprint", () => {
    const parsed = CreateBookRequestSchema.parse({
      title: "Sample Book",
      format: "txt",
      contentFingerprint: "0123456789abcdef".repeat(4),
    });
    expect(parsed.authors).toEqual([]);
    expect(parsed.sources).toEqual([]);
    expect(parsed.status).toBe("want_to_read");

    expect(
      CreateBookRequestSchema.safeParse({
        title: "Sample Book",
        format: "txt",
        contentFingerprint: "ABCDEF0123456789".repeat(4),
      }).success,
    ).toBe(true);
  });

  it("rejects invalid contentFingerprint length or non-hex chars", () => {
    expect(
      CreateBookRequestSchema.safeParse({
        title: "Sample Book",
        format: "pdf",
        contentFingerprint: "a".repeat(63),
      }).success,
    ).toBe(false);
    expect(
      CreateBookRequestSchema.safeParse({
        title: "Sample Book",
        format: "pdf",
        contentFingerprint: "g".repeat(64),
      }).success,
    ).toBe(false);
  });

  it("rejects ownerId, _id, and localPath on CreateBookRequestSchema", () => {
    for (const forbidden of [
      { ownerId: VALID_UUID },
      { _id: "507f1f77bcf86cd799439011" },
      { localPath: "/Users/me/book.pdf" },
    ]) {
      expect(
        CreateBookRequestSchema.safeParse({
          title: "Safe Title",
          format: "epub",
          ...forbidden,
        }).success,
      ).toBe(false);
    }
  });

  it("validates UpdateBookRequestSchema strictly", () => {
    expect(
      UpdateBookRequestSchema.safeParse({
        title: "Updated",
        status: "finished",
        description: null,
      }).success,
    ).toBe(true);
    expect(UpdateBookRequestSchema.safeParse({ ownerId: VALID_UUID }).success).toBe(false);
    expect(UpdateBookRequestSchema.safeParse({ contentFingerprint: VALID_SHA256 }).success).toBe(
      false,
    );
  });

  it("validates BookListQuerySchema with coerced limit bounds", () => {
    const parsed = BookListQuerySchema.parse({
      status: "reading",
      format: "epub",
      collectionId: VALID_COLLECTION_UUID,
      limit: "25",
    });
    expect(parsed.limit).toBe(25);
    expect(BookListQuerySchema.parse({}).limit).toBe(20);
    expect(BookListQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
    expect(BookListQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(BookListQuerySchema.safeParse({ unknown: "x" }).success).toBe(false);
  });
});

describe("BookPreferencesSchema and UpdateBookPreferencesRequestSchema", () => {
  it("accepts bounded preferences and envelope", () => {
    const prefs = {
      bookId: VALID_BOOK_UUID,
      format: "epub" as const,
      layout: "paginated" as const,
      fontFamily: "Georgia, serif",
      fontSize: 18,
      lineHeight: 1.6,
      margin: 24,
      theme: "sepia" as const,
      updatedAt: VALID_TIMESTAMP,
    };
    expect(BookPreferencesSchema.safeParse(prefs).success).toBe(true);
    expect(
      BookPreferencesEnvelopeSchema.safeParse({
        data: prefs,
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });

  it("rejects out-of-bounds fontSize, lineHeight, margin, and unknown fields", () => {
    expect(UpdateBookPreferencesRequestSchema.safeParse({ fontSize: 4 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ fontSize: 90 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ lineHeight: 0.5 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ lineHeight: 4 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ margin: -1 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ margin: 200 }).success).toBe(false);
    expect(UpdateBookPreferencesRequestSchema.safeParse({ ownerId: VALID_UUID }).success).toBe(
      false,
    );
  });
});

describe("Collection schemas and envelopes", () => {
  it("validates CollectionSchema, CRUD requests, membership, and envelopes", () => {
    const collection = makeValidCollection();
    expect(CollectionSchema.safeParse(collection).success).toBe(true);
    expect(
      CollectionEnvelopeSchema.safeParse({
        data: collection,
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
    expect(
      CollectionListEnvelopeSchema.safeParse({
        data: [collection],
        meta: { requestId: VALID_UUID, nextCursor: null },
      }).success,
    ).toBe(true);

    expect(
      CreateCollectionRequestSchema.safeParse({
        name: "Sci-Fi",
        description: "Classics",
      }).success,
    ).toBe(true);
    expect(
      CreateCollectionRequestSchema.safeParse({
        name: "Sci-Fi",
        ownerId: VALID_UUID,
      }).success,
    ).toBe(false);

    expect(
      UpdateCollectionRequestSchema.safeParse({
        name: "Science Fiction",
        description: null,
      }).success,
    ).toBe(true);
    expect(UpdateCollectionRequestSchema.safeParse({ _id: "123" }).success).toBe(false);

    const membership = {
      collectionId: VALID_COLLECTION_UUID,
      bookId: VALID_BOOK_UUID,
      addedAt: VALID_TIMESTAMP,
    };
    expect(CollectionMembershipSchema.safeParse(membership).success).toBe(true);
    expect(
      CollectionMembershipEnvelopeSchema.safeParse({
        data: membership,
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });
});

describe("TextQuoteAnchorSchema and NormalizedRectSchema", () => {
  it("validates text quote anchors", () => {
    expect(TextQuoteAnchorSchema.safeParse({ exact: "To be or not to be" }).success).toBe(true);
    expect(
      TextQuoteAnchorSchema.safeParse({
        exact: "not to be",
        prefix: "To be or ",
        suffix: ", that is",
      }).success,
    ).toBe(true);
    expect(TextQuoteAnchorSchema.safeParse({ exact: "" }).success).toBe(false);
  });

  it("enforces 0..1 bounds on NormalizedRectSchema", () => {
    expect(NormalizedRectSchema.safeParse({ x: 0, y: 0.25, width: 0.5, height: 0.1 }).success).toBe(
      true,
    );
    expect(
      NormalizedRectSchema.safeParse({ x: -0.01, y: 0, width: 0.5, height: 0.1 }).success,
    ).toBe(false);
    expect(NormalizedRectSchema.safeParse({ x: 0, y: 1.01, width: 0.5, height: 0.1 }).success).toBe(
      false,
    );
    expect(NormalizedRectSchema.safeParse({ x: 0, y: 0, width: 1.2, height: 0.1 }).success).toBe(
      false,
    );
    expect(NormalizedRectSchema.safeParse({ x: 0, y: 0, width: 0.5, height: -0.1 }).success).toBe(
      false,
    );
  });
});

describe("ReaderAnchorSchema discriminated union", () => {
  it("validates epub anchors with optional cfi, href, progression, cssSelector, textQuote", () => {
    expect(EpubAnchorSchema.safeParse({ kind: "epub", cfi: "/6/4!/4/2/1:0" }).success).toBe(true);
    expect(
      ReaderAnchorSchema.safeParse({
        kind: "epub",
        href: "Text/chapter1.xhtml",
        progression: 0.42,
        cssSelector: "p:nth-of-type(3)",
        textQuote: { exact: "Hello world" },
      }).success,
    ).toBe(true);
    expect(EpubAnchorSchema.safeParse({ kind: "epub", progression: 1.5 }).success).toBe(false);
  });

  it("validates pdf anchors with page and optional normalized rects", () => {
    expect(
      PdfAnchorSchema.safeParse({
        kind: "pdf",
        page: 1,
        rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.05 }],
      }).success,
    ).toBe(true);
    expect(PdfAnchorSchema.safeParse({ kind: "pdf", page: 0 }).success).toBe(false);
    expect(
      PdfAnchorSchema.safeParse({
        kind: "pdf",
        page: 2,
        rects: [{ x: 0, y: 0, width: 2, height: 0.1 }],
      }).success,
    ).toBe(false);
  });

  it("validates txt anchors with non-negative integer offset", () => {
    expect(
      TxtAnchorSchema.safeParse({
        kind: "txt",
        offset: 0,
        textQuote: { exact: "Chapter 1" },
      }).success,
    ).toBe(true);
    expect(TxtAnchorSchema.safeParse({ kind: "txt", offset: -1 }).success).toBe(false);
    expect(TxtAnchorSchema.safeParse({ kind: "txt", offset: 1.5 }).success).toBe(false);
  });

  it("validates html anchors with selector and optional textQuote", () => {
    expect(
      HtmlAnchorSchema.safeParse({
        kind: "html",
        selector: "article > p:nth-child(2)",
        textQuote: { exact: "Excerpt" },
      }).success,
    ).toBe(true);
    expect(HtmlAnchorSchema.safeParse({ kind: "html", selector: "" }).success).toBe(false);
  });

  it("rejects mismatched fields across discriminants", () => {
    expect(
      ReaderAnchorSchema.safeParse({
        kind: "epub",
        page: 3,
      }).success,
    ).toBe(false);
    expect(
      ReaderAnchorSchema.safeParse({
        kind: "docx",
        page: 1,
      }).success,
    ).toBe(false);
  });
});

describe("ReadingProgressSchema and UpsertReadingProgressRequestSchema", () => {
  it("validates progress record and envelope", () => {
    const record = {
      bookId: VALID_BOOK_UUID,
      format: "pdf" as const,
      progress: 0.5,
      anchor: { kind: "pdf" as const, page: 12 },
      sourceDeviceId: "device-abc",
      revision: 4,
      lastReadAt: VALID_TIMESTAMP,
      updatedAt: VALID_TIMESTAMP,
    };
    expect(ReadingProgressSchema.safeParse(record).success).toBe(true);
    expect(
      ReadingProgressEnvelopeSchema.safeParse({
        data: record,
        meta: { requestId: VALID_UUID },
      }).success,
    ).toBe(true);
  });

  it("validates UpsertReadingProgressRequestSchema strictly with progress 0..1", () => {
    expect(
      UpsertReadingProgressRequestSchema.safeParse({
        progress: 0,
        anchor: { kind: "txt", offset: 0 },
        sourceDeviceId: "device-1",
        revision: 1,
        clientTimestamp: VALID_TIMESTAMP,
        operationId: VALID_UUID,
      }).success,
    ).toBe(true);
    expect(UpsertReadingProgressRequestSchema.safeParse({ progress: 1 }).success).toBe(true);
    expect(UpsertReadingProgressRequestSchema.safeParse({ progress: -0.01 }).success).toBe(false);
    expect(UpsertReadingProgressRequestSchema.safeParse({ progress: 1.01 }).success).toBe(false);
    expect(
      UpsertReadingProgressRequestSchema.safeParse({ progress: 0.5, ownerId: VALID_UUID }).success,
    ).toBe(false);
  });
});

describe("BookPreferences readingSpeed sync schema", () => {
  it("accepts valid readingSpeed snapshot, null reset, and rejects out-of-range WPM", () => {
    const validSpeed = {
      emaWpm: 268.4,
      recentWpms: [255, 265, 270],
      sampleCount: 3,
      globalBaselineWpm: 260,
      updatedAt: VALID_TIMESTAMP,
    };
    expect(UpdateBookPreferencesRequestSchema.safeParse({ readingSpeed: validSpeed }).success).toBe(
      true,
    );
    expect(UpdateBookPreferencesRequestSchema.safeParse({ readingSpeed: null }).success).toBe(true);
    expect(
      BookPreferencesSchema.safeParse({
        bookId: VALID_BOOK_UUID,
        format: "epub",
        readingSpeed: validSpeed,
        updatedAt: VALID_TIMESTAMP,
      }).success,
    ).toBe(true);
    expect(
      UpdateBookPreferencesRequestSchema.safeParse({
        readingSpeed: { ...validSpeed, emaWpm: 1200 },
      }).success,
    ).toBe(false);
    expect(
      UpdateBookPreferencesRequestSchema.safeParse({
        readingSpeed: { ...validSpeed, recentWpms: Array.from({ length: 21 }, () => 250) },
      }).success,
    ).toBe(false);
  });
});
