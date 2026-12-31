import { describe, expect, it } from "vitest";
import type {
  AnnotationRecord,
  BookPreferencesRecord,
  BookRecord,
  CollectionMembershipRecord,
  CollectionRecord,
  PublicId,
  ReadingGoalRecord,
  ReadingProgressRecord,
  ReadingSessionRecord,
  SyncEntityType,
  VocabularyEntryRecord,
} from "@lector/domain";
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from "./errors.js";
import type { Actor } from "./authz.js";
import type { AnnotationRepository, AnnotationUpdatePatch } from "./annotation-ports.js";
import type { ReadingGoalUpsertOptions } from "./activity-use-cases.js";
import type {
  ReadingGoalRepository,
  ReadingSessionRepository,
  ReadingSessionUpdatePatch,
} from "./activity-ports.js";
import type {
  BookPreferencesRepository,
  BookPreferencesUpdatePatch,
  BookRepository,
  BookUpdatePatch,
  CollectionMembershipRepository,
  CollectionRepository,
  CollectionUpdatePatch,
  CursorPage,
  ReadingProgressRepository,
} from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";
import type {
  ListSyncConflictsOptions,
  SyncConflictRecord,
  SyncConflictRepository,
  SyncConflictResolvePatch,
  SyncEntityWatermark,
  SyncPullEntityChange,
  SyncPullRepository,
  SyncReceiptRecord,
  SyncReceiptRepository,
} from "./sync-ports.js";
import {
  decodeSyncCursor,
  encodeSyncCursor,
  getSyncStatus,
  listSyncConflicts,
  pullSyncChanges,
  pushSyncOperations,
  resolveSyncConflict,
  STALE_PENDING_RECEIPT_MS,
  SYNC_PUSH_MAX_OPERATIONS,
  SYNC_RECEIPT_PENDING_REASON,
  type SyncOperationInput,
  type SyncUseCaseDeps,
} from "./sync-use-cases.js";
import type { VocabularyEntryRepository, VocabularyEntryUpdatePatch } from "./vocabulary-ports.js";

function makeActor(userId: PublicId = "user-a", sessionId: PublicId = "sess-a"): Actor {
  return { userId, sessionId, status: "active", platform: "web" };
}

class FakeClock implements Clock {
  private currentMs: number;
  constructor(initialIso = "2026-06-01T12:00:00.000Z") {
    this.currentMs = Date.parse(initialIso);
  }
  now(): Date {
    return new Date(this.currentMs);
  }
  advanceMs(ms: number): void {
    this.currentMs += ms;
  }
  setIso(iso: string): void {
    this.currentMs = Date.parse(iso);
  }
}

class FakeIdGenerator implements IdGenerator {
  private counter = 0;
  generate(): PublicId {
    this.counter += 1;
    return `id-${this.counter}`;
  }
}

class FakeLogger implements LoggerPort {
  readonly events: Array<{ level: string; event: string }> = [];
  info(event: string): void {
    this.events.push({ level: "info", event });
  }
  warn(event: string): void {
    this.events.push({ level: "warn", event });
  }
  error(event: string): void {
    this.events.push({ level: "error", event });
  }
}

class InMemoryBookRepo implements BookRepository {
  readonly items = new Map<string, BookRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async listByOwner(ownerId: PublicId): Promise<CursorPage<BookRecord>> {
    return {
      items: Array.from(this.items.values()).filter((b) => b.ownerId === ownerId),
      nextCursor: null,
    };
  }
  async findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null> {
    return this.items.get(this.key(ownerId, bookId)) ?? null;
  }
  async findByContentFingerprint(
    ownerId: PublicId,
    contentFingerprint: string,
  ): Promise<BookRecord | null> {
    const normalized = contentFingerprint.toLowerCase();
    for (const book of this.items.values()) {
      if (book.ownerId === ownerId && book.contentFingerprint?.toLowerCase() === normalized) {
        return book;
      }
    }
    return null;
  }
  async create(book: BookRecord): Promise<BookRecord> {
    this.items.set(this.key(book.ownerId, book.publicId), book);
    return book;
  }
  async update(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookUpdatePatch,
  ): Promise<BookRecord | null> {
    const existing = this.items.get(this.key(ownerId, bookId));
    if (!existing) return null;
    const updated: BookRecord = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.authors !== undefined ? { authors: patch.authors } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.language !== undefined ? { language: patch.language } : {}),
      ...(patch.cover !== undefined ? { cover: patch.cover } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, bookId), updated);
    return updated;
  }
  async delete(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, bookId));
  }
}

class InMemoryBookPreferencesRepo implements BookPreferencesRepository {
  readonly items = new Map<string, BookPreferencesRecord>();
  private key(ownerId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${bookId}`;
  }
  async findByBook(ownerId: PublicId, bookId: PublicId): Promise<BookPreferencesRecord | null> {
    return this.items.get(this.key(ownerId, bookId)) ?? null;
  }
  async upsert(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookPreferencesUpdatePatch,
  ): Promise<BookPreferencesRecord> {
    const record: BookPreferencesRecord = { ownerId, bookId, ...patch };
    this.items.set(this.key(ownerId, bookId), record);
    return record;
  }
  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, bookId));
  }
}

class InMemoryCollectionRepo implements CollectionRepository {
  readonly items = new Map<string, CollectionRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async listByOwner(ownerId: PublicId): Promise<CursorPage<CollectionRecord>> {
    return {
      items: Array.from(this.items.values()).filter((c) => c.ownerId === ownerId),
      nextCursor: null,
    };
  }
  async findByPublicId(ownerId: PublicId, id: PublicId): Promise<CollectionRecord | null> {
    return this.items.get(this.key(ownerId, id)) ?? null;
  }
  async create(collection: CollectionRecord): Promise<CollectionRecord> {
    this.items.set(this.key(collection.ownerId, collection.publicId), collection);
    return collection;
  }
  async update(
    ownerId: PublicId,
    id: PublicId,
    patch: CollectionUpdatePatch,
  ): Promise<CollectionRecord | null> {
    const existing = this.items.get(this.key(ownerId, id));
    if (!existing) return null;
    const updated: CollectionRecord = {
      ...existing,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, id), updated);
    return updated;
  }
  async delete(ownerId: PublicId, id: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, id));
  }
}

class InMemoryCollectionMembershipRepo implements CollectionMembershipRepository {
  readonly items = new Map<string, CollectionMembershipRecord>();
  private key(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${collectionId}:${bookId}`;
  }
  async add(m: CollectionMembershipRecord): Promise<CollectionMembershipRecord> {
    this.items.set(this.key(m.ownerId, m.collectionId, m.bookId), m);
    return m;
  }
  async remove(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, collectionId, bookId));
  }
  async deleteByCollection(): Promise<number> {
    return 0;
  }
  async deleteByBook(): Promise<number> {
    return 0;
  }
  async listBookIdsByCollection(
    ownerId: PublicId,
    collectionId: PublicId,
  ): Promise<readonly PublicId[]> {
    return Array.from(this.items.values())
      .filter((m) => m.ownerId === ownerId && m.collectionId === collectionId)
      .map((m) => m.bookId);
  }
}

class InMemoryReadingProgressRepo implements ReadingProgressRepository {
  readonly items = new Map<string, ReadingProgressRecord>();
  private key(ownerId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${bookId}`;
  }
  async findByBook(ownerId: PublicId, bookId: PublicId): Promise<ReadingProgressRecord | null> {
    return this.items.get(this.key(ownerId, bookId)) ?? null;
  }
  async upsert(record: ReadingProgressRecord): Promise<ReadingProgressRecord> {
    this.items.set(this.key(record.ownerId, record.bookId), record);
    return record;
  }
  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, bookId));
  }
}

class InMemoryAnnotationRepo implements AnnotationRepository {
  readonly items = new Map<string, AnnotationRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async listByOwner(ownerId: PublicId): Promise<CursorPage<AnnotationRecord>> {
    return {
      items: Array.from(this.items.values()).filter((a) => a.ownerId === ownerId),
      nextCursor: null,
    };
  }
  async findByPublicId(
    ownerId: PublicId,
    annotationId: PublicId,
    options?: { readonly includeDeleted?: boolean | undefined },
  ): Promise<AnnotationRecord | null> {
    const rec = this.items.get(this.key(ownerId, annotationId)) ?? null;
    if (!rec) return null;
    if (!options?.includeDeleted && rec.deletedAt) return null;
    return rec;
  }
  async create(annotation: AnnotationRecord): Promise<AnnotationRecord> {
    this.items.set(this.key(annotation.ownerId, annotation.publicId), annotation);
    return annotation;
  }
  async update(
    ownerId: PublicId,
    annotationId: PublicId,
    patch: AnnotationUpdatePatch,
  ): Promise<AnnotationRecord | null> {
    const existing = this.items.get(this.key(ownerId, annotationId));
    if (!existing) return null;
    if (patch.expectedRevision !== undefined && existing.revision !== patch.expectedRevision) {
      return null;
    }
    if (patch.requireNotDeleted === true && existing.deletedAt != null) {
      return null;
    }
    const updated: AnnotationRecord = {
      ...existing,
      ...(patch.selectedText !== undefined ? { selectedText: patch.selectedText } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.location !== undefined ? { location: patch.location } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
      ...(patch.anchorState !== undefined ? { anchorState: patch.anchorState } : {}),
      ...(patch.anchorConfidence !== undefined ? { anchorConfidence: patch.anchorConfidence } : {}),
      ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
      revision: patch.revision,
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, annotationId), updated);
    return updated;
  }
}

class InMemoryVocabularyRepo implements VocabularyEntryRepository {
  readonly items = new Map<string, VocabularyEntryRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async listByOwner(ownerId: PublicId): Promise<CursorPage<VocabularyEntryRecord>> {
    return {
      items: Array.from(this.items.values()).filter((v) => v.ownerId === ownerId),
      nextCursor: null,
    };
  }
  async findByPublicId(
    ownerId: PublicId,
    entryId: PublicId,
    options?: { readonly includeDeleted?: boolean | undefined },
  ): Promise<VocabularyEntryRecord | null> {
    const rec = this.items.get(this.key(ownerId, entryId)) ?? null;
    if (!rec) return null;
    if (!options?.includeDeleted && rec.deletedAt) return null;
    return rec;
  }
  async create(entry: VocabularyEntryRecord): Promise<VocabularyEntryRecord> {
    this.items.set(this.key(entry.ownerId, entry.publicId), entry);
    return entry;
  }
  async update(
    ownerId: PublicId,
    entryId: PublicId,
    patch: VocabularyEntryUpdatePatch,
  ): Promise<VocabularyEntryRecord | null> {
    const existing = this.items.get(this.key(ownerId, entryId));
    if (!existing) return null;
    if (patch.expectedRevision !== undefined && existing.revision !== patch.expectedRevision) {
      return null;
    }
    if (patch.requireNotDeleted === true && existing.deletedAt != null) {
      return null;
    }
    const updated: VocabularyEntryRecord = {
      ...existing,
      ...(patch.bookId !== undefined ? { bookId: patch.bookId } : {}),
      ...(patch.term !== undefined ? { term: patch.term } : {}),
      ...(patch.normalizedTerm !== undefined ? { normalizedTerm: patch.normalizedTerm } : {}),
      ...(patch.language !== undefined ? { language: patch.language } : {}),
      ...(patch.context !== undefined ? { context: patch.context } : {}),
      ...(patch.note !== undefined ? { note: patch.note } : {}),
      ...(patch.sourceAnnotationId !== undefined
        ? { sourceAnnotationId: patch.sourceAnnotationId }
        : {}),
      ...(patch.reviewStatus !== undefined ? { reviewStatus: patch.reviewStatus } : {}),
      ...(patch.deletedAt !== undefined ? { deletedAt: patch.deletedAt } : {}),
      revision: patch.revision,
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, entryId), updated);
    return updated;
  }
}

class InMemoryReadingGoalRepo implements ReadingGoalRepository {
  readonly items = new Map<PublicId, ReadingGoalRecord>();
  lastOptions: ReadingGoalUpsertOptions | undefined;
  async findByOwner(ownerId: PublicId): Promise<ReadingGoalRecord | null> {
    return this.items.get(ownerId) ?? null;
  }
  async upsert(
    goal: ReadingGoalRecord,
    options?: ReadingGoalUpsertOptions,
  ): Promise<ReadingGoalRecord> {
    this.lastOptions = options;
    this.items.set(goal.ownerId, goal);
    return goal;
  }
}

class InMemoryReadingSessionRepo implements ReadingSessionRepository {
  readonly items = new Map<string, ReadingSessionRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async create(session: ReadingSessionRecord): Promise<ReadingSessionRecord> {
    this.items.set(this.key(session.ownerId, session.publicId), session);
    return session;
  }
  async findByPublicId(ownerId: PublicId, id: PublicId): Promise<ReadingSessionRecord | null> {
    return this.items.get(this.key(ownerId, id)) ?? null;
  }
  async update(
    ownerId: PublicId,
    id: PublicId,
    patch: ReadingSessionUpdatePatch,
  ): Promise<ReadingSessionRecord | null> {
    const existing = this.items.get(this.key(ownerId, id));
    if (!existing) return null;
    const updated: ReadingSessionRecord = { ...existing, ...patch };
    this.items.set(this.key(ownerId, id), updated);
    return updated;
  }
  async listByOwner(ownerId: PublicId): Promise<readonly ReadingSessionRecord[]> {
    return Array.from(this.items.values()).filter((s) => s.ownerId === ownerId);
  }
  async listPageByOwner(ownerId: PublicId): Promise<CursorPage<ReadingSessionRecord>> {
    return { items: await this.listByOwner(ownerId), nextCursor: null };
  }
}

class InMemoryReceiptRepo implements SyncReceiptRepository {
  readonly items = new Map<string, SyncReceiptRecord>();
  simulateRaceOnCreateOnce = false;
  raceWinner: SyncReceiptRecord | null = null;

  private key(ownerId: PublicId, opId: PublicId): string {
    return `${ownerId}:${opId}`;
  }
  async findByOwnerOperation(
    ownerId: PublicId,
    operationId: PublicId,
  ): Promise<SyncReceiptRecord | null> {
    return this.items.get(this.key(ownerId, operationId)) ?? null;
  }
  async create(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord> {
    const k = this.key(receipt.ownerId, receipt.operationId);
    if (this.simulateRaceOnCreateOnce) {
      this.simulateRaceOnCreateOnce = false;
      if (this.raceWinner) {
        this.items.set(k, this.raceWinner);
      }
      throw new ConflictError("Duplicate receipt");
    }
    if (this.items.has(k)) {
      throw new ConflictError("Duplicate receipt");
    }
    this.items.set(k, receipt);
    return receipt;
  }
  async getLatestAppliedAt(ownerId: PublicId): Promise<Date | null> {
    let latest: Date | null = null;
    for (const r of this.items.values()) {
      if (r.ownerId !== ownerId || r.status !== "applied") continue;
      if (!latest || r.completedAt.getTime() > latest.getTime()) {
        latest = r.completedAt;
      }
    }
    return latest;
  }
}

class InMemoryConflictRepo implements SyncConflictRepository {
  readonly items = new Map<string, SyncConflictRecord>();
  private key(ownerId: PublicId, id: PublicId): string {
    return `${ownerId}:${id}`;
  }
  async create(conflict: SyncConflictRecord): Promise<SyncConflictRecord> {
    this.items.set(this.key(conflict.ownerId, conflict.conflictId), conflict);
    return conflict;
  }
  async findByConflictId(
    ownerId: PublicId,
    conflictId: PublicId,
  ): Promise<SyncConflictRecord | null> {
    return this.items.get(this.key(ownerId, conflictId)) ?? null;
  }
  async listByOwner(
    ownerId: PublicId,
    options?: ListSyncConflictsOptions,
  ): Promise<CursorPage<SyncConflictRecord>> {
    const limit = options?.limit ?? 50;
    const filtered = Array.from(this.items.values())
      .filter((c) => c.ownerId === ownerId)
      .filter((c) => (options?.status ? c.status === options.status : true))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const offset = options?.cursor ? Number(options.cursor) : 0;
    const page = filtered.slice(offset, offset + limit);
    const nextCursor = offset + limit < filtered.length ? String(offset + limit) : null;
    return { items: page, nextCursor };
  }
  async countOpenByOwner(ownerId: PublicId): Promise<number> {
    let count = 0;
    for (const c of this.items.values()) {
      if (c.ownerId === ownerId && c.status === "open") count += 1;
    }
    return count;
  }
  async markResolved(
    ownerId: PublicId,
    conflictId: PublicId,
    patch: SyncConflictResolvePatch,
  ): Promise<SyncConflictRecord | null> {
    const k = this.key(ownerId, conflictId);
    const existing = this.items.get(k);
    if (!existing) return null;
    const updated: SyncConflictRecord = { ...existing, status: "resolved", ...patch };
    this.items.set(k, updated);
    return updated;
  }
}

class InMemoryPullRepo implements SyncPullRepository {
  constructor(
    private readonly annotations: InMemoryAnnotationRepo,
    private readonly vocabulary: InMemoryVocabularyRepo,
    private readonly progress: InMemoryReadingProgressRepo,
    private readonly books: InMemoryBookRepo,
  ) {}

  async listEntityChangesAfter(
    ownerId: PublicId,
    entityType: SyncEntityType,
    watermark: SyncEntityWatermark | null,
    limit: number,
  ): Promise<readonly SyncPullEntityChange[]> {
    const wmMs = watermark ? Date.parse(watermark.ts) : -1;
    const wmId = watermark?.id ?? "";
    const afterWatermark = (ts: Date, id: string): boolean => {
      const ms = ts.getTime();
      if (ms > wmMs) return true;
      if (ms === wmMs && id > wmId) return true;
      return false;
    };

    const changes: SyncPullEntityChange[] = [];
    if (entityType === "annotation") {
      for (const a of this.annotations.items.values()) {
        if (a.ownerId !== ownerId || !afterWatermark(a.updatedAt, a.publicId)) continue;
        changes.push({
          entityType: "annotation",
          entityPublicId: a.publicId,
          operationType: a.deletedAt ? "delete" : "update",
          revision: a.revision,
          updatedAt: a.updatedAt,
          deletedAt: a.deletedAt ?? null,
          data: a.deletedAt
            ? null
            : { ...a, createdAt: a.createdAt.toISOString(), updatedAt: a.updatedAt.toISOString() },
        });
      }
    } else if (entityType === "vocabulary_entry") {
      for (const v of this.vocabulary.items.values()) {
        if (v.ownerId !== ownerId || !afterWatermark(v.updatedAt, v.publicId)) continue;
        changes.push({
          entityType: "vocabulary_entry",
          entityPublicId: v.publicId,
          operationType: v.deletedAt ? "delete" : "update",
          revision: v.revision,
          updatedAt: v.updatedAt,
          deletedAt: v.deletedAt ?? null,
          data: v.deletedAt
            ? null
            : { ...v, createdAt: v.createdAt.toISOString(), updatedAt: v.updatedAt.toISOString() },
        });
      }
    } else if (entityType === "reading_progress") {
      for (const p of this.progress.items.values()) {
        if (p.ownerId !== ownerId || !afterWatermark(p.updatedAt, p.bookId)) continue;
        changes.push({
          entityType: "reading_progress",
          entityPublicId: p.bookId,
          operationType: "update",
          revision: p.revision,
          updatedAt: p.updatedAt,
          data: {
            ...p,
            lastReadAt: p.lastReadAt.toISOString(),
            updatedAt: p.updatedAt.toISOString(),
          },
        });
      }
    } else if (entityType === "book") {
      for (const b of this.books.items.values()) {
        if (b.ownerId !== ownerId || !afterWatermark(b.updatedAt, b.publicId)) continue;
        changes.push({
          entityType: "book",
          entityPublicId: b.publicId,
          operationType: b.deletedAt ? "delete" : "update",
          revision: b.revision ?? 1,
          updatedAt: b.updatedAt,
          deletedAt: b.deletedAt ?? null,
          data: b.deletedAt
            ? null
            : { ...b, createdAt: b.createdAt.toISOString(), updatedAt: b.updatedAt.toISOString() },
        });
      }
    }

    changes.sort((a, b) => {
      const diff = a.updatedAt.getTime() - b.updatedAt.getTime();
      if (diff !== 0) return diff;
      return a.entityPublicId < b.entityPublicId ? -1 : a.entityPublicId > b.entityPublicId ? 1 : 0;
    });
    return changes.slice(0, limit);
  }
}

function createHarness() {
  const clock = new FakeClock();
  const idGenerator = new FakeIdGenerator();
  const logger = new FakeLogger();
  const books = new InMemoryBookRepo();
  const bookPreferences = new InMemoryBookPreferencesRepo();
  const collections = new InMemoryCollectionRepo();
  const memberships = new InMemoryCollectionMembershipRepo();
  const progress = new InMemoryReadingProgressRepo();
  const annotations = new InMemoryAnnotationRepo();
  const vocabulary = new InMemoryVocabularyRepo();
  const goals = new InMemoryReadingGoalRepo();
  const sessions = new InMemoryReadingSessionRepo();
  const receipts = new InMemoryReceiptRepo();
  const conflicts = new InMemoryConflictRepo();
  const pull = new InMemoryPullRepo(annotations, vocabulary, progress, books);

  const deps: SyncUseCaseDeps = {
    books,
    bookPreferences,
    collections,
    memberships,
    progress,
    annotations,
    vocabulary,
    goals,
    sessions,
    receipts,
    conflicts,
    pull,
    clock,
    idGenerator,
    logger,
  };

  return {
    deps,
    clock,
    logger,
    books,
    bookPreferences,
    collections,
    memberships,
    annotations,
    vocabulary,
    progress,
    sessions,
    receipts,
    conflicts,
    pull,
  };
}

async function seedBook(
  books: InMemoryBookRepo,
  ownerId: PublicId,
  bookId: PublicId,
  now = new Date("2026-06-01T10:00:00.000Z"),
): Promise<BookRecord> {
  return books.create({
    publicId: bookId,
    ownerId,
    title: "Test Book",
    authors: ["Author"],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: now }],
    status: "reading",
    createdAt: now,
    updatedAt: now,
    revision: 1,
    schemaVersion: 1,
  });
}

describe("sync-use-cases", () => {
  it("rejects unauthenticated actors across use cases", async () => {
    const { deps } = createHarness();
    const badActor = null as unknown as Actor;
    await expect(
      pushSyncOperations(deps, { actor: badActor, operations: [] }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    await expect(pullSyncChanges(deps, { actor: badActor })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(getSyncStatus(deps, { actor: badActor })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(listSyncConflicts(deps, { actor: badActor })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    await expect(
      resolveSyncConflict(deps, {
        actor: badActor,
        conflictId: "c-1",
        choice: "keep_server",
        expectedServerRevision: 1,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it("rejects push batch larger than SYNC_PUSH_MAX_OPERATIONS", async () => {
    const { deps } = createHarness();
    const operations: SyncOperationInput[] = Array.from(
      { length: SYNC_PUSH_MAX_OPERATIONS + 1 },
      (_, i) => ({
        operationId: `op-${i}`,
        deviceId: "dev-1",
        sequence: i + 1,
        entityType: "annotation",
        entityPublicId: `ann-${i}`,
        operationType: "create",
        payload: {},
        createdAt: "2026-06-01T12:00:00.000Z",
      }),
    );
    await expect(
      pushSyncOperations(deps, { actor: makeActor(), operations }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it("handles idempotent lost-ack retry and ignores payload ownerId", async () => {
    const { deps, books, annotations } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1");

    const op: SyncOperationInput = {
      operationId: "op-create-1",
      deviceId: "dev-1",
      sequence: 1,
      entityType: "annotation",
      entityPublicId: "ann-1",
      operationType: "create",
      payload: {
        ownerId: "attacker-user",
        bookId: "book-1",
        type: "highlight",
        selectedText: "Hello",
        note: "First note",
        location: { cfi: "epubcfi(/6/2)" },
      },
      createdAt: "2026-06-01T12:00:00.000Z",
    };

    const first = await pushSyncOperations(deps, { actor, operations: [op] });
    expect(first.results).toEqual([
      { operationId: "op-create-1", status: "applied", serverRevision: 1 },
    ]);

    const stored = await annotations.findByPublicId("user-a", "ann-1");
    expect(stored?.ownerId).toBe("user-a");
    expect(await annotations.findByPublicId("attacker-user", "ann-1")).toBeNull();

    // Retry after lost ack
    const retry = await pushSyncOperations(deps, { actor, operations: [op] });
    expect(retry.results[0]?.status).toBe("duplicate");
    expect(retry.results[0]?.serverRevision).toBe(1);
    expect(annotations.items.size).toBe(1);
  });

  it("returns duplicate on concurrent ConflictError race when inserting receipt", async () => {
    const { deps, books, receipts, clock } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1");

    receipts.simulateRaceOnCreateOnce = true;
    receipts.raceWinner = {
      ownerId: "user-a",
      operationId: "op-race",
      deviceId: "dev-1",
      sequence: 1,
      entityType: "annotation",
      entityPublicId: "ann-race",
      operationType: "create",
      status: "applied",
      resultRevision: 1,
      completedAt: clock.now(),
      expiresAt: new Date(clock.now().getTime() + 90 * 86_400_000),
    };

    const res = await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-race",
          deviceId: "dev-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-race",
          operationType: "create",
          payload: {
            bookId: "book-1",
            type: "note",
            note: "Race test",
            location: { page: 1 },
          },
          createdAt: "2026-06-01T12:00:00.000Z",
        },
      ],
    });

    expect(res.results).toEqual([
      { operationId: "op-race", status: "duplicate", serverRevision: 1 },
    ]);
  });

  it("merges independent annotation creates across two devices cleanly", async () => {
    const { deps, books, annotations } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1");

    const res = await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-dev1",
          deviceId: "dev-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-dev1",
          operationType: "create",
          payload: { bookId: "book-1", type: "note", note: "From device 1", location: { p: 1 } },
          createdAt: "2026-06-01T12:00:00.000Z",
        },
        {
          operationId: "op-dev2",
          deviceId: "dev-2",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-dev2",
          operationType: "create",
          payload: { bookId: "book-1", type: "note", note: "From device 2", location: { p: 2 } },
          createdAt: "2026-06-01T12:00:01.000Z",
        },
      ],
    });

    expect(res.results.every((r) => r.status === "applied")).toBe(true);
    expect(annotations.items.size).toBe(2);
  });

  it("preserves both versions in sync_conflicts on stale baseRevision and edit-vs-tombstone", async () => {
    const { deps, books, annotations, conflicts, clock } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1");

    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-c1",
          deviceId: "dev-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "create",
          payload: { bookId: "book-1", type: "note", note: "Original", location: { p: 1 } },
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    clock.advanceMs(1000);
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-u1",
          deviceId: "dev-1",
          sequence: 2,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "update",
          baseRevision: 1,
          payload: { note: "Device 1 edit" },
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    // Stale edit from device 2 with baseRevision: 1 (server is now revision 2)
    clock.advanceMs(1000);
    const conflictPush = await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-u2-stale",
          deviceId: "dev-2",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "update",
          baseRevision: 1,
          payload: { note: "Device 2 conflicting edit" },
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    expect(conflictPush.results[0]?.status).toBe("conflict");
    const conflictId = conflictPush.results[0]?.conflictId;
    expect(conflictId).toBeDefined();
    if (!conflictId) {
      throw new Error("Expected conflictId");
    }

    // Server note was NOT overwritten
    const current = await annotations.findByPublicId("user-a", "ann-1");
    expect(current?.note).toBe("Device 1 edit");
    expect(current?.revision).toBe(2);

    // Conflict preserves both snapshots
    const storedConflict = await conflicts.findByConflictId("user-a", conflictId);
    expect(storedConflict?.serverSnapshot.note).toBe("Device 1 edit");
    expect(storedConflict?.clientPayload.note).toBe("Device 2 conflicting edit");
    expect(storedConflict?.status).toBe("open");

    // Resolve with stale expectedServerRevision -> ConflictError
    await expect(
      resolveSyncConflict(deps, {
        actor,
        conflictId,
        choice: "manual_merge",
        expectedServerRevision: 1,
        mergedPayload: { note: "Merged" },
      }),
    ).rejects.toBeInstanceOf(ConflictError);

    // Resolve with manual_merge and current expectedServerRevision -> applies revision 3
    const resolved = await resolveSyncConflict(deps, {
      actor,
      conflictId,
      choice: "manual_merge",
      expectedServerRevision: 2,
      mergedPayload: { note: "Merged note" },
    });
    expect(resolved.status).toBe("resolved");
    expect(resolved.resolution).toBe("manual_merge");
    expect(resolved.resolvedRevision).toBe(3);

    const afterResolve = await annotations.findByPublicId("user-a", "ann-1");
    expect(afterResolve?.note).toBe("Merged note");
    expect(afterResolve?.revision).toBe(3);

    // Soft delete tombstone -> edit vs tombstone triggers conflict
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-del",
          deviceId: "dev-1",
          sequence: 3,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "delete",
          baseRevision: 3,
          payload: {},
          createdAt: clock.now().toISOString(),
        },
      ],
    });
    const tombstoned = await annotations.findByPublicId("user-a", "ann-1", {
      includeDeleted: true,
    });
    expect(tombstoned?.deletedAt).toBeInstanceOf(Date);
    expect(tombstoned?.revision).toBe(4);

    const editAfterDelete = await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-edit-after-del",
          deviceId: "dev-2",
          sequence: 2,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "update",
          baseRevision: 4,
          payload: { note: "Resurrect?" },
          createdAt: clock.now().toISOString(),
        },
      ],
    });
    expect(editAfterDelete.results[0]?.status).toBe("conflict");
  });

  it("applies reading progress latest-accepted tie-break policy", async () => {
    const { deps, books, progress, clock } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1");

    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-p1",
          deviceId: "dev-1",
          sequence: 5,
          entityType: "reading_progress",
          entityPublicId: "book-1",
          operationType: "update",
          payload: { format: "epub", progress: 0.4 },
          createdAt: clock.now().toISOString(),
        },
      ],
    });
    expect((await progress.findByBook("user-a", "book-1"))?.progress).toBe(0.4);

    // Same device older sequence -> ignored no-op
    clock.advanceMs(1000);
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-p-old",
          deviceId: "dev-1",
          sequence: 3,
          entityType: "reading_progress",
          entityPublicId: "book-1",
          operationType: "update",
          payload: { format: "epub", progress: 0.1 },
          createdAt: clock.now().toISOString(),
        },
      ],
    });
    expect((await progress.findByBook("user-a", "book-1"))?.progress).toBe(0.4);

    // Cross-device later receivedAt -> wins
    clock.advanceMs(1000);
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-p-dev2",
          deviceId: "dev-2",
          sequence: 1,
          entityType: "reading_progress",
          entityPublicId: "book-1",
          operationType: "update",
          payload: { format: "epub", progress: 0.75 },
          createdAt: clock.now().toISOString(),
        },
      ],
    });
    expect((await progress.findByBook("user-a", "book-1"))?.progress).toBe(0.75);
  });

  it("pulls ascending changes with opaque base64url watermark cursor and includes tombstones", async () => {
    const { deps, books, clock } = createHarness();
    const actor = makeActor("user-a");
    await seedBook(books, "user-a", "book-1", new Date("2026-06-01T10:00:00.000Z"));

    clock.setIso("2026-06-01T12:00:01.000Z");
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-a1",
          deviceId: "dev-1",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "create",
          payload: { bookId: "book-1", type: "note", note: "One", location: { p: 1 } },
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    clock.setIso("2026-06-01T12:00:02.000Z");
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-a2",
          deviceId: "dev-1",
          sequence: 2,
          entityType: "annotation",
          entityPublicId: "ann-2",
          operationType: "create",
          payload: { bookId: "book-1", type: "note", note: "Two", location: { p: 2 } },
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    clock.setIso("2026-06-01T12:00:03.000Z");
    await pushSyncOperations(deps, {
      actor,
      operations: [
        {
          operationId: "op-a1-del",
          deviceId: "dev-1",
          sequence: 3,
          entityType: "annotation",
          entityPublicId: "ann-1",
          operationType: "delete",
          baseRevision: 1,
          payload: {},
          createdAt: clock.now().toISOString(),
        },
      ],
    });

    const page1 = await pullSyncChanges(deps, { actor, limit: 2 });
    expect(page1.items.map((i) => i.entityPublicId)).toEqual(["book-1", "ann-2"]);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();
    const nextCursor = page1.nextCursor;
    if (!nextCursor) {
      throw new Error("Expected nextCursor");
    }

    const decoded = decodeSyncCursor(nextCursor);
    expect(decoded.v).toBe(1);
    expect(encodeSyncCursor(decoded)).toBe(nextCursor);

    const page2 = await pullSyncChanges(deps, { actor, cursor: nextCursor, limit: 2 });
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.entityPublicId).toBe("ann-1");
    expect(page2.items[0]?.operationType).toBe("delete");
    expect(page2.items[0]?.deletedAt).toBeInstanceOf(Date);
    expect(page2.hasMore).toBe(false);

    // Invalid cursor rejected
    await expect(pullSyncChanges(deps, { actor, cursor: "not-valid-base64!!!" })).rejects.toThrow(
      ValidationError,
    );
  });

  it("enforces cross-owner isolation for push, pull, status, and conflicts", async () => {
    const { deps, books } = createHarness();
    const userA = makeActor("user-a", "sess-a");
    const userB = makeActor("user-b", "sess-b");
    await seedBook(books, "user-a", "book-a");

    // User B tries to attach annotation to User A's book
    const crossPush = await pushSyncOperations(deps, {
      actor: userB,
      operations: [
        {
          operationId: "op-b1",
          deviceId: "dev-b",
          sequence: 1,
          entityType: "annotation",
          entityPublicId: "ann-b1",
          operationType: "create",
          payload: { bookId: "book-a", type: "note", note: "Snooping", location: { p: 1 } },
          createdAt: "2026-06-01T12:00:00.000Z",
        },
      ],
    });
    expect(crossPush.results[0]?.status).toBe("rejected");

    const pullB = await pullSyncChanges(deps, { actor: userB });
    expect(pullB.items).toHaveLength(0);

    const statusB = await getSyncStatus(deps, { actor: userB });
    expect(statusB.openConflictCount).toBe(0);

    const suspendedActor: Actor = { ...userA, status: "suspended" };
    await expect(getSyncStatus(deps, { actor: suspendedActor })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("rejects synced book create with duplicate contentFingerprint", async () => {
    const { deps, books } = createHarness();
    const userA = makeActor("user-a", "sess-a");
    const hash = "cd".repeat(32);

    const first = await pushSyncOperations(deps, {
      actor: userA,
      operations: [
        {
          operationId: "op-book-1",
          deviceId: "dev-a",
          sequence: 1,
          entityType: "book",
          entityPublicId: "book-hash-1",
          operationType: "create",
          payload: { title: "First Copy", format: "epub", contentFingerprint: hash.toUpperCase() },
          createdAt: "2026-06-01T12:00:00.000Z",
        },
      ],
    });
    expect(first.results[0]?.status).toBe("applied");
    expect((await books.findByPublicId("user-a", "book-hash-1"))?.contentFingerprint).toBe(hash);

    const dup = await pushSyncOperations(deps, {
      actor: userA,
      operations: [
        {
          operationId: "op-book-2",
          deviceId: "dev-a",
          sequence: 2,
          entityType: "book",
          entityPublicId: "book-hash-2",
          operationType: "create",
          payload: { title: "Second Copy", format: "epub", contentFingerprint: hash },
          createdAt: "2026-06-01T12:01:00.000Z",
        },
      ],
    });
    expect(dup.results[0]?.status).toBe("rejected");
    expect(dup.results[0]?.reason).toBe("DUPLICATE_CONTENT");
    expect(await books.findByPublicId("user-a", "book-hash-2")).toBeNull();
  });

  describe("F-06 atomic receipt reserve/apply/finalize", () => {
    class ReservableInMemoryReceiptRepo extends InMemoryReceiptRepo {
      readonly pending = new Set<string>();
      readonly events: string[] = [];
      finalizeError: Error | null = null;
      releaseCalledFor: string[] = [];

      private k(ownerId: PublicId, operationId: PublicId): string {
        return `${ownerId}:${operationId}`;
      }

      async reserve(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord> {
        const key = this.k(receipt.ownerId, receipt.operationId);
        if (this.items.has(key)) {
          throw new ConflictError("Duplicate receipt");
        }
        this.events.push(`reserve:${receipt.operationId}`);
        this.items.set(key, receipt);
        this.pending.add(key);
        return receipt;
      }

      async finalize(receipt: SyncReceiptRecord): Promise<SyncReceiptRecord | null> {
        const key = this.k(receipt.ownerId, receipt.operationId);
        this.events.push(`finalize:${receipt.operationId}:${receipt.status}`);
        if (this.finalizeError) {
          throw this.finalizeError;
        }
        if (!this.pending.has(key)) return null;
        this.pending.delete(key);
        this.items.set(key, receipt);
        return receipt;
      }

      async releasePending(ownerId: PublicId, operationId: PublicId): Promise<boolean> {
        const key = this.k(ownerId, operationId);
        this.releaseCalledFor.push(operationId);
        this.events.push(`release:${operationId}`);
        if (!this.pending.has(key)) return false;
        this.pending.delete(key);
        return this.items.delete(key);
      }

      reclaimCalls: Array<{ operationId: PublicId; staleBefore: Date }> = [];
      async reclaimStalePending(
        receipt: SyncReceiptRecord,
        staleBefore: Date,
      ): Promise<SyncReceiptRecord | null> {
        const key = this.k(receipt.ownerId, receipt.operationId);
        this.reclaimCalls.push({ operationId: receipt.operationId, staleBefore });
        const existing = this.items.get(key);
        if (!existing || !this.pending.has(key)) return null;
        if (existing.completedAt.getTime() > staleBefore.getTime()) return null;
        this.events.push(`reclaim:${receipt.operationId}`);
        this.items.set(key, receipt);
        return receipt;
      }
    }

    it("reserves receipt before mutating and prevents double-apply on concurrent duplicate ops", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      let applyCount = 0;
      const origCreate = harness.annotations.create.bind(harness.annotations);
      harness.annotations.create = async (annotation) => {
        reservable.events.push(`apply:${annotation.publicId}`);
        applyCount += 1;
        await Promise.resolve();
        return origCreate(annotation);
      };

      const op: SyncOperationInput = {
        operationId: "op-concurrent-1",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-concurrent-1",
        operationType: "create",
        payload: { bookId: "book-1", type: "note", note: "Once only", location: { p: 1 } },
        createdAt: "2026-06-01T12:00:00.000Z",
      };

      const [res1, res2] = await Promise.all([
        pushSyncOperations(deps, { actor, operations: [op] }),
        pushSyncOperations(deps, { actor, operations: [op] }),
      ]);

      expect(applyCount).toBe(1);
      const statuses = [res1.results[0]?.status, res2.results[0]?.status].sort();
      expect(statuses).toEqual(["applied", "duplicate"]);
      expect(reservable.events.indexOf("reserve:op-concurrent-1")).toBeLessThan(
        reservable.events.indexOf("apply:ann-concurrent-1"),
      );
      expect(reservable.events.indexOf("apply:ann-concurrent-1")).toBeLessThan(
        reservable.events.indexOf("finalize:op-concurrent-1:applied"),
      );
      expect(reservable.pending.size).toBe(0);
    });

    it("returns duplicate IN_PROGRESS without applying when a pending receipt already exists", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      await reservable.reserve({
        ownerId: "user-a",
        operationId: "op-inflight",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-inflight",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: harness.clock.now(),
        expiresAt: new Date(harness.clock.now().getTime() + 90 * 86_400_000),
      });

      const res = await pushSyncOperations(deps, {
        actor,
        operations: [
          {
            operationId: "op-inflight",
            deviceId: "dev-1",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: "ann-inflight",
            operationType: "create",
            payload: { bookId: "book-1", type: "note", note: "Should skip", location: { p: 1 } },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });

      expect(res.results).toEqual([
        { operationId: "op-inflight", status: "duplicate", reason: SYNC_RECEIPT_PENDING_REASON },
      ]);
      expect(harness.annotations.items.size).toBe(0);
    });

    it("releases pending receipt when apply throws so retry succeeds", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      const origCreate = harness.annotations.create.bind(harness.annotations);
      let failOnce = true;
      harness.annotations.create = async (annotation) => {
        if (failOnce) {
          failOnce = false;
          throw new Error("Transient DB failure");
        }
        return origCreate(annotation);
      };

      const op: SyncOperationInput = {
        operationId: "op-retry-after-err",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-retry",
        operationType: "create",
        payload: { bookId: "book-1", type: "note", note: "Retry me", location: { p: 1 } },
        createdAt: "2026-06-01T12:00:00.000Z",
      };

      await expect(pushSyncOperations(deps, { actor, operations: [op] })).rejects.toThrow(
        "Transient DB failure",
      );
      expect(reservable.releaseCalledFor).toEqual(["op-retry-after-err"]);
      expect(reservable.items.size).toBe(0);

      const retried = await pushSyncOperations(deps, { actor, operations: [op] });
      expect(retried.results).toEqual([
        { operationId: "op-retry-after-err", status: "applied", serverRevision: 1 },
      ]);
      expect(harness.annotations.items.size).toBe(1);
    });

    it("does not release pending receipt if finalize fails after mutation succeeded", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      reservable.finalizeError = new Error("Finalize failed");
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      const op: SyncOperationInput = {
        operationId: "op-finalize-fail",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-finalize-fail",
        operationType: "create",
        payload: { bookId: "book-1", type: "note", note: "Keep pending", location: { p: 1 } },
        createdAt: "2026-06-01T12:00:00.000Z",
      };

      const res = await pushSyncOperations(deps, { actor, operations: [op] });
      expect(res.results).toEqual([
        { operationId: "op-finalize-fail", status: "applied", serverRevision: 1 },
      ]);
      expect(reservable.releaseCalledFor).toEqual([]);
      expect(reservable.pending.size).toBe(1);
      expect(
        harness.logger.events.some(
          (e) => e.level === "error" && e.event === "sync.receipt_finalize_failed",
        ),
      ).toBe(true);
    });

    it("reclaims a stale pending receipt after lease expiry and applies once (R2-02)", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      const staleStartedAt = harness.clock.now();
      await reservable.reserve({
        ownerId: "user-a",
        operationId: "op-stale",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-stale",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: staleStartedAt,
        expiresAt: new Date(staleStartedAt.getTime() + 90 * 86_400_000),
      });

      harness.clock.advanceMs(STALE_PENDING_RECEIPT_MS);
      const res = await pushSyncOperations(deps, {
        actor,
        operations: [
          {
            operationId: "op-stale",
            deviceId: "dev-1",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: "ann-stale",
            operationType: "create",
            payload: { bookId: "book-1", type: "note", note: "Recovered", location: { p: 1 } },
            createdAt: staleStartedAt.toISOString(),
          },
        ],
      });

      expect(res.results).toEqual([
        { operationId: "op-stale", status: "applied", serverRevision: 1 },
      ]);
      expect(reservable.reclaimCalls).toHaveLength(1);
      expect(reservable.reclaimCalls[0]?.staleBefore.getTime()).toBe(staleStartedAt.getTime());
      expect(reservable.pending.size).toBe(0);
      expect(reservable.items.get("user-a:op-stale")?.status).toBe("applied");
      expect(harness.annotations.items.size).toBe(1);
    });

    it("rejects fresh pending receipt without calling reclaimStalePending or applying (R2-02)", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      const startedAt = harness.clock.now();
      await reservable.reserve({
        ownerId: "user-a",
        operationId: "op-fresh",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-fresh",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: startedAt,
        expiresAt: new Date(startedAt.getTime() + 90 * 86_400_000),
      });

      harness.clock.advanceMs(STALE_PENDING_RECEIPT_MS - 1);
      const res = await pushSyncOperations(deps, {
        actor,
        operations: [
          {
            operationId: "op-fresh",
            deviceId: "dev-1",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: "ann-fresh",
            operationType: "create",
            payload: { bookId: "book-1", type: "note", note: "Still fresh", location: { p: 1 } },
            createdAt: startedAt.toISOString(),
          },
        ],
      });

      expect(res.results).toEqual([
        { operationId: "op-fresh", status: "duplicate", reason: SYNC_RECEIPT_PENDING_REASON },
      ]);
      expect(reservable.reclaimCalls).toHaveLength(0);
      expect(reservable.pending.size).toBe(1);
      expect(harness.annotations.items.size).toBe(0);
    });

    it("attempts reclaimStalePending when reserve throws ConflictError and handles win/loss cleanly (R2-02)", async () => {
      const harness = createHarness();
      const reservable = new ReservableInMemoryReceiptRepo();
      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const actor = makeActor("user-a");
      await seedBook(harness.books, "user-a", "book-1");

      const staleStartedAt = harness.clock.now();
      const origFind = reservable.findByOwnerOperation.bind(reservable);
      reservable.findByOwnerOperation = async () => null;
      await reservable.reserve({
        ownerId: "user-a",
        operationId: "op-race-stale",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-race-stale",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: staleStartedAt,
        expiresAt: new Date(staleStartedAt.getTime() + 90 * 86_400_000),
      });

      harness.clock.advanceMs(STALE_PENDING_RECEIPT_MS + 1000);
      const op: SyncOperationInput = {
        operationId: "op-race-stale",
        deviceId: "dev-1",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-race-stale",
        operationType: "create",
        payload: { bookId: "book-1", type: "note", note: "Race recovered", location: { p: 1 } },
        createdAt: staleStartedAt.toISOString(),
      };
      const winRes = await pushSyncOperations(deps, { actor, operations: [op] });
      expect(winRes.results).toEqual([
        { operationId: "op-race-stale", status: "applied", serverRevision: 1 },
      ]);
      expect(reservable.reclaimCalls).toHaveLength(1);
      expect(harness.annotations.items.size).toBe(1);

      // Now simulate losing the reclaim race against a fresh pending receipt.
      const freshStartedAt = harness.clock.now();
      await reservable.reserve({
        ownerId: "user-a",
        operationId: "op-race-fresh",
        deviceId: "dev-1",
        sequence: 2,
        entityType: "annotation",
        entityPublicId: "ann-race-fresh",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: freshStartedAt,
        expiresAt: new Date(freshStartedAt.getTime() + 90 * 86_400_000),
      });
      reservable.findByOwnerOperation = origFind;
      const origFindAgain = reservable.findByOwnerOperation.bind(reservable);
      let firstCall = true;
      reservable.findByOwnerOperation = async (ownerId, opId) => {
        if (firstCall && opId === "op-race-fresh") {
          firstCall = false;
          return null;
        }
        return origFindAgain(ownerId, opId);
      };

      const lossRes = await pushSyncOperations(deps, {
        actor,
        operations: [
          {
            operationId: "op-race-fresh",
            deviceId: "dev-1",
            sequence: 2,
            entityType: "annotation",
            entityPublicId: "ann-race-fresh",
            operationType: "create",
            payload: { bookId: "book-1", type: "note", note: "Should not apply", location: { p: 2 } },
            createdAt: freshStartedAt.toISOString(),
          },
        ],
      });
      expect(lossRes.results).toEqual([
        { operationId: "op-race-fresh", status: "duplicate", reason: SYNC_RECEIPT_PENDING_REASON },
      ]);
      expect(harness.annotations.items.size).toBe(1);
    });
  });

  describe("F-07 ownership and input validation", () => {
    it("verifies bookId ownership and rejects delete in applyReadingSessionOp", async () => {
      const { deps, books, sessions } = createHarness();
      const userA = makeActor("user-a", "sess-a");
      await seedBook(books, "user-b", "book-b");
      await seedBook(books, "user-a", "book-a");

      const delRes = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-sess-del",
            deviceId: "dev-a",
            sequence: 1,
            entityType: "reading_session",
            entityPublicId: "sess-1",
            operationType: "delete",
            payload: {},
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(delRes.results[0]).toEqual({
        operationId: "op-sess-del",
        status: "rejected",
        reason: "DELETE_NOT_SUPPORTED",
      });

      const crossOwner = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-sess-cross",
            deviceId: "dev-a",
            sequence: 2,
            entityType: "reading_session",
            entityPublicId: "sess-cross",
            operationType: "create",
            payload: { bookId: "book-b", durationMs: 1000, activeEventCount: 1 },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(crossOwner.results[0]).toEqual({
        operationId: "op-sess-cross",
        status: "rejected",
        reason: "BOOK_NOT_FOUND",
      });
      expect(sessions.items.size).toBe(0);

      const valid = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-sess-ok",
            deviceId: "dev-a",
            sequence: 3,
            entityType: "reading_session",
            entityPublicId: "sess-ok",
            operationType: "create",
            payload: { bookId: "book-a", durationMs: 5000, activeEventCount: 3 },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(valid.results[0]?.status).toBe("applied");
      expect(sessions.items.size).toBe(1);
    });

    it("validates ReadingStatus enum on book create and update", async () => {
      const { deps, books } = createHarness();
      const userA = makeActor("user-a");

      const badCreate = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-book-bad-status",
            deviceId: "dev-a",
            sequence: 1,
            entityType: "book",
            entityPublicId: "book-bad",
            operationType: "create",
            payload: { title: "Bad Status", format: "epub", status: "not_a_status" },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(badCreate.results[0]).toEqual({
        operationId: "op-book-bad-status",
        status: "rejected",
        reason: "INVALID_STATUS",
      });
      expect(await books.findByPublicId("user-a", "book-bad")).toBeNull();

      await seedBook(books, "user-a", "book-ok");
      const badUpdate = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-book-bad-upd",
            deviceId: "dev-a",
            sequence: 2,
            entityType: "book",
            entityPublicId: "book-ok",
            operationType: "update",
            payload: { status: "paused" },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(badUpdate.results[0]).toEqual({
        operationId: "op-book-bad-upd",
        status: "rejected",
        reason: "INVALID_STATUS",
      });
      expect((await books.findByPublicId("user-a", "book-ok"))?.status).toBe("reading");
    });

    it("verifies book ownership and numeric bounds in applyBookPreferencesOp", async () => {
      const { deps, books, bookPreferences } = createHarness();
      const userA = makeActor("user-a");
      await seedBook(books, "user-b", "book-b");
      await seedBook(books, "user-a", "book-a");

      const crossOwner = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-pref-cross",
            deviceId: "dev-a",
            sequence: 1,
            entityType: "book_preferences",
            entityPublicId: "book-b",
            operationType: "update",
            payload: { format: "epub", fontSize: 16 },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(crossOwner.results[0]?.reason).toBe("BOOK_NOT_FOUND");

      const invalidCases: Array<{ id: string; payload: Record<string, unknown>; reason: string }> =
        [
          {
            id: "op-pref-font-nan",
            payload: { format: "epub", fontSize: Number.NaN },
            reason: "INVALID_FONT_SIZE",
          },
          {
            id: "op-pref-font-hi",
            payload: { format: "epub", fontSize: 120 },
            reason: "INVALID_FONT_SIZE",
          },
          {
            id: "op-pref-font-str",
            payload: { format: "epub", fontSize: "16" },
            reason: "INVALID_FONT_SIZE",
          },
          {
            id: "op-pref-lh-inf",
            payload: { format: "epub", lineHeight: Number.POSITIVE_INFINITY },
            reason: "INVALID_LINE_HEIGHT",
          },
          {
            id: "op-pref-lh-lo",
            payload: { format: "epub", lineHeight: 0.5 },
            reason: "INVALID_LINE_HEIGHT",
          },
          {
            id: "op-pref-margins-neg",
            payload: { format: "epub", margins: -1 },
            reason: "INVALID_MARGINS",
          },
          {
            id: "op-pref-zoom-zero",
            payload: { format: "pdf", pdfZoom: 0 },
            reason: "INVALID_PDF_ZOOM",
          },
          {
            id: "op-pref-zoom-hi",
            payload: { format: "pdf", pdfZoom: 50 },
            reason: "INVALID_PDF_ZOOM",
          },
        ];

      for (let i = 0; i < invalidCases.length; i += 1) {
        const tc = invalidCases[i];
        if (!tc) continue;
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: tc.id,
              deviceId: "dev-a",
              sequence: i + 2,
              entityType: "book_preferences",
              entityPublicId: "book-a",
              operationType: "update",
              payload: tc.payload,
              createdAt: "2026-06-01T12:00:00.000Z",
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: tc.id,
          status: "rejected",
          reason: tc.reason,
        });
      }
      expect(bookPreferences.items.size).toBe(0);

      const ok = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-pref-ok",
            deviceId: "dev-a",
            sequence: 20,
            entityType: "book_preferences",
            entityPublicId: "book-a",
            operationType: "update",
            payload: { format: "epub", fontSize: 18, lineHeight: 1.5, margins: 24, pdfZoom: 1.25 },
            createdAt: "2026-06-01T12:00:00.000Z",
          },
        ],
      });
      expect(ok.results[0]?.status).toBe("applied");
      expect(bookPreferences.items.size).toBe(1);
    });

    it("verifies ownership and rejects malformed IDs in applyCollectionMembershipOp", async () => {
      const { deps, books, collections, memberships, clock } = createHarness();
      const userA = makeActor("user-a");
      const now = clock.now();
      await seedBook(books, "user-a", "book-a", now);
      await seedBook(books, "user-b", "book-b", now);
      await collections.create({
        publicId: "col-a",
        ownerId: "user-a",
        name: "Mine",
        createdAt: now,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });
      await collections.create({
        publicId: "col-b",
        ownerId: "user-b",
        name: "Theirs",
        createdAt: now,
        updatedAt: now,
        revision: 1,
        schemaVersion: 1,
      });

      const malformedIds = ["no-colon", "a:b:c", ":book-a", "col-a:"];
      for (let i = 0; i < malformedIds.length; i += 1) {
        const entityPublicId = malformedIds[i] ?? "";
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-mem-bad-${i}`,
              deviceId: "dev-a",
              sequence: i + 1,
              entityType: "collection_membership",
              entityPublicId,
              operationType: "create",
              payload: {},
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]?.reason).toBe("INVALID_MEMBERSHIP_IDS");
      }

      const injectedColon = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-mem-colon",
            deviceId: "dev-a",
            sequence: 10,
            entityType: "collection_membership",
            entityPublicId: "col-a:book-a",
            operationType: "create",
            payload: { collectionId: "col:evil", bookId: "book-a" },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(injectedColon.results[0]?.reason).toBe("INVALID_MEMBERSHIP_IDS");

      const wrongColOwner = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-mem-col-b",
            deviceId: "dev-a",
            sequence: 11,
            entityType: "collection_membership",
            entityPublicId: "col-b:book-a",
            operationType: "create",
            payload: {},
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(wrongColOwner.results[0]?.reason).toBe("COLLECTION_NOT_FOUND");

      const wrongBookOwner = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-mem-book-b",
            deviceId: "dev-a",
            sequence: 12,
            entityType: "collection_membership",
            entityPublicId: "col-a:book-b",
            operationType: "create",
            payload: {},
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(wrongBookOwner.results[0]?.reason).toBe("BOOK_NOT_FOUND");
      expect(memberships.items.size).toBe(0);

      const valid = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-mem-ok",
            deviceId: "dev-a",
            sequence: 13,
            entityType: "collection_membership",
            entityPublicId: "col-a:book-a",
            operationType: "create",
            payload: { order: 0 },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(valid.results[0]?.status).toBe("applied");
      expect(memberships.items.size).toBe(1);
    });
  });

  describe("Cycle 2 Slice A regression tests (C2C-01, C2C-02, C2C-05, C2C-12)", () => {
    it("C2C-01: passes expectedRevision/requireNotDeleted and preserves conflict on concurrent edit/delete races", async () => {
      const { deps, books, annotations, vocabulary, conflicts, clock } = createHarness();
      const userA = makeActor("user-a");
      const now = clock.now();
      await seedBook(books, "user-a", "book-a", now);

      await annotations.create({
        publicId: "ann-occ",
        ownerId: "user-a",
        bookId: "book-a",
        type: "note",
        note: "Initial",
        location: { p: 1 },
        color: "none",
        anchorState: "resolved",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        revision: 1,
        schemaVersion: 1,
      });

      const recordedAnnotationPatches: AnnotationUpdatePatch[] = [];
      const origAnnUpdate = annotations.update.bind(annotations);
      annotations.update = async (ownerId, id, patch) => {
        recordedAnnotationPatches.push(patch);
        // Simulate a concurrent edit advancing revision between read and write
        if (id === "ann-occ" && patch.note === "Racy edit") {
          const cur = annotations.items.get(`${ownerId}:${id}`);
          if (cur) {
            annotations.items.set(`${ownerId}:${id}`, {
              ...cur,
              note: "Concurrent winner",
              revision: 2,
            });
          }
        }
        return origAnnUpdate(ownerId, id, patch);
      };

      const annRace = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-ann-occ-race",
            deviceId: "dev-a",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: "ann-occ",
            operationType: "update",
            baseRevision: 1,
            payload: { note: "Racy edit" },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(annRace.results[0]?.status).toBe("conflict");
      expect(recordedAnnotationPatches[0]?.expectedRevision).toBe(1);
      expect(recordedAnnotationPatches[0]?.requireNotDeleted).toBe(true);
      expect((await annotations.findByPublicId("user-a", "ann-occ"))?.note).toBe(
        "Concurrent winner",
      );

      // Vocabulary delete race: concurrent tombstone returns applied with winning revision
      await vocabulary.create({
        publicId: "voc-occ",
        ownerId: "user-a",
        bookId: "book-a",
        term: "alpha",
        normalizedTerm: "alpha",
        reviewStatus: "new",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        revision: 1,
        schemaVersion: 1,
      });

      const recordedVocabPatches: VocabularyEntryUpdatePatch[] = [];
      const origVocUpdate = vocabulary.update.bind(vocabulary);
      vocabulary.update = async (ownerId, id, patch) => {
        recordedVocabPatches.push(patch);
        if (id === "voc-occ" && patch.deletedAt instanceof Date) {
          const cur = vocabulary.items.get(`${ownerId}:${id}`);
          if (cur) {
            vocabulary.items.set(`${ownerId}:${id}`, {
              ...cur,
              deletedAt: now,
              revision: 2,
            });
          }
        }
        return origVocUpdate(ownerId, id, patch);
      };

      const vocDelRace = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-voc-occ-del",
            deviceId: "dev-a",
            sequence: 2,
            entityType: "vocabulary_entry",
            entityPublicId: "voc-occ",
            operationType: "delete",
            baseRevision: 1,
            payload: {},
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(vocDelRace.results[0]).toEqual({
        operationId: "op-voc-occ-del",
        status: "applied",
        serverRevision: 2,
      });
      expect(recordedVocabPatches[0]?.expectedRevision).toBe(1);
      expect(recordedVocabPatches[0]?.requireNotDeleted).toBe(true);

      // Conflict resolution race: concurrent markResolved returning null raises ConflictError
      const conflictId = annRace.results[0]?.conflictId ?? "";
      const origMarkResolved = conflicts.markResolved.bind(conflicts);
      conflicts.markResolved = async () => null;
      await expect(
        resolveSyncConflict(deps, {
          actor: userA,
          conflictId,
          choice: "manual_merge",
          expectedServerRevision: 2,
          mergedPayload: { note: "Merged" },
        }),
      ).rejects.toBeInstanceOf(ConflictError);
      conflicts.markResolved = origMarkResolved;

      // Conflict resolution OCC failure on entity update raises ConflictError
      const origAnnUpdate2 = annotations.update.bind(annotations);
      annotations.update = async (ownerId, id, patch) => {
        const cur = annotations.items.get(`${ownerId}:${id}`);
        if (cur) {
          annotations.items.set(`${ownerId}:${id}`, { ...cur, revision: 99 });
        }
        return origAnnUpdate2(ownerId, id, patch);
      };
      await expect(
        resolveSyncConflict(deps, {
          actor: userA,
          conflictId,
          choice: "manual_merge",
          expectedServerRevision: 2,
          mergedPayload: { note: "Should fail OCC" },
        }),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("C2C-02: verifies ownership of sourceAnnotationId (create/update) and bookId (update) in vocabulary sync & conflict resolve", async () => {
      const { deps, books, annotations, vocabulary, conflicts, clock } = createHarness();
      const userA = makeActor("user-a");
      const now = clock.now();
      await seedBook(books, "user-a", "book-a", now);
      await seedBook(books, "user-b", "book-b", now);

      await annotations.create({
        publicId: "ann-a",
        ownerId: "user-a",
        bookId: "book-a",
        type: "highlight",
        selectedText: "word",
        location: { p: 1 },
        color: "yellow",
        anchorState: "resolved",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        revision: 1,
        schemaVersion: 1,
      });
      await annotations.create({
        publicId: "ann-b",
        ownerId: "user-b",
        bookId: "book-b",
        type: "highlight",
        selectedText: "secret",
        location: { p: 1 },
        color: "yellow",
        anchorState: "resolved",
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
        revision: 1,
        schemaVersion: 1,
      });
      await annotations.create({
        publicId: "ann-a-deleted",
        ownerId: "user-a",
        bookId: "book-a",
        type: "highlight",
        selectedText: "gone",
        location: { p: 2 },
        color: "yellow",
        anchorState: "resolved",
        createdAt: now,
        updatedAt: now,
        deletedAt: now,
        revision: 2,
        schemaVersion: 1,
      });

      // Create with foreign, missing, or deleted sourceAnnotationId -> rejected
      for (const [i, ref] of ["ann-b", "ann-missing", "ann-a-deleted"].entries()) {
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-voc-c-bad-${i}`,
              deviceId: "dev-a",
              sequence: i + 1,
              entityType: "vocabulary_entry",
              entityPublicId: `voc-bad-${i}`,
              operationType: "create",
              payload: { term: "hello", bookId: "book-a", sourceAnnotationId: ref },
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: `op-voc-c-bad-${i}`,
          status: "rejected",
          reason: "SOURCE_ANNOTATION_NOT_FOUND",
        });
      }

      // Create with valid owned bookId & sourceAnnotationId succeeds
      const okCreate = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-voc-c-ok",
            deviceId: "dev-a",
            sequence: 10,
            entityType: "vocabulary_entry",
            entityPublicId: "voc-ok",
            operationType: "create",
            payload: { term: "hello", bookId: "book-a", sourceAnnotationId: "ann-a" },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(okCreate.results[0]?.status).toBe("applied");

      // Update with foreign bookId -> rejected
      const badBookUpd = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-voc-u-bad-book",
            deviceId: "dev-a",
            sequence: 11,
            entityType: "vocabulary_entry",
            entityPublicId: "voc-ok",
            operationType: "update",
            baseRevision: 1,
            payload: { bookId: "book-b" },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(badBookUpd.results[0]).toEqual({
        operationId: "op-voc-u-bad-book",
        status: "rejected",
        reason: "BOOK_NOT_FOUND",
      });

      // Update with foreign sourceAnnotationId -> rejected
      const badAnnUpd = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-voc-u-bad-ann",
            deviceId: "dev-a",
            sequence: 12,
            entityType: "vocabulary_entry",
            entityPublicId: "voc-ok",
            operationType: "update",
            baseRevision: 1,
            payload: { sourceAnnotationId: "ann-b" },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(badAnnUpd.results[0]).toEqual({
        operationId: "op-voc-u-bad-ann",
        status: "rejected",
        reason: "SOURCE_ANNOTATION_NOT_FOUND",
      });
      expect((await vocabulary.findByPublicId("user-a", "voc-ok"))?.sourceAnnotationId).toBe(
        "ann-a",
      );

      // Resolving a vocab conflict with foreign sourceAnnotationId throws NotFoundError
      await conflicts.create({
        conflictId: "conf-voc-ref",
        ownerId: "user-a",
        entityType: "vocabulary_entry",
        entityPublicId: "voc-ok",
        operationId: "op-voc-conflict",
        deviceId: "dev-a",
        baseRevision: 0,
        serverRevision: 1,
        serverSnapshot: { term: "hello" },
        clientPayload: { sourceAnnotationId: "ann-b" },
        clientCreatedAt: now,
        status: "open",
        createdAt: now,
        updatedAt: now,
      });
      await expect(
        resolveSyncConflict(deps, {
          actor: userA,
          conflictId: "conf-voc-ref",
          choice: "keep_device",
          expectedServerRevision: 1,
        }),
      ).rejects.toThrow(/Source annotation not found/);
    });

    it("C2C-05: rejects invalid goal targets, reading session bounds/source/skew, collection names, annotation anchorConfidence, and bookPreferences", async () => {
      const { deps, books, collections, sessions, clock } = createHarness();
      const userA = makeActor("user-a");
      const now = clock.now();
      await seedBook(books, "user-a", "book-a", now);

      // Reading goals
      const goalCases: Array<{ payload: Record<string, unknown>; reason: string }> = [
        { payload: { dailyTargetMinutes: 0 }, reason: "INVALID_GOAL_TARGET" },
        { payload: { dailyTargetMinutes: 1441 }, reason: "INVALID_GOAL_TARGET" },
        { payload: { weeklyTargetMinutes: 10.5 }, reason: "INVALID_GOAL_TARGET" },
        { payload: { dailyTargetPages: -5 }, reason: "INVALID_GOAL_TARGET" },
        { payload: { weeklyTargetPages: 35001 }, reason: "INVALID_GOAL_TARGET" },
        { payload: { timezone: "" }, reason: "INVALID_TIMEZONE" },
        { payload: { timezone: "A".repeat(65) }, reason: "INVALID_TIMEZONE" },
      ];
      for (const [i, tc] of goalCases.entries()) {
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-goal-bad-${i}`,
              deviceId: "dev-a",
              sequence: i + 1,
              entityType: "reading_goal",
              entityPublicId: "goal-a",
              operationType: "update",
              payload: tc.payload,
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: `op-goal-bad-${i}`,
          status: "rejected",
          reason: tc.reason,
        });
      }

      const futureIso = new Date(now.getTime() + 10 * 60 * 1000).toISOString();
      const earlierIso = new Date(now.getTime() - 60 * 1000).toISOString();

      // C2V-01: Partial reading_goal sync op preserves omitted fields; explicit null clears only that field.
      const initialGoal = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-goal-init",
            deviceId: "dev-a",
            sequence: 100,
            entityType: "reading_goal",
            entityPublicId: "goal-a",
            operationType: "update",
            payload: {
              dailyTargetMinutes: 30,
              weeklyTargetMinutes: 210,
              dailyTargetPages: 25,
              weeklyTargetPages: 175,
              timezone: "Europe/London",
            },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(initialGoal.results[0]?.status).toBe("applied");

      const partialGoal = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-goal-partial",
            deviceId: "dev-a",
            sequence: 101,
            entityType: "reading_goal",
            entityPublicId: "goal-a",
            operationType: "update",
            payload: { dailyTargetMinutes: 45 },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(partialGoal.results[0]?.status).toBe("applied");
      const goalRepo = deps.goals as InMemoryReadingGoalRepo;
      expect(goalRepo.items.get(userA.userId)).toMatchObject({
        dailyTargetMinutes: 45,
        weeklyTargetMinutes: 210,
        dailyTargetPages: 25,
        weeklyTargetPages: 175,
        timezone: "Europe/London",
        revision: 2,
      });
      expect(goalRepo.lastOptions).toBeUndefined();

      const clearGoal = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-goal-clear",
            deviceId: "dev-a",
            sequence: 102,
            entityType: "reading_goal",
            entityPublicId: "goal-a",
            operationType: "update",
            payload: { weeklyTargetPages: null, timezone: null },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(clearGoal.results[0]?.status).toBe("applied");
      const afterClear = goalRepo.items.get(userA.userId);
      expect(afterClear?.dailyTargetMinutes).toBe(45);
      expect(afterClear?.weeklyTargetMinutes).toBe(210);
      expect(afterClear?.dailyTargetPages).toBe(25);
      expect(afterClear?.weeklyTargetPages).toBeUndefined();
      expect(afterClear?.timezone).toBeUndefined();
      expect(goalRepo.lastOptions).toEqual({
        clearFields: ["weeklyTargetPages", "timezone"],
      });

      // Reading sessions
      const sessionCases: Array<{ payload: Record<string, unknown>; reason: string }> = [
        {
          payload: { bookId: "book-a", durationMs: 1000, activeEventCount: 1, startProgress: 1.5 },
          reason: "INVALID_PROGRESS",
        },
        {
          payload: { bookId: "book-a", durationMs: 1000, activeEventCount: 1, endProgress: -0.1 },
          reason: "INVALID_PROGRESS",
        },
        {
          payload: { bookId: "book-a", durationMs: 1000, activeEventCount: 1, idleCapSeconds: 0 },
          reason: "INVALID_IDLE_CAP_SECONDS",
        },
        {
          payload: { bookId: "book-a", durationMs: 1000, activeEventCount: 1, idleCapSeconds: 3601 },
          reason: "INVALID_IDLE_CAP_SECONDS",
        },
        {
          payload: { bookId: "book-a", durationMs: 1000, activeEventCount: 1, pagesRead: -1 },
          reason: "INVALID_PAGES_READ",
        },
        {
          payload: {
            bookId: "book-a",
            durationMs: 1000,
            activeEventCount: 1,
            startedAt: now.toISOString(),
            endedAt: earlierIso,
          },
          reason: "INVALID_ENDED_AT",
        },
        {
          payload: {
            bookId: "book-a",
            durationMs: 1000,
            activeEventCount: 1,
            startedAt: futureIso,
          },
          reason: "FUTURE_TIMESTAMP",
        },
        {
          payload: {
            bookId: "book-a",
            durationMs: 1000,
            activeEventCount: 1,
            source: "mobile_invalid",
          },
          reason: "INVALID_SESSION_SOURCE",
        },
      ];
      for (const [i, tc] of sessionCases.entries()) {
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-sess-bad-${i}`,
              deviceId: "dev-a",
              sequence: i + 20,
              entityType: "reading_session",
              entityPublicId: `sess-bad-${i}`,
              operationType: "create",
              payload: tc.payload,
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: `op-sess-bad-${i}`,
          status: "rejected",
          reason: tc.reason,
        });
      }
      expect(sessions.items.size).toBe(0);

      // Collection name > 200 and control chars
      const colCases: Array<{ payload: Record<string, unknown>; reason: string }> = [
        { payload: { name: "x".repeat(201) }, reason: "INVALID_NAME" },
        { payload: { name: "Bad\u0007Name" }, reason: "INVALID_NAME" },
        { payload: { name: "Valid", description: "d".repeat(2001) }, reason: "INVALID_DESCRIPTION" },
      ];
      for (const [i, tc] of colCases.entries()) {
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-col-bad-${i}`,
              deviceId: "dev-a",
              sequence: i + 40,
              entityType: "collection",
              entityPublicId: `col-bad-${i}`,
              operationType: "create",
              payload: tc.payload,
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: `op-col-bad-${i}`,
          status: "rejected",
          reason: tc.reason,
        });
      }
      expect(collections.items.size).toBe(0);

      // Annotation create out-of-range anchorConfidence
      const badAnnConf = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-ann-bad-conf",
            deviceId: "dev-a",
            sequence: 50,
            entityType: "annotation",
            entityPublicId: "ann-bad-conf",
            operationType: "create",
            payload: {
              bookId: "book-a",
              type: "highlight",
              location: { p: 1 },
              anchorConfidence: 1.5,
            },
            createdAt: now.toISOString(),
          },
        ],
      });
      expect(badAnnConf.results[0]).toEqual({
        operationId: "op-ann-bad-conf",
        status: "rejected",
        reason: "INVALID_ANCHOR_CONFIDENCE",
      });

      // BookPreferences fontFamily > 128 and malformed readingSpeed
      const prefCases: Array<{ payload: Record<string, unknown>; reason: string }> = [
        { payload: { format: "epub", fontFamily: "f".repeat(129) }, reason: "INVALID_FONT_FAMILY" },
        { payload: { format: "epub", readingSpeed: "fast" }, reason: "INVALID_READING_SPEED" },
        {
          payload: { format: "epub", readingSpeed: { emaWpm: 9999, sampleCount: -1 } },
          reason: "INVALID_READING_SPEED",
        },
      ];
      for (const [i, tc] of prefCases.entries()) {
        const res = await pushSyncOperations(deps, {
          actor: userA,
          operations: [
            {
              operationId: `op-pref-c2-${i}`,
              deviceId: "dev-a",
              sequence: i + 60,
              entityType: "book_preferences",
              entityPublicId: "book-a",
              operationType: "update",
              payload: tc.payload,
              createdAt: now.toISOString(),
            },
          ],
        });
        expect(res.results[0]).toEqual({
          operationId: `op-pref-c2-${i}`,
          status: "rejected",
          reason: tc.reason,
        });
      }
    });

    it("C2C-12: avoids spurious conflicts when reclaiming a stale pending receipt after crash post-mutation", async () => {
      const harness = createHarness();
      const pending = new Set<string>();
      const receiptItems = new Map<string, SyncReceiptRecord>();
      const reservable: SyncReceiptRepository = {
        async findByOwnerOperation(ownerId, opId) {
          return receiptItems.get(`${ownerId}:${opId}`) ?? null;
        },
        async create(r) {
          receiptItems.set(`${r.ownerId}:${r.operationId}`, r);
          return r;
        },
        async getLatestAppliedAt() {
          return null;
        },
        async reserve(r) {
          const k = `${r.ownerId}:${r.operationId}`;
          if (receiptItems.has(k)) throw new ConflictError("dup");
          receiptItems.set(k, r);
          pending.add(k);
          return r;
        },
        async finalize(r) {
          const k = `${r.ownerId}:${r.operationId}`;
          if (!pending.has(k)) return null;
          pending.delete(k);
          receiptItems.set(k, r);
          return r;
        },
        async releasePending(ownerId, opId) {
          const k = `${ownerId}:${opId}`;
          pending.delete(k);
          return receiptItems.delete(k);
        },
        async reclaimStalePending(r, staleBefore) {
          const k = `${r.ownerId}:${r.operationId}`;
          const existing = receiptItems.get(k);
          if (!existing || !pending.has(k)) return null;
          if (existing.completedAt.getTime() > staleBefore.getTime()) return null;
          receiptItems.set(k, r);
          return r;
        },
      };

      const deps: SyncUseCaseDeps = { ...harness.deps, receipts: reservable };
      const userA = makeActor("user-a");
      const startedAt = harness.clock.now();
      await seedBook(harness.books, "user-a", "book-a", startedAt);

      // Simulate worker A creating annotation & leaving pending receipt behind (crashed before finalize)
      await harness.annotations.create({
        publicId: "ann-crash",
        ownerId: "user-a",
        bookId: "book-a",
        type: "note",
        note: "Already landed",
        location: { p: 1 },
        color: "none",
        anchorState: "resolved",
        createdAt: startedAt,
        updatedAt: startedAt,
        deletedAt: null,
        revision: 1,
        schemaVersion: 1,
      });
      await reservable.reserve?.({
        ownerId: "user-a",
        operationId: "op-crash-create",
        deviceId: "dev-a",
        sequence: 1,
        entityType: "annotation",
        entityPublicId: "ann-crash",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: startedAt,
        expiresAt: new Date(startedAt.getTime() + 90 * 86_400_000),
      });

      harness.clock.advanceMs(STALE_PENDING_RECEIPT_MS);
      const retryCreate = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-crash-create",
            deviceId: "dev-a",
            sequence: 1,
            entityType: "annotation",
            entityPublicId: "ann-crash",
            operationType: "create",
            payload: { bookId: "book-a", type: "note", note: "Already landed", location: { p: 1 } },
            createdAt: startedAt.toISOString(),
          },
        ],
      });
      expect(retryCreate.results[0]).toEqual({
        operationId: "op-crash-create",
        status: "applied",
        serverRevision: 1,
      });
      expect(harness.conflicts.items.size).toBe(0);

      // Non-matching payload on stale reclaim MUST still record a conflict
      const startedAt2 = harness.clock.now();
      await reservable.reserve?.({
        ownerId: "user-a",
        operationId: "op-crash-mismatch",
        deviceId: "dev-a",
        sequence: 2,
        entityType: "annotation",
        entityPublicId: "ann-crash",
        operationType: "create",
        status: "duplicate",
        errorCode: SYNC_RECEIPT_PENDING_REASON,
        completedAt: startedAt2,
        expiresAt: new Date(startedAt2.getTime() + 90 * 86_400_000),
      });
      harness.clock.advanceMs(STALE_PENDING_RECEIPT_MS);
      const mismatchRes = await pushSyncOperations(deps, {
        actor: userA,
        operations: [
          {
            operationId: "op-crash-mismatch",
            deviceId: "dev-a",
            sequence: 2,
            entityType: "annotation",
            entityPublicId: "ann-crash",
            operationType: "create",
            payload: { bookId: "book-a", type: "note", note: "Different text", location: { p: 1 } },
            createdAt: startedAt2.toISOString(),
          },
        ],
      });
      expect(mismatchRes.results[0]?.status).toBe("conflict");
      expect(harness.conflicts.items.size).toBe(1);
    });
  });
});
