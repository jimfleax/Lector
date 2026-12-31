import type {
  BookPreferencesRecord,
  BookRecord,
  CollectionMembershipRecord,
  CollectionRecord,
  PublicId,
  ReadingProgressRecord,
} from "@lector/domain";
import { describe, expect, it } from "vitest";
import type { Actor } from "./authz.js";
import {
  DuplicateBookError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "./errors.js";
import type {
  BookPreferencesRepository,
  BookPreferencesUpdatePatch,
  BookRepository,
  BookUpdatePatch,
  CollectionMembershipRepository,
  CollectionRepository,
  CollectionUpdatePatch,
  CursorPage,
  ListBooksOptions,
  ListCollectionsOptions,
  ReadingProgressRepository,
} from "./library-ports.js";
import {
  addBookToCollection,
  createBook,
  createCollection,
  deleteBook,
  deleteCollection,
  getBook,
  getBookPreferences,
  getReadingProgress,
  listBooks,
  listCollections,
  removeBookFromCollection,
  updateBook,
  updateBookPreferences,
  updateCollection,
  upsertReadingProgress,
} from "./library-use-cases.js";
import type { Clock, IdGenerator, LoggerPort } from "./ports.js";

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
  readonly items = new Map<string, BookRecord>();

  private key(ownerId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${bookId}`;
  }

  async listByOwner(
    ownerId: PublicId,
    options?: ListBooksOptions,
  ): Promise<CursorPage<BookRecord>> {
    let rows = [...this.items.values()].filter(
      (b) => b.ownerId === ownerId && !(b.deletedAt instanceof Date),
    );
    if (options?.status !== undefined) {
      rows = rows.filter((b) => b.status === options.status);
    }
    if (options?.format !== undefined) {
      rows = rows.filter((b) => b.format === options.format);
    }
    if (options?.search !== undefined && options.search.trim().length > 0) {
      const q = options.search.trim().toLowerCase();
      rows = rows.filter((b) => b.title.toLowerCase().includes(q));
    }
    rows.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());

    const start = options?.cursor !== undefined ? Number(options.cursor) : 0;
    const limit = options?.limit ?? 20;
    const slice = rows.slice(start, start + limit);
    const nextCursor = start + limit < rows.length ? String(start + limit) : null;
    return { items: slice, nextCursor };
  }

  async findByPublicId(ownerId: PublicId, bookId: PublicId): Promise<BookRecord | null> {
    const book = this.items.get(this.key(ownerId, bookId)) ?? null;
    if (book === null || book.deletedAt instanceof Date) return null;
    return book;
  }

  async findByContentFingerprint(
    ownerId: PublicId,
    contentFingerprint: string,
  ): Promise<BookRecord | null> {
    const normalized = contentFingerprint.toLowerCase();
    for (const book of this.items.values()) {
      if (
        book.ownerId === ownerId &&
        !(book.deletedAt instanceof Date) &&
        book.contentFingerprint?.toLowerCase() === normalized
      ) {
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
    if (existing === undefined || existing.deletedAt instanceof Date) return null;
    const updated: BookRecord = {
      ...existing,
      title: patch.title !== undefined ? patch.title : existing.title,
      authors: patch.authors !== undefined ? patch.authors : existing.authors,
      description: patch.description !== undefined ? patch.description : existing.description,
      language: patch.language !== undefined ? patch.language : existing.language,
      cover: patch.cover !== undefined ? patch.cover : existing.cover,
      status: patch.status !== undefined ? patch.status : existing.status,
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, bookId), updated);
    return updated;
  }

  async delete(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const k = this.key(ownerId, bookId);
    const existing = this.items.get(k);
    if (existing === undefined || existing.deletedAt instanceof Date) {
      return false;
    }
    const now = new Date();
    this.items.set(k, {
      ...existing,
      deletedAt: now,
      updatedAt: now,
      revision: (existing.revision ?? 1) + 1,
    });
    return true;
  }
}

class InMemoryBookPreferencesRepository implements BookPreferencesRepository {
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
    const existing = this.items.get(this.key(ownerId, bookId));
    const record: BookPreferencesRecord = {
      ownerId,
      bookId,
      format: patch.format,
      epubLayout: patch.epubLayout !== undefined ? patch.epubLayout : existing?.epubLayout,
      fontFamily: patch.fontFamily !== undefined ? patch.fontFamily : existing?.fontFamily,
      fontSize: patch.fontSize !== undefined ? patch.fontSize : existing?.fontSize,
      lineHeight: patch.lineHeight !== undefined ? patch.lineHeight : existing?.lineHeight,
      margins: patch.margins !== undefined ? patch.margins : existing?.margins,
      theme: patch.theme !== undefined ? patch.theme : existing?.theme,
      pdfZoom: patch.pdfZoom !== undefined ? patch.pdfZoom : existing?.pdfZoom,
      pdfPageFit: patch.pdfPageFit !== undefined ? patch.pdfPageFit : existing?.pdfPageFit,
      readingSpeed: patch.readingSpeed !== undefined ? patch.readingSpeed : existing?.readingSpeed,
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, bookId), record);
    return record;
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, bookId));
  }
}

class InMemoryCollectionRepository implements CollectionRepository {
  readonly items = new Map<string, CollectionRecord>();

  private key(ownerId: PublicId, collectionId: PublicId): string {
    return `${ownerId}:${collectionId}`;
  }

  async listByOwner(
    ownerId: PublicId,
    options?: ListCollectionsOptions,
  ): Promise<CursorPage<CollectionRecord>> {
    const rows = [...this.items.values()]
      .filter((c) => c.ownerId === ownerId && !(c.deletedAt instanceof Date))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
    const start = options?.cursor !== undefined ? Number(options.cursor) : 0;
    const limit = options?.limit ?? 20;
    const slice = rows.slice(start, start + limit);
    const nextCursor = start + limit < rows.length ? String(start + limit) : null;
    return { items: slice, nextCursor };
  }

  async findByPublicId(
    ownerId: PublicId,
    collectionId: PublicId,
  ): Promise<CollectionRecord | null> {
    const col = this.items.get(this.key(ownerId, collectionId)) ?? null;
    if (col === null || col.deletedAt instanceof Date) return null;
    return col;
  }

  async create(collection: CollectionRecord): Promise<CollectionRecord> {
    this.items.set(this.key(collection.ownerId, collection.publicId), collection);
    return collection;
  }

  async update(
    ownerId: PublicId,
    collectionId: PublicId,
    patch: CollectionUpdatePatch,
  ): Promise<CollectionRecord | null> {
    const existing = this.items.get(this.key(ownerId, collectionId));
    if (existing === undefined || existing.deletedAt instanceof Date) return null;
    const updated: CollectionRecord = {
      ...existing,
      name: patch.name !== undefined ? patch.name : existing.name,
      description: patch.description !== undefined ? patch.description : existing.description,
      updatedAt: patch.updatedAt,
    };
    this.items.set(this.key(ownerId, collectionId), updated);
    return updated;
  }

  async delete(ownerId: PublicId, collectionId: PublicId): Promise<boolean> {
    const k = this.key(ownerId, collectionId);
    const existing = this.items.get(k);
    if (existing === undefined || existing.deletedAt instanceof Date) {
      return false;
    }
    const now = new Date();
    this.items.set(k, {
      ...existing,
      deletedAt: now,
      updatedAt: now,
      revision: (existing.revision ?? 1) + 1,
    });
    return true;
  }
}

class InMemoryCollectionMembershipRepository implements CollectionMembershipRepository {
  readonly items = new Map<string, CollectionMembershipRecord>();

  private key(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): string {
    return `${ownerId}:${collectionId}:${bookId}`;
  }

  async add(membership: CollectionMembershipRecord): Promise<CollectionMembershipRecord> {
    const k = this.key(membership.ownerId, membership.collectionId, membership.bookId);
    const existing = this.items.get(k);
    if (existing !== undefined) return existing;
    this.items.set(k, membership);
    return membership;
  }

  async remove(ownerId: PublicId, collectionId: PublicId, bookId: PublicId): Promise<boolean> {
    return this.items.delete(this.key(ownerId, collectionId, bookId));
  }

  async deleteByCollection(ownerId: PublicId, collectionId: PublicId): Promise<number> {
    let removed = 0;
    for (const [k, m] of this.items) {
      if (m.ownerId === ownerId && m.collectionId === collectionId) {
        this.items.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<number> {
    let removed = 0;
    for (const [k, m] of this.items) {
      if (m.ownerId === ownerId && m.bookId === bookId) {
        this.items.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  async listBookIdsByCollection(
    ownerId: PublicId,
    collectionId: PublicId,
  ): Promise<readonly PublicId[]> {
    return [...this.items.values()]
      .filter((m) => m.ownerId === ownerId && m.collectionId === collectionId)
      .map((m) => m.bookId);
  }
}

class InMemoryReadingProgressRepository implements ReadingProgressRepository {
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

function createHarness() {
  const books = new InMemoryBookRepository();
  const preferences = new InMemoryBookPreferencesRepository();
  const collections = new InMemoryCollectionRepository();
  const memberships = new InMemoryCollectionMembershipRepository();
  const progress = new InMemoryReadingProgressRepository();
  const clock = new FakeClock("2026-12-27T10:00:00.000Z");
  const idGenerator = new FakeIdGenerator();
  const logger = new FakeLogger();

  return { books, preferences, collections, memberships, progress, clock, idGenerator, logger };
}

describe("library use cases", () => {
  it("rejects unauthenticated and inactive actors", async () => {
    const h = createHarness();
    const suspended = makeActor("user-1", "suspended");

    await expect(
      listBooks({ books: h.books }, { actor: null as unknown as Actor }),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    await expect(listBooks({ books: h.books }, { actor: suspended })).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("creates, lists with pagination, gets, and updates owner-scoped books", async () => {
    const h = createHarness();
    const alice = makeActor("alice");

    const b1 = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      {
        actor: alice,
        title: "  Dune  ",
        format: "epub",
        authors: ["Frank Herbert"],
        originalFileName: "C:\\books\\dune.epub",
        fileSizeBytes: 1024,
      },
    );
    expect(b1.title).toBe("Dune");
    expect(b1.originalFileName).toBe("dune.epub");
    expect(b1.ownerId).toBe("alice");
    expect(b1.status).toBe("want_to_read");

    h.clock.advanceMs(1000);
    const b2 = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Foundation", format: "pdf" },
    );

    const page1 = await listBooks({ books: h.books }, { actor: alice, limit: 1 });
    expect(page1.items).toHaveLength(1);
    expect(page1.items[0]?.publicId).toBe(b2.publicId);
    expect(page1.nextCursor).toBe("1");

    const page2 = await listBooks(
      { books: h.books },
      { actor: alice, limit: 1, cursor: page1.nextCursor ?? undefined },
    );
    expect(page2.items).toHaveLength(1);
    expect(page2.items[0]?.publicId).toBe(b1.publicId);
    expect(page2.nextCursor).toBeNull();

    const fetched = await getBook({ books: h.books }, { actor: alice, bookId: b1.publicId });
    expect(fetched.publicId).toBe(b1.publicId);

    const updated = await updateBook(
      { books: h.books, clock: h.clock, logger: h.logger },
      { actor: alice, bookId: b1.publicId, title: "Dune Messiah", status: "reading" },
    );
    expect(updated.title).toBe("Dune Messiah");
    expect(updated.status).toBe("reading");
  });

  it("validates book title, format, filename traversal, and page limits", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const deps = { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger };

    await expect(createBook(deps, { actor: alice, title: "   ", format: "epub" })).rejects.toThrow(
      ValidationError,
    );
    await expect(
      createBook(deps, { actor: alice, title: "Bad\x00Title", format: "epub" }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createBook(deps, {
        actor: alice,
        title: "Traversal",
        format: "pdf",
        originalFileName: "../../etc/passwd",
      }),
    ).rejects.toThrow(ValidationError);
    await expect(
      createBook(deps, { actor: alice, title: "Unsupported", format: "mobi" as "epub" }),
    ).rejects.toThrow(ValidationError);
    await expect(listBooks({ books: h.books }, { actor: alice, limit: 0 })).rejects.toThrow(
      ValidationError,
    );
    await expect(listBooks({ books: h.books }, { actor: alice, limit: 101 })).rejects.toThrow(
      ValidationError,
    );
  });

  it("rejects duplicate books with matching contentFingerprint (case-insensitive) and allows re-import after delete", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const bob = makeActor("bob");
    const deps = { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger };
    const hash = "A1b2".repeat(16);

    const first = await createBook(deps, {
      actor: alice,
      title: "Original",
      format: "epub",
      contentFingerprint: hash,
    });
    expect(first.contentFingerprint).toBe(hash.toLowerCase());

    await expect(
      createBook(deps, {
        actor: alice,
        title: "Renamed Copy",
        format: "epub",
        contentFingerprint: hash.toUpperCase(),
      }),
    ).rejects.toBeInstanceOf(DuplicateBookError);

    // Different owner can store the same file hash.
    const bobBook = await createBook(deps, {
      actor: bob,
      title: "Bob Copy",
      format: "epub",
      contentFingerprint: hash.toLowerCase(),
    });
    expect(bobBook.ownerId).toBe("bob");

    // Invalid fingerprint is rejected.
    await expect(
      createBook(deps, {
        actor: alice,
        title: "Bad Hash",
        format: "epub",
        contentFingerprint: "not-a-sha256",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    // After deletion, Alice can re-import the same file.
    await deleteBook(
      {
        books: h.books,
        memberships: h.memberships,
        progress: h.progress,
        preferences: h.preferences,
        logger: h.logger,
      },
      { actor: alice, bookId: first.publicId },
    );
    const reimported = await createBook(deps, {
      actor: alice,
      title: "Re-imported",
      format: "epub",
      contentFingerprint: hash.toLowerCase(),
    });
    expect(reimported.contentFingerprint).toBe(hash.toLowerCase());
  });

  it("returns NotFoundError on cross-user book access (zero data leak)", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const bob = makeActor("bob");

    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Secret Book", format: "txt" },
    );

    await expect(
      getBook({ books: h.books }, { actor: bob, bookId: book.publicId }),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      updateBook(
        { books: h.books, clock: h.clock, logger: h.logger },
        { actor: bob, bookId: book.publicId, title: "Hacked" },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      deleteBook(
        {
          books: h.books,
          memberships: h.memberships,
          progress: h.progress,
          preferences: h.preferences,
          logger: h.logger,
        },
        { actor: bob, bookId: book.publicId },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("deleteBook cascades memberships, progress, and preferences only", async () => {
    const h = createHarness();
    const alice = makeActor("alice");

    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "To Delete", format: "epub" },
    );
    const col = await createCollection(
      { collections: h.collections, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, name: "Shelf" },
    );
    await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    await updateBookPreferences(
      { books: h.books, preferences: h.preferences, clock: h.clock, logger: h.logger },
      { actor: alice, bookId: book.publicId, epubLayout: "scroll", fontSize: 18 },
    );
    await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.42,
        revision: 1,
        lastReadAt: new Date("2026-12-27T10:00:00.000Z"),
      },
    );

    const res = await deleteBook(
      {
        books: h.books,
        memberships: h.memberships,
        progress: h.progress,
        preferences: h.preferences,
        logger: h.logger,
      },
      { actor: alice, bookId: book.publicId },
    );
    expect(res.deleted).toBe(true);
    expect(await h.books.findByPublicId("alice", book.publicId)).toBeNull();
    expect(await h.preferences.findByBook("alice", book.publicId)).toBeNull();
    expect(await h.progress.findByBook("alice", book.publicId)).toBeNull();
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([]);
    expect(await h.collections.findByPublicId("alice", col.publicId)).not.toBeNull();
  });

  it("manages book preferences scoped to owner and book format", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const bob = makeActor("bob");

    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "EPUB Book", format: "epub" },
    );

    const initial = await getBookPreferences(
      { books: h.books, preferences: h.preferences },
      { actor: alice, bookId: book.publicId },
    );
    expect(initial).toBeNull();

    const saved = await updateBookPreferences(
      { books: h.books, preferences: h.preferences, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        epubLayout: "paginated",
        theme: "dark",
        fontSize: 16,
        readingSpeed: {
          emaWpm: 265,
          recentWpms: [260, 270],
          sampleCount: 2,
          globalBaselineWpm: 250,
          updatedAt: new Date("2026-12-29T10:00:00.000Z"),
        },
      },
    );
    expect(saved.epubLayout).toBe("paginated");
    expect(saved.theme).toBe("dark");
    expect(saved.format).toBe("epub");
    expect(saved.readingSpeed?.emaWpm).toBe(265);

    await expect(
      updateBookPreferences(
        { books: h.books, preferences: h.preferences, clock: h.clock, logger: h.logger },
        {
          actor: alice,
          bookId: book.publicId,
          readingSpeed: {
            emaWpm: 1500,
            recentWpms: [1500],
            sampleCount: 1,
            globalBaselineWpm: null,
            updatedAt: new Date("2026-12-29T10:00:00.000Z"),
          },
        },
      ),
    ).rejects.toThrow(/60 and 900/);

    await expect(
      getBookPreferences(
        { books: h.books, preferences: h.preferences },
        { actor: bob, bookId: book.publicId },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("handles collections CRUD, idempotent memberships, and deleteCollection preserving books", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const bob = makeActor("bob");

    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Keep Me", format: "html" },
    );
    const col = await createCollection(
      { collections: h.collections, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, name: "  Favorites  ", description: "Best reads" },
    );
    expect(col.name).toBe("Favorites");

    const cols = await listCollections({ collections: h.collections }, { actor: alice });
    expect(cols.items).toHaveLength(1);

    const renamed = await updateCollection(
      { collections: h.collections, clock: h.clock, logger: h.logger },
      { actor: alice, collectionId: col.publicId, name: "Top Picks" },
    );
    expect(renamed.name).toBe("Top Picks");

    const m1 = await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    const m2 = await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    expect(m2.addedAt.getTime()).toBe(m1.addedAt.getTime());
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([
      book.publicId,
    ]);

    await expect(
      addBookToCollection(
        {
          collections: h.collections,
          books: h.books,
          memberships: h.memberships,
          clock: h.clock,
          logger: h.logger,
        },
        { actor: bob, collectionId: col.publicId, bookId: book.publicId },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const rem = await removeBookFromCollection(
      { collections: h.collections, memberships: h.memberships, logger: h.logger },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    expect(rem.removed).toBe(true);

    await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    const del = await deleteCollection(
      { collections: h.collections, memberships: h.memberships, logger: h.logger },
      { actor: alice, collectionId: col.publicId },
    );
    expect(del.deleted).toBe(true);
    expect(await h.collections.findByPublicId("alice", col.publicId)).toBeNull();
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([]);
    expect(await h.books.findByPublicId("alice", book.publicId)).not.toBeNull();
  });

  it("advances reading progress monotonically using server clock and revision", async () => {
    const h = createHarness();
    const alice = makeActor("alice");

    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Long Novel", format: "epub" },
    );

    expect(
      await getReadingProgress(
        { books: h.books, progress: h.progress },
        { actor: alice, bookId: book.publicId },
      ),
    ).toBeNull();

    const first = await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.25,
        revision: 1,
        lastReadAt: new Date("2026-12-27T09:00:00.000Z"),
      },
    );
    expect(first.applied).toBe(true);
    expect(first.progress.progress).toBe(0.25);

    // Same revision, same server timestamp -> ignored
    const replay = await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.99,
        revision: 1,
        lastReadAt: new Date("2099-01-01T00:00:00.000Z"),
      },
    );
    expect(replay.applied).toBe(false);
    expect(replay.progress.progress).toBe(0.25);

    // Higher revision at newer server clock -> applied
    h.clock.advanceMs(5000);
    const second = await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.5,
        revision: 2,
        lastReadAt: new Date("2026-12-27T09:05:00.000Z"),
      },
    );
    expect(second.applied).toBe(true);
    expect(second.progress.progress).toBe(0.5);

    // Lower revision -> rejected (stale)
    h.clock.advanceMs(5000);
    const stale = await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.1,
        revision: 1,
        lastReadAt: new Date("2026-12-27T10:00:00.000Z"),
      },
    );
    expect(stale.applied).toBe(false);
    expect(stale.progress.progress).toBe(0.5);

    // Invalid bounds -> ValidationError
    await expect(
      upsertReadingProgress(
        { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
        {
          actor: alice,
          bookId: book.publicId,
          progress: 1.5,
          revision: 3,
          lastReadAt: new Date("2026-12-27T10:00:00.000Z"),
        },
      ),
    ).rejects.toThrow(ValidationError);
  });

  it("deleteBook soft-deletes parent before cascading children and leaves children intact on parent failure", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Protected", format: "epub" },
    );
    const col = await createCollection(
      { collections: h.collections, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, name: "Shelf" },
    );
    await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );
    await updateBookPreferences(
      { books: h.books, preferences: h.preferences, clock: h.clock, logger: h.logger },
      { actor: alice, bookId: book.publicId, fontSize: 18 },
    );
    await upsertReadingProgress(
      { books: h.books, progress: h.progress, clock: h.clock, logger: h.logger },
      {
        actor: alice,
        bookId: book.publicId,
        progress: 0.3,
        revision: 1,
        lastReadAt: new Date("2026-12-27T10:00:00.000Z"),
      },
    );

    const failingBooks: BookRepository = {
      listByOwner: h.books.listByOwner.bind(h.books),
      findByPublicId: h.books.findByPublicId.bind(h.books),
      create: h.books.create.bind(h.books),
      update: h.books.update.bind(h.books),
      delete: async () => {
        throw new Error("DB write failed");
      },
    };
    await expect(
      deleteBook(
        {
          books: failingBooks,
          memberships: h.memberships,
          progress: h.progress,
          preferences: h.preferences,
          logger: h.logger,
        },
        { actor: alice, bookId: book.publicId },
      ),
    ).rejects.toThrow("DB write failed");

    // Child metadata must remain intact when parent delete fails.
    expect(await h.books.findByPublicId("alice", book.publicId)).not.toBeNull();
    expect(await h.preferences.findByBook("alice", book.publicId)).not.toBeNull();
    expect(await h.progress.findByBook("alice", book.publicId)).not.toBeNull();
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([
      book.publicId,
    ]);

    // When concurrent delete already tombstoned parent, delete returns false without touching children.
    const racedBooks: BookRepository = {
      listByOwner: h.books.listByOwner.bind(h.books),
      findByPublicId: h.books.findByPublicId.bind(h.books),
      create: h.books.create.bind(h.books),
      update: h.books.update.bind(h.books),
      delete: async () => false,
    };
    const raced = await deleteBook(
      {
        books: racedBooks,
        memberships: h.memberships,
        progress: h.progress,
        preferences: h.preferences,
        logger: h.logger,
      },
      { actor: alice, bookId: book.publicId },
    );
    expect(raced.deleted).toBe(false);
    expect(await h.preferences.findByBook("alice", book.publicId)).not.toBeNull();
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([
      book.publicId,
    ]);

    // Real soft-delete records deletedAt + bumps revision.
    const ok = await deleteBook(
      {
        books: h.books,
        memberships: h.memberships,
        progress: h.progress,
        preferences: h.preferences,
        logger: h.logger,
      },
      { actor: alice, bookId: book.publicId },
    );
    expect(ok.deleted).toBe(true);
    const tombstone = h.books.items.get(`alice:${book.publicId}`);
    expect(tombstone?.deletedAt).toBeInstanceOf(Date);
    expect(tombstone?.revision).toBe(2);
  });

  it("deleteCollection soft-deletes parent before memberships and leaves memberships intact on parent failure", async () => {
    const h = createHarness();
    const alice = makeActor("alice");
    const book = await createBook(
      { books: h.books, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, title: "Member", format: "epub" },
    );
    const col = await createCollection(
      { collections: h.collections, clock: h.clock, idGenerator: h.idGenerator, logger: h.logger },
      { actor: alice, name: "Shelf" },
    );
    await addBookToCollection(
      {
        collections: h.collections,
        books: h.books,
        memberships: h.memberships,
        clock: h.clock,
        logger: h.logger,
      },
      { actor: alice, collectionId: col.publicId, bookId: book.publicId },
    );

    const failingCollections: CollectionRepository = {
      listByOwner: h.collections.listByOwner.bind(h.collections),
      findByPublicId: h.collections.findByPublicId.bind(h.collections),
      create: h.collections.create.bind(h.collections),
      update: h.collections.update.bind(h.collections),
      delete: async () => {
        throw new Error("DB write failed");
      },
    };
    await expect(
      deleteCollection(
        { collections: failingCollections, memberships: h.memberships, logger: h.logger },
        { actor: alice, collectionId: col.publicId },
      ),
    ).rejects.toThrow("DB write failed");
    expect(await h.memberships.listBookIdsByCollection("alice", col.publicId)).toEqual([
      book.publicId,
    ]);

    const ok = await deleteCollection(
      { collections: h.collections, memberships: h.memberships, logger: h.logger },
      { actor: alice, collectionId: col.publicId },
    );
    expect(ok.deleted).toBe(true);
    const tombstone = h.collections.items.get(`alice:${col.publicId}`);
    expect(tombstone?.deletedAt).toBeInstanceOf(Date);
    expect(tombstone?.revision).toBe(2);
    expect(await h.books.findByPublicId("alice", book.publicId)).not.toBeNull();
  });
});
