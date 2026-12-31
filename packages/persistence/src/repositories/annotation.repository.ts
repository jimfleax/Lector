import type {
  AnnotationRepository,
  AnnotationUpdatePatch,
  CursorPage,
  FindAnnotationOptions,
  ListAnnotationsOptions,
} from "@lector/application";
import type { AnnotationRecord, PublicId } from "@lector/domain";
import { AnnotationModel, type AnnotationDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
  escapeRegex,
  toAnnotationRecord,
} from "./phase3-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const NOT_DELETED_FILTER = {
  $or: [{ deletedAt: null }, { deletedAt: { $exists: false } }],
};

export interface AnnotationUpdateConcurrencyOptions {
  readonly expectedRevision?: number | undefined;
  readonly requireNotDeleted?: boolean | undefined;
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

export class MongoAnnotationRepository implements AnnotationRepository {
  async listByOwner(
    ownerId: PublicId,
    options: ListAnnotationsOptions = {},
  ): Promise<CursorPage<AnnotationRecord>> {
    const limit = normalizeLimit(options.limit);
    const filter: Record<string, unknown> = { ownerId };
    const andClauses: Record<string, unknown>[] = [];

    if (options.includeDeleted !== true) {
      filter.deletedAt = null;
    }
    if (options.bookId !== undefined) {
      filter.bookId = options.bookId;
    }
    if (options.type !== undefined) {
      filter.type = options.type;
    }
    if (options.anchorState !== undefined) {
      filter.anchorState = options.anchorState;
    }
    if (options.query !== undefined && options.query.trim().length > 0) {
      const regex = new RegExp(escapeRegex(options.query.trim()), "i");
      andClauses.push({ $or: [{ selectedText: regex }, { note: regex }] });
    }
    if (options.cursor !== undefined) {
      const cursor = decodeTimestampCursor(options.cursor);
      andClauses.push({
        $or: [
          { updatedAt: { $lt: cursor.timestamp } },
          { updatedAt: cursor.timestamp, publicId: { $lt: cursor.publicId } },
        ],
      });
    }
    if (andClauses.length > 0) {
      filter.$and = andClauses;
    }

    const docs = await AnnotationModel.find(filter)
      .sort({ updatedAt: -1, publicId: -1 })
      .limit(limit + 1)
      .lean<AnnotationDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toAnnotationRecord),
      nextCursor:
        hasMore && last !== undefined ? encodeTimestampCursor(last.updatedAt, last.publicId) : null,
    };
  }

  async findByPublicId(
    ownerId: PublicId,
    annotationId: PublicId,
    options: FindAnnotationOptions = {},
  ): Promise<AnnotationRecord | null> {
    const filter: Record<string, unknown> = { ownerId, publicId: annotationId };
    if (options.includeDeleted !== true) {
      filter.deletedAt = null;
    }
    const doc = await AnnotationModel.findOne(filter).lean<AnnotationDoc>().exec();
    return doc === null ? null : toAnnotationRecord(doc);
  }

  async create(annotation: AnnotationRecord): Promise<AnnotationRecord> {
    const payload: Record<string, unknown> = {
      publicId: annotation.publicId,
      ownerId: annotation.ownerId,
      bookId: annotation.bookId,
      type: annotation.type,
      location: { ...annotation.location },
      color: annotation.color,
      anchorState: annotation.anchorState,
      createdAt: annotation.createdAt,
      updatedAt: annotation.updatedAt,
      deletedAt: annotation.deletedAt ?? null,
      revision: annotation.revision,
      schemaVersion: annotation.schemaVersion,
    };
    if (annotation.selectedText !== undefined) {
      payload.selectedText = annotation.selectedText;
    }
    if (annotation.note !== undefined) {
      payload.note = annotation.note;
    }
    if (annotation.anchorConfidence !== undefined) {
      payload.anchorConfidence = annotation.anchorConfidence;
    }

    try {
      const created = await AnnotationModel.create(payload);
      return toAnnotationRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Annotation with this publicId already exists for owner");
    }
  }

  async update(
    ownerId: PublicId,
    annotationId: PublicId,
    patch: AnnotationUpdatePatch & AnnotationUpdateConcurrencyOptions,
  ): Promise<AnnotationRecord | null> {
    const setFields: Record<string, unknown> = {
      revision: patch.revision,
      updatedAt: patch.updatedAt,
    };
    if (patch.selectedText !== undefined) {
      setFields.selectedText = patch.selectedText;
    }
    if (patch.note !== undefined) {
      setFields.note = patch.note;
    }
    if (patch.location !== undefined) {
      setFields.location = { ...patch.location };
    }
    if (patch.color !== undefined) {
      setFields.color = patch.color;
    }
    if (patch.anchorState !== undefined) {
      setFields.anchorState = patch.anchorState;
    }
    if (patch.anchorConfidence !== undefined) {
      setFields.anchorConfidence = patch.anchorConfidence;
    }
    if (patch.deletedAt !== undefined) {
      setFields.deletedAt = patch.deletedAt;
    }

    const filter: Record<string, unknown> = { ownerId, publicId: annotationId };
    if (patch.expectedRevision !== undefined) {
      filter.revision = patch.expectedRevision;
    }
    if (patch.requireNotDeleted === true) {
      filter.$or = NOT_DELETED_FILTER.$or;
    }

    const updated = await AnnotationModel.findOneAndUpdate(
      filter,
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<AnnotationDoc>()
      .exec();
    return updated === null ? null : toAnnotationRecord(updated);
  }
}
