import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { createApp } from '../server/app.mjs';

const IMAGE='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98sAAAAASUVORK5CYII=';
const OTHER_IMAGE='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
function sampleOcr(){
  const row=(y,values)=>({words:values.map(([text,x])=>({text,x,y,width:text.length*8,height:14}))});
  const lines=[row(10,[['TEST SUPPLIES',20]]),row(35,[['Invoice No: RX-100',20]]),row(60,[['Date: 30/11/2026',20]]),row(95,[['Item',20],['Qty',250],['Rate',350],['Amount',460]]),row(125,[['Rice',20],['2kg',250],['100.00',350],['200.00',460]]),row(155,[['Milk',20],['3L',250],['50.00',350],['150.00',460]]),row(190,[['Subtotal',350],['350.00',460]]),row(215,[['CGST',350],['8.75',460]]),row(240,[['SGST',350],['8.75',460]]),row(270,[['Grand Total',330],['367.50',460]])];
  return {text:lines.map(l=>l.words.map(w=>w.text).join(' ')).join('\n'),lines,width:600,height:320,language:'en-US',engine:'test'};
}
async function fixture(t){
  let app,calls=0;app=createApp({receiptOcr:async(buffer,options)=>{calls++;assert.equal(app.db.isTransaction,false,'OCR must not hold a SQLite transaction');assert.equal(options.mimeType,'image/png');assert.ok(Buffer.isBuffer(buffer));await new Promise(resolve=>setTimeout(resolve,5));return sampleOcr();}});t.after(()=>app.close());
  let headers={};const request=(method,url,body)=>new Promise((resolve,reject)=>{const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...headers},socket:{remoteAddress:'127.0.0.1'}});const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{const raw=Buffer.isBuffer(data)?data:Buffer.from(data??'');resolve({status:this.status,body:String(this.headers['content-type']??'').startsWith('application/json')?JSON.parse(raw.toString()):raw,headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);});
  const login=async(email='owner@plateora.local',password='Plateora123!')=>{const response=await request('POST','/api/login',{email,password});assert.equal(response.status,200);headers={cookie:response.headers['set-cookie'].split(';')[0],'x-csrf-token':response.body.csrfToken};return response.body;};const auth=await login(),outletId=auth.outlets[0].id;
  const write=(path,values={},method='POST')=>request(method,path,{outletId,commandId:randomUUID(),...values});
  const scan=(values={})=>write('/api/purchase-bills/scan',{imageBase64:IMAGE,mimeType:'image/png',fileName:'bill.png',...values});
  const receiptBody=(values={})=>({reviewed:true,mode:'inventory',supplierName:'TEST SUPPLIES',reference:'RX-100',date:'2020-05-17',paidPaise:7900,taxPaise:375,roundOffPaise:25,printedTotalPaise:7900,reconciliationReason:'Verified printed round-off',items:[{description:'Rice',unit:'kg',quantityMilli:2500,unitCostPaise:3000,lineTotalPaise:7500}],...values});
  return {app,auth,outletId,request,write,login,scan,receiptBody,calls:()=>calls};
}
const success=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};

test('scan persists original image and review draft; command/image retries do not invoke OCR or create duplicates',async t=>{
  const f=await fixture(t),commandId=randomUUID();const first=success(await f.scan({commandId}));assert.equal(first.draft.status,'draft');assert.equal(first.draft.fileName,'bill.png');assert.equal(first.draft.items[0].quantity,2);assert.equal(f.calls(),1);
  const replay=success(await f.scan({commandId}));assert.equal(replay.draft.id,first.draft.id);const other=success(await f.scan({fileName:'another-name.png'}));assert.equal(other.draft.id,first.draft.id);assert.equal(f.calls(),1);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_bill_drafts').get().n,1);
  const conflict=await f.scan({commandId,imageBase64:OTHER_IMAGE});assert.equal(conflict.status,409);
  const image=await f.request('GET',first.draft.imageUrl);assert.equal(image.status,200);assert.deepEqual(image.body,Buffer.from(IMAGE,'base64'));assert.match(image.headers['cache-control'],/^private/);assert.equal(image.headers['content-type'],'image/png');
});

test('concurrent identical image scans share OCR work and persist one draft',async t=>{
  const f=await fixture(t);const responses=await Promise.all([f.scan(),f.scan()]);const drafts=responses.map(success);assert.equal(drafts[0].draft.id,drafts[1].draft.id);assert.equal(f.calls(),1);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_bill_drafts').get().n,1);
});

test('inventory receive is atomic and exactly once, stores authoritative line cost and actual purchase date',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft,commandId=randomUUID(),body=f.receiptBody({commandId});
  const received=success(await f.write(`/api/purchase-bills/${draft.id}/receive`,body));assert.equal(received.draft.status,'received');assert.equal(received.purchaseOrder.subtotalPaise,7500);assert.equal(received.purchaseOrder.totalPaise,7900);assert.equal(received.purchaseOrder.date,'2020-05-17');assert.equal(received.purchaseOrder.roundOffPaise,25);assert.equal(received.purchaseOrder.items[0].quantityMilli,2500);assert.equal(received.purchaseOrder.items[0].lineTotalPaise,7500);
  assert.equal(received.purchaseOrder.receiptDraftId,draft.id);assert.equal(received.purchaseOrder.imageUrl,draft.imageUrl);
  const replay=success(await f.write(`/api/purchase-bills/${draft.id}/receive`,body));assert.equal(replay.purchaseOrder.id,received.purchaseOrder.id);assert.equal((await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody())).status,409);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get().n,1);assert.equal(f.app.db.prepare('SELECT SUM(quantity_milli) AS n FROM stock_movements').get().n,2500);assert.equal(f.app.db.prepare('SELECT SUM(cost_paise) AS n FROM stock_movements').get().n,7500);
  const analytics=success(await f.request('GET',`/api/analytics?outletId=${f.outletId}&from=2020-05-17&to=2020-05-17`));assert.equal(analytics.summary.purchasesPaise,7900);assert.equal(analytics.daily[0].purchasesPaise,7900);
  const rescanned=success(await f.scan());assert.equal(rescanned.draft.status,'received');assert.equal(rescanned.draft.record.purchaseOrderId,received.purchaseOrder.id);assert.equal(f.calls(),1);
});

test('expense receipt creates no stock or purchase order and includes receipt tax and signed rounding in financial totals',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft;const result=success(await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody({mode:'expense',expenseCategory:'Meals',paidPaise:15700,taxPaise:750,roundOffPaise:-50,printedTotalPaise:15700,items:[{description:'Team lunch',unit:'piece',quantityMilli:2000,unitCostPaise:7500,lineTotalPaise:15000}]})));
  assert.equal(result.expense.amountPaise,15000);assert.equal(result.expense.taxPaise,750);assert.equal(result.expense.roundOffPaise,-50);assert.equal(result.expense.totalPaise,15700);assert.equal(result.expense.status,'paid');assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM materials').get().n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM stock_movements').get().n,0);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get().n,0);
  const analytics=success(await f.request('GET',`/api/analytics?outletId=${f.outletId}&from=2020-05-17&to=2020-05-17`));assert.equal(analytics.summary.expensesPaise,15700);assert.equal(analytics.summary.purchasesPaise,0);assert.equal(analytics.summary.payablesPaise,0);
});

test('missing quantities, summary rows, mismatched unit costs and absent review confirmation cannot create financial or stock records',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft;
  const bad=[f.receiptBody({reviewed:false}),f.receiptBody({items:[{description:'Rice',unit:'kg',quantityMilli:null,unitCostPaise:3000,lineTotalPaise:7500}]}),f.receiptBody({items:[{description:'Rice',unit:'kg',quantityMilli:2500,unitCostPaise:8000,lineTotalPaise:7500}]}),f.receiptBody({items:[{description:'Grand Total 367.50',unit:'piece',quantityMilli:367500,lineTotalPaise:36750}]})];
  for(const body of bad)assert.equal((await f.write(`/api/purchase-bills/${draft.id}/receive`,body)).status,400);
  for(const table of ['purchase_orders','suppliers','materials','expenses','stock_movements'])assert.equal(f.app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,0,table);
});

test('printed totals, paid balance and round-off need explicit valid reconciliation',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft;
  for(const values of [{roundOffPaise:0,paidPaise:0,printedTotalPaise:10000,reconciliationReason:''},{roundOffPaise:25,reconciliationReason:''},{roundOffPaise:1001},{paidPaise:7901}])assert.equal((await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody(values))).status,400);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get().n,0);
  success(await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody({printedTotalPaise:8000,reconciliationReason:'Printed bill arithmetic corrected after review'})));
});

test('a second photo of the same supplier/reference/date cannot import a second purchase',async t=>{
  const f=await fixture(t),first=success(await f.scan()).draft;success(await f.write(`/api/purchase-bills/${first.id}/receive`,f.receiptBody()));const second=success(await f.scan({imageBase64:OTHER_IMAGE})).draft;assert.notEqual(second.id,first.id);
  assert.equal((await f.write(`/api/purchase-bills/${second.id}/receive`,f.receiptBody())).status,409);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM purchase_orders').get().n,1);
});

test('receipt authentication, outlet scope and module permissions protect original images and receive actions',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft;assert.equal((await f.request('GET',`/api/purchase-bills/${draft.id}/image?outletId=${f.auth.outlets[1].id}`)).status,404);
  await f.login('cashier@plateora.local');assert.equal((await f.request('GET',draft.imageUrl)).status,403);assert.equal((await f.scan()).status,403);assert.equal((await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody())).status,403);
});

test('strict base64, declared media type, byte limit and pixel limit reject bad uploads before OCR; ordinary API bodies stay limited',async t=>{
  const f=await fixture(t);assert.equal((await f.scan({imageBase64:'%%%%'})).status,400);assert.equal((await f.scan({mimeType:'text/csv'})).status,415);assert.equal((await f.scan({mimeType:'image/jpeg'})).status,400);assert.equal((await f.scan({imageBase64:Buffer.alloc(8*1024*1024+1).toString('base64')})).status,413);
  const huge=Buffer.from(IMAGE,'base64');huge.writeUInt32BE(5000,16);huge.writeUInt32BE(5000,20);assert.equal((await f.scan({imageBase64:huge.toString('base64')})).status,413);assert.equal(f.calls(),0);
  assert.equal((await f.write('/api/menu',{name:'x'.repeat(70000)})).status,413);
});

test('line amount remains authoritative when rounded unit price cannot reproduce the exact printed line',async t=>{
  const f=await fixture(t),draft=success(await f.scan()).draft;const result=success(await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody({paidPaise:11,taxPaise:0,roundOffPaise:0,printedTotalPaise:11,reconciliationReason:'',items:[{description:'Small items',unit:'piece',quantityMilli:3000,unitCostPaise:4,lineTotalPaise:11}]})));
  assert.equal(result.purchaseOrder.items[0].unitCostPaise,4);assert.equal(result.purchaseOrder.items[0].lineTotalPaise,11);assert.equal(result.purchaseOrder.subtotalPaise,11);assert.equal(f.app.db.prepare('SELECT SUM(cost_paise) AS n FROM stock_movements').get().n,11);
});

test('expense-only staff can review their own scan but cannot import stock or read another inventory receipt',async t=>{
  const f=await fixture(t),inventoryDraft=success(await f.scan()).draft;success(await f.write(`/api/purchase-bills/${inventoryDraft.id}/receive`,f.receiptBody()));
  const email=`receipt-${randomUUID()}@plateora.local`,password='ReceiptStaff123!';success(await f.write('/api/staff',{name:'Expense reviewer',email,password,role:'manager',outletIds:[f.outletId],permissions:{purchases:{read:false,write:false},inventory:{read:false,write:false},expenses:{read:true,write:true}}}));await f.login(email,password);
  assert.equal((await f.request('GET',inventoryDraft.imageUrl)).status,403);
  const own=success(await f.scan({imageBase64:OTHER_IMAGE}));assert.deepEqual(own.materials,[]);assert.deepEqual(own.suppliers,[]);assert.ok(own.draft.items.every(item=>item.materialId===undefined),'Parsed match IDs must not leak to expense-only staff');assert.equal((await f.write(`/api/purchase-bills/${own.draft.id}/receive`,f.receiptBody({reference:'EXP-2'}))).status,403);
  success(await f.write(`/api/purchase-bills/${own.draft.id}/receive`,f.receiptBody({mode:'expense',reference:'EXP-2',expenseCategory:'Meals'})));
  const list=success(await f.request('GET',`/api/purchase-bills?outletId=${f.outletId}`));assert.equal(list.bills.length,1);assert.equal(list.bills[0].mode,'expense');
});

test('a late material-unit failure rolls back newly created supplier, material, PO and every stock movement',async t=>{
  const f=await fixture(t),existing=success(await f.write('/api/inventory/materials',{name:'Existing rice',unit:'kg',minimumMilli:0,unitCostPaise:1000,openingMilli:0})).material,draft=success(await f.scan()).draft;
  const response=await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody({paidPaise:0,taxPaise:0,roundOffPaise:0,printedTotalPaise:2000,reconciliationReason:'',items:[{description:'New sugar',unit:'kg',quantityMilli:1000,unitCostPaise:1000,lineTotalPaise:1000},{description:'Existing rice',materialId:existing.id,unit:'litre',quantityMilli:1000,unitCostPaise:1000,lineTotalPaise:1000}]}));assert.equal(response.status,400);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM materials').get().n,1);for(const table of ['suppliers','purchase_orders','purchase_order_items','stock_movements'])assert.equal(f.app.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,0,table);assert.equal(f.app.db.prepare('SELECT status FROM purchase_bill_drafts WHERE id=?').get(draft.id).status,'draft');
});

test('reviewed known unit aliases reuse existing materials while originals use private no-store image responses',async t=>{
  const f=await fixture(t),material=success(await f.write('/api/inventory/materials',{name:'Milk',unit:'L',minimumMilli:0,unitCostPaise:5000,openingMilli:0})).material,draft=success(await f.scan()).draft;
  const result=success(await f.write(`/api/purchase-bills/${draft.id}/receive`,f.receiptBody({paidPaise:15000,taxPaise:0,roundOffPaise:0,printedTotalPaise:15000,reconciliationReason:'',items:[{description:'Milk',materialId:material.id,unit:'litre',quantityMilli:3000,unitCostPaise:5000,lineTotalPaise:15000}]})));
  assert.equal(result.purchaseOrder.items[0].materialId,material.id);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM materials').get().n,1);assert.equal(f.app.db.prepare('SELECT SUM(quantity_milli) AS n FROM stock_movements WHERE material_id=?').get(material.id).n,3000);
  const image=await f.request('GET',draft.imageUrl);assert.equal(image.status,200);assert.equal(image.headers['cache-control'],'private, no-store');
});
