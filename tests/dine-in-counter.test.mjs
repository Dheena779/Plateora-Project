import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,ok,denied} from './service-fixture.mjs';
test('dine-in counter and table orders route kitchen lines and counter orders issue collection tokens',async t=>{
 const f=await fixture(t);
 const tea=ok(await f.write('/api/menu',{name:'Token tea',category:'Drinks',pricePaise:2000,preparationMode:'counter'})).item;
 const meal=ok(await f.write('/api/menu',{name:'Kitchen meal',category:'Main',pricePaise:20000,preparationMode:'kitchen'})).item;
 const table=ok(await f.get('/api/bootstrap')).tables.find(row=>row.status==='available');
 const body={orderType:'dine-in',fulfillment:'counter',items:[{menuItemId:tea.id,quantity:2}]};
 let order=ok(await f.write('/api/orders',body)).order;
 assert.equal(order.tableId,null);assert.equal(order.collectionToken,order.number);assert.equal(order.kitchenTickets.length,0);assert.equal(order.packagingFeePaise,0);
 order=ok(await f.write('/api/orders/'+order.id+'/pay',{method:'cash'})).order;
 assert.equal(order.paymentStatus,'paid');assert.equal(order.collectionStatus,'ready_for_collection');
 order=ok(await f.write('/api/orders/'+order.id+'/collect',{})).order;assert.equal(order.collectionStatus,'collected');
 const mixed=ok(await f.write('/api/orders',{orderType:'dine-in',tableId:table.id,items:[{menuItemId:tea.id,quantity:1},{menuItemId:meal.id,quantity:1}]})).order;
 assert.equal(mixed.collectionToken,null);assert.equal(mixed.kitchenTickets.length,1);assert.deepEqual(mixed.kitchenTickets[0].items.map(i=>i.name),['Kitchen meal']);assert.equal(mixed.packagingFeePaise,0);
});

test('pickup bills preserve kitchen preparation while printing a collection token', async t => {
  const f = await fixture(t);
  const gravy = ok(await f.write('/api/menu', {name: 'Butter masala', category: 'Food', pricePaise: 22000, preparationMode: 'kitchen'})).item;
  const snack = ok(await f.write('/api/menu', {name: 'Ready samosa', category: 'Snacks', pricePaise: 2000, preparationMode: 'counter'})).item;
  const lines = [gravy, snack].map(item => ({menuItemId: item.id, quantity: 1}));
  for (const orderType of ['dine-in', 'takeaway']) {
    let order = ok(await f.write('/api/orders', {orderType, fulfillment: 'counter', items: lines})).order;
    assert.equal(order.collectionToken, order.number);
    assert.equal(order.tableId, null);
    assert.deepEqual(order.kitchenTickets.flatMap(ticket => ticket.items.map(item => item.name)), ['Butter masala']);
    order = ok(await f.write('/api/orders/' + order.id + '/items', {
      revision: order.revision,
      items: [{menuItemId: gravy.id, quantity: 2}],
    })).order;
    assert.equal(order.kitchenTickets.length, 2);
    assert.deepEqual(order.kitchenTickets.map(ticket => ticket.items[0].quantity), [1, 2]);
    order = ok(await f.write('/api/orders/' + order.id + '/pay', {method: 'cash'})).order;
    assert.equal(order.collectionStatus, 'awaiting_kitchen');
    denied(await f.write('/api/orders/' + order.id + '/collect'), 409);
    order = ok(await f.write('/api/orders/' + order.id + '/kitchen', {status: 'ready'})).order;
    assert.equal(order.collectionStatus, 'ready_for_collection');
    assert.equal(ok(await f.write('/api/orders/' + order.id + '/collect')).order.collectionStatus, 'collected');
  }
  const table = ok(await f.get('/api/bootstrap')).tables.find(row => row.status === 'available');
  const dineIn = ok(await f.write('/api/orders', {orderType: 'dine-in', tableId: table.id, items: [lines[1]]})).order;
  assert.equal(dineIn.collectionToken, null);
  assert.equal(dineIn.kitchenTickets.length, 0);
});
