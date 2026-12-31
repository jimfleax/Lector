import type {
  AccountDeletionExecutorPort,
  BookRepository,
  DeletionJobRepository,
  DeletionTokenPort,
  ExportDataSourcePort,
  ExportJobRepository,
  ReviewRepository,
  SessionRepository,
  SessionTokenService,
  UserRepository,
} from "@lector/application";
import type { DeletionJobRecord, SessionRecord, UserRecord } from "@lector/domain";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { getCsrfCookieName, getSessionCookieName } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const NOW = new Date("2026-12-28T12:00:00.000Z");

const fakeTokenService: SessionTokenService = {
  generateRawToken: () => "tok-default",
  hashToken: (raw) => `hash:${raw}`,
};

function createDeletionHarness(userStatus: UserRecord["status"] = "active") {
  const user: UserRecord = {
    publicId: "user-1",
    status: userStatus,
    interests: [],
    preferences: {},
    schemaVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const session: SessionRecord = {
    publicId: "sess-rec-1",
    userId: "user-1",
    tokenHash: "hash:sess-1",
    platform: "web",
    sessionVersion: 1,
    issuedAt: NOW,
    lastUsedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
  };
  const jobs = new Map<string, DeletionJobRecord>();

  const userRepo: UserRepository = {
    async findByPublicId(id) {
      return id === user.publicId ? user : null;
    },
    async create(u) {
      return u;
    },
    async update() {
      return null;
    },
  };

  const sessionRepo: SessionRepository = {
    async create(s) {
      return s;
    },
    async findByTokenHash(hash) {
      return hash === session.tokenHash ? session : null;
    },
    async findByPublicId() {
      return null;
    },
    async touchLastUsed() {},
    async revoke() {
      return false;
    },
    async revokeAllForUser() {
      return 0;
    },
  };

  const deletionJobRepo: DeletionJobRepository = {
    async create(job) {
      jobs.set(job.publicId, job);
      return job;
    },
    async findLatestByAccount(accountId) {
      return [...jobs.values()].find((j) => j.accountId === accountId) ?? null;
    },
    async findByPublicId(publicId) {
      return jobs.get(publicId) ?? null;
    },
    async findByResumeTokenHash(hash) {
      return [...jobs.values()].find((j) => j.resumeTokenHash === hash) ?? null;
    },
    async update(job) {
      jobs.set(job.publicId, job);
      return job;
    },
  };

  const deletionExecutor: AccountDeletionExecutorPort = {
    async setUserDeleting() {},
    async runStep() {},
  };

  const deletionTokenPort: DeletionTokenPort = {
    generateToken: () => "del-resume-token-1234567890",
    hashToken: (raw) => `delhash:${raw}`,
  };

  const bookRepo: BookRepository = {
    async create() {
      throw new Error("unused");
    },
    async findByPublicId() {
      return null;
    },
    async listByOwner() {
      return { items: [], nextCursor: null };
    },
    async update() {
      return null;
    },
    async delete() {
      return false;
    },
  };

  const reviewRepo: ReviewRepository = {
    async findByOwnerAndBook() {
      return null;
    },
    async upsert() {
      throw new Error("unused");
    },
    async listByOwner() {
      return [];
    },
  };

  const exportJobRepo: ExportJobRepository = {
    async create() {
      throw new Error("unused");
    },
    async update() {
      throw new Error("unused");
    },
    async findByOwnerAndPublicId() {
      return null;
    },
    async listByOwner() {
      return [];
    },
  };

  const exportDataSource: ExportDataSourcePort = {
    async loadUserExportData() {
      throw new Error("unused");
    },
  };

  return createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      isSecureCookies: false,
    },
    userRepo,
    sessionRepo,
    bookRepo,
    reviewRepo,
    exportJobRepo,
    exportDataSource,
    tokenService: fakeTokenService,
    deletionJobRepo,
    deletionExecutor,
    deletionTokenPort,
    clock: { now: () => NOW },
    rateLimiter: null,
  });
}

describe("deletion-routes resumeToken hardening", () => {
  it("does not allow empty or whitespace resumeToken to bypass CSRF checks", async () => {
    const app = createDeletionHarness("active");
    const sessionCookie = getSessionCookieName(false);
    const csrfCookie = getCsrfCookieName(false);

    for (const badToken of ["", "        "]) {
      const res = await app.request("/api/v1/users/me/deletion/resume", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: WEB_ORIGIN,
          Cookie: `${sessionCookie}=sess-1; ${csrfCookie}=csrf-123`,
        },
        body: JSON.stringify({ resumeToken: badToken }),
      });
      expect(res.status).toBe(400);
    }

    const noTokenRes = await app.request("/api/v1/users/me/deletion/resume", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: `${sessionCookie}=sess-1; ${csrfCookie}=csrf-123`,
      },
      body: JSON.stringify({}),
    });
    expect(noTokenRes.status).toBe(403);
    const body = (await noTokenRes.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CSRF_REJECTED");
  });

  it("rejects whitespace-only X-Deletion-Resume-Token header cleanly with 401", async () => {
    const app = createDeletionHarness();

    const res = await app.request("/api/v1/users/me/deletion/resume", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Deletion-Resume-Token": "   ",
      },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");
  });

  it("sets private, no-store, Pragma, and Vary: Cookie on DELETE /api/v1/users/me", async () => {
    const app = createDeletionHarness("active");
    const sessionCookie = getSessionCookieName(false);
    const csrfCookie = getCsrfCookieName(false);

    const res = await app.request("/api/v1/users/me", {
      method: "DELETE",
      headers: {
        "Content-Type": "application/json",
        Origin: WEB_ORIGIN,
        Cookie: `${sessionCookie}=sess-1; ${csrfCookie}=csrf-123`,
        "X-CSRF-Token": "csrf-123",
      },
      body: JSON.stringify({
        confirmAccountDeletion: true,
        confirmDeleteManagedDriveFiles: false,
      }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");
    const setCookies = res.headers.getSetCookie?.() ?? [res.headers.get("set-cookie") ?? ""];
    expect(
      setCookies.some((c) => c.startsWith(`${sessionCookie}=;`) && c.includes("Max-Age=0")),
    ).toBe(true);
    expect(setCookies.some((c) => c.startsWith(`${csrfCookie}=;`) && c.includes("Max-Age=0"))).toBe(
      true,
    );
  });
});
