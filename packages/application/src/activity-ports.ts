import type { PublicId, ReadingGoalRecord, ReadingSessionRecord } from "@lector/domain";
import type { CursorPage } from "./library-ports.js";

export interface ListReadingSessionsOptions {
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly bookId?: PublicId | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

/** Allowed mutable fields for owner-scoped reading session updates. */
export interface ReadingSessionUpdatePatch {
  readonly endedAt?: Date | null | undefined;
  readonly durationMs: number;
  readonly activeEventCount: number;
  readonly idleCapSeconds?: number | undefined;
  readonly startProgress?: number | undefined;
  readonly endProgress?: number | undefined;
  readonly pagesRead?: number | undefined;
  readonly updatedAt: Date;
}

export interface ReadingSessionRepository {
  create(session: ReadingSessionRecord): Promise<ReadingSessionRecord>;
  findByPublicId(ownerId: PublicId, sessionId: PublicId): Promise<ReadingSessionRecord | null>;
  update(
    ownerId: PublicId,
    sessionId: PublicId,
    patch: ReadingSessionUpdatePatch,
  ): Promise<ReadingSessionRecord | null>;
  listByOwner(
    ownerId: PublicId,
    options?: ListReadingSessionsOptions,
  ): Promise<readonly ReadingSessionRecord[]>;
  listPageByOwner(
    ownerId: PublicId,
    options?: ListReadingSessionsOptions,
  ): Promise<CursorPage<ReadingSessionRecord>>;
}

export interface ReadingGoalRepository {
  findByOwner(ownerId: PublicId): Promise<ReadingGoalRecord | null>;
  upsert(goal: ReadingGoalRecord): Promise<ReadingGoalRecord>;
}
