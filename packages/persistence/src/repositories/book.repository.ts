import {
  type BookRepository,
  type BookUpdatePatch,
  type CursorPage,
  DuplicateBookError,
  type ListBooksOptions,
  ValidationError,
} from "@lector/application";
import { normalizeContentFingerprint, type BookRecord, type PublicId } from "@lector/domain";
import {
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CollectionMembershipModel,
  ReadingProgressModel,
  ReadingSessionModel,
  ReviewModel,
  SYNC_CONFLICT_RESOLVED_TTL_MS,
  SyncConflictModel,
  VocabularyEntryModel,
  type AnnotationDoc,
  type BookDoc,
  type CollectionMembershipDoc,
  type VocabularyEntryDoc,
} from "../models/index.js";
import { isDuplicateKeyError, translatePersistenceError } from "./errors.js";
import { decodeCursor, encodeCursor, toBookRecord } from "./library-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
export const DEFAULT_BOOK_TOMBSTONE_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
export const DEFAULT_TOMBSTONE_PURGE_LIMIT = 100;
export const MAX_TOMBSTONE_PURGE_LIMIT = 500;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export interface PurgeExpiredDeletedBooksResult {
  readonly purgedBooks: number;
  readonly purgedPreferences: number;
  readonly purgedMemberships: number;
  readonly purgedProgress: number;
  readonly purgedAnnotations: number;
  readonly purgedVocabularyEntries: number;
  readonly purgedReadingSessions: number;
  readonly purgedReviews: number;
}

function normalizePurgeLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_TOMBSTONE_PURGE_LIMIT;
  }
  return Math.min(Math.max(Math.trunc(limit), 1), MAX_TOMBSTONE_PURGE_LIMIT);
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

function isContentFingerprintDuplicateError(error: unknown): boolean {
  if (!isDuplicateKeyError(error)) {
    return false;
  }
  const err = error as { keyPattern?: Record<string, unknown>; message?: unknown };
  if (err.keyPattern && Object.hasOwn(err.keyPattern, "contentFingerprint")) {
    return true;
  }
  if (
    typeof err.message === "string" &&
    (err.message.includes("uniq_books_owner_content_fingerprint") ||
      err.message.includes("contentFingerprint"))
  ) {
    return true;
  }
  return false;
}

export class MongoBookRepository implements BookRepository {
  async listByOwner(
    ownerId: PublicId,
    options: ListBooksOptions = {},
  ): Promise<CursorPage<BookRecord>> {
    const limit = normalizeLimit(options.limit);
    const filter: Record<string, unknown> = { ownerId };
    const andClauses: unknown[] = [NOT_DELETED_FILTER];

    if (options.status !== undefined) {
      filter.status = options.status;
    }
    if (options.format !== undefined) {
      filter.format = options.format;
    }
    if (options.collectionId !== undefined) {
      const memberships = await CollectionMembershipModel.find(
        { ownerId, collectionId: options.collectionId },
        { bookId: 1 },
      )
        .lean<Array<Pick<CollectionMembershipDoc, "bookId">>>()
        .exec();
      if (memberships.length === 0) {
        return { items: [], nextCursor: null };
      }
      filter.publicId = { $in: memberships.map((m) => m.bookId) };
    }
    if (options.search !== undefined && options.search.trim().length > 0) {
      const regex = new RegExp(escapeRegex(options.search.trim()), "i");
      andClauses.push({ $or: [{ title: regex }, { authors: regex }] });
    }
    if (options.cursor !== undefined) {
      const cursor = decodeCursor(options.cursor);
      andClauses.push({
        $or: [
          { updatedAt: { $lt: cursor.updatedAt } },
          { updatedAt: cursor.updatedAt, publicId: { $lt: cursor.publicId } },
        ],
      });
    }
    filter.$and = andClauses;

    const docs = await BookModel.find(filter)
      .sort({ updatedAt: -1, publicId: -1 })
      .limit(limit + 1)
      .lean<BookDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toBookRecord),
      nextCursor:
        hasMore && last !== undefined ? encodeCursor(last.updatedAt, last.publicId) : null,
    };
  }

  async findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null> {
    const doc = await BookModel.findOne({ ownerId, publicId: bookId, ...NOT_DELETED_FILTER })
      .lean<BookDoc>()
      .exec();
    return doc === null ? null : toBookRecord(doc);
  }

  async findByContentFingerprint(
    ownerId: PublicId,
    contentFingerprint: string,
  ): Promise<BookRecord | null> {
    const normalized = normalizeContentFingerprint(contentFingerprint);
    if (normalized === null) {
      return null;
    }
    const doc = await BookModel.findOne({
      ownerId,
      contentFingerprint: normalized,
      deletedAt: null,
    })
      .lean<BookDoc>()
      .exec();
    return doc === null ? null : toBookRecord(doc);
  }

  async create(book: BookRecord): Promise<BookRecord> {
    const payload: Record<string, unknown> = {
      publicId: book.publicId,
      ownerId: book.ownerId,
      title: book.title,
      authors: [...book.authors],
      format: book.format,
      sources: book.sources.map((source) => {
        const mapped: Record<string, unknown> = {
          kind: source.kind,
          importedAt: source.importedAt,
        };
        if (source.deviceId !== undefined) {
          mapped.deviceId = source.deviceId;
        }
        if (source.driveFileId !== undefined) {
          mapped.driveFileId = source.driveFileId;
        }
        if (source.driveRevisionId !== undefined) {
          mapped.driveRevisionId = source.driveRevisionId;
        }
        if (source.isLectorManaged !== undefined) {
          mapped.isLectorManaged = source.isLectorManaged;
        }
        return mapped;
      }),
      status: book.status,
      createdAt: book.createdAt,
      updatedAt: book.updatedAt,
      schemaVersion: book.schemaVersion,
    };
    if (book.description !== undefined) {
      payload.description = book.description;
    }
    if (book.language !== undefined) {
      payload.language = book.language;
    }
    if (book.originalFileName !== undefined) {
      payload.originalFileName = book.originalFileName;
    }
    if (book.fileSizeBytes !== undefined) {
      payload.fileSizeBytes = book.fileSizeBytes;
    }
    if (book.contentFingerprint !== undefined) {
      payload.contentFingerprint =
        normalizeContentFingerprint(book.contentFingerprint) ??
        book.contentFingerprint.toLowerCase();
    }
    payload.deletedAt = book.deletedAt ?? null;
    payload.revision = book.revision ?? 1;
    if (book.cover !== undefined) {
      const cover: Record<string, unknown> = { source: book.cover.source };
      if (book.cover.driveFileId !== undefined) {
        cover.driveFileId = book.cover.driveFileId;
      }
      payload.cover = cover;
    }
    if (book.sourceType !== undefined) {
      payload.sourceType = book.sourceType;
    }
    if (book.catalogProvenance !== undefined) {
      payload.catalogProvenance = {
        catalogId: book.catalogProvenance.catalogId,
        source: book.catalogProvenance.source,
        externalId: book.catalogProvenance.externalId,
        assetId: book.catalogProvenance.assetId,
        licenseStatus: book.catalogProvenance.licenseStatus,
        attributionUrl: book.catalogProvenance.attributionUrl,
        originalFilename: book.catalogProvenance.originalFilename,
        sha256: book.catalogProvenance.sha256,
        importedAt: book.catalogProvenance.importedAt,
      };
    }

    try {
      const created = await BookModel.create(payload);
      return toBookRecord(created.toObject());
    } catch (error) {
      if (isContentFingerprintDuplicateError(error)) {
        throw new DuplicateBookError(
          "A book with identical file content already exists in your library",
        );
      }
      translatePersistenceError(error, "Book with this publicId already exists for owner");
    }
  }

  async update(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookUpdatePatch,
  ): Promise<BookRecord | null> {
    const setFields: Record<string, unknown> = {
      updatedAt: patch.updatedAt,
    };
    if (patch.title !== undefined) {
      setFields.title = patch.title;
    }
    if (patch.authors !== undefined) {
      setFields.authors = [...patch.authors];
    }
    if (patch.description !== undefined) {
      setFields.description = patch.description;
    }
    if (patch.language !== undefined) {
      setFields.language = patch.language;
    }
    if (patch.cover !== undefined) {
      const cover: Record<string, unknown> = { source: patch.cover.source };
      if (patch.cover.driveFileId !== undefined) {
        cover.driveFileId = patch.cover.driveFileId;
      }
      setFields.cover = cover;
    }
    if (patch.status !== undefined) {
      setFields.status = patch.status;
    }

    const updated = await BookModel.findOneAndUpdate(
      { ownerId, publicId: bookId, ...NOT_DELETED_FILTER },
      { $set: setFields, $inc: { revision: 1 } },
      { returnDocument: "after", runValidators: true },
    )
      .lean<BookDoc>()
      .exec();
    return updated === null ? null : toBookRecord(updated);
  }

  async delete(
    ownerId: PublicId,
    bookId: PublicId,
    options?: { readonly deletedAt?: Date | undefined },
  ): Promise<boolean> {
    const now = options?.deletedAt ?? new Date();
    const deleted = await BookModel.findOneAndUpdate(
      { ownerId, publicId: bookId, ...NOT_DELETED_FILTER },
      {
        $set: { deletedAt: now, updatedAt: now },
        $inc: { revision: 1 },
      },
      { returnDocument: "after", runValidators: true },
    )
      .lean<BookDoc>()
      .exec();
    if (deleted === null) {
      return false;
    }

    // Non-transactional cascade ordering: commit the parent book tombstone first so
    // live reads immediately exclude the book and maintenance sweeps remain retry-safe
    // if any child update fails transiently.
    const resolveConflictsForDeletedBook = async (): Promise<void> => {
      const [annotationDocs, vocabularyDocs] = await Promise.all([
        AnnotationModel.find({ ownerId, bookId }, { publicId: 1 })
          .lean<Array<Pick<AnnotationDoc, "publicId">>>()
          .exec(),
        VocabularyEntryModel.find({ ownerId, bookId }, { publicId: 1 })
          .lean<Array<Pick<VocabularyEntryDoc, "publicId">>>()
          .exec(),
      ]);
      const conflictOrClauses: Record<string, unknown>[] = [
        { "serverSnapshot.bookId": bookId },
        { "clientPayload.bookId": bookId },
      ];
      if (annotationDocs.length > 0) {
        conflictOrClauses.push({
          entityType: "annotation",
          entityPublicId: { $in: annotationDocs.map((doc) => doc.publicId) },
        });
      }
      if (vocabularyDocs.length > 0) {
        conflictOrClauses.push({
          entityType: "vocabulary_entry",
          entityPublicId: { $in: vocabularyDocs.map((doc) => doc.publicId) },
        });
      }
      await SyncConflictModel.updateMany(
        { ownerId, status: "open", $or: conflictOrClauses },
        {
          $set: {
            status: "resolved",
            resolution: "keep_server",
            resolvedAt: now,
            expiresAt: new Date(now.getTime() + SYNC_CONFLICT_RESOLVED_TTL_MS),
          },
        },
      ).exec();
    };

    await Promise.all([
      BookPreferencesModel.deleteMany({ ownerId, bookId }).exec(),
      CollectionMembershipModel.deleteMany({ ownerId, bookId }).exec(),
      ReadingProgressModel.deleteMany({ ownerId, bookId }).exec(),
      ReadingSessionModel.deleteMany({ ownerId, bookId }).exec(),
      ReviewModel.deleteMany({ ownerId, bookId }).exec(),
      AnnotationModel.updateMany(
        { ownerId, bookId, ...NOT_DELETED_FILTER },
        {
          $set: { deletedAt: now, updatedAt: now },
          $inc: { revision: 1 },
        },
      ).exec(),
      VocabularyEntryModel.updateMany(
        { ownerId, bookId, ...NOT_DELETED_FILTER },
        {
          $set: { deletedAt: now, updatedAt: now },
          $inc: { revision: 1 },
        },
      ).exec(),
      resolveConflictsForDeletedBook(),
    ]);
    return true;
  }

  /**
   * Permanently removes soft-deleted books with `deletedAt <= olderThan` (bounded by `limit`)
   * along with any remaining child records for those `(ownerId, bookId)` pairs.
   *
   * Child records are deleted before parent tombstones so a partial failure leaves the
   * tombstones eligible for retry on the next scheduled run.
   *
   * Suggested cron/maintenance usage:
   * `await bookRepo.purgeExpiredDeletedBooks(new Date(Date.now() - DEFAULT_BOOK_TOMBSTONE_RETENTION_MS), 100)`
   */
  async purgeExpiredDeletedBooks(
    olderThan: Date,
    limit: number = DEFAULT_TOMBSTONE_PURGE_LIMIT,
  ): Promise<PurgeExpiredDeletedBooksResult> {
    if (!(olderThan instanceof Date) || !Number.isFinite(olderThan.getTime())) {
      throw new ValidationError("olderThan must be a valid Date");
    }
    const normalizedLimit = normalizePurgeLimit(limit);

    const expiredDocs = await BookModel.find(
      { deletedAt: { $lte: olderThan } },
      { _id: 1, ownerId: 1, publicId: 1 },
    )
      .sort({ deletedAt: 1, publicId: 1 })
      .limit(normalizedLimit)
      .lean<Array<Pick<BookDoc, "_id" | "ownerId" | "publicId">>>()
      .exec();

    if (expiredDocs.length === 0) {
      return {
        purgedBooks: 0,
        purgedPreferences: 0,
        purgedMemberships: 0,
        purgedProgress: 0,
        purgedAnnotations: 0,
        purgedVocabularyEntries: 0,
        purgedReadingSessions: 0,
        purgedReviews: 0,
      };
    }

    const childFilter = {
      $or: expiredDocs.map((doc) => ({ ownerId: doc.ownerId, bookId: doc.publicId })),
    };

    const [
      prefsRes,
      membershipsRes,
      progressRes,
      annotationsRes,
      vocabRes,
      sessionsRes,
      reviewsRes,
    ] = await Promise.all([
      BookPreferencesModel.deleteMany(childFilter).exec(),
      CollectionMembershipModel.deleteMany(childFilter).exec(),
      ReadingProgressModel.deleteMany(childFilter).exec(),
      AnnotationModel.deleteMany(childFilter).exec(),
      VocabularyEntryModel.deleteMany(childFilter).exec(),
      ReadingSessionModel.deleteMany(childFilter).exec(),
      ReviewModel.deleteMany(childFilter).exec(),
    ]);

    const bookRes = await BookModel.deleteMany({
      _id: { $in: expiredDocs.map((doc) => doc._id) },
      deletedAt: { $lte: olderThan },
    }).exec();

    return {
      purgedBooks: bookRes.deletedCount ?? 0,
      purgedPreferences: prefsRes.deletedCount ?? 0,
      purgedMemberships: membershipsRes.deletedCount ?? 0,
      purgedProgress: progressRes.deletedCount ?? 0,
      purgedAnnotations: annotationsRes.deletedCount ?? 0,
      purgedVocabularyEntries: vocabRes.deletedCount ?? 0,
      purgedReadingSessions: sessionsRes.deletedCount ?? 0,
      purgedReviews: reviewsRes.deletedCount ?? 0,
    };
  }
}
