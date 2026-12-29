import { describe, expect, it, vi } from "vitest";
import {
  type DesktopFileStoreBridge,
  type DesktopStoreBookContent,
  type DesktopStoreBookSummary,
  createDesktopPersistentFileStore,
  getDesktopFileStoreBridge,
} from "./desktop-persistent-file-store.js";

function createFakeDesktopBridge(
  initial: Array<{
    summary: DesktopStoreBookSummary;
    content: DesktopStoreBookContent;
  }> = [],
): DesktopFileStoreBridge & {
  readonly readBookMock: ReturnType<typeof vi.fn>;
  readonly importBookBytesMock: ReturnType<typeof vi.fn>;
  readonly deleteBookMock: ReturnType<typeof vi.fn>;
  readonly listBooksMock: ReturnType<typeof vi.fn>;
} {
  const entries = new Map<
    string,
    { summary: DesktopStoreBookSummary; content: DesktopStoreBookContent }
  >(initial.map((entry) => [entry.summary.bookId, entry]));

  const listBooksMock = vi.fn(async () => ({
    ok: true as const,
    data: Array.from(entries.values(), (entry) => entry.summary),
  }));

  const importBookBytesMock = vi.fn(
    async (request: {
      readonly bookId?: string;
      readonly originalFilename: string;
      readonly contentBase64: string;
    }) => {
      const bookId = request.bookId ?? "generated-id";
      const lower = request.originalFilename.toLowerCase();
      const format: DesktopStoreBookSummary["format"] = lower.endsWith(".pdf")
        ? "pdf"
        : lower.endsWith(".epub")
          ? "epub"
          : lower.endsWith(".html")
            ? "html"
            : "txt";
      const decoded = atob(request.contentBase64);
      const summary: DesktopStoreBookSummary = {
        bookId,
        originalFilename: request.originalFilename,
        format,
        sizeBytes: decoded.length,
        importedAt: "2026-12-29T12:00:00.000Z",
      };
      const content: DesktopStoreBookContent =
        format === "txt" || format === "html"
          ? {
              bookId,
              originalFilename: request.originalFilename,
              format,
              encoding: "utf8",
              content: decoded,
            }
          : {
              bookId,
              originalFilename: request.originalFilename,
              format,
              encoding: "base64",
              content: request.contentBase64,
              contentBase64: request.contentBase64,
            };
      entries.set(bookId, { summary, content });
      return { ok: true as const, data: summary };
    },
  );

  const readBookMock = vi.fn(async (request: { readonly bookId: string }) => {
    const entry = entries.get(request.bookId);
    if (!entry) {
      return {
        ok: false as const,
        error: { code: "NOT_FOUND", message: "Book not found" },
      };
    }
    return { ok: true as const, data: entry.content };
  });

  const deleteBookMock = vi.fn(async (request: { readonly bookId: string }) => {
    const existed = entries.delete(request.bookId);
    return { ok: true as const, data: { deleted: existed } };
  });

  return {
    listBooks: listBooksMock,
    importBookBytes: importBookBytesMock,
    readBook: readBookMock,
    deleteBook: deleteBookMock,
    listBooksMock,
    importBookBytesMock,
    readBookMock,
    deleteBookMock,
  };
}

describe("getDesktopFileStoreBridge", () => {
  it("returns null when lectorDesktop is missing or incomplete", () => {
    expect(getDesktopFileStoreBridge({})).toBeNull();
    expect(getDesktopFileStoreBridge(null)).toBeNull();
    expect(getDesktopFileStoreBridge({ lectorDesktop: null })).toBeNull();
    expect(
      getDesktopFileStoreBridge({
        lectorDesktop: {
          listBooks: async () => ({ ok: true, data: [] }),
          importBookBytes: async () => ({ ok: true, data: {} }),
          readBook: async () => ({ ok: true, data: {} }),
        },
      }),
    ).toBeNull();
  });

  it("returns bridge when all four methods are present", () => {
    const bridge = createFakeDesktopBridge();
    expect(getDesktopFileStoreBridge({ lectorDesktop: bridge })).toBe(bridge);
  });
});

describe("createDesktopPersistentFileStore", () => {
  it("round-trips TXT (UTF-8) via saveFile, getFileAsync, and clearCachedFile", async () => {
    const bridge = createFakeDesktopBridge();
    const store = createDesktopPersistentFileStore(bridge, {
      now: () => "2026-12-29T12:00:00.000Z",
    });

    const txtFile = new File(["Hello Lector desktop!"], "notes.txt", {
      type: "text/plain",
    });
    const meta = await store.saveFile("book-txt-1", txtFile);

    expect(meta.publicId).toBe("book-txt-1");
    expect(meta.status).toBe("downloaded");
    expect(meta.fileName).toBe("notes.txt");
    expect(meta.sizeBytes).toBe(txtFile.size);
    expect(bridge.importBookBytesMock).toHaveBeenCalledWith(
      expect.objectContaining({
        bookId: "book-txt-1",
        originalFilename: "notes.txt",
      }),
    );

    // Clear in-memory cache so getFileAsync must read from bridge.
    const freshStore = createDesktopPersistentFileStore(bridge);
    const loaded = await freshStore.getFileAsync("book-txt-1");
    expect(loaded).toBeDefined();
    expect(loaded?.name).toBe("notes.txt");
    expect(await loaded?.text()).toBe("Hello Lector desktop!");
    expect(bridge.readBookMock).toHaveBeenCalledTimes(1);

    // Second read hits memory cache.
    const cached = await freshStore.getFileAsync("book-txt-1");
    expect(cached).toBe(loaded);
    expect(bridge.readBookMock).toHaveBeenCalledTimes(1);

    // clearCachedFile awaits bridge.deleteBook.
    await freshStore.clearCachedFile("book-txt-1");
    expect(bridge.deleteBookMock).toHaveBeenCalledWith({ bookId: "book-txt-1" });
    expect(await freshStore.getFileAsync("book-txt-1")).toBeUndefined();
  });

  it("round-trips PDF (base64 binary) accurately", async () => {
    const bridge = createFakeDesktopBridge();
    const store = createDesktopPersistentFileStore(bridge);
    const pdfBytes = new TextEncoder().encode("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n");
    const pdfFile = new File([pdfBytes], "sample.pdf", { type: "application/pdf" });

    await store.saveFile("book-pdf-1", pdfFile);

    const freshStore = createDesktopPersistentFileStore(bridge);
    const loaded = await freshStore.getFileAsync("book-pdf-1");
    expect(loaded).toBeDefined();
    if (!loaded) {
      throw new Error("Expected PDF file to load");
    }
    expect(loaded.name).toBe("sample.pdf");
    expect(loaded.type).toBe("application/pdf");
    expect(new Uint8Array(await loaded.arrayBuffer())).toEqual(pdfBytes);
  });

  it("returns undefined for missing books and deletes via sync delete()", async () => {
    const bridge = createFakeDesktopBridge();
    const store = createDesktopPersistentFileStore(bridge);

    expect(await store.getFileAsync("does-not-exist")).toBeUndefined();

    const txtFile = new File(["temp"], "temp.txt", { type: "text/plain" });
    await store.saveFile("book-del", txtFile);
    expect(store.has("book-del")).toBe(true);

    expect(store.delete("book-del")).toBe(true);
    expect(store.has("book-del")).toBe(false);
    expect(bridge.deleteBookMock).toHaveBeenCalledWith({ bookId: "book-del" });
  });

  it("maps listBinaryMeta, getBinaryMeta, getStorageQuota, and requestPersistentStorage", async () => {
    const bridge = createFakeDesktopBridge([
      {
        summary: {
          bookId: "b1",
          originalFilename: "one.txt",
          format: "txt",
          sizeBytes: 120,
          importedAt: "2026-12-28T00:00:00.000Z",
        },
        content: {
          bookId: "b1",
          originalFilename: "one.txt",
          format: "txt",
          encoding: "utf8",
          content: "a".repeat(120),
        },
      },
      {
        summary: {
          bookId: "b2",
          originalFilename: "two.pdf",
          format: "pdf",
          sizeBytes: 380,
          importedAt: "2026-12-29T00:00:00.000Z",
        },
        content: {
          bookId: "b2",
          originalFilename: "two.pdf",
          format: "pdf",
          encoding: "base64",
          content: "",
          contentBase64: "",
        },
      },
    ]);
    const store = createDesktopPersistentFileStore(bridge);

    const metas = await store.listBinaryMeta();
    expect(metas).toEqual([
      {
        publicId: "b1",
        status: "downloaded",
        sizeBytes: 120,
        fileName: "one.txt",
        contentType: "text/plain;charset=utf-8",
        verifiedAt: "2026-12-28T00:00:00.000Z",
        lastOpenedAt: "2026-12-28T00:00:00.000Z",
        updatedAt: "2026-12-28T00:00:00.000Z",
      },
      {
        publicId: "b2",
        status: "downloaded",
        sizeBytes: 380,
        fileName: "two.pdf",
        contentType: "application/pdf",
        verifiedAt: "2026-12-29T00:00:00.000Z",
        lastOpenedAt: "2026-12-29T00:00:00.000Z",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    ]);

    expect(await store.getBinaryMeta("b2")).toEqual(metas[1]);
    expect(await store.getBinaryMeta("missing")).toBeNull();
    expect(await store.getStorageQuota()).toEqual({
      supported: true,
      quota: null,
      usage: 500,
      available: null,
      lowStorage: false,
    });
    expect(await store.requestPersistentStorage()).toBe(true);
  });
});
