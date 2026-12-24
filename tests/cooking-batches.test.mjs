import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fixture, ok, denied } from './service-fixture.mjs';
import { applyTenantSnapshot, exportTenant } from '../server/tenant-snapshot.mjs';

const path = '/api/inventory/cooking';

async function cookingFixture(t) {
  const app = await fixture(t);
  const material = ok(await app.write('/api/inventory/materials', {
    name: 'Cooking test rice', unit: 'kg', openingMilli: 10000, minimumMilli: 2000, unitCostPaise: 8000,
  })).material;
  const dish = ok(await app.write('/api/menu', {
    name: 'Prepared biryani', category: 'Lunch', pricePaise: 20000, preparationMode: 'counter',
  })).item;
  const recipe = { menuItemId: dish.id, ingredients: [{ materialId: material.id, quantityMilli: 500 }] };
  const list = async () => ok(await app.get(path));
  const stock = async () => ok(await app.get('/api/inventory')).materials.find((row) => row.id === material.id).stockMilli;
  const enable = (enabled = true) => app.write(`${path}/products`, { menuItemId: dish.id, enabled });
  const prepare = (quantity, commandId = randomUUID()) => app.write(`${path}/batches`, { menuItemId: dish.id, quantity, commandId });
  const order = (quantity, commandId = randomUUID()) => app.write('/api/orders', { orderType: 'takeaway', items: [{ menuItemId: dish.id, quantity }], commandId });
  return { ...app, material, dish, recipe, list, stock, enable, prepare, order };
}

test('cooking, reservations, settlement and wastage use one raw-stock deduction and preserve order retries', async (t) => {
  const f = await cookingFixture(t);
  denied(await f.enable(), 409);
  ok(await f.write('/api/inventory/recipes', f.recipe));
  const preTracking = ok(await f.order(1)).order;
  ok(await f.enable());
  denied(await f.prepare(21), 409);
  assert.equal(await f.stock(), 10000);
  const batchCommand = randomUUID();
  const first = ok(await f.prepare(4, batchCommand)).batch;
  assert.equal(ok(await f.prepare(4, batchCommand)).batch.id, first.id);
  assert.equal(first.costPaise, 16000);
  const second = ok(await f.prepare(6)).batch;
  assert.equal(await f.stock(), 5000);

  const orderCommand = randomUUID();
  const bill = ok(await f.order(5, orderCommand)).order;
  assert.equal(ok(await f.order(5, orderCommand)).order.id, bill.id);
  let saved = await f.list();
  assert.deepEqual(saved.summary, { prepared: 10, reserved: 5, sold: 0, available: 5, wastage: 0 });
  assert.ok(saved.batches.every((batch) => batch.reserved <= batch.prepared));
  assert.equal(saved.batches.reduce((sum, batch) => sum + batch.reserved, 0), 5);
  denied(await f.order(6), 409);
  denied(await f.enable(false), 409);

  const collected = ok(await f.write(`/api/orders/${bill.id}/pay`, { method: 'cash' })).order;
  assert.equal(collected.cogsPaise, 20000);
  assert.equal(await f.stock(), 5000);
  ok(await f.write(`/api/orders/${preTracking.id}/pay`, { method: 'cash' }));
  assert.equal(await f.stock(), 4500, 'an older unreserved order still consumes its usual recipe');

  const cancelled = ok(await f.order(2)).order;
  assert.equal((await f.list()).summary.reserved, 2);
  ok(await f.write(`/api/orders/${cancelled.id}/cancel`));
  assert.equal((await f.list()).summary.reserved, 0);
  const availableBatch = (await f.list()).batches.find((batch) => batch.available >= 2);
  const wastePath = `${path}/batches/${availableBatch.id}/waste`;
  denied(await f.write(wastePath, { quantity: availableBatch.available + 1, reason: 'Too many' }), 409);
  const waste = { quantity: 2, reason: 'End of service', commandId: randomUUID() };
  assert.deepEqual(ok(await f.write(wastePath, waste)), ok(await f.write(wastePath, waste)));
  saved = await f.list();
  assert.deepEqual(saved.summary, { prepared: 10, reserved: 0, sold: 5, available: 3, wastage: 2 });
  assert.ok(saved.batches.find((batch) => batch.id === second.id));
  assert.equal(await f.stock(), 4500);
});

test('concurrent bills cannot reserve the same portion, and cooking sync preserves its outlet and counts', async (t) => {
  const f = await cookingFixture(t);
  const businessId = f.app.db.prepare('SELECT business_id FROM outlets WHERE id=?').get(f.outletId).business_id;
  const oldSnapshot = exportTenant(f.app.db, businessId);
  assert.equal(Object.hasOwn(oldSnapshot.tables, 'cooking_batches'), false);
  assert.ok(applyTenantSnapshot(f.app.db, oldSnapshot, { businessId }).ok);
  ok(await f.write('/api/inventory/recipes', f.recipe));
  ok(await f.enable());
  const remaining = async () => ok(await f.get('/api/bootstrap')).menu.find(item=>item.id===f.dish.id).availablePortions;
  assert.equal(await remaining(),0);
  ok(await f.prepare(3));
  assert.equal(await remaining(),3);
  const results = await Promise.all([f.order(2), f.order(2)]);
  assert.equal(await remaining(),1);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  const { order } = results.find((result) => result.status === 200).body;
  denied(await f.write(`/api/orders/${order.id}/items`, { revision: order.revision, items: [{ menuItemId: f.dish.id, quantity: 2 }] }), 409);
  assert.equal((await f.list()).summary.reserved, 2);
  const otherOutlet = ok(await f.get(path, f.owner, { outletId: f.otherOutletId }));
  assert.equal(otherOutlet.summary.available, 0);
  const cashier = await f.staff();
  denied(await f.get(path, cashier.session), 403);
  const snapshot = exportTenant(f.app.db, businessId);
  assert.ok(applyTenantSnapshot(f.app.db, snapshot, { businessId }).ok);
  assert.equal(snapshot.tables.cooking_allocations.length, 1);
  assert.equal((await f.list()).summary.reserved, 2);
  delete snapshot.tables.cooking_batches;
  assert.throws(() => applyTenantSnapshot(f.app.db, snapshot, { businessId }), /cannot erase|outside this restaurant/i);
});

test('stock threshold and unit cost updates reject stale settings and preserve the ledger quantity', async (t) => {
  const f = await cookingFixture(t);
  const route = `/api/inventory/materials/${f.material.id}`;
  const settings = { minimumMilli: 3500, unitCostPaise: 9000, expectedMinimumMilli: 2000, expectedUnitCostPaise: 8000 };
  const { material } = ok(await f.write(route, settings, f.owner, 'PATCH'));
  assert.equal(material.minimumMilli, 3500);
  assert.equal(material.unitCostPaise, 9000);
  assert.equal(material.stockMilli, 10000);
  denied(await f.write(route, settings, f.owner, 'PATCH'), 409);
  denied(await f.write(route, { ...settings, outletId: f.otherOutletId }, f.owner, 'PATCH'), 404);
});

test('shared serving sizes reserve base stock, charge side recipes and reconcile actual counts', async t => {
  const f = await cookingFixture(t);
  const side = ok(await f.write('/api/inventory/materials', {name:'Side onions',unit:'kg',openingMilli:1000,minimumMilli:750,unitCostPaise:4000})).material;
  const full = ok(await f.write('/api/menu', {name:'Full plate',category:'Lunch',pricePaise:20000,preparationMode:'counter'})).item;
  const half = ok(await f.write('/api/menu', {name:'Half plate',category:'Lunch',pricePaise:10000,preparationMode:'counter'})).item;
  ok(await f.write('/api/inventory/recipes',f.recipe));
  ok(await f.write('/api/inventory/recipes',{menuItemId:full.id,ingredients:[{materialId:side.id,quantityMilli:250}]}));
  ok(await f.enable());
  ok(await f.prepare(8));
  for (const [item,units] of [[full,4],[half,2]]) ok(await f.write(`${path}/portion-sizes`,{menuItemId:item.id,baseItemId:f.dish.id,units}));
  const create = (menuItemId,quantity=1) => f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId,quantity}]});
  const occasion = ok(await create(full.id)).order;
  denied(await create(half.id,3),409);
  const twoHalves = ok(await create(half.id,2)).order;
  assert.equal((await f.list()).summary.available,0);
  ok(await f.write(`/api/orders/${twoHalves.id}/cancel`));
  assert.equal((await f.list()).summary.available,4);
  const saved = ok(await f.write(`/api/orders/${occasion.id}/pay`,{method:'cash'})).order;
  assert.equal(saved.cogsPaise,17000);
  assert.equal(await f.stock(),6000);
  const bootstrap = () => f.get('/api/bootstrap').then(ok);
  assert.equal((await bootstrap()).lowStock,1);
  denied(await f.write('/api/inventory/counts',{materialId:side.id,expectedMilli:1000,countedMilli:700,note:'Shelf count'}),409);
  const counted = ok(await f.write('/api/inventory/counts',{materialId:side.id,expectedMilli:750,countedMilli:600,note:'Shelf count'}));
  assert.equal(counted.varianceMilli,-150);
  assert.equal(counted.material.stockMilli,600);
  const businessId = f.app.db.prepare('SELECT business_id FROM outlets WHERE id=?').get(f.outletId).business_id;
  const snapshot = exportTenant(f.app.db,businessId);
  assert.equal(snapshot.tables.cooking_portion_sizes.length,2);
  assert.ok(applyTenantSnapshot(f.app.db,snapshot,{businessId}).ok);
});
