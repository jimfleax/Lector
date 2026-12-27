import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4176;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-phase3-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-phase3-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const TEST_USER_ID = "22222222-2222-4222-8222-222222222222";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const CORPUS_DIR = path.resolve(process.cwd(), "fixtures/corpus");
const ISO_NOW = "2026-12-27T10:00:00.000Z";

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

interface MockAnnotation {
  publicId: string;
  bookId: string;
  type: "highlight" | "note" | "bookmark";
  selectedText?: string;
  note?: string;
  location: Record<string, unknown>;
  color: "yellow" | "green" | "blue" | "pink" | "purple" | "none";
  anchorState: "resolved" | "reanchored" | "unresolved";
  anchorConfidence?: number;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  revision: number;
  schemaVersion: number;
}

interface MockVocabularyEntry {
  publicId: string;
  bookId?: string;
  term: string;
  normalizedTerm: string;
  language?: string;
  context?: string;
  note?: string;
  sourceAnnotationId?: string;
  reviewStatus: "new" | "learning" | "saved";
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  revision: number;
  schemaVersion: number;
}

interface MockReadingSession {
  publicId: string;
  bookId: string;
  startedAt: string;
  endedAt?: string | null;
  durationMs: number;
  activeEventCount: number;
  idleCapSeconds?: number;
  estimationMethod: "active_events_capped_idle_v1";
  startProgress?: number;
  endProgress?: number;
  pagesRead?: number;
  source: "web" | "desktop";
  createdAt: string;
  updatedAt: string;
  schemaVersion: number;
}

interface MockReadingGoal {
  dailyTargetMinutes?: number;
  weeklyTargetMinutes?: number;
  dailyTargetPages?: number;
  weeklyTargetPages?: number;
  timezone?: string;
  updatedAt: string;
  revision: number;
}

interface MockApiState {
  books: MockBook[];
  annotations: MockAnnotation[];
  vocabulary: MockVocabularyEntry[];
  sessions: MockReadingSession[];
  goals: MockReadingGoal;
  postAnnotationCalls: number;
  patchAnnotationCalls: number;
  deleteAnnotationCalls: number;
  postVocabularyCalls: number;
  patchVocabularyCalls: number;
  deleteVocabularyCalls: number;
  putGoalsCalls: number;
}

function buildUserProfile(options: {
  adultAttestedAt: string | null;
  policyVersion: string | null;
}) {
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

function buildActivitySummary(sessions: MockReadingSession[], goals: MockReadingGoal) {
  const totalDurationMs = sessions.reduce((acc, s) => acc + s.durationMs, 0);
  const totalPagesRead = sessions.reduce((acc, s) => acc + (s.pagesRead ?? 0), 0);
  const totalSessions = sessions.length;
  const activeSessions = sessions.filter((s) => s.activeEventCount > 0 && s.durationMs > 0);
  const activeDays = activeSessions.length > 0 ? 1 : 0;
  const dailyMinutesActual = totalDurationMs / 60_000;

  const goalProgress: Record<
    string,
    { target: number; actual: number; ratio: number; met: boolean }
  > = {};
  if (goals.dailyTargetMinutes !== undefined) {
    goalProgress.dailyMinutes = {
      target: goals.dailyTargetMinutes,
      actual: dailyMinutesActual,
      ratio: dailyMinutesActual / goals.dailyTargetMinutes,
      met: dailyMinutesActual >= goals.dailyTargetMinutes,
    };
  }
  if (goals.weeklyTargetMinutes !== undefined) {
    goalProgress.weeklyMinutes = {
      target: goals.weeklyTargetMinutes,
      actual: dailyMinutesActual,
      ratio: dailyMinutesActual / goals.weeklyTargetMinutes,
      met: dailyMinutesActual >= goals.weeklyTargetMinutes,
    };
  }
  if (goals.dailyTargetPages !== undefined) {
    goalProgress.dailyPages = {
      target: goals.dailyTargetPages,
      actual: totalPagesRead,
      ratio: totalPagesRead / goals.dailyTargetPages,
      met: totalPagesRead >= goals.dailyTargetPages,
    };
  }
  if (goals.weeklyTargetPages !== undefined) {
    goalProgress.weeklyPages = {
      target: goals.weeklyTargetPages,
      actual: totalPagesRead,
      ratio: totalPagesRead / goals.weeklyTargetPages,
      met: totalPagesRead >= goals.weeklyTargetPages,
    };
  }

  return {
    totalDurationMs,
    totalSessions,
    totalPagesRead,
    totalProgressDelta: totalSessions > 0 ? 0.25 : 0,
    activeDays,
    currentStreakDays: activeDays,
    dailyBuckets:
      totalSessions > 0
        ? [
            {
              date: "2026-12-27",
              durationMs: totalDurationMs,
              sessionCount: totalSessions,
              pagesRead: totalPagesRead,
              progressDelta: 0.25,
            },
          ]
        : [],
    goalProgress,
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

async function setupMockApiAndAuth(
  page: Page,
  initial?: {
    books?: MockBook[];
    annotations?: MockAnnotation[];
    vocabulary?: MockVocabularyEntry[];
    sessions?: MockReadingSession[];
    goals?: MockReadingGoal;
  },
): Promise<MockApiState> {
  const state: MockApiState = {
    books: [...(initial?.books ?? [])],
    annotations: [...(initial?.annotations ?? [])],
    vocabulary: [...(initial?.vocabulary ?? [])],
    sessions: [...(initial?.sessions ?? [])],
    goals: initial?.goals ?? {
      timezone: "UTC",
      updatedAt: ISO_NOW,
      revision: 0,
    },
    postAnnotationCalls: 0,
    patchAnnotationCalls: 0,
    deleteAnnotationCalls: 0,
    postVocabularyCalls: 0,
    patchVocabularyCalls: 0,
    deleteVocabularyCalls: 0,
    putGoalsCalls: 0,
  };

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
              renderButton(parent, options) {
                window.__gisRenderButtonOptions = options;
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
          adultAttestedAt: "2026-12-27T10:01:00.000Z",
          policyVersion,
        }),
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });

  await page.route("**/api/v1/books/*/progress", async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      await route.fulfill({ status: 204, body: "" });
      return;
    }
    if (method === "PUT") {
      const url = new URL(route.request().url());
      const match = /\/api\/v1\/books\/([^/]+)\/progress$/.exec(url.pathname);
      const bookId = match?.[1] ? decodeURIComponent(match[1]) : "";
      const body = route.request().postDataJSON() as {
        progress: number;
        anchor?: Record<string, unknown>;
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            bookId,
            format: "txt",
            progress: body.progress,
            ...(body.anchor ? { anchor: body.anchor } : {}),
            revision: 1,
            lastReadAt: ISO_NOW,
            updatedAt: ISO_NOW,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
      return;
    }
    await route.abort();
  });

  await page.route("**/api/v1/books/*/annotations*", async (route) => {
    const url = new URL(route.request().url());
    const match = /\/api\/v1\/books\/([^/]+)\/annotations$/.exec(url.pathname);
    const bookId = match?.[1] ? decodeURIComponent(match[1]) : "";
    if (route.request().method() === "GET") {
      const includeDeleted = url.searchParams.get("includeDeleted") === "true";
      const items = state.annotations.filter((a) => {
        if (a.bookId !== bookId) return false;
        if (!includeDeleted && a.deletedAt) return false;
        return true;
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: items,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
      return;
    }
    await route.abort();
  });

  await page.route("**/api/v1/books*", async (route) => {
    const url = new URL(route.request().url());
    if (
      url.pathname.endsWith("/progress") ||
      url.pathname.endsWith("/preferences") ||
      url.pathname.endsWith("/annotations")
    ) {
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
      const body = route.request().postDataJSON() as Omit<
        MockBook,
        "publicId" | "createdAt" | "updatedAt"
      > & { publicId?: string };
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
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
      };
      state.books = [created, ...state.books];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }
    await route.abort();
  });

  await page.route("**/api/v1/collections*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: [],
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route(/\/api\/v1\/annotations(?:[/?]|$)/, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (url.pathname === "/api/v1/annotations" && method === "GET") {
      const bookId = url.searchParams.get("bookId");
      const type = url.searchParams.get("type");
      const q = url.searchParams.get("q")?.trim().toLowerCase();
      const anchorState = url.searchParams.get("anchorState");
      const includeDeleted = url.searchParams.get("includeDeleted") === "true";

      const items = state.annotations.filter((a) => {
        if (!includeDeleted && a.deletedAt) return false;
        if (bookId && a.bookId !== bookId) return false;
        if (type && a.type !== type) return false;
        if (anchorState && a.anchorState !== anchorState) return false;
        if (q) {
          const hay = `${a.selectedText ?? ""} ${a.note ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: items,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
      return;
    }

    if (url.pathname === "/api/v1/annotations" && method === "POST") {
      state.postAnnotationCalls += 1;
      const body = route.request().postDataJSON() as {
        publicId?: string;
        bookId: string;
        type: MockAnnotation["type"];
        selectedText?: string;
        note?: string;
        location: Record<string, unknown>;
        color?: MockAnnotation["color"];
        anchorState?: MockAnnotation["anchorState"];
      };
      const created: MockAnnotation = {
        publicId: body.publicId ?? randomUUID(),
        bookId: body.bookId,
        type: body.type,
        ...(body.selectedText !== undefined ? { selectedText: body.selectedText } : {}),
        ...(body.note !== undefined ? { note: body.note } : {}),
        location: body.location,
        color: body.color ?? "none",
        anchorState: body.anchorState ?? "resolved",
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
        revision: 1,
        schemaVersion: 1,
      };
      state.annotations = [created, ...state.annotations];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    const match = /^\/api\/v1\/annotations\/([^/]+)$/.exec(url.pathname);
    if (match && method === "PATCH") {
      state.patchAnnotationCalls += 1;
      const annotationId = decodeURIComponent(match[1] ?? "");
      const body = route.request().postDataJSON() as { note?: string | null };
      const existing = state.annotations.find((a) => a.publicId === annotationId);
      if (!existing) {
        await route.fulfill({ status: 404, body: "" });
        return;
      }
      const updated: MockAnnotation = {
        ...existing,
        ...(body.note === null
          ? { note: undefined }
          : body.note !== undefined
            ? { note: body.note }
            : {}),
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      if (body.note === null) {
        delete updated.note;
      }
      state.annotations = state.annotations.map((a) => (a.publicId === annotationId ? updated : a));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: updated, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    if (match && method === "DELETE") {
      state.deleteAnnotationCalls += 1;
      const annotationId = decodeURIComponent(match[1] ?? "");
      const existing = state.annotations.find((a) => a.publicId === annotationId);
      if (!existing) {
        await route.fulfill({ status: 404, body: "" });
        return;
      }
      const deletedAt = new Date().toISOString();
      const nextRevision = existing.revision + 1;
      state.annotations = state.annotations.map((a) =>
        a.publicId === annotationId ? { ...a, deletedAt, revision: nextRevision } : a,
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            deleted: true,
            publicId: annotationId,
            deletedAt,
            revision: nextRevision,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
      return;
    }

    await route.abort();
  });

  await page.route(/\/api\/v1\/vocabulary(?:[/?]|$)/, async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();

    if (url.pathname === "/api/v1/vocabulary" && method === "GET") {
      const q = url.searchParams.get("q")?.trim().toLowerCase();
      const reviewStatus = url.searchParams.get("reviewStatus");
      const includeDeleted = url.searchParams.get("includeDeleted") === "true";

      const items = state.vocabulary.filter((entry) => {
        if (!includeDeleted && entry.deletedAt) return false;
        if (reviewStatus && entry.reviewStatus !== reviewStatus) return false;
        if (q) {
          const hay = `${entry.term} ${entry.normalizedTerm} ${entry.note ?? ""}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: items,
          meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
        }),
      });
      return;
    }

    if (url.pathname === "/api/v1/vocabulary" && method === "POST") {
      state.postVocabularyCalls += 1;
      const body = route.request().postDataJSON() as {
        publicId?: string;
        bookId?: string;
        term: string;
        language?: string;
        context?: string;
        note?: string;
        reviewStatus?: MockVocabularyEntry["reviewStatus"];
      };
      const created: MockVocabularyEntry = {
        publicId: body.publicId ?? randomUUID(),
        ...(body.bookId ? { bookId: body.bookId } : {}),
        term: body.term,
        normalizedTerm: body.term.trim().toLowerCase(),
        ...(body.language ? { language: body.language } : {}),
        ...(body.context ? { context: body.context } : {}),
        ...(body.note ? { note: body.note } : {}),
        reviewStatus: body.reviewStatus ?? "new",
        createdAt: ISO_NOW,
        updatedAt: ISO_NOW,
        revision: 1,
        schemaVersion: 1,
      };
      state.vocabulary = [created, ...state.vocabulary];
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ data: created, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    const match = /^\/api\/v1\/vocabulary\/([^/]+)$/.exec(url.pathname);
    if (match && method === "PATCH") {
      state.patchVocabularyCalls += 1;
      const entryId = decodeURIComponent(match[1] ?? "");
      const body = route.request().postDataJSON() as {
        reviewStatus?: MockVocabularyEntry["reviewStatus"];
        note?: string | null;
      };
      const existing = state.vocabulary.find((e) => e.publicId === entryId);
      if (!existing) {
        await route.fulfill({ status: 404, body: "" });
        return;
      }
      const updated: MockVocabularyEntry = {
        ...existing,
        ...(body.reviewStatus ? { reviewStatus: body.reviewStatus } : {}),
        ...(body.note === null
          ? {}
          : body.note !== undefined
            ? { note: body.note }
            : existing.note !== undefined
              ? { note: existing.note }
              : {}),
        revision: existing.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      if (body.note === null) {
        delete updated.note;
      }
      state.vocabulary = state.vocabulary.map((e) => (e.publicId === entryId ? updated : e));
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ data: updated, meta: { requestId: TEST_REQUEST_ID } }),
      });
      return;
    }

    if (match && method === "DELETE") {
      state.deleteVocabularyCalls += 1;
      const entryId = decodeURIComponent(match[1] ?? "");
      const existing = state.vocabulary.find((e) => e.publicId === entryId);
      if (!existing) {
        await route.fulfill({ status: 404, body: "" });
        return;
      }
      const deletedAt = new Date().toISOString();
      const nextRevision = existing.revision + 1;
      state.vocabulary = state.vocabulary.map((e) =>
        e.publicId === entryId ? { ...e, deletedAt, revision: nextRevision } : e,
      );
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            deleted: true,
            publicId: entryId,
            deletedAt,
            revision: nextRevision,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
      return;
    }

    await route.abort();
  });

  await page.route("**/api/v1/reading-activity*", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: {
          summary: buildActivitySummary(state.sessions, state.goals),
          sessions: state.sessions,
        },
        meta: { requestId: TEST_REQUEST_ID, nextCursor: null },
      }),
    });
  });

  await page.route("**/api/v1/reading-goals*", async (route) => {
    const method = route.request().method();
    if (method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: state.goals,
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
      return;
    }
    if (method === "PUT") {
      state.putGoalsCalls += 1;
      const body = route.request().postDataJSON() as Partial<{
        dailyTargetMinutes: number | null;
        weeklyTargetMinutes: number | null;
        dailyTargetPages: number | null;
        weeklyTargetPages: number | null;
        timezone: string;
      }>;
      const nextGoals: MockReadingGoal = {
        ...state.goals,
        revision: state.goals.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      if (body.dailyTargetMinutes === null) {
        delete nextGoals.dailyTargetMinutes;
      } else if (body.dailyTargetMinutes !== undefined) {
        nextGoals.dailyTargetMinutes = body.dailyTargetMinutes;
      }
      if (body.weeklyTargetMinutes === null) {
        delete nextGoals.weeklyTargetMinutes;
      } else if (body.weeklyTargetMinutes !== undefined) {
        nextGoals.weeklyTargetMinutes = body.weeklyTargetMinutes;
      }
      if (body.dailyTargetPages === null) {
        delete nextGoals.dailyTargetPages;
      } else if (body.dailyTargetPages !== undefined) {
        nextGoals.dailyTargetPages = body.dailyTargetPages;
      }
      if (body.weeklyTargetPages === null) {
        delete nextGoals.weeklyTargetPages;
      } else if (body.weeklyTargetPages !== undefined) {
        nextGoals.weeklyTargetPages = body.weeklyTargetPages;
      }
      if (body.timezone !== undefined) {
        nextGoals.timezone = body.timezone;
      }
      state.goals = nextGoals;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: state.goals,
          meta: { requestId: TEST_REQUEST_ID },
        }),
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
  await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await page.getByRole("checkbox", { name: /18\+/i }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

test.describe("Phase 3 annotations, vocabulary, activity, goals, home, and reload persistence", () => {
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

  test("all 5 nav tabs render honest zero-states without fake metrics", async ({ page }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    await setupMockApiAndAuth(page);
    await signInAndAttest(page);

    const nav = page.getByRole("navigation", { name: "Primary" });

    // Home zero-state
    await nav.getByRole("button", { name: "Home" }).click();
    const home = page.getByRole("region", { name: "Home" });
    await expect(home).toBeVisible();
    await expect(home).toContainText("No book in progress.");
    await expect(home).toContainText("No books in your library yet.");
    await expect(home).toContainText("No active reading recorded yet");
    await expect(home).toContainText("active_events_capped_idle_v1");

    // Library zero-state
    await nav.getByRole("button", { name: "Library" }).click();
    await expect(page.getByRole("region", { name: "Library" })).toBeVisible();
    await expect(page.getByText(/No books yet/i)).toBeVisible();

    // Annotations zero-state
    await nav.getByRole("button", { name: "Annotations" }).click();
    await expect(page.getByRole("region", { name: "Annotations review" })).toBeVisible();
    await expect(page.getByText("No matching annotations.")).toBeVisible();

    // Vocabulary zero-state
    await nav.getByRole("button", { name: "Vocabulary" }).click();
    const vocab = page.getByRole("region", { name: "Vocabulary" });
    await expect(vocab).toBeVisible();
    await expect(vocab).toContainText("No vocabulary entries yet.");

    // Activity zero-state
    await nav.getByRole("button", { name: "Activity" }).click();
    const activity = page.getByRole("region", { name: "Reading Activity" });
    await expect(activity).toBeVisible();
    await expect(activity).toContainText("active_events_capped_idle_v1");
    await expect(activity).toContainText("No active reading sessions recorded yet.");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("creates bookmark in reader and persists it across reload and file re-selection", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const state = await setupMockApiAndAuth(page);
    await signInAndAttest(page);

    // Import TXT fixture and open reader
    await page
      .locator("#lector-import-file")
      .setInputFiles(path.join(CORPUS_DIR, "txt-utf8-basic.txt"));
    const txtItem = page.locator('ul[aria-label="Books"] li', { hasText: "txt utf8 basic" });
    await expect(txtItem).toBeVisible();
    await txtItem.getByRole("button", { name: "Open" }).click();
    await expect(page.getByTestId("reader-surface")).toContainText(/\S+/);

    // Create bookmark via POST /api/v1/annotations
    await page.getByRole("button", { name: "Bookmark" }).click();
    await expect.poll(() => state.postAnnotationCalls).toBe(1);

    // Toggle Annotations side panel and confirm bookmark is visible
    await page
      .getByRole("region", { name: /Reader:/i })
      .getByRole("button", { name: "Annotations", exact: true })
      .click();
    const panel = page.getByRole("complementary", { name: "Annotations" });
    await expect(panel).toBeVisible();
    await expect(panel).toContainText("bookmark");

    // Simulate reload (sessionStorage/in-memory files cleared; mocked server state persists)
    await signInAndAttest(page);
    await page.getByRole("button", { name: "Refresh" }).click();

    const reloadedItem = page.locator('ul[aria-label="Books"] li', { hasText: "txt utf8 basic" });
    await expect(reloadedItem).toBeVisible();
    await reloadedItem.getByRole("button", { name: "Open" }).click();

    const reselectSection = page.getByRole("region", { name: "Re-select local book file" });
    await expect(reselectSection).toBeVisible();
    await page
      .locator("#lector-reselect-file")
      .setInputFiles(path.join(CORPUS_DIR, "txt-utf8-basic.txt"));
    await expect(reselectSection).toHaveCount(0);
    await expect(page.getByTestId("reader-surface")).toContainText(/\S+/);

    await page
      .getByRole("region", { name: /Reader:/i })
      .getByRole("button", { name: "Annotations", exact: true })
      .click();
    await expect(page.getByRole("complementary", { name: "Annotations" })).toContainText(
      "bookmark",
    );

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("annotations review tab filters, shows Unresolved — Repair, edits note, and soft-deletes", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const bookId = "44444444-4444-4444-8444-444444444444";
    const resolvedId = "55555555-5555-4555-8555-555555555551";
    const unresolvedId = "55555555-5555-4555-8555-555555555552";

    const state = await setupMockApiAndAuth(page, {
      annotations: [
        {
          publicId: resolvedId,
          bookId,
          type: "note",
          selectedText: "passage one",
          note: "Initial reading note",
          location: { kind: "txt", offset: 10, startOffset: 10, endOffset: 21 },
          color: "none",
          anchorState: "resolved",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          revision: 1,
          schemaVersion: 1,
        },
        {
          publicId: unresolvedId,
          bookId,
          type: "highlight",
          selectedText: "shifted passage",
          location: { kind: "txt", offset: 200, startOffset: 200, endOffset: 215 },
          color: "yellow",
          anchorState: "unresolved",
          anchorConfidence: 0.2,
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          revision: 1,
          schemaVersion: 1,
        },
      ],
    });

    await signInAndAttest(page);
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("button", { name: "Annotations" })
      .click();

    const review = page.getByRole("region", { name: "Annotations review" });
    await review.getByRole("button", { name: "Refresh" }).click();

    await expect(review).toContainText("Initial reading note");
    await expect(review).toContainText("shifted passage");
    await expect(review).toContainText("Unresolved — Repair");

    // Filter by type: highlight
    await page.locator("#review-filter-type").selectOption("highlight");
    await expect(review).toContainText("shifted passage");
    await expect(review).not.toContainText("Initial reading note");

    // Reset type filter and test search filter
    await page.locator("#review-filter-type").selectOption("");
    await page.locator("#review-filter-search").fill("Initial");
    await review.getByRole("button", { name: "Apply" }).click();
    await expect(review).toContainText("Initial reading note");
    await expect(review).not.toContainText("shifted passage");

    // Clear search and test Unresolved only
    await page.locator("#review-filter-search").fill("");
    await review.getByLabel("Unresolved only").check();
    await expect(review).toContainText("Unresolved — Repair");
    await expect(review).not.toContainText("Initial reading note");

    // Uncheck unresolved filter to edit & delete resolved note
    await review.getByLabel("Unresolved only").uncheck();
    const noteItem = review.locator("li", { hasText: "passage one" });
    await noteItem.getByRole("button", { name: "Edit" }).click();
    await page.locator(`#review-note-${resolvedId}`).fill("Updated reading note");
    await noteItem.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => state.patchAnnotationCalls).toBe(1);
    await expect(review).toContainText("Updated reading note");

    // Soft-delete note (tombstone disappears from default list)
    const updatedItem = review.locator("li", { hasText: "Updated reading note" });
    await updatedItem.getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => state.deleteAnnotationCalls).toBe(1);
    await expect(review).not.toContainText("Updated reading note");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("vocabulary tab searches, toggles reviewStatus, deletes entries, and renders zero SRS/flashcard/quiz UI", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const entryId1 = "66666666-6666-4666-8666-666666666661";
    const entryId2 = "66666666-6666-4666-8666-666666666662";

    const state = await setupMockApiAndAuth(page, {
      vocabulary: [
        {
          publicId: entryId1,
          term: "ephemeral",
          normalizedTerm: "ephemeral",
          context: "An ephemeral bloom in monsoon.",
          note: "Lasting for a short time",
          reviewStatus: "new",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          revision: 1,
          schemaVersion: 1,
        },
        {
          publicId: entryId2,
          term: "lucid",
          normalizedTerm: "lucid",
          context: "A lucid explanation.",
          reviewStatus: "saved",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          revision: 1,
          schemaVersion: 1,
        },
      ],
    });

    await signInAndAttest(page);
    await page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("button", { name: "Vocabulary" })
      .click();

    const vocab = page.getByRole("region", { name: "Vocabulary" });
    await vocab.getByRole("button", { name: "Refresh" }).click();

    await expect(vocab).toContainText("ephemeral");
    await expect(vocab).toContainText("lucid");

    // Verify zero SRS / flashcard / quiz UI
    const vocabText = (await vocab.textContent()) ?? "";
    expect(vocabText).not.toMatch(
      /\b(srs|spaced repetition|flashcard|quiz|sm-2|due date|streak)\b/i,
    );

    // Search
    await page.locator("#vocab-search").fill("ephemeral");
    await vocab.getByRole("button", { name: "Search" }).click();
    await expect(vocab).toContainText("ephemeral");
    await expect(vocab).not.toContainText("lucid");

    // Toggle reviewStatus: new -> learning -> saved
    const item = vocab.locator('ul[aria-label="Saved vocabulary terms"] li', {
      hasText: "ephemeral",
    });
    const learningBtn = item.getByRole("button", { name: "learning" });
    const savedBtn = item.getByRole("button", { name: "saved" });
    await expect(item.getByRole("button", { name: "new" })).toHaveAttribute("aria-pressed", "true");

    await learningBtn.click();
    await expect.poll(() => state.patchVocabularyCalls).toBe(1);
    await expect(learningBtn).toHaveAttribute("aria-pressed", "true");

    await savedBtn.click();
    await expect.poll(() => state.patchVocabularyCalls).toBe(2);
    await expect(savedBtn).toHaveAttribute("aria-pressed", "true");

    // Delete entry
    await item.getByRole("button", { name: "Delete" }).click();
    await expect.poll(() => state.deleteVocabularyCalls).toBe(1);
    await expect(vocab).not.toContainText("ephemeral");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("activity and home tabs show honest active_events_capped_idle_v1 stats and reflect updated goals", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (error) => pageErrors.push(error.message));

    const bookId = "44444444-4444-4444-8444-444444444444";
    const state = await setupMockApiAndAuth(page, {
      sessions: [
        {
          publicId: "77777777-7777-4777-8777-777777777771",
          bookId,
          startedAt: ISO_NOW,
          endedAt: ISO_NOW,
          durationMs: 0,
          activeEventCount: 0,
          idleCapSeconds: 120,
          estimationMethod: "active_events_capped_idle_v1",
          pagesRead: 0,
          source: "web",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          schemaVersion: 1,
        },
        {
          publicId: "77777777-7777-4777-8777-777777777772",
          bookId,
          startedAt: ISO_NOW,
          endedAt: "2026-12-27T10:15:00.000Z",
          durationMs: 900_000,
          activeEventCount: 12,
          idleCapSeconds: 120,
          estimationMethod: "active_events_capped_idle_v1",
          startProgress: 0,
          endProgress: 0.25,
          pagesRead: 10,
          source: "web",
          createdAt: ISO_NOW,
          updatedAt: ISO_NOW,
          schemaVersion: 1,
        },
      ],
      goals: {
        dailyTargetMinutes: 20,
        timezone: "UTC",
        updatedAt: ISO_NOW,
        revision: 1,
      },
    });

    await signInAndAttest(page);
    const nav = page.getByRole("navigation", { name: "Primary" });
    await nav.getByRole("button", { name: "Activity" }).click();

    const activity = page.getByRole("region", { name: "Reading Activity" });
    await activity.getByRole("button", { name: "Refresh" }).click();

    await expect(activity).toContainText("active_events_capped_idle_v1");
    await expect(activity).toContainText("15m");
    await expect(activity).toContainText("0s · 0 events");
    await expect(activity).toContainText("12 events");

    // Update goal via GoalsEditor (PUT /api/v1/reading-goals)
    await page.locator("#goal-dailyTargetMinutes").fill("45");
    await page.locator("#goal-dailyTargetPages").fill("25");
    await page.locator("#goal-timezone").fill("Asia/Kolkata");
    await page.getByRole("button", { name: "Save goals" }).click();
    await expect.poll(() => state.putGoalsCalls).toBe(1);

    // Refresh activity so summary.goalProgress reflects updated goals
    await activity.getByRole("button", { name: "Refresh" }).click();

    // Confirm Home reflects updated goal targets & timezone
    await nav.getByRole("button", { name: "Home" }).click();
    const home = page.getByRole("region", { name: "Home" });
    await expect(home).toBeVisible();
    await expect(home).toContainText("15 / 45 min");
    await expect(home).toContainText("10 / 25 pages");
    await expect(home).toContainText("Timezone: Asia/Kolkata");

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
});
