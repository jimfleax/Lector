import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Mirrors SERVER_SECRET_KEY_NAMES in apps/web/src/env.ts to keep E2E specs self-contained.
const SERVER_SECRET_KEY_NAMES = [
  "BACKUP_ENCRYPTION_KEY",
  "DRIVE_TOKEN_ENCRYPTION_KEY",
  "GOOGLE_CLIENT_SECRET",
  "MONGODB_URI",
  "OPENROUTER_API_KEY",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "SESSION_SECRET",
] as const;

const viewports = [
  { name: "desktop", width: 1280, height: 720 },
  { name: "mobile", width: 390, height: 844 },
] as const;

for (const viewport of viewports) {
  test(`web shell renders cleanly on ${viewport.name} (${viewport.width}x${viewport.height})`, async ({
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

    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/");

    await expect(
      page.getByRole("heading", { name: "A quiet home for every book you read." }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Sign in" })).toBeVisible();

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(hasHorizontalOverflow, "page should not overflow horizontally").toBe(false);

    expect(consoleErrors, "expected 0 console errors").toEqual([]);
    expect(pageErrors, "expected 0 uncaught page errors").toEqual([]);
  });
}

test("built web JS bundle contains no server secret env names", () => {
  const assetsDir = path.resolve(process.cwd(), "apps/web/dist/assets");
  const jsFiles = readdirSync(assetsDir).filter((file) => file.endsWith(".js"));

  expect(jsFiles.length, "expected built JS assets in apps/web/dist/assets").toBeGreaterThan(0);

  const leaks: Array<{ file: string; keys: string[] }> = [];
  for (const file of jsFiles) {
    const content = readFileSync(path.join(assetsDir, file), "utf8");
    const foundKeys = SERVER_SECRET_KEY_NAMES.filter((key) => content.includes(key));
    if (foundKeys.length > 0) {
      leaks.push({ file, keys: foundKeys });
    }
  }

  expect(leaks, "built web bundle must not reference server secret env names").toEqual([]);
});
