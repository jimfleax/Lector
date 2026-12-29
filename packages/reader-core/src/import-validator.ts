/**
 * @lector/reader-core — Untrusted ebook import validator (ADR 0011).
 *
 * RULE: Zero electron, mongoose, hono, persistence, or node:* imports.
 * Uses fflate (bounded streaming inflate) and Web Crypto (SHA-256) so it runs
 * identically in browser renderers and Node 22+.
 */
import type { BookFormat } from "@lector/domain";
import { Unzip, UnzipInflate } from "fflate";

const MIB = 1024 * 1024;

export const IMPORT_LIMITS = {
  maxBinaryFileBytes: 50 * MIB,
  maxTextFileBytes: 10 * MIB,
  maxZipTotalUncompressedBytes: 150 * MIB,
  maxZipEntryUncompressedBytes: 25 * MIB,
  maxZipEntries: 2000,
  maxZipCompressionRatio: 100,
  zipRatioCheckThresholdBytes: 1 * MIB,
  maxZipPathDepth: 12,
} as const;

export type ImportLimits = typeof IMPORT_LIMITS;

export type ImportValidationErrorCode =
  | "EMPTY_FILE"
  | "UNSUPPORTED_FORMAT"
  | "FILE_TOO_LARGE"
  | "INVALID_MAGIC_BYTES"
  | "CORRUPT_ARCHIVE"
  | "CORRUPT_PDF"
  | "INVALID_TEXT_ENCODING"
  | "UNSAFE_ARCHIVE_PATH"
  | "DUPLICATE_ARCHIVE_PATH"
  | "ZIP_TOO_MANY_ENTRIES"
  | "ZIP_ENTRY_TOO_LARGE"
  | "ZIP_TOTAL_TOO_LARGE"
  | "ZIP_BOMB_RATIO"
  | "ZIP_PATH_TOO_DEEP"
  | "UNSAFE_XML_ENTITY"
  | "DRM_PROTECTED";

export class ImportValidationError extends Error {
  readonly code: ImportValidationErrorCode;

  constructor(code: ImportValidationErrorCode, message: string) {
    super(message);
    this.name = "ImportValidationError";
    this.code = code;
  }
}

export interface FileLike {
  readonly name: string;
  readonly size: number;
  readonly type?: string | undefined;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface ByteInput {
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly mimeType?: string | undefined;
}

export type ImportFileInput = ByteInput | FileLike;

export interface ExtractedImportMetadata {
  readonly title?: string | undefined;
  readonly authors?: readonly string[] | undefined;
  readonly language?: string | undefined;
  readonly description?: string | undefined;
}

export interface ValidatedImportResult {
  readonly format: BookFormat;
  readonly fileName: string;
  readonly byteLength: number;
  readonly contentFingerprint: string;
  readonly metadata?: ExtractedImportMetadata | undefined;
}

interface WebCryptoSubtleLike {
  digest(algorithm: string, data: ArrayBuffer | Uint8Array): Promise<ArrayBuffer>;
}

interface TextDecoderLike {
  decode(input?: Uint8Array): string;
}

interface TextDecoderCtorLike {
  new (label?: string, options?: { fatal?: boolean }): TextDecoderLike;
}

const FONT_OBFUSCATION_ALGORITHMS = new Set([
  "http://www.idpf.org/2008/embedding",
  "http://ns.adobe.com/pdf/enc#RC",
]);

const UNSAFE_XML_ENTITY_RE = /<!ENTITY\b|<!DOCTYPE\b[^>]*(?:\bSYSTEM\b|\bPUBLIC\b|\[)/i;
const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:/;
const PDF_HEADER_BYTES = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-
const ZIP_LOCAL_HEADER = [0x50, 0x4b, 0x03, 0x04] as const; // PK\x03\x04
const HTML_SNIFF_RE =
  /^\s*(?:<!doctype\s+html\b|<html\b|<head\b|<body\b|<meta\b|<title\b|<div\b|<p\b|<h[1-6]\b|<article\b|<section\b|<!--)/i;

const EXTENSION_MAP: Readonly<Record<string, BookFormat>> = {
  epub: "epub",
  pdf: "pdf",
  txt: "txt",
  html: "html",
  htm: "html",
};

function getSubtleCrypto(): WebCryptoSubtleLike {
  const c = (globalThis as { crypto?: { subtle?: WebCryptoSubtleLike } }).crypto;
  if (!c?.subtle) {
    throw new Error("Web Crypto subtle.digest is required for SHA-256 fingerprinting");
  }
  return c.subtle;
}

function createUtf8Decoder(fatal: boolean): TextDecoderLike {
  const Ctor = (globalThis as { TextDecoder?: TextDecoderCtorLike }).TextDecoder;
  if (!Ctor) {
    throw new Error("TextDecoder is required for import validation");
  }
  return new Ctor("utf-8", { fatal });
}

function decodeAscii(bytes: Uint8Array, start = 0, end = bytes.length): string {
  let out = "";
  const limit = Math.min(end, bytes.length);
  for (let i = start; i < limit; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

function decodeUtf8Loose(bytes: Uint8Array): string {
  return createUtf8Decoder(false).decode(bytes);
}

function hasPrefix(bytes: Uint8Array, prefix: readonly number[]): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function isKnownBinaryExecutable(bytes: Uint8Array): boolean {
  // MZ (PE/DOS EXE)
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  // ELF
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true;
  }
  // Mach-O 32/64 & fat binary
  if (bytes.length >= 4) {
    const b0 = bytes[0] ?? 0;
    const b1 = bytes[1] ?? 0;
    const b2 = bytes[2] ?? 0;
    const b3 = bytes[3] ?? 0;
    const isMachO =
      (b0 === 0xfe && b1 === 0xed && b2 === 0xfa && (b3 === 0xce || b3 === 0xcf)) ||
      ((b0 === 0xce || b0 === 0xcf) && b1 === 0xfa && b2 === 0xed && b3 === 0xfe) ||
      (b0 === 0xca && b1 === 0xfe && b2 === 0xba && b3 === 0xbe);
    if (isMachO) return true;
  }
  return false;
}

function hasUtf16Bom(bytes: Uint8Array): boolean {
  if (bytes.length < 2) return false;
  const b0 = bytes[0];
  const b1 = bytes[1];
  return (b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff);
}

function hasControlChars(str: string): boolean {
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function detectFormatFromExtension(fileName: string): BookFormat {
  const lastDot = fileName.lastIndexOf(".");
  if (lastDot < 0 || lastDot === fileName.length - 1) {
    throw new ImportValidationError("UNSUPPORTED_FORMAT", "Missing supported file extension");
  }
  const ext = fileName.slice(lastDot + 1).toLowerCase();
  const format = EXTENSION_MAP[ext];
  if (!format) {
    throw new ImportValidationError("UNSUPPORTED_FORMAT", `Unsupported file extension: .${ext}`);
  }
  return format;
}

function maxBytesForFormat(format: BookFormat): number {
  return format === "epub" || format === "pdf"
    ? IMPORT_LIMITS.maxBinaryFileBytes
    : IMPORT_LIMITS.maxTextFileBytes;
}

const HEX_LUT: readonly string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, "0"),
);

function bytesToHex(view: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += HEX_LUT[view[i] ?? 0];
  }
  return hex;
}

function toDigestBuffer(bytes: Uint8Array): ArrayBuffer {
  // Zero-copy fast path when the view spans an entire ArrayBuffer (avoids duplicating up to 50 MiB).
  if (
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength
  ) {
    return bytes.buffer;
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await getSubtleCrypto().digest("SHA-256", toDigestBuffer(bytes));
  return bytesToHex(new Uint8Array(digest));
}

function validateText(bytes: Uint8Array): void {
  if (isKnownBinaryExecutable(bytes)) {
    throw new ImportValidationError(
      "INVALID_TEXT_ENCODING",
      "Executable binary header detected in text file",
    );
  }
  if (hasUtf16Bom(bytes)) {
    // Reject odd trailing byte for UTF-16
    if (bytes.length % 2 !== 0) {
      throw new ImportValidationError("INVALID_TEXT_ENCODING", "Truncated UTF-16 byte sequence");
    }
    return;
  }
  // Check for null bytes
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x00) {
      throw new ImportValidationError("INVALID_TEXT_ENCODING", "Null byte detected in text file");
    }
  }
  try {
    createUtf8Decoder(true).decode(bytes);
  } catch {
    throw new ImportValidationError("INVALID_TEXT_ENCODING", "Invalid UTF-8 byte sequence");
  }
}

const NAMED_BASIC_ENTITIES = new Map<string, string>([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
]);

const BASIC_ENTITY_RE = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;

function decodeBasicEntities(value: string): string {
  return value
    .replace(BASIC_ENTITY_RE, (match, named?: string, dec?: string, hex?: string) => {
      if (named !== undefined) {
        return NAMED_BASIC_ENTITIES.get(named) ?? match;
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
    })
    .replace(/\s+/g, " ")
    .trim();
}

function stripMarkup(value: string): string {
  return decodeBasicEntities(value.replace(/<[^>]+>/g, " "));
}

function parseHtmlMetadata(sample: string): ExtractedImportMetadata | undefined {
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(sample);
  const rawTitle = titleMatch?.[1] ? stripMarkup(titleMatch[1]).slice(0, 500) : "";
  if (!rawTitle) {
    return undefined;
  }
  return { title: rawTitle };
}

function parseOpfMetadata(opfXml: string): ExtractedImportMetadata | undefined {
  const titleMatch =
    /<(?:[a-zA-Z0-9_-]+:)?title\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?title>/i.exec(opfXml);
  const rawTitle = titleMatch?.[1] ? stripMarkup(titleMatch[1]).slice(0, 500) : "";

  const authors: string[] = [];
  const seenAuthors = new Set<string>();
  const creatorRe =
    /<(?:[a-zA-Z0-9_-]+:)?creator\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?creator>/gi;
  let creatorMatch: RegExpExecArray | null = creatorRe.exec(opfXml);
  while (creatorMatch !== null && authors.length < 50) {
    const cleaned = creatorMatch[1] ? stripMarkup(creatorMatch[1]).slice(0, 200) : "";
    if (cleaned.length > 0 && !seenAuthors.has(cleaned.toLowerCase())) {
      seenAuthors.add(cleaned.toLowerCase());
      authors.push(cleaned);
    }
    creatorMatch = creatorRe.exec(opfXml);
  }

  const langMatch =
    /<(?:[a-zA-Z0-9_-]+:)?language\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?language>/i.exec(opfXml);
  const rawLang = langMatch?.[1] ? stripMarkup(langMatch[1]).slice(0, 35) : "";
  const language = rawLang.length >= 2 ? rawLang : undefined;

  const descMatch =
    /<(?:[a-zA-Z0-9_-]+:)?description\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?description>/i.exec(
      opfXml,
    );
  const rawDesc = descMatch?.[1] ? stripMarkup(descMatch[1]).slice(0, 10000) : "";
  const description = rawDesc.length > 0 ? rawDesc : undefined;

  if (!rawTitle && authors.length === 0 && !language && !description) {
    return undefined;
  }

  return {
    ...(rawTitle ? { title: rawTitle } : {}),
    ...(authors.length > 0 ? { authors } : {}),
    ...(language !== undefined ? { language } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

function validateHtml(bytes: Uint8Array): ExtractedImportMetadata | undefined {
  if (isKnownBinaryExecutable(bytes)) {
    throw new ImportValidationError(
      "INVALID_MAGIC_BYTES",
      "Executable binary header detected in HTML file",
    );
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0x00) {
      throw new ImportValidationError("INVALID_MAGIC_BYTES", "Binary null byte detected in HTML");
    }
  }
  const sample = decodeUtf8Loose(bytes.subarray(0, Math.min(bytes.length, 4096)));
  if (!HTML_SNIFF_RE.test(sample)) {
    throw new ImportValidationError("INVALID_MAGIC_BYTES", "File does not look like HTML content");
  }
  return parseHtmlMetadata(sample);
}

function validatePdf(bytes: Uint8Array): void {
  if (!hasPrefix(bytes, PDF_HEADER_BYTES)) {
    throw new ImportValidationError("INVALID_MAGIC_BYTES", "PDF missing %PDF- header signature");
  }
  const tailStart = Math.max(0, bytes.length - 4096);
  const tail = decodeAscii(bytes, tailStart, bytes.length);
  if (!tail.includes("%%EOF")) {
    throw new ImportValidationError("CORRUPT_PDF", "PDF missing %%EOF end-of-file marker");
  }
  // Scan ASCII bytes for /Encrypt dictionary entry
  const content = decodeAscii(bytes);
  if (/\/Encrypt\b/.test(content)) {
    throw new ImportValidationError("DRM_PROTECTED", "PDF is encrypted or password-protected");
  }
}

interface CentralDirEntry {
  readonly name: string;
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  readonly externalAttrs: number;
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

function parseZipCentralDirectory(bytes: Uint8Array): CentralDirEntry[] {
  // Find End of Central Directory (EOCD) signature 0x06054b50 within last 65557 bytes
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
  if (eocdOffset < 0) {
    throw new ImportValidationError("CORRUPT_ARCHIVE", "ZIP central directory EOCD not found");
  }

  const totalEntries = readUint16LE(bytes, eocdOffset + 10);
  const cdSize = readUint32LE(bytes, eocdOffset + 12);
  const cdOffset = readUint32LE(bytes, eocdOffset + 16);

  if (cdOffset + cdSize > bytes.length || cdOffset > eocdOffset) {
    throw new ImportValidationError("CORRUPT_ARCHIVE", "ZIP central directory bounds are invalid");
  }
  if (totalEntries > IMPORT_LIMITS.maxZipEntries) {
    throw new ImportValidationError(
      "ZIP_TOO_MANY_ENTRIES",
      `EPUB archive exceeds max entry count (${IMPORT_LIMITS.maxZipEntries})`,
    );
  }

  const entries: CentralDirEntry[] = [];
  let cursor = cdOffset;
  const cdEnd = cdOffset + cdSize;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdEnd || readUint32LE(bytes, cursor) !== 0x02014b50) {
      throw new ImportValidationError("CORRUPT_ARCHIVE", "Corrupt ZIP central directory entry");
    }
    const compressedSize = readUint32LE(bytes, cursor + 20);
    const uncompressedSize = readUint32LE(bytes, cursor + 24);
    const nameLen = readUint16LE(bytes, cursor + 28);
    const extraLen = readUint16LE(bytes, cursor + 30);
    const commentLen = readUint16LE(bytes, cursor + 32);
    const externalAttrs = readUint32LE(bytes, cursor + 38);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > cdEnd) {
      throw new ImportValidationError("CORRUPT_ARCHIVE", "Truncated ZIP entry filename");
    }
    const name = decodeUtf8Loose(bytes.subarray(nameStart, nameEnd));
    entries.push({ name, compressedSize, uncompressedSize, externalAttrs });
    cursor = nameEnd + extraLen + commentLen;
  }

  return entries;
}

function validateArchiveEntryPath(name: string, seenLower: Set<string>): void {
  if (name.length === 0 || hasControlChars(name)) {
    throw new ImportValidationError("UNSAFE_ARCHIVE_PATH", "Archive entry path is invalid");
  }
  if (name.includes("\\")) {
    throw new ImportValidationError("UNSAFE_ARCHIVE_PATH", "Backslash in archive entry path");
  }
  if (name.startsWith("/") || WINDOWS_ABS_PATH_RE.test(name)) {
    throw new ImportValidationError("UNSAFE_ARCHIVE_PATH", "Absolute path in archive entry");
  }
  const normalized = name.endsWith("/") ? name.slice(0, -1) : name;
  const segments = normalized.split("/");
  if (segments.some((seg) => seg === "..")) {
    throw new ImportValidationError("UNSAFE_ARCHIVE_PATH", "Path traversal segment in archive");
  }
  if (segments.length > IMPORT_LIMITS.maxZipPathDepth) {
    throw new ImportValidationError(
      "ZIP_PATH_TOO_DEEP",
      `Archive path exceeds max depth (${IMPORT_LIMITS.maxZipPathDepth})`,
    );
  }
  const lower = normalized.toLowerCase();
  if (seenLower.has(lower)) {
    throw new ImportValidationError(
      "DUPLICATE_ARCHIVE_PATH",
      `Duplicate case-insensitive archive path: ${name}`,
    );
  }
  seenLower.add(lower);
}

function isSymlinkEntry(externalAttrs: number): boolean {
  const unixMode = (externalAttrs >>> 16) & 0o170000;
  return unixMode === 0o120000;
}

function assertCompressionRatio(uncompressed: number, compressed: number): void {
  if (uncompressed < IMPORT_LIMITS.zipRatioCheckThresholdBytes) return;
  if (compressed === 0 || uncompressed / compressed > IMPORT_LIMITS.maxZipCompressionRatio) {
    throw new ImportValidationError(
      "ZIP_BOMB_RATIO",
      "Archive entry exceeds maximum safe compression ratio",
    );
  }
}

function assertSafeXml(xmlText: string, entryName: string): void {
  if (UNSAFE_XML_ENTITY_RE.test(xmlText)) {
    throw new ImportValidationError(
      "UNSAFE_XML_ENTITY",
      `Disallowed XML entity or external DTD declaration in ${entryName}`,
    );
  }
}

function assertNoContentDrm(encryptionXml: string): void {
  const encryptedDataBlocks = encryptionXml.match(
    /<(?:[a-zA-Z0-9_-]+:)?EncryptedData\b[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?EncryptedData>/gi,
  );
  if (!encryptedDataBlocks || encryptedDataBlocks.length === 0) {
    // Unknown or malformed encryption.xml structure: fail closed
    if (/EncryptedData/i.test(encryptionXml)) {
      throw new ImportValidationError("DRM_PROTECTED", "EPUB contains encrypted content");
    }
    return;
  }
  for (const block of encryptedDataBlocks) {
    const algoMatch = /EncryptionMethod\b[^>]*\bAlgorithm\s*=\s*["']([^"']+)["']/i.exec(block);
    const algo = algoMatch?.[1]?.trim();
    if (!algo || !FONT_OBFUSCATION_ALGORITHMS.has(algo)) {
      throw new ImportValidationError("DRM_PROTECTED", "EPUB contains DRM-protected content");
    }
  }
}

function shouldInspectXmlEntry(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower === "mimetype" ||
    lower === "meta-inf/container.xml" ||
    lower === "meta-inf/encryption.xml" ||
    lower.endsWith(".opf") ||
    lower.endsWith(".ncx") ||
    lower.endsWith(".xml") ||
    lower.endsWith(".xhtml")
  );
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

function validateEpub(bytes: Uint8Array): ExtractedImportMetadata | undefined {
  if (!hasPrefix(bytes, ZIP_LOCAL_HEADER)) {
    throw new ImportValidationError("INVALID_MAGIC_BYTES", "EPUB missing ZIP PK header signature");
  }

  const entries = parseZipCentralDirectory(bytes);
  const entryMap = new Map<string, CentralDirEntry>();
  const seenLower = new Set<string>();
  let totalDeclaredUncompressed = 0;

  for (const entry of entries) {
    validateArchiveEntryPath(entry.name, seenLower);
    if (isSymlinkEntry(entry.externalAttrs)) {
      throw new ImportValidationError("UNSAFE_ARCHIVE_PATH", "Symlink entry disallowed in EPUB");
    }
    if (entry.uncompressedSize > IMPORT_LIMITS.maxZipEntryUncompressedBytes) {
      throw new ImportValidationError(
        "ZIP_ENTRY_TOO_LARGE",
        `EPUB entry exceeds max size (${IMPORT_LIMITS.maxZipEntryUncompressedBytes} bytes)`,
      );
    }
    totalDeclaredUncompressed += entry.uncompressedSize;
    if (totalDeclaredUncompressed > IMPORT_LIMITS.maxZipTotalUncompressedBytes) {
      throw new ImportValidationError(
        "ZIP_TOTAL_TOO_LARGE",
        `EPUB total uncompressed size exceeds limit (${IMPORT_LIMITS.maxZipTotalUncompressedBytes} bytes)`,
      );
    }
    assertCompressionRatio(entry.uncompressedSize, entry.compressedSize);
    entryMap.set(entry.name.toLowerCase(), entry);
  }

  if (!entryMap.has("mimetype")) {
    throw new ImportValidationError("INVALID_MAGIC_BYTES", "EPUB archive missing mimetype entry");
  }
  if (!entryMap.has("meta-inf/container.xml")) {
    throw new ImportValidationError(
      "INVALID_MAGIC_BYTES",
      "EPUB archive missing META-INF/container.xml",
    );
  }

  // Bounded streaming inflate using fflate Unzip for all entries to guard against forged headers
  let totalActualUncompressed = 0;
  let caughtError: ImportValidationError | null = null;
  let mimetypeText: string | null = null;
  let encryptionXmlText: string | null = null;
  let containerXmlText: string | null = null;
  let opfXmlText: string | null = null;

  const unzip = new Unzip((file) => {
    if (caughtError) return;
    const lowerName = file.name.toLowerCase();
    const cdEntry = entryMap.get(lowerName);
    const compressedSize = cdEntry?.compressedSize ?? 0;
    const keepBytes = shouldInspectXmlEntry(file.name);
    const chunks: Uint8Array[] = [];
    let entryBytes = 0;

    file.ondata = (err, chunk, final) => {
      if (caughtError) return;
      if (err) {
        caughtError = new ImportValidationError("CORRUPT_ARCHIVE", "Failed to inflate EPUB entry");
        return;
      }
      entryBytes += chunk.byteLength;
      totalActualUncompressed += chunk.byteLength;

      if (entryBytes > IMPORT_LIMITS.maxZipEntryUncompressedBytes) {
        caughtError = new ImportValidationError(
          "ZIP_ENTRY_TOO_LARGE",
          "EPUB entry exceeded max uncompressed size during inflate",
        );
        return;
      }
      if (totalActualUncompressed > IMPORT_LIMITS.maxZipTotalUncompressedBytes) {
        caughtError = new ImportValidationError(
          "ZIP_TOTAL_TOO_LARGE",
          "EPUB exceeded max total uncompressed size during inflate",
        );
        return;
      }
      if (entryBytes >= IMPORT_LIMITS.zipRatioCheckThresholdBytes) {
        if (
          compressedSize === 0 ||
          entryBytes / compressedSize > IMPORT_LIMITS.maxZipCompressionRatio
        ) {
          caughtError = new ImportValidationError(
            "ZIP_BOMB_RATIO",
            "EPUB entry exceeded max compression ratio during inflate",
          );
          return;
        }
      }

      if (keepBytes && chunk.byteLength > 0) {
        chunks.push(chunk);
      }

      if (final && keepBytes) {
        const text = decodeUtf8Loose(concatChunks(chunks, entryBytes));
        if (lowerName === "mimetype") {
          mimetypeText = text.trim();
        } else if (lowerName === "meta-inf/container.xml") {
          containerXmlText = text;
          try {
            assertSafeXml(text, file.name);
          } catch (xmlErr) {
            caughtError = xmlErr as ImportValidationError;
          }
        } else if (lowerName === "meta-inf/encryption.xml") {
          encryptionXmlText = text;
          try {
            assertSafeXml(text, file.name);
          } catch (xmlErr) {
            caughtError = xmlErr as ImportValidationError;
          }
        } else {
          if (lowerName.endsWith(".opf") && opfXmlText === null) {
            opfXmlText = text;
          }
          try {
            assertSafeXml(text, file.name);
          } catch (xmlErr) {
            caughtError = xmlErr as ImportValidationError;
          }
        }
      }
    };

    file.start();
  });

  unzip.register(UnzipInflate);
  try {
    unzip.push(bytes, true);
  } catch (err) {
    if (err instanceof ImportValidationError) throw err;
    throw new ImportValidationError("CORRUPT_ARCHIVE", "Corrupt EPUB ZIP stream");
  }

  if (caughtError) {
    throw caughtError;
  }

  if (mimetypeText !== "application/epub+zip") {
    throw new ImportValidationError(
      "INVALID_MAGIC_BYTES",
      "EPUB mimetype entry is not application/epub+zip",
    );
  }
  if (containerXmlText === null) {
    throw new ImportValidationError(
      "CORRUPT_ARCHIVE",
      "EPUB META-INF/container.xml could not be read",
    );
  }
  if (encryptionXmlText !== null) {
    assertNoContentDrm(encryptionXmlText);
  }
  return opfXmlText !== null ? parseOpfMetadata(opfXmlText) : undefined;
}

export async function validateImportFile(input: ImportFileInput): Promise<ValidatedImportResult> {
  const fileName = "bytes" in input ? input.fileName : input.name;
  const format = detectFormatFromExtension(fileName);
  const maxBytes = maxBytesForFormat(format);

  const declaredSize = "bytes" in input ? input.bytes.byteLength : input.size;
  if (declaredSize === 0) {
    throw new ImportValidationError("EMPTY_FILE", "File is empty");
  }
  if (declaredSize > maxBytes) {
    throw new ImportValidationError(
      "FILE_TOO_LARGE",
      `File exceeds max size for ${format.toUpperCase()} (${maxBytes} bytes)`,
    );
  }

  const bytes = "bytes" in input ? input.bytes : new Uint8Array(await input.arrayBuffer());
  if (bytes.byteLength === 0) {
    throw new ImportValidationError("EMPTY_FILE", "File is empty");
  }
  if (bytes.byteLength > maxBytes) {
    throw new ImportValidationError(
      "FILE_TOO_LARGE",
      `File exceeds max size for ${format.toUpperCase()} (${maxBytes} bytes)`,
    );
  }

  let metadata: ExtractedImportMetadata | undefined;
  switch (format) {
    case "epub":
      metadata = validateEpub(bytes);
      break;
    case "pdf":
      validatePdf(bytes);
      break;
    case "txt":
      validateText(bytes);
      break;
    case "html":
      metadata = validateHtml(bytes);
      break;
  }

  const contentFingerprint = await computeSha256Hex(bytes);

  return {
    format,
    fileName,
    byteLength: bytes.byteLength,
    contentFingerprint,
    ...(metadata !== undefined ? { metadata } : {}),
  };
}
