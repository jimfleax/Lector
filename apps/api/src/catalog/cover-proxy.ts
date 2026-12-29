import type { SafeOutboundFetcher } from "./safe-outbound-fetcher.js";

export const COVER_MAX_BYTES = 2 * 1024 * 1024;
export const COVER_TIMEOUT_MS = 4000;
export const COVER_CACHE_CONTROL = "public, max-age=86400, stale-while-revalidate=604800";

const ALLOWED_IMAGE_MIME_TYPES: ReadonlySet<string> = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
]);

export type DetectedImageMime = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/**
 * Verifies image file signatures (magic bytes) so spoofed HTML/SVG/script bodies
 * are never proxied back to the browser as cover images.
 */
export function detectImageMimeFromMagicBytes(bytes: Uint8Array): DetectedImageMime | null {
  if (bytes.byteLength < 12) {
    return null;
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export interface ValidatedCoverImage {
  readonly bytes: Uint8Array;
  readonly mimeType: DetectedImageMime;
}

function normalizeMime(raw: string | null): string {
  return (raw ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  const declaredRaw = response.headers.get("Content-Length");
  if (declaredRaw) {
    const declared = Number.parseInt(declaredRaw, 10);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return null;
    }
  }
  if (!response.body || typeof response.body.getReader !== "function") {
    const buf = new Uint8Array(await response.arrayBuffer());
    return buf.byteLength > maxBytes ? null : buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Fetches an allowlisted HTTPS cover URL through `SafeOutboundFetcher`, verifying
 * MIME type, magic bytes, and byte size limit before returning image bytes.
 */
export async function fetchValidatedCoverImage(
  fetcher: SafeOutboundFetcher,
  coverUrl: string,
  options?: {
    readonly maxBytes?: number;
    readonly timeoutMs?: number;
    readonly signal?: AbortSignal;
  },
): Promise<ValidatedCoverImage | null> {
  if (!coverUrl.startsWith("https://")) {
    return null;
  }
  const maxBytes = options?.maxBytes ?? COVER_MAX_BYTES;
  const timeoutMs = options?.timeoutMs ?? COVER_TIMEOUT_MS;
  const response = await fetcher.fetch(coverUrl, {
    method: "GET",
    headers: { Accept: "image/webp,image/jpeg,image/png,image/gif" },
    timeoutMs,
    signal: options?.signal,
  });
  if (!response.ok) {
    return null;
  }
  const declaredMime = normalizeMime(response.headers.get("Content-Type"));
  if (declaredMime !== "" && !ALLOWED_IMAGE_MIME_TYPES.has(declaredMime)) {
    return null;
  }
  const bytes = await readBoundedBytes(response, maxBytes);
  if (!bytes || bytes.byteLength === 0) {
    return null;
  }
  const detectedMime = detectImageMimeFromMagicBytes(bytes);
  if (!detectedMime) {
    return null;
  }
  return { bytes, mimeType: detectedMime };
}

/**
 * Resolves a cover image URL from Open Library Search API by title and optional author.
 * Returns `null` when no `cover_i` match exists.
 */
export async function lookupOpenLibraryCoverUrl(
  fetcher: SafeOutboundFetcher,
  input: { readonly title: string; readonly author?: string | undefined },
  options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
): Promise<string | null> {
  const title = input.title.trim();
  if (title.length === 0) {
    return null;
  }
  const url = new URL("https://openlibrary.org/search.json");
  url.searchParams.set("title", title.slice(0, 200));
  const author = input.author?.trim();
  if (author && author.length > 0) {
    url.searchParams.set("author", author.slice(0, 200));
  }
  url.searchParams.set("limit", "1");
  url.searchParams.set("fields", "cover_i");

  const response = await fetcher.fetch(url.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
    timeoutMs: options?.timeoutMs ?? COVER_TIMEOUT_MS,
    signal: options?.signal,
  });
  if (!response.ok) {
    return null;
  }
  const payload = (await response.json()) as {
    docs?: ReadonlyArray<{ cover_i?: unknown }>;
  };
  const coverId = payload.docs?.[0]?.cover_i;
  if (typeof coverId !== "number" || !Number.isInteger(coverId) || coverId <= 0) {
    return null;
  }
  return `https://covers.openlibrary.org/b/id/${coverId}-M.jpg`;
}

export function buildCoverResponse(image: ValidatedCoverImage): Response {
  const copy = new Uint8Array(image.bytes.byteLength);
  copy.set(image.bytes);
  return new Response(copy.buffer, {
    status: 200,
    headers: {
      "Content-Type": image.mimeType,
      "Content-Length": String(copy.byteLength),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": COVER_CACHE_CONTROL,
    },
  });
}
