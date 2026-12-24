import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import {createApp} from '../server/app.mjs';
const IMAGE='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a98sAAAAASUVORK5CYII=';
const ok=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
function geometry(quantity=2){
  const row=(y,values)=>({words:values.map(([text,x])=>({text,x,y,width:String(text).length*7,height:14}))});
  const lines=[row(10,[['QA Reread Supplies',20]]),row(35,[['Invoice No: READ-1',20]]),row(60,[['Date: 01/12/2026',20]]),row(95,[['Item',20],['Qty',250],['Rate',350],['Amount',460]]),row(125,[['Milk',20],[`${quantity}L`,250],['100.00',350],[(quantity*100).toFixed(2),460]]),row(165,[['Grand Total',330],[(quantity*100).toFixed(2),460]])];
  return {text:lines.map(line=>line.words.map(word=>word.text).join(' ')).join('\n'),lines,width:600,height:210,language:'en-US'};
}
function gate(){let started,release;return {start:new Promise(resolve=>{started=resolve;}),done:new Promise(resolve=>{release=resolve;}),entered:()=>started(),release:()=>release()};}
async function fixture(t){
  let calls=0,current=2,failure=null,pause=null;
  const app=createApp({dbPath:':memory:',receiptOcr:async(bytes,options)=>{
    calls++;assert.equal(app.db.isTransaction,false);assert.deepEqual(bytes,Buffer.from(IMAGE,'base64'));assert.equal(options.mimeType,'image/png');
    const block=pause;pause=null;if(block){block.entered();await block.done;}
    if(failure)throw failure;return geometry(current);
  }});t.after(()=>app.close());let headers={};
  const request=(method,url,body,override={})=>new Promise((resolveResult,reject)=>{
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...headers,...override},socket:{remoteAddress:'127.0.0.1'}});
    const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{const raw=Buffer.isBuffer(data)?data:Buffer.from(data??'');resolveResult({status:this.status,body:String(this.headers['content-type']??'').startsWith('application/json')?JSON.parse(raw.toString()):raw,headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);
  });
  const login=async(email='owner@plateora.local',password='Plateora123!')=>{const response=await request('POST','/api/login',{email,password}),session=ok(response);headers={cookie:response.headers['set-cookie'].split(';')[0],'x-csrf-token':session.csrfToken};return session;};
  const auth=await login(),outletId=auth.outlets[0].id;
  const write=(url,body={},method='POST')=>request(method,url,{outletId,commandId:randomUUID(),...body});
  const scan=async()=>ok(await write('/api/purchase-bills/scan',{fileName:'synthetic-reread.png',mimeType:'image/png',imageBase64:IMAGE})).draft;
  const detail=async id=>ok(await request('GET',`/api/purchase-bills/${id}?outletId=${outletId}`)).draft;
  const receive=(id,quantity=5)=>write(`/api/purchase-bills/${id}/receive`,{reviewed:true,mode:'inventory',supplierName:'QA Reread Supplies',reference:'READ-1',date:'2026-12-01',taxPaise:0,roundOffPaise:0,paidPaise:0,printedTotalPaise:quantity*10000,items:[{description:'Milk',name:'Milk',unit:'litre',unitLabel:'L',quantityMilli:quantity*1000,unitCostPaise:10000,lineTotalPaise:quantity*10000}]});
  return {app,auth,outletId,request,write,login,scan,detail,receive,calls:()=>calls,setQuantity:value=>{current=value;},failWith:error=>{failure=error;},pause:()=>{const block=gate();pause=block;t.after(()=>block.release());return block;}};
}

test('reread uses the stored image to replace recognition; same command replays current received record without rerunning OCR',async t=>{
  const f=await fixture(t),draft=await f.scan();assert.equal(draft.items[0].quantity,2);assert.equal(f.calls(),1);
  f.setQuantity(5);const body={commandId:randomUUID()},reread=ok(await f.write(`/api/purchase-bills/${draft.id}/reread`,body));
  assert.equal(reread.draft.id,draft.id);assert.equal(reread.draft.imageUrl,draft.imageUrl);assert.equal(reread.draft.fileName,draft.fileName);assert.equal(reread.draft.items[0].quantity,5);assert.match(reread.draft.rawText,/5L/);assert.equal(f.calls(),2);
  f.setQuantity(9);const replay=ok(await f.write(`/api/purchase-bills/${draft.id}/reread`,body));assert.equal(replay.draft.items[0].quantity,5);assert.equal(f.calls(),2);
  const received=ok(await f.receive(draft.id,5));const afterReceive=ok(await f.write(`/api/purchase-bills/${draft.id}/reread`,body));assert.equal(afterReceive.draft.status,'received');assert.equal(afterReceive.draft.record.purchaseOrderId,received.purchaseOrder.id);assert.equal(afterReceive.draft.items[0].quantity,5);assert.equal(f.calls(),2);
  assert.equal((await f.write(`/api/purchase-bills/${draft.id}/reread`,{...body,changed:true})).status,409);assert.equal(f.calls(),2);
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.equal(inventory.materials[0].stockMilli,5000);assert.equal(inventory.movements.length,1);assert.equal(inventory.purchaseOrders.length,1);
});

test('failed OCR preserves saved recognition and a retry may succeed because failures are not cached',async t=>{
  const f=await fixture(t),draft=await f.scan(),before=await f.detail(draft.id),body={commandId:randomUUID()};f.failWith(new Error('Synthetic OCR failure'));
  const failed=await f.write(`/api/purchase-bills/${draft.id}/reread`,body);assert.equal(failed.status,422);assert.deepEqual(await f.detail(draft.id),before);assert.equal(f.calls(),2);
  f.failWith(null);f.setQuantity(7);const retried=ok(await f.write(`/api/purchase-bills/${draft.id}/reread`,body));assert.equal(retried.draft.items[0].quantity,7);assert.equal(f.calls(),3);
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.equal(inventory.movements.length,0);assert.equal(inventory.purchaseOrders.length,0);
});

test('fresh reread of a received bill is rejected before OCR and preserves original reviewed records',async t=>{
  const f=await fixture(t),draft=await f.scan();ok(await f.receive(draft.id));const before=await f.detail(draft.id),calls=f.calls();f.setQuantity(99);
  assert.equal((await f.write(`/api/purchase-bills/${draft.id}/reread`)).status,409);assert.equal(f.calls(),calls);assert.deepEqual(await f.detail(draft.id),before);
});

test('receipt received while OCR is running cannot be overwritten by stale recognition',async t=>{
  const f=await fixture(t),draft=await f.scan(),block=f.pause();f.setQuantity(99);const pending=f.write(`/api/purchase-bills/${draft.id}/reread`);await block.start;
  const received=ok(await f.receive(draft.id,5)),before=await f.detail(draft.id);block.release();const result=await pending;assert.equal(result.status,409);assert.deepEqual(await f.detail(draft.id),before);assert.equal(before.record.purchaseOrderId,received.purchaseOrder.id);
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.equal(inventory.materials[0].stockMilli,5000);assert.equal(inventory.movements.length,1);assert.equal(inventory.purchaseOrders.length,1);
});

test('reread enforces outlet, module, cookie and CSRF authorization before starting OCR',async t=>{
  const f=await fixture(t),draft=await f.scan(),calls=f.calls(),path=`/api/purchase-bills/${draft.id}/reread`;
  assert.equal((await f.write(path,{outletId:f.auth.outlets[1].id})).status,404);
  assert.equal((await f.request('POST',path,{outletId:f.outletId,commandId:randomUUID()},{cookie:''})).status,401);
  assert.equal((await f.request('POST',path,{outletId:f.outletId,commandId:randomUUID()},{'x-csrf-token':''})).status,403);
  await f.login('cashier@plateora.local');assert.equal((await f.write(path)).status,403);assert.equal(f.calls(),calls);
});

test('staff access revoked during reread invalidates the session and keeps the saved draft unchanged',async t=>{
  const f=await fixture(t),email=`qa-reread-${randomUUID()}@plateora.local`,password='ReceiptReread123!';
  const staff=ok(await f.write('/api/staff',{name:'QA reread reviewer',email,password,role:'manager',outletIds:[f.outletId],permissions:{}})).user;
  await f.login(email,password);const draft=await f.scan(),before=await f.detail(draft.id),block=f.pause();f.setQuantity(99);const pending=f.write(`/api/purchase-bills/${draft.id}/reread`);await block.start;
  await f.login();ok(await f.write(`/api/staff/${staff.id}`,{permissions:{inventory:{read:false,write:false},purchases:{read:false,write:false},expenses:{read:false,write:false}}},'PATCH'));
  block.release();assert.equal((await pending).status,401);assert.deepEqual(await f.detail(draft.id),before);
  const inventory=ok(await f.request('GET',`/api/inventory?outletId=${f.outletId}`));assert.equal(inventory.movements.length,0);assert.equal(inventory.purchaseOrders.length,0);
});
