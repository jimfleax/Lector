/**
 * @lector/reader-text — Text encoding detection, normalization, and quote anchors.
 *
 * Zero node:* imports; uses standard Web TextDecoder via globalThis.
 */
import type { TextQuoteAnchor } from "@lector/reader-core";

export type DetectedEncoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

export interface EncodingDetection {
  readonly encoding: DetectedEncoding;
  readonly hasBom: boolean;
  readonly bomLength: number;
}

export interface DecodedTextResult {
  readonly text: string;
  readonly encoding: DetectedEncoding;
  readonly hasBom: boolean;
  readonly byteLength: number;
}

interface TextDecoderLike {
  decode(input?: Uint8Array): string;
}

interface TextDecoderCtorLike {
  new (label?: string, options?: { fatal?: boolean }): TextDecoderLike;
}

export class TextEncodingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TextEncodingError";
  }
}

function createDecoder(label: string, fatal: boolean): TextDecoderLike {
  const Ctor = (globalThis as { TextDecoder?: TextDecoderCtorLike }).TextDecoder;
  if (!Ctor) {
    throw new TextEncodingError("TextDecoder is not available in this runtime");
  }
  return new Ctor(label, { fatal });
}

export function detectEncoding(bytes: Uint8Array): EncodingDetection {
  if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return { encoding: "utf-8", hasBom: true, bomLength: 3 };
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { encoding: "utf-16le", hasBom: true, bomLength: 2 };
  }
  if (bytes.byteLength >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { encoding: "utf-16be", hasBom: true, bomLength: 2 };
  }
  return { encoding: "utf-8", hasBom: false, bomLength: 0 };
}

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function hasNullByte(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i += 1) {
    if (bytes[i] === 0x00) {
      return true;
    }
  }
  return false;
}

function tryUtf16Fallback(bytes: Uint8Array): { encoding: DetectedEncoding; text: string } | null {
  if (bytes.byteLength < 2 || bytes.byteLength % 2 !== 0) {
    return null;
  }
  let evenNulls = 0;
  let oddNulls = 0;
  for (let i = 0; i < bytes.byteLength; i += 2) {
    if (bytes[i] === 0x00) evenNulls += 1;
    if (bytes[i + 1] === 0x00) oddNulls += 1;
  }
  const pairs = bytes.byteLength / 2;
  // Require a strong UTF-16 ASCII null pattern to avoid misclassifying binary files.
  if (oddNulls / pairs >= 0.3 && evenNulls / pairs <= 0.1) {
    try {
      const text = createDecoder("utf-16le", true).decode(bytes);
      if (!text.includes("\u0000")) {
        return { encoding: "utf-16le", text };
      }
    } catch {
      return null;
    }
  }
  if (evenNulls / pairs >= 0.3 && oddNulls / pairs <= 0.1) {
    try {
      const text = createDecoder("utf-16be", true).decode(bytes);
      if (!text.includes("\u0000")) {
        return { encoding: "utf-16be", text };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function hasDisallowedControlBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const b = bytes[i] ?? 0;
    if (b <= 0x08 || b === 0x0b || (b >= 0x0e && b <= 0x1f)) {
      return true;
    }
  }
  return false;
}

function tryWindows1252Fallback(
  bytes: Uint8Array,
): { encoding: DetectedEncoding; text: string } | null {
  if (bytes.byteLength === 0 || hasDisallowedControlBytes(bytes)) {
    return null;
  }
  try {
    const text = createDecoder("windows-1252", true).decode(bytes);
    return { encoding: "windows-1252", text };
  } catch {
    return null;
  }
}

export function decodeTextBytes(bytes: Uint8Array): DecodedTextResult {
  const { encoding, hasBom, bomLength } = detectEncoding(bytes);
  const payload = bomLength > 0 ? bytes.subarray(bomLength) : bytes;

  if (encoding === "utf-16le" || encoding === "utf-16be") {
    try {
      const raw = createDecoder(encoding, true).decode(payload);
      return {
        text: normalizeLineEndings(raw),
        encoding,
        hasBom,
        byteLength: bytes.byteLength,
      };
    } catch {
      throw new TextEncodingError(`Invalid ${encoding.toUpperCase()} byte sequence`);
    }
  }

  if (hasNullByte(payload)) {
    const fallback = hasBom ? null : tryUtf16Fallback(payload);
    if (fallback) {
      return {
        text: normalizeLineEndings(fallback.text),
        encoding: fallback.encoding,
        hasBom: false,
        byteLength: bytes.byteLength,
      };
    }
    throw new TextEncodingError("Binary null bytes detected in text input");
  }

  try {
    const raw = createDecoder("utf-8", true).decode(payload);
    return {
      text: normalizeLineEndings(raw),
      encoding: "utf-8",
      hasBom,
      byteLength: bytes.byteLength,
    };
  } catch {
    if (!hasBom) {
      const utf16Fallback = tryUtf16Fallback(payload);
      if (utf16Fallback) {
        return {
          text: normalizeLineEndings(utf16Fallback.text),
          encoding: utf16Fallback.encoding,
          hasBom: false,
          byteLength: bytes.byteLength,
        };
      }
      const win1252Fallback = tryWindows1252Fallback(payload);
      if (win1252Fallback) {
        return {
          text: normalizeLineEndings(win1252Fallback.text),
          encoding: win1252Fallback.encoding,
          hasBom: false,
          byteLength: bytes.byteLength,
        };
      }
    }
    throw new TextEncodingError("Invalid UTF-8 byte sequence");
  }
}

export function clampOffset(offset: number, length: number): number {
  if (!Number.isFinite(offset)) {
    return 0;
  }
  return Math.max(0, Math.min(length, Math.floor(offset)));
}

export function buildTextQuoteAnchor(
  text: string,
  startOffset: number,
  endOffset: number,
  contextLength = 32,
): TextQuoteAnchor {
  const safeStart = clampOffset(startOffset, text.length);
  const safeEnd = Math.max(safeStart, clampOffset(endOffset, text.length));
  const exact = text.slice(safeStart, safeEnd);
  const prefixStart = Math.max(0, safeStart - contextLength);
  const suffixEnd = Math.min(text.length, safeEnd + contextLength);
  const prefix = text.slice(prefixStart, safeStart);
  const suffix = text.slice(safeEnd, suffixEnd);

  return {
    exact,
    ...(prefix.length > 0 ? { prefix } : {}),
    ...(suffix.length > 0 ? { suffix } : {}),
  };
}

export function findTextQuoteOffset(
  text: string,
  quote: TextQuoteAnchor,
): { readonly startOffset: number; readonly endOffset: number } | null {
  if (!quote.exact) {
    return null;
  }

  const matches: number[] = [];
  let cursor = 0;
  while (cursor <= text.length - quote.exact.length) {
    const idx = text.indexOf(quote.exact, cursor);
    if (idx === -1) {
      break;
    }
    matches.push(idx);
    cursor = idx + 1;
  }

  if (matches.length === 0) {
    return null;
  }

  if (matches.length === 1 || (!quote.prefix && !quote.suffix)) {
    const first = matches[0];
    if (first === undefined) {
      return null;
    }
    return { startOffset: first, endOffset: first + quote.exact.length };
  }

  let bestIdx = matches[0] ?? 0;
  let bestScore = -1;

  for (const idx of matches) {
    let score = 0;
    if (quote.prefix) {
      const actualPrefix = text.slice(Math.max(0, idx - quote.prefix.length), idx);
      if (actualPrefix === quote.prefix) {
        score += 2;
      } else if (actualPrefix.endsWith(quote.prefix.slice(-Math.min(8, quote.prefix.length)))) {
        score += 1;
      }
    }
    if (quote.suffix) {
      const endIdx = idx + quote.exact.length;
      const actualSuffix = text.slice(endIdx, Math.min(text.length, endIdx + quote.suffix.length));
      if (actualSuffix === quote.suffix) {
        score += 2;
      } else if (actualSuffix.startsWith(quote.suffix.slice(0, Math.min(8, quote.suffix.length)))) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = idx;
    }
  }

  return { startOffset: bestIdx, endOffset: bestIdx + quote.exact.length };
}
