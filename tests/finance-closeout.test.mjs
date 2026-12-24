import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { day, denied, fixture, ok } from './service-fixture.mjs';

const closeout = '/api/expenses/closeout';

test('finance closeout reconciles paid sales, saved costs, reported waste and recorded expenses', async (t) => {
  const f = await fixture(t);
  const today = day(0);
  const material = ok(await f.write('/api/inventory/materials', {
    name: 'Closeout rice', unit: 'kg', openingMilli: 10000, unitCostPaise: 8000,
  })).material;
  const preparedItem = ok(await f.write('/api/menu', {
    name: 'Closeout biryani', category: 'Lunch', pricePaise: 21900, taxBps: 500,
    preparationMode: 'counter',
  })).item;
  const uncostedItem = ok(await f.write('/api/menu', {
    name: 'Closeout snack', category: 'Snacks', pricePaise: 1000, taxBps: 0,
    preparationMode: 'counter',
  })).item;
  const order = async (item) => ok(await f.write('/api/orders', {
    orderType: 'takeaway', items: [{ menuItemId: item.id, quantity: 1 }],
  })).order;
  const pay = async (bill) => ok(await f.write(`/api/orders/${bill.id}/pay`, {
    method: 'cash',
  })).order;

  ok(await f.write('/api/inventory/recipes', {
    menuItemId: preparedItem.id,
    ingredients: [{ materialId: material.id, quantityMilli: 500 }],
  }));
  ok(await f.write('/api/inventory/cooking/products', {
    menuItemId: preparedItem.id, enabled: true,
  }));
  const { batch } = ok(await f.write('/api/inventory/cooking/batches', {
    menuItemId: preparedItem.id, quantity: 3,
  }));
  const bill = await order(preparedItem);
  const rounded = ok(await f.write(`/api/orders/${bill.id}/roundoff`, { mode: 'nearest' })).order;
  assert.equal(rounded.roundOffPaise, 5);
  assert.equal((await pay(rounded)).cogsPaise, 4000);
  assert.equal((await pay(await order(uncostedItem))).cogsPaise, 0);
  await order(uncostedItem); // An open bill does not count as revenue.
  ok(await f.write(`/api/inventory/cooking/batches/${batch.id}/waste`, {
    quantity: 1, reason: 'End-of-service count',
  }));
  ok(await f.write('/api/inventory/movements', {
    materialId: material.id, type: 'wastage', quantityMilli: 100,
    costPaise: 300, note: 'Recorded raw stock loss',
  }));

  const supplier = ok(await f.write('/api/suppliers', { name: 'Closeout supplier' })).supplier;
  const purchase = ok(await f.write('/api/purchase-orders', {
    supplierId: supplier.id, reference: 'CLOSEOUT-001', dueDate: day(7),
    items: [{ materialId: material.id, quantityMilli: 2500, unitCostPaise: 3000, taxBps: 500 }],
  })).purchaseOrder;
  ok(await f.write(`/api/purchase-orders/${purchase.id}/receive`, { paidPaise: 2000 }));

  const expense = async (category, amountPaise, paidPaise, extra = {}) =>
    ok(await f.write('/api/expenses', {
      date: today, category, description: `Closeout ${category}`, amountPaise, paidPaise, ...extra,
    })).expense;
  await expense('Utilities', 1500, 500, { taxPaise: 100 });
  await expense('Utilities', 900, 900);
  await expense('Rent', 2000, 0);
  await expense('Marketing', 23456, 0, { date: day(-10) });
  const duplicate = await expense('Transport', 88888, 0);
  ok(await f.write(`/api/expenses/${duplicate.id}`, { reason: 'Duplicate entry' }, f.owner, 'DELETE'));

  const { deliveryOrder } = ok(await f.write('/api/delivery/simulate', { provider: 'swiggy' }));
  const simulated = ok(await f.write(`/api/delivery/${deliveryOrder.id}/status`, {
    status: 'accepted', fulfillment: 'prepacked', reason: 'Test order',
  })).order;
  const simulatedPaid = await pay(simulated);
  assert.equal(simulatedPaid.paymentStatus, 'paid');
  assert.equal(simulatedPaid.source, 'simulation');
  assert.ok(simulatedPaid.totalPaise > 0);

  const range = { from: today, to: today };
  const report = ok(await f.get(closeout, f.owner, range));
  const expectedSummary = {
    orders: 2,
    netSalesPaise: 22900,
    netTaxPaise: 1145,
    netBilledPaise: 24050,
    roundOffPaise: 5,
    cogsPaise: 4000,
    wasteCostPaise: 4300,
    purchasesPaise: 7875,
    expensesPaise: 4500,
    expensePaidPaise: 1400,
    expenseDuePaise: 3100,
    missingCostOrders: 1,
    grossProfitPaise: 18900,
    operatingProfitPaise: 10105,
    operatingMarginPercent: 44.13,
  };
  for (const [field, expected] of Object.entries(expectedSummary)) {
    assert.equal(report.summary[field], expected, field);
  }
  assert.deepEqual(report.expenseBreakdown.toSorted((a, b) => a.category.localeCompare(b.category)), [
    { category: 'Rent', totalPaise: 2000, paidPaise: 0, duePaise: 2000, count: 1 },
    { category: 'Utilities', totalPaise: 2500, paidPaise: 1400, duePaise: 1100, count: 2 },
  ]);
  assert.deepEqual(
    report.topItems.map(({ name, quantity, revenuePaise }) => ({ name, quantity, revenuePaise })),
    [
      { name: preparedItem.name, quantity: 1, revenuePaise: 21900 },
      { name: uncostedItem.name, quantity: 1, revenuePaise: 1000 },
    ],
  );

  const earlier = day(-10);
  const earlierReport = ok(await f.get(closeout, f.owner, { from: earlier, to: earlier }));
  assert.equal(earlierReport.summary.orders, 0);
  assert.equal(earlierReport.summary.operatingProfitPaise, -23456);
  assert.equal(earlierReport.summary.operatingMarginPercent, null);
  denied(await f.get(closeout, f.owner, { from: today, to: earlier }), 400);
});

test('finance closeout is tenant scoped and requires both report and expense access', async (t) => {
  const adminEmail = 'closeout-admin@qa.test';
  const adminPassword = 'CloseoutAdmin123!';
  const f = await fixture(t, ':memory:', {
    platformEnv: { MALAR_PLATFORM_EMAIL: adminEmail, MALAR_PLATFORM_PASSWORD: adminPassword },
  });
  const admin = await f.login(adminEmail, adminPassword);
  const today = day(0);
  async function openRestaurant(name) {
    const { restaurant } = ok(await f.write('/api/platform/restaurants', {
      businessName: name, ownerName: `${name} owner`,
      ownerEmail: `${randomUUID()}@qa.test`, initialPassword: 'OwnerInitial123!',
      outletName: name, outletCode: randomUUID().slice(0, 8),
      license: { plan: 'Growth', status: 'active', validUntil: day(30) },
    }, admin));
    const { email } = restaurant.owners[0];
    const firstSignIn = await f.login(email, 'OwnerInitial123!');
    ok(await f.write('/api/me/password', {
      currentPassword: 'OwnerInitial123!', newPassword: 'OwnerChosen456!',
    }, firstSignIn));
    const session = await f.login(email, 'OwnerChosen456!');
    const outletId = restaurant.outlets[0].id;
    const write = (path, data) => f.write(path, { outletId, ...data }, session);
    const read = (outlet = outletId, actor = session) => f.get(closeout, actor, {
      outletId: outlet, from: today, to: today,
    });
    return { outletId, write, read };
  }
  const primary = await openRestaurant('Primary closeout restaurant');
  const foreign = await openRestaurant('Foreign closeout restaurant');
  ok(await foreign.write('/api/expenses', {
    date: today, category: 'Foreign private cost', description: 'Foreign expenses',
    amountPaise: 11223, paidPaise: 0,
  }));
  assert.equal(ok(await foreign.read()).summary.expensesPaise, 11223);
  const ownReport = ok(await primary.read());
  assert.equal(ownReport.summary.expensesPaise, 0);
  assert.deepEqual(ownReport.expenseBreakdown, []);
  denied(await primary.read(foreign.outletId), 403);
  denied(await foreign.read(primary.outletId), 403);

  for (const [reports, expenses] of [[true, false], [false, true], [true, true]]) {
    const email = `${randomUUID()}@qa.test`;
    const password = 'FinanceSetup123!';
    ok(await primary.write('/api/staff', {
      name: 'Finance access test', email, password, role: 'manager',
      outletIds: [primary.outletId],
      permissions: {
        reports: { read: reports, write: false },
        expenses: { read: expenses, write: false },
      },
    }));
    const session = await f.login(email, password);
    const result = await primary.read(primary.outletId, session);
    if (reports && expenses) assert.equal(ok(result).summary.expensesPaise, 0);
    else denied(result, 403);
  }
});
