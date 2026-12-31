import {
  type ActivityStatsSummary,
  aggregateActivityStats,
  computeActiveDurationMs,
  DEFAULT_ACTIVITY_TIMEZONE,
  DEFAULT_IDLE_CAP_SECONDS,
  nextRevision,
  type PublicId,
  READING_ESTIMATION_METHOD,
  READING_GOAL_SCHEMA_VERSION,
  READING_SESSION_SCHEMA_VERSION,
  type ReadingGoalRecord,
  type ReadingSessionRecord,
  type ReadingSessionSource,
} from "@lector/domain";
import type {
  ReadingGoalRepository,
  ReadingSessionRepository,
  ReadingSessionUpdatePatch,
} from "./activity-ports.js";
import { type Actor, authorize } from "./authz.js";
import { ConflictError, NotFoundError, ValidationError } from "./errors.js";
import type { BookRepository } from "./library-ports.js";
import { DEFAULT_PAGE_LIMIT, MAX_PAGE_LIMIT } from "./library-use-cases.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
export const DEFAULT_ACTIVITY_WINDOW_DAYS = 30;
export const MAX_ACTIVITY_WINDOW_DAYS = 366;
const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_TIMEZONE_LENGTH = 64;

function validatePageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_PAGE_LIMIT) {
    throw new ValidationError(`Please choose between 1 and ${MAX_PAGE_LIMIT} items.`);
  }
  return limit;
}

function validateValidDate(value: Date, field: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new ValidationError(`${field} must be a valid Date`);
  }
}

function validateNonNegativeInt(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new ValidationError(`${field} must be a non-negative integer`);
  }
}

function validatePositiveIntRange(
  value: number | undefined,
  min: number,
  max: number,
  field: string,
): void {
  if (value !== undefined && (!Number.isInteger(value) || value < min || value > max)) {
    throw new ValidationError(`${field} must be an integer between ${min} and ${max}`);
  }
}

function validateProgress(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 1)) {
    throw new ValidationError(`${field} must be a finite number between 0 and 1`);
  }
}

function validateSessionSource(source: ReadingSessionSource): void {
  if (source !== "web" && source !== "desktop") {
    throw new ValidationError(`Unsupported session source: ${String(source)}`);
  }
}

export interface StartReadingSessionDeps {
  readonly books: BookRepository;
  readonly sessions: ReadingSessionRepository;
  readonly clock: Clock;
  readonly idGenerator: IdGenerator;
  readonly logger: LoggerPort;
}

export interface StartReadingSessionInput {
  readonly actor: Actor;
  readonly publicId?: PublicId | undefined;
  readonly bookId: PublicId;
  readonly deviceId?: string | undefined;
  readonly startedAt: Date;
  readonly endedAt?: Date | null | undefined;
  readonly durationMs?: number | undefined;
  readonly activeEventCount?: number | undefined;
  readonly idleCapSeconds?: number | undefined;
  readonly startProgress?: number | undefined;
  readonly endProgress?: number | undefined;
  readonly pagesRead?: number | undefined;
  readonly source: ReadingSessionSource;
}

export async function startReadingSession(
  deps: StartReadingSessionDeps,
  input: StartReadingSessionInput,
): Promise<ReadingSessionRecord> {
  authorize(input.actor, "activity:write", { ownerId: input.actor?.userId });

  const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
  if (book === null) {
    throw new NotFoundError("Book not found");
  }

  validateSessionSource(input.source);
  validateValidDate(input.startedAt, "startedAt");

  const now = deps.clock.now();
  if (input.startedAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) {
    throw new ValidationError("Start time can't be in the future. Please check your device clock.");
  }

  if (input.endedAt instanceof Date) {
    validateValidDate(input.endedAt, "endedAt");
    if (input.endedAt.getTime() < input.startedAt.getTime()) {
      throw new ValidationError("End time can't be before start time.");
    }
    if (input.endedAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) {
      throw new ValidationError("End time can't be in the future. Please check your device clock.");
    }
  }

  const rawDurationMs = input.durationMs ?? 0;
  const activeEventCount = input.activeEventCount ?? 0;
  const idleCapSeconds = input.idleCapSeconds ?? DEFAULT_IDLE_CAP_SECONDS;

  validateNonNegativeInt(rawDurationMs, "durationMs");
  validateNonNegativeInt(activeEventCount, "activeEventCount");
  validatePositiveIntRange(idleCapSeconds, 1, 3600, "idleCapSeconds");
  validateProgress(input.startProgress, "startProgress");
  validateProgress(input.endProgress, "endProgress");
  validateNonNegativeInt(input.pagesRead, "pagesRead");

  const publicId = input.publicId ?? deps.idGenerator.generate();
  if (input.publicId !== undefined) {
    const existing = await deps.sessions.findByPublicId(input.actor.userId, input.publicId);
    if (existing !== null) {
      throw new ConflictError("This reading session was already saved.");
    }
  }

  const durationMs = computeActiveDurationMs({
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    durationMs: rawDurationMs,
    activeEventCount,
    idleCapSeconds,
  });

  const session: ReadingSessionRecord = {
    publicId,
    ownerId: input.actor.userId,
    bookId: input.bookId,
    ...(input.deviceId !== undefined ? { deviceId: input.deviceId } : {}),
    startedAt: input.startedAt,
    ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
    durationMs,
    activeEventCount,
    idleCapSeconds,
    estimationMethod: READING_ESTIMATION_METHOD,
    ...(input.startProgress !== undefined ? { startProgress: input.startProgress } : {}),
    ...(input.endProgress !== undefined ? { endProgress: input.endProgress } : {}),
    ...(input.pagesRead !== undefined ? { pagesRead: input.pagesRead } : {}),
    source: input.source,
    createdAt: now,
    updatedAt: now,
    schemaVersion: READING_SESSION_SCHEMA_VERSION,
  };

  const created = await deps.sessions.create(session);
  deps.logger.info("reading_session.started", {
    source: created.source,
    durationMs: created.durationMs,
    activeEventCount: created.activeEventCount,
  });
  return created;
}

export interface UpdateReadingSessionDeps {
  readonly sessions: ReadingSessionRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export interface UpdateReadingSessionInput {
  readonly actor: Actor;
  readonly sessionId: PublicId;
  readonly endedAt?: Date | null | undefined;
  readonly durationMs?: number | undefined;
  readonly activeEventCount?: number | undefined;
  readonly idleCapSeconds?: number | undefined;
  readonly startProgress?: number | undefined;
  readonly endProgress?: number | undefined;
  readonly pagesRead?: number | undefined;
}

export async function updateReadingSession(
  deps: UpdateReadingSessionDeps,
  input: UpdateReadingSessionInput,
): Promise<ReadingSessionRecord> {
  authorize(input.actor, "activity:write", { ownerId: input.actor?.userId });

  const existing = await deps.sessions.findByPublicId(input.actor.userId, input.sessionId);
  if (existing === null) {
    throw new NotFoundError("Reading session not found");
  }

  const now = deps.clock.now();
  if (input.endedAt instanceof Date) {
    validateValidDate(input.endedAt, "endedAt");
    if (input.endedAt.getTime() < existing.startedAt.getTime()) {
      throw new ValidationError("End time can't be before start time.");
    }
    if (input.endedAt.getTime() > now.getTime() + MAX_CLOCK_SKEW_MS) {
      throw new ValidationError("End time can't be in the future. Please check your device clock.");
    }
  }

  validateNonNegativeInt(input.durationMs, "durationMs");
  validateNonNegativeInt(input.activeEventCount, "activeEventCount");
  validatePositiveIntRange(input.idleCapSeconds, 1, 3600, "idleCapSeconds");
  validateProgress(input.startProgress, "startProgress");
  validateProgress(input.endProgress, "endProgress");
  validateNonNegativeInt(input.pagesRead, "pagesRead");

  const nextEndedAt = input.endedAt !== undefined ? input.endedAt : existing.endedAt;
  const nextActiveEventCount = input.activeEventCount ?? existing.activeEventCount;
  const nextIdleCapSeconds =
    input.idleCapSeconds ?? existing.idleCapSeconds ?? DEFAULT_IDLE_CAP_SECONDS;
  const rawDurationMs = input.durationMs ?? existing.durationMs;

  const durationMs = computeActiveDurationMs({
    startedAt: existing.startedAt,
    endedAt: nextEndedAt,
    durationMs: rawDurationMs,
    activeEventCount: nextActiveEventCount,
    idleCapSeconds: nextIdleCapSeconds,
  });

  const patch: ReadingSessionUpdatePatch = {
    ...(input.endedAt !== undefined ? { endedAt: input.endedAt } : {}),
    durationMs,
    activeEventCount: nextActiveEventCount,
    idleCapSeconds: nextIdleCapSeconds,
    ...(input.startProgress !== undefined ? { startProgress: input.startProgress } : {}),
    ...(input.endProgress !== undefined ? { endProgress: input.endProgress } : {}),
    ...(input.pagesRead !== undefined ? { pagesRead: input.pagesRead } : {}),
    updatedAt: now,
  };

  const updated = await deps.sessions.update(input.actor.userId, input.sessionId, patch);
  if (updated === null) {
    throw new NotFoundError("Reading session not found");
  }

  deps.logger.info("reading_session.updated", {
    durationMs: updated.durationMs,
    activeEventCount: updated.activeEventCount,
  });
  return updated;
}

export interface GetReadingActivityDeps {
  readonly books: BookRepository;
  readonly sessions: ReadingSessionRepository;
  readonly goals: ReadingGoalRepository;
  readonly clock: Clock;
}

export interface GetReadingActivityInput {
  readonly actor: Actor;
  readonly from?: Date | undefined;
  readonly to?: Date | undefined;
  readonly bookId?: PublicId | undefined;
  readonly cursor?: string | undefined;
  readonly limit?: number | undefined;
}

export interface ActivityFormatBreakdownItem {
  readonly format: string;
  readonly durationMs: number;
  readonly sessionCount: number;
  readonly pagesRead: number;
}

export interface ActivityBookBreakdownItem {
  readonly bookId: PublicId;
  readonly title: string;
  readonly format: string;
  readonly durationMs: number;
  readonly sessionCount: number;
  readonly pagesRead: number;
}

export interface ReadingActivityResult {
  readonly from: Date;
  readonly to: Date;
  readonly stats: ActivityStatsSummary;
  readonly sessions: readonly ReadingSessionRecord[];
  readonly nextCursor: string | null;
  readonly longestStreakDays?: number | undefined;
  readonly avgDailyMinutes?: number | undefined;
  readonly formatBreakdown?: readonly ActivityFormatBreakdownItem[] | undefined;
  readonly bookBreakdown?: readonly ActivityBookBreakdownItem[] | undefined;
}

function computeLongestStreakDays(dates: readonly string[]): number {
  if (dates.length === 0) return 0;
  let longest = 1;
  let current = 1;
  for (let i = 1; i < dates.length; i += 1) {
    const prev = dates[i - 1];
    const curr = dates[i];
    if (!prev || !curr) continue;
    const prevMs = Date.parse(`${prev}T00:00:00.000Z`);
    const currMs = Date.parse(`${curr}T00:00:00.000Z`);
    if (Number.isFinite(prevMs) && Number.isFinite(currMs) && currMs - prevMs === DAY_MS) {
      current += 1;
      if (current > longest) longest = current;
    } else if (curr !== prev) {
      current = 1;
    }
  }
  return longest;
}

export async function getReadingActivity(
  deps: GetReadingActivityDeps,
  input: GetReadingActivityInput,
): Promise<ReadingActivityResult> {
  authorize(input.actor, "activity:read", { ownerId: input.actor?.userId });
  const limit = validatePageLimit(input.limit);

  const bookMap = new Map<PublicId, { readonly title: string; readonly format: string }>();
  const bookLookupCache = new Map<
    PublicId,
    { readonly title: string; readonly format: string } | null
  >();

  if (input.bookId !== undefined) {
    const book = await deps.books.findByPublicId(input.actor.userId, input.bookId);
    if (book === null) {
      throw new NotFoundError("Book not found");
    }
    const meta = { title: book.title, format: book.format };
    bookLookupCache.set(input.bookId, meta);
    bookMap.set(input.bookId, meta);
  }

  const now = deps.clock.now();
  const to = input.to ?? now;
  const from = input.from ?? new Date(to.getTime() - DEFAULT_ACTIVITY_WINDOW_DAYS * DAY_MS);

  validateValidDate(from, "from");
  validateValidDate(to, "to");
  if (from.getTime() > to.getTime()) {
    throw new ValidationError("Start date must be before or equal to end date.");
  }
  if (to.getTime() - from.getTime() > MAX_ACTIVITY_WINDOW_DAYS * DAY_MS) {
    throw new ValidationError(`Please choose a date range of ${MAX_ACTIVITY_WINDOW_DAYS} days or fewer.`);
  }

  const filter = {
    from,
    to,
    ...(input.bookId !== undefined ? { bookId: input.bookId } : {}),
  };

  const [allSessions, page, goals] = await Promise.all([
    deps.sessions.listByOwner(input.actor.userId, filter),
    deps.sessions.listPageByOwner(input.actor.userId, {
      ...filter,
      ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
      limit,
    }),
    deps.goals.findByOwner(input.actor.userId),
  ]);

  const stats = aggregateActivityStats(allSessions, goals, now);
  const longestStreakDays = computeLongestStreakDays(stats.dailyBuckets.map((b) => b.date));
  const avgDailyMinutes =
    stats.activeDays > 0
      ? Math.round((stats.totalDurationMs / 60_000 / stats.activeDays) * 10) / 10
      : 0;

  const uniqueBookIds = Array.from(new Set(allSessions.map((s) => s.bookId))).filter(
    (id) => !bookLookupCache.has(id),
  );
  await Promise.all(
    uniqueBookIds.map(async (id) => {
      const book = await deps.books.findByPublicId(input.actor.userId, id);
      const meta = book !== null ? { title: book.title, format: book.format } : null;
      bookLookupCache.set(id, meta);
      if (meta !== null) {
        bookMap.set(id, meta);
      }
    }),
  );

  const formatAgg = new Map<
    string,
    { durationMs: number; sessionCount: number; pagesRead: number }
  >();
  const bookAgg = new Map<
    PublicId,
    { title: string; format: string; durationMs: number; sessionCount: number; pagesRead: number }
  >();

  for (const session of allSessions) {
    const activeDurationMs = computeActiveDurationMs(session);
    if (activeDurationMs <= 0) continue;
    const pages =
      session.pagesRead !== undefined && Number.isFinite(session.pagesRead) && session.pagesRead > 0
        ? session.pagesRead
        : 0;
    const meta = bookMap.get(session.bookId);
    const format = meta?.format ?? "unknown";
    const title = meta?.title ?? session.bookId;

    const existingFmt = formatAgg.get(format);
    if (existingFmt) {
      existingFmt.durationMs += activeDurationMs;
      existingFmt.sessionCount += 1;
      existingFmt.pagesRead += pages;
    } else {
      formatAgg.set(format, { durationMs: activeDurationMs, sessionCount: 1, pagesRead: pages });
    }

    const existingBook = bookAgg.get(session.bookId);
    if (existingBook) {
      existingBook.durationMs += activeDurationMs;
      existingBook.sessionCount += 1;
      existingBook.pagesRead += pages;
    } else {
      bookAgg.set(session.bookId, {
        title,
        format,
        durationMs: activeDurationMs,
        sessionCount: 1,
        pagesRead: pages,
      });
    }
  }

  const formatBreakdown: readonly ActivityFormatBreakdownItem[] = Array.from(formatAgg.entries())
    .map(([format, agg]) => ({ format, ...agg }))
    .sort((a, b) => b.durationMs - a.durationMs);

  const bookBreakdown: readonly ActivityBookBreakdownItem[] = Array.from(bookAgg.entries())
    .map(([bookId, agg]) => ({ bookId, ...agg }))
    .sort((a, b) => b.durationMs - a.durationMs);

  return {
    from,
    to,
    stats,
    sessions: page.items,
    nextCursor: page.nextCursor,
    longestStreakDays,
    avgDailyMinutes,
    formatBreakdown,
    bookBreakdown,
  };
}

export interface GetReadingGoalsDeps {
  readonly goals: ReadingGoalRepository;
  readonly clock: Clock;
}

export interface GetReadingGoalsInput {
  readonly actor: Actor;
}

export async function getReadingGoals(
  deps: GetReadingGoalsDeps,
  input: GetReadingGoalsInput,
): Promise<ReadingGoalRecord> {
  authorize(input.actor, "goal:read", { ownerId: input.actor?.userId });

  const existing = await deps.goals.findByOwner(input.actor.userId);
  if (existing !== null) {
    return existing;
  }

  return {
    ownerId: input.actor.userId,
    timezone: DEFAULT_ACTIVITY_TIMEZONE,
    updatedAt: deps.clock.now(),
    revision: 0,
    schemaVersion: READING_GOAL_SCHEMA_VERSION,
  };
}

export interface UpsertReadingGoalsDeps {
  readonly goals: ReadingGoalRepository;
  readonly clock: Clock;
  readonly logger: LoggerPort;
}

export type ReadingGoalOptionalField =
  | "dailyTargetMinutes"
  | "weeklyTargetMinutes"
  | "dailyTargetPages"
  | "weeklyTargetPages"
  | "timezone";

export interface ReadingGoalUpsertOptions {
  readonly expectedRevision?: number | undefined;
  readonly clearFields?: readonly ReadingGoalOptionalField[] | undefined;
}

type ReadingGoalRepositoryWithOcc = ReadingGoalRepository & {
  upsert(goal: ReadingGoalRecord, options?: ReadingGoalUpsertOptions): Promise<ReadingGoalRecord>;
};

export interface UpsertReadingGoalsInput {
  readonly actor: Actor;
  readonly dailyTargetMinutes?: number | null | undefined;
  readonly weeklyTargetMinutes?: number | null | undefined;
  readonly dailyTargetPages?: number | null | undefined;
  readonly weeklyTargetPages?: number | null | undefined;
  readonly timezone?: string | undefined;
  readonly expectedRevision?: number | undefined;
}

export async function upsertReadingGoals(
  deps: UpsertReadingGoalsDeps,
  input: UpsertReadingGoalsInput,
): Promise<ReadingGoalRecord> {
  authorize(input.actor, "goal:write", { ownerId: input.actor?.userId });

  if (
    input.expectedRevision !== undefined &&
    (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0)
  ) {
    throw new ValidationError("expectedRevision must be a non-negative integer");
  }

  validatePositiveIntRange(
    input.dailyTargetMinutes === null ? undefined : input.dailyTargetMinutes,
    1,
    1440,
    "dailyTargetMinutes",
  );
  validatePositiveIntRange(
    input.weeklyTargetMinutes === null ? undefined : input.weeklyTargetMinutes,
    1,
    10080,
    "weeklyTargetMinutes",
  );
  validatePositiveIntRange(
    input.dailyTargetPages === null ? undefined : input.dailyTargetPages,
    1,
    5000,
    "dailyTargetPages",
  );
  validatePositiveIntRange(
    input.weeklyTargetPages === null ? undefined : input.weeklyTargetPages,
    1,
    35000,
    "weeklyTargetPages",
  );

  let timezone: string | undefined;
  if (input.timezone !== undefined) {
    const trimmed = input.timezone.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_TIMEZONE_LENGTH) {
      throw new ValidationError(
        `timezone must be a non-empty string up to ${MAX_TIMEZONE_LENGTH} characters`,
      );
    }
    timezone = trimmed;
  }

  const existing = await deps.goals.findByOwner(input.actor.userId);
  const currentRevision = existing?.revision ?? 0;
  if (input.expectedRevision !== undefined && currentRevision !== input.expectedRevision) {
    throw new ConflictError("Reading goals were updated elsewhere. Please reload and try again.");
  }

  const clearFields: ReadingGoalOptionalField[] = [];
  if (input.dailyTargetMinutes === null) clearFields.push("dailyTargetMinutes");
  if (input.weeklyTargetMinutes === null) clearFields.push("weeklyTargetMinutes");
  if (input.dailyTargetPages === null) clearFields.push("dailyTargetPages");
  if (input.weeklyTargetPages === null) clearFields.push("weeklyTargetPages");

  const dailyTargetMinutes =
    input.dailyTargetMinutes === null
      ? undefined
      : (input.dailyTargetMinutes ?? existing?.dailyTargetMinutes);
  const weeklyTargetMinutes =
    input.weeklyTargetMinutes === null
      ? undefined
      : (input.weeklyTargetMinutes ?? existing?.weeklyTargetMinutes);
  const dailyTargetPages =
    input.dailyTargetPages === null
      ? undefined
      : (input.dailyTargetPages ?? existing?.dailyTargetPages);
  const weeklyTargetPages =
    input.weeklyTargetPages === null
      ? undefined
      : (input.weeklyTargetPages ?? existing?.weeklyTargetPages);

  const record: ReadingGoalRecord = {
    ownerId: input.actor.userId,
    ...(dailyTargetMinutes !== undefined ? { dailyTargetMinutes } : {}),
    ...(weeklyTargetMinutes !== undefined ? { weeklyTargetMinutes } : {}),
    ...(dailyTargetPages !== undefined ? { dailyTargetPages } : {}),
    ...(weeklyTargetPages !== undefined ? { weeklyTargetPages } : {}),
    timezone: timezone ?? existing?.timezone ?? DEFAULT_ACTIVITY_TIMEZONE,
    updatedAt: deps.clock.now(),
    revision: existing !== null ? nextRevision(existing.revision) : 1,
    schemaVersion: READING_GOAL_SCHEMA_VERSION,
  };

  const goalsRepo = deps.goals as ReadingGoalRepositoryWithOcc;
  const upsertOptions: ReadingGoalUpsertOptions = {
    ...(input.expectedRevision !== undefined ? { expectedRevision: input.expectedRevision } : {}),
    ...(clearFields.length > 0 ? { clearFields } : {}),
  };
  const hasOptions =
    upsertOptions.expectedRevision !== undefined || upsertOptions.clearFields !== undefined;
  const saved = hasOptions
    ? await goalsRepo.upsert(record, upsertOptions)
    : await deps.goals.upsert(record);
  deps.logger.info("reading_goals.upserted", { revision: saved.revision });
  return saved;
}
