import test from "node:test";
import assert from "node:assert/strict";
import {fixture, ok} from "./service-fixture.mjs";

test("outlet GST applies equally to new menu items and disabling it changes only new bills", async t => {
  const f = await fixture(t);
  const first = ok(await f.write("/api/menu", {name: "Gravy", category: "Mains", pricePaise: 10000, taxBps: 1800})).item;
  const second = ok(await f.write("/api/menu", {name: "Tea", category: "Drinks", pricePaise: 10000, taxBps: 0})).item;
  const settings = taxConfig => f.write("/api/outlet-settings", {taxConfig}, f.owner, "PATCH");
  await settings({enabled: true, cgstBps: 150, sgstBps: 150, gstin: "33AAACB2894G1Z9"});
  const create = () => f.write("/api/orders", {orderType: "takeaway", items: [first, second].map(item => ({menuItemId: item.id, quantity: 1}))});
  const taxed = ok(await create()).order;
  assert.equal(taxed.totalPaise, 20600);
  assert.deepEqual(taxed.items.map(item => item.taxBps), [300, 300]);
  assert.equal(taxed.taxConfig.gstin, "33AAACB2894G1Z9");
  ok(await f.write(`/api/orders/${taxed.id}/pay`, {method: "cash"}));
  ok(await settings({enabled: false, priceMode: "inclusive"}));
  const zero = ok(await create()).order;
  assert.equal(zero.totalPaise, 20000);
  assert.equal(zero.taxPaise, 0);
  assert.equal(zero.taxMode, "exclusive");
  assert.equal(zero.taxConfig.enabled, false);
  const historical = ok(await f.get("/api/bootstrap")).orders.find(order => order.id === taxed.id);
  assert.equal(historical.taxPaise, 600);
  assert.equal(historical.taxConfig.enabled, true);
});
