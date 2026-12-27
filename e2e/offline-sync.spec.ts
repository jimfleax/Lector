import { type ChildProcess, spawn } from "node:child_process";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4177;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-phase4-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-phase4-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const TEST_BOOK_ID = "44444444-4444-4444-8444-444444444444";
const CORPUS_DIR = path.resolve(process.cwd(), "fixtures/corpus");
const ISO_NOW = "2026-12-27T10:00:00.000Z";

interface TestAccount {
  id: string;
  displayName: string;
  email: string;
}

const ACCOUNT_A: TestAccount = {
  id: ACCOUNT_A_ID,
  displayName: "Asha Reader",
  email: "asha@example.com",
};

const ACCOUNT_B: TestAccount = {
  id: ACCOUNT_B_ID,
  displayName: "Vikram Reader",
  email: "vikram@example.com",
};

interface SeedOutboxOpInput {
  operationId: string;
  entityType: "annotation" | "vocabulary_entry" | "reading_progress" | "book_metadata";
  entityPublicId: string;
  operationType: "create" | "update" | "delete" | "checkpoint";
  baseRevision?: number | null;
  payload: Record<string, unknown>;
  createdAt?: string;
}

interface SeedBinaryMetaInput {
  publicId: string;
  status: "downloaded" | "downloading" | "partial" | "evicted" | "missing" | "failed";
  sizeBytes?: number;
  expectedBytes?: number;
  contentType?: string;
  updatedAt?: string;
}

interface MockConflict {
  conflictId: string;
  entityType: string;
  entityPublicId: string;
  deviceId: string;
  baseRevision: number | null;
  serverRevision: number;
  serverSnapshot: Record<string, unknown>;
  clientPayload: Record<string, unknown>;
  status: "open" | "resolved";
  createdAt: string;
}

interface IdbSnapshot {
  outbox: Array<{
    operationId: string;
    entityType: string;
    entityPublicId: string;
    operationType: string;
    status: string;
    retryCount: number;
    payload: Record<string, unknown>;
  }>;
  entities: Array<{
    entityType: string;
    entityPublicId: string;
    payload: Record<string, unknown>;
    revision?: number;
    updatedAt: string;
  }>;
  binaryMeta: Array<{
    publicId: string;
    status: string;
    sizeBytes?: number;
    updatedAt: string;
  }>;
  cursor: string | null;
}

function buildUserProfile(
  account: TestAccount,
  options: { adultAttestedAt: string | null; policyVersion: string | null },
) {
  return {
    id: account.id,
    status: "active",
    displayName: account.displayName,
    email: account.email,
    interests: [],
    preferences: { theme: "system" },
    eligibility: {
      adultAttestedAt: options.adultAttestedAt,
      alphaPolicyVersion: options.policyVersion,
    },
    onboardingComplete: options.adultAttestedAt !== null,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
}

function buildSessionEnvelope(user: ReturnType<typeof buildUserProfile>) {
  return {
    data: {
      authenticated: true,
      user,
      session: {
        sessionId: TEST_SESSION_ID,
        platform: "web",
        issuedAt: ISO_NOW,
        expiresAt: "2027-01-03T10:00:00.000Z",
      },
      csrfToken: TEST_CSRF_TOKEN,
    },
    meta: { requestId: TEST_REQUEST_ID },
  };
}

async function waitForServer(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for web server at ${url}`);
}

async function seedIdbOutboxOp(
  page: Page,
  accountId: string,
  op: SeedOutboxOpInput,
): Promise<void> {
  await page.evaluate(
    async ({ acctId, input, isoNow }) => {
      const dbName = `lector_v1_${encodeURIComponent(acctId)}`;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, 2);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains("entities")) {
            const entities = d.createObjectStore("entities", {
              keyPath: ["entityType", "entityPublicId"],
            });
            entities.createIndex("by_entityType", "entityType", { unique: false });
            entities.createIndex("by_updatedAt", "updatedAt", { unique: false });
            entities.createIndex("by_entity_updatedAt", ["entityType", "updatedAt"], {
              unique: false,
            });
          }
          if (!d.objectStoreNames.contains("outbox")) {
            const outbox = d.createObjectStore("outbox", { keyPath: "operationId" });
            outbox.createIndex("by_status", "status", { unique: false });
            outbox.createIndex("by_sequence", "sequence", { unique: true });
            outbox.createIndex("by_status_sequence", ["status", "sequence"], { unique: false });
            outbox.createIndex("by_entityPublicId", "entityPublicId", { unique: false });
          }
          if (!d.objectStoreNames.contains("sync_meta")) {
            d.createObjectStore("sync_meta", { keyPath: "key" });
          }
          if (!d.objectStoreNames.contains("binary_meta")) {
            const bm = d.createObjectStore("binary_meta", { keyPath: "publicId" });
            bm.createIndex("by_status", "status", { unique: false });
          }
          if (!d.objectStoreNames.contains("ai_cache")) {
            const ac = d.createObjectStore("ai_cache", { keyPath: "cacheKey" });
            ac.createIndex("by_expiresAt", "expiresAt", { unique: false });
            ac.createIndex("by_task", "task", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const tx = db.transaction(["entities", "outbox", "sync_meta"], "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });

      const metaStore = tx.objectStore("sync_meta");
      const getVal = <T>(store: IDBObjectStore, key: IDBValidKey) =>
        new Promise<T | undefined>((resolve, reject) => {
          const r = store.get(key);
          r.onsuccess = () => resolve(r.result as T | undefined);
          r.onerror = () => reject(r.error);
        });

      const seqRow = await getVal<{ key: string; value: number }>(metaStore, "lastSequence");
      const devRow = await getVal<{ key: string; value: string }>(metaStore, "deviceId");
      const nextSeq = (typeof seqRow?.value === "number" ? seqRow.value : 0) + 1;
      const deviceId =
        typeof devRow?.value === "string" && devRow.value.length > 0
          ? devRow.value
          : "device-a-e2e";
      const createdAt = input.createdAt ?? isoNow;

      tx.objectStore("entities").put({
        entityType: input.entityType,
        entityPublicId: input.entityPublicId,
        payload: input.payload,
        updatedAt: createdAt,
        ...(input.baseRevision != null ? { revision: input.baseRevision } : {}),
      });
      tx.objectStore("outbox").add({
        operationId: input.operationId,
        deviceId,
        sequence: nextSeq,
        entityType: input.entityType,
        entityPublicId: input.entityPublicId,
        operationType: input.operationType,
        ...(input.baseRevision !== undefined ? { baseRevision: input.baseRevision } : {}),
        payload: input.payload,
        createdAt,
        status: "pending",
        retryCount: 0,
      });
      metaStore.put({ key: "lastSequence", value: nextSeq });
      metaStore.put({ key: "deviceId", value: deviceId });
      metaStore.put({ key: "schemaVersion", value: 1 });

      await done;
      db.close();
    },
    { acctId: accountId, input: op, isoNow: ISO_NOW },
  );
}

async function seedIdbBinaryMeta(
  page: Page,
  accountId: string,
  record: SeedBinaryMetaInput,
): Promise<void> {
  await page.evaluate(
    async ({ acctId, input, isoNow }) => {
      const dbName = `lector_v1_${encodeURIComponent(acctId)}`;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const req = indexedDB.open(dbName, 2);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains("entities")) {
            const entities = d.createObjectStore("entities", {
              keyPath: ["entityType", "entityPublicId"],
            });
            entities.createIndex("by_entityType", "entityType", { unique: false });
            entities.createIndex("by_updatedAt", "updatedAt", { unique: false });
            entities.createIndex("by_entity_updatedAt", ["entityType", "updatedAt"], {
              unique: false,
            });
          }
          if (!d.objectStoreNames.contains("outbox")) {
            const outbox = d.createObjectStore("outbox", { keyPath: "operationId" });
            outbox.createIndex("by_status", "status", { unique: false });
            outbox.createIndex("by_sequence", "sequence", { unique: true });
            outbox.createIndex("by_status_sequence", ["status", "sequence"], { unique: false });
            outbox.createIndex("by_entityPublicId", "entityPublicId", { unique: false });
          }
          if (!d.objectStoreNames.contains("sync_meta")) {
            d.createObjectStore("sync_meta", { keyPath: "key" });
          }
          if (!d.objectStoreNames.contains("binary_meta")) {
            const bm = d.createObjectStore("binary_meta", { keyPath: "publicId" });
            bm.createIndex("by_status", "status", { unique: false });
          }
          if (!d.objectStoreNames.contains("ai_cache")) {
            const ac = d.createObjectStore("ai_cache", { keyPath: "cacheKey" });
            ac.createIndex("by_expiresAt", "expiresAt", { unique: false });
            ac.createIndex("by_task", "task", { unique: false });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });

      const tx = db.transaction("binary_meta", "readwrite");
      const done = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      tx.objectStore("binary_meta").put({
        ...input,
        updatedAt: input.updatedAt ?? isoNow,
      });
      await done;
      db.close();
    },
    { acctId: accountId, input: record, isoNow: ISO_NOW },
  );
}

async function readIdbState(page: Page, accountId: string): Promise<IdbSnapshot> {
  return page.evaluate(async (acctId) => {
    const dbName = `lector_v1_${encodeURIComponent(acctId)}`;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("entities")) {
          const entities = d.createObjectStore("entities", {
            keyPath: ["entityType", "entityPublicId"],
          });
          entities.createIndex("by_entityType", "entityType", { unique: false });
          entities.createIndex("by_updatedAt", "updatedAt", { unique: false });
          entities.createIndex("by_entity_updatedAt", ["entityType", "updatedAt"], {
            unique: false,
          });
        }
        if (!d.objectStoreNames.contains("outbox")) {
          const outbox = d.createObjectStore("outbox", { keyPath: "operationId" });
          outbox.createIndex("by_status", "status", { unique: false });
          outbox.createIndex("by_sequence", "sequence", { unique: true });
          outbox.createIndex("by_status_sequence", ["status", "sequence"], { unique: false });
          outbox.createIndex("by_entityPublicId", "entityPublicId", { unique: false });
        }
        if (!d.objectStoreNames.contains("sync_meta")) {
          d.createObjectStore("sync_meta", { keyPath: "key" });
        }
        if (!d.objectStoreNames.contains("binary_meta")) {
          const bm = d.createObjectStore("binary_meta", { keyPath: "publicId" });
          bm.createIndex("by_status", "status", { unique: false });
        }
        if (!d.objectStoreNames.contains("ai_cache")) {
          const ac = d.createObjectStore("ai_cache", { keyPath: "cacheKey" });
          ac.createIndex("by_expiresAt", "expiresAt", { unique: false });
          ac.createIndex("by_task", "task", { unique: false });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });

    const getAll = <T>(storeName: string) =>
      new Promise<T[]>((resolve, reject) => {
        const tx = db.transaction(storeName, "readonly");
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve((req.result as T[]) ?? []);
        req.onerror = () => reject(req.error);
      });

    const [outbox, entities, binaryMeta, metaRows] = await Promise.all([
      getAll<IdbSnapshot["outbox"][number]>("outbox"),
      getAll<IdbSnapshot["entities"][number]>("entities"),
      getAll<IdbSnapshot["binaryMeta"][number]>("binary_meta"),
      getAll<{ key: string; value: unknown }>("sync_meta"),
    ]);
    db.close();

    const cursorRow = metaRows.find((r) => r.key === "cursor");
    return {
      outbox,
      entities,
      binaryMeta,
      cursor: typeof cursorRow?.value === "string" ? cursorRow.value : null,
    };
  }, accountId);
}

async function setupBaseMockRoutes(
  page: Page,
  options: {
    getCurrentAccount: () => TestAccount;
    books?: Array<{
      publicId: string;
      title: string;
      authors: string[];
      format: "epub" | "pdf" | "txt" | "html";
      sources: Array<{ kind: "web_upload"; importedAt: string }>;
      status: "reading" | "want_to_read";
      createdAt: string;
      updatedAt: string;
    }>;
    annotations?: Array<Record<string, unknown>>;
    onLogout?: () => void;
  },
): Promise<void> {
  await page.route("https://accounts.google.com/gsi/client", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        window.google = {
          accounts: {
            id: {
              _cb: null,
              initialize(cfg) { this._cb = cfg.callback; },
              renderButton(parent) {
                const btn = document.createElement("button");
                btn.type = "button";
                btn.textContent = "Sign in with Google";
                btn.addEventListener("click", () => {
                  if (this._cb) this._cb({ credential: "fake-e2e-google-id-token" });
                });
                parent.appendChild(btn);
              },
              prompt(listener) {
                if (listener) {
                  listener({
                    isNotDisplayed: () => true,
                    isSkippedMoment: () => false,
                    isDismissedMoment: () => false,
                  });
                }
              }
            }
          }
        };
      `,
    });
  });

  await page.route("**/api/v1/auth/google", async (route) => {
    const account = options.getCurrentAccount();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        buildSessionEnvelope(
          buildUserProfile(account, { adultAttestedAt: null, policyVersion: null }),
        ),
      ),
    });
  });

  await page.route("**/api/v1/auth/logout", async (route) => {
    options.onLogout?.();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { revoked: true }, meta: { requestId: TEST_REQUEST_ID } }),
    });
  });

  await page.route("**/api/v1/users/me", async (route) => {
    const account = options.getCurrentAccount();
    const patchBody = route.request().postDataJSON() as Record<string, unknown>;
    const policyVersion =
      typeof patchBody.acceptAlphaPolicyVersion === "string"
        ? patchBody.acceptAlphaPolicyVersion
        : "alpha-v1";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: buildUserProfile(account, {
          adultAttestedAt: "2026-12-27T10:01:00.000Z",
          policyVersion,
        }),
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/books*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: options.books ?? [],
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/collections*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], meta: { requestId: TEST_REQUEST_ID, nextCursor: null } }),
    });
  });

  await page.route("**/api/v1/annotations*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: options.annotations ?? [],
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/vocabulary*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: [], meta: { requestId: TEST_REQUEST_ID, nextCursor: null } }),
    });
  });

  await page.route("**/api/v1/reading-activity*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          summary: {
            totalDurationMs: 0,
            totalSessions: 0,
            totalPagesRead: 0,
            totalProgressDelta: 0,
            activeDays: 0,
            currentStreakDays: 0,
            dailyBuckets: [],
            goalProgress: {},
          },
          sessions: [],
        },
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/reading-goals*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: { timezone: "UTC", updatedAt: ISO_NOW, revision: 0 },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });
}

async function signInAndAttest(page: Page): Promise<void> {
  await page.goto(TEST_WEB_ORIGIN);
  await page
    .getByTestId("google-signin-button-container")
    .getByRole("button", { name: "Sign in with Google" })
    .click();
  await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await page.getByRole("checkbox", { name: /18\+/i }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

test.describe("Phase 4 offline storage, sync protocol, conflicts, and safety gates", () => {
  let devServer: ChildProcess | undefined;

  test.beforeAll(async () => {
    devServer = spawn(
      "pnpm",
      [
        "--filter",
        "@lector/web",
        "exec",
        "vite",
        "--port",
        String(TEST_WEB_PORT),
        "--strictPort",
        "--host",
        "127.0.0.1",
      ],
      {
        env: {
          ...process.env,
          VITE_GOOGLE_CLIENT_ID: TEST_GOOGLE_CLIENT_ID,
          VITE_AUTO_LOAD_SESSION: "false",
        },
        stdio: "ignore",
      },
    );
    await waitForServer(TEST_WEB_ORIGIN);
  });

  test.afterAll(async () => {
    if (devServer && devServer.exitCode === null) {
      devServer.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        devServer?.once("exit", () => resolve());
        setTimeout(() => {
          if (devServer && devServer.exitCode === null) {
            devServer.kill("SIGKILL");
          }
          resolve();
        }, 3000);
      });
    }
  });

  test("Exit 1: offline note survives reload and syncs on reconnect", async ({ page, context }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const pushedOpIds: string[] = [];
    const serverNotes: Array<Record<string, unknown>> = [];

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/sync/push", async (route) => {
      const body = route.request().postDataJSON() as {
        operations: Array<{ operationId: string; payload: Record<string, unknown> }>;
      };
      const results = body.operations.map((op) => {
        pushedOpIds.push(op.operationId);
        serverNotes.push(op.payload);
        return {
          operationId: op.operationId,
          status: "applied",
          serverRevision: 1,
          conflictId: null,
          reason: null,
        };
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { results, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/pull*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { items: [], nextCursor: "cur-1", hasMore: false, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/conflicts*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [],
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
    });

    await signInAndAttest(page);

    const offlineOpId = "90000000-0000-4000-8000-000000000001";
    const annotationId = "91000000-0000-4000-8000-000000000001";
    await context.setOffline(true);
    await seedIdbOutboxOp(page, ACCOUNT_A_ID, {
      operationId: offlineOpId,
      entityType: "annotation",
      entityPublicId: annotationId,
      operationType: "create",
      payload: {
        bookId: TEST_BOOK_ID,
        type: "note",
        note: "Offline reading note survives reload",
      },
    });
    await context.setOffline(false);

    // Force reload and re-authenticate
    await signInAndAttest(page);

    const beforeSync = await readIdbState(page, ACCOUNT_A_ID);
    expect(beforeSync.outbox).toHaveLength(1);
    expect(beforeSync.outbox[0]?.operationId).toBe(offlineOpId);
    expect(beforeSync.outbox[0]?.status).toBe("pending");

    // Reconnect and sync
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByRole("region", { name: "Sync status" })).toContainText("Last synced:");
    await expect(page.getByRole("region", { name: "Sync status" })).toContainText("Last synced:");

    expect(pushedOpIds).toEqual([offlineOpId]);
    expect(serverNotes).toHaveLength(1);

    const afterSync = await readIdbState(page, ACCOUNT_A_ID);
    expect(afterSync.outbox[0]?.status).toBe("acknowledged");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 2: retry after lost ack reuses operationId and does not duplicate", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const appliedOpIds = new Set<string>();
    const receivedOpIds: string[] = [];
    const serverRecords: Array<{ operationId: string; note: string }> = [];
    let pushAttempt = 0;

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/sync/push", async (route) => {
      pushAttempt += 1;
      const body = route.request().postDataJSON() as {
        operations: Array<{ operationId: string; payload: { note?: string } }>;
      };

      const results = body.operations.map((op) => {
        receivedOpIds.push(op.operationId);
        if (appliedOpIds.has(op.operationId)) {
          return {
            operationId: op.operationId,
            status: "duplicate",
            serverRevision: 1,
            conflictId: null,
            reason: null,
          };
        }
        appliedOpIds.add(op.operationId);
        serverRecords.push({ operationId: op.operationId, note: op.payload.note ?? "" });
        return {
          operationId: op.operationId,
          status: "applied",
          serverRevision: 1,
          conflictId: null,
          reason: null,
        };
      });

      if (pushAttempt === 1) {
        // Simulate server committing the op before response is lost in transit.
        await route.abort("failed");
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { results, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/pull*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { items: [], nextCursor: "cur-2", hasMore: false, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/conflicts*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [],
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
    });

    await signInAndAttest(page);

    const opId = "90000000-0000-4000-8000-000000000002";
    await seedIdbOutboxOp(page, ACCOUNT_A_ID, {
      operationId: opId,
      entityType: "annotation",
      entityPublicId: "91000000-0000-4000-8000-000000000002",
      operationType: "create",
      payload: {
        bookId: TEST_BOOK_ID,
        type: "note",
        note: "Single record after lost ack",
      },
    });

    // First push drops ack after server applied op
    await page.getByRole("button", { name: "Sync now" }).click();
    const syncBar = page.getByRole("region", { name: "Sync status" });
    await expect(syncBar).toContainText("1 pending");
    await expect(syncBar).toContainText("Sync error");

    const midState = await readIdbState(page, ACCOUNT_A_ID);
    expect(midState.outbox[0]?.operationId).toBe(opId);
    expect(midState.outbox[0]?.status).toBe("pending");
    expect(serverRecords).toHaveLength(1);

    // Advance backoff window (nextRetryAt) to now so retry executes immediately without sleeping.
    await page.evaluate(
      async ({ acctId, targetOpId }) => {
        const dbName = `lector_v1_${encodeURIComponent(acctId)}`;
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open(dbName);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        const tx = db.transaction("outbox", "readwrite");
        const done = new Promise<void>((resolve, reject) => {
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        });
        const store = tx.objectStore("outbox");
        const existing = await new Promise<Record<string, unknown>>((resolve, reject) => {
          const r = store.get(targetOpId);
          r.onsuccess = () => resolve(r.result as Record<string, unknown>);
          r.onerror = () => reject(r.error);
        });
        store.put({
          ...existing,
          nextRetryAt: new Date(Date.now() - 1000).toISOString(),
        });
        await done;
        db.close();
      },
      { acctId: ACCOUNT_A_ID, targetOpId: opId },
    );

    // Retry reuses exact operationId, server returns "duplicate", zero duplicates created
    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(syncBar).toContainText("Up to date");
    await expect(syncBar).not.toContainText("1 pending");
    await expect(syncBar).toContainText("Last synced:");

    expect(receivedOpIds).toEqual([opId, opId]);
    expect(serverRecords).toHaveLength(1);

    const finalState = await readIdbState(page, ACCOUNT_A_ID);
    expect(finalState.outbox[0]?.status).toBe("acknowledged");

    const unexpectedConsoleErrors = consoleErrors.filter((msg) => !msg.includes("net::ERR_FAILED"));
    expect(unexpectedConsoleErrors, "expected 0 unexpected console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 3: multi-device independent annotations merge cleanly", async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const deviceAAnnotationId = "91000000-0000-4000-8000-000000000031";
    const deviceBAnnotationId = "91000000-0000-4000-8000-000000000032";

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/sync/push", async (route) => {
      const body = route.request().postDataJSON() as {
        operations: Array<{ operationId: string }>;
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            results: body.operations.map((op) => ({
              operationId: op.operationId,
              status: "applied",
              serverRevision: 1,
              conflictId: null,
              reason: null,
            })),
            serverTime: ISO_NOW,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/pull*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            items: [
              {
                entityType: "annotation",
                entityPublicId: deviceBAnnotationId,
                operationType: "create",
                revision: 1,
                updatedAt: ISO_NOW,
                data: {
                  bookId: TEST_BOOK_ID,
                  type: "note",
                  note: "Device B independent annotation",
                },
              },
            ],
            nextCursor: "cur-merged-1",
            hasMore: false,
            serverTime: ISO_NOW,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/conflicts*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [],
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
    });

    await signInAndAttest(page);
    await seedIdbOutboxOp(page, ACCOUNT_A_ID, {
      operationId: "90000000-0000-4000-8000-000000000003",
      entityType: "annotation",
      entityPublicId: deviceAAnnotationId,
      operationType: "create",
      payload: {
        bookId: TEST_BOOK_ID,
        type: "note",
        note: "Device A independent annotation",
      },
    });

    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(page.getByRole("region", { name: "Sync status" })).toContainText("Last synced:");

    const state = await readIdbState(page, ACCOUNT_A_ID);
    const ids = state.entities
      .filter((e) => e.entityType === "annotation")
      .map((e) => e.entityPublicId);
    expect(ids).toContain(deviceAAnnotationId);
    expect(ids).toContain(deviceBAnnotationId);
    expect(state.cursor).toBe("cur-merged-1");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 4: same-note conflict preserves both versions and resolves via manual merge", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const conflictId = "92000000-0000-4000-8000-000000000004";
    const entityId = "91000000-0000-4000-8000-000000000004";
    const opId = "90000000-0000-4000-8000-000000000004";

    let openConflicts: MockConflict[] = [];
    let resolvedPayload: Record<string, unknown> | null = null;

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/sync/push", async (route) => {
      openConflicts = [
        {
          conflictId,
          entityType: "annotation",
          entityPublicId: entityId,
          deviceId: "device-a-e2e",
          baseRevision: 1,
          serverRevision: 2,
          serverSnapshot: { note: "Server version of the note" },
          clientPayload: { note: "This device version of the note" },
          status: "open",
          createdAt: ISO_NOW,
        },
      ];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            results: [
              {
                operationId: opId,
                status: "conflict",
                serverRevision: 2,
                conflictId,
                reason: "revision_mismatch",
              },
            ],
            serverTime: ISO_NOW,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/pull*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { items: [], nextCursor: "cur-4", hasMore: false, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route(`**/api/v1/sync/conflicts/${conflictId}/resolve`, async (route) => {
      resolvedPayload = route.request().postDataJSON() as Record<string, unknown>;
      const resolved = {
        ...openConflicts[0],
        status: "resolved" as const,
        resolvedAt: ISO_NOW,
        resolution: "manual_merge" as const,
      };
      openConflicts = [];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: resolved, meta: { requestId: TEST_REQUEST_ID } }),
      });
    });
    await page.route("**/api/v1/sync/conflicts*", async (route) => {
      if (route.request().url().endsWith("/resolve")) {
        await route.fallback();
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: openConflicts,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
    });

    await signInAndAttest(page);
    await seedIdbOutboxOp(page, ACCOUNT_A_ID, {
      operationId: opId,
      entityType: "annotation",
      entityPublicId: entityId,
      operationType: "update",
      baseRevision: 1,
      payload: { note: "This device version of the note" },
    });

    await page.getByRole("button", { name: "Sync now" }).click();

    const conflictPanel = page.getByRole("region", { name: "Sync conflicts" });
    await expect(conflictPanel).toBeVisible();
    await expect(conflictPanel.getByRole("region", { name: "Server version" })).toContainText(
      "Server version of the note",
    );
    await expect(conflictPanel.getByRole("region", { name: "This device" })).toContainText(
      "This device version of the note",
    );

    const mergeBox = page.locator(`#merge-${conflictId}`);
    await mergeBox.fill("Merged: Server + Device note");
    await conflictPanel.getByRole("button", { name: "Save merged text" }).click();

    await expect(conflictPanel).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Sync status" })).toContainText("Up to date");

    expect(resolvedPayload).toEqual({
      choice: "manual_merge",
      expectedServerRevision: 2,
      mergedPayload: { note: "Merged: Server + Device note" },
    });

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 5: storage eviction shows Evicted badge and Re-select file while metadata persists", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await setupBaseMockRoutes(page, {
      getCurrentAccount: () => ACCOUNT_A,
      books: [
        {
          publicId: TEST_BOOK_ID,
          title: "Evicted Test Book",
          authors: ["Asha Author"],
          format: "txt",
          sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
          status: "reading",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
        },
      ],
      annotations: [
        {
          publicId: "91000000-0000-4000-8000-000000000055",
          bookId: TEST_BOOK_ID,
          type: "note",
          note: "Preserved metadata note after eviction",
          location: { kind: "txt", offset: 0, startOffset: 0, endOffset: 5 },
          color: "none",
          anchorState: "resolved",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          revision: 1,
          schemaVersion: 1,
        },
      ],
    });

    await signInAndAttest(page);
    await seedIdbBinaryMeta(page, ACCOUNT_A_ID, {
      publicId: TEST_BOOK_ID,
      status: "evicted",
      sizeBytes: 2048,
      contentType: "text/plain",
    });

    // Reload library so book title resolves in OfflineStoragePanel
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(
      page.locator('ul[aria-label="Books"] li', { hasText: "Evicted Test Book" }),
    ).toBeVisible();

    // Open Activity tab where OfflineStoragePanel is rendered
    const nav = page.getByRole("navigation", { name: "Primary" });
    await nav.getByRole("button", { name: "Activity" }).click();

    const storagePanel = page.getByRole("region", { name: "Offline storage" });
    await expect(storagePanel).toBeVisible();
    await expect(storagePanel).toContainText("Evicted Test Book");
    await expect(storagePanel).toContainText("Evicted");
    await expect(storagePanel).toContainText("Re-select file");

    // Verify note metadata remains intact
    await nav.getByRole("button", { name: "Annotations" }).click();
    const review = page.getByRole("region", { name: "Annotations review" });
    await review.getByRole("button", { name: "Refresh" }).click();
    await expect(review).toContainText("Preserved metadata note after eviction");

    // Re-select local file restores status to Cached
    await nav.getByRole("button", { name: "Activity" }).click();
    await storagePanel
      .locator('input[type="file"]')
      .setInputFiles(path.join(CORPUS_DIR, "txt-utf8-basic.txt"));
    await expect(storagePanel).toContainText("Cached");

    const idb = await readIdbState(page, ACCOUNT_A_ID);
    const meta = idb.binaryMeta.find((m) => m.publicId === TEST_BOOK_ID);
    expect(meta?.status).toBe("downloaded");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Safety gates: 401 pauses sync, LogoutWarningDialog guards pending outbox, and Account B sees zero Account A ops", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    let currentAccount = ACCOUNT_A;
    let logoutCalls = 0;
    const pushedByAccount: Array<{ accountId: string; opCount: number }> = [];

    await setupBaseMockRoutes(page, {
      getCurrentAccount: () => currentAccount,
      onLogout: () => {
        logoutCalls += 1;
      },
    });

    await page.route("**/api/v1/sync/push", async (route) => {
      const body = route.request().postDataJSON() as { operations: unknown[] };
      pushedByAccount.push({ accountId: currentAccount.id, opCount: body.operations.length });
      if (currentAccount.id === ACCOUNT_A_ID) {
        await route.fulfill({
          status: 401,
          contentType: "application/json",
          body: JSON.stringify({
            error: {
              code: "UNAUTHENTICATED",
              message: "Session expired",
              requestId: TEST_REQUEST_ID,
            },
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { results: [], serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/pull*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { items: [], nextCursor: null, hasMore: false, serverTime: ISO_NOW },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });
    await page.route("**/api/v1/sync/conflicts*", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: [],
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
    });

    await signInAndAttest(page);
    await seedIdbOutboxOp(page, ACCOUNT_A_ID, {
      operationId: "90000000-0000-4000-8000-000000000006",
      entityType: "annotation",
      entityPublicId: "91000000-0000-4000-8000-000000000006",
      operationType: "create",
      payload: { bookId: TEST_BOOK_ID, type: "note", note: "Account A unsynced note" },
    });

    // 401 pauses sync and preserves outbox
    await page.getByRole("button", { name: "Sync now" }).click();
    const syncBar = page.getByRole("region", { name: "Sync status" });
    await expect(syncBar.locator("[data-status='auth_expired']")).toContainText("Sign in required");
    await expect(syncBar).toContainText("1 pending");
    await expect(syncBar.getByRole("alert")).toContainText("session expired");

    const accountAAfter401 = await readIdbState(page, ACCOUNT_A_ID);
    expect(accountAAfter401.outbox[0]?.status).toBe("pending");

    // Sign out opens LogoutWarningDialog; Cancel aborts logout
    await page.getByRole("button", { name: "Sign out" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Unsynced changes on this device");
    await expect(dialog).toContainText("1 unsynced change pending");

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    expect(logoutCalls).toBe(0);
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();

    // Confirm sign out proceeds
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Sign out anyway" }).click();
    await expect.poll(() => logoutCalls).toBe(1);
    const signInBtn = page
      .getByTestId("google-signin-button-container")
      .getByRole("button", { name: "Sign in with Google" });
    await expect(signInBtn).toBeVisible();

    // Switch to Account B and verify zero pending ops leaked from Account A
    currentAccount = ACCOUNT_B;
    await signInBtn.click();
    await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
    await page.getByRole("checkbox", { name: /18\+/i }).check();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();

    await page.getByRole("button", { name: "Sync now" }).click();
    await expect(syncBar).toContainText("Up to date");
    await expect(syncBar).not.toContainText("pending");

    const accountBState = await readIdbState(page, ACCOUNT_B_ID);
    expect(accountBState.outbox).toHaveLength(0);

    // Account A's pending op must still be untouched in Account A's DB
    const accountAFinal = await readIdbState(page, ACCOUNT_A_ID);
    expect(accountAFinal.outbox).toHaveLength(1);
    expect(accountAFinal.outbox[0]?.status).toBe("pending");

    // Push under Account B must never have included Account A's op
    const accountBPushes = pushedByAccount.filter((p) => p.accountId === ACCOUNT_B_ID);
    for (const p of accountBPushes) {
      expect(p.opCount).toBe(0);
    }

    const unexpectedConsoleErrors = consoleErrors.filter((msg) => !msg.includes("401"));
    expect(unexpectedConsoleErrors, "expected 0 unexpected console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
});
