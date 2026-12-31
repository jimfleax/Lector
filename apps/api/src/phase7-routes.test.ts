import type {
  AccountDeletionExecutorPort,
  BookRepository,
  BookUpdatePatch,
  DeletionJobRepository,
  ExportDataSourcePort,
  ExportJobRepository,
  ReviewRepository,
  SessionRepository,
  SessionTokenService,
  UserRepository,
  UserUpdatePatch,
} from "@lector/application";
import type {
  BookRecord,
  BookReviewRecord,
  DeletionJobRecord,
  DeletionStepName,
  ExportJobRecord,
  PublicId,
  SessionRecord,
  UserRecord,
} from "@lector/domain";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { createFileDiscoveryCatalogPort } from "./discovery/catalog-loader.js";
import { createFflateZipAdapter } from "./export/fflate-zip-adapter.js";
import { getCsrfCookieName, getSessionCookieName } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const NOW = new Date("2026-12-28T12:00:00.000Z");
const BOOK_1_ID = "11111111-1111-4111-8111-111111111111";

const fakeTokenService: SessionTokenService = {
  generateRawToken: () => "tok-default",
  hashToken: (raw: string) => `hash:${raw}`,
};

function makeUser(publicId: string, overrides?: Partial<UserRecord>): UserRecord {
  return {
    publicId,
    status: "active",
    interests: [],
    preferences: {},
    schemaVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeSession(publicId: string, userId: string, rawToken: string): SessionRecord {
  return {
    publicId,
    userId,
    tokenHash: `hash:${rawToken}`,
    platform: "web",
    sessionVersion: 1,
    issuedAt: NOW,
    lastUsedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
  };
}

function makeBook(publicId: string, ownerId: string, title = "Sample Book"): BookRecord {
  return {
    publicId,
    ownerId,
    title,
    authors: ["Author One"],
    format: "epub",
    sources: [{ kind: "web_upload", importedAt: NOW }],
    status: "want_to_read",
    createdAt: NOW,
    updatedAt: NOW,
    revision: 1,
    schemaVersion: 1,
  };
}

function authHeaders(
  rawSessionToken: string,
  csrfToken = "csrf-123",
  withCsrfHeader = true,
): Record<string, string> {
  const sessionCookie = getSessionCookieName(false);
  const csrfCookie = getCsrfCookieName(false);
  const headers: Record<string, string> = {
    Cookie: `${sessionCookie}=${rawSessionToken}; ${csrfCookie}=${csrfToken}`,
    Origin: WEB_ORIGIN,
    "Content-Type": "application/json",
  };
  if (withCsrfHeader) {
    headers["X-CSRF-Token"] = csrfToken;
  }
  return headers;
}

function createHarness(options?: {
  failDriveRevokeOnce?: boolean;
  users?: UserRecord[];
  books?: BookRecord[];
}) {
  const userStore = new Map<string, UserRecord>();
  const sessionStore = new Map<string, SessionRecord>();
  const bookStore = new Map<string, BookRecord>();
  const reviewStore = new Map<string, BookReviewRecord>();
  const exportJobStore = new Map<string, ExportJobRecord>();
  const deletionJobStore = new Map<string, DeletionJobRecord>();
  const executedSteps: { step: DeletionStepName; jobId: string }[] = [];

  for (const u of options?.users ?? [makeUser("user-1"), makeUser("user-2")]) {
    userStore.set(u.publicId, u);
  }
  sessionStore.set("hash:sess-1", makeSession("s-1", "user-1", "sess-1"));
  sessionStore.set("hash:sess-2", makeSession("s-2", "user-2", "sess-2"));

  for (const b of options?.books ?? [makeBook(BOOK_1_ID, "user-1")]) {
    bookStore.set(`${b.ownerId}:${b.publicId}`, b);
  }

  let failDriveRevokeRemaining = options?.failDriveRevokeOnce ? 1 : 0;
  let seq = 0;

  const userRepo: UserRepository = {
    async findByPublicId(id) {
      return userStore.get(id) ?? null;
    },
    async create(user) {
      userStore.set(user.publicId, user);
      return user;
    },
    async update(id: PublicId, patch: UserUpdatePatch) {
      const existing = userStore.get(id);
      if (!existing) return null;
      const updated: UserRecord = {
        ...existing,
        ...(patch.displayName !== undefined ? { displayName: patch.displayName } : {}),
        ...(patch.interests !== undefined ? { interests: [...patch.interests] } : {}),
        ...(patch.preferences !== undefined
          ? { preferences: { ...existing.preferences, ...patch.preferences } }
          : {}),
        updatedAt: patch.updatedAt,
      };
      userStore.set(id, updated);
      return updated;
    },
  };

  const sessionRepo: SessionRepository = {
    async create(session) {
      sessionStore.set(session.tokenHash, session);
      return session;
    },
    async findByTokenHash(tokenHash) {
      return sessionStore.get(tokenHash) ?? null;
    },
    async findByPublicId(ownerId, sessionId) {
      return (
        Array.from(sessionStore.values()).find(
          (s) => s.userId === ownerId && s.publicId === sessionId,
        ) ?? null
      );
    },
    async revoke() {
      return true;
    },
    async revokeAllForUser() {
      return 0;
    },
    async touchLastUsed() {
      // no-op
    },
  };

  const bookRepo: BookRepository = {
    async create(book) {
      bookStore.set(`${book.ownerId}:${book.publicId}`, book);
      return book;
    },
    async findByPublicId(ownerId, bookId) {
      return bookStore.get(`${ownerId}:${bookId}`) ?? null;
    },
    async listByOwner(ownerId) {
      return {
        items: Array.from(bookStore.values()).filter((b) => b.ownerId === ownerId),
        nextCursor: null,
      };
    },
    async update(ownerId, bookId, patch: BookUpdatePatch) {
      const key = `${ownerId}:${bookId}`;
      const existing = bookStore.get(key);
      if (!existing) return null;
      const next: BookRecord = {
        ...existing,
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.authors !== undefined ? { authors: [...patch.authors] } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        updatedAt: patch.updatedAt,
      };
      bookStore.set(key, next);
      return next;
    },
    async delete() {
      return true;
    },
  };

  const reviewRepo: ReviewRepository = {
    async findByOwnerAndBook(ownerId, bookId) {
      return reviewStore.get(`${ownerId}:${bookId}`) ?? null;
    },
    async upsert(review) {
      reviewStore.set(`${review.ownerId}:${review.bookId}`, review);
      return review;
    },
    async listByOwner(ownerId) {
      return Array.from(reviewStore.values()).filter((r) => r.ownerId === ownerId);
    },
  };

  const exportJobRepo: ExportJobRepository = {
    async create(job) {
      exportJobStore.set(job.publicId, job);
      return job;
    },
    async update(job) {
      exportJobStore.set(job.publicId, job);
      return job;
    },
    async findByOwnerAndPublicId(ownerId, publicId) {
      const job = exportJobStore.get(publicId);
      return job && job.ownerId === ownerId ? job : null;
    },
    async listByOwner(ownerId) {
      return Array.from(exportJobStore.values()).filter((j) => j.ownerId === ownerId);
    },
  };

  const exportDataSource: ExportDataSourcePort = {
    async loadUserExportData(ownerId) {
      return {
        profile: { id: ownerId, displayName: "Reader" },
        books: [{ publicId: "book-1", title: "My Book" }],
        collections: [],
        progress: [],
        annotations: [
          {
            publicId: "ann-1",
            bookId: "book-1",
            bookTitle: "Evil <script>alert(1)</script>",
            note: "Note with <b>html</b>",
            quote: "=SUM(A1:A2)",
            createdAt: NOW.toISOString(),
          },
        ],
        vocabulary: [],
        reviews: Array.from(reviewStore.values()).filter((r) => r.ownerId === ownerId),
        goals: [],
        sessions: [
          {
            publicId: "=SUM(1,2)",
            ownerId,
            bookId: "book-1",
            startedAt: NOW,
            endedAt: new Date(NOW.getTime() + 60_000),
            durationMs: 60_000,
            activeEventCount: 5,
            estimationMethod: "active_events_capped_idle_v1",
            source: "web",
            createdAt: NOW,
            updatedAt: NOW,
            schemaVersion: 1,
          },
        ],
      };
    },
  };

  const deletionJobRepo: DeletionJobRepository = {
    async create(job) {
      deletionJobStore.set(job.publicId, job);
      return job;
    },
    async findLatestByAccount(accountId) {
      return (
        Array.from(deletionJobStore.values())
          .filter((j) => j.accountId === accountId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
      );
    },
    async findByPublicId(publicId) {
      return deletionJobStore.get(publicId) ?? null;
    },
    async findByResumeTokenHash(tokenHash) {
      return (
        Array.from(deletionJobStore.values()).find((j) => j.resumeTokenHash === tokenHash) ?? null
      );
    },
    async update(job) {
      deletionJobStore.set(job.publicId, job);
      return job;
    },
  };

  const deletionExecutor: AccountDeletionExecutorPort = {
    async setUserDeleting(accountId) {
      const existing = userStore.get(accountId);
      if (existing) {
        userStore.set(accountId, { ...existing, status: "deleting", updatedAt: NOW });
      }
    },
    async runStep(step, job) {
      executedSteps.push({ step, jobId: job.publicId });
      if (step === "drive_revoke" && failDriveRevokeRemaining > 0) {
        failDriveRevokeRemaining -= 1;
        throw new Error("Upstream Drive revoke timeout");
      }
    },
  };

  const app = createApp({
    config: { nodeEnv: "test", webOrigin: WEB_ORIGIN, apiBaseUrl: "http://localhost:3001" },
    userRepo,
    sessionRepo,
    bookRepo,
    tokenService: fakeTokenService,
    discoveryCatalogPort: createFileDiscoveryCatalogPort(),
    reviewRepo,
    exportJobRepo,
    exportDataSource,
    exportArchiveBuilder: createFflateZipAdapter(),
    deletionJobRepo,
    deletionExecutor,
    clock: { now: () => NOW },
    idGenerator: {
      generate: () => {
        seq += 1;
        return `id-${seq}`;
      },
    },
  });

  return { app, userStore, executedSteps };
}

describe("Phase 7 API routes", () => {
  it("returns 401 when unauthenticated across Phase 7 routes", async () => {
    const { app } = createHarness();
    const cases: Array<[string, string]> = [
      ["GET", "/api/v1/interests"],
      ["PUT", "/api/v1/interests"],
      ["GET", "/api/v1/discover/suggestions"],
      ["GET", `/api/v1/books/${BOOK_1_ID}/review`],
      ["PUT", `/api/v1/books/${BOOK_1_ID}/review`],
      ["POST", "/api/v1/users/me/export"],
      ["GET", "/api/v1/users/me/export"],
      ["DELETE", "/api/v1/users/me"],
      ["GET", "/api/v1/users/me/deletion"],
      ["POST", "/api/v1/users/me/deletion/resume"],
      ["GET", "/api/v1/users/me/privacy"],
      ["PATCH", "/api/v1/users/me/privacy"],
    ];

    for (const [method, path] of cases) {
      const res = await app.request(path, { method });
      expect(res.status, `${method} ${path}`).toBe(401);
    }
  });

  it("returns 403 on missing CSRF header for mutating Phase 7 routes", async () => {
    const { app } = createHarness();
    const cases: Array<[string, string, unknown]> = [
      ["PUT", "/api/v1/interests", { interests: ["classic-literature"] }],
      ["PUT", `/api/v1/books/${BOOK_1_ID}/review`, { rating: 5 }],
      ["POST", "/api/v1/users/me/export", {}],
      ["DELETE", "/api/v1/users/me", { confirmAccountDeletion: true }],
      ["POST", "/api/v1/users/me/deletion/resume", {}],
      ["PATCH", "/api/v1/users/me/privacy", { personalizedHome: false }],
    ];

    for (const [method, path, body] of cases) {
      const res = await app.request(path, {
        method,
        headers: authHeaders("sess-1", "csrf-1", false),
        body: JSON.stringify(body),
      });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("blocks mutating Phase 7 endpoints when user status is deleting", async () => {
    const { app } = createHarness({
      users: [makeUser("user-1", { status: "deleting" })],
    });
    const res = await app.request("/api/v1/interests", {
      method: "PUT",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ interests: ["classic-literature"] }),
    });
    expect(res.status).toBe(401);
  });

  it("validates/updates interests and honors personalizedHome in suggestions", async () => {
    const { app } = createHarness();

    const bad = await app.request("/api/v1/interests", {
      method: "PUT",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ interests: ["nonexistent-interest"] }),
    });
    expect(bad.status).toBe(400);

    const putRes = await app.request("/api/v1/interests", {
      method: "PUT",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ interests: ["science-fiction", "science-fiction"] }),
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as {
      data: { selectedInterestIds: string[]; taxonomy: unknown[] };
    };
    expect(putJson.data.selectedInterestIds).toEqual(["science-fiction"]);
    expect(putJson.data.taxonomy.length).toBeGreaterThan(0);

    const personalizedRes = await app.request("/api/v1/discover/suggestions?limit=3", {
      headers: authHeaders("sess-1"),
    });
    expect(personalizedRes.status).toBe(200);
    const personalizedJson = (await personalizedRes.json()) as {
      data: { selectedInterestIds: string[]; suggestions: Array<{ interestIds: string[] }> };
    };
    expect(personalizedJson.data.selectedInterestIds).toEqual(["science-fiction"]);
    expect(personalizedJson.data.suggestions.length).toBeGreaterThan(0);
    expect(personalizedJson.data.suggestions.length).toBeLessThanOrEqual(3);
    expect(personalizedJson.data.suggestions[0]?.interestIds).toContain("science-fiction");

    // Disable personalizedHome
    const privRes = await app.request("/api/v1/users/me/privacy", {
      method: "PATCH",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ personalizedHome: false }),
    });
    expect(privRes.status).toBe(200);

    const unpersonalizedRes = await app.request("/api/v1/discover/suggestions?limit=3", {
      headers: authHeaders("sess-1"),
    });
    expect(unpersonalizedRes.status).toBe(200);
    const unpersonalizedJson = (await unpersonalizedRes.json()) as {
      data: { selectedInterestIds: string[] };
    };
    expect(unpersonalizedJson.data.selectedInterestIds).toEqual([]);
  });

  it("handles private review upsert/get, invalid rating 400, and cross-user 404 isolation", async () => {
    const { app } = createHarness();

    const invalidRating = await app.request(`/api/v1/books/${BOOK_1_ID}/review`, {
      method: "PUT",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ rating: 6 }),
    });
    expect(invalidRating.status).toBe(400);

    const putRes = await app.request(`/api/v1/books/${BOOK_1_ID}/review`, {
      method: "PUT",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ rating: 5, note: "Great classic" }),
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as {
      data: { rating: number; note: string; isPrivate: true };
    };
    expect(putJson.data.rating).toBe(5);
    expect(putJson.data.note).toBe("Great classic");
    expect(putJson.data.isPrivate).toBe(true);

    const getRes = await app.request(`/api/v1/books/${BOOK_1_ID}/review`, {
      headers: authHeaders("sess-1"),
    });
    expect(getRes.status).toBe(200);
    expect(((await getRes.json()) as { data: { rating: number } }).data.rating).toBe(5);

    // Cross-user isolation
    const otherUserRes = await app.request(`/api/v1/books/${BOOK_1_ID}/review`, {
      headers: authHeaders("sess-2"),
    });
    expect(otherUserRes.status).toBe(404);
  });

  it("downloads a valid export ZIP with sanitized CSV/HTML/MD and manifest", async () => {
    const { app } = createHarness();

    const res = await app.request("/api/v1/users/me/export", {
      method: "POST",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("application/zip");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");
    expect(res.headers.get("x-export-job-id")).toBeTruthy();

    const zipBytes = new Uint8Array(await res.arrayBuffer());
    const entries = unzipSync(zipBytes);
    expect(entries["manifest.json"]).toBeDefined();
    expect(entries["books.json"]).toBeDefined();
    expect(entries["reading-activity.csv"]).toBeDefined();
    expect(entries["notes/annotations.md"]).toBeDefined();
    expect(entries["notes/annotations.html"]).toBeDefined();

    const manifest = JSON.parse(strFromU8(entries["manifest.json"] as Uint8Array)) as {
      excludesCommercialBinaries: boolean;
    };
    expect(manifest.excludesCommercialBinaries).toBe(true);

    const csv = strFromU8(entries["reading-activity.csv"] as Uint8Array);
    expect(csv).toContain("'=SUM(1,2)");

    const html = strFromU8(entries["notes/annotations.html"] as Uint8Array);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");

    const listRes = await app.request("/api/v1/users/me/export", {
      headers: authHeaders("sess-1"),
    });
    expect(listRes.status).toBe(200);
    expect(listRes.headers.get("cache-control")).toBe("private, no-store");
    expect(listRes.headers.get("pragma")).toBe("no-cache");
    expect(listRes.headers.get("vary")).toContain("Cookie");
    const listJson = (await listRes.json()) as { data: { jobs: Array<{ state: string }> } };
    expect(listJson.data.jobs).toHaveLength(1);
    expect(listJson.data.jobs[0]?.state).toBe("completed");
  });

  it("handles deletion confirmation, drive_revoke failure, token-only resume, and managed Drive flag", async () => {
    const { app, executedSteps } = createHarness({ failDriveRevokeOnce: true });

    // Before any deletion is initiated, status returns 200 with job: null (never 404).
    const initialStatusRes = await app.request("/api/v1/users/me/deletion", {
      method: "GET",
      headers: { Cookie: "lector_session=sess-1" },
    });
    expect(initialStatusRes.status).toBe(200);
    const initialStatusJson = (await initialStatusRes.json()) as {
      data: { job: unknown; backupRetentionDisclosure: string; localCleanupInstructions: string[] };
    };
    expect(initialStatusJson.data.job).toBeNull();
    expect(initialStatusJson.data.backupRetentionDisclosure.length).toBeGreaterThan(0);

    const badConfirm = await app.request("/api/v1/users/me", {
      method: "DELETE",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({ confirmAccountDeletion: false }),
    });
    expect(badConfirm.status).toBe(400);

    const startRes = await app.request("/api/v1/users/me", {
      method: "DELETE",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({
        confirmAccountDeletion: true,
        confirmDeleteManagedDriveFiles: false,
      }),
    });
    expect(startRes.status).toBe(200);
    const startText = await startRes.text();
    expect(startText).not.toContain("resumeTokenHash");

    const startJson = JSON.parse(startText) as {
      data: {
        job: { state: string; steps: Array<{ name: string; status: string }> };
        deletionResumeToken: string;
        backupRetentionDisclosure: string;
        localCleanupInstructions: string[];
      };
    };
    expect(startJson.data.job.state).toBe("failed");
    expect(startJson.data.job.steps.find((s) => s.name === "drive_revoke")?.status).toBe("failed");
    expect(startJson.data.job.steps.find((s) => s.name === "drive_managed_files")?.status).toBe(
      "skipped",
    );
    expect(startJson.data.deletionResumeToken.length).toBeGreaterThan(10);

    // Resume using ONLY X-Deletion-Resume-Token (NO session cookie!)
    const resumeRes = await app.request("/api/v1/users/me/deletion/resume", {
      method: "POST",
      headers: {
        "X-Deletion-Resume-Token": startJson.data.deletionResumeToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(resumeRes.status).toBe(200);
    const resumeText = await resumeRes.text();
    expect(resumeText).not.toContain("resumeTokenHash");
    const resumeJson = JSON.parse(resumeText) as { data: { job: { state: string } } };
    expect(resumeJson.data.job.state).toBe("completed");
    expect(executedSteps.some((s) => s.step === "drive_managed_files")).toBe(false);

    // With confirmDeleteManagedDriveFiles: true, step executes
    const second = createHarness({ failDriveRevokeOnce: false });
    const startManaged = await second.app.request("/api/v1/users/me", {
      method: "DELETE",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({
        confirmAccountDeletion: true,
        confirmDeleteManagedDriveFiles: true,
      }),
    });
    expect(startManaged.status).toBe(200);
    expect(second.executedSteps.some((s) => s.step === "drive_managed_files")).toBe(true);
  });

  it("supports privacy GET/PATCH round-trip", async () => {
    const { app } = createHarness();

    const getBefore = await app.request("/api/v1/users/me/privacy", {
      headers: authHeaders("sess-1"),
    });
    expect(getBefore.status).toBe(200);
    expect(getBefore.headers.get("cache-control")).toBe("private, no-store");
    expect(getBefore.headers.get("pragma")).toBe("no-cache");
    expect(getBefore.headers.get("vary")).toContain("Cookie");
    const beforeJson = (await getBefore.json()) as {
      data: { personalizedHome: boolean; includeAiHistoryInExport: boolean };
    };
    expect(beforeJson.data.personalizedHome).toBe(true);
    expect(beforeJson.data.includeAiHistoryInExport).toBe(false);

    const patchRes = await app.request("/api/v1/users/me/privacy", {
      method: "PATCH",
      headers: authHeaders("sess-1"),
      body: JSON.stringify({
        personalizedHome: false,
        includeAiHistoryInExport: true,
        minimalDiagnosticsOnly: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("cache-control")).toBe("private, no-store");
    expect(patchRes.headers.get("pragma")).toBe("no-cache");
    expect(patchRes.headers.get("vary")).toContain("Cookie");
    const afterJson = (await patchRes.json()) as {
      data: {
        personalizedHome: boolean;
        includeAiHistoryInExport: boolean;
        minimalDiagnosticsOnly: boolean;
      };
    };
    expect(afterJson.data.personalizedHome).toBe(false);
    expect(afterJson.data.includeAiHistoryInExport).toBe(true);
    expect(afterJson.data.minimalDiagnosticsOnly).toBe(true);
  });
});
