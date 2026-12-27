import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT_WITH_PICKER = 4178;
const TEST_WEB_ORIGIN_WITH_PICKER = `http://127.0.0.1:${TEST_WEB_PORT_WITH_PICKER}`;
const TEST_WEB_PORT_NO_PICKER = 4179;
const TEST_WEB_ORIGIN_NO_PICKER = `http://127.0.0.1:${TEST_WEB_PORT_NO_PICKER}`;

const TEST_GOOGLE_CLIENT_ID = "e2e-phase5-client-id.apps.googleusercontent.com";
const TEST_PICKER_API_KEY = "e2e-phase5-picker-api-key";
const TEST_CSRF_TOKEN = "e2e-phase5-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const PICKED_BOOK_ID = "55555555-5555-4555-8555-555555555551";
const MANAGED_BOOK_ID = "55555555-5555-4555-8555-555555555552";
const PICKED_DRIVE_FILE_ID = "drive-picked-file-001";
const MANAGED_DRIVE_FILE_ID = "drive-managed-file-002";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const ISO_NOW = "2026-12-27T10:00:00.000Z";
const CORPUS_TXT_PATH = path.resolve(process.cwd(), "fixtures/corpus/txt-utf8-basic.txt");
const TXT_FIXTURE_BYTES = readFileSync(CORPUS_TXT_PATH);
const TXT_FIXTURE_SHA256 = createHash("sha256").update(TXT_FIXTURE_BYTES).digest("hex");

const FORBIDDEN_TOKEN_KEYS = [
  "refresh_token",
  "access_token",
  "refreshToken",
  "accessToken",
  "tokenCiphertext",
] as const;

interface MockBook {
  publicId: string;
  title: string;
  authors: string[];
  format: "epub" | "pdf" | "txt" | "html";
  originalFileName?: string;
  contentFingerprint?: string;
  sources: Array<{
    kind: "google_drive" | "web_upload";
    driveFileId?: string;
    isLectorManaged?: boolean;
    importedAt: string;
  }>;
  status: "reading" | "want_to_read";
  createdAt: string;
  updatedAt: string;
}

function buildUserProfile(options: {
  adultAttestedAt: string | null;
  policyVersion: string | null;
}) {
  return {
    id: ACCOUNT_ID,
    status: "active",
    displayName: "Asha Reader",
    email: "asha@example.com",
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

function buildConnectedDriveStatus(overrides: Record<string, unknown> = {}) {
  return {
    status: "connected",
    provider: "google_drive",
    scopes: [DRIVE_SCOPE],
    hasRequiredScope: true,
    folderId: "drive-root-folder-1",
    booksFolderId: "drive-books-folder-1",
    connectedAt: ISO_NOW,
    lastUsedAt: ISO_NOW,
    revocationPending: false,
    revocationAttempts: 0,
    ...overrides,
  };
}

function buildPickedBook(overrides: Partial<MockBook> = {}): MockBook {
  return {
    publicId: PICKED_BOOK_ID,
    title: "Synthetic Text Fixture",
    authors: ["Lector Corpus"],
    format: "txt",
    originalFileName: "txt-utf8-basic.txt",
    contentFingerprint: TXT_FIXTURE_SHA256,
    sources: [
      {
        kind: "google_drive",
        driveFileId: PICKED_DRIVE_FILE_ID,
        isLectorManaged: false,
        importedAt: ISO_NOW,
      },
    ],
    status: "want_to_read",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
  };
}

function buildManagedBook(overrides: Partial<MockBook> = {}): MockBook {
  return {
    publicId: MANAGED_BOOK_ID,
    title: "Managed Cloud Book",
    authors: ["Lector Corpus"],
    format: "txt",
    originalFileName: "managed-book.txt",
    contentFingerprint: TXT_FIXTURE_SHA256,
    sources: [
      {
        kind: "google_drive",
        driveFileId: MANAGED_DRIVE_FILE_ID,
        isLectorManaged: true,
        importedAt: ISO_NOW,
      },
    ],
    status: "reading",
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
    ...overrides,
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

function spawnWebServer(port: number, extraEnv: Record<string, string | undefined>): ChildProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    VITE_GOOGLE_CLIENT_ID: TEST_GOOGLE_CLIENT_ID,
    VITE_AUTO_LOAD_SESSION: "false",
  };
  delete env.VITE_GOOGLE_PICKER_API_KEY;
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value === undefined) {
      delete env[key];
    } else {
      env[key] = value;
    }
  }
  return spawn(
    "pnpm",
    [
      "--filter",
      "@lector/web",
      "exec",
      "vite",
      "--port",
      String(port),
      "--strictPort",
      "--host",
      "127.0.0.1",
    ],
    { env, stdio: "ignore" },
  );
}

async function stopWebServer(server: ChildProcess | undefined): Promise<void> {
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      server.once("exit", () => resolve());
      setTimeout(() => {
        if (server.exitCode === null) {
          server.kill("SIGKILL");
        }
        resolve();
      }, 3000);
    });
  }
}

function assertNoTokenLeakString(value: string, label: string): void {
  for (const key of FORBIDDEN_TOKEN_KEYS) {
    expect(value, `${label} must not contain ${key}`).not.toContain(key);
  }
  expect(value, `${label} must not contain Google access token prefix`).not.toContain("ya29.");
  expect(value, `${label} must not contain Google refresh token prefix`).not.toContain("1//");
}

async function assertNoClientTokenLeaks(page: Page): Promise<void> {
  const snapshot = await page.evaluate(() => {
    const localEntries: Record<string, string | null> = {};
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k !== null) localEntries[k] = window.localStorage.getItem(k);
    }
    const sessionEntries: Record<string, string | null> = {};
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k !== null) sessionEntries[k] = window.sessionStorage.getItem(k);
    }
    return {
      localStorage: JSON.stringify(localEntries),
      sessionStorage: JSON.stringify(sessionEntries),
      domText: document.documentElement.innerHTML,
    };
  });

  assertNoTokenLeakString(snapshot.localStorage, "localStorage");
  assertNoTokenLeakString(snapshot.sessionStorage, "sessionStorage");
  assertNoTokenLeakString(snapshot.domText, "DOM");
}

async function readBinaryMeta(
  page: Page,
  accountId: string,
): Promise<Array<{ publicId: string; status: string; sizeBytes?: number }>> {
  return page.evaluate(async (acctId) => {
    const dbName = `lector_v1_${encodeURIComponent(acctId)}`;
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 2);
      req.onupgradeneeded = () => {
        const d = req.result;
        if (!d.objectStoreNames.contains("entities")) {
          d.createObjectStore("entities", { keyPath: ["entityType", "entityPublicId"] });
        }
        if (!d.objectStoreNames.contains("outbox")) {
          d.createObjectStore("outbox", { keyPath: "operationId" });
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
    const rows = await new Promise<Array<{ publicId: string; status: string; sizeBytes?: number }>>(
      (resolve, reject) => {
        const tx = db.transaction("binary_meta", "readonly");
        const req = tx.objectStore("binary_meta").getAll();
        req.onsuccess = () =>
          resolve(
            (req.result as Array<{ publicId: string; status: string; sizeBytes?: number }>) ?? [],
          );
        req.onerror = () => reject(req.error);
      },
    );
    db.close();
    return rows;
  }, accountId);
}

async function setupBaseMockRoutes(
  page: Page,
  options: {
    getBooks: () => MockBook[];
    driveResponses?: string[];
    requestedDriveUrls?: string[];
  },
): Promise<void> {
  if (options.requestedDriveUrls) {
    page.on("request", (req) => {
      const url = req.url();
      if (url.includes("/integrations/google-drive") || url.includes("googleapis.com/drive")) {
        options.requestedDriveUrls?.push(`${req.method()} ${url}`);
      }
    });
  }

  if (options.driveResponses) {
    page.on("response", async (res) => {
      const url = res.url();
      if (!url.includes("/integrations/google-drive")) return;
      const contentType = res.headers()["content-type"] ?? "";
      if (!contentType.includes("application/json")) return;
      try {
        const text = await res.text();
        options.driveResponses?.push(text);
      } catch {
        // Ignore aborted responses.
      }
    });
  }

  await page.route("https://accounts.google.com/gsi/client", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        window.google = {
          ...(window.google || {}),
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
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          authenticated: true,
          user: buildUserProfile({ adultAttestedAt: null, policyVersion: null }),
          session: {
            sessionId: TEST_SESSION_ID,
            platform: "web",
            issuedAt: ISO_NOW,
            expiresAt: "2027-01-03T10:00:00.000Z",
          },
          csrfToken: TEST_CSRF_TOKEN,
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/auth/logout", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { revoked: true }, meta: { requestId: TEST_REQUEST_ID } }),
    });
  });

  await page.route("**/api/v1/users/me", async (route) => {
    const patchBody = route.request().postDataJSON() as Record<string, unknown>;
    const policyVersion =
      typeof patchBody.acceptAlphaPolicyVersion === "string"
        ? patchBody.acceptAlphaPolicyVersion
        : "alpha-v1";
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: buildUserProfile({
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
        data: options.getBooks(),
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/books/*/progress", async (route) => {
    const match = route
      .request()
      .url()
      .match(/\/api\/v1\/books\/([^/]+)\/progress/);
    const bookId = decodeURIComponent(match?.[1] ?? PICKED_BOOK_ID);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          bookId,
          format: "txt",
          progress: 0,
          revision: 0,
          lastReadAt: ISO_NOW,
          updatedAt: ISO_NOW,
        },
        meta: { requestId: TEST_REQUEST_ID },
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
      body: JSON.stringify({ data: [], meta: { requestId: TEST_REQUEST_ID, nextCursor: null } }),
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

async function mockGooglePickerScript(page: Page): Promise<void> {
  await page.route("https://apis.google.com/js/api.js", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      body: `
        window.gapi = {
          load(api, callback) {
            if (api === "picker") {
              window.google = window.google || {};
              window.google.picker = {
                Action: { PICKED: "picked", CANCEL: "cancel" },
                DocsView: class DocsView {
                  setMimeTypes() { return this; }
                },
                PickerBuilder: class PickerBuilder {
                  constructor() { this._cb = null; }
                  addView() { return this; }
                  setDeveloperKey() { return this; }
                  setOAuthToken() { return this; }
                  setCallback(cb) { this._cb = cb; return this; }
                  build() {
                    const cb = this._cb;
                    return {
                      setVisible(visible) {
                        if (visible && cb) {
                          cb({
                            action: "picked",
                            docs: [{
                              id: ${JSON.stringify(PICKED_DRIVE_FILE_ID)},
                              name: "txt-utf8-basic.txt",
                              mimeType: "text/plain",
                              sizeBytes: ${TXT_FIXTURE_BYTES.byteLength}
                            }]
                          });
                        }
                      }
                    };
                  }
                }
              };
            }
            callback();
          }
        };
      `,
    });
  });
}

async function signInAndOpenDriveTab(
  page: Page,
  origin: string,
  options: { refreshLibrary?: boolean } = {},
): Promise<void> {
  await page.goto(origin);
  await page
    .getByTestId("google-signin-button-container")
    .getByRole("button", { name: "Sign in with Google" })
    .click();
  await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await page.getByRole("checkbox", { name: /18\+/i }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
  if (options.refreshLibrary) {
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(page.getByRole("region", { name: "Library" })).toBeVisible();
  }
  await page.getByRole("button", { name: "Drive", exact: true }).click();
  await expect(page.getByRole("region", { name: "Google Drive", exact: true })).toBeVisible();
}

test.describe("Phase 5 Google Drive E2E (Picker configured)", () => {
  let devServer: ChildProcess | undefined;

  test.beforeAll(async () => {
    devServer = spawnWebServer(TEST_WEB_PORT_WITH_PICKER, {
      VITE_GOOGLE_PICKER_API_KEY: TEST_PICKER_API_KEY,
    });
    await waitForServer(TEST_WEB_ORIGIN_WITH_PICKER);
  });

  test.afterAll(async () => {
    await stopWebServer(devServer);
  });

  test("Exit 1 & 3: drive.file disclosure, Skip, Picker import without Drive listing, and zero token leaks", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const driveResponses: string[] = [];
    const requestedDriveUrls: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    let books: MockBook[] = [];
    let importPayload: Record<string, unknown> | null = null;

    await setupBaseMockRoutes(page, {
      getBooks: () => books,
      driveResponses,
      requestedDriveUrls,
    });
    await mockGooglePickerScript(page);

    await page.route("**/api/v1/integrations/google-drive/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: buildConnectedDriveStatus(),
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.route("**/api/v1/integrations/google-drive/imports", async (route) => {
      importPayload = route.request().postDataJSON() as Record<string, unknown>;
      const imported = buildPickedBook();
      books = [imported];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: imported,
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await signInAndOpenDriveTab(page, TEST_WEB_ORIGIN_WITH_PICKER);

    // Connect step discloses drive.file only and supports Skip
    const connectStep = page.getByRole("region", { name: "Connect Google Drive" });
    await expect(connectStep).toBeVisible();
    await expect(connectStep).toContainText("drive.file");
    await expect(connectStep).toContainText("never scans unrelated Drive files");
    await connectStep.getByRole("button", { name: "Skip for now" }).click();
    await expect(page.getByRole("button", { name: "Library" })).toHaveAttribute(
      "aria-current",
      "page",
    );

    // Return to Drive tab, load connected status, and import via Picker
    await page.getByRole("button", { name: "Drive", exact: true }).click();
    await page.getByRole("button", { name: "Refresh status" }).click();
    const drivePanel = page.getByRole("region", { name: "Google Drive", exact: true });
    await expect(drivePanel).toContainText("connected");
    await expect(drivePanel).toContainText(DRIVE_SCOPE);

    const pickerBtn = drivePanel.getByRole("button", { name: "Open Google Picker" });
    await expect(pickerBtn).toBeEnabled();
    await pickerBtn.click();

    await expect(drivePanel).toContainText("Synthetic Text Fixture");
    expect(importPayload).toMatchObject({
      driveFileId: PICKED_DRIVE_FILE_ID,
      fileName: "txt-utf8-basic.txt",
      mimeType: "text/plain",
      sizeBytes: TXT_FIXTURE_BYTES.byteLength,
    });

    // Zero unrelated Drive listing endpoints called
    for (const reqSummary of requestedDriveUrls) {
      expect(reqSummary).not.toContain("googleapis.com/drive");
      expect(reqSummary).not.toMatch(/\/files(\?|$)/);
    }

    // Zero refresh/access tokens in responses, storage, or DOM
    expect(driveResponses.length).toBeGreaterThanOrEqual(2);
    for (const body of driveResponses) {
      assertNoTokenLeakString(body, "Drive JSON response");
    }
    await assertNoClientTokenLeaks(page);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 2 & 3: verified binary download marks book offline; corrupt download does not", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const driveResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const validBook = buildPickedBook();
    let serveCorrupt = true;
    const corruptBytes = Buffer.from("corrupted payload bytes that fail sha256 verification");

    await setupBaseMockRoutes(page, {
      getBooks: () => [validBook],
      driveResponses,
    });

    await page.route("**/api/v1/integrations/google-drive/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: buildConnectedDriveStatus(),
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.route(
      `**/api/v1/integrations/google-drive/books/${PICKED_BOOK_ID}/download-ticket`,
      async (route) => {
        const expectedSizeBytes = serveCorrupt
          ? corruptBytes.byteLength
          : TXT_FIXTURE_BYTES.byteLength;
        const ticket = serveCorrupt ? "ticket-corrupt-1" : "ticket-valid-2";
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              ticket,
              downloadPath: `/api/v1/integrations/google-drive/downloads/${ticket}`,
              expiresAt: "2026-12-27T10:05:00.000Z",
              bookId: PICKED_BOOK_ID,
              driveFileId: PICKED_DRIVE_FILE_ID,
              expectedSizeBytes,
              contentType: "text/plain",
            },
            meta: { requestId: TEST_REQUEST_ID },
          }),
        });
      },
    );

    await page.route("**/api/v1/integrations/google-drive/downloads/*", async (route) => {
      const payload = serveCorrupt ? corruptBytes : TXT_FIXTURE_BYTES;
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "text/plain",
          "Content-Length": String(payload.byteLength),
        },
        body: payload,
      });
    });

    await signInAndOpenDriveTab(page, TEST_WEB_ORIGIN_WITH_PICKER, { refreshLibrary: true });
    await page.getByRole("button", { name: "Refresh status" }).click();

    const drivePanel = page.getByRole("region", { name: "Google Drive", exact: true });
    await expect(drivePanel).toContainText("Synthetic Text Fixture");

    // 1. Corrupt download must fail verification and NOT mark book offline
    await drivePanel.getByRole("button", { name: "Download to offline" }).click();
    await expect(drivePanel.getByRole("alert")).toContainText(
      "Downloaded file failed verification",
    );
    const metaAfterCorrupt = await readBinaryMeta(page, ACCOUNT_ID);
    const downloadedAfterCorrupt = metaAfterCorrupt.find(
      (m) => m.publicId === PICKED_BOOK_ID && m.status === "downloaded",
    );
    expect(downloadedAfterCorrupt).toBeUndefined();

    // 2. Valid download passes SHA-256 verification and saves to offline storage
    serveCorrupt = false;
    await drivePanel.getByRole("button", { name: "Download to offline" }).click();
    await expect
      .poll(async () => {
        const meta = await readBinaryMeta(page, ACCOUNT_ID);
        return meta.find((m) => m.publicId === PICKED_BOOK_ID)?.status ?? null;
      })
      .toBe("downloaded");

    // Zero refresh/access tokens in responses, storage, or DOM
    for (const body of driveResponses) {
      assertNoTokenLeakString(body, "Drive JSON response");
    }
    await assertNoClientTokenLeaks(page);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("Exit 3 & 4: delete confirmation for managed file only, revocation_pending disables actions & retry revocation", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const driveResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    const pickedBook = buildPickedBook();
    const managedBook = buildManagedBook();
    let deleteRequestBody: Record<string, unknown> | null = null;
    let deletedFileId: string | null = null;
    let disconnectCalled = false;
    let retryRevokeCalled = false;

    await setupBaseMockRoutes(page, {
      getBooks: () => [pickedBook, managedBook],
      driveResponses,
    });

    await page.route("**/api/v1/integrations/google-drive/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: buildConnectedDriveStatus(),
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.route("**/api/v1/integrations/google-drive/files/*", async (route) => {
      deletedFileId = decodeURIComponent(route.request().url().split("/files/")[1] ?? "");
      deleteRequestBody = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            driveFileId: deletedFileId,
            deleted: true,
            isLectorManaged: true,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.route("**/api/v1/integrations/google-drive/connection", async (route) => {
      disconnectCalled = true;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            status: "revocation_pending",
            remoteRevoked: false,
            credentialsDeleted: true,
            revocationPending: true,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.route(
      "**/api/v1/integrations/google-drive/connection/retry-revoke",
      async (route) => {
        retryRevokeCalled = true;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            data: {
              status: "disconnected",
              remoteRevoked: true,
              credentialsDeleted: true,
              revocationPending: false,
            },
            meta: { requestId: TEST_REQUEST_ID },
          }),
        });
      },
    );

    await signInAndOpenDriveTab(page, TEST_WEB_ORIGIN_WITH_PICKER, { refreshLibrary: true });
    await page.getByRole("button", { name: "Refresh status" }).click();

    const drivePanel = page.getByRole("region", { name: "Google Drive", exact: true });
    await expect(drivePanel).toContainText("Synthetic Text Fixture");
    await expect(drivePanel).toContainText("Managed Cloud Book");

    // Non-managed book has NO delete button; only Lector-managed book has one
    await expect(drivePanel.getByRole("button", { name: "Delete Drive file" })).toHaveCount(1);

    // Explicit confirmation checkbox gates DELETE call
    await drivePanel.getByRole("button", { name: "Delete Drive file" }).click();
    const confirmGroup = drivePanel.getByRole("group", {
      name: "Confirm deletion of Managed Cloud Book",
    });
    const confirmBtn = confirmGroup.getByRole("button", { name: "Confirm delete" });
    await expect(confirmBtn).toBeDisabled();
    await confirmGroup
      .getByRole("checkbox", { name: "I confirm deleting this Lector-managed Drive file" })
      .check();
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    await expect(confirmGroup).toBeHidden();
    expect(deletedFileId).toBe(MANAGED_DRIVE_FILE_ID);
    expect(deleteRequestBody).toEqual({ confirmed: true });

    // Disconnect returning revocation_pending disables actions & shows Retry revocation
    await drivePanel.getByRole("button", { name: "Disconnect" }).click();
    expect(disconnectCalled).toBe(true);

    await expect(drivePanel).toContainText("revocation_pending");
    await expect(drivePanel).toContainText("remote revocation is pending");
    await expect(drivePanel.getByRole("button", { name: "Ensure Lector folder" })).toBeDisabled();
    await expect(drivePanel.getByRole("button", { name: "Open Google Picker" })).toBeDisabled();
    await expect(drivePanel.getByRole("button", { name: "Delete Drive file" })).toBeDisabled();

    const retryBtn = drivePanel.getByRole("button", { name: "Retry revocation" });
    await expect(retryBtn).toBeVisible();
    await retryBtn.click();
    expect(retryRevokeCalled).toBe(true);

    await expect(drivePanel).toContainText("disconnected");
    await expect(retryBtn).toBeHidden();

    // Zero refresh/access tokens in responses, storage, or DOM
    for (const body of driveResponses) {
      assertNoTokenLeakString(body, "Drive JSON response");
    }
    await assertNoClientTokenLeaks(page);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
});

test.describe("Phase 5 Google Drive E2E (Picker API key unset)", () => {
  let devServer: ChildProcess | undefined;

  test.beforeAll(async () => {
    devServer = spawnWebServer(TEST_WEB_PORT_NO_PICKER, {
      VITE_GOOGLE_PICKER_API_KEY: undefined,
    });
    await waitForServer(TEST_WEB_ORIGIN_NO_PICKER);
  });

  test.afterAll(async () => {
    await stopWebServer(devServer);
  });

  test("Exit 1 negative: Picker is disabled cleanly when VITE_GOOGLE_PICKER_API_KEY is unset", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await setupBaseMockRoutes(page, { getBooks: () => [] });
    await page.route("**/api/v1/integrations/google-drive/status", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: buildConnectedDriveStatus(),
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await signInAndOpenDriveTab(page, TEST_WEB_ORIGIN_NO_PICKER);
    await page.getByRole("button", { name: "Refresh status" }).click();

    const drivePanel = page.getByRole("region", { name: "Google Drive", exact: true });
    await expect(drivePanel).toContainText("connected");
    await expect(drivePanel.getByRole("button", { name: "Open Google Picker" })).toBeDisabled();
    await expect(drivePanel).toContainText(
      "Google Picker is disabled because VITE_GOOGLE_PICKER_API_KEY is not configured.",
    );

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
});
