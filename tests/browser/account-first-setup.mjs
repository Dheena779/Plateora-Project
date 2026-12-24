import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect } from "@playwright/test";
import { fixture, call, ok } from "../account-setup-fixture.mjs";
const cleanup = [],
  f = await fixture({ after: (fn) => cleanup.push(fn) }),
  first = await f.hub({ assetsDir: resolve("dist") }),
  output = resolve(".test-results/v20-browser");
await mkdir(output, { recursive: true });
const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  }),
  page = await browser.newPage({ viewport: { width: 1440, height: 950 } }),
  errors = [],
  checks = [];
page.setDefaultTimeout(12000);
page.on("pageerror", (e) => errors.push(e.message));
page.on("dialog", (d) => d.accept());
const done = (message) => {
  checks.push(message);
  console.log("PASS " + message);
};
async function signIn(target, base, password) {
  await target.goto(base);
  await expect(
    target.getByRole("heading", { name: "Sign in to PLATEORA", exact: true }),
  ).toBeVisible();
  for (const label of [
    "Central server URL",
    "Activation code",
    "Licence authority public key",
  ])
    await expect(target.getByLabel(label, { exact: true })).toHaveCount(0);
  await target
    .getByLabel("Username", { exact: true })
    .fill(f.restaurant.owners[0].username);
  await target.getByLabel("Password", { exact: true }).fill(password);
  await target.getByRole("button", { name: "Sign in", exact: true }).click();
}
try {
  await page.goto(first.base);
  for (const viewport of [
    { width: 1440, height: 950 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport);
    for (const theme of ["white", "current", "blue-white", "dark"]) {
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
      }, theme);
      await expect(
        page.getByRole("button", { name: "Sign in", exact: true }),
      ).toBeVisible();
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
    }
  }
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "white"));
  await page.screenshot({ path: resolve(output, "sign-in.png") });
  await signIn(page, first.base, "OwnerInitial123!");
  await expect(
    page.getByRole("heading", {
      name: "Choose your personal password",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByLabel("Current password", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByLabel("New password", { exact: true })
    .pressSequentially("OwnerChosen456!", { delay: 10 });
  await page
    .getByLabel("Confirm new password", { exact: true })
    .fill("OwnerChosen456!");
  await page
    .getByRole("button", { name: "Save password and continue", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: f.restaurant.name, exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Activate PLATEORA", exact: true }),
  ).toBeEnabled();
  await page
    .getByLabel("Computer name", { exact: true })
    .fill("First billing PC");
  await page.screenshot({ path: resolve(output, "activate.png") });
  await page
    .getByRole("button", { name: "Activate PLATEORA", exact: true })
    .click();
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Sign in", exact: true }),
  ).toHaveCount(0);
  done(
    "New install uses username/password only, changes the initial password and opens the restaurant without a second sign-in",
  );
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Menu management", exact: true })
    .click();
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await page.getByLabel("Item name", { exact: true }).fill("Recovery biryani");
  await page.getByLabel("Category", { exact: true }).fill("Mains");
  await page.getByLabel("Price (₹)", { exact: true }).fill("250");
  await page
    .getByLabel("Preparation mode", { exact: true })
    .selectOption("both");
  await page.getByRole("button", { name: "Save item", exact: true }).click();
  await expect(
    page.getByRole("cell", { name: /Recovery biryani/ }).first(),
  ).toBeVisible();
  const session = await (
    await page.request.get(first.base + "/api/session")
  ).json();
  const sync = await page.request.post(first.base + "/api/hub/sync", {
    headers: { "X-CSRF-Token": session.csrfToken },
    data: {},
  });
  assert.equal(sync.status(), 200, await sync.text());
  done(
    "Owner creates menu data through the real form and synchronizes it to the central restaurant account",
  );
  const replacement = await f.hub({ assetsDir: resolve("dist") }),
    otherContext = await browser.newContext({
      viewport: { width: 1440, height: 950 },
    }),
    other = await otherContext.newPage();
  other.on("pageerror", (e) => errors.push(e.message));
  await signIn(other, replacement.base, "OwnerChosen456!");
  await expect(
    other.getByRole("heading", {
      name: "Restore your restaurant",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    other.getByRole("button", { name: "Restore my restaurant", exact: true }),
  ).toBeDisabled();
  await expect(
    other.getByText("Registered billing computer: First billing PC", {
      exact: true,
    }),
  ).toBeVisible();
  for (const viewport of [
    { width: 1440, height: 950 },
    { width: 390, height: 844 },
  ]) {
    await other.setViewportSize(viewport);
    for (const theme of ["white", "current", "blue-white", "dark"]) {
      await other.evaluate(
        (theme) => (document.documentElement.dataset.theme = theme),
        theme,
      );
      await expect(
        other.getByRole("button", {
          name: "Restore my restaurant",
          exact: true,
        }),
      ).toBeVisible();
      assert.ok(
        await other.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth + 1,
        ),
      );
    }
  }
  await other.setViewportSize({ width: 1440, height: 950 });
  await other.evaluate(
    () => (document.documentElement.dataset.theme = "white"),
  );
  await other
    .getByLabel("Computer name", { exact: true })
    .fill("Restored billing PC");
  await other
    .getByRole("checkbox", {
      name: "Confirm replacement of old billing computer",
      exact: true,
    })
    .check();
  await other.screenshot({
    path: resolve(output, "restore.png"),
    fullPage: true,
  });
  await other
    .getByRole("button", { name: "Restore my restaurant", exact: true })
    .click();
  await expect(
    other.getByRole("navigation", { name: "Main navigation" }),
  ).toBeVisible();
  await other
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Menu management", exact: true })
    .click();
  await expect(
    other.getByRole("cell", { name: /Recovery biryani/ }).first(),
  ).toBeVisible();
  assert.equal(
    f.cloud.app.db
      .prepare(
        "SELECT COUNT(*) n FROM registered_devices WHERE revoked=0 AND kind='primary'",
      )
      .get().n,
    1,
  );
  done(
    "Replacement requires explicit owner confirmation and restores the synchronized restaurant menu",
  );
  await other.reload();
  await expect(
    other.getByRole("navigation", { name: "Main navigation" }),
  ).toBeVisible();
  await expect(
    other.getByRole("button", { name: "Activate PLATEORA", exact: true }),
  ).toHaveCount(0);
  done(
    "Reload/update reuses the saved profile and does not ask for licence details again",
  );
  ok(
    await call(
      f.cloud.base,
      `/api/platform/restaurants/${f.restaurant.id}/license`,
      { license: { status: "suspended" } },
      f.admin,
      "PATCH",
    ),
  );
  const inactive = await f.hub({ assetsDir: resolve("dist") }),
    inactivePage = await browser.newPage();
  inactivePage.on("pageerror", (e) => errors.push(e.message));
  await signIn(inactivePage, inactive.base, "OwnerChosen456!");
  await expect(
    inactivePage.getByRole("heading", {
      name: "Contact your application administrator",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    inactivePage.getByRole("button", { name: "Activate PLATEORA", exact: true }),
  ).toHaveCount(0);
  ok(
    await call(
      f.cloud.base,
      `/api/platform/restaurants/${f.restaurant.id}/license`,
      { license: { status: "active" } },
      f.admin,
      "PATCH",
    ),
  );
  await inactivePage
    .getByRole("button", { name: "Refresh licence", exact: true })
    .click();
  await expect(
    inactivePage.getByRole("heading", {
      name: "Restore your restaurant",
      exact: true,
    }),
  ).toBeVisible();
  done(
    "Suspended accounts show licence status and refresh after admin renewal without a serial code",
  );
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(output, "verification.json"),
    JSON.stringify(
      { ok: true, checks, themeViewportCombinations: 16, errors },
      null,
      2,
    ),
  );
  await otherContext.close();
} catch (error) {
  await page.screenshot({
    path: resolve(output, "failure.png"),
    fullPage: true,
  });
  await writeFile(
    resolve(output, "failure.json"),
    JSON.stringify({ message: error.message, checks, errors }, null, 2),
  );
  throw error;
} finally {
  await browser.close();
  for (const fn of cleanup.reverse()) await fn();
}
