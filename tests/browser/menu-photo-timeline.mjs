import assert from "node:assert/strict";
import {resolve} from "node:path";
import {chromium, expect} from "@playwright/test";
import {fixture, ok} from "../service-fixture.mjs";

const cleanup = [];
const f = await fixture({after: fn => cleanup.push(fn)}, ":memory:", {assetsDir: resolve("dist")});
await new Promise(done => f.app.server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${f.app.server.address().port}`;
let browser;
try {
  browser = await chromium.launch({executablePath: process.env.MALAR_CHROME_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe"});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}});
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin);
  await page.getByLabel("Username", {exact: true}).fill("owner");
  await page.getByLabel("Password", {exact: true}).fill("Plateora123!");
  await page.getByRole("button", {name: "Sign in", exact: true}).click();
  const nav = page.getByRole("navigation", {name: "Main navigation"});
  const goto = name => nav.getByRole("button", {name, exact: true}).click();

  await goto("Point of sale");
  const categoriesBar=page.getByRole("group",{name:"Menu categories"});
  const chooseCategoryAction=async name=>{
    const action=categoriesBar.getByRole("button",{name,exact:true});
    const more=categoriesBar.getByRole("button",{name:"More categories",exact:true});
    await expect.poll(async()=>await action.isVisible()||await more.isVisible()).toBe(true);
    if(!await action.isVisible())await more.click();
    await action.click();
  };
  await chooseCategoryAction("Manage categories");
  const manager = page.getByRole("dialog", {name: "Manage menu categories"});
  await expect(manager.getByRole("button", {name: "Add tag", exact: true})).toHaveCount(0);
  await manager.getByRole("button", {name: "Add category", exact: true}).click();
  await manager.getByLabel("Category name", {exact: true}).fill("Biryani Specials");
  await manager.getByRole("button", {name: "Save", exact: true}).click();
  await manager.getByRole("button", {name: "Done", exact: true}).click();

  await goto("Menu management");
  await page.getByRole("button", {name: "Add item", exact: true}).click();
  await page.getByLabel("Item name", {exact: true}).fill("Photo masala");
  await page.getByLabel("Selling price (₹)", {exact: true}).fill("100");
  const cost = page.getByLabel("Making cost per item (₹)", {exact:true});
  const margin = page.locator(".menu-profit-field output");
  await expect(margin).toHaveText("—");
  await cost.fill("80");
  await expect(margin).toHaveText("+₹20.00");
  await expect(margin).toHaveAttribute("data-sign", "positive");
  await cost.fill("120");
  await expect(margin).toHaveText("−₹20.00");
  await expect(margin).toHaveAttribute("data-sign", "negative");
  await cost.fill("100");
  await expect(margin).toHaveText("₹0.00");
  await expect(margin).toHaveAttribute("data-sign", "neutral");
  await cost.clear();
  const categories = page.getByRole("group", {name: "Additional POS categories"});
  await categories.getByRole("checkbox", {name: "Biryani Specials", exact: true}).check();
  await categories.getByRole("checkbox", {name: "Lunch", exact: true}).check();
  await expect(page.getByLabel("Tax rate (%)", {exact: true})).toHaveCount(0);
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 100;
    const art = canvas.getContext("2d");
    art.fillStyle = "#ff7a00";
    art.fillRect(0, 0, 160, 100);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.getByLabel("Item photo (optional)").setInputFiles({name: "menu-photo.png", mimeType: "image/png", buffer: Buffer.from(png, "base64")});
  await expect(page.getByAltText("Dish photo preview")).toBeVisible();
  await page.getByRole("button", {name: "Save item", exact: true}).click();
  const loadItem = async () => ok(await f.get("/api/bootstrap")).menu.find(item => item.name === "Photo masala");
  await expect.poll(async () => (await loadItem())?.photoUrl).toMatch(/\/photo\?/);
  const item = await loadItem();
  const foreignPhoto = new URL(item.photoUrl, origin);
  foreignPhoto.searchParams.set("outletId", f.otherOutletId);
  assert.equal((await page.request.get(foreignPhoto.href)).status(), 404);
  assert.equal((await fetch(origin + item.photoUrl)).status, 401);

  await goto("Point of sale");
  const card = page.getByRole("button", {name: /^Add Photo masala,/});
  for (const category of ["Biryani Specials", "Lunch"]) {
    await chooseCategoryAction(category);
    await expect(card).toHaveCount(1);
    await expect(card).toBeVisible();
  }
  await expect.poll(() => card.locator("img").evaluate(img => img.complete && img.naturalWidth > 0)).toBe(true);
  await card.click();
  await expect(page.getByText("1 in order", {exact: true})).toBeVisible();
  const setTax = enabled => f.write("/api/outlet-settings", {
    taxConfig: {enabled, priceMode: "inclusive", cgstBps: 250, sgstBps: 250, gstin: "33AAACB2894G1Z9"},
  }, f.owner, "PATCH");
  const createBill = async () => ok(await f.write("/api/orders", {
    orderType: "takeaway", items: [{menuItemId: item.id, quantity: 1}],
  })).order;
  ok(await setTax(true));
  const withGst = await createBill();
  ok(await setTax(false));
  const withoutGst = await createBill();
  await goto("Orders");
  await page.getByRole("button", {name: "Refresh orders", exact: true}).click();
  await page.getByRole("button", {name: "Awaiting payment", exact: true}).click();
  const preview = async order => {
    await page.getByRole("button", {name: `View order ${order.number}`, exact: true}).click();
    await page.getByRole("dialog").getByRole("button", {name: "Preview bill", exact: true}).click();
    return page.getByRole("dialog", {name: "Bill preview"});
  };
  let bill = await preview(withGst);
  await expect(bill.getByText("GSTIN: 33AAACB2894G1Z9", {exact: true})).toBeVisible();
  await expect(bill.getByText("CGST", {exact: true})).toBeVisible();
  await bill.getByRole("button", {name: "Close dialog", exact: true}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Close dialog", exact: true}).click();
  bill = await preview(withoutGst);
  await expect(bill.locator('[data-print-copy="customer-receipt"]')).not.toContainText(/GST/);
  await bill.getByRole("button", {name: "Close dialog", exact: true}).click();
  await page.getByRole("dialog").getByRole("button", {name: "Close dialog", exact: true}).click();
  const timeline = page.getByRole("button", {name: "Choose date range", exact: true});
  assert.ok((await timeline.boundingBox()).x > (await page.getByRole("button", {name: "Refresh orders", exact: true}).boundingBox()).x);
  await timeline.click();
  const dialog = page.getByRole("dialog", {name: "Select reporting dates"});
  for (const name of ["Last 7 days", "Last week", "Last month"]) await expect(dialog.getByRole("button", {name, exact: true})).toBeVisible();
  await dialog.getByRole("button", {name: "Last 7 days", exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(timeline).toHaveText("Last 7 days");
  await timeline.click();
  const from = await dialog.getByLabel("Start date", {exact: true}).inputValue();
  const to = await dialog.getByLabel("End date", {exact: true}).inputValue();
  assert.equal((Date.parse(to) - Date.parse(from)) / 86400000, 6);
  await dialog.getByRole("button", {name: "Custom range", exact: true}).click();
  await dialog.getByLabel("Start date", {exact: true}).fill("2025-08-01");
  await dialog.getByLabel("End date", {exact: true}).fill("2025-12-31");
  await expect(timeline).toHaveText("Last 7 days");
  await dialog.getByRole("button", {name: "Apply dates", exact: true}).click();
  await expect(dialog).toHaveCount(0);
  await expect(timeline).toHaveText("1 Aug 2025 – 31 Dec 2025");
  await goto("Finance");
  const finance = page.locator(".finance-period");
  const onRight = finance.getByRole("button", {name: "Choose date range", exact: true});
  await expect(onRight).toBeVisible();
  assert.ok((await onRight.boundingBox()).x > (await finance.getByRole("button", {name: "Refresh finance", exact: true}).boundingBox()).x);
  assert.deepEqual(errors, []);
  console.log("PASS menu photo upload and POS selection, private photo access, GST receipt toggle, and right-aligned Orders and Finance date presets");
} finally {
  await browser?.close();
  await Promise.all(cleanup.map(run => run()));
}
