import assert from "node:assert/strict";
import test from "node:test";
import { denied, fixture, ok } from "./service-fixture.mjs";

test("menu extras are optional, priced on the server, and retained on bills and kitchen tickets", async t => {
  const f = await fixture(t);
  ok(await f.write("/api/outlet-settings", {
    taxConfig: {enabled: false, priceMode: "exclusive"},
    takeawayPackagingEnabled: false,
  }, f.owner, "PATCH"));
  const cheese = {id: "cheese", name: "Cheese", pricePaise: 1000};
  const spicy = {id: "spicy", name: "Spicy", pricePaise: 0};
  const {item} = ok(await f.write("/api/menu", {
    name: "Maagi", category: "Mains", pricePaise: 3000, extras: [cheese, spicy],
  }));
  const tableId = ok(await f.get("/api/bootstrap")).tables.find(table => table.status === "available")?.id ??
    ok(await f.get("/api/bootstrap")).tables[0].id;
  const createOrder = items => f.write("/api/orders", {orderType: "dine-in", tableId, items});
  const plain = {menuItemId: item.id, quantity: 1};
  const withCheese = {...plain, quantity: 2, extraIds: ["cheese", "spicy"], expectedExtrasPaise: 1000};
  denied(await createOrder([{...plain, extraIds: ["unknown"]}]), 409);
  denied(await createOrder([{...plain, extraIds: ["cheese", "cheese"]}]), 400);
  denied(await createOrder([{...withCheese, expectedExtrasPaise: 1}]), 409);
  const {order} = ok(await createOrder([plain, withCheese]));
  assert.equal(order.totalPaise, 11000);
  assert.deepEqual(order.items.map(line => [line.pricePaise, line.extras]), [[3000, []], [4000, [cheese, spicy]]]);
  assert.deepEqual(order.kitchenTickets[0].items[1].extras, [cheese, spicy]);

  ok(await f.write("/api/menu/" + item.id, {extras: [{...cheese, pricePaise: 1500}, spicy]}, f.owner, "PATCH"));
  const add = items => f.write("/api/orders/" + order.id + "/items", {revision: order.revision, items});
  denied(await add([withCheese]), 409);
  const added = ok(await add([{...withCheese, quantity: 1, expectedExtrasPaise: 1500}])).order;
  assert.deepEqual(added.items.map(line => line.pricePaise), [3000, 4000, 4500]);

  const packed = ok(await f.write("/api/orders/" + order.id + "/pack-items", {
    revision: added.revision, lines: [{itemId: order.items[1].id, quantity: 1}],
  })).order;
  const takeaway = packed.items.find(line => line.takeawayAddon);
  assert.equal(takeaway.pricePaise, 4000);
  assert.deepEqual(takeaway.extras, [cheese, spicy]);
  assert.equal(packed.totalPaise, 15500);
});
