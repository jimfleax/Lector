import type { DesktopBookFormat, DesktopLibraryBook } from "@lector/contracts";
import type { LectorDesktopBridge } from "@/desktop-bridge.js";

export const FORMAT_MIME_TYPES: Record<DesktopBookFormat, string> = {
  txt: "text/plain;charset=utf-8",
  html: "text/html;charset=utf-8",
  epub: "application/epub+zip",
  pdf: "application/pdf",
};

const BASE64_CHUNK_SIZE = 0x8000;

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) {
    return "";
  }
  const parts: string[] = [];
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_CHUNK_SIZE) {
    const slice = bytes.subarray(offset, offset + BASE64_CHUNK_SIZE);
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(""));
}

export function base64ToBytes(base64: string): Uint8Array {
  if (base64.length === 0) {
    return new Uint8Array(0);
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export interface PersistBookMeta {
  readonly title?: string;
  readonly author?: string;
}

export async function persistBookToDesktop(
  bridge: LectorDesktopBridge,
  file: File,
  meta?: PersistBookMeta,
): Promise<DesktopLibraryBook> {
  if (typeof bridge.importBookBytes !== "function") {
    throw new Error("Saving books isn’t supported in this version of the desktop app.");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentBase64 = bytesToBase64(bytes);
  const result = await bridge.importBookBytes({
    originalFilename: file.name,
    contentBase64,
    ...(meta?.title ? { title: meta.title } : {}),
    ...(meta?.author ? { author: meta.author } : {}),
  });
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return result.data;
}

export function decodeDesktopBookToFile(data: {
  readonly originalFilename: string;
  readonly format: DesktopBookFormat;
  readonly content: string;
  readonly encoding?: "utf8" | "base64";
  readonly contentBase64?: string;
}): File {
  const mimeType = FORMAT_MIME_TYPES[data.format] ?? "application/octet-stream";

  if (data.encoding === "base64" || data.format === "epub" || data.format === "pdf") {
    const encoded = data.contentBase64 ?? data.content;
    const bytes = base64ToBytes(encoded);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return new File([copy.buffer], data.originalFilename, { type: mimeType });
  }

  return new File([data.content], data.originalFilename, { type: mimeType });
}

export async function readBookFromDesktop(
  bridge: LectorDesktopBridge,
  bookId: string,
): Promise<File> {
  const result = await bridge.readBook({ bookId });
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return decodeDesktopBookToFile(result.data);
}
