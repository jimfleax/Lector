import { describe, expect, it, vi } from "vitest";
import {
  buildCoverResponse,
  detectImageMimeFromMagicBytes,
  fetchValidatedCoverImage,
  lookupOpenLibraryCoverUrl,
} from "./cover-proxy.js";
import type { SafeOutboundFetcher } from "./safe-outbound-fetcher.js";

const SAMPLE_JPEG = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);
const SAMPLE_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);
const SAMPLE_WEBP = new Uint8Array([
  0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
]);

function makeFetcher(response: Response): SafeOutboundFetcher {
  return {
    fetch: vi.fn(async () => response),
  };
}

describe("cover-proxy", () => {
  it("detects JPEG, PNG, WebP, and rejects non-image bytes", () => {
    expect(detectImageMimeFromMagicBytes(SAMPLE_JPEG)).toBe("image/jpeg");
    expect(detectImageMimeFromMagicBytes(SAMPLE_PNG)).toBe("image/png");
    expect(detectImageMimeFromMagicBytes(SAMPLE_WEBP)).toBe("image/webp");
    expect(detectImageMimeFromMagicBytes(new TextEncoder().encode("<svg>evil</svg>"))).toBeNull();
  });

  it("validates MIME type, magic bytes, and maxBytes in fetchValidatedCoverImage", async () => {
    const okFetcher = makeFetcher(
      new Response(SAMPLE_JPEG, { status: 200, headers: { "Content-Type": "image/jpeg" } }),
    );
    const valid = await fetchValidatedCoverImage(
      okFetcher,
      "https://covers.openlibrary.org/b/id/1-M.jpg",
    );
    expect(valid?.mimeType).toBe("image/jpeg");
    if (!valid) {
      throw new Error("Expected validated cover image");
    }
    const res = buildCoverResponse(valid);
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Cache-Control")).toContain("max-age=86400");

    // Rejects non-https URLs without calling fetcher
    const blockedFetcher = makeFetcher(new Response(SAMPLE_JPEG, { status: 200 }));
    expect(
      await fetchValidatedCoverImage(blockedFetcher, "http://insecure.example/cover.jpg"),
    ).toBeNull();
    expect(blockedFetcher.fetch).not.toHaveBeenCalled();

    // Rejects SVG / HTML MIME responses
    const svgFetcher = makeFetcher(
      new Response(SAMPLE_PNG, { status: 200, headers: { "Content-Type": "image/svg+xml" } }),
    );
    expect(
      await fetchValidatedCoverImage(svgFetcher, "https://covers.openlibrary.org/x.svg"),
    ).toBeNull();

    // Rejects spoofed JPEG MIME with HTML bytes
    const spoofFetcher = makeFetcher(
      new Response(new TextEncoder().encode("<html>not an image</html>"), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      }),
    );
    expect(
      await fetchValidatedCoverImage(spoofFetcher, "https://covers.openlibrary.org/x.jpg"),
    ).toBeNull();

    // Rejects oversized image payloads
    const bigFetcher = makeFetcher(
      new Response(SAMPLE_PNG, { status: 200, headers: { "Content-Type": "image/png" } }),
    );
    expect(
      await fetchValidatedCoverImage(bigFetcher, "https://covers.openlibrary.org/big.png", {
        maxBytes: 8,
      }),
    ).toBeNull();
  });

  it("looks up Open Library cover_i cleanly and returns null when missing", async () => {
    const hitFetcher = makeFetcher(
      new Response(JSON.stringify({ docs: [{ cover_i: 123456 }] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(
      await lookupOpenLibraryCoverUrl(hitFetcher, {
        title: "Pride and Prejudice",
        author: "Jane Austen",
      }),
    ).toBe("https://covers.openlibrary.org/b/id/123456-M.jpg");

    const missFetcher = makeFetcher(
      new Response(JSON.stringify({ docs: [{}] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    expect(await lookupOpenLibraryCoverUrl(missFetcher, { title: "Unknown Book" })).toBeNull();
  });
});
