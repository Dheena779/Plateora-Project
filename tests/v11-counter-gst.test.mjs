import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {fixture,ok,denied,day} from './service-fixture.mjs';

async function setup(t,dbPath){
  const f=await fixture(t,dbPath),boot=ok(await f.get('/api/bootstrap'));
  f.food=ok(await f.write('/api/menu',{name:'Test biryani',description:'Fresh',category:'Foods',pricePaise:25000,vegetarian:false,taxBps:500,preparationMode:'kitchen'})).item;
  f.snack=ok(await f.write('/api/menu',{name:'Test samosa',description:'Ready',category:'Snacks',pricePaise:2000,vegetarian:true,taxBps:500,preparationMode:'counter'})).item;
  f.tableId=boot.tables[0].id;
  f.settings=values=>f.write('/api/outlet-settings',values,f.owner,'PATCH');
  f.order=(values={},session=f.owner)=>f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:f.food.id,quantity:1}],...values},session);
  f.pay=(order,session=f.owner)=>f.write(`/api/orders/${order.id}/pay`,{revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'},session);
  f.tax=(params={},session=f.owner)=>f.get('/api/tax-report',session,{from:day(0),to:day(0),...params});
  return f;
}

test('restaurant settings are scoped, owner-managed and validate tax percentages, mode and GSTIN',async t=>{
  const f=await setup(t),cashier=await f.staff(),manager=await f.staff({role:'manager'});
  const original=ok(await f.get('/api/outlet-settings'));assert.equal(original.taxConfig.priceMode,'exclusive');assert.equal(original.takeawayFulfillment,'kitchen');
  denied(await f.settings({taxConfig:{priceMode:'other'}}),400);
  denied(await f.settings({taxConfig:{enabled:'yes'}}),400);
  denied(await f.settings({taxConfig:{cgstBps:10000,sgstBps:1}}),400);
  denied(await f.settings({taxConfig:{cgstBps:2.5}}),400);
  denied(await f.settings({taxConfig:{gstin:'BAD'}}),400);
  denied(await f.write('/api/outlet-settings',{takeawayFulfillment:'counter'},manager.session,'PATCH'),403);
  denied(await f.write('/api/outlet-settings',{takeawayFulfillment:'counter'},cashier.session,'PATCH'),403);
  const saved=ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250,gstin:'33AAACB2894G1Z9'},takeawayFulfillment:'counter'}));
  assert.equal(saved.taxConfig.gstin,'33AAACB2894G1Z9');
  const other=ok(await f.get('/api/outlet-settings',f.owner,{outletId:f.otherOutletId}));assert.equal(other.taxConfig.priceMode,'exclusive');assert.equal(other.takeawayFulfillment,'kitchen');
});

test('inclusive prices extract GST without adding it, and paid reports and cashier net sales exclude the tax component',async t=>{
  const f=await setup(t),cashier=await f.staff();
  ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250,gstin:'33AAACB2894G1Z9'}}));
  let order=ok(await f.order({},cashier.session)).order;
  assert.equal(order.subtotalPaise,25000);assert.equal(order.totalPaise,25000);assert.equal(order.taxablePaise,23810);assert.equal(order.taxPaise,1190);assert.equal(order.cgstPaise,595);assert.equal(order.sgstPaise,595);assert.equal(order.taxBreakdownSource,'configured');assert.equal(order.unallocatedTaxPaise,0);
  assert.equal(order.items[0].taxMode,'inclusive');assert.equal(order.items[0].taxablePaise,23810);
  order=ok(await f.pay(order,cashier.session)).order;
  const report=ok(await f.tax());assert.equal(report.summary.totalCollectedPaise,25000);assert.equal(report.summary.taxablePaise,23810);assert.equal(report.summary.taxPaise,1190);assert.equal(report.bills[0].gstin,'33AAACB2894G1Z9');assert.equal(report.ratewise[0].rateBps,500);
  const analytics=ok(await f.get('/api/analytics',f.owner,{from:day(0),to:day(0)}));assert.equal(analytics.summary.netSalesPaise,23810);assert.equal(analytics.summary.operatingProfitPaise,23810);assert.equal(analytics.tax[0].taxablePaise,23810);
  const activity=ok(await f.get('/api/staff-activity',f.owner,{from:day(0),to:day(0)}));assert.equal(activity.cashiers.find(row=>row.userId===cashier.user.id).netSalesPaise,23810);
});

test('inclusive discounts and rounding reconcile exactly, while disabled and outlet-wide GST remain explicit',async t=>{
  const f=await setup(t);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250}}));
  let order=ok(await f.order()).order;order=ok(await f.write(`/api/orders/${order.id}/discount`,{type:'percent',value:10,reason:'Offer'})).order;
  assert.equal(order.discountPaise,2500);assert.equal(order.totalPaise,22500);assert.equal(order.taxPaise,1071);assert.equal(order.taxablePaise,21429);assert.equal(order.cgstPaise+order.sgstPaise,1071);
  order=ok(await f.write(`/api/orders/${order.id}/roundoff`,{revision:order.revision,mode:'nearest'})).order;assert.equal(order.totalPaise,22500);assert.equal(order.unroundedTotalPaise,22500);
  ok(await f.settings({taxConfig:{enabled:false,priceMode:'inclusive',rateSource:'outlet',cgstBps:900,sgstBps:900}}));
  const untaxed=ok(await f.order()).order;assert.equal(untaxed.totalPaise,25000);assert.equal(untaxed.taxablePaise,25000);assert.equal(untaxed.taxPaise,0);assert.equal(untaxed.items[0].taxBps,0);
  ok(await f.settings({taxConfig:{enabled:true,priceMode:'exclusive',rateSource:'item',cgstBps:900,sgstBps:900}}));
  const outletTax=ok(await f.order()).order;assert.equal(outletTax.taxPaise,4500);assert.equal(outletTax.totalPaise,29500);assert.equal(outletTax.items[0].taxBps,1800);
});

test('order GST settings and line preparation snapshots survive later settings/menu edits and item additions',async t=>{
  const f=await setup(t);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250,gstin:'33AAACB2894G1Z9'}}));
  let order=ok(await f.order()).order;ok(await f.settings({taxConfig:{enabled:false,priceMode:'exclusive',gstin:''}}));
  ok(await f.write(`/api/menu/${f.food.id}`,{preparationMode:'counter'},f.owner,'PATCH'));
  order=ok(await f.write(`/api/orders/${order.id}/items`,{revision:order.revision,items:[{menuItemId:f.food.id,quantity:1}]})).order;
  assert.equal(order.totalPaise,50000);assert.equal(order.taxPaise,2380);assert.equal(order.taxConfig.gstin,'33AAACB2894G1Z9');assert.equal(order.items[0].preparationMode,'kitchen');assert.equal(order.items[1].preparationMode,'counter');assert.equal(order.kitchenTickets.length,1);assert.equal(order.kitchenTickets[0].items.length,1);
});

test('mixed table orders create KOT only for kitchen dishes and ready-only table orders never enter KDS',async t=>{
  const f=await setup(t);
  const mixed=ok(await f.order({orderType:'dine-in',tableId:f.tableId,items:[{menuItemId:f.food.id,quantity:1},{menuItemId:f.snack.id,quantity:2}]})).order;
  assert.equal(mixed.kitchenTickets.length,1);
  assert.equal(mixed.kitchenTickets[0].items.length,1);
  const [kitchenItem] = mixed.kitchenTickets[0].items;
  assert.equal(kitchenItem.menuItemId,f.food.id);
  assert.equal(kitchenItem.description,'Fresh');
  assert.equal(kitchenItem.quantity,1);
  const table2=ok(await f.get('/api/bootstrap')).tables.find(table=>table.id!==f.tableId);
  const ready=ok(await f.order({orderType:'dine-in',tableId:table2.id,items:[{menuItemId:f.snack.id,quantity:1}]})).order;assert.equal(ready.kitchenTickets.length,0);assert.equal(ready.kitchenStatus,'ready');
  denied(await f.write(`/api/orders/${ready.id}/kitchen`,{status:'preparing'}),409);
});

test('kitchen ticket history uses India dates and includes cancelled tickets for authorized staff', async t => {
  const f = await setup(t);
  const chef = await f.staff({ role: 'chef' });
  const staff = await f.staff({ role: 'staff' });
  const earlier = ok(await f.order()).order;
  const later = ok(await f.order()).order;
  const earlierTicket = earlier.kitchenTickets[0].id;
  const laterTicket = later.kitchenTickets[0].id;
  const setTime = f.app.db.prepare('UPDATE kitchen_tickets SET created_at=? WHERE id=?');
  setTime.run('2026-01-10T18:29:59.999Z', earlierTicket);
  setTime.run('2026-01-10T18:30:00.000Z', laterTicket);
  ok(await f.write('/api/orders/' + earlier.id + '/cancel'));
  ok(await f.write('/api/kitchen/' + laterTicket, { status: 'preparing' }, chef.session));

  const read = (from, to, session = chef.session, params = {}) =>
    f.get('/api/kitchen/tickets', session, { from, to, ...params });
  const cancelled = ok(await read('2026-01-10', '2026-01-10')).tickets;
  assert.deepEqual(cancelled.map(ticket => [ticket.id, ticket.kitchenStatus]), [[earlierTicket, 'cancelled']]);
  const accepted = ok(await read('2026-01-11', '2026-01-11')).tickets;
  assert.equal(accepted.length, 1);
  assert.equal(accepted[0].id, laterTicket);
  assert.equal(accepted[0].kitchenStatus, 'preparing');
  assert.ok(accepted[0].startedAt);
  assert.deepEqual(ok(await read('2026-01-10', '2026-01-11')).tickets.map(ticket => ticket.id), [earlierTicket, laterTicket]);
  denied(await read('2026-01-11', '2026-01-10'), 400);
  denied(await read('2026-02-31', '2026-03-04'), 400);
  denied(await read('2026-01-10', '2026-01-11', staff.session), 403);
  denied(await read('2026-01-10', '2026-01-11', chef.session, { outletId: f.otherOutletId }), 403);
});

test('counter takeaway bypasses KDS, requires payment before collection and records handover exactly once',async t=>{
  const f=await setup(t),cashier=await f.staff(),chef=await f.staff({role:'chef',permissions:{billing:{read:true,write:true}}});
  ok(await f.settings({takeawayFulfillment:'counter'}));let order=ok(await f.order({items:[{menuItemId:f.snack.id,quantity:1}]},cashier.session)).order;
  assert.equal(order.fulfillment,'counter');assert.equal(order.collectionToken,order.number);assert.equal(order.collectionStatus,'awaiting_payment');assert.equal(order.kitchenTickets.length,0);assert.equal(order.kitchenStatus,'ready');assert.equal(order.items[0].preparationMode,'counter');
  denied(await f.write(`/api/orders/${order.id}/collect`,{},cashier.session),409);
  denied(await f.order({orderType:'dine-in',tableId:f.tableId,fulfillment:'counter'}),400);
  denied(await f.write(`/api/orders/${order.id}/move`,{tableId:f.tableId}),409);
  const kitchen=ok(await f.order({fulfillment:'kitchen'})).order;denied(await f.write(`/api/orders/${kitchen.id}/merge`,{sourceOrderId:order.id}),409);
  order=ok(await f.pay(order,cashier.session)).order;assert.equal(order.collectionStatus,'ready_for_collection');
  denied(await f.write(`/api/orders/${order.id}/collect`,{},chef.session),403);
  const commandId='collection-once',first=ok(await f.write(`/api/orders/${order.id}/collect`,{commandId},cashier.session)).order,again=ok(await f.write(`/api/orders/${order.id}/collect`,{commandId},cashier.session)).order;
  assert.equal(first.collectionStatus,'collected');assert.equal(first.collectedAt,again.collectedAt);assert.equal(first.collectedBy.id,cashier.user.id);assert.equal(first.totalPaise,order.totalPaise);
  const otherActor=ok(await f.write(`/api/orders/${order.id}/collect`)).order;assert.equal(otherActor.collectedBy.id,cashier.user.id);assert.equal(f.app.db.prepare("SELECT COUNT(*) n FROM staff_activity_events WHERE action='order.collected' AND entity_id=?").get(order.id).n,1);
});

test('cooked pickup and ready snacks retain their original routing after database reopen',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-v11-reopen-'));t.after(async()=>{const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-v11-reopen-'));await rm(target,{recursive:true,force:true});});const path=join(directory,'data.sqlite');
  const f=await setup(t,path);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet'},takeawayFulfillment:'counter'}));const order=ok(await f.pay(ok(await f.order()).order)).order;
  const ready=ok(await f.order({orderType:'dine-in',tableId:f.tableId,items:[{menuItemId:f.snack.id,quantity:1}]})).order;
  await f.app.close();const reopened=await fixture(t,path),boot=ok(await reopened.get('/api/bootstrap'));
  const saved=boot.orders.find(o=>o.id===order.id);assert.equal(saved.totalPaise,25000);assert.equal(saved.taxPaise,1190);assert.equal(saved.cgstPaise,595);assert.equal(saved.kitchenTickets.length,1);assert.equal(saved.collectionStatus,'awaiting_kitchen');assert.equal(boot.orders.find(o=>o.id===ready.id).kitchenTickets.length,0);assert.equal(reopened.app.db.prepare('PRAGMA foreign_key_check').all().length,0);await reopened.app.close();
});

test('tax report uses paid India dates, isolates outlets and excludes open, cancelled and demo delivery bills',async t=>{
  const f=await setup(t);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:900,sgstBps:900}}));
  const paid=ok(await f.pay(ok(await f.order()).order)).order,unpaid=ok(await f.order()).order,cancelled=ok(await f.order()).order;ok(await f.write(`/api/orders/${cancelled.id}/cancel`));
  const demo=ok(await f.write('/api/integrations/simulate')).order;ok(await f.pay(demo));
  const report=ok(await f.tax());assert.equal(report.summary.orders,1);assert.equal(report.summary.taxPaise,3814);assert.equal(report.summary.taxablePaise,21186);assert.equal(report.excludedSimulationBills,1);assert.deepEqual(report.bills.map(o=>o.id),[paid.id]);assert.ok(!report.bills.some(o=>o.id===unpaid.id));
  const foreign=ok(await f.tax({outletId:f.otherOutletId}));assert.equal(foreign.summary.orders,0);
  const cashier=await f.staff();denied(await f.tax({outletId:f.otherOutletId},cashier.session),403);denied(await f.tax({outletId:'all'},cashier.session),403);
  f.app.db.prepare('UPDATE orders SET paid_at=? WHERE id=?').run('2026-12-01T18:30:00.000Z',paid.id);assert.equal(ok(await f.tax({from:'2026-12-02',to:'2026-12-02'})).summary.orders,1);assert.equal(ok(await f.tax({from:'2026-12-01',to:'2026-12-01'})).summary.orders,0);
});

test('legacy generic tax is preserved without inventing historical GSTIN or CGST/SGST allocation',async t=>{
  const f=await setup(t);let order=ok(await f.pay(ok(await f.order()).order)).order;
  f.app.db.prepare("UPDATE orders SET tax_config_json='',tax_breakdown_source='legacy-unallocated',cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise WHERE id=?").run(order.id);
  f.app.db.prepare("UPDATE order_items SET tax_breakdown_source='legacy-unallocated',cgst_bps=0,sgst_bps=0,cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise WHERE order_id=?").run(order.id);
  ok(await f.settings({taxConfig:{priceMode:'inclusive',gstin:'33AAACB2894G1Z9',rateSource:'outlet'}}));
  const report=ok(await f.tax());assert.equal(report.summary.taxPaise,1250);assert.equal(report.summary.cgstPaise,0);assert.equal(report.summary.sgstPaise,0);assert.equal(report.summary.unallocatedTaxPaise,1250);assert.equal(report.bills[0].gstin,'');assert.equal(report.bills[0].taxBreakdownSource,'legacy-unallocated');assert.equal(report.ratewise[0].unallocatedTaxPaise,1250);
});

test('counter payment consumes recipes once, collection never consumes again, and inclusive profit excludes GST',async t=>{
  const f=await setup(t);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet'},takeawayFulfillment:'counter'}));
  const material=ok(await f.write('/api/inventory/materials',{name:'Counter rice',unit:'kg',minimumMilli:1000,unitCostPaise:10000,openingMilli:10000})).material;
  ok(await f.write('/api/inventory/recipes',{menuItemId:f.food.id,ingredients:[{materialId:material.id,quantityMilli:500}]}));
  let order=ok(await f.order()).order;const payment={commandId:'counter-payment',method:'cash'};order=ok(await f.write(`/api/orders/${order.id}/pay`,payment)).order;ok(await f.write(`/api/orders/${order.id}/pay`,payment));
  denied(await f.write(`/api/orders/${order.id}/collect`),409);
  ok(await f.write(`/api/orders/${order.id}/kitchen`,{status:'ready'}));
  ok(await f.write(`/api/orders/${order.id}/collect`));ok(await f.write(`/api/orders/${order.id}/collect`));
  const inventory=ok(await f.get('/api/inventory'));assert.equal(inventory.materials.find(row=>row.id===material.id).stockMilli,9500);assert.equal(inventory.movements.filter(row=>row.orderId===order.id&&row.type==='consumption').length,1);
  const analytics=ok(await f.get('/api/analytics',f.owner,{from:day(0),to:day(0)}));assert.equal(analytics.summary.cogsPaise,5000);assert.equal(analytics.summary.operatingProfitPaise,18810);
});

test('manual inclusive rounding stays separate from tax and differently configured open bills cannot merge',async t=>{
  const f=await setup(t);ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250}}));
  let order=ok(await f.order()).order;
  order=ok(await f.write(`/api/orders/${order.id}/roundoff`,{revision:order.revision,mode:'manual',targetPaise:24900,reason:'Round target'})).order;
  assert.equal(order.totalPaise,24900);assert.equal(order.roundOffPaise,-100);assert.equal(order.unroundedTotalPaise,25000);assert.equal(order.taxPaise,1190);
  ok(await f.pay(order));const report=ok(await f.tax());assert.equal(report.summary.taxablePaise,23810);assert.equal(report.summary.taxPaise,1190);assert.equal(report.summary.roundOffPaise,-100);assert.equal(report.summary.totalCollectedPaise,24900);
  const inclusive=ok(await f.order()).order;ok(await f.settings({taxConfig:{priceMode:'exclusive'}}));const exclusive=ok(await f.order()).order;
  denied(await f.write(`/api/orders/${inclusive.id}/merge`,{sourceOrderId:exclusive.id}),409);
});

test('POS takeaway packaging follows quantities, GST, settlement and reports', async t => {
  const f = await setup(t);
  const bootstrap = ok(await f.get('/api/bootstrap'));
  assert.equal(bootstrap.outlet.takeawayPackagingFeePerItemPaise, 1000);
  ok(await f.settings({taxConfig:{priceMode:'exclusive',rateSource:'outlet',cgstBps:250,sgstBps:250}}));

  let order = ok(await f.order({
    packagingFeePerItemPaise: 1000,
    items: [{menuItemId:f.food.id,quantity:2}],
  })).order;
  assert.equal(order.subtotalPaise, 50000);
  assert.equal(order.packagingFeePaise, 2000);
  assert.equal(order.taxPaise, 2600);
  assert.equal(order.totalPaise, 54600);
  assert.equal(order.items.length, 1);
  assert.equal(order.items[0].pricePaise, 25000);

  order = ok(await f.write(`/api/orders/${order.id}/items`, {
    revision:order.revision,
    items:[{menuItemId:f.food.id,quantity:1}],
  })).order;
  assert.equal(order.packagingFeePaise, 3000);
  assert.equal(order.totalPaise, 81900);
  order = ok(await f.write(`/api/orders/${order.id}/discount`, {
    type:'percent',value:10,reason:'Menu offer',
  })).order;
  assert.equal(order.discountPaise, 7500);
  assert.equal(order.totalPaise, 74025);
  const paid = ok(await f.pay(order)).order;
  assert.equal(paid.payments[0].amountPaise, 74025);
  const tax = ok(await f.tax());
  assert.equal(tax.summary.totalCollectedPaise, 74025);
  assert.equal(tax.summary.taxablePaise, 70500);
  const analytics = ok(await f.get('/api/analytics',f.owner,{from:day(0),to:day(0)}));
  assert.equal(analytics.summary.netSalesPaise, 70500);
  assert.equal(analytics.topItems.find(item => item.name === f.food.name).revenuePaise, 67500);
});

test('takeaway packaging can be overridden or waived and is removed when moved to dine-in', async t => {
  const f = await setup(t);
  ok(await f.settings({taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250}}));
  const takeaway = ok(await f.order({packagingFeePerItemPaise: 1525})).order;
  assert.equal(takeaway.totalPaise, 26525);
  assert.equal(takeaway.taxPaise, 1263);
  assert.equal(ok(await f.order({packagingFeePerItemPaise: 0})).order.totalPaise, 25000);
  assert.equal(ok(await f.order({orderType:'delivery'})).order.packagingFeePaise, 0);
  denied(await f.order({orderType:'delivery',packagingFeePerItemPaise:1000}), 400);
  denied(await f.order({packagingFeePerItemPaise:-1}), 400);
  denied(await f.order({packagingFeePerItemPaise:101.5}), 400);
  const moved = ok(await f.write(`/api/orders/${takeaway.id}/move`, {tableId:f.tableId})).order;
  assert.equal(moved.orderType, 'dine-in');
  assert.equal(moved.packagingFeePaise, 0);
  assert.equal(moved.totalPaise, 25000);
});

test('kitchen takeaway uses the same token from order creation through pickup', async t => {
  const f = await setup(t);
  const raw = ok(await f.order({fulfillment:'kitchen'})).order;
  assert.equal(raw.collectionToken, raw.number);
  assert.equal(raw.kitchenTickets[0].orderNumber, raw.collectionToken);
  const paid = ok(await f.pay(raw)).order;
  assert.equal(paid.collectionStatus, 'awaiting_kitchen');
  denied(await f.write(`/api/orders/${paid.id}/collect`), 409);
  const ready = ok(await f.write(`/api/orders/${paid.id}/kitchen`, {status:'ready'})).order;
  assert.equal(ready.collectionStatus, 'ready_for_collection');
  const collected = ok(await f.write(`/api/orders/${paid.id}/collect`)).order;
  assert.equal(collected.collectionStatus, 'collected');
  assert.equal(collected.collectionToken, raw.collectionToken);
});

test('takeaway packing is included in the GST base before automatic round-off', async t => {
  const f = await setup(t);
  const dish = ok(await f.write('/api/menu', {
    name: 'Chicken Biryani takeaway', category: 'Food', pricePaise: 20000,
    takeawayPackagingFeePaise: 1000, taxBps: 500,
  })).item;
  const items = [{ menuItemId: dish.id, quantity: 1 }];
  ok(await f.settings({ takeawayPackagingEnabled: true, automaticRoundOff: true,
    taxConfig: { enabled: true, priceMode: 'exclusive', rateSource: 'outlet', cgstBps: 250, sgstBps: 250 },
  }));
  const takeaway = ok(await f.order({ packagingUsesMenu: true, items })).order;
  assert.equal(takeaway.subtotalPaise, 20000);
  assert.equal(takeaway.packagingFeePaise, 1000);
  assert.equal(takeaway.taxablePaise, 21000);
  assert.equal(takeaway.cgstPaise, 525);
  assert.equal(takeaway.sgstPaise, 525);
  assert.equal(takeaway.unroundedTotalPaise, 22050);
  assert.equal(takeaway.roundOffPaise, 50);
  const paid = ok(await f.pay(takeaway)).order;
  assert.equal(paid.totalPaise, 22100);
  const report = ok(await f.tax());
  assert.equal(report.summary.taxablePaise, 21000);
  assert.equal(report.summary.taxPaise, 1050);

  const dineIn = ok(await f.order({ orderType: 'dine-in', tableId: f.tableId, items })).order;
  assert.equal(dineIn.packagingFeePaise, 0);
  assert.equal(dineIn.taxablePaise, 20000);
  assert.equal(dineIn.taxPaise, 1000);

  ok(await f.settings({ automaticRoundOff: false, taxConfig: { priceMode: 'inclusive' } }));
  const inclusive = ok(await f.order({ packagingUsesMenu: true, items })).order;
  assert.equal(inclusive.taxablePaise, 20000);
  assert.equal(inclusive.taxPaise, 1000);
  assert.equal(inclusive.totalPaise, 21000);
});

test('menu packaging fees and automatic round-off respect outlet toggles and saved bills', async t => {
  const f = await setup(t);
  ok(await f.settings({takeawayPackagingEnabled:true,automaticRoundOff:true,taxConfig:{enabled:false,gstin:'33AAACB2894G1Z9'}}));
  const dish = ok(await f.write('/api/menu',{
    name:'Custom packaging',category:'Food',pricePaise:17164,takeawayPackagingFeePaise:725,
  })).item;
  assert.equal(dish.takeawayPackagingFeePaise,725);
  const saved = ok(await f.order({packagingUsesMenu:true,items:[{menuItemId:dish.id,quantity:1}]})).order;
  assert.equal(saved.packagingFeePaise,725);
  assert.equal(saved.taxPaise,0);
  assert.equal(saved.unroundedTotalPaise,17889);
  assert.equal(saved.totalPaise,17900);
  assert.equal(saved.roundOffPaise,11);

  ok(await f.write(`/api/menu/${dish.id}`,{takeawayPackagingFeePaise:0},f.owner,'PATCH'));
  ok(await f.settings({takeawayPackagingEnabled:false,automaticRoundOff:false}));
  const disabled = ok(await f.order({packagingUsesMenu:true,items:[{menuItemId:dish.id,quantity:1}]})).order;
  assert.equal(disabled.packagingFeePaise,0);
  assert.equal(disabled.roundOffPaise,0);
  assert.equal(disabled.totalPaise,17164);
  assert.equal(ok(await f.pay(saved)).order.totalPaise,17900);
  assert.equal(ok(await f.pay(disabled)).order.totalPaise,17164);

  ok(await f.settings({takeawayPackagingEnabled:true}));
  const mixed = ok(await f.order({packagingUsesMenu:true,items:[{menuItemId:dish.id,quantity:1},{menuItemId:f.food.id,quantity:2}]})).order;
  assert.equal(mixed.packagingFeePaise,2000);
  assert.deepEqual(mixed.items.map(item=>item.packagingRatePaise),[0,1000]);
  const moved = ok(await f.write(`/api/orders/${mixed.id}/move`,{tableId:f.tableId})).order;
  assert.equal(moved.packagingFeePaise,0);
  assert.equal(moved.totalPaise,67164);
});

test('a dine-in bill routes only marked portions for packing and charges their snapshotted packaging',async t=>{
  const f=await setup(t);
  ok(await f.settings({takeawayPackagingEnabled:true,takeawayPackagingFeePerItemPaise:1000,taxConfig:{enabled:true,cgstBps:250,sgstBps:250,priceMode:'exclusive'}}));
  ok(await f.write('/api/menu/'+f.snack.id,{takeawayPackagingFeePaise:600},f.owner,'PATCH'));
  const initial=ok(await f.order({orderType:'dine-in',tableId:f.tableId,items:[{menuItemId:f.snack.id,quantity:1},{menuItemId:f.food.id,quantity:1,takeawayAddon:true}]})).order;
  assert.equal(initial.packagingFeePaise,1000);
  assert.equal(initial.collectionToken,null);
  assert.equal(initial.paymentStatus,'unpaid');
  const added=ok(await f.write('/api/orders/'+initial.id+'/items',{revision:initial.revision,items:[{menuItemId:f.snack.id,quantity:2,takeawayAddon:true}]})).order;
  assert.equal(added.packagingFeePaise,2200);
  assert.equal(added.taxablePaise,33200);
  assert.equal(added.taxPaise,1660);
  assert.equal(added.totalPaise,34860);
  assert.equal(added.kitchenTickets.length,2);
  assert.equal(added.kitchenTickets[0].items.find(item=>item.menuItemId===f.food.id).takeawayAddon,true);
  assert.equal(added.kitchenTickets[1].items[0].preparationMode,'packing');
  assert.equal(added.items.find(item=>item.menuItemId===f.snack.id&&!item.takeawayAddon).packagingRatePaise,0);
  denied(await f.order({items:[{menuItemId:f.food.id,quantity:1,takeawayAddon:true}]}),400);
  ok(await f.settings({takeawayPackagingEnabled:false}));
  const later=ok(await f.write('/api/orders/'+added.id+'/items',{revision:added.revision,items:[{menuItemId:f.snack.id,quantity:1,takeawayAddon:true}]})).order;
  assert.equal(later.packagingFeePaise,2200);
  assert.equal(ok(await f.pay(later)).order.packagingFeePaise,2200);
});

test('packing selected portions on a served dine-in bill keeps the ticket and charges only those portions', async t => {
  const f = await setup(t);
  ok(await f.settings({taxConfig:{enabled:false,priceMode:'exclusive'},takeawayPackagingEnabled:true,takeawayPackagingFeePerItemPaise:1000}));
  const tableOrder = ok(await f.order({orderType:'dine-in',tableId:f.tableId,items:[
    {menuItemId:f.food.id,quantity:5},
    {menuItemId:f.snack.id,quantity:2},
  ]})).order;
  const ticket = tableOrder.kitchenTickets[0];
  const served = ok(await f.write('/api/kitchen/'+ticket.id,{status:'ready',complete:true})).order;
  const [food,snack] = served.items;
  const path = '/api/orders/'+served.id+'/pack-items';
  const split = {revision:served.revision,lines:[{itemId:food.id,quantity:2},{itemId:snack.id,quantity:1}]};
  denied(await f.write(path,{...split,lines:[{itemId:food.id,quantity:6}]}),400);
  const packed = ok(await f.write(path,split)).order;
  assert.deepEqual(packed.items.filter(item=>item.menuItemId===f.food.id).map(item=>[item.quantity,item.takeawayAddon]),[[3,false],[2,true]]);
  assert.deepEqual(packed.items.filter(item=>item.menuItemId===f.snack.id).map(item=>[item.quantity,item.takeawayAddon]),[[1,false],[1,true]]);
  assert.equal(packed.subtotalPaise,served.subtotalPaise);
  assert.equal(packed.packagingFeePaise,3000);
  assert.equal(packed.totalPaise,served.totalPaise+3000);
  assert.equal(packed.kitchenStatus,'ready');
  assert.equal(packed.kitchenTickets.length,1);
  assert.equal(packed.kitchenTickets[0].id,ticket.id);
  assert.equal(packed.kitchenTickets[0].items.reduce((sum,item)=>sum+item.quantity,0),5);
  denied(await f.write(path,split),409);
});
