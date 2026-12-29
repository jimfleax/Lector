/**
 * @lector/reader-core — Safe, zero-dependency embedded cover art extractor.
 *
 * Supports:
 * - EPUB 3 (`properties="cover-image"` manifest item)
 * - EPUB 2 (`<meta name="cover" content="id">` in either attribute order)
 * - EPUB 2 `<guide><reference type="cover" href="..."/></guide>`
 * - Heuristic cover image & XHTML/SVG cover wrapper pages (including first spine item)
 * - HTML inline `data:image/*;base64,...` (`og:image`, `twitter:image`, first `<img>`)
 *
 * Security invariants:
 * - Zero `node:*`, electron, mongoose, hono, or persistence imports.
 * - Rejects path traversal, symlinks, external URLs, unsafe XML entities, and dangerous SVGs.
 * - Verifies image magic bytes and bounds uncompressed entry size (5 MiB max).
 * - Two-pass EPUB extraction: pass 1 only reads small XML/OPF/cover-XHTML metadata;
 *   pass 2 inflates only the single resolved cover image entry.
 */
import type { BookFormat } from "@lector/domain";
import { Unzip, UnzipInflate } from "fflate";

const MIB = 1024 * 1024;

export const COVER_LIMITS = {
  maxCoverImageBytes: 5 * MIB,
  maxMetadataEntryBytes: 2 * MIB,
  maxHtmlScanChars: 64 * 1024,
  maxZipEntries: 2000,
  maxZipPathDepth: 12,
  maxZipCompressionRatio: 100,
  zipRatioCheckThresholdBytes: 1 * MIB,
} as const;

export type CoverSource =
  | "epub3-manifest"
  | "epub2-meta"
  | "epub2-guide"
  | "epub-heuristic"
  | "epub-spine-wrapper"
  | "html-meta"
  | "html-img"
  | "pdf-page-1";

export interface ExtractedCover {
  readonly bytes: Uint8Array;
  readonly mimeType: string;
  readonly source: CoverSource;
  readonly entryPath?: string | undefined;
}

interface ZipCentralEntry {
  readonly name: string;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly externalAttrs: number;
}

interface ManifestItem {
  readonly id: string;
  readonly href: string;
  readonly resolvedPath: string;
  readonly mediaType: string;
  readonly properties: readonly string[];
}

const UNSAFE_XML_ENTITY_RE = /<!ENTITY\b|<!DOCTYPE\b[^>]*(?:\bSYSTEM\b|\bPUBLIC\b|\[)/i;
const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:/;
const EXTERNAL_URL_RE = /^(?:https?:|\/\/|ftp:|javascript:|vbscript:|file:)/i;
const COVER_WORD_RE = /(?:^|[^a-z])cover(?:[^a-z]|$)/i;
const NON_COVER_WORD_RE = /(?:thumb|thumbnail|back[-_]?cover|icon|logo|favicon)/i;
const UNSAFE_SVG_RE =
  /<script\b|<foreignObject\b|\bon[a-z]+\s*=|javascript:|vbscript:|(?:href|src)\s*=\s*["']\s*(?:https?:|\/\/)/i;

const IMAGE_EXTENSIONS = new Map<string, string>([
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["png", "image/png"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
  ["svg", "image/svg+xml"],
]);

const XHTML_EXTENSIONS = new Set(["xhtml", "html", "htm", "xml"]);

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

const NAMED_XML_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

const XML_ENTITY_RE = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;

function decodeXmlEntities(value: string): string {
  return value.replace(XML_ENTITY_RE, (match, named?: string, dec?: string, hex?: string) => {
    if (named !== undefined) {
      return NAMED_XML_ENTITIES.get(named) ?? match;
    }
    if (dec !== undefined) {
      const n = Number(dec);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    if (hex !== undefined) {
      const n = Number.parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "";
    }
    return match;
  });
}

function isAsciiAlpha(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function isXmlWordChar(code: number): boolean {
  return isAsciiAlpha(code) || isAsciiDigit(code) || code === 0x5f;
}

function isAttrNameStart(code: number): boolean {
  return isAsciiAlpha(code) || code === 0x5f || code === 0x3a;
}

function isAttrNameChar(code: number): boolean {
  return isAttrNameStart(code) || isAsciiDigit(code) || code === 0x2e || code === 0x2d;
}

function isWhitespaceCode(code: number): boolean {
  return (
    code === 0x20 ||
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0d ||
    code === 0x0c ||
    code === 0x0b
  );
}

function skipAsciiWhitespace(text: string, start: number): number {
  let i = start;
  while (i < text.length && isWhitespaceCode(text.charCodeAt(i))) {
    i += 1;
  }
  return i;
}

function startsWithSvgRoot(head: string): boolean {
  let pos = skipAsciiWhitespace(head, 0);

  // Optional XML declaration: <?xml ... ?>
  if (head.slice(pos, pos + 5).toLowerCase() === "<?xml") {
    const hasWordBoundary = pos + 5 < head.length && !isXmlWordChar(head.charCodeAt(pos + 5));
    if (hasWordBoundary) {
      const declEnd = head.indexOf("?>", pos + 5);
      if (declEnd < 0) {
        return false;
      }
      pos = skipAsciiWhitespace(head, declEnd + 2);
    }
  }

  // Zero or more XML comments: <!-- ... -->
  while (head.startsWith("<!--", pos)) {
    const commentEnd = head.indexOf("-->", pos + 4);
    if (commentEnd < 0) {
      return false;
    }
    pos = skipAsciiWhitespace(head, commentEnd + 3);
  }

  if (head.slice(pos, pos + 4).toLowerCase() !== "<svg") {
    return false;
  }
  return pos + 4 >= head.length || !isXmlWordChar(head.charCodeAt(pos + 4));
}

function parseAttributes(tagText: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const len = tagText.length;
  let i = 0;
  let noMoreDouble = false;
  let noMoreSingle = false;

  while (i < len) {
    if (!isAttrNameStart(tagText.charCodeAt(i))) {
      i += 1;
      continue;
    }

    const nameStart = i;
    i += 1;
    while (i < len && isAttrNameChar(tagText.charCodeAt(i))) {
      i += 1;
    }
    const nameEnd = i;

    i = skipAsciiWhitespace(tagText, i);
    if (i >= len || tagText.charCodeAt(i) !== 0x3d) {
      continue;
    }

    i = skipAsciiWhitespace(tagText, i + 1);
    if (i >= len) {
      break;
    }

    const quote = tagText[i];
    if (quote !== '"' && quote !== "'") {
      continue;
    }

    const valStart = i + 1;
    const noMore = quote === '"' ? noMoreDouble : noMoreSingle;
    if (noMore) {
      i = valStart;
      continue;
    }

    const valEnd = tagText.indexOf(quote, valStart);
    if (valEnd < 0) {
      if (quote === '"') {
        noMoreDouble = true;
      } else {
        noMoreSingle = true;
      }
      i = valStart;
      continue;
    }

    const rawKey = tagText.slice(nameStart, nameEnd).toLowerCase();
    const rawVal = tagText.slice(valStart, valEnd);
    if (rawKey) {
      attrs.set(rawKey, decodeXmlEntities(rawVal).trim());
    }
    i = valEnd + 1;
  }

  return attrs;
}

function concatChunks(chunks: readonly Uint8Array[], totalLength: number): Uint8Array {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

function getExtension(path: string): string {
  const clean = path.split("#")[0]?.split("?")[0] ?? path;
  const slash = clean.lastIndexOf("/");
  const base = slash >= 0 ? clean.slice(slash + 1) : clean;
  const dot = base.lastIndexOf(".");
  return dot >= 0 && dot < base.length - 1 ? base.slice(dot + 1).toLowerCase() : "";
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeZipPath(path: string): string | null {
  if (!path || path.includes("\\") || path.startsWith("/") || WINDOWS_ABS_PATH_RE.test(path)) {
    return null;
  }
  const parts = path.split("/");
  const out: string[] = [];
  for (const rawPart of parts) {
    if (!rawPart || rawPart === ".") continue;
    if (rawPart === "..") {
      return null;
    }
    out.push(rawPart);
  }
  if (out.length === 0 || out.length > COVER_LIMITS.maxZipPathDepth) {
    return null;
  }
  return out.join("/");
}

function resolveRelativePath(baseFile: string, rawTarget: string): string | null {
  const trimmed = rawTarget.trim();
  if (!trimmed || EXTERNAL_URL_RE.test(trimmed) || trimmed.startsWith("data:")) {
    return null;
  }
  const withoutFrag = safeDecodeUriComponent(trimmed.split("#")[0]?.split("?")[0] ?? "");
  if (!withoutFrag || withoutFrag.includes("\\") || WINDOWS_ABS_PATH_RE.test(withoutFrag)) {
    return null;
  }

  const baseSegments = withoutFrag.startsWith("/")
    ? []
    : baseFile.includes("/")
      ? baseFile.slice(0, baseFile.lastIndexOf("/")).split("/").filter(Boolean)
      : [];

  const targetSegments = withoutFrag.replace(/^\/+/, "").split("/");
  const resolved = [...baseSegments];
  for (const seg of targetSegments) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  if (resolved.length === 0 || resolved.length > COVER_LIMITS.maxZipPathDepth) {
    return null;
  }
  return resolved.join("/");
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function readUint16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

function parseCentralDirectory(bytes: Uint8Array): Map<string, ZipCentralEntry> | null {
  if (
    bytes.length < 22 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    bytes[2] !== 0x03 ||
    bytes[3] !== 0x04
  ) {
    return null;
  }

  const minEocdPos = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocdPos; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const cdSize = readUint32LE(bytes, eocdOffset + 12);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);
  if (
    totalEntries > COVER_LIMITS.maxZipEntries ||
    cdOffset + cdSize > bytes.length ||
    cdOffset > eocdOffset
  ) {
    return null;
  }

  const map = new Map<string, ZipCentralEntry>();
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;
  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdEnd || readUint32LE(bytes, cursor) !== 0x02014b50) {
      return null;
    }
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const uncompressedSize = readUint32LE(bytes, cursor + 24);
    const nameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);
    const externalAttrs = readUint32LE(bytes, cursor + 38);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > cdEnd) return null;

    const name = decodeUtf8(bytes.subarray(nameStart, nameEnd));
    cursor = nameEnd + extraLen + commentLen;
    if (hasControlChars(name)) continue;
    const unixMode = (externalAttrs >>> 16) & 0o170000;
    if (unixMode === 0o120000) continue; // skip symlinks
    const normalized = normalizeZipPath(name.endsWith("/") ? name.slice(0, -1) : name);
    if (!normalized) continue;
    map.set(normalized.toLowerCase(), {
      name: normalized,
      compressedSize,
      uncompressedSize,
      externalAttrs,
    });
  }
  return map;
}

function inflateSelectedEntries(
  zipBytes: Uint8Array,
  cdMap: ReadonlyMap<string, ZipCentralEntry>,
  predicate: (normalizedLower: string) => boolean,
  maxBytesPerEntry: number,
): Map<string, Uint8Array> {
  const results = new Map<string, Uint8Array>();

  const unzip = new Unzip((file) => {
    const normalized = normalizeZipPath(
      file.name.endsWith("/") ? file.name.slice(0, -1) : file.name,
    );
    if (!normalized) return;
    const lower = normalized.toLowerCase();
    if (!predicate(lower)) return;

    const cdEntry = cdMap.get(lower);
    if (!cdEntry || cdEntry.uncompressedSize > maxBytesPerEntry) return;
    if (
      cdEntry.uncompressedSize >= COVER_LIMITS.zipRatioCheckThresholdBytes &&
      (cdEntry.compressedSize === 0 ||
        cdEntry.uncompressedSize / cdEntry.compressedSize > COVER_LIMITS.maxZipCompressionRatio)
    ) {
      return;
    }

    const chunks: Uint8Array[] = [];
    let total = 0;
    let aborted = false;

    file.ondata = (err, chunk, final) => {
      if (aborted || err) {
        aborted = true;
        return;
      }
      total += chunk.byteLength;
      if (total > maxBytesPerEntry) {
        aborted = true;
        return;
      }
      if (chunk.byteLength > 0) {
        chunks.push(chunk);
      }
      if (final) {
        results.set(lower, concatChunks(chunks, total));
      }
    };

    file.start();
  });

  unzip.register(UnzipInflate);
  try {
    unzip.push(zipBytes, true);
  } catch {
    return results;
  }
  return results;
}

/**
 * Detects and validates supported image MIME types from raw magic bytes.
 * Returns `null` if bytes are unrecognized, truncated, or contain unsafe SVG constructs.
 */
export function detectValidatedImageMimeType(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 12 || bytes.byteLength > COVER_LIMITS.maxCoverImageBytes) {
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

  // SVG: allow only clean XML/SVG without script/event/foreignObject/external refs
  const head = decodeUtf8(bytes.subarray(0, Math.min(bytes.byteLength, 2048))).trimStart();
  if (startsWithSvgRoot(head)) {
    const fullText = decodeUtf8(bytes);
    if (UNSAFE_XML_ENTITY_RE.test(fullText) || UNSAFE_SVG_RE.test(fullText)) {
      return null;
    }
    return "image/svg+xml";
  }

  return null;
}

function isImageMediaType(mediaType: string, path: string): boolean {
  const lower = mediaType.toLowerCase().trim();
  if (lower.startsWith("image/")) {
    return true;
  }
  return IMAGE_EXTENSIONS.has(getExtension(path));
}

function isXhtmlItem(item: ManifestItem): boolean {
  const lower = item.mediaType.toLowerCase().trim();
  if (lower === "application/xhtml+xml" || lower === "text/html") {
    return true;
  }
  return XHTML_EXTENSIONS.has(getExtension(item.resolvedPath));
}

function extractOpfPathFromContainer(containerXml: string): string | null {
  if (UNSAFE_XML_ENTITY_RE.test(containerXml)) return null;
  const match = /<(?:[a-zA-Z0-9_-]+:)?rootfile\b[^>]*>/i.exec(containerXml);
  if (!match) return null;
  const attrs = parseAttributes(match[0]);
  const fullPath = attrs.get("full-path");
  return fullPath ? normalizeZipPath(safeDecodeUriComponent(fullPath)) : null;
}

function parseOpfManifest(
  opfXml: string,
  opfPath: string,
): {
  readonly items: ManifestItem[];
  readonly byId: Map<string, ManifestItem>;
  readonly byIdLower: Map<string, ManifestItem>;
  readonly byPathLower: Map<string, ManifestItem>;
  readonly metaCoverId: string | null;
  readonly guideCoverHref: string | null;
  readonly firstSpineIdref: string | null;
} {
  const items: ManifestItem[] = [];
  const byId = new Map<string, ManifestItem>();
  const byIdLower = new Map<string, ManifestItem>();
  const byPathLower = new Map<string, ManifestItem>();

  // 1. Parse <metadata> <meta name="cover" content="..."/>
  let metaCoverId: string | null = null;
  const metaRe = /<(?:[a-zA-Z0-9_-]+:)?meta\b[^>]*>/gi;
  let metaMatch: RegExpExecArray | null = metaRe.exec(opfXml);
  while (metaMatch !== null) {
    const attrs = parseAttributes(metaMatch[0]);
    if (attrs.get("name")?.toLowerCase() === "cover") {
      const content = attrs.get("content");
      if (content) {
        metaCoverId = content;
        break;
      }
    }
    metaMatch = metaRe.exec(opfXml);
  }

  // 2. Parse <manifest> <item .../>
  const manifestBlockMatch =
    /<(?:[a-zA-Z0-9_-]+:)?manifest\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?manifest>/i.exec(opfXml);
  const manifestXml = manifestBlockMatch?.[1] ?? opfXml;
  const itemRe = /<(?:[a-zA-Z0-9_-]+:)?item\b[^>]*>/gi;
  let itemMatch: RegExpExecArray | null = itemRe.exec(manifestXml);
  while (itemMatch !== null) {
    const attrs = parseAttributes(itemMatch[0]);
    const id = attrs.get("id") ?? "";
    const href = attrs.get("href") ?? "";
    const mediaType = attrs.get("media-type") ?? "";
    const rawProps = attrs.get("properties") ?? "";
    const resolvedPath = resolveRelativePath(opfPath, href);
    if (resolvedPath) {
      const item: ManifestItem = {
        id,
        href,
        resolvedPath,
        mediaType,
        properties: rawProps.toLowerCase().split(/\s+/).filter(Boolean),
      };
      items.push(item);
      if (id) {
        byId.set(id, item);
        byIdLower.set(id.toLowerCase(), item);
      }
      byPathLower.set(resolvedPath.toLowerCase(), item);
    }
    itemMatch = itemRe.exec(manifestXml);
  }

  // 3. Parse <guide> <reference type="cover" href="..."/>
  let guideCoverHref: string | null = null;
  const guideBlockMatch =
    /<(?:[a-zA-Z0-9_-]+:)?guide\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?guide>/i.exec(opfXml);
  if (guideBlockMatch?.[1]) {
    const refRe = /<(?:[a-zA-Z0-9_-]+:)?reference\b[^>]*>/gi;
    let refMatch: RegExpExecArray | null = refRe.exec(guideBlockMatch[1]);
    while (refMatch !== null) {
      const attrs = parseAttributes(refMatch[0]);
      if (attrs.get("type")?.toLowerCase() === "cover") {
        const href = attrs.get("href");
        if (href) {
          guideCoverHref = href;
          break;
        }
      }
      refMatch = refRe.exec(guideBlockMatch[1]);
    }
  }

  // 4. First <spine> itemref idref
  let firstSpineIdref: string | null = null;
  const spineBlockMatch =
    /<(?:[a-zA-Z0-9_-]+:)?spine\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?spine>/i.exec(opfXml);
  if (spineBlockMatch?.[1]) {
    const itemrefMatch = /<(?:[a-zA-Z0-9_-]+:)?itemref\b[^>]*>/i.exec(spineBlockMatch[1]);
    if (itemrefMatch) {
      firstSpineIdref = parseAttributes(itemrefMatch[0]).get("idref") ?? null;
    }
  }

  return { items, byId, byIdLower, byPathLower, metaCoverId, guideCoverHref, firstSpineIdref };
}

function extractImageRefFromXhtml(xhtmlText: string, xhtmlPath: string): string | null {
  if (UNSAFE_XML_ENTITY_RE.test(xhtmlText)) return null;

  // Prefer <img ...> with doc-cover role or cover in src/alt/id, else first <img>
  const candidates: Array<{ path: string; score: number }> = [];
  const imgRe = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null = imgRe.exec(xhtmlText);
  while (imgMatch !== null) {
    const attrs = parseAttributes(imgMatch[0]);
    const src = attrs.get("src");
    const resolved = src ? resolveRelativePath(xhtmlPath, src) : null;
    if (resolved) {
      let score = 1;
      const role = attrs.get("role") ?? "";
      const epubType = attrs.get("epub:type") ?? "";
      const hint = `${src ?? ""} ${attrs.get("alt") ?? ""} ${attrs.get("id") ?? ""}`;
      if (role.toLowerCase().includes("doc-cover") || epubType.toLowerCase().includes("cover")) {
        score += 10;
      }
      if (COVER_WORD_RE.test(hint)) score += 3;
      if (NON_COVER_WORD_RE.test(hint)) score -= 2;
      candidates.push({ path: resolved, score });
    }
    imgMatch = imgRe.exec(xhtmlText);
  }

  // Also check SVG <image href="..." xlink:href="..."/>
  const svgImageRe = /<(?:[a-zA-Z0-9_-]+:)?image\b[^>]*>/gi;
  let svgMatch: RegExpExecArray | null = svgImageRe.exec(xhtmlText);
  while (svgMatch !== null) {
    const attrs = parseAttributes(svgMatch[0]);
    const href = attrs.get("xlink:href") ?? attrs.get("href");
    const resolved = href ? resolveRelativePath(xhtmlPath, href) : null;
    if (resolved) {
      let score = 2;
      if (COVER_WORD_RE.test(href ?? "")) score += 3;
      candidates.push({ path: resolved, score });
    }
    svgMatch = svgImageRe.exec(xhtmlText);
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0]?.path ?? null;
}

function scoreHeuristicImageItem(item: ManifestItem): number {
  const fileName = item.resolvedPath.slice(item.resolvedPath.lastIndexOf("/") + 1);
  const idMatch = COVER_WORD_RE.test(item.id);
  const nameMatch = COVER_WORD_RE.test(fileName);
  if (!idMatch && !nameMatch) return 0;

  let score = 0;
  if (nameMatch) score += 5;
  if (idMatch) score += 3;
  if (NON_COVER_WORD_RE.test(item.id) || NON_COVER_WORD_RE.test(fileName)) score -= 4;
  // Prefer raster over SVG when tied
  if (item.mediaType.toLowerCase() !== "image/svg+xml" && getExtension(fileName) !== "svg") {
    score += 1;
  }
  return score;
}

function decodeBase64ToBytes(base64: string): Uint8Array | null {
  const cleaned = base64.replace(/\s+/g, "");
  if (!cleaned) return null;
  // Quick bound check before allocating (~3 bytes per 4 base64 chars)
  if ((cleaned.length * 3) / 4 > COVER_LIMITS.maxCoverImageBytes + 4) {
    return null;
  }
  const atobFn = (globalThis as { atob?: (data: string) => string }).atob;
  if (typeof atobFn !== "function") {
    return null;
  }
  let binary: string;
  try {
    binary = atobFn(cleaned);
  } catch {
    return null;
  }
  if (binary.length === 0 || binary.length > COVER_LIMITS.maxCoverImageBytes) {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function parseDataImageUri(value: string): ExtractedCover | null {
  const match = /^data:(image\/(?:jpeg|jpg|png|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    value.trim(),
  );
  if (!match?.[2]) return null;
  const bytes = decodeBase64ToBytes(match[2]);
  if (!bytes) return null;
  const validatedMime = detectValidatedImageMimeType(bytes);
  if (!validatedMime || validatedMime === "image/svg+xml") return null;
  return {
    bytes,
    mimeType: validatedMime,
    source: "html-meta",
  };
}

/**
 * Extracts cover art bytes from an EPUB binary using a strict 2-pass bounded ZIP reader.
 * Returns `null` if no valid cover is found or if the archive is unreadable/unsafe.
 */
export function extractEpubCover(zipBytes: Uint8Array): ExtractedCover | null {
  const cdMap = parseCentralDirectory(zipBytes);
  if (!cdMap) return null;

  const containerEntry = cdMap.get("meta-inf/container.xml");
  const fallbackOpfEntry = Array.from(cdMap.values()).find((e) =>
    e.name.toLowerCase().endsWith(".opf"),
  );
  if (!containerEntry && !fallbackOpfEntry) return null;

  // Pass 1a: inflate container.xml (and fallback OPF if no container.xml)
  const pass1a = inflateSelectedEntries(
    zipBytes,
    cdMap,
    (lower) => lower === "meta-inf/container.xml" || lower.endsWith(".opf"),
    COVER_LIMITS.maxMetadataEntryBytes,
  );

  let opfPath: string | null = null;
  const containerBytes = pass1a.get("meta-inf/container.xml");
  if (containerBytes) {
    opfPath = extractOpfPathFromContainer(decodeUtf8(containerBytes));
  }
  if (!opfPath && fallbackOpfEntry) {
    opfPath = fallbackOpfEntry.name;
  }
  if (!opfPath) return null;

  const opfBytes = pass1a.get(opfPath.toLowerCase());
  if (!opfBytes) return null;
  const opfXml = decodeUtf8(opfBytes);
  if (UNSAFE_XML_ENTITY_RE.test(opfXml)) return null;

  const parsed = parseOpfManifest(opfXml, opfPath);

  const directCandidates: Array<{ path: string; source: CoverSource }> = [];
  const wrapperCandidates: Array<{ path: string; source: CoverSource }> = [];

  // Priority 1: EPUB 3 properties="cover-image"
  for (const item of parsed.items) {
    if (
      item.properties.includes("cover-image") &&
      isImageMediaType(item.mediaType, item.resolvedPath)
    ) {
      directCandidates.push({ path: item.resolvedPath, source: "epub3-manifest" });
    }
  }

  // Priority 2: EPUB 2 <meta name="cover" content="..."/>
  if (parsed.metaCoverId) {
    const byIdMatch =
      parsed.byId.get(parsed.metaCoverId) ?? parsed.byIdLower.get(parsed.metaCoverId.toLowerCase());
    if (byIdMatch) {
      if (isImageMediaType(byIdMatch.mediaType, byIdMatch.resolvedPath)) {
        directCandidates.push({ path: byIdMatch.resolvedPath, source: "epub2-meta" });
      } else if (isXhtmlItem(byIdMatch)) {
        wrapperCandidates.push({ path: byIdMatch.resolvedPath, source: "epub2-meta" });
      }
    } else {
      // Quirky EPUBs sometimes put the href directly in <meta name="cover" content="cover.jpg"/>
      const directHref = resolveRelativePath(opfPath, parsed.metaCoverId);
      if (
        directHref &&
        cdMap.has(directHref.toLowerCase()) &&
        IMAGE_EXTENSIONS.has(getExtension(directHref))
      ) {
        directCandidates.push({ path: directHref, source: "epub2-meta" });
      }
    }
  }

  // Priority 3: EPUB 2 <guide><reference type="cover" href="..."/>
  if (parsed.guideCoverHref) {
    const resolved = resolveRelativePath(opfPath, parsed.guideCoverHref);
    if (resolved) {
      const guideItem = parsed.byPathLower.get(resolved.toLowerCase());
      if (
        (guideItem && isImageMediaType(guideItem.mediaType, guideItem.resolvedPath)) ||
        IMAGE_EXTENSIONS.has(getExtension(resolved))
      ) {
        directCandidates.push({ path: resolved, source: "epub2-guide" });
      } else {
        wrapperCandidates.push({ path: resolved, source: "epub2-guide" });
      }
    }
  }

  // Priority 4: Heuristic manifest image matching "cover"
  const heuristicImages = parsed.items
    .filter((item) => isImageMediaType(item.mediaType, item.resolvedPath))
    .map((item) => ({ item, score: scoreHeuristicImageItem(item) }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);
  for (const entry of heuristicImages) {
    directCandidates.push({ path: entry.item.resolvedPath, source: "epub-heuristic" });
  }

  // Priority 5: First spine item XHTML wrapper (only if we have no direct candidate)
  if (directCandidates.length === 0 && parsed.firstSpineIdref) {
    const spineItem =
      parsed.byId.get(parsed.firstSpineIdref) ??
      parsed.byIdLower.get(parsed.firstSpineIdref.toLowerCase());
    if (spineItem && isXhtmlItem(spineItem)) {
      wrapperCandidates.push({ path: spineItem.resolvedPath, source: "epub-spine-wrapper" });
    }
  }

  // Also try wrapper-derived candidates if no direct candidate yielded a valid image
  const candidatesToTry: Array<{ path: string; source: CoverSource }> = directCandidates.filter(
    (c) => cdMap.has(c.path.toLowerCase()),
  );
  let resolvedWrappers = false;
  const resolveWrappers = (): Array<{ path: string; source: CoverSource }> => {
    if (resolvedWrappers || wrapperCandidates.length === 0) return [];
    resolvedWrappers = true;
    const limitedWrappers = wrapperCandidates.slice(0, 3);
    const wrapperLowerSet = new Set(limitedWrappers.map((w) => w.path.toLowerCase()));
    const wrapperBytesMap = inflateSelectedEntries(
      zipBytes,
      cdMap,
      (lower) => wrapperLowerSet.has(lower),
      COVER_LIMITS.maxMetadataEntryBytes,
    );

    const extracted: Array<{ path: string; source: CoverSource }> = [];
    for (const wrapper of limitedWrappers) {
      const wBytes = wrapperBytesMap.get(wrapper.path.toLowerCase());
      if (!wBytes) continue;
      const imgPath = extractImageRefFromXhtml(decodeUtf8(wBytes), wrapper.path);
      if (imgPath && cdMap.has(imgPath.toLowerCase())) {
        extracted.push({ path: imgPath, source: wrapper.source });
      }
    }
    return extracted;
  };

  const tryExtractFromList = (
    list: readonly { path: string; source: CoverSource }[],
  ): ExtractedCover | null => {
    for (const candidate of list) {
      const targetLower = candidate.path.toLowerCase();
      const imageMap = inflateSelectedEntries(
        zipBytes,
        cdMap,
        (lower) => lower === targetLower,
        COVER_LIMITS.maxCoverImageBytes,
      );
      const imageBytes = imageMap.get(targetLower);
      if (!imageBytes) continue;
      const mimeType = detectValidatedImageMimeType(imageBytes);
      if (!mimeType) continue;
      return {
        bytes: imageBytes,
        mimeType,
        source: candidate.source,
        entryPath: cdMap.get(targetLower)?.name ?? candidate.path,
      };
    }
    return null;
  };

  const directHit = tryExtractFromList(candidatesToTry);
  if (directHit) return directHit;

  const wrapperHits = resolveWrappers();
  return tryExtractFromList(wrapperHits);
}

/**
 * Extracts an inline base64 cover image from HTML metadata (`og:image`, `twitter:image`)
 * or the first non-tiny inline `<img>` tag. Never fetches external URLs.
 */
export function extractHtmlCover(htmlBytes: Uint8Array): ExtractedCover | null {
  const sampleBytes =
    htmlBytes.byteLength > COVER_LIMITS.maxCoverImageBytes * 2
      ? htmlBytes.subarray(0, COVER_LIMITS.maxCoverImageBytes * 2)
      : htmlBytes;
  const html = decodeUtf8(sampleBytes);

  // 1. Check <meta property="og:image" ...> / <meta name="twitter:image" ...>
  const headSlice = html.slice(0, COVER_LIMITS.maxHtmlScanChars);
  const metaRe = /<meta\b[^>]*>/gi;
  let metaMatch: RegExpExecArray | null = metaRe.exec(headSlice);
  while (metaMatch !== null) {
    const attrs = parseAttributes(metaMatch[0]);
    const prop = (attrs.get("property") ?? attrs.get("name") ?? "").toLowerCase();
    if (prop === "og:image" || prop === "twitter:image") {
      const content = attrs.get("content") ?? "";
      const parsed = parseDataImageUri(content);
      if (parsed) {
        return { ...parsed, source: "html-meta" };
      }
    }
    metaMatch = metaRe.exec(headSlice);
  }

  // 2. Fallback: first inline <img src="data:image/...;base64,..."> that isn't explicitly tiny
  const imgRe = /<img\b[^>]*>/gi;
  let imgMatch: RegExpExecArray | null = imgRe.exec(html);
  while (imgMatch !== null) {
    const attrs = parseAttributes(imgMatch[0]);
    const widthAttr = Number.parseInt(attrs.get("width") ?? "", 10);
    const heightAttr = Number.parseInt(attrs.get("height") ?? "", 10);
    const isTinyIcon =
      (Number.isFinite(widthAttr) && widthAttr > 0 && widthAttr < 40) ||
      (Number.isFinite(heightAttr) && heightAttr > 0 && heightAttr < 40);
    if (!isTinyIcon) {
      const src = attrs.get("src") ?? "";
      const parsed = parseDataImageUri(src);
      if (parsed) {
        return { ...parsed, source: "html-img" };
      }
    }
    imgMatch = imgRe.exec(html);
  }

  return null;
}

/**
 * Extracts embedded cover art from pure binary formats (EPUB, HTML).
 * Returns `null` for `txt` (no metadata cover) and `pdf` (handled via PDF.js renderer).
 */
export function extractEmbeddedCover(format: BookFormat, bytes: Uint8Array): ExtractedCover | null {
  switch (format) {
    case "epub":
      return extractEpubCover(bytes);
    case "html":
      return extractHtmlCover(bytes);
    case "pdf":
    case "txt":
      return null;
  }
}
