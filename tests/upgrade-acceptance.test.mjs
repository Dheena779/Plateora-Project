import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';

const localDay = value => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
}).format(new Date(value));
const today = () => localDay(Date.now());
const dayOffset = days => localDay(Date.now() + days * 86400000);

function success(response) {
  assert.ok([200, 201].includes(response.status), `HTTP ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body;
}

function rejected(response, statuses = [400, 403, 404, 409, 422]) {
  assert.ok(statuses.includes(response.status), `Expected rejection; HTTP ${response.status}: ${JSON.stringify(response.body)}`);
  assert.equal(typeof response.body.error, 'string');
}

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'plateora-v02-acceptance-'));
  const app = await createApp({ dbPath: join(directory, 'test.sqlite') });
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const f = { app };
  f.request = async (path, { client = f.owner, body, method = body === undefined ? 'GET' : 'POST' } = {}) => {
    const headers = {};
    if (client) {
      headers.Cookie = client.cookie;
      headers['X-CSRF-Token'] = client.csrfToken;
    }
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(`${base}${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await response.text();
    let result;
    try { result = raw ? JSON.parse(raw) : null; }
    catch { assert.fail(`Expected JSON for ${path}: ${raw.slice(0, 150)}`); }
    return { status: response.status, body: result, headers: response.headers };
  };
  f.login = async (email = 'owner@plateora.local', password = 'Plateora123!') => {
    const response = await f.request('/api/login', { client: null, body: { email, password } });
    const body = success(response);
    return { ...body, cookie: response.headers.get('set-cookie').split(';')[0] };
  };
  f.owner = await f.login();
  f.outletId = f.owner.outlets[0].id;
  f.otherOutletId = f.owner.outlets.find(outlet => outlet.id !== f.outletId)?.id;
  assert.ok(f.otherOutletId, 'Acceptance fixtures require two seeded outlets');
  f.get = async (path, params = {}, client = f.owner) => {
    const query = new URLSearchParams({ outletId: f.outletId, ...params });
    return f.request(`${path}?${query}`, { client });
  };
  f.write = (path, values = {}, client = f.owner, method = 'POST') => f.request(path, {
    client, method, body: { outletId: f.outletId, commandId: randomUUID(), ...values },
  });
  f.bootstrap = async (outletId = f.outletId, client = f.owner) => success(await f.get('/api/bootstrap', { outletId }, client));
  f.data = await f.bootstrap();
  f.menuItem = f.data.menu.find(item => item.available);
  f.order = async (values = {}, client = f.owner) => success(await f.write('/api/orders', {
    orderType: 'takeaway', tableId: null, customerName: 'Upgrade acceptance guest', notes: '',
    items: [{ menuItemId: f.menuItem.id, quantity: 2, notes: '' }], ...values,
  }, client)).order;
  f.material = async (values = {}) => success(await f.write('/api/inventory/materials', {
    name: `Test ingredient ${randomUUID().slice(0, 8)}`, unit: 'kg',
    minimumMilli: 500, unitCostPaise: 2000, openingMilli: 0, ...values,
  })).material;
  f.employee = async (values = {}) => success(await f.write('/api/team/employees', {
    name: `Test employee ${randomUUID().slice(0, 8)}`, department: 'Service', jobTitle: 'Server',
    monthlySalaryPaise: 2500000, active: true, ...values,
  })).employee;
  f.staff = async (values = {}) => {
    const email = `qa-${randomUUID()}@plateora.local`;
    const password = 'StaffAcceptance123!';
    const body = success(await f.write('/api/staff', {
      name: 'Acceptance staff', email, password, role: 'manager',
      outletIds: [f.outletId], permissions: {}, ...values,
    }));
    return { user: body.user, client: await f.login(values.email ?? email, password) };
  };
  return f;
}

test('channel prices apply to saved lines and maintenance tables reject new orders', async t => {
  const f = await fixture(t);
  const item = success(await f.write('/api/menu', {
    name: 'Channel priced test meal', category: 'Test', description: '',
    pricePaise: 10000, vegetarian: true, available: true, taxBps: 500,
    channelPrices: { takeaway: 12500, swiggy: 15000 },
  })).item;
  const order = await f.order({ items: [{ menuItemId: item.id, quantity: 1 }] });
  assert.equal(order.items[0].pricePaise, 12500);
  assert.equal(order.totalPaise, 13125);
  const table = success(await f.write('/api/tables', {
    name: 'Under repair', seats: 2, area: 'Test', state: 'maintenance',
  })).table;
  rejected(await f.write('/api/orders', {
    orderType: 'dine-in', tableId: table.id,
    items: [{ menuItemId: item.id, quantity: 1 }],
  }), [409]);
  assert.equal((await f.bootstrap()).orders.filter(row => row.tableId === table.id).length, 0);
});

test('cashiers can create direct delivery orders while waiters hand settlement to the cashier', async t => {
  const f = await fixture(t);
  const order = await f.order({orderType:'delivery',customerName:'Direct delivery guest',notes:'Delivery address recorded by restaurant'});
  assert.equal(order.orderType,'delivery');
  assert.equal(order.channel,'delivery');
  assert.equal(order.tableId,null);
  assert.equal(order.kitchenTickets.length,1);
  const {client}=await f.staff({role:'waiter',permissions:{billing:{read:true,write:true}}});
  rejected(await f.write(`/api/orders/${order.id}/pay`,{method:'cash'},client),[403]);
  assert.equal((await f.bootstrap()).orders.find(row=>row.id===order.id).paymentStatus,'unpaid');
  success(await f.write(`/api/orders/${order.id}/pay`,{method:'cash'}));
});

test('receiving a purchase creates stock and supplier payable exactly once', async t => {
  const f = await fixture(t);
  const material = await f.material({ openingMilli: 1000 });
  const supplier = success(await f.write('/api/suppliers', { name: 'Acceptance supplier', phone: '9999999999', gstin: '' })).supplier;
  const po = success(await f.write('/api/purchase-orders', {
    supplierId: supplier.id, reference: 'QA-PO-001', dueDate: dayOffset(7),
    items: [{ materialId: material.id, quantityMilli: 2500, unitCostPaise: 3000, taxBps: 500 }],
  })).purchaseOrder;
  assert.equal(po.subtotalPaise, 7500);
  assert.equal(po.taxPaise, 375);
  assert.equal(po.totalPaise, 7875);
  const receive = { commandId: randomUUID(), paidPaise: 2000 };
  const received = success(await f.write(`/api/purchase-orders/${po.id}/receive`, receive)).purchaseOrder;
  assert.equal(received.status, 'received');
  assert.equal(received.paidPaise, 2000);
  const replay = success(await f.write(`/api/purchase-orders/${po.id}/receive`, receive)).purchaseOrder;
  assert.equal(replay.id, po.id);
  rejected(await f.write(`/api/purchase-orders/${po.id}/receive`, { paidPaise: 2000 }), [409]);
  const inventory = success(await f.get('/api/inventory'));
  assert.equal(inventory.materials.find(item => item.id === material.id).stockMilli, 3500);
  assert.equal(inventory.movements.filter(item => item.materialId === material.id && item.type === 'purchase').length, 1);
  const analytics = success(await f.get('/api/analytics', { from: today(), to: today() }));
  assert.equal(analytics.summary.purchasesPaise, 7875);
  assert.equal(analytics.summary.payablesPaise, 5875);
});

test('settlement consumes recipe ingredients once and cancellation does not consume stock', async t => {
  const f = await fixture(t);
  const material = await f.material({ openingMilli: 10000, unitCostPaise: 2000 });
  success(await f.write('/api/inventory/recipes', {
    menuItemId: f.menuItem.id, ingredients: [{ materialId: material.id, quantityMilli: 750 }],
  }));
  const cancelled = await f.order();
  success(await f.write(`/api/orders/${cancelled.id}/cancel`));
  assert.equal(success(await f.get('/api/inventory')).materials.find(item => item.id === material.id).stockMilli, 10000);
  const order = await f.order();
  const payment = { commandId: randomUUID(), method: 'cash' };
  const paid = success(await f.write(`/api/orders/${order.id}/pay`, payment)).order;
  assert.equal(paid.paymentStatus, 'paid');
  success(await f.write(`/api/orders/${order.id}/pay`, payment));
  rejected(await f.write(`/api/orders/${order.id}/pay`, { method: 'cash' }), [409]);
  const inventory = success(await f.get('/api/inventory'));
  assert.equal(inventory.materials.find(item => item.id === material.id).stockMilli, 8500);
  const consumed = inventory.movements.filter(item => item.materialId === material.id && item.type === 'consumption');
  assert.equal(consumed.length, 1);
  assert.equal(consumed[0].quantityMilli, -1500);
  assert.equal(consumed[0].orderId, order.id);
  assert.equal(success(await f.get('/api/analytics', { from: today(), to: today() })).summary.cogsPaise, 3000);
});

test('insufficient ingredient stock rolls back settlement and every stock deduction atomically', async t => {
  const f = await fixture(t);
  const stocked = await f.material({ openingMilli: 10000 });
  const short = await f.material({ openingMilli: 1000 });
  success(await f.write('/api/inventory/recipes', {
    menuItemId: f.menuItem.id,
    ingredients: [{ materialId: stocked.id, quantityMilli: 500 }, { materialId: short.id, quantityMilli: 2000 }],
  }));
  const order = await f.order();
  const payment = { commandId: randomUUID(), method: 'cash' };
  rejected(await f.write(`/api/orders/${order.id}/pay`, payment), [409]);
  let inventory = success(await f.get('/api/inventory'));
  assert.equal(inventory.materials.find(item => item.id === stocked.id).stockMilli, 10000);
  assert.equal(inventory.materials.find(item => item.id === short.id).stockMilli, 1000);
  assert.ok(!inventory.movements.some(item => item.orderId === order.id));
  assert.equal((await f.bootstrap()).orders.find(item => item.id === order.id).paymentStatus, 'unpaid');
  success(await f.write('/api/inventory/movements', {
    materialId: short.id, type: 'purchase', quantityMilli: 3000, costPaise: 6000, note: 'Restock before retry',
  }));
  success(await f.write(`/api/orders/${order.id}/pay`, payment));
  inventory = success(await f.get('/api/inventory'));
  assert.equal(inventory.materials.find(item => item.id === stocked.id).stockMilli, 9000);
  assert.equal(inventory.materials.find(item => item.id === short.id).stockMilli, 0);
});

test('stock movement validation prevents negative balances, duplicate effects and foreign material references', async t => {
  const f = await fixture(t);
  const material = await f.material({ openingMilli: 1000 });
  const movement = { commandId: randomUUID(), materialId: material.id, type: 'wastage', quantityMilli: 250, costPaise: 0, note: 'Spoilage' };
  success(await f.write('/api/inventory/movements', movement));
  success(await f.write('/api/inventory/movements', movement));
  rejected(await f.write('/api/inventory/movements', { ...movement, quantityMilli: 251 }), [409]);
  rejected(await f.write('/api/inventory/movements', { materialId: material.id, type: 'wastage', quantityMilli: 751, costPaise: 0 }), [409]);
  rejected(await f.write('/api/inventory/movements', { materialId: material.id, type: 'adjustment', quantityMilli: 0, costPaise: 0 }));
  const foreign = await f.material({ outletId: f.otherOutletId, openingMilli: 1000 });
  rejected(await f.write('/api/inventory/movements', { materialId: foreign.id, type: 'purchase', quantityMilli: 1000, costPaise: 2000 }), [403, 404]);
  rejected(await f.write('/api/inventory/recipes', {
    menuItemId: f.menuItem.id, ingredients: [{ materialId: foreign.id, quantityMilli: 100 }],
  }), [403, 404]);
  const inventory = success(await f.get('/api/inventory'));
  assert.equal(inventory.materials.find(item => item.id === material.id).stockMilli, 750);
  assert.ok(!JSON.stringify(inventory).includes(foreign.id));
});

test('discount bounds and outlet-wide taxes are calculated before exact split settlement', async t => {
  const f = await fixture(t);
  const item = rate => f.write('/api/menu', {
    name: `Tax acceptance ${rate}`, description: 'Acceptance item', category: 'Test',
    pricePaise: 10000, taxBps: rate, vegetarian: true,
  });
  const low = success(await item(500)).item;
  const high = success(await item(1200)).item;
  const order = await f.order({ items: [{ menuItemId: low.id, quantity: 1 }, { menuItemId: high.id, quantity: 1 }] });
  for (const [type, value] of [['percent', -1], ['percent', 101], ['fixed', 20001]]) {
    rejected(await f.write(`/api/orders/${order.id}/discount`, { type, value, reason: 'Invalid limit' }), [400, 422]);
  }
  const discounted = success(await f.write(`/api/orders/${order.id}/discount`, { type: 'percent', value: 10, reason: 'Approved promotion' })).order;
  assert.equal(discounted.subtotalPaise, 20000);
  assert.equal(discounted.discountPaise, 2000);
  assert.equal(discounted.taxPaise, 900);
  assert.equal(discounted.totalPaise, 18900);
  for (const amountPaise of [18899, 18901]) {
    rejected(await f.write(`/api/orders/${order.id}/pay`, { payments: [{ method: 'cash', amountPaise }] }), [400, 409, 422]);
  }
  const payment = { commandId: randomUUID(), payments: [{ method: 'cash', amountPaise: 10000 }, { method: 'upi', amountPaise: 8900 }] };
  success(await f.write(`/api/orders/${order.id}/pay`, payment));
  success(await f.write(`/api/orders/${order.id}/pay`, payment));
  rejected(await f.write(`/api/orders/${order.id}/discount`, { type: 'fixed', value: 1, reason: 'After settlement' }), [409]);
  const analytics = success(await f.get('/api/analytics', { from: today(), to: today() }));
  assert.equal(analytics.summary.totalCollectedPaise, 18900);
  assert.equal(analytics.summary.discountPaise, 2000);
  assert.equal(analytics.tax.reduce((sum, row) => sum + row.taxPaise, 0), 900);
  assert.equal(analytics.byPayment.find(row => row.method === 'cash').totalPaise, 10000);
  assert.equal(analytics.byPayment.find(row => row.method === 'upi').totalPaise, 8900);

  // A discount remainder must not make a tiny line negative. This case previously
  // allowed a two-paise remainder to land on a one-paise final line.
  const tinyItems = [];
  for (const [index, pricePaise] of [1000, 1, 1, 1].entries()) {
    tinyItems.push(success(await f.write('/api/menu', {
      name: `Remainder line ${index}`, description: '', category: 'Test',
      pricePaise, taxBps: index % 2 ? 1200 : 500, vegetarian: true,
    })).item);
  }
  const small = await f.order({ items: tinyItems.map(item => ({ menuItemId: item.id, quantity: 1 })) });
  const allocated = success(await f.write(`/api/orders/${small.id}/discount`, { type: 'fixed', value: 500, reason: 'Rounding acceptance' })).order;
  assert.equal(allocated.discountPaise, 500);
  assert.equal(allocated.items.reduce((sum, line) => sum + line.discountPaise, 0), 500);
  for (const line of allocated.items) {
    assert.ok(line.discountPaise >= 0 && line.discountPaise <= line.pricePaise * line.quantity);
    assert.ok(line.taxPaise >= 0);
  }
  assert.equal(allocated.totalPaise, allocated.items.reduce((sum, line) => sum + line.pricePaise * line.quantity - line.discountPaise + line.taxPaise, 0));
});

test('manual invoice receipts are retry-safe, retain balances and reject overpayment or foreign invoices', async t => {
  const f = await fixture(t);
  const invoice = success(await f.write('/api/invoices', {
    customerName: 'Acceptance catering customer', date: today(), dueDate: dayOffset(7),
    items: [{ name: 'Catering serving', quantity: 3, pricePaise: 12345, taxBps: 500 }],
  })).invoice;
  assert.equal(invoice.subtotalPaise, 37035);
  assert.equal(invoice.taxPaise, 1852);
  assert.equal(invoice.totalPaise, 38887);
  const receipt = { commandId: randomUUID(), amountPaise: 10000, method: 'bank' };
  const partial = success(await f.write(`/api/invoices/${invoice.id}/payment`, receipt)).invoice;
  assert.equal(partial.paidPaise, 10000);
  assert.equal(partial.status, 'partial');
  success(await f.write(`/api/invoices/${invoice.id}/payment`, receipt));
  rejected(await f.write(`/api/invoices/${invoice.id}/payment`, { amountPaise: 28888, method: 'cash' }), [409]);
  rejected(await f.write(`/api/invoices/${invoice.id}/payment`, { outletId: f.otherOutletId, amountPaise: 1, method: 'cash' }), [403, 404]);
  const paid = success(await f.write(`/api/invoices/${invoice.id}/payment`, { amountPaise: 28887, method: 'cash' })).invoice;
  assert.equal(paid.paidPaise, 38887);
  assert.equal(paid.status, 'paid');
  rejected(await f.write(`/api/invoices/${invoice.id}/payment`, { amountPaise: 1, method: 'cash' }), [409]);
  assert.equal(success(await f.get('/api/invoices')).summary.duePaise, 0);
});

test('expense edits and voids preserve auditable history and obey date and outlet filters', async t => {
  const f = await fixture(t);
  const create = date => f.write('/api/expenses', {
    date, category: 'Utilities', description: 'Acceptance electricity', payee: 'Utility provider',
    amountPaise: 10000, taxPaise: 1800, paidPaise: 5000,
  });
  const expense = success(await create(today())).expense;
  success(await create(dayOffset(-1)));
  const filtered = success(await f.get('/api/expenses', { from: today(), to: today() }));
  assert.deepEqual(filtered.expenses.map(row => row.id), [expense.id]);
  assert.equal(filtered.summary.totalPaise, 11800);
  rejected(await f.write(`/api/expenses/${expense.id}`, { paidPaise: 11801 }, f.owner, 'PATCH'), [400, 422]);
  rejected(await f.write(`/api/expenses/${expense.id}`, { outletId: f.otherOutletId, amountPaise: 12000 }, f.owner, 'PATCH'), [403, 404]);
  const edited = success(await f.write(`/api/expenses/${expense.id}`, { amountPaise: 12000, paidPaise: 6000 }, f.owner, 'PATCH')).expense;
  assert.equal(edited.amountPaise, 12000);
  assert.equal(edited.paidPaise, 6000);
  const voided = success(await f.write(`/api/expenses/${expense.id}`, { reason: 'Duplicate supplier entry' }, f.owner, 'DELETE')).expense;
  assert.equal(voided.status, 'void');
  assert.equal(voided.voidReason, 'Duplicate supplier entry');
  const history = success(await f.get('/api/expenses', { from: today(), to: today() }));
  assert.equal(history.expenses[0].id, expense.id);
  assert.equal(history.summary.totalPaise, 0);
  rejected(await f.write(`/api/expenses/${expense.id}`, { amountPaise: 1 }, f.owner, 'PATCH'), [409]);
  rejected(await create('2026-02-30'), [400, 422]);
  const audit = f.app.db.prepare('SELECT action FROM audit_log WHERE record_id=? ORDER BY id').all(expense.id).map(row => row.action);
  assert.ok(audit.some(action => /creat/i.test(action)));
  assert.ok(audit.some(action => /updat/i.test(action)));
  assert.ok(audit.some(action => /void/i.test(action)));
});

test('staff permissions are enforced server-side, cannot be self-escalated and invalidate changed sessions', async t => {
  const f = await fixture(t);
  const restricted = await f.staff({ role: 'cashier', permissions: { inventory: { read: true, write: false }, reports: { read: false, write: false } } });
  assert.equal(restricted.client.user.permissions.inventory.read, true);
  success(await f.get('/api/inventory', {}, restricted.client));
  rejected(await f.write('/api/inventory/materials', { name: 'Unauthorized', unit: 'kg', minimumMilli: 0, unitCostPaise: 1, openingMilli: 0 }, restricted.client), [403]);
  rejected(await f.get('/api/analytics', { from: today(), to: today() }, restricted.client), [403]);
  rejected(await f.write(`/api/staff/${restricted.user.id}`, { role: 'owner', permissions: { staff: { read: true, write: true } } }, restricted.client, 'PATCH'), [403]);
  success(await f.write(`/api/staff/${restricted.user.id}`, { active: false }, f.owner, 'PATCH'));
  rejected(await f.get('/api/inventory', {}, restricted.client), [401]);
  const login = await f.request('/api/login', { client: null, body: { email: restricted.user.email, password: 'StaffAcceptance123!' } });
  rejected(login, [401, 403]);
  const staff = success(await f.get('/api/staff'));
  assert.ok(!/password_hash|passwordHash/.test(JSON.stringify(staff)));
});

test('attendance rejects impossible chronology and duplicate clock actions while preserving breaks and salary data', async t => {
  const f = await fixture(t);
  const employee = await f.employee();
  const clock = (action, values = {}) => f.write('/api/team/attendance', { employeeId: employee.id, action, ...values });
  rejected(await clock('out'), [409]);
  rejected(await clock('break-end'), [409]);
  const inCommand = { commandId: randomUUID() };
  const entered = success(await clock('in', inCommand)).attendance;
  assert.equal(entered.employeeId, employee.id);
  assert.equal(success(await clock('in', inCommand)).attendance.id, entered.id);
  rejected(await clock('in'), [409]);
  rejected(await clock('break-end'), [409]);
  const onBreak = success(await clock('break-start')).attendance;
  assert.ok(onBreak.breakStartedAt);
  rejected(await clock('break-start'), [409]);
  rejected(await clock('out'), [409]);
  success(await clock('break-end'));
  const completed = success(await clock('out')).attendance;
  assert.ok(completed.clockOut);
  assert.ok(Date.parse(completed.clockOut) >= Date.parse(completed.clockIn));
  assert.ok(Number.isInteger(completed.breakMinutes) && completed.breakMinutes >= 0);
  rejected(await clock('in'), [409]);
  const team = success(await f.get('/api/team', { date: today() }));
  assert.equal(team.attendance.filter(row => row.employeeId === employee.id).length, 1);
  assert.equal(team.employees.find(row => row.id === employee.id).monthlySalaryPaise, 2500000);
  const inactive = await f.employee({ active: false });
  rejected(await f.write('/api/team/attendance', { employeeId: inactive.id, action: 'in' }), [409]);
});

test('leave dates and overlaps are validated and approval requires supervisor rights', async t => {
  const f = await fixture(t);
  const employee = await f.employee();
  const worker = await f.staff({ role: 'waiter', permissions: { attendance: { read: true, write: true } } });
  success(await f.write(`/api/team/employees/${employee.id}`, {userId:worker.user.id}, f.owner, 'PATCH'));
  rejected(await f.write('/api/team/leaves', { employeeId: employee.id, from: dayOffset(5), to: dayOffset(4), reason: 'Invalid dates' }), [400, 422]);
  const leave = success(await f.write('/api/team/leaves', { employeeId: employee.id, from: dayOffset(2), to: dayOffset(4), reason: 'Family leave' }, worker.client)).leave;
  assert.equal(leave.status, 'pending');
  rejected(await f.write('/api/team/leaves', { employeeId: employee.id, from: dayOffset(4), to: dayOffset(6), reason: 'Overlapping dates' }), [409]);
  rejected(await f.write(`/api/team/leaves/${leave.id}`, { status: 'approved' }, worker.client, 'PATCH'), [403]);
  const approved = success(await f.write(`/api/team/leaves/${leave.id}`, { status: 'approved' }, f.owner, 'PATCH')).leave;
  assert.equal(approved.status, 'approved');
  const approvedDay = success(await f.get('/api/team', { date: dayOffset(3) }));
  assert.ok(approvedDay.leaves.some(row => row.id === leave.id && row.status === 'approved'));
  assert.ok(approvedDay.summary.onLeave >= 1);
});

test('task verification requires completion and supervisor rights and rejects foreign assignees', async t => {
  const f = await fixture(t);
  const employee = await f.employee();
  const worker = await f.staff({ role: 'waiter', permissions: { tasks: { read: true, write: true } } });
  success(await f.write(`/api/team/employees/${employee.id}`, {userId: worker.user.id}, f.owner, 'PATCH'));
  const task = success(await f.write('/api/tasks', {
    title: 'Prepare service station', description: 'Acceptance task', kind: 'task',
    department: 'Service', assigneeId: employee.id, dueAt: new Date(Date.now() + 3600000).toISOString(),
  })).task;
  assert.equal(task.status, 'assigned');
  rejected(await f.write(`/api/tasks/${task.id}`, { status: 'verified' }, f.owner, 'PATCH'), [409]);
  success(await f.write(`/api/tasks/${task.id}`, { status: 'in_progress' }, worker.client, 'PATCH'));
  success(await f.write(`/api/tasks/${task.id}`, { status: 'done' }, worker.client, 'PATCH'));
  rejected(await f.write(`/api/tasks/${task.id}`, { status: 'verified' }, worker.client, 'PATCH'), [403]);
  assert.equal(success(await f.write(`/api/tasks/${task.id}`, { status: 'verified' }, f.owner, 'PATCH')).task.status, 'verified');
  const foreign = await f.employee({ outletId: f.otherOutletId });
  rejected(await f.write('/api/tasks', { title: 'Wrong assignee', kind: 'issue', department: 'Service', assigneeId: foreign.id }), [403, 404]);
  const tasks = success(await f.get('/api/tasks'));
  assert.equal(tasks.summary.verified, 1);
  assert.ok(!JSON.stringify(tasks).includes(foreign.id));
});

test('reservation overlaps are rejected while adjacent bookings and independent tables remain valid', async t => {
  const f = await fixture(t);
  const tables = success(await f.get('/api/tables')).tables;
  const table = tables.find(row => row.seats >= 2);
  const otherTable = tables.find(row => row.id !== table.id);
  const date = dayOffset(7);
  const reservation = {
    tableId: table.id, customerName: 'Acceptance booking', partySize: 2,
    startAt: `${date}T18:00:00+05:30`, endAt: `${date}T19:00:00+05:30`,
  };
  success(await f.write('/api/reservations', reservation));
  rejected(await f.write('/api/reservations', { ...reservation, startAt: `${date}T18:30:00+05:30`, endAt: `${date}T19:30:00+05:30` }), [409]);
  success(await f.write('/api/reservations', { ...reservation, startAt: `${date}T19:00:00+05:30`, endAt: `${date}T20:00:00+05:30` }));
  success(await f.write('/api/reservations', { ...reservation, tableId: otherTable.id }));
  rejected(await f.write('/api/reservations', { ...reservation, startAt: reservation.endAt, endAt: reservation.startAt }), [400, 422]);
  rejected(await f.write('/api/reservations', { ...reservation, partySize: table.seats + 1, startAt: `${date}T20:00:00+05:30`, endAt: `${date}T21:00:00+05:30` }), [400, 409, 422]);
  const reservations = success(await f.get('/api/tables')).reservations;
  assert.equal(reservations.filter(row => row.customerName === 'Acceptance booking').length, 3);
});

test('menu archival and new tax rates preserve historical order prices and tax snapshots', async t => {
  const f = await fixture(t);
  const item = success(await f.write('/api/menu', {
    name: 'Historical tax item', description: '', category: 'Test', pricePaise: 10000,
    taxBps: 500, vegetarian: true, code: `history-${randomUUID()}`,
  })).item;
  const order = await f.order({ items: [{ menuItemId: item.id, quantity: 1 }] });
  success(await f.write(`/api/orders/${order.id}/pay`, { method: 'cash' }));
  success(await f.write(`/api/menu/${item.id}`, { name: 'Renamed historical item', pricePaise: 20000 }, f.owner, 'PATCH'));
  success(await f.write('/api/outlet-settings', {taxConfig: {cgstBps: 600, sgstBps: 600}}, f.owner, 'PATCH'));
  const next = await f.order({ items: [{ menuItemId: item.id, quantity: 1 }] });
  assert.equal(next.subtotalPaise, 20000);
  assert.equal(next.taxPaise, 2400);
  const original = (await f.bootstrap()).orders.find(row => row.id === order.id);
  assert.equal(original.items[0].name, 'Historical tax item');
  assert.equal(original.items[0].pricePaise, 10000);
  assert.equal(original.taxPaise, 500);
  assert.equal(original.totalPaise, 10500);
  success(await f.write(`/api/menu/${item.id}`, { archiveAt: new Date(Date.now() - 1000).toISOString() }, f.owner, 'PATCH'));
  rejected(await f.write('/api/orders', { orderType: 'takeaway', tableId: null, items: [{ menuItemId: item.id, quantity: 1 }] }), [400, 409]);
  const analytics = success(await f.get('/api/analytics', { from: today(), to: today() }));
  const historical = analytics.tax.find(row => row.rateBps === 500);
  assert.ok(historical);
  assert.equal(historical.taxablePaise, 10000);
  assert.equal(historical.taxPaise, 500);
});

test('head office publication respects target rights and every auxiliary list keeps foreign metadata private', async t => {
  const f = await fixture(t);
  const marker = `Private other-outlet ${randomUUID()}`;
  const foreignMaterial = await f.material({ outletId: f.otherOutletId, name: marker, openingMilli: 1234 });
  const foreignEmployee = await f.employee({ outletId: f.otherOutletId, name: marker });
  const foreignSupplier = success(await f.write('/api/suppliers', { outletId: f.otherOutletId, name: marker, phone: '', gstin: '' })).supplier;
  const foreignInvoice = success(await f.write('/api/invoices', {
    outletId: f.otherOutletId, customerName: marker, date: today(), dueDate: dayOffset(7),
    items: [{ name: marker, quantity: 1, pricePaise: 100, taxBps: 0 }],
  })).invoice;
  const foreignExpense = success(await f.write('/api/expenses', {
    outletId: f.otherOutletId, date: today(), category: 'Other', description: marker,
    payee: marker, amountPaise: 100, taxPaise: 0, paidPaise: 0,
  })).expense;
  const restricted = await f.staff({ role: 'manager', outletIds: [f.outletId] });
  assert.deepEqual(restricted.client.outlets.map(outlet => outlet.id), [f.outletId]);
  const head = success(await f.get('/api/head-office', {}, restricted.client));
  assert.deepEqual(head.outlets.map(outlet => outlet.id), [f.outletId]);
  const privateIds = [foreignMaterial.id, foreignEmployee.id, foreignSupplier.id, foreignInvoice.id, foreignExpense.id];
  for (const path of ['/api/bootstrap', '/api/inventory', '/api/purchases', '/api/team', '/api/tasks', '/api/expenses', '/api/invoices', '/api/delivery', '/api/tables', '/api/head-office']) {
    const result = success(await f.get(path, {}, restricted.client));
    const encoded = JSON.stringify(result);
    assert.ok(!encoded.includes(marker), `${path} leaked another outlet's metadata`);
    for (const id of privateIds) assert.ok(!encoded.includes(id), `${path} leaked foreign ID ${id}`);
    rejected(await f.get(path, { outletId: f.otherOutletId }, restricted.client), [403, 404]);
  }
  const aggregate = success(await f.get('/api/analytics', { outletId: 'all', from: today(), to: today() }, restricted.client));
  assert.deepEqual(aggregate.outlets.map(outlet => outlet.id), [f.outletId]);
  assert.equal(aggregate.summary.expensesPaise, 0);
  assert.equal(aggregate.summary.receivablesPaise, 0);

  const code = `shared-${randomUUID()}`;
  const source = success(await f.write('/api/menu', {
    name: 'Shared catalog special', code, description: 'Publication acceptance', category: 'Test',
    pricePaise: 12345, taxBps: 500, vegetarian: true,
  })).item;
  rejected(await f.write('/api/head-office/publish', {
    itemIds: [source.id], targetOutletIds: [f.outletId, f.otherOutletId], channels: ['dine-in'],
  }, restricted.client), [403, 404]);
  assert.ok(!(await f.bootstrap(f.otherOutletId)).menu.some(item => item.code === code));
  const publication = { commandId: randomUUID(), itemIds: [source.id], targetOutletIds: [f.otherOutletId], channels: ['dine-in', 'swiggy'] };
  const published = success(await f.write('/api/head-office/publish', publication));
  assert.equal(published.updated, 1);
  assert.equal(published.queuedExternal, 1);
  success(await f.write('/api/head-office/publish', publication));
  const target = (await f.bootstrap(f.otherOutletId)).menu.filter(item => item.code === code);
  assert.equal(target.length, 1);
  assert.equal(target[0].pricePaise, 12345);
  assert.equal(target[0].taxBps, 500);
  const connections = success(await f.get('/api/head-office')).channels;
  assert.equal(connections.find(channel => channel.id === 'swiggy').connected, false);
});

test('delivery acceptance creates one real order and kitchen batch and enforces preparation and dispatch chronology', async t => {
  const f = await fixture(t);
  const before = await f.bootstrap();
  const simulation = { commandId: randomUUID(), provider: 'swiggy' };
  const incoming = success(await f.write('/api/delivery/simulate', simulation)).deliveryOrder;
  assert.equal(incoming.status, 'pending');
  assert.equal(incoming.orderId, null);
  assert.equal(success(await f.write('/api/delivery/simulate', simulation)).deliveryOrder.id, incoming.id);
  assert.equal((await f.bootstrap()).orders.length, before.orders.length);
  const inbox = success(await f.get('/api/delivery'));
  assert.equal(inbox.orders.filter(order => order.id === incoming.id).length, 1);
  assert.ok(inbox.connections.every(connection => ['simulation', 'unconfigured'].includes(connection.mode)));
  const acceptance = { commandId: randomUUID(), status: 'accepted' };
  const accepted = success(await f.write(`/api/delivery/${incoming.id}/status`, acceptance));
  assert.equal(accepted.deliveryOrder.status, 'accepted');
  assert.equal(accepted.order.orderType, 'delivery');
  assert.equal(accepted.order.source, 'simulation');
  assert.equal(accepted.order.kitchenTickets.length, 1);
  assert.equal(success(await f.write(`/api/delivery/${incoming.id}/status`, acceptance)).order.id, accepted.order.id);
  const acceptedAgain = await f.write(`/api/delivery/${incoming.id}/status`, { status: 'accepted' });
  if ([200, 201].includes(acceptedAgain.status)) assert.equal(acceptedAgain.body.order.id, accepted.order.id);
  else rejected(acceptedAgain, [409]);
  const afterAcceptance = await f.bootstrap();
  assert.equal(afterAcceptance.orders.length, before.orders.length + 1);
  assert.equal(afterAcceptance.kitchenTickets.filter(ticket => ticket.orderId === accepted.order.id).length, 1);
  rejected(await f.write(`/api/delivery/${incoming.id}/status`, { status: 'ready' }), [409]);
  rejected(await f.write(`/api/delivery/${incoming.id}/status`, { status: 'dispatched' }), [409]);
  rejected(await f.write(`/api/delivery/${incoming.id}/status`, { outletId: f.otherOutletId, status: 'ready' }), [403, 404]);
  for (const ticket of accepted.order.kitchenTickets) {
    success(await f.write(`/api/kitchen/${ticket.id}`, { status: 'ready' }));
  }
  success(await f.write(`/api/delivery/${incoming.id}/status`, { status: 'ready' }));
  success(await f.write(`/api/delivery/${incoming.id}/status`, { status: 'dispatched' }));
  assert.equal(success(await f.write(`/api/delivery/${incoming.id}/status`, { status: 'delivered' })).deliveryOrder.status, 'delivered');
  const rejectedIncoming = success(await f.write('/api/delivery/simulate', { provider: 'zomato' })).deliveryOrder;
  success(await f.write(`/api/delivery/${rejectedIncoming.id}/status`, { status: 'rejected' }));
  rejected(await f.write(`/api/delivery/${rejectedIncoming.id}/status`, { status: 'accepted' }), [409]);
  assert.equal((await f.bootstrap()).orders.length, before.orders.length + 1);
});
