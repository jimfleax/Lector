import type { ExportCounts, ExportJobRecord, ExportJobState, PublicId } from "@lector/domain";
import { ExportJobModel, type ExportJobDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";

const DEFAULT_LIST_LIMIT = 50;
const MAX_LIST_LIMIT = 200;

export interface ExportJobUpdatePatch {
  readonly state?: ExportJobState | undefined;
  readonly counts?: ExportCounts | undefined;
  readonly byteSize?: number | undefined;
  readonly errorCode?: string | null | undefined;
  readonly completedAt?: Date | null | undefined;
}

export function toExportJobRecord(
  doc: Omit<ExportJobDoc, "_id"> & { _id?: unknown; __v?: unknown },
): ExportJobRecord {
  const counts: {
    books: number;
    collections: number;
    progress: number;
    annotations: number;
    vocabulary: number;
    reviews: number;
    goals: number;
    sessions: number;
    aiHistory?: number;
  } = {
    books: doc.counts.books,
    collections: doc.counts.collections,
    progress: doc.counts.progress,
    annotations: doc.counts.annotations,
    vocabulary: doc.counts.vocabulary,
    reviews: doc.counts.reviews,
    goals: doc.counts.goals,
    sessions: doc.counts.sessions,
  };
  if (doc.counts.aiHistory !== undefined) {
    counts.aiHistory = doc.counts.aiHistory;
  }

  const record: {
    publicId: PublicId;
    ownerId: PublicId;
    state: ExportJobState;
    counts: ExportCounts;
    byteSize?: number;
    excludesCommercialBinaries: true;
    includeAiHistory: boolean;
    createdAt: Date;
    completedAt?: Date;
    errorCode?: string;
  } = {
    publicId: doc.publicId,
    ownerId: doc.ownerId,
    state: doc.state,
    counts,
    excludesCommercialBinaries: true,
    includeAiHistory: doc.includeAiHistory,
    createdAt: new Date(doc.createdAt.getTime()),
  };
  if (doc.byteSize !== undefined) {
    record.byteSize = doc.byteSize;
  }
  if (doc.completedAt !== undefined) {
    record.completedAt = new Date(doc.completedAt.getTime());
  }
  if (doc.errorCode !== undefined) {
    record.errorCode = doc.errorCode;
  }
  return record;
}

function clampListLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) {
    return DEFAULT_LIST_LIMIT;
  }
  return Math.max(1, Math.min(MAX_LIST_LIMIT, Math.trunc(limit)));
}

export class MongoExportJobRepository {
  async create(job: ExportJobRecord): Promise<ExportJobRecord> {
    const countsPayload: Record<string, number> = {
      books: job.counts.books,
      collections: job.counts.collections,
      progress: job.counts.progress,
      annotations: job.counts.annotations,
      vocabulary: job.counts.vocabulary,
      reviews: job.counts.reviews,
      goals: job.counts.goals,
      sessions: job.counts.sessions,
    };
    if (job.counts.aiHistory !== undefined) {
      countsPayload.aiHistory = job.counts.aiHistory;
    }

    const payload: Record<string, unknown> = {
      publicId: job.publicId,
      ownerId: job.ownerId,
      state: job.state,
      counts: countsPayload,
      excludesCommercialBinaries: true,
      includeAiHistory: job.includeAiHistory,
      createdAt: job.createdAt,
    };
    if (job.byteSize !== undefined) {
      payload.byteSize = job.byteSize;
    }
    if (job.errorCode !== undefined) {
      payload.errorCode = job.errorCode;
    }
    if (job.completedAt !== undefined) {
      payload.completedAt = job.completedAt;
    }

    try {
      const created = await ExportJobModel.create(payload);
      return toExportJobRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(error, "Export job with this publicId already exists");
    }
  }

  async update(
    ownerId: PublicId,
    publicId: PublicId,
    patch: ExportJobUpdatePatch,
  ): Promise<ExportJobRecord | null> {
    const setFields: Record<string, unknown> = {};
    const unsetFields: Record<string, 1> = {};

    if (patch.state !== undefined) {
      setFields.state = patch.state;
    }
    if (patch.counts !== undefined) {
      const countsPayload: Record<string, number> = {
        books: patch.counts.books,
        collections: patch.counts.collections,
        progress: patch.counts.progress,
        annotations: patch.counts.annotations,
        vocabulary: patch.counts.vocabulary,
        reviews: patch.counts.reviews,
        goals: patch.counts.goals,
        sessions: patch.counts.sessions,
      };
      if (patch.counts.aiHistory !== undefined) {
        countsPayload.aiHistory = patch.counts.aiHistory;
      }
      setFields.counts = countsPayload;
    }
    if (patch.byteSize !== undefined) {
      setFields.byteSize = patch.byteSize;
    }
    if (patch.errorCode === null) {
      unsetFields.errorCode = 1;
    } else if (patch.errorCode !== undefined) {
      setFields.errorCode = patch.errorCode;
    }
    if (patch.completedAt === null) {
      unsetFields.completedAt = 1;
    } else if (patch.completedAt !== undefined) {
      setFields.completedAt = patch.completedAt;
    }

    const updateDoc: Record<string, unknown> = {};
    if (Object.keys(setFields).length > 0) {
      updateDoc.$set = setFields;
    }
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }
    if (Object.keys(updateDoc).length === 0) {
      return this.findByOwnerAndPublicId(ownerId, publicId);
    }

    const updated = await ExportJobModel.findOneAndUpdate({ ownerId, publicId }, updateDoc, {
      returnDocument: "after",
      runValidators: true,
    })
      .lean<ExportJobDoc>()
      .exec();
    return updated === null ? null : toExportJobRecord(updated);
  }

  async findByOwnerAndPublicId(
    ownerId: PublicId,
    publicId: PublicId,
  ): Promise<ExportJobRecord | null> {
    const doc = await ExportJobModel.findOne({ ownerId, publicId }).lean<ExportJobDoc>().exec();
    return doc === null ? null : toExportJobRecord(doc);
  }

  async listByOwner(ownerId: PublicId, limit?: number): Promise<readonly ExportJobRecord[]> {
    const bounded = clampListLimit(limit);
    const docs = await ExportJobModel.find({ ownerId })
      .sort({ createdAt: -1 })
      .limit(bounded)
      .lean<ExportJobDoc[]>()
      .exec();
    return docs.map((doc) => toExportJobRecord(doc));
  }
}
