import {
  type BookRecord,
  type BookReviewRecord,
  type DeletionJobRecord,
  type DeletionStepName,
  type DeletionStepStatus,
  type DiscoveryCatalog,
  EXPORT_FORMAT_VERSION,
  EXPORT_LIMITS,
  type ExportJobRecord,
  type ReadingGoalRecord,
  type ReadingSessionRecord,
  type UserRecord,
} from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import type { ReadingGoalRepository, ReadingSessionRepository } from "./activity-ports.js";
import { getReadingActivity } from "./activity-use-cases.js";
import type { Actor } from "./authz.js";
import type {
  AccountDeletionExecutorPort,
  DeletionJobRepository,
  DeletionTokenPort,
} from "./deletion-ports.js";
import {
  DELETION_RESUME_TOKEN_TTL_MS,
  type DeletionJobRepositoryWithClaim,
  getAccountDeletionStatus,
  resumeAccountDeletion,
  startAccountDeletion,
} from "./deletion-use-cases.js";
import type { DiscoveryCatalogPort } from "./discovery-ports.js";
import {
  getDiscoverySuggestions,
  getUserInterests,
  updateUserInterests,
} from "./discovery-use-cases.js";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "./errors.js";
import type {
  ExportArchiveBuilderPort,
  ExportDataSourcePort,
  ExportFileEntry,
  ExportJobRepository,
  ExportUserData,
} from "./export-ports.js";
import { buildAndRecordUserExport, listUserExportJobs } from "./export-use-cases.js";
import type { BookRepository } from "./library-ports.js";
import type { Clock, IdGenerator, UserRepository, UserUpdatePatch } from "./ports.js";
import { getPrivacySettings, updatePrivacySettings } from "./privacy-use-cases.js";
import type { ReviewRepository } from "./review-ports.js";
import { getBookReview, upsertBookReview } from "./review-use-cases.js";

function makeClock(initial = "2026-12-28T10:00:00.000Z"): {
  clock: Clock;
  advanceMs(ms: number): void;
} {
  let current = Date.parse(initial);
  return {
    clock: { now: () => new Date(current) },
    advanceMs: (ms: number) => {
      current += ms;
    },
  };
}

function makeIdGen(prefix = "id"): IdGenerator {
  let seq = 0;
  return {
    generate: () => `${prefix}-${++seq}`,
  };
}

function makeUser(overrides?: Partial<UserRecord>): UserRecord {
  const now = new Date("2026-12-01T00:00:00.000Z");
  return {
    publicId: "user-1",
    status: "active",
    interests: [],
    preferences: {},
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeUserRepo(initialUsers: UserRecord[]): UserRepository {
  const store = new Map(initialUsers.map((u) => [u.publicId, u]));
  return {
    async findByPublicId(ownerId) {
      return store.get(ownerId) ?? null;
    },
    async create(user) {
      store.set(user.publicId, user);
      return user;
    },
    async update(ownerId, patch: UserUpdatePatch) {
      const existing = store.get(ownerId);
      if (!existing) return null;
      const nextPreferences =
        patch.preferences !== undefined
          ? {
              ...existing.preferences,
              ...patch.preferences,
              ...(patch.preferences.privacy !== undefined
                ? {
                    privacy: {
                      ...(existing.preferences.privacy ?? {}),
                      ...patch.preferences.privacy,
                    },
                  }
                : {}),
            }
          : existing.preferences;
      const updated: UserRecord = {
        ...existing,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.avatarUrl !== undefined ? { avatarUrl: patch.avatarUrl } : {}),
        ...(patch.interests !== undefined ? { interests: patch.interests } : {}),
        preferences: nextPreferences,
        updatedAt: patch.updatedAt,
      };
      store.set(ownerId, updated);
      return updated;
    },
  };
}

function makeBook(overrides?: Partial<BookRecord>): BookRecord {
  const now = new Date("2026-12-01T00:00:00.000Z");
  return {
    publicId: "book-1",
    ownerId: "user-1",
    title: "The Odyssey",
    authors: ["Homer"],
    format: "epub",
    originalFileName: "odyssey.epub",
    sources: [],
    status: "reading",
    createdAt: now,
    updatedAt: now,
    schemaVersion: 1,
    ...overrides,
  };
}

function makeBookRepo(initialBooks: BookRecord[]): BookRepository {
  const store = new Map(initialBooks.map((b) => [`${b.ownerId}:${b.publicId}`, b]));
  return {
    async listByOwner() {
      return { items: [], nextCursor: null };
    },
    async findByPublicId(ownerId, bookId) {
      return store.get(`${ownerId}:${bookId}`) ?? null;
    },
    async create(book) {
      store.set(`${book.ownerId}:${book.publicId}`, book);
      return book;
    },
    async update() {
      return null;
    },
    async delete() {
      return false;
    },
  };
}

const SAMPLE_CATALOG: DiscoveryCatalog = {
  version: "2026-12-1",
  updatedAt: "2026-12-01T00:00:00.000Z",
  interests: [
    { id: "classics", label: "Classics", category: "literary" },
    { id: "sci-fi", label: "Science Fiction", category: "fiction" },
    { id: "philosophy", label: "Philosophy", category: "nonfiction" },
  ],
  suggestions: [
    {
      id: "sug-1",
      title: "Meditations",
      authors: ["Marcus Aurelius"],
      summary: "Stoic reflections.",
      language: "en",
      format: "epub",
      interestIds: ["classics", "philosophy"],
      publicDomain: true,
    },
    {
      id: "sug-2",
      title: "The Time Machine",
      authors: ["H. G. Wells"],
      summary: "Early sci-fi classic.",
      language: "en",
      format: "epub",
      interestIds: ["sci-fi"],
      publicDomain: true,
    },
  ],
};

describe("Phase 7 discovery use cases", () => {
  const catalogPort: DiscoveryCatalogPort = { getCatalog: () => SAMPLE_CATALOG };

  it("gets user interests and catalog taxonomy", async () => {
    const users = makeUserRepo([makeUser({ interests: ["classics"] })]);
    const res = await getUserInterests({ users, catalog: catalogPort }, "user-1");
    expect(res.interests).toEqual(["classics"]);
    expect(res.availableInterests).toEqual(SAMPLE_CATALOG.interests);
    expect(res.catalogVersion).toBe(SAMPLE_CATALOG.version);
  });

  it("validates, dedupes, and persists user interests", async () => {
    const { clock } = makeClock();
    const users = makeUserRepo([makeUser()]);

    const updated = await updateUserInterests({ users, catalog: catalogPort, clock }, "user-1", [
      "philosophy",
      " classics ",
      "philosophy",
    ]);
    expect(updated.interests).toEqual(["philosophy", "classics"]);

    await expect(
      updateUserInterests({ users, catalog: catalogPort, clock }, "user-1", ["nonexistent"]),
    ).rejects.toThrow(ValidationError);
  });

  it("ranks suggestions and respects personalizedHome privacy setting", async () => {
    const users = makeUserRepo([
      makeUser({ publicId: "u-pers", interests: ["sci-fi"] }),
      makeUser({
        publicId: "u-nopers",
        interests: ["sci-fi"],
        preferences: { privacy: { personalizedHome: false } },
      }),
    ]);

    const personalized = await getDiscoverySuggestions({ users, catalog: catalogPort }, "u-pers", {
      limit: 1,
    });
    expect(personalized.personalized).toBe(true);
    expect(personalized.suggestions.map((s) => s.id)).toEqual(["sug-2"]);

    const nonPersonalized = await getDiscoverySuggestions(
      { users, catalog: catalogPort },
      "u-nopers",
    );
    expect(nonPersonalized.personalized).toBe(false);
    expect(nonPersonalized.suggestions.map((s) => s.id)).toEqual(["sug-1", "sug-2"]);
  });
});

describe("Phase 7 review use cases", () => {
  function makeReviewRepo(): ReviewRepository {
    const store = new Map<string, BookReviewRecord>();
    return {
      async findByOwnerAndBook(ownerId, bookId) {
        return store.get(`${ownerId}:${bookId}`) ?? null;
      },
      async upsert(record) {
        store.set(`${record.ownerId}:${record.bookId}`, record);
        return record;
      },
      async listByOwner(ownerId) {
        return Array.from(store.values()).filter((r) => r.ownerId === ownerId);
      },
    };
  }

  it("enforces book ownership and returns null when no review exists", async () => {
    const books = makeBookRepo([makeBook()]);
    const reviews = makeReviewRepo();

    await expect(getBookReview({ books, reviews }, "user-1", "book-1")).resolves.toBeNull();
    await expect(getBookReview({ books, reviews }, "user-2", "book-1")).rejects.toThrow(
      NotFoundError,
    );
  });

  it("validates rating and note, normalizes note, enforces isPrivate: true, preserves id on update", async () => {
    const books = makeBookRepo([makeBook()]);
    const reviews = makeReviewRepo();
    const { clock, advanceMs } = makeClock();
    const idGenerator = makeIdGen("rev");

    await expect(
      upsertBookReview({ books, reviews, clock, idGenerator }, "user-1", "book-1", { rating: 0 }),
    ).rejects.toThrow(ValidationError);

    await expect(
      upsertBookReview({ books, reviews, clock, idGenerator }, "user-1", "book-1", { rating: 3.5 }),
    ).rejects.toThrow(ValidationError);

    await expect(
      upsertBookReview({ books, reviews, clock, idGenerator }, "user-1", "book-1", {
        rating: 4,
        note: "a".repeat(4001),
      }),
    ).rejects.toThrow(ValidationError);

    const created = await upsertBookReview(
      { books, reviews, clock, idGenerator },
      "user-1",
      "book-1",
      { rating: 5, note: "  Great translation  " },
    );
    expect(created.isPrivate).toBe(true);
    expect(created.note).toBe("Great translation");

    advanceMs(60_000);
    const updated = await upsertBookReview(
      { books, reviews, clock, idGenerator },
      "user-1",
      "book-1",
      { rating: 4, note: "   " },
    );
    expect(updated.publicId).toBe(created.publicId);
    expect(updated.createdAt.toISOString()).toBe(created.createdAt.toISOString());
    expect(updated.rating).toBe(4);
    expect(updated.note).toBeUndefined();
    expect(updated.isPrivate).toBe(true);
  });
});

describe("Phase 7 detailed reading activity stats", () => {
  it("computes longestStreakDays, avgDailyMinutes, formatBreakdown, and bookBreakdown", async () => {
    const actor: Actor = {
      userId: "user-1",
      sessionId: "sess-1",
      status: "active",
      platform: "web",
    };
    const { clock } = makeClock("2026-12-10T12:00:00.000Z");
    const books = makeBookRepo([
      makeBook({ publicId: "b1", title: "Book One", format: "epub" }),
      makeBook({ publicId: "b2", title: "Book Two", format: "pdf" }),
    ]);

    const rawSessions: ReadingSessionRecord[] = [
      {
        publicId: "s1",
        ownerId: "user-1",
        bookId: "b1",
        startedAt: new Date("2026-12-01T10:00:00.000Z"),
        endedAt: new Date("2026-12-01T10:30:00.000Z"),
        durationMs: 30 * 60_000,
        activeEventCount: 30,
        estimationMethod: "active_events_capped_idle_v1",
        pagesRead: 10,
        source: "web",
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
        updatedAt: new Date("2026-12-01T10:30:00.000Z"),
        schemaVersion: 1,
      },
      {
        publicId: "s2",
        ownerId: "user-1",
        bookId: "b1",
        startedAt: new Date("2026-12-02T10:00:00.000Z"),
        endedAt: new Date("2026-12-02T10:20:00.000Z"),
        durationMs: 20 * 60_000,
        activeEventCount: 20,
        estimationMethod: "active_events_capped_idle_v1",
        pagesRead: 8,
        source: "web",
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
        updatedAt: new Date("2026-12-02T10:20:00.000Z"),
        schemaVersion: 1,
      },
      {
        publicId: "s3",
        ownerId: "user-1",
        bookId: "b2",
        startedAt: new Date("2026-12-03T10:00:00.000Z"),
        endedAt: new Date("2026-12-03T10:10:00.000Z"),
        durationMs: 10 * 60_000,
        activeEventCount: 10,
        estimationMethod: "active_events_capped_idle_v1",
        pagesRead: 5,
        source: "desktop",
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
        updatedAt: new Date("2026-12-03T10:10:00.000Z"),
        schemaVersion: 1,
      },
      {
        publicId: "s4",
        ownerId: "user-1",
        bookId: "b2",
        startedAt: new Date("2026-12-07T10:00:00.000Z"),
        endedAt: new Date("2026-12-07T10:30:00.000Z"),
        durationMs: 30 * 60_000,
        activeEventCount: 30,
        estimationMethod: "active_events_capped_idle_v1",
        pagesRead: 12,
        source: "desktop",
        createdAt: new Date("2026-12-07T10:00:00.000Z"),
        updatedAt: new Date("2026-12-07T10:30:00.000Z"),
        schemaVersion: 1,
      },
    ];

    const sessions: ReadingSessionRepository = {
      async create(s) {
        return s;
      },
      async findByPublicId() {
        return null;
      },
      async update() {
        return null;
      },
      async listByOwner() {
        return rawSessions;
      },
      async listPageByOwner() {
        return { items: rawSessions, nextCursor: null };
      },
    };
    const goals: ReadingGoalRepository = {
      async findByOwner() {
        return null;
      },
      async upsert(g: ReadingGoalRecord) {
        return g;
      },
    };

    const result = await getReadingActivity({ books, sessions, goals, clock }, { actor });
    expect(result.stats.activeDays).toBe(4);
    expect(result.longestStreakDays).toBe(3);
    expect(result.avgDailyMinutes).toBe(22.5);
    expect(result.formatBreakdown).toEqual([
      { format: "epub", durationMs: 50 * 60_000, sessionCount: 2, pagesRead: 18 },
      { format: "pdf", durationMs: 40 * 60_000, sessionCount: 2, pagesRead: 17 },
    ]);
    expect(result.bookBreakdown).toEqual([
      {
        bookId: "b1",
        title: "Book One",
        format: "epub",
        durationMs: 50 * 60_000,
        sessionCount: 2,
        pagesRead: 18,
      },
      {
        bookId: "b2",
        title: "Book Two",
        format: "pdf",
        durationMs: 40 * 60_000,
        sessionCount: 2,
        pagesRead: 17,
      },
    ]);
  });

  it("deduplicates book lookups in getReadingActivity including filtered input.bookId", async () => {
    const actor: Actor = {
      userId: "user-1",
      sessionId: "sess-1",
      status: "active",
      platform: "web",
    };
    const { clock } = makeClock("2026-12-10T12:00:00.000Z");
    const books = makeBookRepo([
      makeBook({ publicId: "b1", title: "Book One", format: "epub" }),
      makeBook({ publicId: "b2", title: "Book Two", format: "pdf" }),
    ]);
    const findSpy = vi.spyOn(books, "findByPublicId");

    const rawSessions: ReadingSessionRecord[] = ["s1", "s2", "s3"].map((id, i) => ({
      publicId: id,
      ownerId: "user-1",
      bookId: i < 2 ? "b1" : "b2",
      startedAt: new Date("2026-12-01T10:00:00.000Z"),
      endedAt: new Date("2026-12-01T10:15:00.000Z"),
      durationMs: 15 * 60_000,
      activeEventCount: 15,
      estimationMethod: "active_events_capped_idle_v1",
      source: "web",
      createdAt: new Date("2026-12-01T10:00:00.000Z"),
      updatedAt: new Date("2026-12-01T10:15:00.000Z"),
      schemaVersion: 1,
    }));
    const sessions: ReadingSessionRepository = {
      async create(s) {
        return s;
      },
      async findByPublicId() {
        return null;
      },
      async update() {
        return null;
      },
      async listByOwner() {
        return rawSessions;
      },
      async listPageByOwner() {
        return { items: rawSessions, nextCursor: null };
      },
    };
    const goals: ReadingGoalRepository = {
      async findByOwner() {
        return null;
      },
      async upsert(g: ReadingGoalRecord) {
        return g;
      },
    };

    await getReadingActivity({ books, sessions, goals, clock }, { actor, bookId: "b1" });
    expect(findSpy).toHaveBeenCalledTimes(2);
    expect(findSpy).toHaveBeenNthCalledWith(1, "user-1", "b1");
    expect(findSpy).toHaveBeenNthCalledWith(2, "user-1", "b2");
  });
});

describe("Phase 7 export use cases", () => {
  function makeExportJobRepo(): { repo: ExportJobRepository; states: string[] } {
    const store = new Map<string, ExportJobRecord>();
    const states: string[] = [];
    return {
      states,
      repo: {
        async create(job) {
          states.push(job.state);
          store.set(job.publicId, job);
          return job;
        },
        async update(job) {
          states.push(job.state);
          store.set(job.publicId, job);
          return job;
        },
        async findByOwnerAndPublicId(ownerId, publicId) {
          const found = store.get(publicId);
          return found && found.ownerId === ownerId ? found : null;
        },
        async listByOwner(ownerId) {
          return Array.from(store.values()).filter((j) => j.ownerId === ownerId);
        },
      },
    };
  }

  function makeExportData(): ExportUserData {
    return {
      profile: { publicId: "user-1", displayName: "Reader" },
      books: [{ publicId: "b1", title: "Book 1" }],
      collections: [],
      progress: [{ bookId: "b1", progress: 0.5 }],
      annotations: [
        {
          publicId: "a1",
          bookId: "b1",
          bookTitle: '=HYPERLINK("http://evil.example")',
          quote: "<script>alert('xss')</script>",
          note: "Check **bold** <img src=x onerror=alert(1)>",
          createdAt: "2026-12-01T00:00:00.000Z",
        },
      ],
      vocabulary: [],
      reviews: [
        {
          publicId: "r1",
          ownerId: "user-1",
          bookId: "b1",
          rating: 5,
          note: "<script>alert('review')</script>",
          isPrivate: true,
          createdAt: new Date("2026-12-01T00:00:00.000Z"),
          updatedAt: new Date("2026-12-02T00:00:00.000Z"),
          schemaVersion: 1,
        },
      ],
      goals: [],
      sessions: [
        {
          publicId: "=cmd|'/C calc'!A0",
          ownerId: "user-1",
          bookId: "b1",
          startedAt: new Date("2026-12-01T10:00:00.000Z"),
          endedAt: new Date("2026-12-01T10:15:00.000Z"),
          durationMs: 15 * 60_000,
          activeEventCount: 15,
          estimationMethod: "active_events_capped_idle_v1",
          source: "web",
          createdAt: new Date("2026-12-01T10:00:00.000Z"),
          updatedAt: new Date("2026-12-01T10:15:00.000Z"),
          schemaVersion: 1,
        },
      ],
      aiHistory: [{ publicId: "ai1", tool: "summarize", createdAt: "2026-12-01T00:00:00.000Z" }],
    };
  }

  it("generates sanitized export archive, excludes commercial binaries, omits AI history by default", async () => {
    const users = makeUserRepo([makeUser()]);
    const { repo: jobs, states } = makeExportJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("exp");
    let capturedFiles: readonly ExportFileEntry[] = [];

    const dataSource: ExportDataSourcePort = {
      loadUserExportData: vi.fn(async () => makeExportData()),
    };
    const archiveBuilder: ExportArchiveBuilderPort = {
      buildZip: vi.fn((files) => {
        capturedFiles = files;
        return new Uint8Array([1, 2, 3, 4]);
      }),
    };

    const result = await buildAndRecordUserExport(
      { users, jobs, dataSource, archiveBuilder, clock, idGenerator },
      "user-1",
    );

    expect(states).toEqual(["pending", "streaming", "completed"]);
    expect(result.manifest.formatVersion).toBe(EXPORT_FORMAT_VERSION);
    expect(result.manifest.excludesCommercialBinaries).toBe(true);
    expect(result.manifest.includeAiHistory).toBe(false);
    expect(result.job.excludesCommercialBinaries).toBe(true);
    expect(result.job.byteSize).toBe(4);

    const fileMap = new Map(capturedFiles.map((f) => [f.path, String(f.content)]));
    expect(fileMap.has("ai-history.json")).toBe(false);
    for (const required of [
      "profile.json",
      "books.json",
      "collections.json",
      "progress.json",
      "annotations.json",
      "vocabulary.json",
      "reviews.json",
      "goals.json",
      "sessions.json",
      "reading-activity.csv",
      "daily-summary.csv",
      "notes/annotations.md",
      "notes/annotations.html",
      "notes/reviews.md",
      "notes/reviews.html",
      "README.md",
      "manifest.json",
    ]) {
      expect(fileMap.has(required)).toBe(true);
    }

    // CSV formula injection neutralized
    expect(fileMap.get("reading-activity.csv")).toContain("'=cmd|'/C calc'!A0");
    // HTML XSS escaped
    expect(fileMap.get("notes/annotations.html")).not.toContain("<script>");
    expect(fileMap.get("notes/annotations.html")).toContain("&lt;script&gt;");
    expect(fileMap.get("notes/reviews.html")).not.toContain("<script>");
    // README discloses commercial binary exclusion
    expect(fileMap.get("README.md")).toContain("Commercial book binaries are excluded");

    const listed = await listUserExportJobs({ jobs }, "user-1");
    expect(listed).toHaveLength(1);
  });

  it("includes ai-history.json when privacy setting enables includeAiHistoryInExport", async () => {
    const users = makeUserRepo([
      makeUser({ preferences: { privacy: { includeAiHistoryInExport: true } } }),
    ]);
    const { repo: jobs } = makeExportJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("exp");
    let capturedFiles: readonly ExportFileEntry[] = [];

    const result = await buildAndRecordUserExport(
      {
        users,
        jobs,
        dataSource: { loadUserExportData: async () => makeExportData() },
        archiveBuilder: {
          buildZip: (files) => {
            capturedFiles = files;
            return new Uint8Array([1]);
          },
        },
        clock,
        idGenerator,
      },
      "user-1",
    );

    expect(result.manifest.includeAiHistory).toBe(true);
    expect(capturedFiles.some((f) => f.path === "ai-history.json")).toBe(true);
  });

  it("fails job when export row limit is exceeded", async () => {
    const users = makeUserRepo([makeUser()]);
    const { repo: jobs, states } = makeExportJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("exp");

    const tooManyBooks = Array.from({ length: EXPORT_LIMITS.maxBooks + 1 }, (_, i) => ({
      publicId: `b-${i}`,
    }));

    await expect(
      buildAndRecordUserExport(
        {
          users,
          jobs,
          dataSource: {
            loadUserExportData: async () => ({ ...makeExportData(), books: tooManyBooks }),
          },
          archiveBuilder: { buildZip: () => new Uint8Array([1]) },
          clock,
          idGenerator,
        },
        "user-1",
      ),
    ).rejects.toThrow(ValidationError);

    expect(states.at(-1)).toBe("failed");
  });

  it("preserves original export error when catch-block jobs.update also throws", async () => {
    const users = makeUserRepo([makeUser()]);
    const { repo: jobs } = makeExportJobRepo();
    const origUpdate = jobs.update.bind(jobs);
    jobs.update = async (job) => {
      if (job.state === "failed") {
        throw new Error("secondary job update error");
      }
      return origUpdate(job);
    };
    const { clock } = makeClock();
    const idGenerator = makeIdGen("exp");
    const originalError = new Error("primary dataSource failure");

    await expect(
      buildAndRecordUserExport(
        {
          users,
          jobs,
          dataSource: {
            loadUserExportData: async () => {
              throw originalError;
            },
          },
          archiveBuilder: { buildZip: () => new Uint8Array([1]) },
          clock,
          idGenerator,
        },
        "user-1",
      ),
    ).rejects.toBe(originalError);
  });
});

describe("Phase 7 deletion use cases", () => {
  function makeDeletionJobRepo(): DeletionJobRepository {
    const store = new Map<string, DeletionJobRecord>();
    return {
      async create(job) {
        store.set(job.publicId, job);
        return job;
      },
      async findLatestByAccount(accountId) {
        const list = Array.from(store.values()).filter((j) => j.accountId === accountId);
        return list.at(-1) ?? null;
      },
      async findByPublicId(publicId) {
        return store.get(publicId) ?? null;
      },
      async findByResumeTokenHash(tokenHash) {
        return Array.from(store.values()).find((j) => j.resumeTokenHash === tokenHash) ?? null;
      },
      async update(job) {
        store.set(job.publicId, job);
        return job;
      },
    };
  }

  const tokens: DeletionTokenPort = {
    generateToken: () => "raw-resume-token-secret",
    hashToken: (raw) => `hash:${raw}`,
  };

  it("requires explicit confirmation before starting deletion", async () => {
    const jobs = makeDeletionJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async () => {}),
    };

    await expect(
      startAccountDeletion({ jobs, executor, tokens, clock, idGenerator }, "user-1", {
        confirmAccountDeletion: false,
      }),
    ).rejects.toThrow(ValidationError);
    expect(executor.setUserDeleting).not.toHaveBeenCalled();
  });

  it("skips drive_managed_files unless confirmed, stops on drive_revoke failure, resumes via token, never leaks hash", async () => {
    const jobs = makeDeletionJobRepo();
    const { clock, advanceMs } = makeClock();
    const idGenerator = makeIdGen("del");
    let failDriveRevoke = true;
    const executed: DeletionStepName[] = [];

    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async (step) => {
        executed.push(step);
        if (step === "drive_revoke" && failDriveRevoke) {
          throw new Error("secret upstream stack trace details");
        }
      }),
    };

    const started = await startAccountDeletion(
      { jobs, executor, tokens, clock, idGenerator },
      "user-1",
      { confirmAccountDeletion: true, confirmDeleteManagedDriveFiles: false },
    );

    expect(executor.setUserDeleting).toHaveBeenCalledWith("user-1");
    expect(started.job.state).toBe("failed");
    expect("resumeTokenHash" in started.job).toBe(false);
    expect(started.deletionResumeToken).toBe("raw-resume-token-secret");
    expect(started.backupRetentionDisclosure.length).toBeGreaterThan(0);
    expect(started.localCleanupInstructions.length).toBeGreaterThan(0);

    const driveRevokeStep = started.job.steps.find((s) => s.name === "drive_revoke");
    expect(driveRevokeStep?.status).toBe("failed");
    expect(driveRevokeStep?.attempts).toBe(1);
    expect(driveRevokeStep?.lastErrorCode).toBe("DRIVE_REVOKE_FAILED");

    const driveFilesStep = started.job.steps.find((s) => s.name === "drive_managed_files");
    expect(driveFilesStep?.status).toBe("skipped");

    // Cross-account ownerId + token mismatch rejected
    await expect(
      resumeAccountDeletion(
        { jobs, executor, tokens, clock },
        { ownerId: "other-user", resumeToken: started.deletionResumeToken },
      ),
    ).rejects.toThrow(ForbiddenError);

    // Resume succeeds when drive_revoke recovers
    failDriveRevoke = false;
    const resumed = await resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: started.deletionResumeToken },
    );
    expect(resumed.job.state).toBe("completed");
    expect("resumeTokenHash" in resumed.job).toBe(false);

    // Idempotent resume when already completed
    const executedBefore = executed.length;
    const secondResume = await resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: started.deletionResumeToken },
    );
    expect(secondResume.job.state).toBe("completed");
    expect(executed.length).toBe(executedBefore);

    // Status check never leaks resumeTokenHash
    const status = await getAccountDeletionStatus(
      { jobs, tokens, clock },
      { resumeToken: started.deletionResumeToken },
    );
    expect(status.job).not.toBeNull();
    expect("resumeTokenHash" in (status.job ?? {})).toBe(false);

    // Expired token rejected
    advanceMs(DELETION_RESUME_TOKEN_TTL_MS + 1);
    await expect(
      getAccountDeletionStatus(
        { jobs, tokens, clock },
        { resumeToken: started.deletionResumeToken },
      ),
    ).rejects.toThrow(UnauthorizedError);
  });

  it("runs drive_managed_files when explicitly confirmed", async () => {
    const jobs = makeDeletionJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const executed: DeletionStepName[] = [];

    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async (step) => {
        executed.push(step);
      }),
    };

    const result = await startAccountDeletion(
      { jobs, executor, tokens, clock, idGenerator },
      "user-1",
      { confirmAccountDeletion: true, confirmDeleteManagedDriveFiles: true },
    );

    expect(result.job.state).toBe("completed");
    expect(executed).toContain("drive_managed_files");
  });

  it("creates deletion job before setUserDeleting and marks job failed on setUserDeleting error", async () => {
    const events: string[] = [];
    const base = makeDeletionJobRepo();
    const jobs: DeletionJobRepositoryWithClaim = {
      ...base,
      async create(job) {
        events.push("jobs.create");
        return base.create(job);
      },
    };
    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {
        events.push("executor.setUserDeleting");
        throw new Error("DB unavailable");
      }),
      runStep: vi.fn(async () => {
        events.push("executor.runStep");
      }),
    };

    await expect(
      startAccountDeletion({ jobs, executor, tokens, clock, idGenerator }, "user-1", {
        confirmAccountDeletion: true,
      }),
    ).rejects.toThrow("DB unavailable");

    expect(events).toEqual(["jobs.create", "executor.setUserDeleting"]);
    expect(executor.runStep).not.toHaveBeenCalled();

    const stored = await jobs.findLatestByAccount("user-1");
    expect(stored?.state).toBe("failed");
    expect(stored?.steps.every((s) => s.attempts === 0)).toBe(true);
  });

  it("never calls setUserDeleting when jobs.create fails", async () => {
    const base = makeDeletionJobRepo();
    const jobs: DeletionJobRepositoryWithClaim = {
      ...base,
      async create() {
        throw new Error("insert failed");
      },
    };
    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async () => {}),
    };

    await expect(
      startAccountDeletion({ jobs, executor, tokens, clock, idGenerator }, "user-1", {
        confirmAccountDeletion: true,
      }),
    ).rejects.toThrow("insert failed");
    expect(executor.setUserDeleting).not.toHaveBeenCalled();
  });

  it("prevents concurrent resumeAccountDeletion calls from double-running steps via claimStep", async () => {
    const store = new Map<string, DeletionJobRecord>();
    const jobs: DeletionJobRepositoryWithClaim = {
      async create(job) {
        store.set(job.publicId, job);
        return job;
      },
      async findLatestByAccount(accountId) {
        return Array.from(store.values()).filter((j) => j.accountId === accountId).at(-1) ?? null;
      },
      async findByPublicId(publicId) {
        return store.get(publicId) ?? null;
      },
      async findByResumeTokenHash(tokenHash) {
        return Array.from(store.values()).find((j) => j.resumeTokenHash === tokenHash) ?? null;
      },
      async update(job) {
        store.set(job.publicId, job);
        return job;
      },
      async claimStep(
        publicId,
        stepName,
        fromStatuses: readonly DeletionStepStatus[],
        now: Date,
      ) {
        const current = store.get(publicId);
        if (!current) return null;
        const target = current.steps.find((s) => s.name === stepName);
        if (!target || !fromStatuses.includes(target.status)) {
          return null;
        }
        const nextSteps = current.steps.map((s) =>
          s.name === stepName
            ? {
                name: s.name,
                status: "in_progress" as const,
                attempts: s.attempts + 1,
              }
            : s,
        );
        const updated: DeletionJobRecord = {
          ...current,
          steps: nextSteps,
          state: "in_progress",
          updatedAt: now,
        };
        store.set(publicId, updated);
        return updated;
      },
    };

    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const stepCalls = new Map<DeletionStepName, number>();
    let releaseFirstStep!: () => void;
    const firstStepGate = new Promise<void>((resolve) => {
      releaseFirstStep = resolve;
    });
    let firstStepStarted!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      firstStepStarted = resolve;
    });

    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async (step) => {
        const count = (stepCalls.get(step) ?? 0) + 1;
        stepCalls.set(step, count);
        if (step === "sessions" && count === 1) {
          firstStepStarted();
          await firstStepGate;
        }
      }),
    };

    // Seed a failed job directly
    const { claimStep: _claimOmitted, ...jobsWithoutClaim } = jobs;
    const seeded = await startAccountDeletion(
      {
        jobs: jobsWithoutClaim,
        executor: {
          setUserDeleting: async () => {},
          runStep: async (step) => {
            if (step === "sessions") throw new Error("fail once");
          },
        },
        tokens,
        clock,
        idGenerator,
      },
      "user-1",
      { confirmAccountDeletion: true },
    );
    expect(seeded.job.state).toBe("failed");

    const firstResume = resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: seeded.deletionResumeToken },
    );
    await startedPromise;

    const secondResume = resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: seeded.deletionResumeToken },
    );
    const secondResult = await secondResume;
    expect(secondResult.job.state).toBe("in_progress");

    releaseFirstStep();
    const firstResult = await firstResume;
    expect(firstResult.job.state).toBe("completed");

    for (const [, count] of stepCalls) {
      expect(count).toBe(1);
    }
  });

  it("C2C-04: rejects startAccountDeletion with ConflictError when an active job exists", async () => {
    const jobs = makeDeletionJobRepo();
    const { clock } = makeClock();
    const idGenerator = makeIdGen("del");
    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: vi.fn(async () => {}),
      runStep: vi.fn(async () => {}),
    };

    const now = clock.now();
    await jobs.create({
      publicId: "active-job-1",
      accountId: "user-1",
      state: "in_progress",
      confirmDeleteManagedDriveFiles: false,
      steps: [
        { name: "sessions", status: "in_progress", attempts: 1 },
        { name: "ai_private_cache", status: "pending", attempts: 0 },
        { name: "sync_state", status: "pending", attempts: 0 },
        { name: "drive_managed_files", status: "skipped", attempts: 0 },
        { name: "drive_revoke", status: "pending", attempts: 0 },
        { name: "user_data", status: "pending", attempts: 0 },
        { name: "identity_and_user", status: "pending", attempts: 0 },
      ],
      createdAt: now,
      updatedAt: now,
    });

    await expect(
      startAccountDeletion({ jobs, executor, tokens, clock, idGenerator }, "user-1", {
        confirmAccountDeletion: true,
      }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(executor.setUserDeleting).not.toHaveBeenCalled();
    expect(executor.runStep).not.toHaveBeenCalled();
  });

  it("C2C-04: fences slow worker completion and failure via updateStepIfClaimed when lease is reclaimed", async () => {
    const store = new Map<string, DeletionJobRecord>();
    const { clock } = makeClock();
    const baseNow = clock.now();
    store.set("del-fenced", {
      publicId: "del-fenced",
      accountId: "user-1",
      state: "in_progress",
      confirmDeleteManagedDriveFiles: false,
      steps: [
        { name: "sessions", status: "failed", attempts: 1, lastErrorCode: "TEMP" },
        { name: "ai_private_cache", status: "pending", attempts: 0 },
        { name: "sync_state", status: "pending", attempts: 0 },
        { name: "drive_managed_files", status: "skipped", attempts: 0 },
        { name: "drive_revoke", status: "pending", attempts: 0 },
        { name: "user_data", status: "pending", attempts: 0 },
        { name: "identity_and_user", status: "pending", attempts: 0 },
      ],
      resumeTokenHash: "hash:tok-fenced",
      resumeTokenExpiresAt: new Date(baseNow.getTime() + DELETION_RESUME_TOKEN_TTL_MS),
      createdAt: baseNow,
      updatedAt: baseNow,
    });

    const updateSpy = vi.fn(async (job: DeletionJobRecord) => {
      store.set(job.publicId, job);
      return job;
    });
    const jobs: DeletionJobRepositoryWithClaim = {
      async create(job) {
        store.set(job.publicId, job);
        return job;
      },
      async findLatestByAccount(accountId) {
        return Array.from(store.values()).filter((j) => j.accountId === accountId).at(-1) ?? null;
      },
      async findByPublicId(publicId) {
        return store.get(publicId) ?? null;
      },
      async findByResumeTokenHash(tokenHash) {
        return Array.from(store.values()).find((j) => j.resumeTokenHash === tokenHash) ?? null;
      },
      update: updateSpy,
      async claimStep(publicId, stepName, _fromStatuses, now) {
        const current = store.get(publicId);
        if (!current) return null;
        const nextSteps = current.steps.map((s) =>
          s.name === stepName
            ? { name: s.name, status: "in_progress" as const, attempts: s.attempts + 1 }
            : s,
        );
        const updated: DeletionJobRecord = {
          ...current,
          steps: nextSteps,
          state: "in_progress",
          updatedAt: now,
        };
        store.set(publicId, updated);
        return updated;
      },
      async updateStepIfClaimed(publicId, stepName, expectedAttempts, nextStep, now) {
        const current = store.get(publicId);
        if (!current) return null;
        const target = current.steps.find((s) => s.name === stepName);
        if (!target || target.status !== "in_progress" || target.attempts !== expectedAttempts) {
          return null;
        }
        const nextSteps = current.steps.map((s) => (s.name === stepName ? nextStep : s));
        const updated: DeletionJobRecord = {
          ...current,
          steps: nextSteps,
          updatedAt: now,
        };
        store.set(publicId, updated);
        return updated;
      },
    };

    let releaseWorker1!: () => void;
    const worker1Gate = new Promise<void>((resolve) => {
      releaseWorker1 = resolve;
    });
    let worker1Started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      worker1Started = resolve;
    });
    let sessionsCall = 0;

    const executor: AccountDeletionExecutorPort = {
      setUserDeleting: async () => {},
      runStep: async (step) => {
        if (step === "sessions") {
          sessionsCall += 1;
          if (sessionsCall === 1) {
            worker1Started();
            await worker1Gate;
            throw new Error("slow worker failed late");
          }
        }
      },
    };

    const worker1 = resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: "tok-fenced" },
    );
    await startedPromise;

    // Simulate worker 2 reclaiming the lease and completing the job.
    const worker2 = await resumeAccountDeletion(
      { jobs, executor, tokens, clock },
      { resumeToken: "tok-fenced" },
    );
    expect(worker2.job.steps.find((s) => s.name === "sessions")?.status).toBe("completed");
    expect(worker2.job.steps.find((s) => s.name === "sessions")?.attempts).toBe(3);

    // Worker 1 now throws late; lease fencing must prevent overwriting worker 2's completed step.
    releaseWorker1();
    const worker1Result = await worker1;
    expect(worker1Result.job.steps.find((s) => s.name === "sessions")?.status).toBe("completed");
    expect(worker1Result.job.steps.find((s) => s.name === "sessions")?.attempts).toBe(3);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it("C2C-04: fences slow worker via re-read guard when updateStepIfClaimed is not wired", async () => {
    const store = new Map<string, DeletionJobRecord>();
    const { clock } = makeClock();
    const baseNow = clock.now();
    store.set("del-fallback-fence", {
      publicId: "del-fallback-fence",
      accountId: "user-1",
      state: "in_progress",
      confirmDeleteManagedDriveFiles: false,
      steps: [
        { name: "sessions", status: "failed", attempts: 1 },
        { name: "ai_private_cache", status: "pending", attempts: 0 },
        { name: "sync_state", status: "pending", attempts: 0 },
        { name: "drive_managed_files", status: "skipped", attempts: 0 },
        { name: "drive_revoke", status: "pending", attempts: 0 },
        { name: "user_data", status: "pending", attempts: 0 },
        { name: "identity_and_user", status: "pending", attempts: 0 },
      ],
      resumeTokenHash: "hash:tok-fb",
      resumeTokenExpiresAt: new Date(baseNow.getTime() + DELETION_RESUME_TOKEN_TTL_MS),
      createdAt: baseNow,
      updatedAt: baseNow,
    });

    const updateSpy = vi.fn(async (job: DeletionJobRecord) => {
      store.set(job.publicId, job);
      return job;
    });
    const jobs: DeletionJobRepositoryWithClaim = {
      async create(job) {
        store.set(job.publicId, job);
        return job;
      },
      async findLatestByAccount() {
        return store.get("del-fallback-fence") ?? null;
      },
      async findByPublicId(publicId) {
        return store.get(publicId) ?? null;
      },
      async findByResumeTokenHash() {
        return store.get("del-fallback-fence") ?? null;
      },
      update: updateSpy,
      async claimStep(publicId, stepName, _fromStatuses, now) {
        const current = store.get(publicId);
        if (!current) return null;
        const updated: DeletionJobRecord = {
          ...current,
          steps: current.steps.map((s) =>
            s.name === stepName
              ? { name: s.name, status: "in_progress" as const, attempts: s.attempts + 1 }
              : s,
          ),
          state: "in_progress",
          updatedAt: now,
        };
        store.set(publicId, updated);
        return updated;
      },
    };

    const result = await resumeAccountDeletion(
      {
        jobs,
        executor: {
          setUserDeleting: async () => {},
          runStep: async (step) => {
            if (step === "sessions") {
              // Simulate another worker reclaiming with higher attempts before this worker finishes.
              const cur = store.get("del-fallback-fence");
              if (cur) {
                store.set("del-fallback-fence", {
                  ...cur,
                  steps: cur.steps.map((s) =>
                    s.name === "sessions" ? { ...s, status: "in_progress", attempts: 99 } : s,
                  ),
                });
              }
            }
          },
        },
        tokens,
        clock,
      },
      { resumeToken: "tok-fb" },
    );

    expect(result.job.steps.find((s) => s.name === "sessions")?.attempts).toBe(99);
    expect(result.job.steps.find((s) => s.name === "sessions")?.status).toBe("in_progress");
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe("Phase 7 privacy use cases", () => {
  it("returns safe defaults, merges partial updates, and rejects non-boolean values", async () => {
    const users = makeUserRepo([makeUser()]);
    const { clock } = makeClock();

    const defaults = await getPrivacySettings({ users }, "user-1");
    expect(defaults).toEqual({
      personalizedHome: true,
      includeAiHistoryInExport: false,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: false,
    });

    const updated = await updatePrivacySettings({ users, clock }, "user-1", {
      includeAiHistoryInExport: true,
    });
    expect(updated).toEqual({
      personalizedHome: true,
      includeAiHistoryInExport: true,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: false,
    });

    await expect(
      updatePrivacySettings({ users, clock }, "user-1", {
        personalizedHome: "yes" as unknown as boolean,
      }),
    ).rejects.toThrow(ValidationError);
  });

  it("sends only modified privacy keys and preserves unrelated preferences on concurrent updates", async () => {
    const patches: UserUpdatePatch[] = [];
    const base = makeUserRepo([
      makeUser({
        preferences: {
          theme: "dark",
          privacy: { personalizedHome: false },
        },
      }),
    ]);
    const users: UserRepository = {
      ...base,
      async update(ownerId, patch) {
        patches.push(patch);
        return base.update(ownerId, patch);
      },
    };
    const { clock } = makeClock();

    const updated = await updatePrivacySettings({ users, clock }, "user-1", {
      includeAiHistoryInExport: true,
    });

    expect(patches).toHaveLength(1);
    expect(patches[0]?.preferences).toEqual({
      privacy: { includeAiHistoryInExport: true },
    });
    expect(updated.personalizedHome).toBe(false);
    expect(updated.includeAiHistoryInExport).toBe(true);

    const stored = await base.findByPublicId("user-1");
    expect(stored?.preferences.theme).toBe("dark");
    expect(stored?.preferences.privacy).toEqual({
      personalizedHome: false,
      includeAiHistoryInExport: true,
    });

    // Empty patch is a no-op and does not invoke users.update
    const unchanged = await updatePrivacySettings({ users, clock }, "user-1", {});
    expect(patches).toHaveLength(1);
    expect(unchanged.includeAiHistoryInExport).toBe(true);
  });
});
