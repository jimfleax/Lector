import type {
  SessionRepository,
  SessionTokenService,
  UserRepository,
} from "@lector/application";
import { ReadingQuoteEnvelopeSchema } from "@lector/contracts";
import type { SessionRecord, UserRecord } from "@lector/domain";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import type { ReadingQuoteService } from "./discovery/reading-quote-service.js";
import { getSessionCookieName } from "./security/index.js";

const WEB_ORIGIN = "http://localhost:5173";
const NOW = new Date("2026-12-31T05:00:00.000Z");

const fakeTokenService: SessionTokenService = {
  generateRawToken: () => "tok-default",
  hashToken: (raw) => `hash:${raw}`,
};

function createQuoteHarness() {
  const user: UserRecord = {
    publicId: "user-1",
    status: "active",
    interests: [],
    preferences: {},
    schemaVersion: 1,
    createdAt: NOW,
    updatedAt: NOW,
  };
  const session: SessionRecord = {
    publicId: "sess-rec-1",
    userId: "user-1",
    tokenHash: "hash:valid-sess",
    platform: "web",
    sessionVersion: 1,
    issuedAt: NOW,
    lastUsedAt: NOW,
    expiresAt: new Date(NOW.getTime() + 60 * 60 * 1000),
  };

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

  const getQuote = vi.fn<ReadingQuoteService["getQuote"]>(async () => ({
    quote: "A room without books is like a body without a soul.",
    author: "Marcus Tullius Cicero",
    categories: ["books"],
    source: "fallback",
    dateKey: "2026-12-31",
    cachedAt: NOW.toISOString(),
  }));

  const app = createApp({
    config: {
      nodeEnv: "test",
      webOrigin: WEB_ORIGIN,
      isSecureCookies: false,
    },
    userRepo,
    sessionRepo,
    tokenService: fakeTokenService,
    readingQuoteService: { getQuote },
    clock: { now: () => NOW },
    rateLimiter: null,
  });

  return { app, getQuote };
}

describe("discovery-routes /api/v1/discover/quote refresh guard (C2A-03)", () => {
  it("ignores ?refresh=true for unauthenticated requests and returns public cache headers", async () => {
    const { app, getQuote } = createQuoteHarness();

    const res = await app.request("/api/v1/discover/quote?refresh=true");
    expect(res.status).toBe(200);
    expect(ReadingQuoteEnvelopeSchema.parse(await res.json()).data.author).toBe(
      "Marcus Tullius Cicero",
    );
    expect(getQuote).toHaveBeenCalledWith({ refresh: false });
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
    );
  });

  it("ignores ?refresh=true when session cookie is invalid", async () => {
    const { app, getQuote } = createQuoteHarness();
    const sessionCookie = getSessionCookieName(false);

    const res = await app.request("/api/v1/discover/quote?refresh=true", {
      headers: { Cookie: `${sessionCookie}=invalid-token` },
    });
    expect(res.status).toBe(200);
    expect(getQuote).toHaveBeenCalledWith({ refresh: false });
    expect(res.headers.get("cache-control")).toBe(
      "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400",
    );
  });

  it("allows ?refresh=true for authenticated sessions with private, no-store and Vary: Cookie", async () => {
    const { app, getQuote } = createQuoteHarness();
    const sessionCookie = getSessionCookieName(false);

    const res = await app.request("/api/v1/discover/quote?refresh=true", {
      headers: { Cookie: `${sessionCookie}=valid-sess` },
    });
    expect(res.status).toBe(200);
    expect(getQuote).toHaveBeenCalledWith({ refresh: true });
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("pragma")).toBe("no-cache");
    expect(res.headers.get("vary")).toContain("Cookie");
  });
});
