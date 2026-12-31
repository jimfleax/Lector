import type { BookRecord, Collection, ReadingProgress } from "@lector/contracts";
import { ImportValidationError } from "@lector/reader-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../components/ui/tooltip.js";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { LibraryView } from "./LibraryView.js";
import { LibraryApiError, createLibraryApiClient } from "./api.js";
import { createSessionFileStore } from "./session-file-store.js";
import {
  DuplicateImportError,
  buildCreateBookPayload,
  buildFingerprintIndex,
  deriveTitleFromFileName,
  runBookImportPipeline,
  toSafeImportErrorMessage,
} from "./useLibrary.js";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(
    createElement(TooltipProvider, null, createElement(ContextMenuProvider, null, node)),
  );
}

const REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const BOOK_ID = "44444444-4444-4444-8444-444444444444";
const COLLECTION_ID = "55555555-5555-4555-8555-555555555555";
const ISO_NOW = "2026-12-27T09:00:00.000Z";
const SHA256_SAMPLE = "a".repeat(64);

function makeBook(overrides: Partial<BookRecord> = {}): BookRecord {
  return {
    publicId: BOOK_ID,
    title: "Gitanjali",
    authors: ["Rabindranath Tagore"],
    format: "txt",
    originalFileName: "gitanjali.txt",
    fileSizeBytes: 1200,
    contentFingerprint: SHA256_SAMPLE,
    sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
    status: "want_to_read",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function makeCollection(overrides: Partial<Collection> = {}): Collection {
  return {
    publicId: COLLECTION_ID,
    name: "Poetry",
    bookCount: 1,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("createLibraryApiClient", () => {
  it("sends credentials include and X-CSRF-Token on book mutations and parses Zod envelopes", async () => {
    const book = makeBook();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ data: [book], meta: { requestId: REQUEST_ID, nextCursor: null } }),
      )
      .mockResolvedValueOnce(jsonResponse({ data: book, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(jsonResponse({ data: book, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const client = createLibraryApiClient({
      baseUrl: "/api/v1/",
      fetchFn,
      getCookie: () => "lector_csrf=csrf-token-abc",
    });

    const list = await client.listBooks({ format: "txt", limit: 10 });
    expect(list.items).toEqual([book]);
    expect(list.nextCursor).toBeNull();
    expect(fetchFn.mock.calls[0]?.[0]).toBe("/api/v1/books?format=txt&limit=10");
    expect(fetchFn.mock.calls[0]?.[1]?.credentials).toBe("include");

    const created = await client.createBook({
      title: "Gitanjali",
      authors: ["Rabindranath Tagore"],
      format: "txt",
      sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
      status: "want_to_read",
    });
    expect(created.publicId).toBe(BOOK_ID);
    const createInit = fetchFn.mock.calls[1]?.[1];
    expect(createInit?.method).toBe("POST");
    expect(createInit?.credentials).toBe("include");
    expect(new Headers(createInit?.headers).get("X-CSRF-Token")).toBe("csrf-token-abc");

    await client.updateBook(BOOK_ID, { status: "reading" });
    const updateInit = fetchFn.mock.calls[2]?.[1];
    expect(updateInit?.method).toBe("PATCH");
    expect(new Headers(updateInit?.headers).get("X-CSRF-Token")).toBe("csrf-token-abc");

    await client.deleteBook(BOOK_ID);
    const deleteInit = fetchFn.mock.calls[3]?.[1];
    expect(deleteInit?.method).toBe("DELETE");
    expect(new Headers(deleteInit?.headers).get("X-CSRF-Token")).toBe("csrf-token-abc");
  });

  it("sends X-CSRF-Token from __Host-lector_csrf cookie on createBook", async () => {
    const book = makeBook();
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ data: book, meta: { requestId: REQUEST_ID } }));

    const client = createLibraryApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "__Host-lector_csrf=secure-lib-csrf",
    });

    await client.createBook({
      title: "Gitanjali",
      authors: ["Rabindranath Tagore"],
      format: "txt",
      sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
      status: "want_to_read",
    });
    const createInit = fetchFn.mock.calls[0]?.[1];
    expect(createInit?.method).toBe("POST");
    expect(new Headers(createInit?.headers).get("X-CSRF-Token")).toBe("secure-lib-csrf");
  });

  it("handles collections CRUD, membership, book preferences, and progress GET/PUT", async () => {
    const col = makeCollection();
    const progress: ReadingProgress = {
      bookId: BOOK_ID,
      format: "txt",
      progress: 0.42,
      anchor: { kind: "txt", offset: 120 },
      revision: 1,
      lastReadAt: ISO_NOW,
      updatedAt: ISO_NOW,
    };

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ data: col, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: { collectionId: COLLECTION_ID, bookId: BOOK_ID, addedAt: ISO_NOW },
          meta: { requestId: REQUEST_ID },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(jsonResponse({ data: progress, meta: { requestId: REQUEST_ID } }))
      .mockResolvedValueOnce(
        jsonResponse({
          data: { bookId: BOOK_ID, format: "txt", fontSize: 18, updatedAt: ISO_NOW },
          meta: { requestId: REQUEST_ID },
        }),
      );

    const client = createLibraryApiClient({
      baseUrl: "/api/v1",
      fetchFn,
      getCookie: () => "csrf-123",
    });

    expect((await client.createCollection({ name: "Poetry" })).publicId).toBe(COLLECTION_ID);
    expect((await client.addBookToCollection(COLLECTION_ID, BOOK_ID)).bookId).toBe(BOOK_ID);
    const addMembershipInit = fetchFn.mock.calls[1]?.[1];
    expect(addMembershipInit?.method).toBe("PUT");
    expect(new Headers(addMembershipInit?.headers).get("X-CSRF-Token")).toBe("csrf-123");
    expect(await client.getProgress(BOOK_ID)).toBeNull();
    expect((await client.upsertProgress(BOOK_ID, { progress: 0.42 })).progress).toBe(0.42);
    expect((await client.updateBookPreferences(BOOK_ID, { fontSize: 18 })).fontSize).toBe(18);
  });

  it("rejects authority-spoofing fields before fetch and parses safe LibraryApiError", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: "CSRF_REJECTED",
            message: "Invalid CSRF token",
            requestId: REQUEST_ID,
          },
        },
        403,
      ),
    );
    const client = createLibraryApiClient({ baseUrl: "/api/v1", fetchFn });

    const spoofed = {
      title: "Bad",
      format: "txt",
      ownerId: "attacker",
    } as unknown as Parameters<typeof client.createBook>[0];

    await expect(client.createBook(spoofed)).rejects.toThrow();
    expect(fetchFn).not.toHaveBeenCalled();

    let caught: unknown;
    try {
      await client.listBooks();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(LibraryApiError);
    expect((caught as LibraryApiError).code).toBe("CSRF_REJECTED");
  });
});

describe("createSessionFileStore", () => {
  it("stores, retrieves, deletes, and clears in-memory File references", () => {
    const store = createSessionFileStore();
    const file = new File(["hello"], "sample.txt", { type: "text/plain" });

    expect(store.size).toBe(0);
    expect(store.has(BOOK_ID)).toBe(false);

    store.set(BOOK_ID, file);
    expect(store.size).toBe(1);
    expect(store.has(BOOK_ID)).toBe(true);
    expect(store.get(BOOK_ID)).toBe(file);

    expect(store.delete(BOOK_ID)).toBe(true);
    expect(store.get(BOOK_ID)).toBeUndefined();

    store.set(BOOK_ID, file);
    store.clear();
    expect(store.size).toBe(0);
  });
});

describe("runBookImportPipeline & safe error surfacing", () => {
  it("validates a local TXT file, creates book via API with SHA-256 fingerprint, and stores file in session", async () => {
    const file = new File(["Song offerings by Tagore"], "my_song_offerings.txt", {
      type: "text/plain",
    });
    const book = makeBook({ title: "my song offerings" });
    const createBook = vi.fn().mockResolvedValueOnce(book);
    const api = { createBook } as unknown as ReturnType<typeof createLibraryApiClient>;
    const fileStore = createSessionFileStore();

    const result = await runBookImportPipeline(file, api, fileStore);

    expect(result.validated.format).toBe("txt");
    expect(result.validated.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);
    expect(createBook).toHaveBeenCalledTimes(1);
    expect(createBook.mock.calls[0]?.[0]).toMatchObject({
      title: "my song offerings",
      format: "txt",
      contentFingerprint: result.validated.contentFingerprint,
      sources: [expect.objectContaining({ kind: "web_upload" })],
    });
    expect(fileStore.get(book.publicId)).toBe(file);
  });

  it("rejects DRM, zip-bomb, magic mismatch, and bad encoding safely without calling API", async () => {
    const createBook = vi.fn();
    const api = { createBook } as unknown as ReturnType<typeof createLibraryApiClient>;
    const fileStore = createSessionFileStore();
    const dummy = new File(["x"], "bad.epub");

    for (const code of [
      "DRM_PROTECTED",
      "ZIP_BOMB_RATIO",
      "INVALID_MAGIC_BYTES",
      "INVALID_TEXT_ENCODING",
    ] as const) {
      const failValidator = vi
        .fn()
        .mockRejectedValueOnce(new ImportValidationError(code, `internal detail ${code}`));
      let caught: unknown;
      try {
        await runBookImportPipeline(dummy, api, fileStore, failValidator);
      } catch (err) {
        caught = err;
      }
      const message = toSafeImportErrorMessage(caught);
      expect(message.length).toBeGreaterThan(10);
      expect(message).not.toContain("internal detail");
    }

    expect(createBook).not.toHaveBeenCalled();
    expect(fileStore.size).toBe(0);
  });

  it("derives readable title and strict CreateBookRequest payload", () => {
    expect(deriveTitleFromFileName("the-home_and-the-world.epub")).toBe("the home and the world");
    expect(deriveTitleFromFileName(".txt")).toBe("Untitled Book");

    const payload = buildCreateBookPayload({
      format: "pdf",
      fileName: "notes.pdf",
      byteLength: 500,
      contentFingerprint: SHA256_SAMPLE,
    });
    expect(payload.format).toBe("pdf");
    expect(payload.contentFingerprint).toBe(SHA256_SAMPLE);
  });

  it("blocks duplicate file imports by SHA-256 hash before calling API or saving locally", async () => {
    const fileA = new File(["Identical ebook content"], "first.txt", { type: "text/plain" });
    const fileB = new File(["Identical ebook content"], "renamed_copy.txt", { type: "text/plain" });
    const existingBook = makeBook({ title: "First Book" });
    const createBook = vi.fn(async (payload) =>
      makeBook({
        title: payload.title,
        contentFingerprint: payload.contentFingerprint,
      }),
    );
    const api = { createBook } as unknown as ReturnType<typeof createLibraryApiClient>;
    const fileStore = createSessionFileStore();

    const first = await runBookImportPipeline(fileA, api, fileStore);
    expect(createBook).toHaveBeenCalledTimes(1);

    const index = buildFingerprintIndex([
      { ...existingBook, contentFingerprint: first.validated.contentFingerprint.toUpperCase() },
    ]);

    await expect(
      runBookImportPipeline(fileB, api, fileStore, undefined, { fingerprintIndex: index }),
    ).rejects.toBeInstanceOf(DuplicateImportError);
    expect(createBook).toHaveBeenCalledTimes(1);
    expect(fileStore.size).toBe(1);

    expect(toSafeImportErrorMessage(new DuplicateImportError(existingBook))).toContain(
      "already in your library",
    );
    expect(toSafeImportErrorMessage(new LibraryApiError(409, "CONFLICT", "dup"))).toBe(
      "This book is already in your library.",
    );
  });
});

describe("LibraryView", () => {
  it("renders books and safe error alert from externally supplied library state", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();
    const book = makeBook();

    const html = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        library: {
          books: [book],
          hasMoreBooks: false,
          collections: [makeCollection()],
          activeCollectionId: null,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: "DRM-protected or encrypted books cannot be imported in Lector.",
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => false,
        },
      }),
    );

    expect(html).toContain("Gitanjali");
    expect(html).toContain("Poetry");
    expect(html).toContain("File needed to open");
    expect(html).toContain("DRM-protected or encrypted books cannot be imported in Lector.");
  });

  it("shows Drive connectivity as an icon only without redundant filler badges", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();
    const driveBook = makeBook({
      publicId: BOOK_ID,
      title: "Gitanjali",
      fileSizeBytes: 2_400_000,
      status: "want_to_read",
      sources: [
        {
          kind: "google_drive",
          driveFileId: "drive-123",
          importedAt: ISO_NOW,
        },
      ],
    });

    const html = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        library: {
          books: [driveBook],
          hasMoreBooks: false,
          collections: [],
          activeCollectionId: null,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: null,
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => false,
        },
      }),
    );

    expect(html).toContain('aria-label="In Google Drive (cloud only)"');
    expect(html).not.toContain("In Drive");
    expect(html).not.toContain("Cloud only");
    expect(html).not.toContain("Saved offline");
    expect(html).not.toContain("Pinned offline");
    expect(html).not.toContain("want to read");
    expect(html).not.toContain("2.3 MB");
    expect(html).not.toContain("File needed to open");
  });

  it("hides redundant reading status badge when progress dots are already shown", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();
    const readingBook = makeBook({
      status: "reading",
      sources: [{ kind: "google_drive", driveFileId: "drive-456", importedAt: ISO_NOW }],
    });

    const html = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        bookProgressById: { [BOOK_ID]: 0.45 },
        library: {
          books: [readingBook],
          hasMoreBooks: false,
          collections: [],
          activeCollectionId: null,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: null,
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => true,
        },
      }),
    );

    expect(html).toContain('aria-label="In Google Drive"');
    expect(html).toContain("45%");
    expect(html).not.toContain("In Drive");
    expect(html).not.toContain("Pinned offline");
    expect(html).not.toContain(">reading<");
  });

  it("preserves accessibility contracts, Neo-Swiss shelf styling, BookPoster, and omits external images", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();
    const book = makeBook({ status: "reading", authors: ["Rabindranath Tagore"] });

    const html = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        library: {
          books: [book],
          hasMoreBooks: false,
          collections: [makeCollection()],
          activeCollectionId: COLLECTION_ID,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: null,
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => true,
        },
      }),
    );

    expect(html).toContain('aria-label="Library"');
    expect(html).toContain('aria-label="Collections"');
    expect(html).toContain('aria-label="Books"');
    expect(html).toMatch(
      /<label[^>]*for="([^"]+)"[^>]*>.*Import book.*<\/label><input[^>]*id="\1"/,
    );
    expect(html).toContain('placeholder="New collection"');
    expect(html).toContain('aria-label="Open Gitanjali"');
    expect(html).toContain('aria-label="Delete Gitanjali"');
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("lector-book-poster");
    expect(html).toContain("bg-[var(--surface-soft)]");
    expect(html).toContain("tabular-nums");
    expect(html).toContain("TXT");
    expect(html).toContain("Reading");
    expect(html).not.toContain("Pinned offline");
    expect(html).not.toContain("Saved offline");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("File needed to open");
    expect(html).not.toContain("border:1px solid #d4d4d8");
    expect(html).not.toContain("#991b1b");
    expect(html).not.toContain("#52525b");
  });

  it("renders DottedProgressBar when bookProgressById is supplied and calm empty state otherwise", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();
    const book = makeBook({ title: "Gitanjali", fileSizeBytes: 50_000 });

    const withProgressHtml = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        bookProgressById: { [BOOK_ID]: 0.6 },
        library: {
          books: [book],
          hasMoreBooks: false,
          collections: [],
          activeCollectionId: null,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: null,
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => true,
        },
      }),
    );

    expect(withProgressHtml).toContain('role="progressbar"');
    expect(withProgressHtml).toContain('aria-valuenow="60"');
    expect(withProgressHtml).toContain("60%");
    expect(withProgressHtml).not.toContain("All books");
    expect(withProgressHtml).not.toContain("49 KB");
    expect(withProgressHtml).not.toContain("Saved offline");
    expect(withProgressHtml).not.toContain("Pinned offline");
    expect(withProgressHtml).not.toContain("want to read");

    const emptyHtml = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        library: {
          books: [],
          hasMoreBooks: false,
          collections: [],
          activeCollectionId: null,
          activeBook: null,
          loading: false,
          busy: false,
          errorMessage: null,
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => false,
        },
      }),
    );

    expect(emptyHtml).toContain("No books yet.");
    expect(emptyHtml).not.toContain('aria-label="Books"');
  });

  it("renders accessible loading skeleton state and alert role on error", () => {
    const api = createLibraryApiClient({ baseUrl: "/api/v1" });
    const fileStore = createSessionFileStore();

    const loadingHtml = render(
      createElement(LibraryView, {
        api,
        fileStore,
        onOpenBook: () => {},
        library: {
          books: [],
          hasMoreBooks: false,
          collections: [],
          activeCollectionId: null,
          activeBook: null,
          loading: true,
          busy: false,
          errorMessage: "Unable to load",
          setActiveCollectionId: () => {},
          setActiveBook: () => {},
          upsertBook: () => {},
          clearError: () => {},
          refresh: async () => {},
          importFile: async () => null,
          deleteBook: async () => {},
          createCollection: async () => null,
          attachFileForBook: async () => false,
          hasSessionFile: () => false,
        },
      }),
    );

    expect(loadingHtml).toContain("Loading library…");
    expect(loadingHtml).toContain('data-slot="skeleton"');
    expect(loadingHtml).toContain('role="alert"');
    expect(loadingHtml).toContain("Unable to load");
  });
});
