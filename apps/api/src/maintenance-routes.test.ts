import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "./app.js";
import {
  DEFAULT_TOMBSTONE_PURGE_LIMIT,
  DEFAULT_TOMBSTONE_RETENTION_MS,
  MAINTENANCE_PURGE_TOMBSTONES_PATH,
  type MaintenancePurgeTombstonesResult,
} from "./maintenance-routes.js";

const FIXED_NOW = new Date("2026-12-31T03:00:00.000Z");

const SAMPLE_RESULT: MaintenancePurgeTombstonesResult = {
  books: {
    purgedBooks: 2,
    purgedPreferences: 2,
    purgedMemberships: 3,
    purgedProgress: 2,
    purgedAnnotations: 5,
    purgedVocabularyEntries: 1,
    purgedReadingSessions: 4,
    purgedReviews: 1,
  },
  collections: {
    purgedCollections: 1,
    purgedMemberships: 2,
  },
};

function makeClock(now = FIXED_NOW) {
  return { now: () => now };
}

describe("maintenance routes (/api/v1/internal/maintenance/purge-tombstones)", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
    vi.restoreAllMocks();
  });

  it("fails closed with 503 and no-store when CRON_SECRET is unset or empty", async () => {
    delete process.env.CRON_SECRET;
    const purgeTombstones = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const app = createApp({ clock: makeClock(), purgeTombstones, rateLimiter: null });

    const resUnset = await app.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
      method: "POST",
      headers: { Authorization: "Bearer anything" },
    });
    expect(resUnset.status).toBe(503);
    expect(resUnset.headers.get("cache-control")).toBe("private, no-store");
    expect(purgeTombstones).not.toHaveBeenCalled();

    process.env.CRON_SECRET = "env-secret";
    const appEmptyOverride = createApp({
      clock: makeClock(),
      cronSecret: "   ",
      purgeTombstones,
      rateLimiter: null,
    });
    const resEmpty = await appEmptyOverride.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
      method: "GET",
      headers: { Authorization: "Bearer env-secret" },
    });
    expect(resEmpty.status).toBe(503);
    expect(resEmpty.headers.get("cache-control")).toBe("private, no-store");
    expect(purgeTombstones).not.toHaveBeenCalled();
  });

  it("returns 401 and no-store for missing, malformed, or wrong bearer tokens", async () => {
    const purgeTombstones = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const app = createApp({
      clock: makeClock(),
      cronSecret: "super-secret-cron-token",
      purgeTombstones,
      rateLimiter: null,
    });

    for (const authHeader of [
      undefined,
      "Basic c3VwZXI6c2VjcmV0",
      "Bearer ",
      "Bearer short",
      "Bearer super-secret-cron-token-extra",
      "Bearer wrong-secret-token-value",
    ]) {
      const headers = new Headers();
      if (authHeader !== undefined) {
        headers.set("Authorization", authHeader);
      }
      const res = await app.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
        method: "POST",
        headers,
      });
      expect(res.status).toBe(401);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("UNAUTHENTICATED");
    }

    expect(purgeTombstones).not.toHaveBeenCalled();
  });

  it("returns 503 and no-store when purgeTombstones handler is unconfigured", async () => {
    const app = createApp({
      clock: makeClock(),
      cronSecret: "super-secret-cron-token",
      rateLimiter: null,
    });

    const res = await app.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
      method: "GET",
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("CONFIG_UNAVAILABLE");
  });

  it("executes purge on POST and GET with valid bearer token and returns counts with no-store", async () => {
    const purgeTombstones = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const app = createApp({
      clock: makeClock(),
      cronSecret: "super-secret-cron-token",
      purgeTombstones,
      rateLimiter: null,
    });

    const expectedOlderThan = new Date(FIXED_NOW.getTime() - DEFAULT_TOMBSTONE_RETENTION_MS);

    const getRes = await app.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
      method: "GET",
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("private, no-store");
    const getBody = (await getRes.json()) as {
      data: {
        olderThan: string;
        limit: number;
        books: MaintenancePurgeTombstonesResult["books"];
        collections: MaintenancePurgeTombstonesResult["collections"];
      };
      meta: { requestId: string };
    };
    expect(getBody.data).toEqual({
      olderThan: expectedOlderThan.toISOString(),
      limit: DEFAULT_TOMBSTONE_PURGE_LIMIT,
      books: SAMPLE_RESULT.books,
      collections: SAMPLE_RESULT.collections,
    });
    expect(typeof getBody.meta.requestId).toBe("string");

    const customOlderThan = "2026-09-01T00:00:00.000Z";
    const postRes = await app.request(
      `${MAINTENANCE_PURGE_TOMBSTONES_PATH}?limit=25&olderThan=${encodeURIComponent(customOlderThan)}`,
      {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-cron-token" },
      },
    );
    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("cache-control")).toBe("private, no-store");

    expect(purgeTombstones).toHaveBeenNthCalledWith(1, {
      olderThan: expectedOlderThan,
      limit: DEFAULT_TOMBSTONE_PURGE_LIMIT,
    });
    expect(purgeTombstones).toHaveBeenNthCalledWith(2, {
      olderThan: new Date(customOlderThan),
      limit: 25,
    });
  });

  it("reads CRON_SECRET from process.env when deps.cronSecret is omitted", async () => {
    process.env.CRON_SECRET = "from-process-env";
    const purgeTombstones = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const app = createApp({ clock: makeClock(), purgeTombstones, rateLimiter: null });

    const res = await app.request(MAINTENANCE_PURGE_TOMBSTONES_PATH, {
      method: "GET",
      headers: { Authorization: "Bearer from-process-env" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(purgeTombstones).toHaveBeenCalledTimes(1);
  });

  it("rejects future olderThan timestamps and out-of-range limits with 400", async () => {
    const purgeTombstones = vi.fn().mockResolvedValue(SAMPLE_RESULT);
    const app = createApp({
      clock: makeClock(),
      cronSecret: "super-secret-cron-token",
      purgeTombstones,
      rateLimiter: null,
    });

    const futureRes = await app.request(
      `${MAINTENANCE_PURGE_TOMBSTONES_PATH}?olderThan=2027-01-01T00:00:00.000Z`,
      {
        method: "POST",
        headers: { Authorization: "Bearer super-secret-cron-token" },
      },
    );
    expect(futureRes.status).toBe(400);
    expect(futureRes.headers.get("cache-control")).toBe("private, no-store");

    const badLimitRes = await app.request(`${MAINTENANCE_PURGE_TOMBSTONES_PATH}?limit=999`, {
      method: "POST",
      headers: { Authorization: "Bearer super-secret-cron-token" },
    });
    expect(badLimitRes.status).toBe(400);
    expect(purgeTombstones).not.toHaveBeenCalled();
  });
});
