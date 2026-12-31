import type { PublicId, SyncEntityType, SyncOperationType } from "@lector/domain";
import {
  AnnotationModel,
  BookModel,
  BookPreferencesModel,
  CollectionMembershipModel,
  CollectionModel,
  ReadingGoalModel,
  ReadingProgressModel,
  ReadingSessionModel,
  VocabularyEntryModel,
} from "../models/index.js";
import { decodeSyncCursor, encodeSyncCursor, type SyncEntityWatermarks } from "./sync-cursor.js";

const DEFAULT_PULL_LIMIT = 50;
const MAX_PULL_LIMIT = 100;

export interface SyncPullEntityItem {
  readonly entityType: SyncEntityType;
  readonly entityPublicId: string;
  readonly operationType: SyncOperationType;
  readonly revision: number;
  readonly updatedAt: Date;
  readonly deletedAt: Date | null;
  readonly data: Readonly<Record<string, unknown>> | null;
}

export interface SyncPullOptions {
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface SyncPullResult {
  readonly items: readonly SyncPullEntityItem[];
  readonly nextCursor: string | null;
  readonly hasMore: boolean;
  readonly serverTime: Date;
}

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_PULL_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_PULL_LIMIT);
}

function stripMongoInternalFields(raw: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key === "_id" || key === "__v") {
      continue;
    }
    result[key] = value instanceof Date ? value.toISOString() : value;
  }
  return result;
}

export function compareCodeUnit(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isAfterWatermark(
  ts: Date,
  id: string,
  watermark: { ts: string; id: string } | undefined,
): boolean {
  if (watermark === undefined) {
    return true;
  }
  const wmMs = new Date(watermark.ts).getTime();
  const tsMs = ts.getTime();
  if (tsMs > wmMs) {
    return true;
  }
  if (tsMs === wmMs && id > watermark.id) {
    return true;
  }
  return false;
}

function buildWatermarkFilter(
  ownerId: PublicId,
  tsField: string,
  idField: string,
  watermark: { ts: string; id: string } | undefined,
): Record<string, unknown> {
  if (watermark === undefined) {
    return { ownerId };
  }
  const wmDate = new Date(watermark.ts);
  return {
    ownerId,
    $or: [{ [tsField]: { $gt: wmDate } }, { [tsField]: wmDate, [idField]: { $gt: watermark.id } }],
  };
}

function toPullItem(
  entityType: SyncEntityType,
  entityPublicId: string,
  updatedAt: Date,
  rawDoc: Record<string, unknown>,
  options: { readonly defaultOp?: SyncOperationType; readonly supportsTombstone?: boolean } = {},
): SyncPullEntityItem {
  const deletedAtRaw = options.supportsTombstone === true ? rawDoc.deletedAt : null;
  const deletedAt = deletedAtRaw instanceof Date ? new Date(deletedAtRaw.getTime()) : null;
  const rawRevision = rawDoc.revision;
  const revision =
    typeof rawRevision === "number" && Number.isFinite(rawRevision) ? rawRevision : 1;

  if (deletedAt !== null) {
    return {
      entityType,
      entityPublicId,
      operationType: "delete",
      revision,
      updatedAt: new Date(updatedAt.getTime()),
      deletedAt,
      data: null,
    };
  }

  return {
    entityType,
    entityPublicId,
    operationType: options.defaultOp ?? "update",
    revision,
    updatedAt: new Date(updatedAt.getTime()),
    deletedAt: null,
    data: stripMongoInternalFields(rawDoc),
  };
}

export class MongoSyncPullRepository {
  async pull(ownerId: PublicId, options: SyncPullOptions = {}): Promise<SyncPullResult> {
    const limit = normalizeLimit(options.limit);
    const fetchLimit = limit + 1;
    const priorWatermarks: SyncEntityWatermarks =
      options.cursor !== undefined ? decodeSyncCursor(options.cursor).watermarks : {};

    const membershipWm = priorWatermarks.collection_membership;
    const membershipQuery =
      membershipWm !== undefined
        ? (() => {
            const wmDate = new Date(membershipWm.ts);
            return Promise.all([
              CollectionMembershipModel.aggregate<Record<string, unknown>>([
                {
                  $match: {
                    ownerId,
                    addedAt: wmDate,
                    $expr: {
                      $gt: [{ $concat: ["$collectionId", ":", "$bookId"] }, membershipWm.id],
                    },
                  },
                },
                { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
                { $sort: { _syncId: 1 } },
                { $limit: fetchLimit },
                { $project: { _syncId: 0 } },
              ]).exec(),
              CollectionMembershipModel.aggregate<Record<string, unknown>>([
                {
                  $match: {
                    ownerId,
                    addedAt: { $gt: wmDate },
                  },
                },
                { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
                { $sort: { addedAt: 1, _syncId: 1 } },
                { $limit: fetchLimit },
                { $project: { _syncId: 0 } },
              ]).exec(),
            ]).then(([sameTs, strictlyAfter]) => [...sameTs, ...strictlyAfter]);
          })()
        : CollectionMembershipModel.aggregate<Record<string, unknown>>([
            { $match: { ownerId } },
            { $addFields: { _syncId: { $concat: ["$collectionId", ":", "$bookId"] } } },
            { $sort: { addedAt: 1, _syncId: 1 } },
            { $limit: fetchLimit },
            { $project: { _syncId: 0 } },
          ]).exec();

    const [
      books,
      bookPrefs,
      collections,
      memberships,
      progressDocs,
      annotations,
      vocabEntries,
      goals,
      sessions,
    ] = await Promise.all([
      BookModel.find(buildWatermarkFilter(ownerId, "updatedAt", "publicId", priorWatermarks.book))
        .sort({ updatedAt: 1, publicId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      BookPreferencesModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "bookId", priorWatermarks.book_preferences),
      )
        .sort({ updatedAt: 1, bookId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      CollectionModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "publicId", priorWatermarks.collection),
      )
        .sort({ updatedAt: 1, publicId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      membershipQuery,
      ReadingProgressModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "bookId", priorWatermarks.reading_progress),
      )
        .sort({ updatedAt: 1, bookId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      AnnotationModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "publicId", priorWatermarks.annotation),
      )
        .sort({ updatedAt: 1, publicId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      VocabularyEntryModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "publicId", priorWatermarks.vocabulary_entry),
      )
        .sort({ updatedAt: 1, publicId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      ReadingGoalModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "ownerId", priorWatermarks.reading_goal),
      )
        .sort({ updatedAt: 1, ownerId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
      ReadingSessionModel.find(
        buildWatermarkFilter(ownerId, "updatedAt", "publicId", priorWatermarks.reading_session),
      )
        .sort({ updatedAt: 1, publicId: 1 })
        .limit(fetchLimit)
        .lean<Array<Record<string, unknown>>>()
        .exec(),
    ]);

    const candidates: SyncPullEntityItem[] = [];

    for (const doc of books) {
      candidates.push(
        toPullItem("book", String(doc.publicId), doc.updatedAt as Date, doc, {
          supportsTombstone: true,
        }),
      );
    }
    for (const doc of bookPrefs) {
      candidates.push(
        toPullItem("book_preferences", String(doc.bookId), doc.updatedAt as Date, doc),
      );
    }
    for (const doc of collections) {
      candidates.push(
        toPullItem("collection", String(doc.publicId), doc.updatedAt as Date, doc, {
          supportsTombstone: true,
        }),
      );
    }
    const filteredMemberships: SyncPullEntityItem[] = [];
    for (const doc of memberships) {
      const compositeId = `${String(doc.collectionId)}:${String(doc.bookId)}`;
      const addedAt = doc.addedAt as Date;
      if (isAfterWatermark(addedAt, compositeId, membershipWm)) {
        filteredMemberships.push(toPullItem("collection_membership", compositeId, addedAt, doc));
      }
    }
    filteredMemberships.sort((a, b) => {
      const diff = a.updatedAt.getTime() - b.updatedAt.getTime();
      if (diff !== 0) return diff;
      return compareCodeUnit(a.entityPublicId, b.entityPublicId);
    });
    candidates.push(...filteredMemberships.slice(0, fetchLimit));

    for (const doc of progressDocs) {
      candidates.push(
        toPullItem("reading_progress", String(doc.bookId), doc.updatedAt as Date, doc, {
          defaultOp: "checkpoint",
        }),
      );
    }
    for (const doc of annotations) {
      candidates.push(
        toPullItem("annotation", String(doc.publicId), doc.updatedAt as Date, doc, {
          supportsTombstone: true,
        }),
      );
    }
    for (const doc of vocabEntries) {
      candidates.push(
        toPullItem("vocabulary_entry", String(doc.publicId), doc.updatedAt as Date, doc, {
          supportsTombstone: true,
        }),
      );
    }
    for (const doc of goals) {
      candidates.push(toPullItem("reading_goal", String(doc.ownerId), doc.updatedAt as Date, doc));
    }
    for (const doc of sessions) {
      candidates.push(
        toPullItem("reading_session", String(doc.publicId), doc.updatedAt as Date, doc),
      );
    }

    candidates.sort((a, b) => {
      const timeDiff = a.updatedAt.getTime() - b.updatedAt.getTime();
      if (timeDiff !== 0) return timeDiff;
      const idDiff = compareCodeUnit(a.entityPublicId, b.entityPublicId);
      if (idDiff !== 0) return idDiff;
      return compareCodeUnit(a.entityType, b.entityType);
    });

    const hasMore = candidates.length > limit;
    const pageItems = hasMore ? candidates.slice(0, limit) : candidates;

    const nextWatermarks: SyncEntityWatermarks = { ...priorWatermarks };
    for (const item of pageItems) {
      nextWatermarks[item.entityType] = {
        ts: item.updatedAt.toISOString(),
        id: item.entityPublicId,
      };
    }

    const nextCursor =
      pageItems.length > 0 ? encodeSyncCursor(nextWatermarks) : (options.cursor ?? null);

    return {
      items: pageItems,
      nextCursor,
      hasMore,
      serverTime: new Date(),
    };
  }
}
