import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createApp } from '../server/app.mjs';

function ok(response) {
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body;
}

// Uses the real HTTP request handler with cookie/CSRF authentication, without a
// TCP listener. The integration suite separately checks real loopback HTTP.
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'plateora-payment-qa-'));
  const app = createApp({ dbPath: join(directory, 'acceptance.sqlite') });
  t.after(async () => {
    await app.close();
    const canonical = await realpath(directory);
    const canonicalTemp = await realpath(tmpdir());
    assert.equal(dirname(canonical).toLowerCase(), canonicalTemp.toLowerCase());
    assert.ok(basename(canonical).startsWith('plateora-payment-qa-'));
    await rm(canonical, { recursive: true, force: true });
  });
  let authHeaders = {};
  const request = (method, url, body) => new Promise((resolveResponse, reject) => {
    const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
    Object.assign(req, {
      method, url,
      headers: { host: '127.0.0.1:4173', 'content-type': 'application/json', ...authHeaders },
      socket: { remoteAddress: '127.0.0.1' },
    });
    const res = {
      status: 200, headersSent: false, headers: {},
      setHeader(key, value) { this.headers[key.toLowerCase()] = value; },
      writeHead(status, values) {
        this.status = status; this.headersSent = true;
        for (const [key, value] of Object.entries(values)) this.headers[key.toLowerCase()] = value;
      },
      end(data) {
        try { resolveResponse({ status: this.status, body: data ? JSON.parse(data) : null, headers: this.headers }); }
        catch (error) { reject(error); }
      },
    };
    app.server.emit('request', req, res);
  });
  const login = await request('POST', '/api/login', { email: 'owner@plateora.local', password: 'Plateora123!' });
  const auth = ok(login), outletId = auth.outlets[0].id;
  authHeaders = { cookie: login.headers['set-cookie'].split(';')[0], 'x-csrf-token': auth.csrfToken };
  const write = (path, values = {}) => request('POST', path, { outletId, commandId: randomUUID(), ...values });
  const get = async path => ok(await request('GET', `${path}?outletId=${encodeURIComponent(outletId)}`));
  const bootstrap = () => get('/api/bootstrap');
  const inventory = () => get('/api/inventory');
  const menu = ok(await write('/api/menu', {
    name: 'Payment concurrency test meal', category: 'QA', description: '',
    pricePaise: 20695, taxBps: 0, code: randomUUID(), vegetarian: true,
  })).item;
  const order = async () => ok(await write('/api/orders', {
    orderType: 'takeaway', items: [{ menuItemId: menu.id, quantity: 1 }],
  })).order;
  const currentOrder = async id => {
    const result = (await bootstrap()).orders.find(row => row.id === id);
    assert.ok(result, `Order ${id} remains visible`);
    return result;
  };
  const recipe = async () => {
    const material = ok(await write('/api/inventory/materials', {
      name: `Payment ingredient ${randomUUID()}`, unit: 'kg', minimumMilli: 0,
      unitCostPaise: 2000, openingMilli: 5000,
    })).material;
    ok(await write('/api/inventory/recipes', {
      menuItemId: menu.id, ingredients: [{ materialId: material.id, quantityMilli: 1000 }],
    }));
    return material;
  };
  return { app, request, outletId, write, get, bootstrap, inventory, order, currentOrder, recipe };
}

test('legacy payment remains compatible, and each optional review guard works independently', async t => {
  const f = await fixture(t);
  const legacy = await f.order();
  assert.equal(ok(await f.write(`/api/orders/${legacy.id}/pay`, { method: 'cash' })).order.paymentStatus, 'paid');

  const byRevision = await f.order();
  const revisionMismatch = await f.write(`/api/orders/${byRevision.id}/pay`, { method: 'cash', revision: byRevision.revision + 1 });
  assert.equal(revisionMismatch.status, 409);
  assert.equal((await f.currentOrder(byRevision.id)).payments.length, 0);
  assert.equal(ok(await f.write(`/api/orders/${byRevision.id}/pay`, { method: 'cash', revision: byRevision.revision })).order.paymentStatus, 'paid');

  const byAmount = await f.order();
  const amountMismatch = await f.write(`/api/orders/${byAmount.id}/pay`, { method: 'card', expectedTotalPaise: byAmount.totalPaise + 1 });
  assert.equal(amountMismatch.status, 409);
  assert.equal((await f.currentOrder(byAmount.id)).payments.length, 0);
  assert.equal(ok(await f.write(`/api/orders/${byAmount.id}/pay`, { method: 'card', expectedTotalPaise: byAmount.totalPaise })).order.paymentStatus, 'paid');
});

test('round-off invalidates stale payment review without stock effects; a fresh settlement and cached replay consume once', async t => {
  const f = await fixture(t), material = await f.recipe(), original = await f.order();
  const changed = ok(await f.write(`/api/orders/${original.id}/roundoff`, {
    mode: 'manual', targetPaise: original.totalPaise + 1000,
    reason: 'Another operator reviewed the final payable', revision: original.revision,
  })).order;
  const beforeInventory = await f.inventory();
  for (const values of [
    { revision: original.revision, expectedTotalPaise: original.totalPaise },
    { revision: original.revision, expectedTotalPaise: changed.totalPaise },
    { revision: changed.revision, expectedTotalPaise: original.totalPaise },
  ]) {
    const response = await f.write(`/api/orders/${original.id}/pay`, { method: 'cash', ...values });
    assert.equal(response.status, 409, JSON.stringify(response.body));
    assert.equal((await f.currentOrder(original.id)).paymentStatus, 'unpaid');
    assert.equal((await f.currentOrder(original.id)).payments.length, 0);
    assert.deepEqual(await f.inventory(), beforeInventory);
  }
  const payment = { commandId: randomUUID(), revision: changed.revision, expectedTotalPaise: changed.totalPaise, method: 'cash' };
  const paid = ok(await f.write(`/api/orders/${original.id}/pay`, payment)).order;
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(paid.payments.length, 1);
  assert.equal(paid.payments[0].amountPaise, changed.totalPaise);
  const inventoryAfter = await f.inventory();
  assert.equal(inventoryAfter.materials.find(row => row.id === material.id).stockMilli, 4000);
  const deductions = inventoryAfter.movements.filter(row => row.orderId === original.id && row.type === 'consumption');
  assert.equal(deductions.length, 1);
  assert.equal(deductions[0].quantityMilli, -1000);
  const replay = ok(await f.write(`/api/orders/${original.id}/pay`, payment)).order;
  assert.deepEqual(replay, paid, 'Matching command replays before stale/closed guards');
  assert.deepEqual(await f.inventory(), inventoryAfter);
  assert.equal((await f.write(`/api/orders/${original.id}/pay`, { ...payment, expectedTotalPaise: changed.totalPaise + 1 })).status, 409);
  assert.equal((await f.write(`/api/orders/${original.id}/pay`, { revision: changed.revision, expectedTotalPaise: changed.totalPaise, method: 'cash' })).status, 409);
  assert.deepEqual(await f.inventory(), inventoryAfter);
});

test('malformed optional revision and expected total are rejected as input errors before settlement', async t => {
  const f = await fixture(t), material = await f.recipe(), order = await f.order();
  const beforeInventory = await f.inventory();
  const malformed = [
    ...[null, '1', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(revision => ({ revision })),
    ...[null, '20695', -1, 1.5, Number.MAX_SAFE_INTEGER + 1].map(expectedTotalPaise => ({ expectedTotalPaise })),
  ];
  for (const fields of malformed) {
    const response = await f.write(`/api/orders/${order.id}/pay`, { method: 'cash', ...fields });
    assert.equal(response.status, 400, `${JSON.stringify(fields)}: ${JSON.stringify(response.body)}`);
  }
  const unchanged = await f.currentOrder(order.id);
  assert.equal(unchanged.paymentStatus, 'unpaid');
  assert.equal(unchanged.payments.length, 0);
  assert.deepEqual(await f.inventory(), beforeInventory);
  assert.equal(beforeInventory.materials.find(row => row.id === material.id).stockMilli, 5000);
});

test('kitchen-only revision changes require a fresh payment review even when the amount is unchanged', async t => {
  const f = await fixture(t), order = await f.order();
  const prepared = ok(await f.write(`/api/kitchen/${order.kitchenTickets[0].id}`, { status: 'ready' })).order;
  assert.ok(prepared.revision > order.revision);
  assert.equal(prepared.totalPaise, order.totalPaise);
  const stale = await f.write(`/api/orders/${order.id}/pay`, {
    method: 'upi', revision: order.revision, expectedTotalPaise: order.totalPaise,
  });
  assert.equal(stale.status, 409);
  assert.equal((await f.currentOrder(order.id)).payments.length, 0);
  const paid = ok(await f.write(`/api/orders/${order.id}/pay`, {
    method: 'upi', revision: prepared.revision, expectedTotalPaise: prepared.totalPaise,
  })).order;
  assert.equal(paid.paymentStatus, 'paid');
  assert.equal(paid.kitchenStatus, 'ready');
});

test('prepared deliveries cannot move to a table or mutate their delivery link, while ordinary table moves work', async t => {
  const f = await fixture(t);
  const incoming = ok(await f.write('/api/delivery/simulate', { provider: 'swiggy' })).deliveryOrder;
  const packed = ok(await f.write(`/api/delivery/${incoming.id}/status`, {
    status: 'accepted', fulfillment: 'prepacked', reason: 'All items prepared and packed',
  })).order;
  const before = await f.bootstrap(), beforeDelivery = await f.get('/api/delivery');
  const table = before.tables.find(row => row.status === 'available');
  assert.ok(table);
  const rejected = await f.write(`/api/orders/${packed.id}/move`, { tableId: table.id });
  assert.equal(rejected.status, 409);
  assert.deepEqual(await f.bootstrap(), before);
  assert.deepEqual(await f.get('/api/delivery'), beforeDelivery);
  assert.equal((await f.currentOrder(packed.id)).orderType, 'delivery');
  assert.equal((await f.currentOrder(packed.id)).tableId, null);
  const ordinary = await f.order();
  const moved = ok(await f.write(`/api/orders/${ordinary.id}/move`, { tableId: table.id })).order;
  assert.equal(moved.orderType, 'dine-in');
  assert.equal(moved.tableId, table.id);
});
