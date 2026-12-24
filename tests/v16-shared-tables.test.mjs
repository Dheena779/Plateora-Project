import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,realpath} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {fixture,ok,denied} from './service-fixture.mjs';

async function setup(t,path){
 const f=await fixture(t,path);
 f.both=ok(await f.write('/api/menu',{name:'Prepared biryani',description:'For plating or packing',category:'Foods',pricePaise:25000,vegetarian:false,taxBps:500,preparationMode:'both'})).item;
 f.food=ok(await f.write('/api/menu',{name:'Fresh dosa',category:'Foods',pricePaise:10000,vegetarian:true,taxBps:500,preparationMode:'kitchen'})).item;
 f.table=ok(await f.get('/api/bootstrap')).tables[0];
 f.order=(values={})=>f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:f.both.id,quantity:1}],...values});
 f.pay=order=>f.write(`/api/orders/${order.id}/pay`,{revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'});
 return f;
}

test('Both preparation routes dine-in to kitchen, takeaway to collection and delivery to ready items',async t=>{
 const f=await setup(t);
 const dine=ok(await f.order({orderType:'dine-in',tableId:f.table.id,customerName:'Couple A'})).order;
 assert.equal(dine.items[0].preparationMode,'kitchen');assert.equal(dine.kitchenTickets.length,1);assert.equal(dine.kitchenTickets[0].customerName,'Couple A');
 const takeaway=ok(await f.order()).order;
 assert.equal(takeaway.fulfillment,'counter');assert.equal(takeaway.items[0].preparationMode,'counter');assert.equal(takeaway.kitchenTickets.length,0);assert.equal(takeaway.collectionToken,takeaway.number);assert.equal(takeaway.collectionStatus,'awaiting_payment');
 const paid=ok(await f.pay(takeaway)).order;assert.equal(paid.collectionStatus,'ready_for_collection');
 const delivery=ok(await f.order({orderType:'delivery'})).order;
 assert.equal(delivery.items[0].preparationMode,'counter');assert.equal(delivery.kitchenTickets.length,0);assert.equal(delivery.kitchenStatus,'ready');
});

test('mixed takeaway creates KOT only for kitchen lines and preparation snapshots survive menu edits',async t=>{
 const f=await setup(t);
 let order=ok(await f.order({items:[{menuItemId:f.both.id,quantity:1},{menuItemId:f.food.id,quantity:1}]})).order;
 assert.equal(order.fulfillment,'kitchen');assert.equal(order.kitchenTickets.length,1);assert.deepEqual(order.kitchenTickets[0].items.map(i=>i.menuItemId),[f.food.id]);assert.equal(order.items[0].preparationMode,'counter');
 ok(await f.write(`/api/menu/${f.both.id}`,{preparationMode:'kitchen'},f.owner,'PATCH'));
 order=ok(await f.write(`/api/orders/${order.id}/items`,{revision:order.revision,items:[{menuItemId:f.both.id,quantity:1}]})).order;
 assert.equal(order.items[0].preparationMode,'counter');assert.equal(order.items.at(-1).preparationMode,'kitchen');assert.equal(order.kitchenTickets.length,2);
 denied(await f.write(`/api/menu/${f.both.id}`,{preparationMode:'invalid'},f.owner,'PATCH'),400);
});

test('groups share one table with independent bills, KOT, discounts, payments and occupied state',async t=>{
 const f=await setup(t),common={orderType:'dine-in',tableId:f.table.id};
 let a=ok(await f.order({...common,customerName:'Couple A'})).order;
 denied(await f.order({...common,customerName:'Couple B'}),409);
 const commandId='group-b-once';let b=ok(await f.order({...common,newTableBill:true,customerName:'Couple B',commandId})).order;
 assert.equal(ok(await f.order({...common,newTableBill:true,customerName:'Couple B',commandId})).order.id,b.id);
 assert.notEqual(a.id,b.id);assert.notEqual(a.number,b.number);
 let table=ok(await f.get('/api/bootstrap')).tables.find(row=>row.id===f.table.id);
 assert.equal(table.status,'occupied');assert.equal(table.orderCount,2);assert.deepEqual(new Set(table.orderIds),new Set([a.id,b.id]));
 a=ok(await f.write(`/api/orders/${a.id}/items`,{revision:a.revision,items:[{menuItemId:f.food.id,quantity:1}]})).order;
 a=ok(await f.write(`/api/orders/${a.id}/discount`,{type:'fixed',value:10,reason:'Group A offer'})).order;
 const savedB=ok(await f.get('/api/bootstrap')).orders.find(row=>row.id===b.id);assert.equal(savedB.totalPaise,b.totalPaise);assert.equal(savedB.items.length,1);assert.equal(savedB.discountPaise,0);assert.equal(savedB.kitchenTickets.length,1);
 ok(await f.pay(a));table=ok(await f.get('/api/bootstrap')).tables.find(row=>row.id===f.table.id);assert.equal(table.status,'occupied');assert.deepEqual(table.orderIds,[b.id]);assert.equal(table.orderCount,1);
 ok(await f.pay(b));table=ok(await f.get('/api/bootstrap')).tables.find(row=>row.id===f.table.id);assert.equal(table.status,'available');assert.equal(table.orderCount,0);assert.deepEqual(table.orderIds,[]);
});

test('separate table intent validates and moving to an occupied table stays explicit',async t=>{
 const f=await setup(t),common={orderType:'dine-in',tableId:f.table.id};
 denied(await f.order({...common,newTableBill:'yes'}),400);
 const a=ok(await f.order(common)).order;
 let b=ok(await f.order({items:[{menuItemId:f.food.id,quantity:1}]})).order;
 denied(await f.write(`/api/orders/${b.id}/move`,{tableId:f.table.id}),409);
 b=ok(await f.write(`/api/orders/${b.id}/move`,{tableId:f.table.id,newTableBill:true})).order;assert.equal(b.tableId,a.tableId);
 const table=ok(await f.get('/api/bootstrap')).tables.find(row=>row.id===f.table.id);assert.equal(table.orderCount,2);
 const cashier=await f.staff();denied(await f.write('/api/orders',{outletId:f.otherOutletId,orderType:'dine-in',tableId:f.table.id,newTableBill:true,items:[{menuItemId:f.food.id,quantity:1}]},cashier.session),403);
});

test('old single-table index migrates without losing bills and shared bills survive reopening',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'plateora-v16-reopen-'));t.after(async()=>{const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-v16-reopen-'));await rm(target,{recursive:true,force:true});});
 const path=join(directory,'data.sqlite'),f=await setup(t,path),a=ok(await f.order({orderType:'dine-in',tableId:f.table.id})).order;
 f.app.db.exec("CREATE UNIQUE INDEX one_open_order_per_table ON orders(table_id) WHERE table_id IS NOT NULL AND status='open'");await f.app.close();
 const reopened=await fixture(t,path);
 const b=ok(await reopened.write('/api/orders',{orderType:'dine-in',tableId:f.table.id,newTableBill:true,items:[{menuItemId:f.both.id,quantity:1}]})).order;
 assert.notEqual(a.id,b.id);assert.equal(ok(await reopened.get('/api/bootstrap')).tables.find(row=>row.id===f.table.id).orderCount,2);await reopened.app.close();
 const again=await fixture(t,path),boot=ok(await again.get('/api/bootstrap'));
 for(const original of [a,b]){const saved=boot.orders.find(row=>row.id===original.id);assert.equal(saved.totalPaise,original.totalPaise);assert.equal(saved.kitchenTickets.length,1);assert.equal(saved.items[0].preparationMode,'kitchen');}
 assert.equal(boot.tables.find(row=>row.id===f.table.id).orderCount,2);assert.equal(again.app.db.prepare('PRAGMA foreign_key_check').all().length,0);await again.app.close();
});
