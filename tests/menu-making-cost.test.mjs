import assert from 'node:assert/strict';
import test from 'node:test';
import {day,fixture,ok} from './service-fixture.mjs';

test('saved making cost determines sold-item profit while recipe stock is deducted',async t=>{
  const f=await fixture(t);
  const material=ok(await f.write('/api/inventory/materials',{name:'Cost test chicken',unit:'kg',openingMilli:10000,unitCostPaise:10000})).material;
  const dish=ok(await f.write('/api/menu',{name:'Cost test dish',category:'Lunch',pricePaise:20000,taxBps:0,productionCostPaise:7000})).item;
  ok(await f.write('/api/inventory/recipes',{menuItemId:dish.id,ingredients:[{materialId:material.id,quantityMilli:500}]}));
  const order=ok(await f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:dish.id,quantity:2}]})).order;
  ok(await f.write('/api/menu/'+dish.id,{productionCostPaise:9000},f.owner,'PATCH'));
  const paid=ok(await f.write('/api/orders/'+order.id+'/pay',{method:'cash'})).order;
  assert.equal(paid.cogsPaise,14000);
  assert.equal(ok(await f.get('/api/inventory')).materials.find(item=>item.id===material.id).stockMilli,9000);
  const report=ok(await f.get('/api/expenses/closeout',f.owner,{from:day(0),to:day(0)}));
  assert.equal(report.summary.cogsPaise,14000);
  assert.equal(report.summary.netSalesPaise,40000);
  assert.equal(report.summary.grossProfitPaise,26000);
  assert.equal(report.summary.operatingProfitPaise,26000);
  assert.equal(report.summary.operatingMarginPercent,65);
});
