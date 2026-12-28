import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, extname, join } from "node:path";
import type { DesktopBookFormat, DesktopLibraryBook } from "@lector/contracts";
import type { DesktopBookContent } from "./ipc-handlers.js";

const INDEX_FILENAME = "index.json";

function inferFormat(filename: string): DesktopBookFormat {
  const ext = extname(filename).toLowerCase();
  if (ext === ".html" || ext === ".htm") {
    return "html";
  }
  if (ext === ".epub") {
    return "epub";
  }
  if (ext === ".pdf") {
    return "pdf";
  }
  return "txt";
}

function sanitizeFilename(rawName: string): string {
  const base = basename(rawName).replaceAll("\0", "").trim();
  if (!base || base === "." || base === "..") {
    return "untitled.txt";
  }
  return base.slice(0, 255);
}

/**
 * Minimal offline-first local library store for the W1 desktop shell.
 * Full @lector/platform-desktop integration is wired in W2 once W1a merges.
 */
export class LocalDesktopLibrary {
  private readonly libraryDir: string;
  private readonly indexPath: string;

  constructor(baseDir: string) {
    this.libraryDir = join(baseDir, "library");
    this.indexPath = join(this.libraryDir, INDEX_FILENAME);
  }

  private async ensureDir(): Promise<void> {
    await mkdir(this.libraryDir, { recursive: true });
  }

  async listBooks(): Promise<DesktopLibraryBook[]> {
    await this.ensureDir();
    try {
      const raw = await readFile(this.indexPath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as DesktopLibraryBook[]) : [];
    } catch {
      return [];
    }
  }

  private async saveIndex(books: DesktopLibraryBook[]): Promise<void> {
    await this.ensureDir();
    await writeFile(this.indexPath, JSON.stringify(books, null, 2), "utf8");
  }

  async importFromPath(sourcePath: string): Promise<DesktopLibraryBook> {
    await this.ensureDir();
    const content = await readFile(sourcePath);
    const originalFilename = sanitizeFilename(sourcePath);
    const format = inferFormat(originalFilename);
    const sha256 = createHash("sha256").update(content).digest("hex");
    const bookId = `bk_${randomUUID().replaceAll("-", "")}`;
    const storedPath = join(this.libraryDir, `${bookId}.${format}`);

    await writeFile(storedPath, content);

    const record: DesktopLibraryBook = {
      bookId,
      originalFilename,
      format,
      sizeBytes: content.byteLength,
      sha256,
      importedAt: new Date().toISOString(),
      title: originalFilename.replace(/\.[^.]+$/, ""),
    };

    const existing = await this.listBooks();
    existing.unshift(record);
    await this.saveIndex(existing);

    return record;
  }

  async readBook(bookId: string): Promise<DesktopBookContent> {
    const books = await this.listBooks();
    const record = books.find((entry) => entry.bookId === bookId);
    if (!record) {
      throw new Error("Book not found");
    }

    const storedPath = join(this.libraryDir, `${record.bookId}.${record.format}`);
    const content =
      record.format === "txt" || record.format === "html"
        ? await readFile(storedPath, "utf8")
        : `[${record.format.toUpperCase()} preview unavailable in W1 shell]`;

    return {
      bookId: record.bookId,
      originalFilename: record.originalFilename,
      format: record.format,
      content,
    };
  }

  async deleteBook(bookId: string): Promise<{ deleted: boolean }> {
    const books = await this.listBooks();
    const record = books.find((entry) => entry.bookId === bookId);
    if (!record) {
      return { deleted: false };
    }

    const storedPath = join(this.libraryDir, `${record.bookId}.${record.format}`);
    await rm(storedPath, { force: true });
    await this.saveIndex(books.filter((entry) => entry.bookId !== bookId));
    return { deleted: true };
  }
}
