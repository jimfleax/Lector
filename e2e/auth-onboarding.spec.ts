import { type ChildProcess, spawn } from "node:child_process";
import { expect, test } from "@playwright/test";

const TEST_WEB_PORT = 4174;
const TEST_WEB_ORIGIN = `http://127.0.0.1:${TEST_WEB_PORT}`;
const TEST_GOOGLE_CLIENT_ID = "e2e-test-client-id.apps.googleusercontent.com";
const TEST_CSRF_TOKEN = "e2e-csrf-token-123456";
const TEST_REQUEST_ID = "11111111-1111-4111-8111-111111111111";
const TEST_USER_ID = "22222222-2222-4222-8222-222222222222";
const TEST_SESSION_ID = "33333333-3333-4333-8333-333333333333";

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

test("logged-out view renders Lector heading, Google sign-in entry, India alpha notice, and Drive-optional copy", async ({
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

  await page.goto("/");

  await expect(page.getByRole("heading", { name: "Lector" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect(page.getByText(/India-first non-commercial alpha/i)).toBeVisible();
  await expect(page.getByText(/Google Drive is optional/i)).toBeVisible();

  expect(consoleErrors, "expected 0 console errors").toEqual([]);
  expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
});

test.describe("mocked Google sign-in and minimal 18+ onboarding flow", () => {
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

  test("unattested sign-in shows 18+ checkbox without DOB/ID inputs, sends X-CSRF-Token on PATCH & logout", async ({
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

    let patchCsrfHeader: string | undefined;
    let patchBody: Record<string, unknown> | undefined;
    let logoutCsrfHeader: string | undefined;
    let googleAuthCalls = 0;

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
      googleAuthCalls += 1;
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
      patchCsrfHeader = route.request().headers()["x-csrf-token"];
      patchBody = route.request().postDataJSON() as Record<string, unknown>;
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

    await page.route("**/api/v1/auth/logout", async (route) => {
      logoutCsrfHeader = route.request().headers()["x-csrf-token"];
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          data: { revoked: true },
          meta: { requestId: TEST_REQUEST_ID },
        }),
      });
    });

    await page.goto(TEST_WEB_ORIGIN);

    const signInButton = page.getByTestId("google-signin-button-container").getByRole("button", {
      name: "Sign in with Google",
    });
    await expect(signInButton).toBeEnabled();
    await signInButton.click();

    await expect(page.getByRole("heading", { name: "Before you start" })).toBeVisible();
    expect(googleAuthCalls).toBe(1);

    const checkbox = page.getByRole("checkbox", { name: /18\+/i });
    await expect(checkbox).toBeVisible();
    await expect(page.getByText(/alpha policy/i)).toBeVisible();

    await expect(page.locator('input[type="date"]')).toHaveCount(0);
    await expect(page.getByLabel(/date of birth|dob|aadhaar|passport|pan|id number/i)).toHaveCount(
      0,
    );

    const continueButton = page.getByRole("button", { name: "Continue" });
    await expect(continueButton).toBeDisabled();

    await checkbox.check();
    await expect(continueButton).toBeEnabled();
    await continueButton.click();

    await expect(page.getByRole("heading", { name: /Welcome, Asha Reader/i })).toBeVisible();
    await expect(page.getByText(/Your Lector account is ready/i)).toBeVisible();

    expect(patchCsrfHeader).toBe(TEST_CSRF_TOKEN);
    expect(patchBody?.attestAdult).toBe(true);
    expect(typeof patchBody?.acceptAlphaPolicyVersion).toBe("string");

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
    expect(logoutCsrfHeader).toBe(TEST_CSRF_TOKEN);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });

  test("fallback button resets busy and shows error when GIS prompt returns notDisplayed", async ({
    page,
  }) => {
    await page.route("https://accounts.google.com/gsi/client", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/javascript",
        body: `
          window.google = {
            accounts: {
              id: {
                initialize() {},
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

    await page.goto(TEST_WEB_ORIGIN);

    const fallbackButton = page.getByRole("button", { name: "Sign in with Google" });
    await expect(fallbackButton).toBeEnabled();
    await fallbackButton.click();

    await expect(page.getByRole("alert")).toContainText(/could not be displayed/i);
    await expect(fallbackButton).toBeEnabled();
  });

  test("fallback button stays enabled and shows error when GIS script fails to load", async ({
    page,
  }) => {
    await page.route("https://accounts.google.com/gsi/client", async (route) => {
      await route.abort("failed");
    });

    await page.goto(TEST_WEB_ORIGIN);

    const fallbackButton = page.getByRole("button", { name: "Sign in with Google" });
    await expect(page.getByRole("alert")).toContainText(/could not be loaded/i);
    await expect(fallbackButton).toBeEnabled();
  });
});
