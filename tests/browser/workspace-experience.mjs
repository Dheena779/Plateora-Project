import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { chromium, expect } from "@playwright/test";
import { createApp } from "../../server/app.mjs";
const output = resolve(".test-results/v28-workspace");
await mkdir(output, { recursive: true });
const app = createApp({ dbPath: ":memory:", assetsDir: resolve("dist") });
await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
  }),
  page = await browser.newPage({
    viewport: { width: 1440, height: 1000 },
    reducedMotion: "reduce",
  }),
  errors = [],
  checks = [];
page.on("pageerror", (e) => errors.push(e.message));
async function navigate(name) {
  const open = page.getByRole("button", {
    name: "Open navigation",
    exact: true,
  });
  if (await open.isVisible()) await open.click();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true })
    .click();
}
async function write(path, body) {
  const session = await (await page.request.get(base + "/api/session")).json();
  const res = await page.request.post(base + path, {
    headers: { "X-CSRF-Token": session.csrfToken },
    data: { outletId: session.outlets[0].id, commandId: randomUUID(), ...body },
  });
  assert.equal(res.status(), 200, await res.text());
  return res.json();
}
async function fitted(name, width) {
  await page.evaluate(
    () =>
      new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
  );
  const fit = await page.evaluate(() => ({
    width: innerWidth,
    document: document.documentElement.scrollWidth,
    pageLeft: document.documentElement.getBoundingClientRect().left,
    paneLeft: document.querySelector(".main-content").getBoundingClientRect()
      .left,
    main: document.querySelector(".main-content").clientWidth,
    content: document.querySelector(".main-content").scrollWidth,
  }));
  assert.ok(
    fit.document <= fit.width + 2 &&
      fit.content <= fit.main + 2 &&
      fit.pageLeft >= -1 &&
      fit.paneLeft >= -1,
    JSON.stringify({ name, width, ...fit }),
  );
  checks.push({ name, width, ...fit });
}
try {
  await page.goto(base);
  await page.getByLabel("Username", { exact: true }).fill("owner");
  await page.getByLabel("Password", { exact: true }).fill("Plateora123!");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Point of sale", exact: true }),
  ).toBeVisible();
  const syntheticItem=(await write('/api/menu',{name:'QA plated meal',category:'Meals',pricePaise:25000,vegetarian:true,preparationMode:'counter'})).item;
  const syntheticOrder=(await write('/api/orders',{orderType:'takeaway',items:[{menuItemId:syntheticItem.id,quantity:3}]})).order;
  await write(`/api/orders/${syntheticOrder.id}/pay`,{method:'cash',revision:syntheticOrder.revision,expectedTotalPaise:syntheticOrder.totalPaise});
  await navigate("Dashboard");
  await expect(
    page.getByRole("heading", { name: "Business overview", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Sales performance", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ask PLATEORA", exact: true }).click();
  await page
    .getByLabel("Ask about your business", { exact: true })
    .fill("profit this month");
  await page
    .getByRole("button", { name: "Send business question", exact: true })
    .click();
  await expect(
    page.getByRole("heading", {
      name: "Recorded operating result",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Net sales − recorded recipe cost", { exact: false }),
  ).toBeVisible();
  await page.screenshot({ path: resolve(output, "assistant.png") });
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  checks.push(
    "Local business question returns saved metrics and a recorded-cost explanation",
  );
  await write("/api/staff",{name:"Workspace QA",username:"workspaceqa",password:"Workspace123!",role:"chef",permissions:{},employeeSetup:{mode:"new",department:"Kitchen",jobTitle:"Chef"}});
  await navigate("Tasks & issues");
  await page.getByRole("button", { name: "New project", exact: true }).click();
  await page
    .getByLabel("Project name", { exact: true })
    .fill("Kitchen service");
  await page.getByRole("button", { name: "Save project", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Instant ticket", exact: true }).click();
  await page.getByLabel("Task name", { exact: true }).fill("Opening checks");
  await page.getByRole("checkbox",{name:/Workspace QA/}).check();
  await page.getByLabel("When the employee completes the work").selectOption("review");
  await page
    .getByLabel("Project", { exact: true })
    .selectOption({ label: "Kitchen service" });
  await page.getByRole("button", { name: "Add step", exact: true }).click();
  await page.getByLabel("Step 1", { exact: true }).fill("Clean counter");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Create ticket", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button",{name:"Opening checks",exact:true}).click();
  await page.getByRole("button",{name:"Acknowledge ticket",exact:true}).click();
  await page.getByRole("button", { name: "Start work", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Mark completed", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Mark completed", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Complete every required",
  );
  await page.getByLabel("Clean counter", { exact: false }).check();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page
    .getByRole("button", { name: "Mark completed", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Review & close ticket", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Review & close ticket", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Reopen", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Ticket chat", exact: false }).click();
  await page
    .getByLabel("Message your ticket team", { exact: true })
    .fill("Supervisor reviewed opening checks.");
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await expect(
    page.getByText("Supervisor reviewed opening checks.", { exact: true }),
  ).toBeVisible();
  await page.screenshot({ path: resolve(output, "task-detail.png") });
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  checks.push(
    "Project creation, checklist completion guard, task verification and attributed comments work in the UI",
  );
  await navigate("Operations console");
  await page
    .getByRole("button", { name: "Cash flow & day end", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Open cash drawer", exact: true })
    .click();
  await page.getByLabel("Opening cash (INR)", { exact: true }).fill("1000");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Cash top-up", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cash top-up", exact: true }).click();
  await page.getByLabel("Amount (INR)", { exact: true }).fill("200");
  await page.getByLabel("Reason", { exact: true }).fill("Change float");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Save", exact: true })
    .click();
  await expect(
    page.getByText("₹1,200.00", { exact: true }).first(),
  ).toBeVisible();
  checks.push("Cash drawer opens and top-ups update the expected balance");
  for (const [theme, label] of [
    ["white", "White"],
    ["current", "Current"],
    ["blue-white", "Blue & White"],
    ["dark", "Dark"],
  ]) {
    await page
      .getByRole("combobox", { name: "Choose application theme", exact: true })
      .click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
    for (const width of [1440, 939, 390]) {
      await page.setViewportSize({ width, height: width === 939 ? 533 : 1000 });
      for (const name of [
        "Dashboard",
        "Tasks & issues",
        "Operations console",
      ]) {
        await navigate(name);
        await expect(page.locator(".wx-page")).toBeVisible();
        await fitted(theme + " / " + name, width);
        if (width === 1440 || width === 390)
          await page.screenshot({
            path: resolve(
              output,
              `${theme}-${name.split(" ")[0].toLowerCase()}-${width}.png`,
            ),
          });
      }
    }
  }
  assert.deepEqual(errors, []);
  await writeFile(
    resolve(output, "verification.json"),
    JSON.stringify({ ok: true, checks, errors }, null, 2),
  );
  console.log(JSON.stringify({ ok: true, checks: checks.length, errors }));
} catch (e) {
  await page.screenshot({
    path: resolve(output, "failure.png"),
    fullPage: true,
  });
  await writeFile(
    resolve(output, "failure.json"),
    JSON.stringify({ error: e.stack, checks, errors }, null, 2),
  );
  throw e;
} finally {
  await browser.close();
  await app.close();
}
