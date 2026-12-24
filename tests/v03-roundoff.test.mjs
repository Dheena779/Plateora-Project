import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app.mjs';

async function fixture(t,dbPath) {
  const app=createApp(dbPath?{dbPath}:{});t.after(()=>app.close());let headers={};
  const request=(method,url,body)=>new Promise((resolve,reject)=>{
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);
    Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...headers},socket:{remoteAddress:'127.0.0.1'}});
    const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{resolve({status:this.status,body:data?JSON.parse(data):null,headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);
  });
  const login=async(email='owner@plateora.local')=>{const response=await request('POST','/api/login',{email,password:'Plateora123!'});assert.equal(response.status,200);headers={cookie:response.headers['set-cookie'].split(';')[0],'x-csrf-token':response.body.csrfToken};return response.body;};
  const auth=await login(),outletId=auth.outlets[0].id;
  const write=(path,values={},method='POST')=>request(method,path,{outletId,commandId:randomUUID(),...values});
  const order=async(pricePaise=20695,taxBps=0)=>{
    const settings = await write('/api/outlet-settings', {
      taxConfig: {enabled: taxBps > 0, cgstBps: Math.floor(taxBps / 2), sgstBps: Math.ceil(taxBps / 2)},
    }, 'PATCH');
    assert.equal(settings.status, 200);
    const added=await write('/api/menu',{name:'Round-off test item',description:'Test fixture',category:'Tests',pricePaise,taxBps,code:randomUUID(),vegetarian:true});assert.equal(added.status,200);
    const response=await write('/api/orders',{orderType:'takeaway',items:[{menuItemId:added.body.item.id,quantity:1}]});assert.equal(response.status,200);return response.body.order;
  };
  return {app,request,write,login,order,outletId,auth};
}

test('nearest rupee records positive and negative five-paise adjustments without changing tax or discount',async t=>{
  const f=await fixture(t);
  for(const [original,adjustment]of [[20695,5],[20705,-5]]){
    const order=await f.order(original);const response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest',revision:order.revision});assert.equal(response.status,200);const rounded=response.body.order;
    assert.equal(rounded.totalPaise,20700);assert.equal(rounded.unroundedTotalPaise,original);assert.equal(rounded.roundOffPaise,adjustment);assert.equal(rounded.roundOffMode,'nearest');assert.equal(rounded.taxPaise,order.taxPaise);assert.equal(rounded.discountPaise,order.discountPaise);
    assert.equal(rounded.subtotalPaise-rounded.discountPaise+rounded.taxPaise+rounded.roundOffPaise,rounded.totalPaise);
  }
});

test('nearest mode recomputes after discounts while round-off alone never changes line tax snapshots',async t=>{
  const f=await fixture(t);let order=await f.order(21900,500);assert.equal(order.totalPaise,22995);
  let response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest'});assert.equal(response.status,200);order=response.body.order;assert.equal(order.totalPaise,23000);assert.equal(order.taxPaise,1095);assert.equal(order.items[0].taxPaise,1095);
  response=await f.write(`/api/orders/${order.id}/discount`,{type:'fixed',value:2200,reason:'Approved promotion'});assert.equal(response.status,200);order=response.body.order;
  assert.equal(order.discountPaise,2200);assert.equal(order.taxPaise,985);assert.equal(order.unroundedTotalPaise,20685);assert.equal(order.roundOffPaise,15);assert.equal(order.totalPaise,20700);
  const tax=order.taxPaise;response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'none'});assert.equal(response.status,200);assert.equal(response.body.order.totalPaise,20685);assert.equal(response.body.order.roundOffPaise,0);assert.equal(response.body.order.taxPaise,tax);
});

test('round-off retries are idempotent, stale revisions fail and settled bills remain immutable',async t=>{
  const f=await fixture(t),order=await f.order(),body={mode:'nearest',revision:order.revision,commandId:randomUUID()};
  const first=await f.write(`/api/orders/${order.id}/roundoff`,body);assert.equal(first.status,200);
  const replay=await f.write(`/api/orders/${order.id}/roundoff`,body);assert.equal(replay.status,200);assert.equal(replay.body.order.revision,first.body.order.revision);
  const changed=await f.write(`/api/orders/${order.id}/roundoff`,{...body,mode:'none'});assert.equal(changed.status,409);
  const stale=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'none',revision:order.revision});assert.equal(stale.status,409);
  const paid=await f.write(`/api/orders/${order.id}/pay`,{method:'cash'});assert.equal(paid.status,200);
  const before=f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(order.id);
  const afterPay=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'none'});assert.equal(afterPay.status,409);assert.deepEqual(f.app.db.prepare('SELECT * FROM orders WHERE id=?').get(order.id),before);
});

test('split payments must equal rounded due and reporting separates rounding from net sales and tax',async t=>{
  const f=await fixture(t),order=await f.order();let response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest'});assert.equal(response.status,200);
  response=await f.write(`/api/orders/${order.id}/pay`,{payments:[{method:'cash',amountPaise:10000},{method:'upi',amountPaise:10695}]});assert.equal(response.status,400);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM order_payments WHERE order_id=?').get(order.id).n,0);
  response=await f.write(`/api/orders/${order.id}/pay`,{payments:[{method:'cash',amountPaise:10000},{method:'upi',amountPaise:10700}]});assert.equal(response.status,200);assert.equal(response.body.order.payments.reduce((s,p)=>s+p.amountPaise,0),20700);
  const analytics=await f.request('GET',`/api/analytics?outletId=${f.outletId}`);assert.equal(analytics.status,200);const summary=analytics.body.summary;assert.equal(summary.netSalesPaise,20695);assert.equal(summary.taxPaise,0);assert.equal(summary.roundOffPaise,5);assert.equal(summary.totalCollectedPaise,20700);assert.equal(summary.operatingProfitPaise,20700);
  const reports=await f.request('GET',`/api/reports?outletId=${f.outletId}`);assert.equal(reports.status,200);assert.equal(reports.body.summary.todaySalesPaise,20700);assert.equal(reports.body.summary.roundOffPaise,5);
});

test('manual targets require a reason, stay within ten rupees and reset after the bill composition changes',async t=>{
  const f=await fixture(t);let order=await f.order();
  let response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'manual',targetPaise:20600});assert.equal(response.status,400);
  response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'manual',targetPaise:19000,reason:'Manual correction'});assert.equal(response.status,400);
  response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'manual',targetPaise:20600,reason:'Cash total agreed'});assert.equal(response.status,200);order=response.body.order;assert.equal(order.roundOffPaise,-95);assert.equal(order.roundOffReason,'Cash total agreed');
  response=await f.write(`/api/orders/${order.id}/items`,{revision:order.revision,items:[{menuItemId:order.items[0].menuItemId,quantity:1}]});assert.equal(response.status,200);order=response.body.order;assert.equal(order.roundOffMode,'none');assert.equal(order.roundOffPaise,0);assert.equal(order.totalPaise,41390);
  response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'manual',targetPaise:41400,reason:'Cash total agreed'});assert.equal(response.status,200);
  response=await f.write(`/api/orders/${order.id}/discount`,{type:'fixed',value:1,reason:'Approved discount'});assert.equal(response.status,200);assert.equal(response.body.order.roundOffMode,'none');assert.equal(response.body.order.roundOffPaise,0);assert.equal(response.body.order.totalPaise,41389);
});

test('round-off enforces outlet/module rights and validates mode and manual paise',async t=>{
  const f=await fixture(t),order=await f.order();
  for(const values of [{mode:'unknown'},{mode:'manual',targetPaise:-1,reason:'Reason'},{mode:'manual',targetPaise:206.95,reason:'Reason'}]){const response=await f.write(`/api/orders/${order.id}/roundoff`,values);assert.equal(response.status,400);}
  let response=await f.write(`/api/orders/${order.id}/roundoff`,{outletId:f.auth.outlets[1].id,mode:'nearest'});assert.equal(response.status,404);
  await f.login('cashier@plateora.local');response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest'});assert.equal(response.status,403);
});

test('paid receipt round-off snapshots persist through database reopen and repeated migration',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-roundoff-')),instances=[];t.after(async()=>{for(const instance of instances)await instance.app.close();await rm(directory,{recursive:true,force:true});});
  const f=await fixture(t,join(directory,'data.sqlite'));instances.push(f);const order=await f.order(20705);let response=await f.write(`/api/orders/${order.id}/roundoff`,{mode:'nearest'});assert.equal(response.status,200);response=await f.write(`/api/orders/${order.id}/pay`,{method:'cash'});assert.equal(response.status,200);await f.app.close();
  const reopened=await fixture(t,join(directory,'data.sqlite'));instances.push(reopened);response=await reopened.request('GET',`/api/bootstrap?outletId=${reopened.outletId}`);assert.equal(response.status,200);const receipt=response.body.orders.find(o=>o.id===order.id);assert.equal(receipt.paymentStatus,'paid');assert.equal(receipt.totalPaise,20700);assert.equal(receipt.roundOffPaise,-5);assert.equal(receipt.roundOffMode,'nearest');assert.equal(receipt.taxPaise,0);assert.equal(receipt.payments[0].amountPaise,20700);assert.equal(reopened.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});
