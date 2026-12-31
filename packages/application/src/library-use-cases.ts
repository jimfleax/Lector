import {
  type BookCover,
  type BookFormat,
  type BookPreferencesRecord,
  type BookReadingSpeed,
  type BookRecord,
  type BookSource,
  type CollectionMembershipRecord,
  type CollectionRecord,
  type EpubLayoutPreference,
  isSupportedFormat,
  isValidReadingSpeedWpm,
  MAX_READING_SPEED_SAMPLES,
  normalizeContentFingerprint,
  type PublicId,
  type ReadingProgressRecord,
  type ReadingStatus,
  sanitizeOriginalFilename,
  shouldAdvanceProgress,
  type ThemePreference,
  validateBookTitle,
} from "@lector/domain";
import { type Actor, authorize } from "./authz.js";
import { DuplicateBookError, NotFoundError, ValidationError } from "./errors.js";
import type {
  BookPreferencesRepository,
  BookPreferencesUpdatePatch,
  BookRepository,
  BookUpdatePatch,
  CollectionMembershipRepository,
  CollectionRepository,
  CollectionUpdatePatch,
  CursorPage,
  ListBooksOptions,
  ListCollectionsOptions,
  ReadingProgressRepository,
} from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

export const BOOK_SCHEMA_VERSION = 1;
export const COLLECTION_SCHEMA_VERSION = 1;
export const READING_PROGRESS_SCHEMA_VERSION = 1;

export const DEFAULT_PAGE_LIMIT = 20;
export const MAX_PAGE_LIMIT = 100;
export const MAX_COLLECTION_NAME_LENGTH = 200;

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function validatePageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ValidationError(`Please choose between 1 and ${MAX_PAGE_LIMIT} items.`);
  }
  return limit;
}

function validateCollectionName(name: string): string {
  if (hasControlChars(name)) {
    throw new ValidationError("Collection name contains unsupported characters.");
  }
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new ValidationError("Please enter a collection name.");
  }
  if (trimmed.length > MAX_COLLECTION_NAME_LENGTH) {
    throw new ValidationError(
      `Collection name must not exceed ${MAX_COLLECTION_NAME_LENGTH} characters`,
    );
  }
  return trimmed;
}

function requireValidTitle(title: string): string {
  const result = validateBookTitle(title);
  if (!result.ok) {
    throw new ValidationError(result.reason);
  }
  return result.value;
}

function validatePositiveFinite(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isFinite(value) || value <= 0)) {
    throw new ValidationError(`${field} must be a positive finite number`);
  }
}

function validateNonNegativeFinite(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
    throw new ValidationError(`${field} must be a non-negative finite number`);
  }
}

// ---------------------------------------------------------------------------
// Books
// ---------------------------------------------------------------------------

export interface ListBooksDeps {
  readonly books: BookRepository;
}

export interface ListBooksInput extends ListBooksOptions {
  readonly actor: Actor;
}

export async function listBooks(
  deps: ListBooksDeps,
  input: ListBooksInput,
): Promise<CursorPage<BookRecord>> {
  authorize(input.actor, "book:read", { ownerId: input.actor?.userId });
  const limit = validatePageLimit(input.limit);

  if (input.format !== undefined && !isSupportedFormat(input.format)) {
    throw new ValidationError(`The ${String(input.format).toUpperCase()} format isn't supported.`);
  }

  return deps.books.listByOwner(input.actor.userId, {
    cursor: input.cursor,
    limit,
    status: input.status,
    collectionId: input.collectionId,
    format: input.format,
    search: input.search,
  });
}

export interface CreateBookDeps {
  readonly books: BookRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface CreateBookInput {
  readonly actor: Actor;
  readonly title: string;
  readonly format: BookFormat;
  readonly authors?: readonly string[] | undefined;
  readonly description?: string | undefined;
  readonly language?: string | undefined;
  readonly originalFileName?: string | undefined;
  readonly fileSizeBytes?: number | undefined;
  readonly contentFingerprint?: string | undefined;
  readonly cover?: BookCover | undefined;
  readonly sources?: readonly BookSource[] | undefined;
  readonly status?: ReadingStatus | undefined;
}

export async function createBook(
  deps: CreateBookDeps,
  input: CreateBookInput,
): Promise<BookRecord> {
  authorize(input.actor, "book:create", { ownerId: input.actor?.userId });

  const title = requireValidTitle(input.title);
  if (!isSupportedFormat(input.format)) {
    throw new ValidationError(`The ${String(input.format).toUpperCase()} format isn't supported.`);
  }

  let sanitizedFileName: string | undefined;
  if (input.originalFileName !== undefined) {
    const cleaned = sanitizeOriginalFilename(input.originalFileName);
    if (cleaned === null) {
      throw new ValidationError("That file name isn't valid.");
    }
    sanitizedFileName = cleaned;
  }

  if (
    input.fileSizeBytes !== undefined &&
    (!Number.isInteger(input.fileSizeBytes) || input.fileSizeBytes < 0)
  ) {
    throw new ValidationError("That file size looks invalid.");
  }

  let contentFingerprint: string | undefined;
  if (input.contentFingerprint !== undefined) {
    const normalized = normalizeContentFingerprint(input.contentFingerprint);
    if (normalized === null) {
      throw new ValidationError("We couldn't verify this file's details. Please try again.");
    }
    contentFingerprint = normalized;

    if (deps.books.findByContentFingerprint) {
      const existing = await deps.books.findByContentFingerprint(
        input.actor.userId,
        contentFingerprint,
      );
      if (existing !== null) {
        deps.logger.info("book.duplicate_rejected", { format: input.format });
        throw new DuplicateBookError(
          "A book with identical file content already exists in your library",
          existing.publicId,
        );
      }
    }
  }

  const now = deps.clock.now();
  const book: BookRecord = {
    publicId: deps.idGenerator.generate(),
    ownerId: input.actor.userId,
    title,
    authors: input.authors ?? [],
    description: input.description,
    language: input.language,
    format: input.format,
    originalFileName: sanitizedFileName,
    fileSizeBytes: input.fileSizeBytes,
    contentFingerprint,
    cover: input.cover,
    sources: input.sources ?? [],
    status: input.status ?? "want_to_read",
    createdAt: now,
    updatedAt: now,
    schemaVersion: BOOK_SCHEMA_VERSION,
  };

  const created = await deps.books.create(book);
  deps.logger.info("book.created", { format: created.format });
  return created;
}

export interface GetBookDeps {
  readonly books: BookRepository;
}

export interface GetBookInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
}

export async function getBook(deps: GetBookDeps, input: GetBookInput): Promise<BookRecord> {
  authorize(input.actor, "book:read", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  return book;
}

export interface UpdateBookDeps {
  readonly books: BookRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateBookInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
  readonly title?: string | undefined;
  readonly authors?: readonly string[] | undefined;
  readonly description?: string | undefined;
  readonly language?: string | undefined;
  readonly cover?: BookCover | undefined;
  readonly status?: ReadingStatus | undefined;
}

export async function updateBook(
  deps: UpdateBookDeps,
  input: UpdateBookInput,
): Promise<BookRecord> {
  authorize(input.actor, "book:update", { ownerId: input.actor?.userId });

  const title = input.title !== undefined ? requireValidTitle(input.title) : undefined;
  const patch: BookUpdatePatch = {
    title,
    authors: input.authors,
    description: input.description,
    language: input.language,
    cover: input.cover,
    status: input.status,
    updatedAt: deps.clock.now(),
  };

  const updated = await deps.books.update(input.actor.userId, input.bookId, patch);
  if (updated === null) {
    throw new NotFoundError("Book not found");
  }

  deps.logger.info("book.updated", { status: updated.status });
  return updated;
}

export interface DeleteBookDeps {
  readonly books: BookRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly progress: ReadingProgressRepository;
  readonly preferences: BookPreferencesRepository;
  readonly logger: LoggerPort;
}

export interface DeleteBookInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
}

export interface DeleteResult {
  readonly deleted: boolean;
}

/**
 * Deletes canonical book metadata (parent-first soft-delete via the repository)
 * and cascades child metadata cleanup. Never touches user binaries or external file stores.
 *
 * `MongoBookRepository.delete` atomically tombstones the book (`deletedAt` + `revision` bump)
 * and cascades `book_preferences`, `collection_memberships`, `reading_progress`,
 * `annotations` (soft-delete), `vocabulary_entries` (soft-delete), `reading_sessions`,
 * and `reviews`. Membership/progress/preferences ports are also invoked after the parent
 * delete succeeds so non-Mongo repository implementations stay consistent.
 */
export async function deleteBook(
  deps: DeleteBookDeps,
  input: DeleteBookInput,
): Promise<DeleteResult> {
  authorize(input.actor, "book:delete", { ownerId: input.actor?.userId });

  const existing = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (existing === null) {
    throw new NotFoundError("Book not found");
  }

  const deleted = await deps.books.delete(input.actor.userId, input.bookId);
  if (!deleted) {
    deps.logger.info("book.deleted", { deleted: false });
    return { deleted: false };
  }

  await Promise.all([
    deps.memberships.deleteByBook(input.actor.userId, input.bookId),
    deps.progress.deleteByBook(input.actor.userId, input.bookId),
    deps.preferences.deleteByBook(input.actor.userId, input.bookId),
  ]);

  deps.logger.info("book.deleted", { deleted });
  return { deleted };
}

// ---------------------------------------------------------------------------
// Book Preferences
// ---------------------------------------------------------------------------

export interface GetBookPreferencesDeps {
  readonly books: BookRepository;
  readonly preferences: BookPreferencesRepository;
}

export interface GetBookPreferencesInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
}

export async function getBookPreferences(
  deps: GetBookPreferencesDeps,
  input: GetBookPreferencesInput,
): Promise<BookPreferencesRecord | null> {
  authorize(input.actor, "book_preferences:read", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  return deps.preferences.findByBook(input.actor.userId, input.bookId);
}

export interface UpdateBookPreferencesDeps {
  readonly books: BookRepository;
  readonly preferences: BookPreferencesRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateBookPreferencesInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
  readonly epubLayout?: EpubLayoutPreference | undefined;
  readonly fontFamily?: string | undefined;
  readonly fontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly margins?: number | undefined;
  readonly theme?: ThemePreference | undefined;
  readonly pdfZoom?: number | undefined;
  readonly pdfPageFit?: "width" | "page" | "custom" | undefined;
  readonly readingSpeed?: BookReadingSpeed | null | undefined;
}

function validateReadingSpeed(readingSpeed: BookReadingSpeed | null | undefined): void {
  if (readingSpeed === undefined || readingSpeed === null) {
    return;
  }
  if (readingSpeed.emaWpm !== null && !isValidReadingSpeedWpm(readingSpeed.emaWpm)) {
    throw new ValidationError("Reading speed must be between 60 and 900 words per minute.");
  }
  if (
    readingSpeed.globalBaselineWpm !== null &&
    !isValidReadingSpeedWpm(readingSpeed.globalBaselineWpm)
  ) {
    throw new ValidationError("Reading speed must be between 60 and 900 words per minute.");
  }
  if (
    !Array.isArray(readingSpeed.recentWpms) ||
    readingSpeed.recentWpms.length > MAX_READING_SPEED_SAMPLES ||
    !readingSpeed.recentWpms.every(isValidReadingSpeedWpm)
  ) {
    throw new ValidationError(
      `Reading speed history can hold at most ${MAX_READING_SPEED_SAMPLES} values between 60 and 900 words per minute.`,
    );
  }
  if (!Number.isInteger(readingSpeed.sampleCount) || readingSpeed.sampleCount < 0) {
    throw new ValidationError("Reading speed sample count looks invalid.");
  }
  if (
    !(readingSpeed.updatedAt instanceof Date) ||
    !Number.isFinite(readingSpeed.updatedAt.getTime())
  ) {
    throw new ValidationError("Reading speed update date isn't valid.");
  }
}

export async function updateBookPreferences(
  deps: UpdateBookPreferencesDeps,
  input: UpdateBookPreferencesInput,
): Promise<BookPreferencesRecord> {
  authorize(input.actor, "book_preferences:update", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  validatePositiveFinite(input.fontSize, "fontSize");
  validatePositiveFinite(input.lineHeight, "lineHeight");
  validatePositiveFinite(input.pdfZoom, "pdfZoom");
  validateNonNegativeFinite(input.margins, "margins");
  validateReadingSpeed(input.readingSpeed);

  const patch: BookPreferencesUpdatePatch = {
    format: book.format,
    epubLayout: input.epubLayout,
    fontFamily: input.fontFamily,
    fontSize: input.fontSize,
    lineHeight: input.lineHeight,
    margins: input.margins,
    theme: input.theme,
    pdfZoom: input.pdfZoom,
    pdfPageFit: input.pdfPageFit,
    readingSpeed: input.readingSpeed,
    updatedAt: deps.clock.now(),
  };

  const saved = await deps.preferences.upsert(input.actor.userId, input.bookId, patch);
  deps.logger.info("book_preferences.updated", { format: book.format });
  return saved;
}

// ---------------------------------------------------------------------------
// Collections & Memberships
// ---------------------------------------------------------------------------

export interface ListCollectionsDeps {
  readonly collections: CollectionRepository;
}

export interface ListCollectionsInput extends ListCollectionsOptions {
  readonly actor: Actor;
}

export async function listCollections(
  deps: ListCollectionsDeps,
  input: ListCollectionsInput,
): Promise<CursorPage<CollectionRecord>> {
  authorize(input.actor, "collection:read", { ownerId: input.actor?.userId });
  const limit = validatePageLimit(input.limit);

  return deps.collections.listByOwner(input.actor.userId, {
    cursor: input.cursor,
    limit,
  });
}

export interface CreateCollectionDeps {
  readonly collections: CollectionRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface CreateCollectionInput {
  readonly actor: Actor;
  readonly name: string;
  readonly description?: string | undefined;
}

export async function createCollection(
  deps: CreateCollectionDeps,
  input: CreateCollectionInput,
): Promise<CollectionRecord> {
  authorize(input.actor, "collection:create", { ownerId: input.actor?.userId });

  const name = validateCollectionName(input.name);
  const now = deps.clock.now();
  const collection: CollectionRecord = {
    publicId: deps.idGenerator.generate(),
    ownerId: input.actor.userId,
    name,
    description: input.description,
    createdAt: now,
    updatedAt: now,
    schemaVersion: COLLECTION_SCHEMA_VERSION,
  };

  const created = await deps.collections.create(collection);
  deps.logger.info("collection.created", {});
  return created;
}

export interface UpdateCollectionDeps {
  readonly collections: CollectionRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateCollectionInput {
  readonly actor: Actor;
  readonly collectionId: PublicId;
  readonly name?: string | undefined;
  readonly description?: string | undefined;
}

export async function updateCollection(
  deps: UpdateCollectionDeps,
  input: UpdateCollectionInput,
): Promise<CollectionRecord> {
  authorize(input.actor, "collection:update", { ownerId: input.actor?.userId });

  const name = input.name !== undefined ? validateCollectionName(input.name) : undefined;
  const patch: CollectionUpdatePatch = {
    name,
    description: input.description,
    updatedAt: deps.clock.now(),
  };

  const updated = await deps.collections.update(input.actor.userId, input.collectionId, patch);
  if (updated === null) {
    throw new NotFoundError("Collection not found");
  }

  deps.logger.info("collection.updated", {});
  return updated;
}

export interface DeleteCollectionDeps {
  readonly collections: CollectionRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly logger: LoggerPort;
}

export interface DeleteCollectionInput {
  readonly actor: Actor;
  readonly collectionId: PublicId;
}

/**
 * Deletes a collection (parent-first soft-delete via the repository) and its membership links only.
 * Books in the collection are strictly preserved.
 */
export async function deleteCollection(
  deps: DeleteCollectionDeps,
  input: DeleteCollectionInput,
): Promise<DeleteResult> {
  authorize(input.actor, "collection:delete", { ownerId: input.actor?.userId });

  const existing = await deps.collections.findByPublicId(input.actor.userId, input.collectionId);
  if (existing === null) {
    throw new NotFoundError("Collection not found");
  }

  const deleted = await deps.collections.delete(input.actor.userId, input.collectionId);
  if (!deleted) {
    deps.logger.info("collection.deleted", { deleted: false });
    return { deleted: false };
  }

  await deps.memberships.deleteByCollection(input.actor.userId, input.collectionId);

  deps.logger.info("collection.deleted", { deleted });
  return { deleted };
}

export interface AddBookToCollectionDeps {
  readonly collections: CollectionRepository;
  readonly books: BookRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface AddBookToCollectionInput {
  readonly actor: Actor;
  readonly collectionId: PublicId;
  readonly bookId: PublicId;
  readonly order?: number | undefined;
}

export async function addBookToCollection(
  deps: AddBookToCollectionDeps,
  input: AddBookToCollectionInput,
): Promise<CollectionMembershipRecord> {
  authorize(input.actor, "collection_membership:write", { ownerId: input.actor?.userId });

  const collection = await deps.collections.findByPublicId(input.actor.userId, input.collectionId);
  if (collection === null) {
    throw new NotFoundError("Collection not found");
  }

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  const membership = await deps.memberships.add({
    ownerId: input.actor.userId,
    collectionId: input.collectionId,
    bookId: input.bookId,
    order: input.order,
    addedAt: deps.clock.now(),
  });

  deps.logger.info("collection_membership.added", {});
  return membership;
}

export interface RemoveBookFromCollectionDeps {
  readonly collections: CollectionRepository;
  readonly memberships: CollectionMembershipRepository;
  readonly logger: LoggerPort;
}

export interface RemoveBookFromCollectionInput {
  readonly actor: Actor;
  readonly collectionId: PublicId;
  readonly bookId: PublicId;
}

export interface RemoveMembershipResult {
  readonly removed: boolean;
}

export async function removeBookFromCollection(
  deps: RemoveBookFromCollectionDeps,
  input: RemoveBookFromCollectionInput,
): Promise<RemoveMembershipResult> {
  authorize(input.actor, "collection_membership:write", { ownerId: input.actor?.userId });

  const collection = await deps.collections.findByPublicId(input.actor.userId, input.collectionId);
  if (collection === null) {
    throw new NotFoundError("Collection not found");
  }

  const removed = await deps.memberships.remove(
    input.actor.userId,
    input.collectionId,
    input.bookId,
  );
  deps.logger.info("collection_membership.removed", { removed });
  return { removed };
}

// ---------------------------------------------------------------------------
// Reading Progress
// ---------------------------------------------------------------------------

export interface GetReadingProgressDeps {
  readonly books: BookRepository;
  readonly progress: ReadingProgressRepository;
}

export interface GetReadingProgressInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
}

export async function getReadingProgress(
  deps: GetReadingProgressDeps,
  input: GetReadingProgressInput,
): Promise<ReadingProgressRecord | null> {
  authorize(input.actor, "progress:read", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }
  return deps.progress.findByBook(input.actor.userId, input.bookId);
}

export interface UpsertReadingProgressDeps {
  readonly books: BookRepository;
  readonly progress: ReadingProgressRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpsertReadingProgressInput {
  readonly actor: Actor;
  readonly bookId: PublicId;
  readonly progress: number;
  readonly location?: Readonly<Record<string, unknown>> | undefined;
  readonly lastReadAt: Date;
  readonly sourceDeviceId?: string | undefined;
  readonly revision: number;
}

export interface UpsertReadingProgressResult {
  readonly progress: ReadingProgressRecord;
  readonly applied: boolean;
}

export async function upsertReadingProgress(
  deps: UpsertReadingProgressDeps,
  input: UpsertReadingProgressInput,
): Promise<UpsertReadingProgressResult> {
  authorize(input.actor, "progress:write", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  if (!Number.isFinite(input.progress) || input.progress < 0 || input.progress > 1) {
    throw new ValidationError("Reading progress must be between 0% and 100%.");
  }
  if (!Number.isInteger(input.revision) || input.revision < 0) {
    throw new ValidationError("This book's version info looks invalid. Please refresh and try again.");
  }
  if (!Number.isFinite(input.lastReadAt.getTime())) {
    throw new ValidationError("Last read date isn't valid.");
  }

  const existing = await deps.progress.findByBook(input.actor.userId, input.bookId);
  const serverNow = deps.clock.now();

  const shouldApply = shouldAdvanceProgress(
    existing,
    { revision: input.revision, lastReadAt: input.lastReadAt },
    serverNow,
  );

  if (!shouldApply && existing !== null) {
    deps.logger.info("progress.upsert_ignored", { format: book.format });
    return { progress: existing, applied: false };
  }

  const record: ReadingProgressRecord = {
    ownerId: input.actor.userId,
    bookId: input.bookId,
    format: book.format,
    progress: input.progress,
    location: input.location,
    lastReadAt: input.lastReadAt,
    sourceDeviceId: input.sourceDeviceId,
    revision: input.revision,
    updatedAt: serverNow,
    schemaVersion: READING_PROGRESS_SCHEMA_VERSION,
  };

  const saved = await deps.progress.upsert(record);
  deps.logger.info("progress.upserted", { format: book.format, revision: saved.revision });
  return { progress: saved, applied: true };
}
