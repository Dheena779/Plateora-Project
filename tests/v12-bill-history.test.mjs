import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,dirname,basename} from 'node:path';
import {fixture,ok,denied,day} from './history-fixture.mjs';

async function setup(t,options={}){
  const f=await fixture(t,options);
  const food=ok(await f.write('/api/menu',{name:'History test dish',description:'',category:'Food',pricePaise:25000,vegetarian:true})).item;
  const policy=values=>f.write('/api/bill-history/settings',{policy:values},f.owner,'PATCH');
  const order=(values={},session=f.owner)=>f.write('/api/orders',{orderType:'takeaway',items:[{menuItemId:food.id,quantity:1}],...values},session);
  const pay=(order,session=f.owner)=>f.write(`/api/orders/${order.id}/pay`,{revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'},session);
  const credit=(order,values={},session=f.owner)=>f.write(`/api/orders/${order.id}/void`,{revision:order.revision,reason:'Duplicate invoice review',...values},session);
  return {...f,food,policy,order,pay,credit};
}

test('owner policies preserve existing unpaid defaults and require explicit paid-note/credit enablement',async t=>{
  const f=await setup(t),manager=await f.staff({role:'manager'}),cashier=await f.staff();
  assert.deepEqual(ok(await f.get('/api/bill-history/settings')).policy,{allowUnpaidEdits:true,allowUnpaidCancellations:true,allowPaidCorrections:false,allowPaidVoids:false});
  denied(await f.write('/api/bill-history/settings',{policy:{allowPaidVoids:true}},manager.session,'PATCH'),403);
  denied(await f.get('/api/bill-history/settings',cashier.session),403);
  denied(await f.policy({allowPaidVoids:'yes'}),400);denied(await f.policy({unknown:true}),400);
  const order=ok(await f.order()).order,paid=ok(await f.pay(order)).order;
  denied(await f.credit(paid),403);denied(await f.write(`/api/orders/${paid.id}/corrections`,{reason:'Review',note:'Keep original'}),403);
  const request={commandId:randomUUID(),policy:{allowUnpaidEdits:false,allowUnpaidCancellations:false,allowPaidCorrections:true,allowPaidVoids:true}};
  const saved=ok(await f.write('/api/bill-history/settings',request,f.owner,'PATCH'));assert.equal(saved.policy.allowPaidVoids,true);
  assert.deepEqual(ok(await f.write('/api/bill-history/settings',request,f.owner,'PATCH')),saved);
  assert.equal(ok(await f.get('/api/bill-history/settings',f.owner,{outletId:f.otherOutletId})).policy.allowPaidVoids,false);
});

test('unpaid details edit is reasoned, revision-bound, retry-safe and never replaces authoritative food lines',async t=>{
  const f=await setup(t),cashier=await f.staff(),manager=await f.staff({role:'manager'});let order=ok(await f.order()).order;
  const beforeItems=f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(order.id),beforeMoney=f.app.db.prepare('SELECT subtotal_paise,total_paise,tax_paise FROM orders WHERE id=?').get(order.id);
  const details={commandId:randomUUID(),revision:order.revision,reason:'Customer gave their name',customerName:'Correct Customer',notes:'No disposable cutlery'};
  denied(await f.write(`/api/orders/${order.id}/history-details`,details,cashier.session,'PATCH'),403);
  order=ok(await f.write(`/api/orders/${order.id}/history-details`,details,manager.session,'PATCH')).order;
  assert.equal(order.customerName,'Correct Customer');assert.equal(order.notes,'No disposable cutlery');assert.equal(order.historyEvents.length,1);assert.equal(order.historyEvents[0].actor.id,manager.user.id);
  assert.equal(ok(await f.write(`/api/orders/${order.id}/history-details`,details,manager.session,'PATCH')).order.historyEvents.length,1);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(order.id),beforeItems);assert.deepEqual(f.app.db.prepare('SELECT subtotal_paise,total_paise,tax_paise FROM orders WHERE id=?').get(order.id),beforeMoney);
  denied(await f.write(`/api/orders/${order.id}/history-details`,{revision:details.revision,reason:'Stale',customerName:'Other'},manager.session,'PATCH'),409);
  denied(await f.write(`/api/orders/${order.id}/history-details`,{revision:order.revision,reason:'Replace prices',items:[{menuItemId:f.food.id,quantity:4}]},manager.session,'PATCH'),400);
  const prepared=ok(await f.write(`/api/kitchen/${order.kitchenTickets[0].id}`,{status:'preparing'})).order;
  denied(await f.write(`/api/orders/${order.id}/history-details`,{revision:prepared.revision,reason:'Too late',notes:'Different cooking instructions'},manager.session,'PATCH'),409);
  ok(await f.policy({allowUnpaidEdits:false,allowUnpaidCancellations:false}));
  for(const[path,body]of [[`/api/orders/${order.id}/items`,{revision:prepared.revision,items:[{menuItemId:f.food.id,quantity:1}]}],[`/api/orders/${order.id}/discount`,{type:'fixed',value:100,reason:'Offer'}],[`/api/orders/${order.id}/roundoff`,{mode:'nearest'}],[`/api/orders/${order.id}/cancel`,{}]])denied(await f.write(path,body),403);
  ok(await f.pay(prepared));
});

test('paid correction notes are append-only and leave every paid order, item, payment and stock row intact',async t=>{
  const f=await setup(t),cashier=await f.staff();ok(await f.policy({allowPaidCorrections:true}));const paid=ok(await f.pay(ok(await f.order()).order)).order;
  const before=f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id),items=f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(paid.id),payments=f.app.db.prepare('SELECT * FROM order_payments WHERE order_id=?').all(paid.id);
  const body={commandId:randomUUID(),reason:'Customer record correction',note:'Customer name on the original bill should be Anitha.'};
  denied(await f.write(`/api/orders/${paid.id}/corrections`,body,cashier.session),403);
  const corrected=ok(await f.write(`/api/orders/${paid.id}/corrections`,body)).order;assert.equal(corrected.corrections.length,1);assert.equal(corrected.corrections[0].note,body.note);
  assert.equal(ok(await f.write(`/api/orders/${paid.id}/corrections`,body)).order.corrections.length,1);
  denied(await f.write(`/api/orders/${paid.id}/corrections`,{...body,commandId:randomUUID(),totalPaise:1}),400);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id),before);assert.deepEqual(f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(paid.id),items);assert.deepEqual(f.app.db.prepare('SELECT * FROM order_payments WHERE order_id=?').all(paid.id),payments);
  assert.throws(()=>f.app.db.prepare('UPDATE bill_history_entries SET note=? WHERE order_id=?').run('Replaced',paid.id),/append-only/);assert.throws(()=>f.app.db.prepare('DELETE FROM bill_history_entries WHERE order_id=?').run(paid.id),/append-only/);
});

test('full paid void creates one immutable local credit and never refunds, restores stock or mutates the original invoice',async t=>{
  const f=await setup(t),cashier=await f.staff();ok(await f.policy({allowPaidVoids:true}));
  const material=ok(await f.write('/api/inventory/materials',{name:'Credit rice',unit:'kg',openingMilli:10000,minimumMilli:0,unitCostPaise:10000})).material;
  ok(await f.write('/api/inventory/recipes',{menuItemId:f.food.id,ingredients:[{materialId:material.id,quantityMilli:1000}]}));
  const paid=ok(await f.pay(ok(await f.order({fulfillment:'counter'})).order)).order;
  const original=f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id),items=f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(paid.id),payments=f.app.db.prepare('SELECT * FROM order_payments WHERE order_id=?').all(paid.id),movements=f.app.db.prepare('SELECT * FROM stock_movements WHERE material_id=? ORDER BY rowid').all(material.id);
  denied(await f.credit(paid,{},cashier.session),403);denied(await f.credit(paid,{revision:paid.revision-1}),409);denied(await f.credit(paid,{amountPaise:1}),400);
  const body={commandId:randomUUID(),revision:paid.revision,reason:'Duplicate bill confirmed by owner'},result=ok(await f.write(`/api/orders/${paid.id}/void`,body));
  assert.equal(result.order.voided,true);assert.equal(result.creditNote.amountPaise,paid.totalPaise);assert.equal(result.creditNote.taxPaise,paid.taxPaise);assert.equal(result.bankRefundPerformed,false);assert.equal(result.stockRestored,false);
  assert.deepEqual(ok(await f.write(`/api/orders/${paid.id}/void`,body)),result);denied(await f.credit(paid),409);
  assert.deepEqual(f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id),original);assert.deepEqual(f.app.db.prepare('SELECT * FROM order_items WHERE order_id=?').all(paid.id),items);assert.deepEqual(f.app.db.prepare('SELECT * FROM order_payments WHERE order_id=?').all(paid.id),payments);assert.deepEqual(f.app.db.prepare('SELECT * FROM stock_movements WHERE material_id=? ORDER BY rowid').all(material.id),movements);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM bill_credit_notes WHERE order_id=?').get(paid.id).n,1);
  assert.throws(()=>f.app.db.prepare('UPDATE bill_credit_notes SET reason=? WHERE order_id=?').run('Changed',paid.id),/immutable/);assert.throws(()=>f.app.db.prepare('DELETE FROM bill_credit_notes WHERE order_id=?').run(paid.id),/immutable/);
  denied(await f.write(`/api/orders/${paid.id}/collect`,{}),409);
});

test('GST and revenue credits follow their issue dates, keep paid originals and retain real consumption cost',async t=>{
  const issued=Date.parse(`${day(0)}T11:30:00+05:30`),f=await setup(t,{billHistoryNow:()=>issued}),cashier=await f.staff();
  ok(await f.write('/api/outlet-settings',{taxConfig:{priceMode:'inclusive',rateSource:'outlet',cgstBps:250,sgstBps:250,gstin:'33AAACB2894G1Z9'}},f.owner,'PATCH'));ok(await f.policy({allowPaidVoids:true}));
  const material=ok(await f.write('/api/inventory/materials',{name:'Date cost',unit:'kg',openingMilli:10000,minimumMilli:0,unitCostPaise:10000})).material;ok(await f.write('/api/inventory/recipes',{menuItemId:f.food.id,ingredients:[{materialId:material.id,quantityMilli:1000}]}));
  const paid=ok(await f.pay(ok(await f.order({fulfillment:'counter'},cashier.session)).order,cashier.session)).order;
  f.app.db.prepare('UPDATE orders SET paid_at=? WHERE id=?').run(`${day(-1)}T06:00:00.000Z`,paid.id);ok(await f.credit(paid));
  const before=ok(await f.get('/api/tax-report',f.owner,{from:day(-1),to:day(-1)}));assert.equal(before.summary.taxPaise,1190);assert.equal(before.summary.netTaxPaise,1190);assert.equal(before.summary.creditNotes,0);assert.equal(before.bills.length,1);assert.equal(before.bills[0].entryType,'sale');
  const today=ok(await f.get('/api/tax-report',f.owner,{from:day(0),to:day(0)}));assert.equal(today.summary.orders,0);assert.equal(today.summary.taxPaise,0);assert.equal(today.summary.netTaxPaise,-1190);assert.equal(today.summary.netCgstPaise,-595);assert.equal(today.summary.netSgstPaise,-595);assert.equal(today.summary.netUnallocatedTaxPaise,0);assert.equal(today.bills.length,1);assert.equal(today.bills[0].entryType,'local-credit');assert.equal(today.bills[0].totalPaise,-25000);assert.equal(today.originalBills.length,0);assert.equal(today.daily[0].netTaxPaise,-1190);
  const combined=ok(await f.get('/api/tax-report',f.owner,{from:day(-1),to:day(0)}));assert.equal(combined.summary.orders,1);assert.equal(combined.summary.creditNotes,1);assert.equal(combined.summary.netTaxPaise,0);assert.equal(combined.bills.reduce((sum,row)=>sum+row.totalPaise,0),0);assert.equal(combined.bills.reduce((sum,row)=>sum+row.taxPaise,0),combined.summary.netTaxPaise);assert.equal(combined.ratewise[0].netTaxPaise,0);
  const analytics=ok(await f.get('/api/analytics',f.owner,{from:day(-1),to:day(0)}));assert.equal(analytics.summary.netSalesPaise,0);assert.equal(analytics.summary.creditedTaxablePaise,23810);assert.equal(analytics.summary.totalCollectedPaise,25000);assert.equal(analytics.summary.netBilledPaise,0);assert.equal(analytics.summary.cogsPaise,10000);assert.equal(analytics.summary.operatingProfitPaise,-10000);assert.equal(analytics.daily.find(row=>row.date===day(0)).salesPaise,-25000);assert.equal(analytics.byPayment[0].totalPaise,25000);
  const activity=ok(await f.get('/api/staff-activity',f.owner,{from:day(-1),to:day(0)})),row=activity.cashiers.find(row=>row.userId===cashier.user.id);assert.equal(row.completedOrders,0);assert.equal(row.netSalesPaise,0);assert.equal(row.voidedOrders,1);assert.equal(row.creditNotesIssued,1);assert.equal(row.creditedAmountPaise,25000);assert.equal(row.paymentsRecorded,1);assert.equal(row.collectedPaise,25000);
});

test('historical unallocated tax and rounding are snapshotted into credits without inventing a GST split',async t=>{
  const f=await setup(t);ok(await f.policy({allowPaidVoids:true}));let order=ok(await f.order()).order;order=ok(await f.write(`/api/orders/${order.id}/roundoff`,{revision:order.revision,mode:'manual',targetPaise:26300,reason:'Cash rounding'})).order;const paid=ok(await f.pay(order)).order;assert.equal(paid.roundOffPaise,50);
  f.app.db.prepare("UPDATE orders SET tax_breakdown_source='legacy-unallocated',cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise WHERE id=?").run(paid.id);f.app.db.prepare("UPDATE order_items SET tax_breakdown_source='legacy-unallocated',cgst_paise=0,sgst_paise=0,unallocated_tax_paise=tax_paise WHERE order_id=?").run(paid.id);
  const result=ok(await f.credit(paid));assert.equal(result.creditNote.cgstPaise,0);assert.equal(result.creditNote.sgstPaise,0);assert.equal(result.creditNote.unallocatedTaxPaise,paid.taxPaise);assert.equal(result.creditNote.gstin,'');assert.equal(result.creditNote.roundOffPaise,50);assert.equal(result.creditNote.amountPaise,26300);
  const report=ok(await f.get('/api/tax-report',f.owner,{from:day(0),to:day(0)}));assert.equal(report.summary.netTaxPaise,0);assert.equal(report.summary.netUnallocatedTaxPaise,0);
});

test('history records, policies and credits stay within authorized restaurant outlets and simulations stay outside GST credit totals',async t=>{
  const f=await setup(t),cashier=await f.staff();ok(await f.policy({allowPaidVoids:true}));const paid=ok(await f.pay(ok(await f.order()).order)).order;
  denied(await f.get(`/api/orders/${paid.id}/history`,cashier.session,{outletId:f.otherOutletId}),403);
  denied(await f.write(`/api/orders/${paid.id}/void`,{outletId:f.otherOutletId,revision:paid.revision,reason:'Foreign'}),404);
  const sim=ok(await f.write('/api/integrations/simulate',{})).order,simPaid=ok(await f.pay(sim)).order;ok(await f.credit(simPaid));
  const report=ok(await f.get('/api/tax-report',f.owner,{from:day(0),to:day(0)}));assert.equal(report.summary.creditNotes,0);assert.equal(report.excludedSimulationBills,1);
});

test('local credits, append-only notes and unchanged stock survive a reopen without duplication',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-bill-history-'));let f,g;
  try{
    const dbPath=join(directory,'history.sqlite');f=await setup(t,{dbPath});ok(await f.policy({allowPaidVoids:true,allowPaidCorrections:true}));
    const paid=ok(await f.pay(ok(await f.order({fulfillment:'counter'})).order)).order;
    ok(await f.write(`/api/orders/${paid.id}/corrections`,{reason:'Reference correction',note:'Reviewed customer reference kept as a note.'}));
    const credited=ok(await f.credit(paid)),original=f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id);await f.app.close();
    g=await fixture(t,{dbPath});const record=ok(await g.get(`/api/orders/${paid.id}/history`));
    assert.equal(record.order.voided,true);assert.equal(record.order.creditNote.id,credited.creditNote.id);assert.equal(record.order.corrections.length,1);assert.equal(record.order.historyEvents.length,2);assert.deepEqual(g.app.db.prepare('SELECT * FROM orders WHERE id=?').get(paid.id),original);assert.equal(g.app.db.prepare('SELECT COUNT(*) n FROM bill_credit_notes WHERE order_id=?').get(paid.id).n,1);assert.equal(g.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
  }finally{await f?.app.close();await g?.app.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-bill-history-'));await rm(target,{recursive:true,force:true});}
});
