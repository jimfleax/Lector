import type {
  CursorPage,
  FindVocabularyOptions,
  ListVocabularyOptions,
  VocabularyEntryRepository,
  VocabularyEntryUpdatePatch,
} from "@lector/application";
import type { PublicId, VocabularyEntryRecord } from "@lector/domain";
import { VocabularyEntryModel, type VocabularyEntryDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
  escapeRegex,
  toVocabularyEntryRecord,
} from "./phase3-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export interface VocabularyEntryUpdateConcurrencyOptions {
  readonly expectedRevision?: number | undefined;
  readonly requireNotDeleted?: boolean | undefined;
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

export class MongoVocabularyEntryRepository implements VocabularyEntryRepository {
  async listByOwner(
    ownerId: PublicId,
    options: ListVocabularyOptions = {},
  ): Promise<CursorPage<VocabularyEntryRecord>> {
    const limit = normalizeLimit(options.limit);
    const filter: Record<string, unknown> = { ownerId };
    const andClauses: Record<string, unknown>[] = [];

    if (options.includeDeleted !== true) {
      filter.deletedAt = null;
    }
    if (options.bookId !== undefined) {
      filter.bookId = options.bookId;
    }
    if (options.reviewStatus !== undefined) {
      filter.reviewStatus = options.reviewStatus;
    }
    if (options.query !== undefined && options.query.trim().length > 0) {
      const regex = new RegExp(escapeRegex(options.query.trim()), "i");
      andClauses.push({
        $or: [{ term: regex }, { normalizedTerm: regex }, { context: regex }, { note: regex }],
      });
    }
    if (options.cursor !== undefined) {
      const cursor = decodeTimestampCursor(options.cursor);
      andClauses.push({
        $or: [
          { createdAt: { $lt: cursor.timestamp } },
          { createdAt: cursor.timestamp, publicId: { $lt: cursor.publicId } },
        ],
      });
    }
    if (andClauses.length > 0) {
      filter.$and = andClauses;
    }

    const docs = await VocabularyEntryModel.find(filter)
      .sort({ createdAt: -1, publicId: -1 })
      .limit(limit + 1)
      .lean<VocabularyEntryDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toVocabularyEntryRecord),
      nextCursor:
        hasMore && last !== undefined ? encodeTimestampCursor(last.createdAt, last.publicId) : null,
    };
  }

  async findByPublicId(
    ownerId: PublicId,
    entryId: PublicId,
    options: FindVocabularyOptions = {},
  ): Promise<VocabularyEntryRecord | null> {
    const filter: Record<string, unknown> = { ownerId, publicId: entryId };
    if (options.includeDeleted !== true) {
      filter.deletedAt = null;
    }
    const doc = await VocabularyEntryModel.findOne(filter).lean<VocabularyEntryDoc>().exec();
    return doc === null ? null : toVocabularyEntryRecord(doc);
  }

  async create(entry: VocabularyEntryRecord): Promise<VocabularyEntryRecord> {
    const payload: Record<string, unknown> = {
      publicId: entry.publicId,
      ownerId: entry.ownerId,
      term: entry.term,
      normalizedTerm: entry.normalizedTerm,
      reviewStatus: entry.reviewStatus,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      deletedAt: entry.deletedAt ?? null,
      revision: entry.revision,
      schemaVersion: entry.schemaVersion,
    };
    if (entry.bookId !== undefined) {
      payload.bookId = entry.bookId;
    }
    if (entry.language !== undefined) {
      payload.language = entry.language;
    }
    if (entry.context !== undefined) {
      payload.context = entry.context;
    }
    if (entry.note !== undefined) {
      payload.note = entry.note;
    }
    if (entry.aiDefinition !== undefined) {
      payload.aiDefinition = entry.aiDefinition;
    }
    if (entry.sourceAnnotationId !== undefined) {
      payload.sourceAnnotationId = entry.sourceAnnotationId;
    }

    try {
      const created = await VocabularyEntryModel.create(payload);
      return toVocabularyEntryRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(
        error,
        "Vocabulary entry with this publicId already exists for owner",
      );
    }
  }

  async update(
    ownerId: PublicId,
    entryId: PublicId,
    patch: VocabularyEntryUpdatePatch & {
      readonly aiDefinition?: string | null | undefined;
    } & VocabularyEntryUpdateConcurrencyOptions,
  ): Promise<VocabularyEntryRecord | null> {
    const setFields: Record<string, unknown> = {
      revision: patch.revision,
      updatedAt: patch.updatedAt,
    };
    const unsetFields: Record<string, unknown> = {};
    if (patch.bookId !== undefined) {
      setFields.bookId = patch.bookId;
    }
    if (patch.term !== undefined) {
      setFields.term = patch.term;
    }
    if (patch.normalizedTerm !== undefined) {
      setFields.normalizedTerm = patch.normalizedTerm;
    }
    if (patch.language !== undefined) {
      setFields.language = patch.language;
    }
    if (patch.context !== undefined) {
      setFields.context = patch.context;
    }
    if (patch.note !== undefined) {
      setFields.note = patch.note;
    }
    if (patch.aiDefinition === null) {
      unsetFields.aiDefinition = 1;
    } else if (patch.aiDefinition !== undefined) {
      setFields.aiDefinition = patch.aiDefinition;
    }
    if (patch.sourceAnnotationId !== undefined) {
      setFields.sourceAnnotationId = patch.sourceAnnotationId;
    }
    if (patch.reviewStatus !== undefined) {
      setFields.reviewStatus = patch.reviewStatus;
    }
    if (patch.deletedAt !== undefined) {
      setFields.deletedAt = patch.deletedAt;
    }

    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }

    const filter: Record<string, unknown> = { ownerId, publicId: entryId };
    if (patch.expectedRevision !== undefined) {
      filter.revision = patch.expectedRevision;
    }
    if (patch.requireNotDeleted === true) {
      filter.$or = NOT_DELETED_FILTER.$or;
    }

    const updated = await VocabularyEntryModel.findOneAndUpdate(
      filter,
      updateDoc,
      { returnDocument: "after", runValidators: true },
    )
      .lean<VocabularyEntryDoc>()
      .exec();
    return updated === null ? null : toVocabularyEntryRecord(updated);
  }
}
