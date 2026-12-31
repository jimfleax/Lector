import type {
  CursorPage,
  ListReadingSessionsOptions,
  ReadingSessionRepository,
  ReadingSessionUpdatePatch,
} from "@lector/application";
import type { PublicId, ReadingSessionRecord } from "@lector/domain";
import { ReadingSessionModel, type ReadingSessionDoc } from "../models/index.js";
import { translatePersistenceError } from "./errors.js";
import {
  decodeTimestampCursor,
  encodeTimestampCursor,
  toReadingSessionRecord,
} from "./phase3-mappers.js";

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_UNBOUNDED_SESSIONS_LIMIT = 5000;

function normalizeLimit(limit: number | undefined): number {
  if (limit === undefined) {
    return DEFAULT_LIMIT;
  }
  return Math.min(Math.max(limit, 1), MAX_LIMIT);
}

function buildSessionFilter(
  ownerId: PublicId,
  options: ListReadingSessionsOptions,
): Record<string, unknown> {
  const filter: Record<string, unknown> = { ownerId };
  if (options.bookId !== undefined) {
    filter.bookId = options.bookId;
  }
  if (options.from !== undefined || options.to !== undefined) {
    const startedRange: Record<string, Date> = {};
    if (options.from !== undefined) {
      startedRange.$gte = options.from;
    }
    if (options.to !== undefined) {
      startedRange.$lte = options.to;
    }
    filter.startedAt = startedRange;
  }
  return filter;
}

export class MongoReadingSessionRepository implements ReadingSessionRepository {
  async create(session: ReadingSessionRecord): Promise<ReadingSessionRecord> {
    const payload: Record<string, unknown> = {
      publicId: session.publicId,
      ownerId: session.ownerId,
      bookId: session.bookId,
      startedAt: session.startedAt,
      endedAt: session.endedAt ?? null,
      durationMs: session.durationMs,
      activeEventCount: session.activeEventCount,
      estimationMethod: session.estimationMethod,
      source: session.source,
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      schemaVersion: session.schemaVersion,
    };
    if (session.deviceId !== undefined) {
      payload.deviceId = session.deviceId;
    }
    if (session.idleCapSeconds !== undefined) {
      payload.idleCapSeconds = session.idleCapSeconds;
    }
    if (session.startProgress !== undefined) {
      payload.startProgress = session.startProgress;
    }
    if (session.endProgress !== undefined) {
      payload.endProgress = session.endProgress;
    }
    if (session.pagesRead !== undefined) {
      payload.pagesRead = session.pagesRead;
    }

    try {
      const created = await ReadingSessionModel.create(payload);
      return toReadingSessionRecord(created.toObject());
    } catch (error) {
      translatePersistenceError(
        error,
        "Reading session with this publicId already exists for owner",
      );
    }
  }

  async findByPublicId(
    ownerId: PublicId,
    sessionId: PublicId,
  ): Promise<ReadingSessionRecord | null> {
    const doc = await ReadingSessionModel.findOne({ ownerId, publicId: sessionId })
      .lean<ReadingSessionDoc>()
      .exec();
    return doc === null ? null : toReadingSessionRecord(doc);
  }

  async update(
    ownerId: PublicId,
    sessionId: PublicId,
    patch: ReadingSessionUpdatePatch,
  ): Promise<ReadingSessionRecord | null> {
    const setFields: Record<string, unknown> = {
      durationMs: patch.durationMs,
      activeEventCount: patch.activeEventCount,
      updatedAt: patch.updatedAt,
    };
    if (patch.endedAt !== undefined) {
      setFields.endedAt = patch.endedAt;
    }
    if (patch.idleCapSeconds !== undefined) {
      setFields.idleCapSeconds = patch.idleCapSeconds;
    }
    if (patch.startProgress !== undefined) {
      setFields.startProgress = patch.startProgress;
    }
    if (patch.endProgress !== undefined) {
      setFields.endProgress = patch.endProgress;
    }
    if (patch.pagesRead !== undefined) {
      setFields.pagesRead = patch.pagesRead;
    }

    const updated = await ReadingSessionModel.findOneAndUpdate(
      { ownerId, publicId: sessionId },
      { $set: setFields },
      { returnDocument: "after", runValidators: true },
    )
      .lean<ReadingSessionDoc>()
      .exec();
    return updated === null ? null : toReadingSessionRecord(updated);
  }

  async listByOwner(
    ownerId: PublicId,
    options: ListReadingSessionsOptions = {},
  ): Promise<readonly ReadingSessionRecord[]> {
    const filter = buildSessionFilter(ownerId, options);
    const limit =
      options.limit !== undefined
        ? normalizeLimit(options.limit)
        : DEFAULT_UNBOUNDED_SESSIONS_LIMIT;
    const docs = await ReadingSessionModel.find(filter)
      .sort({ startedAt: -1, publicId: -1 })
      .limit(limit)
      .lean<ReadingSessionDoc[]>()
      .exec();
    return docs.map(toReadingSessionRecord);
  }

  async listPageByOwner(
    ownerId: PublicId,
    options: ListReadingSessionsOptions = {},
  ): Promise<CursorPage<ReadingSessionRecord>> {
    const limit = normalizeLimit(options.limit);
    const filter = buildSessionFilter(ownerId, options);

    if (options.cursor !== undefined) {
      const cursor = decodeTimestampCursor(options.cursor);
      filter.$and = [
        {
          $or: [
            { startedAt: { $lt: cursor.timestamp } },
            { startedAt: cursor.timestamp, publicId: { $lt: cursor.publicId } },
          ],
        },
      ];
    }

    const docs = await ReadingSessionModel.find(filter)
      .sort({ startedAt: -1, publicId: -1 })
      .limit(limit + 1)
      .lean<ReadingSessionDoc[]>()
      .exec();

    const hasMore = docs.length > limit;
    const pageDocs = hasMore ? docs.slice(0, limit) : docs;
    const last = pageDocs[pageDocs.length - 1];

    return {
      items: pageDocs.map(toReadingSessionRecord),
      nextCursor:
        hasMore && last !== undefined ? encodeTimestampCursor(last.startedAt, last.publicId) : null,
    };
  }
}
