import assert from "node:assert/strict";
import {resolve} from "node:path";
import {chromium, expect} from "@playwright/test";
import {fixture, ok} from "../service-fixture.mjs";

const cleanup = [];
const f = await fixture({after: run => cleanup.push(run)}, ":memory:", {assetsDir: resolve("dist")});
ok(await f.write("/api/outlet-settings", {taxConfig: {enabled: false, priceMode: "exclusive"},takeawayPackagingEnabled:true,takeawayPackagingFeePerItemPaise:1000}, f.owner, "PATCH"));
const items = {ready: "Service tea", cook: "Service gravy"};
const ready = ok(await f.write("/api/menu", {name: items.ready, category: "Drinks", pricePaise: 9525, preparationMode: "counter"})).item;
const cook = ok(await f.write("/api/menu", {name: items.cook, category: "Mains", pricePaise: 10000, preparationMode: "kitchen"})).item;
const table = ok(await f.get("/api/bootstrap")).tables.find(row => row.status === "available");
const dineIn = ok(await f.write("/api/orders", {
  orderType: "dine-in", tableId: table.id, items: [{menuItemId: ready.id, quantity: 1}],
})).order;
const servedOrder=ok(await f.write("/api/orders",{
  orderType:"dine-in",tableId:table.id,newTableBill:true,items:[{menuItemId:cook.id,quantity:1}],
})).order;
const served=ok(await f.write("/api/kitchen/"+servedOrder.kitchenTickets[0].id,{status:"ready",complete:true})).order;
const repeated=ok(await f.write("/api/orders/"+served.id+"/items",{
  revision:served.revision,items:[{menuItemId:cook.id,quantity:1},{menuItemId:ready.id,quantity:1}],
})).order;
assert.equal(repeated.kitchenTickets.length,2);
assert.ok(repeated.kitchenTickets.some(ticket=>ticket.kitchenStatus==="ready"&&ticket.items.length===1&&ticket.items[0].quantity===1));
assert.ok(repeated.kitchenTickets.some(ticket=>ticket.kitchenStatus==="pending"&&ticket.items.length===1&&ticket.items[0].quantity===1));
const cookedPickup = ok(await f.write("/api/orders", {
  orderType: "takeaway", payBeforePreparation:true, items: [{menuItemId: cook.id, quantity: 1}],
})).order;
const readyPickup = ok(await f.write("/api/orders", {
  orderType: "takeaway", items: [{menuItemId: ready.id, quantity: 1}],
})).order;

ok(await f.write("/api/orders/"+readyPickup.id+"/pay",{method:"cash"}));
ok(await f.write("/api/orders/"+cookedPickup.id+"/pay",{method:"cash"}));

await new Promise(done => f.app.server.listen(0, "127.0.0.1", done));
let browser;
try {
  browser = await chromium.launch({executablePath: process.env.MALAR_CHROME_EXECUTABLE || "C:/Program Files/Google/Chrome/Application/chrome.exe"});
  const page = await browser.newPage({viewport: {width: 1280, height: 675}});
  await page.addInitScript(() => {
    window.print = () => {
      const table = document.querySelector('[data-print-copy="kitchen-ticket"] table');
      if (table) window.printedKitchenRows = Array.from(table.rows, row => Array.from(row.cells, cell => cell.textContent.trim()));
    };
  });
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${f.app.server.address().port}`);
  await page.getByLabel("Username", {exact: true}).fill("owner");
  await page.getByLabel("Password", {exact: true}).fill("Plateora123!");
  await page.getByRole("button", {name: "Sign in", exact: true}).click();
  const nav = page.getByRole("navigation", {name: "Main navigation"});
  const goto = title => nav.getByRole("button", {name: title, exact: true}).click();

  await goto("Orders");
  await page.getByRole("button",{name:"View order "+repeated.number,exact:true}).click();
  const mixedBill=page.getByRole("dialog",{name:"Order "+repeated.number,exact:true});
  const mixedLines=mixedBill.getByRole("table",{name:"Order items"});
  const gravy=mixedLines.getByRole("row").filter({hasText:items.cook});
  await expect(gravy).toHaveCount(1);
  await expect(gravy.getByRole("cell").nth(2)).toHaveText("2");
  await expect(gravy.getByRole("cell").nth(4)).toHaveText("₹200");
  await expect(gravy.getByText("1 Served")).toBeVisible();
  await expect(gravy.getByRole("button",{name:"Edit quantity for "+items.cook})).toBeVisible();
  await expect(mixedLines.getByRole("row").filter({hasText:items.ready})).toHaveCount(1);
  await mixedBill.getByRole("button",{name:"Add items to this order"}).click();
  await mixedBill.getByLabel("Menu item",{exact:true}).selectOption(ready.id);
  await mixedBill.getByLabel(/Pack for takeaway/).check();
  await expect(mixedBill.locator(".bill-takeaway-option")).toContainText("₹10");
  await mixedBill.getByRole("button",{name:"Add to bill",exact:true}).click();
  const teaRows=mixedLines.getByRole("row").filter({hasText:items.ready});
  await expect(teaRows).toHaveCount(2);
  await expect(teaRows.filter({hasText:"Takeaway"})).toHaveCount(1);
  await expect(mixedBill.locator(".detail-totals")).toContainText("Packaging fee");
  await expect(mixedBill.locator(".detail-total")).toContainText("₹400.50");

  await mixedBill.getByRole("button",{name:"Print KOT",exact:true}).click();
  await expect.poll(() => page.evaluate(() => window.printedKitchenRows?.[0])).toEqual(["S.No","Item Name","QTY"]);
  const printedRows=await page.evaluate(() => window.printedKitchenRows);
  assert.equal(printedRows[1][0],"1");
  assert.match(printedRows[1][1],/Service tea/);
  assert.equal(printedRows[1][2],"1");

  await mixedBill.getByRole("button",{name:"Close dialog",exact:true}).click();
  await page.getByRole("button", {name: `View order ${dineIn.number}`, exact: true}).click();
  const bill = page.getByRole("dialog", {name: `Order ${dineIn.number}`, exact: true});
  await expect(bill.getByRole("button", {name: "Edit bill details", exact: true})).toHaveCount(0);
  await bill.getByRole("button", {name: "Add items to this order", exact: true}).click();
  await bill.getByLabel("Menu item", {exact: true}).selectOption(ready.id);
  await bill.getByRole("button", {name: "Add to bill", exact: true}).click();
  const grouped= bill.getByRole("table",{name:"Order items"});
  const tea=grouped.getByRole("row").filter({hasText:items.ready});
  await expect(tea).toHaveCount(1);
  await expect(tea.getByRole("cell").nth(2)).toHaveText("2");
  await expect(tea.getByRole("cell").nth(3)).toHaveText("₹95.25");
  await expect(tea.getByRole("cell").nth(4)).toHaveText("₹190.50");
  await bill.getByRole("button",{name:"Preview bill",exact:true}).click();
  const receipt=page.locator('[data-print-copy="customer-receipt"]');
  await expect(receipt.getByRole("row").filter({hasText:items.ready})).toHaveCount(1);
  await page.getByRole("button",{name:"Back to bill",exact:true}).click();
  await bill.getByLabel("Apply discount", {exact: true}).check();
  await bill.getByLabel("Discount type", {exact: true}).selectOption("fixed");
  await bill.getByLabel("Discount value", {exact: true}).fill("10");
  await bill.getByRole("button", {name: "Save discount", exact: true}).click();
  await expect(bill.locator(".detail-total")).toContainText("₹180.50");
  await bill.getByLabel("Round to nearest rupee", {exact: true}).check();
  await expect(bill.locator(".detail-total")).toContainText("₹181");
  await bill.getByRole("button", {name: "Settle bill", exact: true}).click();
  const settle = page.getByRole("dialog", {name: "Settle the bill"});
  await expect(settle.locator(".payment-total")).toContainText("₹181");
  await settle.getByRole("button", {name: "Record payment & print", exact: true}).click();
  await expect(settle).toHaveCount(0);

  await page.getByRole("button", {name: "Counter pickup", exact: true}).click();
  await expect(page.getByRole("button", {name: `View order ${readyPickup.number}`, exact: true})).toBeVisible();
  await expect(page.getByRole("button", {name: `View order ${cookedPickup.number}`, exact: true})).toHaveCount(0);
  await goto("Kitchen display");
  const ticket = page.locator(".kitchen-ticket").filter({hasText: cookedPickup.number});
  await ticket.getByRole("button", {name: "Start preparing", exact: true}).click();
  await ticket.getByRole("button", {name: "Mark packed", exact: true}).click();
  await expect(page.locator(".column-served").locator(".kitchen-ticket").filter({hasText: cookedPickup.number})).toBeVisible();
  await expect(page.getByRole("button", {name: "Mark served", exact: true})).toHaveCount(0);
  await goto("Orders");
  await page.getByRole("button", {name: "Counter pickup", exact: true}).click();
  const row = page.getByRole("row").filter({hasText: cookedPickup.number});
  await expect(row).toContainText(items.cook);
  await row.getByRole("button", {name: `View order ${cookedPickup.number}`, exact: true}).click();
  const pickup = page.getByRole("dialog", {name: `Order ${cookedPickup.number}`, exact: true});
  await expect(pickup.getByText("Ready for pickup", {exact: true})).toBeVisible();
  await expect(pickup.getByRole("button", {name: "Mark collected", exact: true})).toHaveCount(0);
  await pickup.getByRole("button",{name:"Close dialog",exact:true}).click();
  await page.getByRole("group",{name:"Filter orders"}).getByRole("button",{name:/^Open /}).click();
  await page.getByRole("button",{name:"View order "+repeated.number,exact:true}).click();
  await mixedBill.getByRole("button",{name:"Edit in POS",exact:true}).click();

  const posLines = page.locator(".order-panel .order-line");
  const savedGravy = posLines.filter({hasText:items.cook});
  await savedGravy.getByRole("button",{name:"Pack for takeaway",exact:true}).click();
  const packing = page.getByRole("dialog",{name:"Pack for takeaway"});
  await expect(packing.getByLabel("Quantity", {exact:true})).toHaveAttribute("max","2");
  await packing.getByRole("button",{name:"Pack selected portions"}).click();
  await expect(savedGravy).toHaveCount(2);
  await expect(savedGravy.first()).toContainText("1×");
  await expect(savedGravy.last()).toContainText("Takeaway");

  const addGravy = page.getByRole("button",{name:"Add "+items.cook+", ₹100",exact:true});
  for (let i = 0; i < 5; i++) await addGravy.click();
  const draftGravy = page.locator(".order-panel .order-line:not(.saved-line)").filter({hasText:items.cook});
  await draftGravy.getByRole("button",{name:"Pack for takeaway",exact:true}).click();
  await packing.getByLabel("Quantity",{exact:true}).fill("2");
  await packing.getByRole("button",{name:"Pack selected portions"}).click();
  await expect(draftGravy).toHaveCount(2);
  await expect(draftGravy.first().locator(".quantity-controls span")).toHaveText("3");
  await expect(draftGravy.first().locator(".line-amount")).toHaveText("₹300");
  await expect(draftGravy.last().locator(".quantity-controls span")).toHaveText("2");
  await expect(draftGravy.last().locator(".line-amount")).toHaveText("₹200");
  await expect(draftGravy.last()).toContainText("Takeaway");
  assert.deepEqual(errors, []);
  console.log("PASS grouped bill items and receipt, separate kitchen tickets, payment, paid counter pickup, and POS packing quantities");
} finally {
  await browser?.close();
  await Promise.all(cleanup.map(run => run()));
}
