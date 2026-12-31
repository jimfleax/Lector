import type { BookRecord, BookSource } from "@lector/contracts";

/**
 * Returns the first Google Drive source attached to a book record, if present.
 */
export function findGoogleDriveSource(book: Pick<BookRecord, "sources">): BookSource | undefined {
  return book.sources.find(
    (source) => source.kind === "google_drive" && typeof source.driveFileId === "string",
  );
}

/**
 * Returns true when a book record has a backed-up Google Drive source.
 */
export function hasGoogleDriveSource(book: Pick<BookRecord, "sources">): boolean {
  return findGoogleDriveSource(book) !== undefined;
}
