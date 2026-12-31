import { expect, test } from "@playwright/test";

test("serves clean pathname URLs for legal routes, preserves reloads, and handles Back/Forward", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "A quiet home for every book you read." }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/signin$/);
  await expect(page.getByRole("heading", { name: "Lector" })).toBeVisible();

  await page.getByRole("link", { name: "Privacy Policy" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  expect(page.url()).not.toContain("#");
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();

  // Reloading directly on /privacy must preserve Privacy Policy
  await page.reload();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();

  // Navigate to Terms of Service
  await page.getByRole("link", { name: "Terms of Service" }).click();
  await expect(page).toHaveURL(/\/terms$/);
  await expect(page.getByRole("heading", { name: "Terms of Service" })).toBeVisible();

  // Browser Back returns to /privacy, then /signin, and Forward returns to /privacy
  await page.goBack();
  await expect(page).toHaveURL(/\/privacy$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/signin$/);
  await page.goForward();
  await expect(page).toHaveURL(/\/privacy$/);
});

test("upgrades legacy #/privacy and #/settings URLs automatically to real pathnames", async ({
  page,
}) => {
  await page.goto("/#/privacy");
  await expect(page).toHaveURL(/\/privacy$/);
  expect(page.url()).not.toContain("#");
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();

  await page.goto("/#/settings");
  await expect(page).toHaveURL(/\/settings$/);
  expect(page.url()).not.toContain("#");
});

test("direct landing on /privacy uses in-app Back fallback to /", async ({ page }) => {
  await page.goto("/privacy");
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();

  await page.getByRole("button", { name: "Back" }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: "A quiet home for every book you read." }),
  ).toBeVisible();
});

test("unknown paths render Neo-Swiss 404 page, preserve reloads, and navigate cleanly", async ({
  page,
}) => {
  await page.goto("/missing-reading-list");
  await expect(page).toHaveURL(/\/missing-reading-list$/);
  await expect(page.getByRole("heading", { name: "This page isn’t on the shelf" })).toBeVisible();
  await expect(page.getByText("/missing-reading-list")).toBeVisible();

  await page.reload();
  await expect(page.getByRole("heading", { name: "This page isn’t on the shelf" })).toBeVisible();

  await page.getByRole("link", { name: "Privacy Policy" }).first().click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "Privacy Policy" })).toBeVisible();

  await page.goBack();
  await expect(page.getByRole("heading", { name: "This page isn’t on the shelf" })).toBeVisible();

  await page.getByRole("button", { name: "Go home" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole("heading", { name: "A quiet home for every book you read." }),
  ).toBeVisible();
});

test("explicit error routes and /error/<code> aliases render matching error pages", async ({
  page,
}) => {
  const cases: Array<{ path: string; heading: string }> = [
    { path: "/401", heading: "Your reading session ended" },
    { path: "/403", heading: "This shelf is closed" },
    { path: "/404", heading: "This page isn’t on the shelf" },
    { path: "/500", heading: "Something went awry" },
    { path: "/503", heading: "Taking a brief pause" },
    { path: "/offline", heading: "You appear to be offline" },
    { path: "/error/503", heading: "Taking a brief pause" },
  ];

  for (const { path, heading } of cases) {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  }
});

test("legacy #/unknown hash upgrades to clean pathname and renders 404", async ({ page }) => {
  await page.goto("/#/does-not-exist");
  await expect(page).toHaveURL(/\/does-not-exist$/);
  expect(page.url()).not.toContain("#");
  await expect(page.getByRole("heading", { name: "This page isn’t on the shelf" })).toBeVisible();
});
