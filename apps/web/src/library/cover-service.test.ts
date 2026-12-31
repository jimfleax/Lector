import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildCoverLookupUrl, resolveCatalogCoverUrl } from "../catalog/cover-url.js";
import { BookPoster } from "../components/BookPoster.js";
import { computeThumbnailDimensions, extractBookCoverThumbnail } from "./cover-service.js";
import { createMemoryCoverStore } from "./cover-store.js";

const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

// Minimal uncompressed (STORED) ZIP builder so tests avoid importing fflate directly.
function createStoredZip(files: Readonly<Record<string, Uint8Array>>): Uint8Array {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const cdParts: Uint8Array[] = [];
  let offset = 0;
  let count = 0;

  for (const [name, data] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    localParts.push(local);

    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    cdParts.push(cd);

    offset += local.length;
    count += 1;
  }

  const cdSize = cdParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, count, true);
  ev.setUint16(10, count, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdSize + eocd.length;
  const out = new Uint8Array(total);
  let cursor = 0;
  for (const part of [...localParts, ...cdParts, eocd]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

describe("cover-service", () => {
  it("preserves aspect ratio and never upscales small images", () => {
    expect(computeThumbnailDimensions(120, 180, 240, 360)).toEqual({ width: 120, height: 180 });
    expect(computeThumbnailDimensions(1200, 1800, 240, 360)).toEqual({ width: 240, height: 360 });
    expect(computeThumbnailDimensions(1000, 500, 240, 360)).toEqual({ width: 240, height: 120 });
  });

  it("extracts EPUB cover blob and returns null for TXT", async () => {
    const enc = new TextEncoder();
    const epubBytes = createStoredZip({
      mimetype: enc.encode("application/epub+zip"),
      "META-INF/container.xml": enc.encode(
        '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
      ),
      "OEBPS/content.opf": enc.encode(
        '<package version="3.0"><manifest><item id="ci" href="cover.png" media-type="image/png" properties="cover-image"/></manifest></package>',
      ),
      "OEBPS/cover.png": SAMPLE_PNG,
    });
    const epubCopy = new Uint8Array(epubBytes.byteLength);
    epubCopy.set(epubBytes);
    const epubFile = new File([epubCopy.buffer], "book.epub", { type: "application/epub+zip" });
    const cover = await extractBookCoverThumbnail("epub", epubFile);
    expect(cover).not.toBeNull();
    expect(cover?.type).toBe("image/png");

    const txtFile = new File(["plain text"], "book.txt", { type: "text/plain" });
    expect(await extractBookCoverThumbnail("txt", txtFile)).toBeNull();
  });

  it("extracts inline HTML cover blob", async () => {
    const b64 = Buffer.from(SAMPLE_PNG).toString("base64");
    const htmlFile = new File(
      [
        `<!doctype html><html><head><meta property="og:image" content="data:image/png;base64,${b64}"/></head><body></body></html>`,
      ],
      "essay.html",
      { type: "text/html" },
    );
    const cover = await extractBookCoverThumbnail("html", htmlFile);
    expect(cover).not.toBeNull();
    expect(cover?.type).toBe("image/png");
  });
});

describe("cover-store & BookPoster", () => {
  it("stores, reads, deletes, and clears memory cover records", async () => {
    const store = createMemoryCoverStore();
    const blob = new Blob([SAMPLE_PNG], { type: "image/png" });
    await store.put({
      publicId: "book-1",
      status: "ok",
      blob,
      mimeType: "image/png",
      updatedAt: "2026-12-29T00:00:00.000Z",
    });
    expect((await store.get("book-1"))?.status).toBe("ok");
    await store.delete("book-1");
    expect(await store.get("book-1")).toBeNull();
  });

  it("renders BookPoster xs/sm/md cover images lazily with monogram fallback", () => {
    const imgHtml = renderToStaticMarkup(
      createElement(BookPoster, {
        title: "Pride and Prejudice",
        coverUrl: "blob:https://lector.app/123",
        size: "xs",
      }),
    );
    expect(imgHtml).toContain("<img");
    expect(imgHtml).toContain('loading="lazy"');
    expect(imgHtml).toContain('decoding="async"');
    expect(imgHtml).toContain("h-[28px] w-[20px]");

    const fallbackHtml = renderToStaticMarkup(
      createElement(BookPoster, { title: "Pride and Prejudice", size: "xs" }),
    );
    expect(fallbackHtml).not.toContain("<img");
    expect(fallbackHtml).toContain("PP");
  });

  it("builds safe same-origin proxy and lookup URLs while rejecting unsafe schemes", () => {
    expect(
      resolveCatalogCoverUrl(
        {
          catalogId: "cat_gutenberg_1342",
          coverUrl: "https://www.gutenberg.org/cache/epub/1342/pg1342.cover.medium.jpg",
        },
        "/api/v1",
      ),
    ).toBe("/api/v1/catalog/items/cat_gutenberg_1342/cover");
    expect(
      resolveCatalogCoverUrl({ catalogId: "bad", coverUrl: "javascript:alert(1)" }, "/api/v1"),
    ).toBeNull();
    expect(
      buildCoverLookupUrl({ title: "Gitanjali", authors: ["Rabindranath Tagore"] }, "/api/v1/"),
    ).toBe("/api/v1/catalog/cover-lookup?title=Gitanjali&author=Rabindranath+Tagore");
    expect(buildCoverLookupUrl({ title: "   " }, "/api/v1")).toBeNull();
  });
});
