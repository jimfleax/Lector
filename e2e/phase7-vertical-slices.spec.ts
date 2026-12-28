import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";

const apiRequire = createRequire(path.resolve(process.cwd(), "apps/api/package.json"));
const { strFromU8, strToU8, unzipSync, zipSync } = apiRequire("fflate") as {
  zipSync: (data: Record<string, Uint8Array>) => Uint8Array;
  unzipSync: (data: Uint8Array) => Record<string, Uint8Array>;
  strToU8: (str: string) => Uint8Array;
  strFromU8: (data: Uint8Array) => string;
};

const TEST_WEB_PORT = 4181;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-phase7-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-phase7-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const TEST_BOOK_ID = "44444444-4444-4444-8444-444444444444";
const EXPORT_JOB_ID = "77777777-7777-4777-8777-777777777777";
const DELETION_JOB_ID = "88888888-8888-4888-8888-888888888888";
const DELETION_RESUME_TOKEN = "resume-tok-phase7-valid-token-xyz";
const ISO_NOW = "2026-12-28T10:00:00.000Z";
const BACKUP_DISCLOSURE =
  "Encrypted backups are automatically purged within 30 days after account deletion completes.";

const FULL_BOOK_TEXT =
  "Chapter One. The quiet morning mist drifted across the courtyard as the reader opened the old notebook.";

const TAXONOMY = [
  { id: "classic-literature", label: "Classic Literature", category: "fiction" },
  { id: "indian-history", label: "Indian History", category: "nonfiction" },
  { id: "poetry", label: "Poetry", category: "literary" },
];

const ALL_SUGGESTIONS = [
  {
    id: "pg-gitanjali",
    title: "Gitanjali",
    authors: ["Rabindranath Tagore"],
    summary: "Devotional song offerings in English prose poetry.",
    language: "en",
    format: "epub",
    interestIds: ["poetry", "classic-literature"],
    publicDomain: true,
    sourceUrl: "https://www.gutenberg.org/ebooks/7164",
  },
  {
    id: "pg-discovery",
    title: "Hind Swaraj",
    authors: ["M. K. Gandhi"],
    summary: "Early twentieth-century dialogue on civilisation and self-rule.",
    language: "en",
    format: "txt",
    interestIds: ["indian-history"],
    publicDomain: true,
    sourceUrl: "https://www.gutenberg.org/ebooks/51999",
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

function buildBookRecord() {
  return {
    publicId: TEST_BOOK_ID,
    title: "Courtyard Notes",
    authors: ["Test Author"],
    format: "txt" as const,
    originalFileName: "courtyard-notes.txt",
    sources: [{ kind: "web_upload" as const, importedAt: ISO_NOW }],
    status: "reading" as const,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
}

function buildMockExportZipBytes(): Uint8Array {
  const manifest = {
    formatVersion: "lector-export-v1",
    exportedAt: ISO_NOW,
    jobId: EXPORT_JOB_ID,
    excludesCommercialBinaries: true,
    includeAiHistory: false,
    counts: {
      books: 1,
      collections: 0,
      progress: 1,
      annotations: 1,
      vocabulary: 0,
      reviews: 1,
      goals: 0,
      sessions: 1,
    },
    files: [
      "manifest.json",
      "books.json",
      "annotations.json",
      "reviews.json",
      "reading-stats.csv",
      "notes/courtyard-notes.md",
      "notes/courtyard-notes.html",
    ],
  };

  return zipSync({
    "manifest.json": strToU8(JSON.stringify(manifest, null, 2)),
    "books.json": strToU8(JSON.stringify([buildBookRecord()], null, 2)),
    "annotations.json": strToU8(JSON.stringify([], null, 2)),
    "reviews.json": strToU8(JSON.stringify([], null, 2)),
    "reading-stats.csv": strToU8("date,durationMs,pagesRead\n2026-12-28,600000,14\n"),
    "notes/courtyard-notes.md": strToU8("# Courtyard Notes\n\nSaved highlight text.\n"),
    "notes/courtyard-notes.html": strToU8("<h1>Courtyard Notes</h1><p>Saved highlight text.</p>"),
  });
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
  review: {
    publicId: string;
    bookId: string;
    rating: number;
    note?: string;
    isPrivate: true;
    schemaVersion: number;
    createdAt: string;
    updatedAt: string;
  } | null;
  exportJobs: Array<Record<string, unknown>>;
  deletionJob: Record<string, unknown> | null;
  failDriveRevokeOnce: boolean;
  privacyRequests: Array<{ body: Record<string, unknown>; csrfHeader: string | undefined }>;
  startDeletionRequests: Array<{ body: Record<string, unknown>; csrfHeader: string | undefined }>;
  resumeDeletionRequests: Array<{
    body: Record<string, unknown>;
    csrfHeader: string | undefined;
    resumeHeader: string | undefined;
  }>;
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
    review: null,
    exportJobs: [],
    deletionJob: null,
    failDriveRevokeOnce: true,
    privacyRequests: [],
    startDeletionRequests: [],
    resumeDeletionRequests: [],
  };
}

async function setupMockRoutes(page: Page, state: MockState): Promise<void> {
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
      state.privacyRequests.push({
        body,
        csrfHeader: route.request().headers()["x-csrf-token"],
      });
      state.privacy = {
        personalizedHome:
          typeof body.personalizedHome === "boolean"
            ? body.personalizedHome
            : state.privacy.personalizedHome,
        includeAiHistoryInExport:
          typeof body.includeAiHistoryInExport === "boolean"
            ? body.includeAiHistoryInExport
            : state.privacy.includeAiHistoryInExport,
        minimalDiagnosticsOnly:
          typeof body.minimalDiagnosticsOnly === "boolean"
            ? body.minimalDiagnosticsOnly
            : state.privacy.minimalDiagnosticsOnly,
        shareAnonymousCrashReports:
          typeof body.shareAnonymousCrashReports === "boolean"
            ? body.shareAnonymousCrashReports
            : state.privacy.shareAnonymousCrashReports,
      };
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ data: state.privacy, meta: { requestId: TEST_REQUEST_ID } }),
    });
  });

  await page.route("**/api/v1/users/me/export", async (route) => {
    if (route.request().method() === "POST") {
      const zipBytes = buildMockExportZipBytes();
      state.exportJobs = [
        {
          publicId: EXPORT_JOB_ID,
          state: "completed",
          counts: {
            books: 1,
            collections: 0,
            progress: 1,
            annotations: 1,
            vocabulary: 0,
            reviews: 1,
            goals: 0,
            sessions: 1,
          },
          byteSize: zipBytes.byteLength,
          excludesCommercialBinaries: true,
          includeAiHistory: false,
          createdAt: ISO_NOW,
          completedAt: ISO_NOW,
        },
      ];
      await route.fulfill({
        status: 200,
        headers: {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="lector-export-e2e.zip"',
          "X-Export-Job-Id": EXPORT_JOB_ID,
        },
        body: Buffer.from(zipBytes),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: { jobs: state.exportJobs },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/users/me/deletion/resume", async (route) => {
    const headers = route.request().headers();
    const body = (route.request().postDataJSON() ?? {}) as Record<string, unknown>;
    state.resumeDeletionRequests.push({
      body,
      csrfHeader: headers["x-csrf-token"],
      resumeHeader: headers["x-deletion-resume-token"],
    });
    const confirmDrive = Boolean(
      state.deletionJob &&
        (state.deletionJob as { confirmDeleteManagedDriveFiles?: boolean })
          .confirmDeleteManagedDriveFiles,
    );
    state.deletionJob = {
      publicId: DELETION_JOB_ID,
      state: "completed",
      confirmDeleteManagedDriveFiles: confirmDrive,
      steps: [
        { name: "sessions", status: "completed", attempts: 1, completedAt: ISO_NOW },
        { name: "ai_private_cache", status: "completed", attempts: 1, completedAt: ISO_NOW },
        { name: "sync_state", status: "completed", attempts: 1, completedAt: ISO_NOW },
        { name: "user_data", status: "completed", attempts: 1, completedAt: ISO_NOW },
        { name: "drive_revoke", status: "completed", attempts: 2, completedAt: ISO_NOW },
        {
          name: "drive_managed_files",
          status: confirmDrive ? "completed" : "skipped",
          attempts: confirmDrive ? 1 : 0,
          completedAt: ISO_NOW,
        },
        { name: "identity_and_user", status: "completed", attempts: 1, completedAt: ISO_NOW },
      ],
      createdAt: ISO_NOW,
      updatedAt: ISO_NOW,
      completedAt: ISO_NOW,
    };
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          job: state.deletionJob,
          deletionResumeToken: DELETION_RESUME_TOKEN,
          backupRetentionDisclosure: BACKUP_DISCLOSURE,
          localCleanupInstructions: ["Clear local browser cache and IndexedDB for this device."],
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/users/me/deletion", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          job: state.deletionJob,
          backupRetentionDisclosure: BACKUP_DISCLOSURE,
          localCleanupInstructions: ["Clear local browser cache and IndexedDB for this device."],
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/users/me", async (route) => {
    if (route.request().method() === "DELETE") {
      const headers = route.request().headers();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.startDeletionRequests.push({
        body,
        csrfHeader: headers["x-csrf-token"],
      });
      const confirmDrive = Boolean(body.confirmDeleteManagedDriveFiles);
      const shouldFail = state.failDriveRevokeOnce;
      state.failDriveRevokeOnce = false;
      state.deletionJob = {
        publicId: DELETION_JOB_ID,
        state: shouldFail ? "failed" : "completed",
        confirmDeleteManagedDriveFiles: confirmDrive,
        steps: [
          { name: "sessions", status: "completed", attempts: 1, completedAt: ISO_NOW },
          { name: "ai_private_cache", status: "completed", attempts: 1, completedAt: ISO_NOW },
          { name: "sync_state", status: "completed", attempts: 1, completedAt: ISO_NOW },
          { name: "user_data", status: "completed", attempts: 1, completedAt: ISO_NOW },
          shouldFail
            ? {
                name: "drive_revoke",
                status: "failed",
                attempts: 1,
                lastErrorCode: "DRIVE_REVOKE_TEMP_ERROR",
              }
            : { name: "drive_revoke", status: "completed", attempts: 1, completedAt: ISO_NOW },
          {
            name: "drive_managed_files",
            status: shouldFail ? "pending" : confirmDrive ? "completed" : "skipped",
            attempts: !shouldFail && confirmDrive ? 1 : 0,
            ...(!shouldFail ? { completedAt: ISO_NOW } : {}),
          },
          {
            name: "identity_and_user",
            status: shouldFail ? "pending" : "completed",
            attempts: shouldFail ? 0 : 1,
            ...(!shouldFail ? { completedAt: ISO_NOW } : {}),
          },
        ],
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
        ...(!shouldFail ? { completedAt: ISO_NOW } : {}),
      };
      await route.fulfill({
        status: shouldFail ? 202 : 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            job: state.deletionJob,
            deletionResumeToken: DELETION_RESUME_TOKEN,
            backupRetentionDisclosure: BACKUP_DISCLOSURE,
            localCleanupInstructions: ["Clear local browser cache and IndexedDB for this device."],
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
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
    const filtered =
      state.selectedInterests.length === 0
        ? ALL_SUGGESTIONS
        : ALL_SUGGESTIONS.filter((item) =>
            item.interestIds.some((id) => state.selectedInterests.includes(id)),
          );
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          catalogVersion: "2026-12-v1",
          selectedInterestIds: state.selectedInterests,
          suggestions: filtered,
        },
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/catalog/suggestions*", async (route) => {
    const reqUrl = new URL(route.request().url());
    const topicsParam = reqUrl.searchParams.get("topics");
    const topics = topicsParam
      ? topicsParam
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : state.selectedInterests;
    const filtered =
      topics.length === 0
        ? ALL_SUGGESTIONS
        : ALL_SUGGESTIONS.filter((item) => item.interestIds.some((id) => topics.includes(id)));
    const items = filtered.map((item) => ({
      catalogId: `gutenberg:${item.id}`,
      source: "gutenberg",
      externalId: item.id,
      title: item.title,
      authors: item.authors,
      languages: [item.language],
      subjects: item.interestIds,
      description: item.summary,
      licenseStatus: "public_domain",
      attributionUrl: item.sourceUrl,
      assets: [
        {
          assetId: `${item.id}-${item.format}`,
          format: item.format,
          mimeType: item.format === "epub" ? "application/epub+zip" : "text/plain",
          deliveryMode: "stream",
          directCorsAllowed: false,
          requiresGeneration: false,
          licenseLabel: "Public Domain (US)",
          verifiedAt: ISO_NOW,
        },
      ],
      alreadyInLibrary: false,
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

  await page.route("**/api/v1/books/*/review", async (route) => {
    if (route.request().method() === "PUT") {
      const body = route.request().postDataJSON() as { rating: number; note?: string };
      state.review = {
        publicId: "66666666-6666-4666-8666-666666666666",
        bookId: TEST_BOOK_ID,
        rating: body.rating,
        ...(body.note !== undefined ? { note: body.note } : {}),
        isPrivate: true,
        schemaVersion: 1,
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
      };
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: state.review,
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/books", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: buildBookRecord(), meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [buildBookRecord()],
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/books/*/progress", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          bookId: TEST_BOOK_ID,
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
            totalDurationMs: 1_800_000,
            totalSessions: 3,
            totalPagesRead: 42,
            totalProgressDelta: 0.45,
            activeDays: 3,
            currentStreakDays: 3,
            longestStreakDays: 9,
            avgDailyMinutes: 22.5,
            formatBreakdown: [
              { format: "epub", durationMs: 1_200_000, sessionCount: 2, pagesRead: 30 },
              { format: "pdf", durationMs: 600_000, sessionCount: 1, pagesRead: 12 },
            ],
            bookBreakdown: [
              {
                bookId: TEST_BOOK_ID,
                title: "Courtyard Notes",
                format: "epub",
                durationMs: 1_200_000,
                sessionCount: 2,
                pagesRead: 30,
              },
            ],
            dailyBuckets: [
              {
                date: "2026-12-28",
                durationMs: 600_000,
                sessionCount: 1,
                pagesRead: 14,
                progressDelta: 0.15,
              },
            ],
            goalProgress: {},
          },
          sessions: [
            {
              publicId: "99999999-9999-4999-8999-999999999999",
              bookId: TEST_BOOK_ID,
              source: "web",
              startedAt: ISO_NOW,
              endedAt: ISO_NOW,
              durationMs: 600_000,
              activeEventCount: 8,
              idleCapSeconds: 120,
              estimationMethod: "active_events_capped_idle_v1",
              pagesRead: 14,
              schemaVersion: 1,
              createdAt: ISO_NOW,
              updatedAt: ISO_NOW,
            },
          ],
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

test.describe("Phase 7 vertical slices E2E", () => {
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

  test("Discover interests, curated suggestions (zero external img), and Home personalization toggle", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Discover", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Discover" })).toBeVisible();
    await page.getByLabel(/Poetry/i).check();
    await page.getByRole("button", { name: "Save interests" }).click();

    await expect(page.getByText("Gitanjali")).toBeVisible();
    await expect(page.getByText("Hind Swaraj")).toHaveCount(0);
    await expect(page.locator('img[src^="http"]')).toHaveCount(0);

    await page.getByRole("button", { name: "Home", exact: true }).click();
    const strip = page.getByRole("region", { name: "Curated suggestions" });
    await expect(strip).toBeVisible();
    await expect(strip).toContainText("Gitanjali");
    await expect(page.locator('img[src^="http"]')).toHaveCount(0);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('input[name="personalizedHome"]').uncheck();
    await page.getByRole("button", { name: "Save privacy settings" }).click();
    await expect.poll(() => state.privacy.personalizedHome).toBe(false);

    await page.getByRole("button", { name: "Home", exact: true }).click();
    await expect(page.getByRole("region", { name: "Curated suggestions" })).toHaveCount(0);
  });

  test("Private review persists on re-open and escapes XSS payloads", async ({ page }) => {
    const xssNote = "<script>window.__xss=true</script>Insightful book.";
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.locator("#lector-import-file").setInputFiles({
      name: "courtyard-notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from(FULL_BOOK_TEXT, "utf-8"),
    });
    await expect(page.getByText("Courtyard Notes")).toBeVisible();
    await page.getByRole("button", { name: "Open" }).click();

    await expect(page.getByText("Private — only visible to you")).toBeVisible();
    await page.locator('select[name="rating"]').selectOption("4");
    await page.locator('textarea[name="note"]').fill(xssNote);
    await page.getByRole("button", { name: "Save review" }).click();
    await expect.poll(() => state.review?.rating).toBe(4);

    // Close and re-open book to verify persistence (lazy-loaded on click)
    await page.getByRole("button", { name: "Back to library" }).click();
    await page.getByRole("button", { name: "Open" }).click();
    await page.getByRole("button", { name: "Load review" }).click();
    await expect(page.locator('select[name="rating"]')).toHaveValue("4");
    await expect(page.locator('textarea[name="note"]')).toHaveValue(xssNote);

    const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss);
    expect(xssFlag).toBeUndefined();
  });

  test("Detailed activity stats render streaks, avg daily minutes, format and book breakdowns", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Activity", exact: true }).click();
    await page.getByRole("button", { name: "Refresh", exact: true }).click();

    await expect(page.getByText("9 days")).toBeVisible();
    await expect(page.getByText("22.5 min")).toBeVisible();
    await expect(page.getByRole("region", { name: "Reading by format" })).toContainText("epub");
    await expect(page.getByRole("region", { name: "Reading by format" })).toContainText("pdf");
    await expect(page.getByRole("region", { name: "Reading by book" })).toContainText(
      "Courtyard Notes",
    );
  });

  test("Export ZIP downloads valid archive with expected entries and updates job list", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByText(/excluded by default/i)).toBeVisible();

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download data export (ZIP)" }).click();
    const download = await downloadPromise;
    const filePath = await download.path();
    expect(filePath).not.toBeNull();
    const bytes = new Uint8Array(fs.readFileSync(filePath as string));
    const entries = unzipSync(bytes);
    const names = Object.keys(entries);

    expect(names).toContain("manifest.json");
    expect(names).toContain("books.json");
    expect(names).toContain("annotations.json");
    expect(names).toContain("reviews.json");
    expect(names).toContain("reading-stats.csv");
    expect(names).toContain("notes/courtyard-notes.md");
    expect(names).toContain("notes/courtyard-notes.html");
    expect(names.some((n) => n.endsWith(".epub") || n.endsWith(".pdf"))).toBe(false);

    const manifest = JSON.parse(strFromU8(entries["manifest.json"] as Uint8Array)) as {
      excludesCommercialBinaries: boolean;
    };
    expect(manifest.excludesCommercialBinaries).toBe(true);

    await expect(page.getByRole("cell", { name: "completed" })).toBeVisible();
  });

  test("Resumable account deletion keeps Drive-managed files unchecked by default and resumes with token header", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByRole("button", { name: "Clear local device cache" })).toBeVisible();
    await expect(page.getByText(BACKUP_DISCLOSURE)).toBeVisible();

    await page.locator('input[name="confirmAccountDeletion"]').check();
    await expect(page.locator('input[name="confirmDeleteManagedDriveFiles"]')).not.toBeChecked();
    await page.getByRole("button", { name: "Delete account" }).click();

    await expect(page.getByText("drive_revoke", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Resume deletion" })).toBeVisible();
    expect(state.startDeletionRequests).toHaveLength(1);
    expect(state.startDeletionRequests[0]?.body.confirmDeleteManagedDriveFiles).toBe(false);

    await page.getByRole("button", { name: "Resume deletion" }).click();
    await expect.poll(() => state.resumeDeletionRequests.length).toBe(1);
    expect(state.resumeDeletionRequests[0]?.resumeHeader).toBe(DELETION_RESUME_TOKEN);
    await expect(page.getByRole("button", { name: "Resume deletion" })).toHaveCount(0);
  });

  test("Account deletion sends confirmDeleteManagedDriveFiles=true when explicitly checked", async ({
    page,
  }) => {
    const state = createInitialMockState();
    state.failDriveRevokeOnce = false;
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('input[name="confirmAccountDeletion"]').check();
    await page.locator('input[name="confirmDeleteManagedDriveFiles"]').check();
    await page.getByRole("button", { name: "Delete account" }).click();

    await expect.poll(() => state.startDeletionRequests.length).toBe(1);
    expect(state.startDeletionRequests[0]?.body.confirmDeleteManagedDriveFiles).toBe(true);
  });

  test("Privacy settings toggle and save all 4 canonical booleans with X-CSRF-Token", async ({
    page,
  }) => {
    const state = createInitialMockState();
    await setupMockRoutes(page, state);
    await signInAndAttest(page);

    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator('input[name="personalizedHome"]').uncheck();
    await page.locator('input[name="includeAiHistoryInExport"]').check();
    await page.locator('input[name="minimalDiagnosticsOnly"]').uncheck();
    await page.locator('input[name="shareAnonymousCrashReports"]').check();
    await page.getByRole("button", { name: "Save privacy settings" }).click();

    await expect.poll(() => state.privacyRequests.length).toBe(1);
    expect(state.privacyRequests[0]?.csrfHeader).toBe(TEST_CSRF_TOKEN);
    expect(state.privacyRequests[0]?.body).toEqual({
      personalizedHome: false,
      includeAiHistoryInExport: true,
      minimalDiagnosticsOnly: false,
      shareAnonymousCrashReports: true,
    });
  });
});
