import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4175;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-library-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-library-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const TEST_USER_ID = "22222222-2222-4222-8222-222222222222";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const CORPUS_DIR = path.resolve(process.cwd(), "fixtures/corpus");

interface MockBook {
  publicId: string;
  title: string;
  authors: string[];
  format: "epub" | "pdf" | "txt" | "html";
  originalFileName?: string;
  fileSizeBytes?: number;
  contentFingerprint?: string;
  sources: Array<{ kind: "web_upload" | "google_drive" | "desktop_local"; importedAt: string }>;
  status: "want_to_read" | "reading" | "finished" | "archived";
  createdAt: string;
  updatedAt: string;
}

interface MockCollection {
  publicId: string;
  name: string;
  description?: string;
  bookCount: number;
  createdAt: string;
  updatedAt: string;
}

interface MockProgress {
  bookId: string;
  format: "epub" | "pdf" | "txt" | "html";
  progress: number;
  anchor?: Record<string, unknown>;
  revision: number;
  lastReadAt: string;
  updatedAt: string;
}

function buildUserProfile(options: {
  adultAttestedAt: string | null;
  policyVersion: string | null;
}) {
  const now = "2026-01-01T00:00:00.000Z";
  return {
    id: TEST_USER_ID,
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
    createdAt: now,
    updatedAt: now,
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
        issuedAt: "2026-01-01T00:00:00.000Z",
        expiresAt: "2026-01-08T00:00:00.000Z",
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
      if (response.ok) {
        return;
      }
    } catch {
      // Server not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for web server at ${url}`);
}

interface MockApiState {
  books: MockBook[];
  collections: MockCollection[];
  progressByBookId: Map<string, MockProgress>;
  postBookCalls: number;
  externalRequests: string[];
}

async function setupMockApiAndAuth(
  page: Page,
  initial?: {
    books?: MockBook[];
    collections?: MockCollection[];
    progress?: MockProgress[];
  },
): Promise<MockApiState> {
  const state: MockApiState = {
    books: [...(initial?.books ?? [])],
    collections: [...(initial?.collections ?? [])],
    progressByBookId: new Map((initial?.progress ?? []).map((p) => [p.bookId, p])),
    postBookCalls: 0,
    externalRequests: [],
  };

  page.on("request", (req) => {
    const url = req.url();
    if (
      url.startsWith(TEST_WEB_ORIGIN) ||
      url.startsWith("data:") ||
      url.startsWith("blob:") ||
      url === "https://accounts.google.com/gsi/client"
    ) {
      return;
    }
    state.externalRequests.push(url);
  });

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
              prompt() { if (this._cb) this._cb({ credential: "fake-e2e-google-id-token" }); }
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
      body: JSON.stringify(
        buildSessionEnvelope(buildUserProfile({ adultAttestedAt: null, policyVersion: null })),
      ),
    });
  });

  await page.route("**/api/v1/users/me", async (route) => {
    if (route.request().method() !== "PATCH") {
      await route.abort();
      return;
    }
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
          adultAttestedAt: "2026-01-01T00:01:00.000Z",
          policyVersion,
        }),
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/books/*/progress", async (route) => {
    const url = new URL(route.request().url());
    const match = /\/api\/v1\/books\/([^/]+)\/progress$/.exec(url.pathname);
    const bookId = match?.[1] ? decodeURIComponent(match[1]) : "";
    const method = route.request().method();

    if (method === "GET") {
      const existing = state.progressByBookId.get(bookId);
      if (!existing) {
        await route.fulfill({
          status: 204,
          body: "",
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: existing, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    if (method === "PUT") {
      const body = route.request().postDataJSON() as {
        progress: number;
        anchor?: Record<string, unknown>;
      };
      const book = state.books.find((b) => b.publicId === bookId);
      const prev = state.progressByBookId.get(bookId);
      const now = new Date().toISOString();
      const saved: MockProgress = {
        bookId,
        format: book?.format ?? "txt",
        progress: body.progress,
        ...(body.anchor ? { anchor: body.anchor } : {}),
        revision: (prev?.revision ?? 0) + 1,
        lastReadAt: now,
        updatedAt: now,
      };
      state.progressByBookId.set(bookId, saved);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: saved, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    await route.abort();
  });

  await page.route("**/api/v1/books*", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/progress") || url.pathname.endsWith("/preferences")) {
      await route.fallback();
      return;
    }

    const method = route.request().method();
    if (url.pathname === "/api/v1/books" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: state.books,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
      return;
    }

    if (url.pathname === "/api/v1/books" && method === "POST") {
      state.postBookCalls += 1;
      const body = route.request().postDataJSON() as Omit<
        MockBook,
        "publicId" | "createdAt" | "updatedAt"
      > & { publicId?: string };
      const now = new Date().toISOString();
      const created: MockBook = {
        publicId: body.publicId ?? randomUUID(),
        title: body.title,
        authors: body.authors ?? [],
        format: body.format,
        ...(body.originalFileName ? { originalFileName: body.originalFileName } : {}),
        ...(body.fileSizeBytes !== undefined ? { fileSizeBytes: body.fileSizeBytes } : {}),
        ...(body.contentFingerprint ? { contentFingerprint: body.contentFingerprint } : {}),
        sources: body.sources ?? [],
        status: body.status ?? "want_to_read",
        createdAt: now,
        updatedAt: now,
      };
      state.books = [created, ...state.books];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    const bookMatch = /^\/api\/v1\/books\/([^/]+)$/.exec(url.pathname);
    if (bookMatch && method === "DELETE") {
      const bookId = decodeURIComponent(bookMatch[1] ?? "");
      state.books = state.books.filter((b) => b.publicId !== bookId);
      await route.fulfill({ status: 204, body: "" });
      return;
    }

    await route.abort();
  });

  await page.route("**/api/v1/collections*", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (url.pathname === "/api/v1/collections" && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: state.collections,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
      return;
    }

    if (url.pathname === "/api/v1/collections" && method === "POST") {
      const body = route.request().postDataJSON() as { name: string; description?: string };
      const now = new Date().toISOString();
      const created: MockCollection = {
        publicId: randomUUID(),
        name: body.name,
        ...(body.description ? { description: body.description } : {}),
        bookCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      state.collections = [...state.collections, created];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    await route.abort();
  });

  return state;
}

async function signInAndAttest(page: Page): Promise<void> {
  await page.goto(TEST_WEB_ORIGIN);
  await page.getByRole("button", { name: "Sign in with Google" }).click();
  await page
    .getByRole("navigation", { name: "Primary" })
    .getByRole("button", { name: "Library" })
    .click();
  await expect(page.getByRole("region", { name: "Library" })).toBeVisible();
}

test.describe("Phase 2 library, reader formats, reload re-select, and adversarial corpus", () => {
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

  test("creates a collection and imports/opens TXT, HTML (sandboxed), PDF (local worker), and EPUB3", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    const state = await setupMockApiAndAuth(page);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText(/No books yet/i)).toBeVisible();

    await page.locator("#lector-new-collection").fill("Alpha Shelf");
    await page.getByRole("button", { name: "Create collection" }).click();
    await expect(page.getByRole("button", { name: "Alpha Shelf" })).toBeVisible();

    // 1. TXT fixture
    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "txt-utf8-basic.txt"));
    const txtItem = page.locator('ul[aria-label="Books"] li', { hasText: "txt utf8 basic" });
    await expect(txtItem).toBeVisible();
    await txtItem.getByRole("button", { name: "Open" }).click();

    await expect(page.getByTestId("reader-surface")).toContainText(/\S+/);
    await page.getByRole("button", { name: "Display settings" }).click();
    await expect(page.getByLabel("Font size")).toBeVisible();
    await expect(page.getByLabel("Theme", { exact: true })).toBeVisible();
    await expect(page.getByLabel("Zoom")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("navigation", { name: "Table of contents" })).toHaveCount(0);
    await page.getByRole("button", { name: "Back to library" }).click();

    // 2. HTML fixture inside <iframe sandbox="">
    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "html-basic.html"));
    const htmlItem = page.locator('ul[aria-label="Books"] li', { hasText: "html basic" });
    await expect(htmlItem).toBeVisible();
    await htmlItem.getByRole("button", { name: "Open" }).click();

    const htmlIframe = page.locator('[data-testid="reader-surface"] iframe');
    await expect(htmlIframe).toBeAttached();
    const sandboxAttr = await htmlIframe.getAttribute("sandbox");
    expect(sandboxAttr).toBe("");
    await page.getByRole("button", { name: "Back to library" }).click();

    // 3. PDF fixture via local bundled worker (zero external CDN requests)
    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "pdf-text-layer.pdf"));
    const pdfItem = page.locator('ul[aria-label="Books"] li', { hasText: "pdf text layer" });
    await expect(pdfItem).toBeVisible();
    await pdfItem.getByRole("button", { name: "Open" }).click();
    await expect(page.getByTestId("reader-surface")).toBeVisible();
    await expect(page.getByText(/Opening book/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Back to library" }).click();

    // 4. EPUB3 fixture
    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "epub3-reflow-nested-toc.epub"));
    const epubItem = page.locator('ul[aria-label="Books"] li', {
      hasText: "epub3 reflow nested toc",
    });
    await expect(epubItem).toBeVisible();
    await epubItem.getByRole("button", { name: "Open" }).click();
    await expect(page.getByTestId("reader-surface")).toBeVisible();
    await expect(page.getByText(/Opening book/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Back to library" }).click();

    expect(state.postBookCalls).toBe(4);
    expect(state.externalRequests, "expected zero external CDN requests").toEqual([]);
    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("reload/missing-file flow shows Re-select prompt and restores reader after file selection", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    const bookId = "44444444-4444-4444-8444-444444444444";
    const now = "2026-01-01T00:00:00.000Z";
    await setupMockApiAndAuth(page, {
      books: [
        {
          publicId: bookId,
          title: "Saved TXT Book",
          authors: ["Asha Author"],
          format: "txt",
          originalFileName: "txt-utf8-basic.txt",
          sources: [{ kind: "web_upload", importedAt: now }],
          status: "reading",
          createdAt: now,
          updatedAt: now,
        },
      ],
      progress: [
        {
          bookId,
          format: "txt",
          progress: 0.42,
          anchor: { kind: "txt", offset: 12 },
          revision: 1,
          lastReadAt: now,
          updatedAt: now,
        },
      ],
    });

    await signInAndAttest(page);
    await page.getByRole("button", { name: "Refresh" }).click();

    const bookItem = page.locator('ul[aria-label="Books"] li', { hasText: "Saved TXT Book" });
    await expect(bookItem).toBeVisible();
    await expect(bookItem).toContainText(/File needed to open/i);
    await bookItem.getByRole("button", { name: "Open" }).click();

    const reselectSection = page.getByRole("region", { name: "Re-select local book file" });
    await expect(reselectSection).toBeVisible();
    await expect(reselectSection).toContainText(/Re-select the local/i);

    await page
      .locator("#lector-reselect-file")
      .setInputFiles(path.join(CORPUS_DIR, "txt-utf8-basic.txt"));

    await expect(reselectSection).toHaveCount(0);
    await expect(page.getByTestId("reader-surface")).toContainText(/\S+/);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("rejects hostile fixtures safely and sandboxes XSS HTML with zero execution or external fetches", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(msg.text());
      }
    });
    page.on("pageerror", (error) => {
      pageErrors.push(error.message);
    });

    const state = await setupMockApiAndAuth(page);
    await signInAndAttest(page);
    await page.getByRole("button", { name: "Refresh" }).click();

    const rejectedFixtures = [
      "adv-drm-encrypted.epub",
      "adv-zip-bomb-ratio.epub",
      "adv-disguised-exe-as.pdf",
      "adv-xxe-container.epub",
    ] as const;

    for (const fixture of rejectedFixtures) {
      await page.locator("#lector-import-file").setInputFiles(path.join(CORPUS_DIR, fixture));
      await expect(page.getByRole("alert"), `expected alert for ${fixture}`).toBeVisible();
    }

    expect(state.postBookCalls, "rejected fixtures must not POST /books").toBe(0);

    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "adv-xss-script.html"));
    const xssItem = page.locator('ul[aria-label="Books"] li', { hasText: "adv xss script" });
    await expect(xssItem).toBeVisible();
    await xssItem.getByRole("button", { name: "Open" }).click();

    const iframe = page.locator('[data-testid="reader-surface"] iframe');
    await expect(iframe).toBeAttached();
    expect(await iframe.getAttribute("sandbox")).toBe("");

    const xssFlag = await page.evaluate(() => (window as { __xss?: unknown }).__xss);
    expect(xssFlag).toBeUndefined();

    expect(state.externalRequests, "expected zero external network fetches").toEqual([]);
    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
});
