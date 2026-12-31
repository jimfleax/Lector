import {
  type AnnotationRecord,
  type BookRecord,
  DEFAULT_ACTIVITY_TIMEZONE,
  DEFAULT_IDLE_CAP_SECONDS,
  type PublicId,
  READING_ESTIMATION_METHOD,
  type ReadingGoalRecord,
  type ReadingSessionRecord,
  type VocabularyEntryRecord,
} from "@lector/domain";
import { describe, expect, it } from "vitest";
import type {
  ListReadingSessionsOptions,
  ReadingGoalRepository,
  ReadingSessionRepository,
  ReadingSessionUpdatePatch,
} from "./activity-ports.js";
import {
  getReadingActivity,
  getReadingGoals,
  type ReadingGoalUpsertOptions,
  startReadingSession,
  updateReadingSession,
  upsertReadingGoals,
} from "./activity-use-cases.js";
import type {
  AnnotationRepository,
  AnnotationUpdatePatch,
  ListAnnotationsOptions,
} from "./annotation-ports.js";
import {
  createAnnotation,
  deleteAnnotation,
  getAnnotation,
  listAnnotations,
  updateAnnotation,
} from "./annotation-use-cases.js";
import type { Actor } from "./authz.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "./errors.js";
import type {
  BookRepository,
  BookUpdatePatch,
  CursorPage,
  ListBooksOptions,
} from "./library-ports.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";
import type {
  ListVocabularyOptions,
  VocabularyEntryRepository,
  VocabularyEntryUpdatePatch,
} from "./vocabulary-ports.js";
import {
  createVocabularyEntry,
  deleteVocabularyEntry,
  getVocabularyEntry,
  listVocabularyEntries,
  updateVocabularyEntry,
} from "./vocabulary-use-cases.js";

function makeActor(userId: PublicId, status: Actor["status"] = "active"): Actor {
  return {
    userId,
    sessionId: `sess-${userId}`,
    status,
    platform: "web",
  };
}

class FakeClock implements Clock {
  private currentMs: number;
  constructor(iso: string) {
    this.currentMs = new Date(iso).getTime();
  }
  now(): Date {
    return new Date(this.currentMs);
  }
  advanceMs(ms: number): void {
    this.currentMs += ms;
  }
  set(iso: string): void {
    this.currentMs = new Date(iso).getTime();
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
  readonly events: Array<{ level: string; event: string; meta: unknown }> = [];
  info(event: string, meta?: unknown): void {
    this.events.push({ level: "info", event, meta });
  }
  warn(event: string, meta?: unknown): void {
    this.events.push({ level: "warn", event, meta });
  }
  error(event: string, meta?: unknown): void {
    this.events.push({ level: "error", event, meta });
  }
}

class InMemoryBookRepository implements BookRepository {
  readonly records = new Map<string, BookRecord>();
  private key(ownerId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${bookId}`;
  }
  async listByOwner(
    ownerId: PublicId,
    _options?: ListBooksOptions,
  ): Promise<CursorPage<BookRecord>> {
    const items = Array.from(this.records.values()).filter((b) => b.ownerId === ownerId);
    return { items, nextCursor: null };
  }
  async findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null> {
    return this.records.get(this.key(ownerId, bookId)) ?? null;
  }
  async create(book: BookRecord): Promise<BookRecord> {
    this.records.set(this.key(book.ownerId, book.publicId), book);
    return book;
  }
  async update(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookUpdatePatch,
  ): Promise<BookRecord | null> {
    const existing = this.records.get(this.key(ownerId, bookId));
    if (!existing) return null;
    const updated: BookRecord = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      updatedAt: patch.updatedAt,
    };
    this.records.set(this.key(ownerId, bookId), updated);
    return updated;
  }
  async delete(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.records.delete(this.key(ownerId, bookId));
  }
}

class InMemoryAnnotationRepository implements AnnotationRepository {
  readonly records = new Map<string, AnnotationRecord>();
  private key(ownerId: PublicId, annotationId: PublicId): string {
    return `${ownerId}:${annotationId}`;
  }
  async listByOwner(
    ownerId: PublicId,
    options?: ListAnnotationsOptions,
  ): Promise<CursorPage<AnnotationRecord>> {
    const includeDeleted = options?.includeDeleted ?? false;
    const query = options?.query?.toLowerCase();
    const items = Array.from(this.records.values()).filter((record) => {
      if (record.ownerId !== ownerId) return false;
      if (!includeDeleted && record.deletedAt instanceof Date) return false;
      if (options?.bookId !== undefined && record.bookId !== options.bookId) return false;
      if (options?.type !== undefined && record.type !== options.type) return false;
      if (options?.anchorState !== undefined && record.anchorState !== options.anchorState) {
        return false;
      }
      if (query !== undefined && query.length > 0) {
        const hay = `${record.selectedText ?? ""} ${record.note ?? ""}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
    const limit = options?.limit ?? 20;
    return { items: items.slice(0, limit), nextCursor: null };
  }
  async findByPublicId(
    ownerId: PublicId,
    annotationId: PublicId,
    options?: { readonly includeDeleted?: boolean | undefined },
  ): Promise<AnnotationRecord | null> {
    const record = this.records.get(this.key(ownerId, annotationId)) ?? null;
    if (!record) return null;
    if (!(options?.includeDeleted ?? false) && record.deletedAt instanceof Date) return null;
    return record;
  }
  async create(annotation: AnnotationRecord): Promise<AnnotationRecord> {
    this.records.set(this.key(annotation.ownerId, annotation.publicId), annotation);
    return annotation;
  }
  async update(
    ownerId: PublicId,
    annotationId: PublicId,
    patch: AnnotationUpdatePatch & {
      readonly expectedRevision?: number | undefined;
      readonly requireNotDeleted?: boolean | undefined;
    },
  ): Promise<AnnotationRecord | null> {
    const existing = this.records.get(this.key(ownerId, annotationId));
    if (!existing) return null;
    if (patch.expectedRevision !== undefined && existing.revision !== patch.expectedRevision) {
      return null;
    }
    if (patch.requireNotDeleted === true && existing.deletedAt instanceof Date) {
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
    this.records.set(this.key(ownerId, annotationId), updated);
    return updated;
  }
}

class InMemoryVocabularyRepository implements VocabularyEntryRepository {
  readonly records = new Map<string, VocabularyEntryRecord>();
  private key(ownerId: PublicId, entryId: PublicId): string {
    return `${ownerId}:${entryId}`;
  }
  async listByOwner(
    ownerId: PublicId,
    options?: ListVocabularyOptions,
  ): Promise<CursorPage<VocabularyEntryRecord>> {
    const includeDeleted = options?.includeDeleted ?? false;
    const items = Array.from(this.records.values()).filter((record) => {
      if (record.ownerId !== ownerId) return false;
      if (!includeDeleted && record.deletedAt instanceof Date) return false;
      if (options?.bookId !== undefined && record.bookId !== options.bookId) return false;
      if (options?.reviewStatus !== undefined && record.reviewStatus !== options.reviewStatus) {
        return false;
      }
      if (options?.query !== undefined && options.query.length > 0) {
        if (!record.normalizedTerm.includes(options.query)) return false;
      }
      return true;
    });
    const limit = options?.limit ?? 20;
    return { items: items.slice(0, limit), nextCursor: null };
  }
  async findByPublicId(
    ownerId: PublicId,
    entryId: PublicId,
    options?: { readonly includeDeleted?: boolean | undefined },
  ): Promise<VocabularyEntryRecord | null> {
    const record = this.records.get(this.key(ownerId, entryId)) ?? null;
    if (!record) return null;
    if (!(options?.includeDeleted ?? false) && record.deletedAt instanceof Date) return null;
    return record;
  }
  async create(entry: VocabularyEntryRecord): Promise<VocabularyEntryRecord> {
    this.records.set(this.key(entry.ownerId, entry.publicId), entry);
    return entry;
  }
  async update(
    ownerId: PublicId,
    entryId: PublicId,
    patch: VocabularyEntryUpdatePatch & {
      readonly expectedRevision?: number | undefined;
      readonly requireNotDeleted?: boolean | undefined;
    },
  ): Promise<VocabularyEntryRecord | null> {
    const existing = this.records.get(this.key(ownerId, entryId));
    if (!existing) return null;
    if (patch.expectedRevision !== undefined && existing.revision !== patch.expectedRevision) {
      return null;
    }
    if (patch.requireNotDeleted === true && existing.deletedAt instanceof Date) {
      return null;
    }
    const base: VocabularyEntryRecord = {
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
    const updated: VocabularyEntryRecord =
      patch.aiDefinition === null
        ? (({ aiDefinition: _removed, ...rest }) => rest)(base)
        : patch.aiDefinition !== undefined
          ? { ...base, aiDefinition: patch.aiDefinition }
          : base;
    this.records.set(this.key(ownerId, entryId), updated);
    return updated;
  }
}

class InMemoryReadingSessionRepository implements ReadingSessionRepository {
  readonly records = new Map<string, ReadingSessionRecord>();
  private key(ownerId: PublicId, sessionId: PublicId): string {
    return `${ownerId}:${sessionId}`;
  }
  async create(session: ReadingSessionRecord): Promise<ReadingSessionRecord> {
    this.records.set(this.key(session.ownerId, session.publicId), session);
    return session;
  }
  async findByPublicId(
    ownerId: PublicId,
    sessionId: PublicId,
  ): Promise<ReadingSessionRecord | null> {
    return this.records.get(this.key(ownerId, sessionId)) ?? null;
  }
  async update(
    ownerId: PublicId,
    sessionId: PublicId,
    patch: ReadingSessionUpdatePatch,
  ): Promise<ReadingSessionRecord | null> {
    const existing = this.records.get(this.key(ownerId, sessionId));
    if (!existing) return null;
    const updated: ReadingSessionRecord = {
      ...existing,
      ...(patch.endedAt !== undefined ? { endedAt: patch.endedAt } : {}),
      durationMs: patch.durationMs,
      activeEventCount: patch.activeEventCount,
      ...(patch.idleCapSeconds !== undefined ? { idleCapSeconds: patch.idleCapSeconds } : {}),
      ...(patch.startProgress !== undefined ? { startProgress: patch.startProgress } : {}),
      ...(patch.endProgress !== undefined ? { endProgress: patch.endProgress } : {}),
      ...(patch.pagesRead !== undefined ? { pagesRead: patch.pagesRead } : {}),
      updatedAt: patch.updatedAt,
    };
    this.records.set(this.key(ownerId, sessionId), updated);
    return updated;
  }
  async listByOwner(
    ownerId: PublicId,
    options?: ListReadingSessionsOptions,
  ): Promise<readonly ReadingSessionRecord[]> {
    return Array.from(this.records.values())
      .filter((record) => {
        if (record.ownerId !== ownerId) return false;
        if (options?.bookId !== undefined && record.bookId !== options.bookId) return false;
        if (options?.from !== undefined && record.startedAt < options.from) return false;
        if (options?.to !== undefined && record.startedAt > options.to) return false;
        return true;
      })
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  }
  async listPageByOwner(
    ownerId: PublicId,
    options?: ListReadingSessionsOptions,
  ): Promise<CursorPage<ReadingSessionRecord>> {
    const all = await this.listByOwner(ownerId, options);
    const limit = options?.limit ?? 20;
    return { items: all.slice(0, limit), nextCursor: null };
  }
}

class InMemoryReadingGoalRepository implements ReadingGoalRepository {
  readonly records = new Map<PublicId, ReadingGoalRecord>();
  lastOptions: ReadingGoalUpsertOptions | undefined;
  async findByOwner(ownerId: PublicId): Promise<ReadingGoalRecord | null> {
    return this.records.get(ownerId) ?? null;
  }
  async upsert(
    goal: ReadingGoalRecord,
    options?: ReadingGoalUpsertOptions,
  ): Promise<ReadingGoalRecord> {
    this.lastOptions = options;
    this.records.set(goal.ownerId, goal);
    return goal;
  }
}

function seedBook(
  books: InMemoryBookRepository,
  ownerId: PublicId,
  bookId: PublicId,
  title = "Test Book",
): BookRecord {
  const now = new Date("2026-12-20T10:00:00.000Z");
  const book: BookRecord = {
    publicId: bookId,
    ownerId,
    title,
    authors: [],
    format: "epub",
    sources: [],
    status: "reading",
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
  };
  void books.create(book);
  return book;
}

describe("Phase 3 application use cases", () => {
  const alice = makeActor("user-alice");
  const bob = makeActor("user-bob");

  function setup() {
    const clock = new FakeClock("2026-12-27T12:00:00.000Z");
    const idGenerator = new FakeIdGenerator();
    const logger = new FakeLogger();
    const books = new InMemoryBookRepository();
    const annotations = new InMemoryAnnotationRepository();
    const vocabulary = new InMemoryVocabularyRepository();
    const sessions = new InMemoryReadingSessionRepository();
    const goals = new InMemoryReadingGoalRepository();

    seedBook(books, alice.userId, "book-alice-1", "Alice Book 1");
    seedBook(books, alice.userId, "book-alice-2", "Alice Book 2");
    seedBook(books, bob.userId, "book-bob-1", "Bob Book 1");

    return { clock, idGenerator, logger, books, annotations, vocabulary, sessions, goals };
  }

  describe("annotations", () => {
    it("creates, gets, lists cross-book and per-book, updates, and soft-deletes with tombstones", async () => {
      const ctx = setup();
      const created1 = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        type: "highlight",
        selectedText: "First quote",
        note: "Interesting thought",
        location: { kind: "txt", startOffset: 0, endOffset: 11 },
      });
      expect(created1.color).toBe("yellow");
      expect(created1.anchorState).toBe("resolved");
      expect(created1.revision).toBe(1);
      expect(created1.deletedAt).toBeNull();

      const created2 = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-2",
        type: "bookmark",
        location: { kind: "pdf", page: 4 },
      });
      expect(created2.color).toBe("none");

      const fetched = await getAnnotation(ctx, { actor: alice, annotationId: created1.publicId });
      expect(fetched.publicId).toBe(created1.publicId);

      const crossBook = await listAnnotations(ctx, { actor: alice });
      expect(crossBook.items).toHaveLength(2);

      const perBook = await listAnnotations(ctx, { actor: alice, bookId: "book-alice-1" });
      expect(perBook.items.map((a) => a.publicId)).toEqual([created1.publicId]);

      ctx.clock.advanceMs(10_000);
      const updated = await updateAnnotation(ctx, {
        actor: alice,
        annotationId: created1.publicId,
        note: "Updated thought",
        color: "blue",
        baseRevision: 1,
      });
      expect(updated.note).toBe("Updated thought");
      expect(updated.color).toBe("blue");
      expect(updated.revision).toBe(2);

      ctx.clock.advanceMs(10_000);
      const deleted = await deleteAnnotation(ctx, {
        actor: alice,
        annotationId: created1.publicId,
        baseRevision: 2,
      });
      expect(deleted.deleted).toBe(true);
      expect(deleted.revision).toBe(3);
      expect(deleted.deletedAt).toBeInstanceOf(Date);

      // Default excludes tombstones
      const afterDelete = await listAnnotations(ctx, { actor: alice });
      expect(afterDelete.items.map((a) => a.publicId)).toEqual([created2.publicId]);

      // includeDeleted returns tombstones
      const withDeleted = await listAnnotations(ctx, { actor: alice, includeDeleted: true });
      expect(withDeleted.items).toHaveLength(2);

      await expect(
        getAnnotation(ctx, { actor: alice, annotationId: created1.publicId }),
      ).rejects.toThrow(NotFoundError);
      const tombstone = await getAnnotation(ctx, {
        actor: alice,
        annotationId: created1.publicId,
        includeDeleted: true,
      });
      expect(tombstone.deletedAt).toBeInstanceOf(Date);
    });

    it("enforces optimistic concurrency via baseRevision -> ConflictError", async () => {
      const ctx = setup();
      const created = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        type: "note",
        note: "v1",
        location: { kind: "txt", startOffset: 5, endOffset: 10 },
      });

      await updateAnnotation(ctx, {
        actor: alice,
        annotationId: created.publicId,
        note: "v2",
        baseRevision: 1,
      });

      await expect(
        updateAnnotation(ctx, {
          actor: alice,
          annotationId: created.publicId,
          note: "stale",
          baseRevision: 1,
        }),
      ).rejects.toThrow(ConflictError);

      await expect(
        deleteAnnotation(ctx, {
          actor: alice,
          annotationId: created.publicId,
          baseRevision: 1,
        }),
      ).rejects.toThrow(ConflictError);
    });

    it("rejects cross-user access and foreign bookId with NotFoundError", async () => {
      const ctx = setup();
      await expect(
        createAnnotation(ctx, {
          actor: alice,
          bookId: "book-bob-1",
          type: "highlight",
          location: { kind: "txt", startOffset: 0, endOffset: 2 },
        }),
      ).rejects.toThrow(NotFoundError);

      const bobAnnotation = await createAnnotation(ctx, {
        actor: bob,
        bookId: "book-bob-1",
        type: "highlight",
        selectedText: "Bob secret",
        location: { kind: "txt", startOffset: 0, endOffset: 10 },
      });

      await expect(
        getAnnotation(ctx, { actor: alice, annotationId: bobAnnotation.publicId }),
      ).rejects.toThrow(NotFoundError);
      await expect(listAnnotations(ctx, { actor: alice, bookId: "book-bob-1" })).rejects.toThrow(
        NotFoundError,
      );
      await expect(
        updateAnnotation(ctx, {
          actor: alice,
          annotationId: bobAnnotation.publicId,
          note: "hijack",
        }),
      ).rejects.toThrow(NotFoundError);
      await expect(
        deleteAnnotation(ctx, { actor: alice, annotationId: bobAnnotation.publicId }),
      ).rejects.toThrow(NotFoundError);
    });

    it("rejects duplicate client-supplied publicId and logs no note/selectedText content", async () => {
      const ctx = setup();
      await createAnnotation(ctx, {
        actor: alice,
        publicId: "ann-dup-1",
        bookId: "book-alice-1",
        type: "highlight",
        selectedText: "TOP_SECRET_PASSAGE",
        note: "PRIVATE_NOTE",
        location: { kind: "txt", startOffset: 0, endOffset: 5 },
      });

      await expect(
        createAnnotation(ctx, {
          actor: alice,
          publicId: "ann-dup-1",
          bookId: "book-alice-1",
          type: "highlight",
          location: { kind: "txt", startOffset: 0, endOffset: 5 },
        }),
      ).rejects.toThrow(ConflictError);

      const serializedLogs = JSON.stringify(ctx.logger.events);
      expect(serializedLogs).not.toContain("TOP_SECRET_PASSAGE");
      expect(serializedLogs).not.toContain("PRIVATE_NOTE");
    });

    it("validates fields and authz", async () => {
      const ctx = setup();
      await expect(
        createAnnotation(ctx, {
          actor: undefined as unknown as Actor,
          bookId: "book-alice-1",
          type: "highlight",
          location: { kind: "txt", startOffset: 0, endOffset: 1 },
        }),
      ).rejects.toThrow(UnauthorizedError);

      await expect(
        createAnnotation(ctx, {
          actor: makeActor("user-alice", "suspended"),
          bookId: "book-alice-1",
          type: "highlight",
          location: { kind: "txt", startOffset: 0, endOffset: 1 },
        }),
      ).rejects.toThrow(ForbiddenError);

      await expect(
        createAnnotation(ctx, {
          actor: alice,
          bookId: "book-alice-1",
          type: "highlight",
          anchorConfidence: 1.5,
          location: { kind: "txt", startOffset: 0, endOffset: 1 },
        }),
      ).rejects.toThrow(ValidationError);

      await expect(
        createAnnotation(ctx, {
          actor: alice,
          bookId: "book-alice-1",
          type: "highlight",
          selectedText: "bad\u0000text",
          location: { kind: "txt", startOffset: 0, endOffset: 1 },
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe("vocabulary", () => {
    it("normalizes term, supports CRUD, soft-delete tombstones, and has no SRS fields", async () => {
      const ctx = setup();
      const annotation = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        type: "highlight",
        selectedText: "Serendipity in practice",
        location: { kind: "txt", startOffset: 0, endOffset: 23 },
      });

      const entry = await createVocabularyEntry(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        sourceAnnotationId: annotation.publicId,
        term: "  Ephemeral   Beauty  ",
        language: "en",
        context: "An ephemeral beauty passed quickly.",
        note: "Remember this phrase",
      });

      expect(entry.term).toBe("Ephemeral   Beauty");
      expect(entry.normalizedTerm).toBe("ephemeral beauty");
      expect(entry.reviewStatus).toBe("new");
      expect(entry.revision).toBe(1);
      expect("nextReviewAt" in entry).toBe(false);
      expect("easeFactor" in entry).toBe(false);
      expect("intervalDays" in entry).toBe(false);

      const searched = await listVocabularyEntries(ctx, {
        actor: alice,
        query: "  EPHEMERAL  ",
      });
      expect(searched.items).toHaveLength(1);

      const updated = await updateVocabularyEntry(ctx, {
        actor: alice,
        entryId: entry.publicId,
        term: "Transient  Grace",
        reviewStatus: "learning",
        baseRevision: 1,
      });
      expect(updated.normalizedTerm).toBe("transient grace");
      expect(updated.reviewStatus).toBe("learning");
      expect(updated.revision).toBe(2);

      await expect(
        updateVocabularyEntry(ctx, {
          actor: alice,
          entryId: entry.publicId,
          reviewStatus: "saved",
          baseRevision: 1,
        }),
      ).rejects.toThrow(ConflictError);

      const deleted = await deleteVocabularyEntry(ctx, {
        actor: alice,
        entryId: entry.publicId,
        baseRevision: 2,
      });
      expect(deleted.deleted).toBe(true);
      expect(deleted.revision).toBe(3);

      expect((await listVocabularyEntries(ctx, { actor: alice })).items).toHaveLength(0);
      expect(
        (await listVocabularyEntries(ctx, { actor: alice, includeDeleted: true })).items,
      ).toHaveLength(1);
    });

    it("persists, updates, clears, and validates optional aiDefinition", async () => {
      const ctx = setup();

      const created = await createVocabularyEntry(ctx, {
        actor: alice,
        term: "Ephemeral",
        aiDefinition: "  Lasting for a very short time.  ",
      });
      expect(created.aiDefinition).toBe("Lasting for a very short time.");

      await expect(
        createVocabularyEntry(ctx, {
          actor: alice,
          term: "TooLong",
          aiDefinition: "a".repeat(2001),
        }),
      ).rejects.toThrow(ValidationError);

      const updated = await updateVocabularyEntry(ctx, {
        actor: alice,
        entryId: created.publicId,
        aiDefinition: "  Short-lived; transient.  ",
        baseRevision: 1,
      });
      expect(updated.aiDefinition).toBe("Short-lived; transient.");

      await expect(
        updateVocabularyEntry(ctx, {
          actor: alice,
          entryId: created.publicId,
          aiDefinition: "b".repeat(2001),
          baseRevision: 2,
        }),
      ).rejects.toThrow(ValidationError);

      const cleared = await updateVocabularyEntry(ctx, {
        actor: alice,
        entryId: created.publicId,
        aiDefinition: null,
        baseRevision: 2,
      });
      expect(cleared.aiDefinition).toBeUndefined();
      expect("aiDefinition" in cleared).toBe(false);
    });

    it("rejects cross-user vocabulary access and foreign bookId/sourceAnnotationId", async () => {
      const ctx = setup();
      const bobAnnotation = await createAnnotation(ctx, {
        actor: bob,
        bookId: "book-bob-1",
        type: "highlight",
        location: { kind: "txt", startOffset: 0, endOffset: 4 },
      });

      await expect(
        createVocabularyEntry(ctx, {
          actor: alice,
          term: "word",
          bookId: "book-bob-1",
        }),
      ).rejects.toThrow(NotFoundError);

      await expect(
        createVocabularyEntry(ctx, {
          actor: alice,
          term: "word",
          sourceAnnotationId: bobAnnotation.publicId,
        }),
      ).rejects.toThrow(NotFoundError);

      const bobEntry = await createVocabularyEntry(ctx, {
        actor: bob,
        term: "bobword",
      });

      await expect(
        getVocabularyEntry(ctx, { actor: alice, entryId: bobEntry.publicId }),
      ).rejects.toThrow(NotFoundError);
      await expect(
        updateVocabularyEntry(ctx, {
          actor: alice,
          entryId: bobEntry.publicId,
          note: "nope",
        }),
      ).rejects.toThrow(NotFoundError);
      await expect(
        deleteVocabularyEntry(ctx, { actor: alice, entryId: bobEntry.publicId }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  describe("reading sessions, activity & goals", () => {
    it("rejects future clock skew >5 min and clamps idle open-tab duration via activeEventCount", async () => {
      const ctx = setup();
      const now = ctx.clock.now();

      await expect(
        startReadingSession(ctx, {
          actor: alice,
          bookId: "book-alice-1",
          startedAt: new Date(now.getTime() + 6 * 60 * 1000),
          source: "web",
        }),
      ).rejects.toThrow(ValidationError);

      // Foreign book rejected
      await expect(
        startReadingSession(ctx, {
          actor: alice,
          bookId: "book-bob-1",
          startedAt: new Date(now.getTime() - 60_000),
          source: "web",
        }),
      ).rejects.toThrow(NotFoundError);

      // Open tab for 4 hours with 0 active events -> duration clamped to 0
      const idleSession = await startReadingSession(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        startedAt: new Date(now.getTime() - 4 * 3600_000),
        endedAt: now,
        durationMs: 4 * 3600_000,
        activeEventCount: 0,
        source: "web",
      });
      expect(idleSession.durationMs).toBe(0);
      expect(idleSession.estimationMethod).toBe(READING_ESTIMATION_METHOD);
      expect(idleSession.idleCapSeconds).toBe(DEFAULT_IDLE_CAP_SECONDS);

      // Updating with 3 active events and 120s cap -> capped at 360_000ms (6 min), not 4h
      const updated = await updateReadingSession(ctx, {
        actor: alice,
        sessionId: idleSession.publicId,
        durationMs: 4 * 3600_000,
        activeEventCount: 3,
        pagesRead: 12,
        startProgress: 0.1,
        endProgress: 0.25,
      });
      expect(updated.durationMs).toBe(360_000);

      // Cross-user update rejected
      await expect(
        updateReadingSession(ctx, {
          actor: bob,
          sessionId: idleSession.publicId,
          activeEventCount: 1,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("returns default goals with revision 0 and increments revision on upsert", async () => {
      const ctx = setup();
      const defaults = await getReadingGoals(ctx, { actor: alice });
      expect(defaults.revision).toBe(0);
      expect(defaults.ownerId).toBe(alice.userId);
      expect(defaults.timezone).toBe(DEFAULT_ACTIVITY_TIMEZONE);

      const first = await upsertReadingGoals(ctx, {
        actor: alice,
        dailyTargetMinutes: 30,
        weeklyTargetMinutes: 180,
        weeklyTargetPages: 150,
        timezone: "America/New_York",
      });
      expect(first.revision).toBe(1);
      expect(first.dailyTargetMinutes).toBe(30);
      expect(ctx.goals.lastOptions).toBeUndefined();

      const second = await upsertReadingGoals(ctx, {
        actor: alice,
        dailyTargetMinutes: 45,
        dailyTargetPages: 20,
      });
      expect(second.revision).toBe(2);
      expect(second.dailyTargetMinutes).toBe(45);
      expect(second.weeklyTargetMinutes).toBe(180);
      expect(second.dailyTargetPages).toBe(20);
      expect(second.weeklyTargetPages).toBe(150);
      expect(second.timezone).toBe("America/New_York");
      expect(ctx.goals.lastOptions).toBeUndefined();

      // C2C-15 / C2V-01: expectedRevision mismatch throws ConflictError; null clears ONLY that field.
      await expect(
        upsertReadingGoals(ctx, {
          actor: alice,
          dailyTargetMinutes: 60,
          expectedRevision: 1,
        }),
      ).rejects.toBeInstanceOf(ConflictError);

      await expect(
        upsertReadingGoals(ctx, {
          actor: alice,
          dailyTargetMinutes: 60,
          expectedRevision: -1,
        }),
      ).rejects.toBeInstanceOf(ValidationError);

      const cleared = await upsertReadingGoals(ctx, {
        actor: alice,
        dailyTargetMinutes: 60,
        dailyTargetPages: null,
        expectedRevision: 2,
      });
      expect(cleared.revision).toBe(3);
      expect(cleared.dailyTargetMinutes).toBe(60);
      expect(cleared.weeklyTargetMinutes).toBe(180);
      expect(cleared.dailyTargetPages).toBeUndefined();
      expect(cleared.weeklyTargetPages).toBe(150);
      expect(cleared.timezone).toBe("America/New_York");
      expect(ctx.goals.lastOptions).toEqual({
        expectedRevision: 2,
        clearFields: ["dailyTargetPages"],
      });
    });

    it("aggregates real-event stats and streaks within bounded <=366-day window", async () => {
      const ctx = setup();
      ctx.clock.set("2026-12-27T18:00:00.000Z");

      await upsertReadingGoals(ctx, {
        actor: alice,
        dailyTargetMinutes: 10,
        timezone: "UTC",
      });

      // Yesterday: 10 min active
      await startReadingSession(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        startedAt: new Date("2026-12-26T10:00:00.000Z"),
        endedAt: new Date("2026-12-26T10:10:00.000Z"),
        durationMs: 600_000,
        activeEventCount: 10,
        pagesRead: 8,
        startProgress: 0.0,
        endProgress: 0.1,
        source: "web",
      });

      // Today: 15 min active
      await startReadingSession(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        startedAt: new Date("2026-12-27T12:00:00.000Z"),
        endedAt: new Date("2026-12-27T12:15:00.000Z"),
        durationMs: 900_000,
        activeEventCount: 15,
        pagesRead: 12,
        startProgress: 0.1,
        endProgress: 0.25,
        source: "web",
      });

      // Today idle session: 0 active events (must be ignored by stats)
      await startReadingSession(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        startedAt: new Date("2026-12-27T14:00:00.000Z"),
        endedAt: new Date("2026-12-27T16:00:00.000Z"),
        durationMs: 7_200_000,
        activeEventCount: 0,
        source: "web",
      });

      const activity = await getReadingActivity(ctx, { actor: alice });
      expect(activity.stats.totalDurationMs).toBe(1_500_000);
      expect(activity.stats.totalSessions).toBe(2);
      expect(activity.stats.totalPagesRead).toBe(20);
      expect(activity.stats.totalProgressDelta).toBeCloseTo(0.25);
      expect(activity.stats.activeDays).toBe(2);
      expect(activity.stats.currentStreakDays).toBe(2);
      expect(activity.stats.goalProgress.dailyMinutes?.met).toBe(true);

      // Bob sees zero stats (strict isolation)
      const bobActivity = await getReadingActivity(ctx, { actor: bob });
      expect(bobActivity.stats.totalDurationMs).toBe(0);
      expect(bobActivity.stats.totalSessions).toBe(0);
      expect(bobActivity.stats.currentStreakDays).toBe(0);

      // Window > 366 days rejected
      await expect(
        getReadingActivity(ctx, {
          actor: alice,
          from: new Date("2025-01-01T00:00:00.000Z"),
          to: new Date("2026-12-27T00:00:00.000Z"),
        }),
      ).rejects.toThrow(ValidationError);
    });
  });

  describe("optimistic concurrency on annotations and vocabulary (F-08)", () => {
    it("throws ConflictError and passes expectedRevision + requireNotDeleted when annotation races with update or delete", async () => {
      const ctx = setup();
      const created = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        type: "highlight",
        selectedText: "Initial text",
        location: { cfi: "epubcfi(/6/4!/4/2/1:0)" },
      });

      const seenPatches: Array<{
        expectedRevision?: number | undefined;
        requireNotDeleted?: boolean | undefined;
      }> = [];
      const racingAnnotations: AnnotationRepository = {
        listByOwner: ctx.annotations.listByOwner.bind(ctx.annotations),
        findByPublicId: ctx.annotations.findByPublicId.bind(ctx.annotations),
        create: ctx.annotations.create.bind(ctx.annotations),
        update: async (ownerId, annotationId, patch) => {
          const p = patch as AnnotationUpdatePatch & {
            expectedRevision?: number;
            requireNotDeleted?: boolean;
          };
          seenPatches.push({
            expectedRevision: p.expectedRevision,
            requireNotDeleted: p.requireNotDeleted,
          });
          // Simulate concurrent delete landing between read and update.
          const current = ctx.annotations.records.get(`${ownerId}:${annotationId}`);
          if (current !== undefined) {
            ctx.annotations.records.set(`${ownerId}:${annotationId}`, {
              ...current,
              deletedAt: new Date("2026-12-27T12:00:00.000Z"),
              revision: current.revision + 1,
            });
          }
          return ctx.annotations.update(ownerId, annotationId, p);
        },
      };

      await expect(
        updateAnnotation(
          { annotations: racingAnnotations, clock: ctx.clock, logger: ctx.logger },
          { actor: alice, annotationId: created.publicId, note: "Lost race" },
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      expect(seenPatches[0]).toEqual({ expectedRevision: 1, requireNotDeleted: true });
      // Tombstone must NOT have been resurrected or overwritten.
      const stored = await getAnnotation(ctx, {
        actor: alice,
        annotationId: created.publicId,
        includeDeleted: true,
      });
      expect(stored.deletedAt).toBeInstanceOf(Date);
      expect(stored.revision).toBe(2);
      expect(stored.note).toBeUndefined();

      // Same protection on deleteAnnotation racing with a concurrent edit.
      const second = await createAnnotation(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        type: "note",
        note: "v1",
        location: { cfi: "epubcfi(/6/4!/4/2/1:5)" },
      });
      const racingDeleteRepo: AnnotationRepository = {
        listByOwner: ctx.annotations.listByOwner.bind(ctx.annotations),
        findByPublicId: ctx.annotations.findByPublicId.bind(ctx.annotations),
        create: ctx.annotations.create.bind(ctx.annotations),
        update: async (ownerId, annotationId, patch) => {
          const current = ctx.annotations.records.get(`${ownerId}:${annotationId}`);
          if (current !== undefined) {
            ctx.annotations.records.set(`${ownerId}:${annotationId}`, {
              ...current,
              note: "v2",
              revision: current.revision + 1,
            });
          }
          return ctx.annotations.update(ownerId, annotationId, patch);
        },
      };
      await expect(
        deleteAnnotation(
          { annotations: racingDeleteRepo, clock: ctx.clock, logger: ctx.logger },
          { actor: alice, annotationId: second.publicId },
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });

    it("throws ConflictError and passes expectedRevision + requireNotDeleted when vocabulary races with update or delete", async () => {
      const ctx = setup();
      const created = await createVocabularyEntry(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        term: "Ephemeral",
      });

      const seenPatches: Array<{
        expectedRevision?: number | undefined;
        requireNotDeleted?: boolean | undefined;
      }> = [];
      const racingVocab: VocabularyEntryRepository = {
        listByOwner: ctx.vocabulary.listByOwner.bind(ctx.vocabulary),
        findByPublicId: ctx.vocabulary.findByPublicId.bind(ctx.vocabulary),
        create: ctx.vocabulary.create.bind(ctx.vocabulary),
        update: async (ownerId, entryId, patch) => {
          const p = patch as VocabularyEntryUpdatePatch & {
            expectedRevision?: number;
            requireNotDeleted?: boolean;
          };
          seenPatches.push({
            expectedRevision: p.expectedRevision,
            requireNotDeleted: p.requireNotDeleted,
          });
          // Simulate concurrent delete landing between read and update.
          const current = ctx.vocabulary.records.get(`${ownerId}:${entryId}`);
          if (current !== undefined) {
            ctx.vocabulary.records.set(`${ownerId}:${entryId}`, {
              ...current,
              deletedAt: new Date("2026-12-27T12:00:00.000Z"),
              revision: current.revision + 1,
            });
          }
          return ctx.vocabulary.update(ownerId, entryId, p);
        },
      };

      await expect(
        updateVocabularyEntry(
          {
            books: ctx.books,
            annotations: ctx.annotations,
            vocabulary: racingVocab,
            clock: ctx.clock,
            logger: ctx.logger,
          },
          { actor: alice, entryId: created.publicId, note: "Should conflict" },
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      expect(seenPatches[0]).toEqual({ expectedRevision: 1, requireNotDeleted: true });
      const stored = await getVocabularyEntry(ctx, {
        actor: alice,
        entryId: created.publicId,
        includeDeleted: true,
      });
      expect(stored.deletedAt).toBeInstanceOf(Date);
      expect(stored.revision).toBe(2);
      expect(stored.note).toBeUndefined();

      // Same protection on deleteVocabularyEntry racing with a concurrent edit.
      const second = await createVocabularyEntry(ctx, {
        actor: alice,
        bookId: "book-alice-1",
        term: "Resilient",
      });
      const racingDeleteRepo: VocabularyEntryRepository = {
        listByOwner: ctx.vocabulary.listByOwner.bind(ctx.vocabulary),
        findByPublicId: ctx.vocabulary.findByPublicId.bind(ctx.vocabulary),
        create: ctx.vocabulary.create.bind(ctx.vocabulary),
        update: async (ownerId, entryId, patch) => {
          const current = ctx.vocabulary.records.get(`${ownerId}:${entryId}`);
          if (current !== undefined) {
            ctx.vocabulary.records.set(`${ownerId}:${entryId}`, {
              ...current,
              note: "Concurrent edit",
              revision: current.revision + 1,
            });
          }
          return ctx.vocabulary.update(ownerId, entryId, patch);
        },
      };
      await expect(
        deleteVocabularyEntry(
          { vocabulary: racingDeleteRepo, clock: ctx.clock, logger: ctx.logger },
          { actor: alice, entryId: second.publicId },
        ),
      ).rejects.toBeInstanceOf(ConflictError);
    });
  });
});
