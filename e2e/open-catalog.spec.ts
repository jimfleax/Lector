import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4182;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-open-catalog-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-open-catalog-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const IMPORTED_BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-28T10:00:00.000Z";

const TXT_FIXTURE =
  "Chapter One. In the quiet courtyard, the reader opened a verified public-domain book.\n";
const TXT_BYTES = Buffer.from(TXT_FIXTURE, "utf-8");
const TXT_SHA256 = crypto.createHash("sha256").update(TXT_BYTES).digest("hex");

const XSS_TITLE = "<script>window.__xss=true</script>Gitanjali";
const XSS_SUBJECT = "<img src=x onerror=window.__xss=true>Poetry";

const TAXONOMY = [
  { id: "classic-literature", label: "Classic Literature", category: "fiction" },
  { id: "poetry", label: "Poetry", category: "literary" },
];

const CURATED_CATALOG_ITEMS = [
  {
    catalogId: "gutenberg:7164",
    source: "gutenberg",
    externalId: "7164",
    title: XSS_TITLE,
    authors: ["Rabindranath Tagore"],
    languages: ["en"],
    subjects: [XSS_SUBJECT],
    licenseStatus: "public_domain",
    attributionUrl: "https://www.gutenberg.org/ebooks/7164",
    assets: [
      {
        assetId: "txt-7164",
        format: "txt",
        mimeType: "text/plain",
        estimatedSizeBytes: TXT_BYTES.byteLength,
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "Public Domain (US)",
        verifiedAt: ISO_NOW,
      },
    ],
    alreadyInLibrary: false,
  },
];

const SEARCH_RESULT_ITEMS = [
  {
    catalogId: "doab:99",
    source: "doab",
    externalId: "99",
    title: "Open Access History of India",
    authors: ["A. Scholar"],
    languages: ["en"],
    subjects: ["History"],
    licenseStatus: "open_access",
    attributionUrl: "https://directory.doabooks.org/handle/99",
    assets: [
      {
        assetId: "txt-99",
        format: "txt",
        mimeType: "text/plain",
        estimatedSizeBytes: TXT_BYTES.byteLength,
        deliveryMode: "stream",
        directCorsAllowed: false,
        requiresGeneration: false,
        licenseLabel: "CC BY 4.0",
        verifiedAt: ISO_NOW,
      },
    ],
    alreadyInLibrary: false,
  },
];

function buildUserProfile(options: {
  adultAttestedAt: string | null;
  policyVersion: string | null;
}) {
  return {
    id: ACCOUNT_ID,
    status: "active",
    displayName: "Meera Reader",
    email: "meera@example.com",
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

interface MockState {
  selectedInterests: string[];
  privacy: {
    personalizedHome: boolean;
    includeAiHistoryInExport: boolean;
    minimalDiagnosticsOnly: boolean;
    shareAnonymousCrashReports: boolean;
  };
  books: Array<Record<string, unknown>>;
  catalogSuggestionsCalls: string[];
  legacyDiscoverSuggestionsCalls: string[];
  externalHostCalls: string[];
  importRequests: Array<{
    url: string;
    body: Record<string, unknown>;
    csrfHeader: string | undefined;
  }>;
  catalogErrorMode: null | "429" | "503";
  importedIds: Set<string>;
}

function createInitialMockState(): MockState {
  return {
    selectedInterests: [],
    privacy: {
      personalizedHome: true,
      includeAiHistoryInExport: false,
      minimalDiagnosticsOnly: true,
      shareAnonymousCrashReports: false,
    },
    books: [],
    catalogSuggestionsCalls: [],
    legacyDiscoverSuggestionsCalls: [],
    externalHostCalls: [],
    importRequests: [],
    catalogErrorMode: null,
    importedIds: new Set<string>(),
  };
}

async function setupMockRoutes(page: Page, state: MockState): Promise<void> {
  await page.route("**/*", async (route) => {
    const url = route.request().url();
    if (/^https?:\/\/([^/]*\.)?(gutenberg\.org|openlibrary\.org|gutendex\.com)\b/i.test(url)) {
      state.externalHostCalls.push(url);
      await route.abort("blockedbyclient");
      return;
    }
    await route.fallback();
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
    await page.context().addCookies([
      {
        name: "lector_csrf",
        value: TEST_CSRF_TOKEN,
        url: TEST_WEB_ORIGIN,
      },
    ]);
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

  await page.route("**/api/v1/users/me/privacy", async (route) => {
    if (route.request().method() === "PATCH") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.privacy = {
        ...state.privacy,
        ...(typeof body.personalizedHome === "boolean"
          ? { personalizedHome: body.personalizedHome }
          : {}),
      };
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: state.privacy, meta: { requestId: TEST_REQUEST_ID } }),
    });
  });

  await page.route("**/api/v1/users/me/export", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: { jobs: [] }, meta: { requestId: TEST_REQUEST_ID } }),
    });
  });

  await page.route("**/api/v1/users/me/deletion", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          job: null,
          backupRetentionDisclosure: "Backups expire in 30 days.",
          localCleanupInstructions: [],
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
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
          adultAttestedAt: "2026-12-28T10:01:00.000Z",
          policyVersion,
        }),
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/interests", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { interests?: string[] };
      state.selectedInterests = Array.isArray(body.interests) ? body.interests : [];
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          selectedInterestIds: state.selectedInterests,
          taxonomy: TAXONOMY,
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/discover/suggestions*", async (route) => {
    state.legacyDiscoverSuggestionsCalls.push(route.request().url());
    await route.fulfill({
      status: 410,
      contentType: "application/json",
      body: JSON.stringify({
        error: {
          code: "GONE",
          message: "Legacy endpoint should not be called",
          requestId: TEST_REQUEST_ID,
        },
      }),
    });
  });

  await page.route("**/api/v1/catalog/suggestions*", async (route) => {
    state.catalogSuggestionsCalls.push(route.request().url());
    if (state.catalogErrorMode === "429") {
      await route.fulfill({
        status: 429,
        headers: { "Retry-After": "12" },
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "CATALOG_RATE_LIMITED",
            message: "Catalog rate limit reached.",
            requestId: TEST_REQUEST_ID,
          },
        }),
      });
      return;
    }
    if (state.catalogErrorMode === "503") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "CATALOG_UPSTREAM_UNAVAILABLE",
            message: "Catalog temporarily unavailable.",
            requestId: TEST_REQUEST_ID,
          },
        }),
      });
      return;
    }
    const items = CURATED_CATALOG_ITEMS.map((item) => ({
      ...item,
      alreadyInLibrary: state.importedIds.has(item.catalogId),
      ...(state.importedIds.has(item.catalogId) ? { libraryBookPublicId: IMPORTED_BOOK_ID } : {}),
    }));
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          items,
          appliedFilters: { sort: "relevance" },
          sourcesStatus: [{ source: "gutenberg", status: "ok", itemCount: items.length }],
        },
        page: { limit: 20, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/catalog/search*", async (route) => {
    if (state.catalogErrorMode === "503") {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "CATALOG_UPSTREAM_UNAVAILABLE",
            message: "Catalog temporarily unavailable.",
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
        data: {
          items: SEARCH_RESULT_ITEMS,
          appliedFilters: { sort: "relevance" },
          sourcesStatus: [
            { source: "openlibrary_ia", status: "timeout", itemCount: 0 },
            { source: "doab", status: "ok", itemCount: 1 },
          ],
        },
        page: { limit: 20, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/catalog/items/*/download*", async (route) => {
    await route.fulfill({
      status: 200,
      headers: {
        "Content-Type": "text/plain",
        "Content-Disposition": 'attachment; filename="gitanjali.txt"',
        "X-Catalog-License-Label": "Public Domain (US)",
      },
      body: TXT_BYTES,
    });
  });

  await page.route("**/api/v1/catalog/items/*/import", async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.importRequests.push({
      url: route.request().url(),
      body,
      csrfHeader: route.request().headers()["x-csrf-token"],
    });
    state.importedIds.add("gutenberg:7164");
    const book = {
      publicId: IMPORTED_BOOK_ID,
      title: XSS_TITLE,
      authors: ["Rabindranath Tagore"],
      format: "txt",
      originalFileName: "gitanjali.txt",
      fileSizeBytes: TXT_BYTES.byteLength,
      contentFingerprint: TXT_SHA256,
      sources: [{ kind: "web_upload", importedAt: ISO_NOW }],
      sourceType: "open_catalog",
      catalogProvenance: {
        catalogId: "gutenberg:7164",
        source: "gutenberg",
        externalId: "7164",
        assetId: "txt-7164",
        licenseStatus: "public_domain",
        attributionUrl: "https://www.gutenberg.org/ebooks/7164",
        originalFilename: "gitanjali.txt",
        sha256: TXT_SHA256,
        importedAt: ISO_NOW,
      },
      status: "want_to_read",
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
    };
    state.books = [book];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: { book, alreadyImported: false },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/books*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: state.books,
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

test.describe("Open Catalog trusted API E2E", () => {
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

  test("suggestions use trusted API, zero legacy/external calls, render on Home, and honor personalizedHome", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await expect(page.getByRole("region", { name: "Catalog suggestions" })).toBeVisible();
    await expect(page.getByText("Public Domain (US)")).toBeVisible();
    await expect(page.getByRole("link", { name: "Source attribution" }).first()).toHaveAttribute(
      "href",
      "https://www.gutenberg.org/ebooks/7164",
    );

    expect(state.catalogSuggestionsCalls.length).toBeGreaterThanOrEqual(1);
    expect(state.legacyDiscoverSuggestionsCalls).toHaveLength(0);
    expect(state.externalHostCalls).toHaveLength(0);

    await page.getByRole("button", { name: "Home", exact: true }).click();
    const strip = page.getByRole("region", { name: "Curated suggestions" });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("Public Domain (US)");

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("switch", { name: /Personalized home screen/i }).uncheck();
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect.poll(() => state.privacy.personalizedHome).toBe(false);

    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByRole("region", { name: "Curated suggestions" })).toHaveCount(0);
  });

  test("search shows partial degradation banner and import sends CSRF + operationId with XSS safety", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Discover", exact: true }).click();
    const searchRegion = page.getByRole("region", { name: "Catalog search" });
    await searchRegion.getByRole("searchbox", { name: /Search/i }).fill("India");
    await searchRegion.getByRole("button", { name: "Search" }).click();

    await expect(searchRegion.getByText("Open Access History of India")).toBeVisible();
    await expect(searchRegion.getByText(/openlibrary_ia timed out/i)).toBeVisible();
    await expect(searchRegion.getByText("CC BY 4.0")).toBeVisible();

    const suggestionsRegion = page.getByRole("region", { name: "Catalog suggestions" });
    await suggestionsRegion.getByRole("button", { name: "Add to library" }).click();

    await expect.poll(() => state.importRequests.length).toBe(1);
    const req = state.importRequests[0];
    expect(req?.csrfHeader).toBe(TEST_CSRF_TOKEN);
    expect(typeof req?.body.operationId).toBe("string");
    expect(String(req?.body.operationId)).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    await expect(suggestionsRegion.getByRole("button", { name: "In library" })).toBeVisible();

    const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss);
    expect(xssFlag).toBeUndefined();
    await expect(suggestionsRegion.getByText(XSS_TITLE)).toBeVisible();

    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.getByText(XSS_TITLE)).toBeVisible();
  });

  test("429 and 503 catalog failures show friendly error without breaking Library", async ({
    page,
  }) => {
    const state = createInitialMockState();
    state.catalogErrorMode = "429";
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await expect(page.getByRole("alert").first()).toContainText(/retry in 12s/i);

    state.catalogErrorMode = "503";
    await page
      .getByRole("region", { name: "Catalog suggestions" })
      .getByRole("button", { name: "Apply filters" })
      .click();
    await expect(page.getByRole("alert").first()).toContainText(/temporarily unavailable/i);

    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.getByRole("region", { name: "Library" })).toBeVisible();
  });
});
