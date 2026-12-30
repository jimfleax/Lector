import { describe, expect, it } from "vitest";
import {
  type AllKnownBookFormat,
  type BookCover,
  type BookPreferencesRecord,
  type BookRecord,
  type BookSource,
  type BookSourceKind,
  type CollectionMembershipRecord,
  type CollectionRecord,
  type EpubLayoutPreference,
  FORMAT_CAPABILITIES,
  FORMAT_TIERS,
  type FormatCapability,
  type FormatTier,
  isSupportedFormat,
  type ReadingProgressRecord,
  sanitizeOriginalFilename,
  shouldAdvanceProgress,
  validateBookTitle,
} from "./index.js";

function makeProgress(overrides: Partial<ReadingProgressRecord> = {}): ReadingProgressRecord {
  const now = new Date("2026-12-27T10:00:00.000Z");
  return {
    ownerId: "11111111-1111-4111-8111-111111111111",
    bookId: "22222222-2222-4222-8222-222222222222",
    format: "epub",
    progress: 0.25,
    lastReadAt: now,
    revision: 1,
    updatedAt: now,
    schemaVersion: 1,
    ...overrides,
  };
}

describe("library domain types", () => {
  it("supports book, source, cover, preferences, collection, membership, and progress records", () => {
    const now = new Date("2026-12-27T10:00:00.000Z");
    const sourceKinds: readonly BookSourceKind[] = ["google_drive", "desktop_local", "web_upload"];
    const source: BookSource = {
      kind: sourceKinds[2] ?? "web_upload",
      importedAt: now,
      deviceId: undefined,
      driveFileId: undefined,
      driveRevisionId: undefined,
      isLectorManaged: undefined,
    };
    const cover: BookCover = {
      source: "embedded",
      driveFileId: undefined,
    };
    const book: BookRecord = {
      publicId: "22222222-2222-4222-8222-222222222222",
      ownerId: "11111111-1111-4111-8111-111111111111",
      title: "Dune",
      authors: ["Frank Herbert"],
      description: undefined,
      language: "en",
      format: "epub",
      originalFileName: "dune.epub",
      fileSizeBytes: 1024,
      contentFingerprint: "a".repeat(64),
      cover,
      sources: [source],
      status: "reading",
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };
    const layout: EpubLayoutPreference = "paginated";
    const prefs: BookPreferencesRecord = {
      ownerId: book.ownerId,
      bookId: book.publicId,
      format: "epub",
      epubLayout: layout,
      fontFamily: undefined,
      fontSize: 18,
      lineHeight: 1.5,
      margins: 24,
      theme: "dark",
      pdfZoom: undefined,
      pdfPageFit: undefined,
      updatedAt: now,
    };
    const collection: CollectionRecord = {
      publicId: "33333333-3333-4333-8333-333333333333",
      ownerId: book.ownerId,
      name: "Sci-Fi",
      description: undefined,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };
    const membership: CollectionMembershipRecord = {
      ownerId: book.ownerId,
      collectionId: collection.publicId,
      bookId: book.publicId,
      order: 0,
      addedAt: now,
    };
    const progress = makeProgress({
      location: { kind: "epub", href: "chapter1.xhtml" },
      sourceDeviceId: undefined,
    });

    expect(book.sources).toHaveLength(1);
    expect(prefs.epubLayout).toBe("paginated");
    expect(membership.collectionId).toBe(collection.publicId);
    expect(progress.progress).toBe(0.25);
  });
});

describe("FORMAT_TIERS and FORMAT_CAPABILITIES", () => {
  it("marks only epub, pdf, txt, and html as supported", () => {
    const allFormats: readonly AllKnownBookFormat[] = [
      "epub",
      "pdf",
      "txt",
      "html",
      "docx",
      "rtf",
      "fb2",
      "mobi",
      "azw3",
      "cbz",
    ];
    const supportedFormats = allFormats.filter((fmt) => FORMAT_TIERS[fmt] === "supported");
    const upcomingFormats = allFormats.filter((fmt) => FORMAT_TIERS[fmt] === "upcoming");
    const deferredFormats = allFormats.filter((fmt) => FORMAT_TIERS[fmt] === "deferred");

    expect(supportedFormats).toEqual(["epub", "pdf", "txt", "html"]);
    expect(upcomingFormats).toEqual(["docx", "rtf", "fb2", "mobi", "azw3"]);
    expect(deferredFormats).toEqual(["cbz"]);

    const tiers: readonly FormatTier[] = ["supported", "upcoming", "deferred"];
    expect(tiers).toHaveLength(3);
  });

  it("exposes accurate ADR 0011 runtime capabilities per supported format", () => {
    const epub: FormatCapability = FORMAT_CAPABILITIES.epub;
    const pdf: FormatCapability = FORMAT_CAPABILITIES.pdf;
    const txt: FormatCapability = FORMAT_CAPABILITIES.txt;
    const html: FormatCapability = FORMAT_CAPABILITIES.html;

    expect(epub).toEqual({
      format: "epub",
      tier: "supported",
      reflowable: true,
      pagination: true,
      fontAdjustment: true,
      themeAdjustment: true,
      textSelection: true,
      zoom: false,
      toc: true,
    });
    expect(pdf).toEqual({
      format: "pdf",
      tier: "supported",
      reflowable: false,
      pagination: true,
      fontAdjustment: false,
      themeAdjustment: true,
      textSelection: true,
      zoom: true,
      toc: true,
    });
    expect(txt).toEqual({
      format: "txt",
      tier: "supported",
      reflowable: true,
      pagination: false,
      fontAdjustment: true,
      themeAdjustment: true,
      textSelection: true,
      zoom: false,
      toc: false,
    });
    expect(html).toEqual({
      format: "html",
      tier: "supported",
      reflowable: true,
      pagination: false,
      fontAdjustment: true,
      themeAdjustment: true,
      textSelection: true,
      zoom: false,
      toc: false,
    });
    expect(FORMAT_CAPABILITIES.cbz.tier).toBe("deferred");
    expect(FORMAT_CAPABILITIES.docx.tier).toBe("upcoming");
    expect(FORMAT_CAPABILITIES.docx.textSelection).toBe(false);
  });
});

describe("isSupportedFormat", () => {
  it("returns true only for supported formats", () => {
    expect(isSupportedFormat("epub")).toBe(true);
    expect(isSupportedFormat("pdf")).toBe(true);
    expect(isSupportedFormat("txt")).toBe(true);
    expect(isSupportedFormat("html")).toBe(true);

    expect(isSupportedFormat("docx")).toBe(false);
    expect(isSupportedFormat("rtf")).toBe(false);
    expect(isSupportedFormat("fb2")).toBe(false);
    expect(isSupportedFormat("mobi")).toBe(false);
    expect(isSupportedFormat("azw3")).toBe(false);
    expect(isSupportedFormat("cbz")).toBe(false);
    expect(isSupportedFormat("exe")).toBe(false);
    expect(isSupportedFormat("EPUB")).toBe(false);
  });
});

describe("validateBookTitle", () => {
  it("accepts and trims valid titles", () => {
    expect(validateBookTitle("  The Left Hand of Darkness  ")).toEqual({
      ok: true,
      value: "The Left Hand of Darkness",
    });
  });

  it("rejects empty or whitespace-only titles", () => {
    expect(validateBookTitle("").ok).toBe(false);
    expect(validateBookTitle("   \t\n  ").ok).toBe(false);
  });

  it("rejects titles containing control characters", () => {
    expect(validateBookTitle("Bad\u0000Title").ok).toBe(false);
    expect(validateBookTitle("Bad\u0007Title").ok).toBe(false);
    expect(validateBookTitle("Bad\nTitle").ok).toBe(false);
  });

  it("rejects titles exceeding maximum length", () => {
    expect(validateBookTitle("a".repeat(500)).ok).toBe(true);
    expect(validateBookTitle("a".repeat(501)).ok).toBe(false);
  });
});

describe("sanitizeOriginalFilename", () => {
  it("strips POSIX and Windows directory prefixes", () => {
    expect(sanitizeOriginalFilename("/Users/alice/books/dune.epub")).toBe("dune.epub");
    expect(sanitizeOriginalFilename("C:\\Users\\alice\\Books\\guide.pdf")).toBe("guide.pdf");
    expect(sanitizeOriginalFilename("folder/sub/notes.txt")).toBe("notes.txt");
  });

  it("blocks path traversal segments", () => {
    expect(sanitizeOriginalFilename("../secret.epub")).toBeNull();
    expect(sanitizeOriginalFilename("books/../../secret.pdf")).toBeNull();
    expect(sanitizeOriginalFilename("C:\\books\\..\\secret.txt")).toBeNull();
    expect(sanitizeOriginalFilename("..")).toBeNull();
  });

  it("blocks null bytes and ASCII control characters", () => {
    expect(sanitizeOriginalFilename("book\u0000.epub")).toBeNull();
    expect(sanitizeOriginalFilename("dir/\u0000book.epub")).toBeNull();
    expect(sanitizeOriginalFilename("book\n.txt")).toBeNull();
    expect(sanitizeOriginalFilename("book\u007f.html")).toBeNull();
  });

  it("blocks empty, whitespace-only, or current-directory names", () => {
    expect(sanitizeOriginalFilename("")).toBeNull();
    expect(sanitizeOriginalFilename("   ")).toBeNull();
    expect(sanitizeOriginalFilename(".")).toBeNull();
    expect(sanitizeOriginalFilename("/path/to/")).toBeNull();
  });

  it("bounds filename length to 255 characters while preserving extension", () => {
    const longBase = "a".repeat(300);
    const result = sanitizeOriginalFilename(`${longBase}.epub`);
    expect(result).not.toBeNull();
    expect(result?.length).toBeLessThanOrEqual(255);
    expect(result?.endsWith(".epub")).toBe(true);
  });
});

describe("shouldAdvanceProgress", () => {
  const t1 = new Date("2026-12-27T10:00:00.000Z");
  const t2 = new Date("2026-12-27T10:00:05.000Z");
  const futureClientClock = new Date("2099-01-01T00:00:00.000Z");

  it("advances when no existing progress record exists and inputs are valid", () => {
    expect(shouldAdvanceProgress(null, { revision: 0, lastReadAt: t1 }, t1)).toBe(true);
    expect(shouldAdvanceProgress(undefined, { revision: 1, lastReadAt: t1 }, t1)).toBe(true);
  });

  it("rejects invalid serverNow or invalid incoming revision", () => {
    expect(shouldAdvanceProgress(null, { revision: 1, lastReadAt: t1 }, new Date(Number.NaN))).toBe(
      false,
    );
    expect(shouldAdvanceProgress(null, { revision: -1, lastReadAt: t1 }, t1)).toBe(false);
    expect(shouldAdvanceProgress(null, { revision: 1.5, lastReadAt: t1 }, t1)).toBe(false);
  });

  it("advances when serverNow is later and revision is greater or equal", () => {
    const existing = makeProgress({ revision: 2, updatedAt: t1 });
    expect(shouldAdvanceProgress(existing, { revision: 2, lastReadAt: t1 }, t2)).toBe(true);
    expect(shouldAdvanceProgress(existing, { revision: 3, lastReadAt: t1 }, t2)).toBe(true);
  });

  it("uses monotonic revision tie-breaker when serverNow equals existing.updatedAt", () => {
    const existing = makeProgress({ revision: 2, updatedAt: t1 });
    expect(shouldAdvanceProgress(existing, { revision: 3, lastReadAt: t1 }, t1)).toBe(true);
    expect(shouldAdvanceProgress(existing, { revision: 2, lastReadAt: t1 }, t1)).toBe(false);
    expect(shouldAdvanceProgress(existing, { revision: 1, lastReadAt: t1 }, t1)).toBe(false);
  });

  it("rejects stale revisions even when serverNow is later or client clock is in the future", () => {
    const existing = makeProgress({ revision: 5, updatedAt: t1 });
    expect(
      shouldAdvanceProgress(existing, { revision: 4, lastReadAt: futureClientClock }, t2),
    ).toBe(false);
  });

  it("rejects regression when serverNow is earlier than existing.updatedAt", () => {
    const existing = makeProgress({ revision: 2, updatedAt: t2 });
    expect(
      shouldAdvanceProgress(existing, { revision: 3, lastReadAt: futureClientClock }, t1),
    ).toBe(false);
  });
});
