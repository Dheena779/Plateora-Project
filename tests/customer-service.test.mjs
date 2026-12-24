import test from "node:test";
import assert from "node:assert/strict";
import {day, fixture, ok, denied} from "./service-fixture.mjs";

test("outlet workflow selects dine-in and takeaway ticket routing", async t => {
  const f = await fixture(t);
  const tea = ok(await f.write("/api/menu", {name: "Tea", category: "Drinks", pricePaise: 2000, preparationMode: "counter"})).item;
  const meal = ok(await f.write("/api/menu", {name: "Lunch", category: "Food", pricePaise: 20000, preparationMode: "kitchen"})).item;
  const settings = serviceWorkflow => f.write("/api/outlet-settings", {serviceWorkflow}, f.owner, "PATCH");
  const open = (orderType, menuItemId, extra) => f.write("/api/orders", {orderType, items: [{menuItemId, quantity: 1}], ...extra});
  ok(await settings("counter"));
  const dineIn = ok(await open("dine-in", tea.id)).order;
  const takeaway = ok(await open("takeaway", tea.id, {packagingUsesMenu: true})).order;
  assert.equal(dineIn.collectionToken, dineIn.number);
  assert.equal(dineIn.packagingFeePaise, 0);
  assert.equal(dineIn.kitchenTickets.length, 0);
  assert.equal(takeaway.collectionToken, takeaway.number);
  assert.equal(takeaway.packagingFeePaise, 1000);
  ok(await settings("kitchen"));
  denied(await open("dine-in", tea.id, {fulfillment: "counter"}), 400);
  const kitchen = ok(await open("takeaway", meal.id)).order;
  assert.equal(kitchen.collectionToken, kitchen.number);
  assert.equal(kitchen.kitchenTickets.length, 1);
});

test("operator provisioning selects a food-court workflow with prepaid dine-in and takeaway", async t => {
  const adminEmail = "service-admin@qa.test";
  const adminPassword = "ServiceAdmin123!";
  const initialPassword = "InitialOwner123!";
  const f = await fixture(t, ":memory:", {
    platformEnv: {MALAR_PLATFORM_EMAIL: adminEmail, MALAR_PLATFORM_PASSWORD: adminPassword},
  });
  const admin = await f.login(adminEmail, adminPassword);
  const provision = (code, serviceWorkflow) => f.write("/api/platform/restaurants", {
    businessName: code, ownerName: `${code} owner`, ownerEmail: `${code.toLowerCase()}@qa.test`,
    initialPassword, outletName: code, outletCode: code, serviceWorkflow,
    license: {plan:"Core", status:"active", validUntil:day(30)},
  }, admin);
  denied(await provision("INVALID", "unknown"), 400);
  const {restaurant} = ok(await provision("FOODCOURT", "food-court"));
  assert.equal(restaurant.outlets[0].serviceWorkflow, "food-court");
  assert.equal(ok(await provision("TABLEKOT", "kitchen")).restaurant.outlets[0].serviceWorkflow, "kitchen");

  const {email} = restaurant.owners[0];
  const first = await f.login(email, initialPassword);
  const password = "UpdatedOwner123!";
  ok(await f.write("/api/me/password", {currentPassword:initialPassword, newPassword:password}, first));
  const owner = await f.login(email, password);
  const {id:outletId} = restaurant.outlets[0];
  const write = (path, body) => f.write(path, {...body, outletId}, owner);
  assert.equal(ok(await f.get("/api/bootstrap", owner, {outletId})).outlet.serviceWorkflow, "food-court");
  const ready = ok(await write("/api/menu", {name:"Tea", category:"Drinks", pricePaise:2000, preparationMode:"counter"})).item;
  const cooked = ok(await write("/api/menu", {name:"Gravy", category:"Food", pricePaise:20000, preparationMode:"kitchen"})).item;
  const place = (orderType, item) => write("/api/orders", {orderType, packagingUsesMenu:orderType === "takeaway", items:[{menuItemId:item.id, quantity:1}]});
  const pay = order => write(`/api/orders/${order.id}/pay`, {method:"cash", revision:order.revision, expectedTotalPaise:order.totalPaise});

  for (const type of ["dine-in", "takeaway"]) {
    const order = ok(await place(type, ready)).order;
    assert.equal(order.tableId, null);
    assert.equal(order.prepaidService, true);
    assert.equal(order.collectionStatus, "awaiting_payment");
    assert.equal(order.packagingFeePaise, type === "takeaway" ? 1000 : 0);
    const paid = ok(await pay(order)).order;
    assert.equal(paid.collectionToken, paid.number);
    assert.equal(paid.kitchenTickets.length, 0);
    assert.equal(paid.collectionStatus, "ready_for_collection");
  }

  const waiting = ok(await place("takeaway", cooked)).order;
  assert.equal(waiting.kitchenTickets.length, 0);
  const paid = ok(await pay(waiting)).order;
  assert.equal(paid.collectionStatus, "awaiting_kitchen");
  assert.equal(paid.kitchenTickets.length, 1);
  const complete = ok(await write(`/api/kitchen/${paid.kitchenTickets[0].id}`, {status:"ready", complete:true}));
  assert.equal(complete.order.collectionStatus, "ready_for_collection");
});

test("optional customer rewards accrue on the discounted amount paid and reserve points across open bills", async t => {
  const f = await fixture(t);
  const phone = "9876543210";
  ok(await f.write("/api/outlet-settings", {taxConfig: {enabled: false}}, f.owner, "PATCH"));
  const product = ok(await f.write("/api/menu", {name: "Lunch", category: "Food", pricePaise: 25000, taxBps: 0, preparationMode: "counter"})).item;
  const create = quantity => f.write("/api/orders", {orderType: "dine-in", fulfillment: "counter", items: [{menuItemId: product.id, quantity}]});
  const apply = (order, points, mobile = phone) => f.write(`/api/orders/${order.id}/loyalty`, {revision: order.revision, phone: mobile, name: "Asha", points});
  const pay = (order, extra = {}) => f.write(`/api/orders/${order.id}/pay`, {method: "cash", revision: order.revision, expectedTotalPaise: order.totalPaise, ...extra});
  const lookup = (outletId = f.outletId) => f.get("/api/customers", f.owner, {outletId, phone});
  const first = ok(await create(1)).order;
  denied(await apply(first, 0), 400);
  ok(await f.write("/api/outlet-settings", {loyaltyEnabled: true}, f.owner, "PATCH"));
  assert.equal(ok(await f.get("/api/bootstrap")).outlet.loyaltyEnabled, true);
  const linked = ok(await apply(first, 0, "+91 98765 43210")).order;
  assert.equal(ok(await lookup()).points, 0);
  assert.equal(ok(await pay(linked)).order.totalPaise, 25000);
  assert.equal(ok(await lookup()).points, 10);
  const second = ok(await create(2)).order;
  const redeemed = ok(await apply(second, 10)).order;
  assert.equal(redeemed.totalPaise, 49000);
  assert.equal(ok(await lookup()).points, 0);
  const third = ok(await create(1)).order;
  denied(await apply(third, 1), 409);
  ok(await pay(redeemed));
  const history = ok(await lookup());
  assert.equal(history.points, 19);
  assert.equal(history.name, "Asha");
  assert.deepEqual(history.orders.map(({earned, redeemed}) => [earned, redeemed]), [[19, 10], [10, 0]]);
  const [customer] = ok(await f.get("/api/customers")).customers;
  assert.equal(customer.purchases, 2);
  assert.equal(customer.totalPaise, 74000);
  assert.equal(ok(await lookup(f.otherOutletId)).points, 0);
  assert.equal(ok(await f.get("/api/analytics")).summary.rewardsRedeemedPaise, 1000);
});
