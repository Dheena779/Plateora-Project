import {planName} from '../server/plan-features.mjs';
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../server/app.mjs";

const PASSWORD = "Plateora123!";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "plateora-api-test-"));
  const dbPath = join(directory, "test.sqlite");
  let app;
  const context = { directory, dbPath };
  context.start = async () => {
    app = await createApp({ dbPath });
    app.server.listen(0, "127.0.0.1");
    await once(app.server, "listening");
    context.base = `http://127.0.0.1:${app.server.address().port}`;
  };
  context.stop = async () => {
    if (app) {
      const current = app;
      app = undefined;
      await current.close();
    }
  };
  t.after(async () => {
    await context.stop();
    await rm(directory, { recursive: true, force: true });
  });
  await context.start();
  context.request = async (path, options = {}) => {
    const {
      client,
      body,
      rawBody,
      csrf = true,
      headers: extraHeaders = {},
      ...rest
    } = options;
    const headers = { ...extraHeaders };
    if (client?.cookie) headers.Cookie = client.cookie;
    if (client?.csrfToken && csrf) headers["X-CSRF-Token"] = client.csrfToken;
    const hasBody = body !== undefined || rawBody !== undefined;
    if (hasBody) headers["Content-Type"] = "application/json";
    const response = await fetch(`${context.base}${path}`, {
      ...rest,
      method: rest.method ?? (hasBody ? "POST" : "GET"),
      headers,
      body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    const content = await response.text();
    let parsed;
    try {
      parsed = content ? JSON.parse(content) : null;
    } catch {
      assert.fail(
        `Expected JSON for ${path}, received ${content.slice(0, 180)}`,
      );
    }
    return { status: response.status, body: parsed, headers: response.headers };
  };
  context.login = async (role = "owner") => {
    const response = await context.request("/api/login", {
      body: { email: `${role}@plateora.local`, password: PASSWORD },
    });
    assert.equal(
      response.status,
      200,
      `Login failed: ${JSON.stringify(response.body)}`,
    );
    assert.equal(response.body.user.role, role);
    assert.ok(response.body.csrfToken);
    const setCookie = response.headers.get("set-cookie");
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=(Strict|Lax)/i);
    return { ...response.body, cookie: setCookie.split(";")[0] };
  };
  context.bootstrap = async (client, outletId = client.outlets[0].id) => {
    const response = await context.request(
      `/api/bootstrap?outletId=${encodeURIComponent(outletId)}`,
      { client },
    );
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  };
  context.owner = await context.login();
  context.outletId = context.owner.outlets[0].id;
  context.bootstrapData = await context.bootstrap(context.owner);
  context.menuItem = context.bootstrapData.menu.find((item) => item.available);
  assert.ok(context.menuItem, "Seed must include an available menu item");
  context.orderBody = (overrides = {}) => ({
    outletId: context.outletId,
    commandId: randomUUID(),
    orderType: "takeaway",
    tableId: null,
    customerName: "Integration test guest",
    notes: "",
    items: [
      { menuItemId: context.menuItem.id, quantity: 2, notes: "Less spicy" },
    ],
    ...overrides,
  });
  context.createOrder = async (overrides = {}, client = context.owner) => {
    const response = await context.request("/api/orders", {
      client,
      body: context.orderBody(overrides),
    });
    assert.ok(
      [200, 201].includes(response.status),
      JSON.stringify(response.body),
    );
    return response.body.order;
  };
  return context;
}

function failure(response, expectedStatuses = [400, 403, 404, 409, 422]) {
  assert.ok(
    expectedStatuses.includes(response.status),
    `Expected failure; received ${response.status}: ${JSON.stringify(response.body)}`,
  );
  assert.equal(typeof response.body.error, "string");
  assert.ok(response.body.error.length > 0);
}

test("session authentication, CSRF, trusted origin and logout protect mutations", async (t) => {
  const f = await fixture(t);
  const anonymous = await f.request("/api/session");
  failure(anonymous, [401]);
  const wrongPassword = await f.request("/api/login", {
    body: { email: "owner@plateora.local", password: "incorrect" },
  });
  failure(wrongPassword, [401]);
  const session = await f.request("/api/session", { client: f.owner });
  assert.equal(session.status, 200);
  assert.equal(session.body.user.id, f.owner.user.id);
  assert.equal(session.body.user.passwordHash, undefined);
  const missingCsrf = await f.request("/api/orders", {
    client: f.owner,
    csrf: false,
    body: f.orderBody(),
  });
  failure(missingCsrf, [403]);
  const wrongOrigin = await f.request("/api/orders", {
    client: f.owner,
    body: f.orderBody(),
    headers: { Origin: "https://untrusted.example" },
  });
  failure(wrongOrigin, [403]);
  const logout = await f.request("/api/logout", {
    client: f.owner,
    method: "POST",
  });
  assert.equal(logout.status, 200);
  failure(await f.request("/api/session", { client: f.owner }), [401]);
});

test("cashier account is restricted to its outlet and cannot administer menus, plans or delivery simulation", async (t) => {
  const f = await fixture(t);
  assert.ok(f.owner.outlets.length >= 2);
  const cashier = await f.login("cashier");
  assert.equal(cashier.outlets.length, 1);
  assert.equal(cashier.outlets[0].id, f.outletId);
  const foreignOutlet = f.owner.outlets.find(
    (outlet) => outlet.id !== f.outletId,
  );
  failure(
    await f.request(`/api/bootstrap?outletId=${foreignOutlet.id}`, {
      client: cashier,
    }),
    [403, 404],
  );
  failure(
    await f.request(`/api/reports?outletId=${foreignOutlet.id}`, {
      client: cashier,
    }),
    [403, 404],
  );
  failure(
    await f.request("/api/orders", {
      client: cashier,
      body: f.orderBody({ outletId: foreignOutlet.id }),
    }),
    [403, 404],
  );
  for (const [path, body, method] of [
    [
      "/api/menu",
      {
        outletId: f.outletId,
        name: "Forbidden item",
        category: "Mains",
        pricePaise: 10000,
        vegetarian: true,
      },
      "POST",
    ],
    [
      `/api/menu/${f.menuItem.id}`,
      { outletId: f.outletId, available: false },
      "PATCH",
    ],
    [
      "/api/subscription",
      { outletId: f.outletId, plan: "Scale", status: "active" },
      "POST",
    ],
    [
      "/api/integrations/simulate",
      { outletId: f.outletId, commandId: randomUUID() },
      "POST",
    ],
  ]) {
    failure(await f.request(path, { client: cashier, body, method }), [403]);
  }
  const order = await f.createOrder({}, cashier);
  failure(
    await f.request(`/api/orders/${order.id}/cancel`, {
      client: cashier,
      body: { outletId: f.outletId, commandId: randomUUID() },
    }),
    [403],
  );
});

test("foreign order and table identifiers cannot bypass outlet authorization", async (t) => {
  const f = await fixture(t);
  const foreignOutlet = f.owner.outlets.find(
    (outlet) => outlet.id !== f.outletId,
  );
  const foreignData = await f.bootstrap(f.owner, foreignOutlet.id);
  const foreignItem = foreignData.menu.find((item) => item.available);
  const foreignOrder = await f.createOrder({
    outletId: foreignOutlet.id,
    items: [{ menuItemId: foreignItem.id, quantity: 1, notes: "" }],
  });
  const cashier = await f.login("cashier");
  for (const [action, extra] of [
    ["pay", { method: "cash" }],
    ["kitchen", { status: "ready" }],
    [
      "items",
      {
        revision: foreignOrder.revision,
        items: [{ menuItemId: f.menuItem.id, quantity: 1 }],
      },
    ],
  ]) {
    failure(
      await f.request(`/api/orders/${foreignOrder.id}/${action}`, {
        client: cashier,
        body: { outletId: f.outletId, commandId: randomUUID(), ...extra },
      }),
      [403, 404],
    );
  }
  const foreignTable = foreignData.tables.find(
    (table) => table.status === "available",
  );
  assert.ok(foreignTable);
  failure(
    await f.request("/api/orders", {
      client: f.owner,
      body: f.orderBody({ orderType: "dine-in", tableId: foreignTable.id }),
    }),
  );
  const unchanged = (await f.bootstrap(f.owner, foreignOutlet.id)).orders.find(
    (order) => order.id === foreignOrder.id,
  );
  assert.equal(unchanged.paymentStatus, "unpaid");
  assert.equal(unchanged.kitchenStatus, foreignOrder.kitchenStatus);
});

test("server calculates exact money from saved menu prices and ignores or rejects forged totals", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder({
    items: [{ menuItemId: f.menuItem.id, quantity: 3, notes: "" }],
  });
  const subtotal = f.menuItem.pricePaise * 3;
  assert.equal(order.subtotalPaise, subtotal);
  assert.equal(order.taxPaise, Math.round(subtotal * 0.05));
  assert.equal(order.discountPaise, 0);
  assert.equal(order.totalPaise, subtotal + order.taxPaise);
  const forged = await f.request("/api/orders", {
    client: f.owner,
    body: f.orderBody({
      subtotalPaise: 1,
      taxPaise: 0,
      totalPaise: 1,
      items: [
        { menuItemId: f.menuItem.id, quantity: 2, notes: "", pricePaise: 1 },
      ],
    }),
  });
  if ([200, 201].includes(forged.status)) {
    assert.equal(forged.body.order.subtotalPaise, f.menuItem.pricePaise * 2);
    assert.equal(
      forged.body.order.totalPaise,
      f.menuItem.pricePaise * 2 + Math.round(f.menuItem.pricePaise * 2 * 0.05),
    );
  } else failure(forged, [400, 422]);
});

test("retrying create uses one business order and reused keys cannot hide changed payloads", async (t) => {
  const f = await fixture(t);
  const body = f.orderBody();
  const original = await f.request("/api/orders", { client: f.owner, body });
  assert.ok([200, 201].includes(original.status));
  const retry = await f.request("/api/orders", { client: f.owner, body });
  assert.ok([200, 201].includes(retry.status));
  assert.equal(retry.body.order.id, original.body.order.id);
  assert.equal(retry.body.order.totalPaise, original.body.order.totalPaise);
  failure(
    await f.request("/api/orders", {
      client: f.owner,
      body: { ...body, items: [{ ...body.items[0], quantity: 4 }] },
    }),
    [409],
  );
  const data = await f.bootstrap(f.owner);
  assert.equal(
    data.orders.filter((order) => order.id === original.body.order.id).length,
    1,
  );
});

test("a dine-in table has one active order and becomes available after settlement", async (t) => {
  const f = await fixture(t);
  const table = f.bootstrapData.tables.find(
    (table) => table.status === "available",
  );
  assert.ok(table);
  const order = await f.createOrder({
    orderType: "dine-in",
    tableId: table.id,
  });
  const occupied = (await f.bootstrap(f.owner)).tables.find(
    (item) => item.id === table.id,
  );
  assert.equal(occupied.status, "occupied");
  assert.equal(occupied.orderId, order.id);
  failure(
    await f.request("/api/orders", {
      client: f.owner,
      body: f.orderBody({ orderType: "dine-in", tableId: table.id }),
    }),
    [409],
  );
  const paid = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), method: "cash" },
  });
  assert.equal(paid.status, 200);
  assert.equal(
    (await f.bootstrap(f.owner)).tables.find((item) => item.id === table.id)
      .status,
    "available",
  );
});

test("adding items increments revision, retries once and rejects stale edits", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder();
  const addition = {
    outletId: f.outletId,
    commandId: randomUUID(),
    revision: order.revision,
    items: [
      { menuItemId: f.menuItem.id, quantity: 1, notes: "Additional serving" },
    ],
  };
  const updated = await f.request(`/api/orders/${order.id}/items`, {
    client: f.owner,
    body: addition,
  });
  assert.equal(updated.status, 200, JSON.stringify(updated.body));
  assert.equal(updated.body.order.revision, order.revision + 1);
  assert.equal(
    updated.body.order.subtotalPaise,
    order.subtotalPaise + f.menuItem.pricePaise,
  );
  const retry = await f.request(`/api/orders/${order.id}/items`, {
    client: f.owner,
    body: addition,
  });
  assert.equal(retry.status, 200);
  assert.equal(
    retry.body.order.subtotalPaise,
    updated.body.order.subtotalPaise,
  );
  failure(
    await f.request(`/api/orders/${order.id}/items`, {
      client: f.owner,
      body: { ...addition, commandId: randomUUID() },
    }),
    [409],
  );
});

test("kitchen progresses forward and may finish preparation after the bill is paid", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder();
  assert.equal(order.kitchenStatus, "pending");
  const preparing = await f.request(`/api/orders/${order.id}/kitchen`, {
    client: f.owner,
    body: {
      outletId: f.outletId,
      commandId: randomUUID(),
      status: "preparing",
    },
  });
  assert.equal(preparing.status, 200);
  assert.equal(preparing.body.order.kitchenStatus, "preparing");
  const paid = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), method: "upi" },
  });
  assert.equal(paid.status, 200);
  const ready = await f.request(`/api/orders/${order.id}/kitchen`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), status: "ready" },
  });
  assert.equal(ready.status, 200, JSON.stringify(ready.body));
  assert.equal(ready.body.order.paymentStatus, "paid");
  assert.equal(ready.body.order.kitchenStatus, "ready");
  failure(
    await f.request(`/api/orders/${order.id}/kitchen`, {
      client: f.owner,
      body: {
        outletId: f.outletId,
        commandId: randomUUID(),
        status: "preparing",
      },
    }),
    [409],
  );
});

test("adding items creates a new kitchen batch without reissuing previously prepared food", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder();
  assert.equal(order.kitchenTickets.length, 1);
  const firstTicket = order.kitchenTickets[0];
  assert.equal(firstTicket.batch, 1);
  assert.equal(firstTicket.orderId, order.id);
  assert.equal(firstTicket.kitchenStatus, "pending");
  assert.equal(firstTicket.items.length, 1);
  assert.equal(firstTicket.items[0].quantity, 2);

  const firstReady = await f.request(`/api/kitchen/${firstTicket.id}`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), status: "ready" },
  });
  assert.equal(firstReady.status, 200, JSON.stringify(firstReady.body));
  assert.equal(firstReady.body.ticket.kitchenStatus, "ready");
  const additionalItem = f.bootstrapData.menu.find(
    (item) => item.available && item.id !== f.menuItem.id,
  );
  assert.ok(additionalItem);
  const addition = {
    outletId: f.outletId,
    commandId: randomUUID(),
    revision: firstReady.body.order.revision,
    items: [
      {
        menuItemId: additionalItem.id,
        quantity: 3,
        notes: "Second course only",
      },
    ],
  };
  const added = await f.request(`/api/orders/${order.id}/items`, {
    client: f.owner,
    body: addition,
  });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  const updatedOrder = added.body.order;
  assert.equal(updatedOrder.kitchenTickets.length, 2);
  const previous = updatedOrder.kitchenTickets.find(
    (ticket) => ticket.id === firstTicket.id,
  );
  assert.equal(previous.kitchenStatus, "ready");
  assert.deepEqual(previous.items, firstTicket.items);

  // The UI prints the latest order ticket; it must contain only the added batch.
  const latest = updatedOrder.kitchenTickets.at(-1);
  assert.notEqual(latest.id, firstTicket.id);
  assert.equal(latest.batch, 2);
  assert.equal(latest.kitchenStatus, "pending");
  assert.equal(latest.items.length, 1);
  assert.equal(latest.items[0].menuItemId, additionalItem.id);
  assert.equal(latest.items[0].quantity, 3);
  assert.equal(latest.items[0].notes, "Second course only");
  assert.ok(!latest.items.some((item) => item.id === firstTicket.items[0].id));
  assert.equal(
    updatedOrder.items.reduce((sum, item) => sum + item.quantity, 0),
    5,
  );

  const replay = await f.request(`/api/orders/${order.id}/items`, {
    client: f.owner,
    body: addition,
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.order.kitchenTickets.length, 2);
  assert.equal(replay.body.order.kitchenTickets.at(-1).id, latest.id);
  const bootstrap = await f.bootstrap(f.owner);
  assert.ok(Array.isArray(bootstrap.kitchenTickets));
  const pending = bootstrap.kitchenTickets.find(
    (ticket) => ticket.id === latest.id,
  );
  assert.ok(pending);
  assert.equal(pending.orderId, order.id);
  assert.equal(pending.items.length, 1);
  assert.equal(pending.items[0].menuItemId, additionalItem.id);

  const preparing = await f.request(`/api/kitchen/${latest.id}`, {
    client: f.owner,
    body: {
      outletId: f.outletId,
      commandId: randomUUID(),
      status: "preparing",
    },
  });
  assert.equal(preparing.status, 200);
  assert.equal(preparing.body.ticket.kitchenStatus, "preparing");
  assert.equal(
    preparing.body.order.kitchenTickets.find(
      (ticket) => ticket.id === firstTicket.id,
    ).kitchenStatus,
    "ready",
  );
  const ready = await f.request(`/api/kitchen/${latest.id}`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), status: "ready" },
  });
  assert.equal(ready.status, 200);
  assert.ok(
    ready.body.order.kitchenTickets.every(
      (ticket) => ticket.kitchenStatus === "ready",
    ),
  );
  assert.equal(ready.body.order.kitchenStatus, "ready");
  failure(
    await f.request(`/api/kitchen/${firstTicket.id}`, {
      client: f.owner,
      body: {
        outletId: f.outletId,
        commandId: randomUUID(),
        status: "preparing",
      },
    }),
    [409],
  );
});

test("paid but unfinished kitchen batches remain visible and can finish independently of settlement", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder();
  const ticket = order.kitchenTickets[0];
  const payment = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), method: "cash" },
  });
  assert.equal(payment.status, 200);
  const visible = (await f.bootstrap(f.owner)).kitchenTickets.find(
    (item) => item.id === ticket.id,
  );
  assert.ok(
    visible,
    "Paying the bill must not hide food still awaiting preparation",
  );
  assert.equal(visible.paymentStatus, "paid");
  assert.equal(visible.kitchenStatus, "pending");
  const cooked = await f.request(`/api/kitchen/${ticket.id}`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), status: "ready" },
  });
  assert.equal(cooked.status, 200, JSON.stringify(cooked.body));
  assert.equal(cooked.body.ticket.kitchenStatus, "ready");
  assert.equal(cooked.body.order.paymentStatus, "paid");
  assert.equal(cooked.body.order.status, "closed");
});

test("kitchen ticket access is outlet-scoped and cancelled orders cannot leak back into preparation", async (t) => {
  const f = await fixture(t);
  const foreignOutlet = f.owner.outlets.find(
    (outlet) => outlet.id !== f.outletId,
  );
  const foreignData = await f.bootstrap(f.owner, foreignOutlet.id);
  const foreignItem = foreignData.menu.find((item) => item.available);
  const foreignOrder = await f.createOrder({
    outletId: foreignOutlet.id,
    items: [{ menuItemId: foreignItem.id, quantity: 1, notes: "" }],
  });
  const foreignTicket = foreignOrder.kitchenTickets[0];
  const cashier = await f.login("cashier");
  const ownData = await f.bootstrap(cashier);
  assert.ok(
    ownData.kitchenTickets.every((ticket) => ticket.outletId === f.outletId),
  );
  assert.ok(
    !ownData.kitchenTickets.some((ticket) => ticket.id === foreignTicket.id),
  );
  for (const outletId of [f.outletId, foreignOutlet.id]) {
    failure(
      await f.request(`/api/kitchen/${foreignTicket.id}`, {
        client: cashier,
        body: { outletId, commandId: randomUUID(), status: "ready" },
      }),
      [403, 404],
    );
  }
  const unchanged = (await f.bootstrap(f.owner, foreignOutlet.id)).orders.find(
    (item) => item.id === foreignOrder.id,
  );
  assert.equal(unchanged.kitchenTickets[0].kitchenStatus, "pending");

  const cancelledOrder = await f.createOrder();
  const cancelledTicket = cancelledOrder.kitchenTickets[0];
  const cancellation = await f.request(
    `/api/orders/${cancelledOrder.id}/cancel`,
    {
      client: f.owner,
      body: { outletId: f.outletId, commandId: randomUUID() },
    },
  );
  assert.equal(cancellation.status, 200);
  const after = await f.bootstrap(f.owner);
  assert.ok(
    !after.kitchenTickets.some(
      (ticket) => ticket.orderId === cancelledOrder.id,
    ),
  );
  assert.equal(
    after.orders.find((item) => item.id === cancelledOrder.id).status,
    "cancelled",
  );
  failure(
    await f.request(`/api/kitchen/${cancelledTicket.id}`, {
      client: f.owner,
      body: { outletId: f.outletId, commandId: randomUUID(), status: "ready" },
    }),
    [409],
  );
});

test("payment retries cannot double count revenue and a settled order is immutable", async (t) => {
  const f = await fixture(t);
  const before = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  const order = await f.createOrder();
  const payment = {
    outletId: f.outletId,
    commandId: randomUUID(),
    method: "card",
  };
  const first = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: payment,
  });
  assert.equal(first.status, 200);
  assert.equal(first.body.order.paymentStatus, "paid");
  assert.equal(first.body.order.status, "closed");
  const retry = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: payment,
  });
  assert.equal(retry.status, 200);
  assert.equal(retry.body.order.id, order.id);
  failure(
    await f.request(`/api/orders/${order.id}/pay`, {
      client: f.owner,
      body: { ...payment, commandId: randomUUID() },
    }),
    [409],
  );
  failure(
    await f.request(`/api/orders/${order.id}/items`, {
      client: f.owner,
      body: {
        outletId: f.outletId,
        commandId: randomUUID(),
        revision: first.body.order.revision,
        items: [{ menuItemId: f.menuItem.id, quantity: 1 }],
      },
    }),
    [409],
  );
  failure(
    await f.request(`/api/orders/${order.id}/cancel`, {
      client: f.owner,
      body: { outletId: f.outletId, commandId: randomUUID() },
    }),
    [409],
  );
  const after = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  assert.equal(
    after.body.summary.todaySalesPaise,
    before.body.summary.todaySalesPaise + order.totalPaise,
  );
  const cardTotal = after.body.byPayment.find((item) => item.method === "card");
  assert.ok(cardTotal);
  assert.ok(cardTotal.totalPaise >= order.totalPaise);
});

test("cancelled orders release their tables, do not count as sales and cannot be paid or cooked", async (t) => {
  const f = await fixture(t);
  const table = f.bootstrapData.tables.find(
    (table) => table.status === "available",
  );
  const order = await f.createOrder({
    orderType: "dine-in",
    tableId: table.id,
  });
  const before = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  const cancellation = { outletId: f.outletId, commandId: randomUUID() };
  const cancelled = await f.request(`/api/orders/${order.id}/cancel`, {
    client: f.owner,
    body: cancellation,
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.order.status, "cancelled");
  const retry = await f.request(`/api/orders/${order.id}/cancel`, {
    client: f.owner,
    body: cancellation,
  });
  assert.equal(retry.status, 200);
  assert.equal(
    (await f.bootstrap(f.owner)).tables.find((item) => item.id === table.id)
      .status,
    "available",
  );
  for (const [action, extra] of [
    ["pay", { method: "cash" }],
    ["kitchen", { status: "ready" }],
  ]) {
    failure(
      await f.request(`/api/orders/${order.id}/${action}`, {
        client: f.owner,
        body: { outletId: f.outletId, commandId: randomUUID(), ...extra },
      }),
      [409],
    );
  }
  const after = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  assert.equal(
    after.body.summary.todaySalesPaise,
    before.body.summary.todaySalesPaise,
  );
});

test("menu changes affect new orders while existing order lines retain their original price snapshots", async (t) => {
  const f = await fixture(t);
  const original = await f.createOrder();
  const changedPrice = f.menuItem.pricePaise + 1234;
  const edit = await f.request(`/api/menu/${f.menuItem.id}`, {
    client: f.owner,
    method: "PATCH",
    body: {
      outletId: f.outletId,
      name: "Updated cafe item",
      pricePaise: changedPrice,
    },
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  const existing = (await f.bootstrap(f.owner)).orders.find(
    (order) => order.id === original.id,
  );
  assert.equal(existing.totalPaise, original.totalPaise);
  assert.equal(existing.items[0].name, original.items[0].name);
  assert.equal(existing.items[0].pricePaise, f.menuItem.pricePaise);
  const subsequent = await f.createOrder();
  assert.equal(subsequent.items[0].pricePaise, changedPrice);
  assert.equal(subsequent.items[0].name, "Updated cafe item");
  const hide = await f.request(`/api/menu/${f.menuItem.id}`, {
    client: f.owner,
    method: "PATCH",
    body: { outletId: f.outletId, available: false },
  });
  assert.equal(hide.status, 200);
  failure(
    await f.request("/api/orders", { client: f.owner, body: f.orderBody() }),
  );
});

test("reports distinguish created orders from paid sales, have seven local dates, and isolate each outlet", async (t) => {
  const f = await fixture(t);
  const foreignOutlet = f.owner.outlets.find(
    (outlet) => outlet.id !== f.outletId,
  );
  const foreignBefore = await f.request(
    `/api/reports?outletId=${foreignOutlet.id}`,
    { client: f.owner },
  );
  const before = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  const open = await f.createOrder();
  const afterOpen = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  assert.equal(
    afterOpen.body.summary.todaySalesPaise,
    before.body.summary.todaySalesPaise,
  );
  assert.equal(
    afterOpen.body.summary.todayOrders,
    before.body.summary.todayOrders + 1,
  );
  assert.equal(
    afterOpen.body.summary.openOrders,
    before.body.summary.openOrders + 1,
  );
  assert.equal(afterOpen.body.daily.length, 7);
  const dates = afterOpen.body.daily.map((item) => item.date);
  assert.equal(new Set(dates).size, 7);
  assert.deepEqual(dates, [...dates].sort());
  assert.ok(dates.every((date) => /^\d{4}-\d{2}-\d{2}$/.test(date)));
  await f.request(`/api/orders/${open.id}/pay`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), method: "cash" },
  });
  const paid = await f.request(`/api/reports?outletId=${f.outletId}`, {
    client: f.owner,
  });
  assert.equal(
    paid.body.summary.todaySalesPaise,
    before.body.summary.todaySalesPaise + open.totalPaise,
  );
  assert.equal(
    paid.body.summary.todayOrders,
    afterOpen.body.summary.todayOrders,
  );
  assert.equal(
    paid.body.daily.reduce((sum, day) => sum + day.salesPaise, 0),
    before.body.daily.reduce((sum, day) => sum + day.salesPaise, 0) +
      open.totalPaise,
  );
  assert.ok(
    paid.body.topItems.some(
      (item) => item.name === f.menuItem.name && item.quantity >= 2,
    ),
  );
  const foreignAfter = await f.request(
    `/api/reports?outletId=${foreignOutlet.id}`,
    { client: f.owner },
  );
  assert.deepEqual(foreignAfter.body.summary, foreignBefore.body.summary);
  assert.ok(paid.body.orders.every((order) => order.outletId === f.outletId));
});

test("manual subscription controls and delivery simulation are explicit, persisted and retry-safe", async (t) => {
  const f = await fixture(t);
  const change = await f.request("/api/subscription", {
    client: f.owner,
    body: { outletId: f.outletId, plan: "Scale", status: "expired" },
  });
  assert.equal(change.status, 200);
  assert.equal(planName(change.body.subscription.plan), "Standard");
  assert.equal(change.body.subscription.status, "expired");
  const data = await f.bootstrap(f.owner);
  assert.equal(data.subscription.status, "expired");
  assert.equal(data.integration.mode, "simulation");
  const payload = { outletId: f.outletId, commandId: randomUUID() };
  const simulated = await f.request("/api/integrations/simulate", {
    client: f.owner,
    body: payload,
  });
  assert.ok(
    [200, 201].includes(simulated.status),
    JSON.stringify(simulated.body),
  );
  assert.equal(simulated.body.order.orderType, "delivery");
  assert.equal(simulated.body.order.source, "simulation");
  const retry = await f.request("/api/integrations/simulate", {
    client: f.owner,
    body: payload,
  });
  assert.ok([200, 201].includes(retry.status));
  assert.equal(retry.body.order.id, simulated.body.order.id);
});

test("bad JSON, invalid quantities, unknown item identifiers and invalid payment methods fail without partial orders", async (t) => {
  const f = await fixture(t);
  const beforeCount = f.bootstrapData.orders.length;
  failure(
    await f.request("/api/orders", {
      client: f.owner,
      rawBody: "{broken json",
    }),
    [400],
  );
  for (const quantity of [0, -1, 1.5, "2", null, 1000000]) {
    failure(
      await f.request("/api/orders", {
        client: f.owner,
        body: f.orderBody({ items: [{ menuItemId: f.menuItem.id, quantity }] }),
      }),
      [400, 422],
    );
  }
  const nonFiniteBody = JSON.stringify(f.orderBody()).replace(
    '"quantity":2',
    '"quantity":1e999',
  );
  failure(
    await f.request("/api/orders", { client: f.owner, rawBody: nonFiniteBody }),
    [400, 422],
  );
  for (const items of [
    [],
    [{ menuItemId: "missing' OR 1=1 --", quantity: 1 }],
    [
      { menuItemId: f.menuItem.id, quantity: 1 },
      { menuItemId: "missing", quantity: 1 },
    ],
  ]) {
    failure(
      await f.request("/api/orders", {
        client: f.owner,
        body: f.orderBody({ items }),
      }),
    );
  }
  assert.equal((await f.bootstrap(f.owner)).orders.length, beforeCount);
  const order = await f.createOrder();
  failure(
    await f.request(`/api/orders/${order.id}/pay`, {
      client: f.owner,
      body: {
        outletId: f.outletId,
        commandId: randomUUID(),
        method: "unverified-bank-transfer",
      },
    }),
    [400, 422],
  );
  assert.equal(
    (await f.bootstrap(f.owner)).orders.find((item) => item.id === order.id)
      .paymentStatus,
    "unpaid",
  );
});

test("orders and payment results survive a server/database restart", async (t) => {
  const f = await fixture(t);
  const order = await f.createOrder();
  const pay = await f.request(`/api/orders/${order.id}/pay`, {
    client: f.owner,
    body: { outletId: f.outletId, commandId: randomUUID(), method: "cash" },
  });
  assert.equal(pay.status, 200);
  await f.stop();
  await f.start();
  const owner = await f.login();
  const recovered = (await f.bootstrap(owner)).orders.find(
    (item) => item.id === order.id,
  );
  assert.ok(recovered);
  assert.equal(recovered.paymentStatus, "paid");
  assert.equal(recovered.totalPaise, order.totalPaise);
  assert.equal(recovered.items.length, order.items.length);
  assert.deepEqual(
    recovered.kitchenTickets.map((ticket) => ticket.id),
    order.kitchenTickets.map((ticket) => ticket.id),
  );
  assert.deepEqual(
    recovered.kitchenTickets[0].items,
    order.kitchenTickets[0].items,
  );
});
