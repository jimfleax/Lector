import type { DesktopLibraryBook } from "@lector/contracts";
import { describe, expect, it, vi } from "vitest";
import type { DesktopBookContent, LectorDesktopBridge } from "../desktop-bridge.js";
import {
  base64ToBytes,
  bytesToBase64,
  persistBookToDesktop,
  readBookFromDesktop,
} from "./desktop-file-store.js";

function makeBridge(overrides: Partial<LectorDesktopBridge> = {}): LectorDesktopBridge {
  return {
    isElectron: true,
    getAppInfo: vi.fn(),
    listBooks: vi.fn(),
    importBook: vi.fn(),
    readBook: vi.fn(),
    deleteBook: vi.fn(),
    getAuthStorageStatus: vi.fn(),
    startOAuth: vi.fn(),
    getSessionStatus: vi.fn(),
    signOut: vi.fn(),
    ...overrides,
  };
}

describe("desktop-file-store", () => {
  it("round-trips arbitrary bytes through base64", () => {
    const bytes = new Uint8Array([0, 1, 2, 127, 128, 254, 255, 80, 75, 3, 4]);
    const encoded = bytesToBase64(bytes);
    const decoded = base64ToBytes(encoded);
    expect(Array.from(decoded)).toEqual(Array.from(bytes));
  });

  it("handles empty bytes cleanly", () => {
    expect(bytesToBase64(new Uint8Array(0))).toBe("");
    expect(base64ToBytes("").byteLength).toBe(0);
  });

  it("round-trips UTF-8 multi-byte text through base64", () => {
    const text = "Gitanjali — गिताञ्जलि — 📚";
    const bytes = new TextEncoder().encode(text);
    const encoded = bytesToBase64(bytes);
    const decoded = new TextDecoder().decode(base64ToBytes(encoded));
    expect(decoded).toBe(text);
  });

  it("persists a book via bridge.importBookBytes with metadata", async () => {
    const saved: DesktopLibraryBook = {
      bookId: "bk_123",
      originalFilename: "poem.txt",
      format: "txt",
      sizeBytes: 11,
      sha256: "b".repeat(64),
      importedAt: "2026-12-29T10:00:00.000Z",
      title: "Poem",
      author: "Tagore",
    };
    const importBookBytes = vi.fn(async () => ({ ok: true as const, data: saved }));
    const bridge = makeBridge({ importBookBytes });
    const file = new File(["hello world"], "poem.txt", { type: "text/plain" });

    const result = await persistBookToDesktop(bridge, file, {
      title: "Poem",
      author: "Tagore",
    });

    expect(result).toEqual(saved);
    expect(importBookBytes).toHaveBeenCalledWith({
      originalFilename: "poem.txt",
      contentBase64: bytesToBase64(new TextEncoder().encode("hello world")),
      title: "Poem",
      author: "Tagore",
    });
  });

  it("throws when importBookBytes is unavailable or returns error", async () => {
    const file = new File(["x"], "x.txt", { type: "text/plain" });
    await expect(persistBookToDesktop(makeBridge(), file)).rejects.toThrow(
      /Saving books isn’t supported/i,
    );

    const bridge = makeBridge({
      importBookBytes: vi.fn(async () => ({
        ok: false as const,
        error: { code: "INVALID_FILE", message: "Bad file" },
      })),
    });
    await expect(persistBookToDesktop(bridge, file)).rejects.toThrow("Bad file");
  });

  it("reads UTF-8 txt and html books into File instances", async () => {
    const txtContent: DesktopBookContent = {
      bookId: "bk_txt",
      originalFilename: "note.txt",
      format: "txt",
      content: "Hello UTF-8 — नमस्ते",
      encoding: "utf8",
    };
    const htmlContent: DesktopBookContent = {
      bookId: "bk_html",
      originalFilename: "doc.html",
      format: "html",
      content: "<h1>Hi</h1>",
    };
    const bridge = makeBridge({
      readBook: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: txtContent })
        .mockResolvedValueOnce({ ok: true, data: htmlContent }),
    });

    const txtFile = await readBookFromDesktop(bridge, "bk_txt");
    expect(txtFile.name).toBe("note.txt");
    expect(txtFile.type).toBe("text/plain;charset=utf-8");
    expect(await txtFile.text()).toBe("Hello UTF-8 — नमस्ते");

    const htmlFile = await readBookFromDesktop(bridge, "bk_html");
    expect(htmlFile.name).toBe("doc.html");
    expect(htmlFile.type).toBe("text/html;charset=utf-8");
    expect(await htmlFile.text()).toBe("<h1>Hi</h1>");
  });

  it("reads base64 epub and pdf books into binary File instances", async () => {
    const raw = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0xff, 0x00, 0xaa]);
    const b64 = bytesToBase64(raw);
    const epubContent: DesktopBookContent = {
      bookId: "bk_epub",
      originalFilename: "book.epub",
      format: "epub",
      content: "",
      encoding: "base64",
      contentBase64: b64,
    };
    const pdfContent: DesktopBookContent = {
      bookId: "bk_pdf",
      originalFilename: "paper.pdf",
      format: "pdf",
      content: b64,
      encoding: "base64",
    };
    const bridge = makeBridge({
      readBook: vi
        .fn()
        .mockResolvedValueOnce({ ok: true, data: epubContent })
        .mockResolvedValueOnce({ ok: true, data: pdfContent }),
    });

    const epubFile = await readBookFromDesktop(bridge, "bk_epub");
    expect(epubFile.name).toBe("book.epub");
    expect(epubFile.type).toBe("application/epub+zip");
    expect(Array.from(new Uint8Array(await epubFile.arrayBuffer()))).toEqual(Array.from(raw));

    const pdfFile = await readBookFromDesktop(bridge, "bk_pdf");
    expect(pdfFile.name).toBe("paper.pdf");
    expect(pdfFile.type).toBe("application/pdf");
    expect(Array.from(new Uint8Array(await pdfFile.arrayBuffer()))).toEqual(Array.from(raw));
  });

  it("throws when readBook returns an error", async () => {
    const bridge = makeBridge({
      readBook: vi.fn(async () => ({
        ok: false as const,
        error: { code: "NOT_FOUND", message: "Book missing" },
      })),
    });
    await expect(readBookFromDesktop(bridge, "bk_missing")).rejects.toThrow("Book missing");
  });
});
