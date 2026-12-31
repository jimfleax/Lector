import {
  type BookRepository,
  type BookUpdatePatch,
  type CursorPage,
  DuplicateBookError,
  type ListBooksOptions,
} from "@lector/application";
import { normalizeContentFingerprint, type BookRecord, type PublicId } from "@lector/domain";
import {
  BookModel,
  BookPreferencesModel,
  CollectionMembershipModel,
  ReadingProgressModel,
  type BookDoc,
  type CollectionMembershipDoc,
} from "../models/index.js";
import { isDuplicateKeyError, translatePersistenceError } from "./errors.js";
import { decodeCursor, encodeCursor, toBookRecord } from "./library-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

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
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<BookDoc>()
      .exec();
    return updated === null ? null : toBookRecord(updated);
  }

  async delete(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const result = await BookModel.deleteOne({ ownerId, publicId: bookId }).exec();
    if (result.deletedCount === 0) {
      return false;
    }
    await Promise.all([
      BookPreferencesModel.deleteMany({ ownerId, bookId }).exec(),
      CollectionMembershipModel.deleteMany({ ownerId, bookId }).exec(),
      ReadingProgressModel.deleteMany({ ownerId, bookId }).exec(),
    ]);
    return true;
  }
}
