import type {
  BookCover,
  BookFormat,
  BookPreferencesRecord,
  BookReadingSpeed,
  BookRecord,
  CollectionMembershipRecord,
  CollectionRecord,
  EpubLayoutPreference,
  PublicId,
  ReadingProgressRecord,
  ReadingStatus,
  ThemePreference,
} from "@lector/domain";

/** Opaque cursor pagination result envelope. */
export interface CursorPage<T> {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
}

export interface ListBooksOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
  readonly status?: ReadingStatus | undefined;
  readonly collectionId?: PublicId | undefined;
  readonly format?: BookFormat | undefined;
  readonly search?: string | undefined;
}

/** Allowed mutable fields for owner-scoped book metadata updates (never ownerId or publicId). */
export interface BookUpdatePatch {
  readonly title?: string | undefined;
  readonly authors?: readonly string[] | undefined;
  readonly description?: string | undefined;
  readonly language?: string | undefined;
  readonly cover?: BookCover | undefined;
  readonly status?: ReadingStatus | undefined;
  readonly updatedAt: Date;
}

export interface BookRepository {
  listByOwner(ownerId: PublicId, options?: ListBooksOptions): Promise<CursorPage<BookRecord>>;
  findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null>;
  findByContentFingerprint?(
    ownerId: PublicId,
    contentFingerprint: string,
  ): Promise<BookRecord | null>;
  create(book: BookRecord): Promise<BookRecord>;
  update(ownerId: PublicId, bookId: PublicId, patch: BookUpdatePatch): Promise<BookRecord | null>;
  delete(ownerId: PublicId, bookId: PublicId): Promise<boolean>;
}

/** Mutable per-book presentation preferences. */
export interface BookPreferencesUpdatePatch {
  readonly format: BookFormat;
  readonly epubLayout?: EpubLayoutPreference | undefined;
  readonly fontFamily?: string | undefined;
  readonly fontSize?: number | undefined;
  readonly lineHeight?: number | undefined;
  readonly margins?: number | undefined;
  readonly theme?: ThemePreference | undefined;
  readonly pdfZoom?: number | undefined;
  readonly pdfPageFit?: "width" | "page" | "custom" | undefined;
  readonly readingSpeed?: BookReadingSpeed | null | undefined;
  readonly updatedAt: Date;
}

export interface BookPreferencesRepository {
  findByBook(ownerId: PublicId, bookId: PublicId): Promise<BookPreferencesRecord | null>;
  upsert(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookPreferencesUpdatePatch,
  ): Promise<BookPreferencesRecord>;
  deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean>;
}

export interface ListCollectionsOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

/** Allowed mutable fields for owner-scoped collection updates. */
export interface CollectionUpdatePatch {
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly updatedAt: Date;
}

export interface CollectionRepository {
  listByOwner(
    ownerId: PublicId,
    options?: ListCollectionsOptions,
  ): Promise<CursorPage<CollectionRecord>>;
  findByPublicId(ownerId: PublicId, collectionId: PublicId): Promise<CollectionRecord | null>;
  create(collection: CollectionRecord): Promise<CollectionRecord>;
  update(
    ownerId: PublicId,
    collectionId: PublicId,
    patch: CollectionUpdatePatch,
  ): Promise<CollectionRecord | null>;
  delete(ownerId: PublicId, collectionId: PublicId): Promise<boolean>;
}

export interface CollectionMembershipRepository {
  /** Idempotent add: repeated calls for the same (ownerId, collectionId, bookId) succeed without duplicate rows. */
  add(membership: CollectionMembershipRecord): Promise<CollectionMembershipRecord>;
  remove(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): Promise<boolean>;
  deleteByCollection(ownerId: PublicId, collectionId: PublicId): Promise<number>;
  deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<number>;
  listBookIdsByCollection(ownerId: PublicId, collectionId: PublicId): Promise<readonly PublicId[]>;
}

export interface ReadingProgressRepository {
  findByBook(ownerId: PublicId, bookId: PublicId): Promise<ReadingProgressRecord | null>;
  upsert(record: ReadingProgressRecord): Promise<ReadingProgressRecord>;
  deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean>;
}
