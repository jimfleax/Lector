import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, extname, join, resolve, sep } from "node:path";

export type DesktopBookFormat = "txt" | "epub" | "pdf" | "html";

export interface DesktopLibraryBook {
  bookId: string;
  originalFilename: string;
  format: DesktopBookFormat;
  sizeBytes: number;
  sha256: string;
  importedAt: string;
  title?: string;
  author?: string;
}

export class DuplicateDesktopBookError extends Error {
  readonly code = "DUPLICATE_BOOK" as const;
  readonly existingBook: DesktopLibraryBook;

  constructor(existingBook: DesktopLibraryBook) {
    super(
      `Duplicate file rejected: identical content is already stored in library as "${existingBook.originalFilename}" (${existingBook.bookId})`,
    );
    this.name = "DuplicateDesktopBookError";
    this.existingBook = existingBook;
  }
}

export interface ImportBookOptions {
  maxBytes?: number;
  bookId?: string;
  now?: Date;
  title?: string;
  author?: string;
}

export const DEFAULT_MAX_BOOK_BYTES = 50 * 1024 * 1024;
export const ALLOWED_BOOK_EXTENSIONS = Object.freeze([".txt", ".epub", ".pdf", ".html"] as const);
export const LIBRARY_INDEX_FILENAME = "index.json";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_FORMATS = new Set<string>(["txt", "epub", "pdf", "html"]);

interface LibraryManifest {
  version: 1;
  books: DesktopLibraryBook[];
}

function assertNoNullBytes(value: string, label: string): void {
  if (value.includes("\0")) {
    throw new Error(`${label} must not contain null bytes`);
  }
}

function assertValidBookId(bookId: string): void {
  if (typeof bookId !== "string" || bookId.length === 0) {
    throw new Error("Invalid bookId: expected non-empty UUID string");
  }
  assertNoNullBytes(bookId, "bookId");
  if (!UUID_REGEX.test(bookId)) {
    throw new Error("Invalid bookId: expected UUID format");
  }
}

function assertInsideLibraryDir(libraryDir: string, candidatePath: string): string {
  const root = resolve(libraryDir);
  const resolved = resolve(candidatePath);
  const prefix = root.endsWith(sep) ? root : `${root}${sep}`;
  if (!resolved.startsWith(prefix)) {
    throw new Error("Resolved path escapes managed library directory");
  }
  return resolved;
}

function sanitizeOriginalFilename(sourcePath: string, format: DesktopBookFormat): string {
  const rawBase = basename(sourcePath);
  const cleaned = rawBase.replaceAll("\0", "").replaceAll("/", "_").replaceAll("\\", "_").trim();
  if (cleaned.length === 0 || cleaned === "." || cleaned === "..") {
    return `book.${format}`;
  }
  if (cleaned.length <= 255) {
    return cleaned;
  }
  const suffix = `.${format}`;
  return `${cleaned.slice(0, 255 - suffix.length)}${suffix}`;
}

function sha256Hex(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

function atomicWriteFile(targetPath: string, tmpPath: string, data: Uint8Array | string): void {
  try {
    writeFileSync(tmpPath, data, { mode: 0o600 });
    renameSync(tmpPath, targetPath);
    chmodSync(targetPath, 0o600);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error;
  }
}

function readManifest(libraryDir: string): LibraryManifest {
  const indexPath = assertInsideLibraryDir(libraryDir, join(libraryDir, LIBRARY_INDEX_FILENAME));
  if (!existsSync(indexPath)) {
    return { version: 1, books: [] };
  }
  const stat = lstatSync(indexPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Library index must be a regular file");
  }
  const parsed = JSON.parse(readFileSync(indexPath, "utf8")) as unknown;
  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("books" in parsed) ||
    !Array.isArray((parsed as { books: unknown }).books)
  ) {
    throw new Error("Invalid library index manifest");
  }
  const books = (parsed as { books: DesktopLibraryBook[] }).books;
  return { version: 1, books };
}

function writeManifest(libraryDir: string, books: DesktopLibraryBook[]): void {
  mkdirSync(libraryDir, { recursive: true, mode: 0o700 });
  const indexPath = assertInsideLibraryDir(libraryDir, join(libraryDir, LIBRARY_INDEX_FILENAME));
  const tmpPath = assertInsideLibraryDir(
    libraryDir,
    join(libraryDir, `${LIBRARY_INDEX_FILENAME}.${randomUUID()}.tmp`),
  );
  const manifest: LibraryManifest = { version: 1, books };
  atomicWriteFile(indexPath, tmpPath, JSON.stringify(manifest, null, 2));
}

function readRegularFileNoFollow(filePath: string, maxBytes: number): Buffer {
  const preStat = lstatSync(filePath);
  if (preStat.isSymbolicLink()) {
    throw new Error("Symlinks are not allowed for book imports");
  }
  if (preStat.isDirectory()) {
    throw new Error("Directories are not allowed for book imports");
  }
  if (!preStat.isFile()) {
    throw new Error("Source path must be a regular file");
  }
  if (preStat.size > maxBytes) {
    throw new Error(`File size ${preStat.size} exceeds maxBytes limit of ${maxBytes}`);
  }

  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);
  const fd = openSync(filePath, flags);
  try {
    const fdStat = fstatSync(fd);
    if (!fdStat.isFile()) {
      throw new Error("Source path must be a regular file");
    }
    if (fdStat.size > maxBytes) {
      throw new Error(`File size ${fdStat.size} exceeds maxBytes limit of ${maxBytes}`);
    }
    const content = readFileSync(fd);
    if (content.byteLength > maxBytes) {
      throw new Error(`File size ${content.byteLength} exceeds maxBytes limit of ${maxBytes}`);
    }
    return content;
  } finally {
    closeSync(fd);
  }
}

function findDuplicateBook(
  books: readonly DesktopLibraryBook[],
  sizeBytes: number,
  sha256: string,
  excludeBookId: string,
): DesktopLibraryBook | null {
  const normalizedHash = sha256.toLowerCase();
  for (const existing of books) {
    if (existing.bookId === excludeBookId) {
      continue;
    }
    // Fast size pre-check skips hash comparison for all non-matching byte lengths.
    if (existing.sizeBytes !== sizeBytes) {
      continue;
    }
    if (typeof existing.sha256 === "string" && existing.sha256.toLowerCase() === normalizedHash) {
      return existing;
    }
  }
  return null;
}

export function importBookFromPath(
  libraryDir: string,
  sourcePath: string,
  options: ImportBookOptions = {},
): DesktopLibraryBook {
  if (typeof libraryDir !== "string" || libraryDir.trim().length === 0) {
    throw new Error("libraryDir must be a non-empty string");
  }
  if (typeof sourcePath !== "string" || sourcePath.trim().length === 0) {
    throw new Error("sourcePath must be a non-empty string");
  }
  assertNoNullBytes(libraryDir, "libraryDir");
  assertNoNullBytes(sourcePath, "sourcePath");

  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BOOK_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new Error("maxBytes must be a non-negative integer");
  }

  const ext = extname(sourcePath).toLowerCase();
  if (!ALLOWED_BOOK_EXTENSIONS.includes(ext as (typeof ALLOWED_BOOK_EXTENSIONS)[number])) {
    throw new Error(
      `Unsupported file extension "${ext || "(none)"}". Allowed: ${ALLOWED_BOOK_EXTENSIONS.join(", ")}`,
    );
  }
  const format = ext.slice(1) as DesktopBookFormat;

  const bookId = options.bookId ?? randomUUID();
  assertValidBookId(bookId);

  const bytes = readRegularFileNoFollow(sourcePath, maxBytes);
  const expectedHash = sha256Hex(bytes);

  const manifest = readManifest(libraryDir);
  const duplicate = findDuplicateBook(manifest.books, bytes.byteLength, expectedHash, bookId);
  if (duplicate !== null) {
    throw new DuplicateDesktopBookError(duplicate);
  }

  mkdirSync(libraryDir, { recursive: true, mode: 0o700 });
  const targetPath = assertInsideLibraryDir(libraryDir, join(libraryDir, `${bookId}.${format}`));
  const tmpPath = assertInsideLibraryDir(libraryDir, join(libraryDir, `${bookId}.tmp`));

  try {
    writeFileSync(tmpPath, bytes, { mode: 0o600 });
    const written = readFileSync(tmpPath);
    if (written.byteLength !== bytes.byteLength || sha256Hex(written) !== expectedHash) {
      throw new Error("Copied book integrity verification failed");
    }
    renameSync(tmpPath, targetPath);
    chmodSync(targetPath, 0o600);
  } catch (error) {
    try {
      if (existsSync(tmpPath)) {
        unlinkSync(tmpPath);
      }
    } catch {
      // Best-effort cleanup of temp file.
    }
    throw error;
  }

  const entry: DesktopLibraryBook = {
    bookId,
    originalFilename: sanitizeOriginalFilename(sourcePath, format),
    format,
    sizeBytes: bytes.byteLength,
    sha256: expectedHash,
    importedAt: (options.now ?? new Date()).toISOString(),
    ...(options.title ? { title: options.title } : {}),
    ...(options.author ? { author: options.author } : {}),
  };

  const nextBooks = manifest.books.filter((book) => book.bookId !== bookId);
  nextBooks.push(entry);
  writeManifest(libraryDir, nextBooks);

  return entry;
}

export function listLibraryBooks(libraryDir: string): DesktopLibraryBook[] {
  if (typeof libraryDir !== "string" || libraryDir.trim().length === 0) {
    throw new Error("libraryDir must be a non-empty string");
  }
  assertNoNullBytes(libraryDir, "libraryDir");
  return [...readManifest(libraryDir).books];
}

export function readLibraryBookBytes(libraryDir: string, bookId: string): Buffer {
  if (typeof libraryDir !== "string" || libraryDir.trim().length === 0) {
    throw new Error("libraryDir must be a non-empty string");
  }
  assertNoNullBytes(libraryDir, "libraryDir");
  assertValidBookId(bookId);

  const manifest = readManifest(libraryDir);
  const entry = manifest.books.find((book) => book.bookId === bookId);
  if (!entry) {
    throw new Error(`Book not found in managed library: ${bookId}`);
  }
  if (!ALLOWED_FORMATS.has(entry.format)) {
    throw new Error(`Unsupported book format in library index: ${entry.format}`);
  }

  const targetPath = assertInsideLibraryDir(
    libraryDir,
    join(libraryDir, `${entry.bookId}.${entry.format}`),
  );
  const stat = lstatSync(targetPath);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("Managed book file must be a regular file");
  }
  return readFileSync(targetPath);
}

export function deleteLibraryBook(libraryDir: string, bookId: string): boolean {
  if (typeof libraryDir !== "string" || libraryDir.trim().length === 0) {
    throw new Error("libraryDir must be a non-empty string");
  }
  assertNoNullBytes(libraryDir, "libraryDir");
  assertValidBookId(bookId);

  const manifest = readManifest(libraryDir);
  const entry = manifest.books.find((book) => book.bookId === bookId);
  if (!entry) {
    return false;
  }

  if (ALLOWED_FORMATS.has(entry.format)) {
    const targetPath = assertInsideLibraryDir(
      libraryDir,
      join(libraryDir, `${entry.bookId}.${entry.format}`),
    );
    if (existsSync(targetPath)) {
      const stat = lstatSync(targetPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new Error("Managed book file must be a regular file");
      }
      unlinkSync(targetPath);
    }
  }

  const nextBooks = manifest.books.filter((book) => book.bookId !== bookId);
  writeManifest(libraryDir, nextBooks);
  return true;
}
