import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { mkdtemp,rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createApp } from '../server/app.mjs';

async function fixture(t,dbPath){
  const app=createApp(dbPath?{dbPath}:{});t.after(()=>app.close());let headers={};
  const request=(method,url,body)=>new Promise((resolve,reject)=>{const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]);Object.assign(req,{method,url,headers:{host:'127.0.0.1:4173','content-type':'application/json',...headers},socket:{remoteAddress:'127.0.0.1'}});const res={headersSent:false,status:200,headers:{},setHeader(k,v){this.headers[k.toLowerCase()]=v;},writeHead(status,values){this.status=status;this.headersSent=true;for(const[k,v]of Object.entries(values))this.headers[k.toLowerCase()]=v;},end(data){try{resolve({status:this.status,body:data?JSON.parse(data):null,headers:this.headers});}catch(error){reject(error);}}};app.server.emit('request',req,res);});
  const login=async(email='owner@plateora.local',password='Plateora123!')=>{const response=await request('POST','/api/login',{email,password});assert.equal(response.status,200);headers={cookie:response.headers['set-cookie'].split(';')[0],'x-csrf-token':response.body.csrfToken};return response.body;};const auth=await login(),outletId=auth.outlets[0].id;
  const write=(path,values={},method='POST')=>request(method,path,{outletId,commandId:randomUUID(),...values});
  const simulate=async(provider='swiggy')=>ok(await write('/api/delivery/simulate',{provider})).deliveryOrder;
  const accept=(id,values={})=>write(`/api/delivery/${id}/status`,{status:'accepted',...values});
  const bootstrap=async()=>ok(await request('GET',`/api/bootstrap?outletId=${outletId}`));
  return {app,auth,outletId,write,request,login,simulate,accept,bootstrap};
}
function ok(response){assert.equal(response.status,200,JSON.stringify(response.body));return response.body;}

test('standard acceptance retains the kitchen -> ready -> handover -> delivered sequence',async t=>{
  const f=await fixture(t),incoming=await f.simulate(),accepted=ok(await f.accept(incoming.id));assert.equal(accepted.deliveryOrder.status,'accepted');assert.equal(accepted.deliveryOrder.fulfillment,'kitchen');assert.equal(accepted.order.kitchenStatus,'pending');assert.equal(accepted.order.kitchenTickets.length,1);
  assert.equal((await f.write(`/api/delivery/${incoming.id}/status`,{status:'ready'})).status,409);
  ok(await f.write(`/api/kitchen/${accepted.order.kitchenTickets[0].id}`,{status:'ready'}));ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'ready'}));ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'dispatched'}));const delivered=ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'delivered'}));assert.equal(delivered.deliveryOrder.status,'delivered');
});

test('fully prepacked acceptance creates one ready POS order and no kitchen ticket, then permits direct handover',async t=>{
  const f=await fixture(t),incoming=await f.simulate(),accepted=ok(await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Every item is prepared and packed'}));assert.equal(accepted.deliveryOrder.status,'ready');assert.equal(accepted.deliveryOrder.fulfillment,'prepacked');assert.equal(accepted.order.fulfillment,'prepacked');assert.equal(accepted.order.kitchenStatus,'ready');assert.equal(accepted.order.kitchenTickets.length,0);assert.equal(accepted.order.totalPaise,incoming.totalPaise);
  const bootstrap=await f.bootstrap();assert.ok(!bootstrap.kitchenTickets.some(ticket=>ticket.orderId===accepted.order.id));assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM kitchen_tickets WHERE order_id=?').get(accepted.order.id).n,0);
  ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'dispatched'}));ok(await f.write(`/api/delivery/${incoming.id}/status`,{status:'delivered'}));
});

test('prepared acceptance retries never duplicate orders and cannot change fulfillment or reason after acceptance',async t=>{
  const f=await fixture(t),incoming=await f.simulate(),values={fulfillment:'prepacked',reason:'All items packed',commandId:randomUUID()};const first=ok(await f.accept(incoming.id,values)),replay=ok(await f.accept(incoming.id,values)),freshRetry=ok(await f.accept(incoming.id,{fulfillment:'prepacked',reason:'All items packed'}));assert.equal(replay.order.id,first.order.id);assert.equal(freshRetry.order.id,first.order.id);
  assert.equal((await f.accept(incoming.id,{fulfillment:'kitchen'})).status,409);assert.equal((await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Different reason'})).status,409);assert.equal(f.app.db.prepare('SELECT COUNT(*) AS n FROM orders WHERE id=?').get(first.order.id).n,1);
});

test('prepared fulfillment requires explicit reason, authorized outlet and billing rights in addition to integration rights',async t=>{
  const f=await fixture(t),incoming=await f.simulate();assert.equal((await f.accept(incoming.id,{fulfillment:'prepacked'})).status,400);assert.equal((await f.accept(incoming.id,{fulfillment:'partial',reason:'Some packed'})).status,400);assert.equal((await f.accept(incoming.id,{outletId:f.auth.outlets[1].id,fulfillment:'prepacked',reason:'Packed'})).status,404);
  const email=`accept-${randomUUID()}@plateora.local`,password='AcceptStaff123!';ok(await f.write('/api/staff',{name:'Delivery viewer',email,password,role:'manager',outletIds:[f.outletId],permissions:{integrations:{read:true,write:true},billing:{read:true,write:false}}}));await f.login(email,password);assert.equal((await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Packed'})).status,403);assert.equal(f.app.db.prepare('SELECT order_id FROM delivery_orders WHERE id=?').get(incoming.id).order_id,null);
});

test('normal and prepacked acceptance preserve the customer item, quantity, price and tax quotes even after menu edits',async t=>{
  const f=await fixture(t),normal=await f.simulate('swiggy'),packed=await f.simulate('zomato');
  for(const line of normal.items)ok(await f.write(`/api/menu/${line.menuItemId}`,{name:'Changed menu name',pricePaise:99000,taxBps:1800,channelPrices:{swiggy:88000,zomato:77000}},'PATCH'));
  for(const [incoming,values]of [[normal,{}],[packed,{fulfillment:'prepacked',reason:'All quoted items packed'}]]){const accepted=ok(await f.accept(incoming.id,values));assert.equal(accepted.order.customerName,incoming.customerName);assert.equal(accepted.order.totalPaise,incoming.totalPaise);assert.deepEqual(accepted.order.items.map(i=>({menuItemId:i.menuItemId,name:i.name,quantity:i.quantity,pricePaise:i.pricePaise,taxBps:i.taxBps})),incoming.items.map(i=>({menuItemId:i.menuItemId,name:i.name,quantity:i.quantity,pricePaise:i.pricePaise,taxBps:i.taxBps})));}
});

test('ordinary POS payloads cannot forge kitchen bypass and prepared bills reject item additions or mixed merges',async t=>{
  const f=await fixture(t),incoming=await f.simulate(),packed=ok(await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Packed'})),menu=(await f.bootstrap()).menu[0];
  assert.equal((await f.write(`/api/orders/${packed.order.id}/items`,{revision:packed.order.revision,items:[{menuItemId:menu.id,quantity:1}]})).status,409);assert.equal((await f.write(`/api/orders/${packed.order.id}/kitchen`,{status:'ready'})).status,409);
  const normal=ok(await f.write('/api/orders',{orderType:'delivery',fulfillment:'prepacked',skipKitchen:true,fulfillmentContext:{fulfillment:'prepacked'},items:[{menuItemId:menu.id,quantity:1}]})).order;assert.equal(normal.fulfillment,'kitchen');assert.equal(normal.kitchenStatus,'pending');assert.equal(normal.kitchenTickets.length,1);
  assert.equal((await f.write(`/api/orders/${normal.id}/merge`,{sourceOrderId:packed.order.id})).status,409);assert.equal((await f.write(`/api/orders/${packed.order.id}/merge`,{sourceOrderId:normal.id})).status,409);
});

test('cancelled prepared orders cannot proceed to dispatch',async t=>{
  const f=await fixture(t),incoming=await f.simulate(),packed=ok(await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Packed'}));ok(await f.write(`/api/orders/${packed.order.id}/cancel`));assert.equal((await f.write(`/api/delivery/${incoming.id}/status`,{status:'dispatched'})).status,409);
});

test('reopening a database never backfills kitchen tickets for prepared delivery orders',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'plateora-prepacked-')),instances=[];t.after(async()=>{for(const instance of instances)await instance.app.close();await rm(directory,{recursive:true,force:true});});
  const f=await fixture(t,join(directory,'app.sqlite'));instances.push(f);const incoming=await f.simulate(),packed=ok(await f.accept(incoming.id,{fulfillment:'prepacked',reason:'Everything packed'}));await f.app.close();const reopened=await fixture(t,join(directory,'app.sqlite'));instances.push(reopened);const data=await reopened.bootstrap(),order=data.orders.find(o=>o.id===packed.order.id);assert.equal(order.fulfillment,'prepacked');assert.equal(order.kitchenStatus,'ready');assert.equal(order.kitchenTickets.length,0);assert.ok(!data.kitchenTickets.some(t=>t.orderId===order.id));assert.equal(reopened.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});
