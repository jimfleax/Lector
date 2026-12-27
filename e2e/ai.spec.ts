import { type ChildProcess, spawn } from "node:child_process";
import { type Page, expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4180;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-phase6-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-phase6-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const ACCOUNT_A_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ACCOUNT_B_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";
const TEST_BOOK_ID = "44444444-4444-4444-8444-444444444444";
const ISO_NOW = "2026-12-27T10:00:00.000Z";
const CONSENT_VERSION = "2026-12-v1";

const FULL_BOOK_TEXT =
  "Chapter One. The ephemeral morning mist drifted quietly across the valley while birds sang from the tall cedar trees beyond the river bank.";
const SELECTED_WORD = "ephemeral";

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

function buildBookRecord() {
  return {
    publicId: TEST_BOOK_ID,
    title: "Valley Notes",
    authors: ["Test Author"],
    format: "txt" as const,
    originalFileName: "valley-notes.txt",
    sources: [{ kind: "web_upload" as const, importedAt: ISO_NOW }],
    status: "reading" as const,
    createdAt: ISO_NOW,
    updatedAt: ISO_NOW,
  };
}

function buildCapabilitiesData() {
  return {
    available: true,
    consentVersion: CONSENT_VERSION,
    policyVersion: "v1",
    tasks: { define: true, explain: true, translate: true, summarize: true },
    limits: {
      defineMaxChars: 120,
      explainMaxChars: 1500,
      translateMaxChars: 1500,
      summarizeMaxChars: 6000,
      longPassageThresholdChars: 1200,
      maxContextBeforeChars: 400,
      maxContextAfterChars: 400,
      maxCombinedInputChars: 6800,
    },
    retentionDisclosure:
      "Only the selected snippet is sent to an external AI provider. Providers may retain snippets per their policy.",
    disclosureWarnings: ["Do not send sensitive personal information."],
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

async function setupBaseMockRoutes(
  page: Page,
  options: {
    getCurrentAccount: () => TestAccount;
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
          user: buildUserProfile(account, { adultAttestedAt: null, policyVersion: null }),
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

  await page.route("**/api/v1/books", async (route) => {
    if (route.request().method() === "POST") {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({
          data: buildBookRecord(),
          meta: { requestId: TEST_REQUEST_ID },
        }),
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

  await page.route("**/api/v1/ai/capabilities", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: buildCapabilitiesData(),
        meta: { requestId: TEST_REQUEST_ID },
      }),
    });
  });
}

async function signInAndAttest(page: Page, navigate = true): Promise<void> {
  if (navigate) {
    await page.goto(TEST_WEB_ORIGIN);
  }
  await page
    .getByTestId("google-signin-button-container")
    .getByRole("button", { name: "Sign in with Google" })
    .click();
  await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
  await page.getByRole("checkbox", { name: /18\+/i }).check();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("navigation", { name: "Primary" })).toBeVisible();
}

async function importAndOpenTxtBook(page: Page): Promise<void> {
  await page.locator("#lector-import-file").setInputFiles({
    name: "valley-notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from(FULL_BOOK_TEXT, "utf-8"),
  });
  await expect(page.getByText("Valley Notes")).toBeVisible();
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByTestId("reader-surface")).toBeVisible();
  await expect(page.getByTestId("reader-surface")).toContainText(SELECTED_WORD);
}

async function selectWordInReader(page: Page, word: string): Promise<void> {
  await page.evaluate((target) => {
    const surface = document.querySelector('[data-testid="reader-surface"]');
    if (!surface?.firstChild) {
      throw new Error("reader-surface text node missing");
    }
    const walker = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const content = node.textContent ?? "";
      const index = content.indexOf(target);
      if (index !== -1) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + target.length);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        surface.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return;
      }
      node = walker.nextNode();
    }
    throw new Error(`Word not found in reader-surface: ${target}`);
  }, word);
  await expect(page.getByRole("group", { name: "AI actions" })).toBeVisible();
}

test.describe("Phase 6 AI reader flow E2E", () => {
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

  test("zero silent send, payload audit, Step 0 local cache hit, account isolation, and zero OpenRouter refs", async ({
    page,
  }) => {
    let currentAccount: TestAccount = ACCOUNT_A;
    const aiRequests: Array<{
      body: Record<string, unknown>;
      csrfHeader: string | undefined;
    }> = [];

    await setupBaseMockRoutes(page, { getCurrentAccount: () => currentAccount });

    await page.route("**/api/v1/ai/requests", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const headers = route.request().headers();
      aiRequests.push({ body, csrfHeader: headers["x-csrf-token"] });

      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            requestId: body.requestId,
            task: body.task,
            outputText: "Lasting for a very short time.",
            cacheScope: "shared_public",
            cacheTier: "none",
            cacheHit: false,
            modelId: "gateway-text-small",
            providerSlug: "lector-ai",
            retentionClass: "safety_only_disclosed",
            remainingDailyForTask: 9,
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await signInAndAttest(page);
    await importAndOpenTxtBook(page);
    await selectWordInReader(page, SELECTED_WORD);

    // 1. Zero silent send: clicking Define opens consent dialog, 0 POSTs yet
    await page.getByRole("button", { name: "Define", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Confirm AI request (define)");
    await expect(dialog).toContainText(SELECTED_WORD);
    await expect(dialog).toContainText("Only this selected snippet is sent");
    expect(aiRequests).toHaveLength(0);

    // Confirm sends exactly 1 POST with minimal audited payload
    await dialog.getByRole("button", { name: "Send to AI" }).click();
    const resultPanel = page.getByRole("region", { name: "AI result" });
    await expect(resultPanel).toBeVisible();
    await expect(resultPanel).toContainText("Lasting for a very short time.");
    await expect(resultPanel).toContainText("live");

    // 2. Payload audit
    expect(aiRequests).toHaveLength(1);
    const firstReq = aiRequests[0];
    expect(firstReq).toBeDefined();
    expect(firstReq?.body.task).toBe("define");
    expect(firstReq?.body.selectedText).toBe(SELECTED_WORD);
    expect(firstReq?.body.selectedText).not.toBe(FULL_BOOK_TEXT);
    expect(firstReq?.body.consentVersion).toBe(CONSENT_VERSION);
    expect(firstReq?.csrfHeader).toBe(TEST_CSRF_TOKEN);
    expect(firstReq?.body).not.toHaveProperty("model");
    expect(firstReq?.body).not.toHaveProperty("modelId");
    expect(firstReq?.body).not.toHaveProperty("provider");
    expect(firstReq?.body).not.toHaveProperty("providerSlug");
    expect(firstReq?.body).not.toHaveProperty("ownerId");

    // Zero OpenRouter references anywhere in DOM
    const domHtmlA = await page.content();
    expect(domHtmlA.toLowerCase()).not.toContain("openrouter");

    // 3. Step 0 local cache hit: close and request exact same word/task again -> 0 new POSTs
    await resultPanel.getByRole("button", { name: "Close" }).click();
    await expect(resultPanel).toBeHidden();
    await page.getByRole("button", { name: "Define", exact: true }).click();
    await expect(resultPanel).toBeVisible();
    await expect(resultPanel).toContainText("local cache");
    await expect(resultPanel).toContainText("Lasting for a very short time.");
    await expect(page.getByRole("dialog")).toBeHidden();
    expect(aiRequests).toHaveLength(1);

    // 4. Account isolation: sign out Account A, sign in Account B -> cache miss!
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();

    currentAccount = ACCOUNT_B;
    await signInAndAttest(page, false);
    await importAndOpenTxtBook(page);
    await selectWordInReader(page, SELECTED_WORD);
    await page.getByRole("button", { name: "Define", exact: true }).click();

    // Must open consent dialog (NOT Account A's cached result)
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page.getByRole("region", { name: "AI result" })).toBeHidden();
    await page.getByRole("button", { name: "Send to AI" }).click();
    await expect(page.getByRole("region", { name: "AI result" })).toContainText("live");
    expect(aiRequests).toHaveLength(2);
  });

  test("XSS safety: renders HTML/script payloads as literal plain text", async ({ page }) => {
    const xssPayload = "<img src=x onerror=alert(1)><script>window.__xss=true</script>hello";
    const dialogs: string[] = [];
    page.on("dialog", (d) => {
      dialogs.push(d.message());
      void d.dismiss();
    });

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/ai/requests", async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: {
            requestId: body.requestId,
            task: body.task,
            outputText: xssPayload,
            cacheScope: "user_private",
            cacheTier: "none",
            cacheHit: false,
            modelId: "gateway-text-small",
            providerSlug: "lector-ai",
            retentionClass: "safety_only_disclosed",
          },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await signInAndAttest(page);
    await importAndOpenTxtBook(page);
    await selectWordInReader(page, SELECTED_WORD);
    await page.getByRole("button", { name: "Explain", exact: true }).click();
    await page.getByRole("button", { name: "Send to AI" }).click();

    const resultPanel = page.getByRole("region", { name: "AI result" });
    await expect(resultPanel).toBeVisible();
    await expect(resultPanel).toContainText(xssPayload);

    const xssFlag = await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss);
    expect(xssFlag).toBeUndefined();
    expect(dialogs).toEqual([]);
  });

  test("non-blocking failure UX for 429 AI_QUOTA_EXCEEDED and 503 AI_UNAVAILABLE", async ({
    page,
  }) => {
    let callCount = 0;

    await setupBaseMockRoutes(page, { getCurrentAccount: () => ACCOUNT_A });
    await page.route("**/api/v1/ai/requests", async (route) => {
      callCount += 1;
      if (callCount === 1) {
        await route.fulfill({
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": "45",
          },
          body: JSON.stringify({
            error: {
              code: "AI_QUOTA_EXCEEDED",
              message: "Daily AI quota exceeded. Please try again later.",
              requestId: TEST_REQUEST_ID,
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "AI_UNAVAILABLE",
            message: "AI service is temporarily unavailable.",
            requestId: TEST_REQUEST_ID,
          },
        }),
      });
    });

    await signInAndAttest(page);
    await importAndOpenTxtBook(page);
    await selectWordInReader(page, SELECTED_WORD);

    // 429 AI_QUOTA_EXCEEDED
    await page.getByRole("button", { name: "Define", exact: true }).click();
    await page.getByRole("button", { name: "Send to AI" }).click();

    const statusBanner = page.getByRole("status");
    await expect(statusBanner).toContainText("Daily AI quota exceeded.");
    await expect(statusBanner).toContainText("Try again in 45 seconds.");
    // Reader remains open and usable
    await expect(page.getByTestId("reader-surface")).toBeVisible();
    await expect(page.getByTestId("reader-surface")).toContainText(SELECTED_WORD);

    // Retry triggers 503 AI_UNAVAILABLE
    await statusBanner.getByRole("button", { name: "Retry" }).click();
    await expect(statusBanner).toContainText("AI service is temporarily unavailable.");
    await expect(page.getByTestId("reader-surface")).toBeVisible();

    const domHtml = await page.content();
    expect(domHtml.toLowerCase()).not.toContain("openrouter");
  });
});
