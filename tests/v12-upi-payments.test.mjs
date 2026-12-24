import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {fixture,ok} from './service-fixture.mjs';
import {transaction,passwordHash} from '../server/database.mjs';
import {permissionsFor} from '../server/v02-schema.mjs';
import {createUpiPayments,verifyCashfreeWebhookSignature,environmentCashfreeCredentials} from '../server/upi-payments.mjs';

const PNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZfoAAAAASUVORK5CYII=';
const denied=(callback,status)=>assert.throws(callback,error=>error.status===status);
const rejected=(callback,status)=>assert.rejects(callback,error=>error.status===status);
const clone=value=>structuredClone(value);

class Provider {
  orders=new Map();payments=new Map();calls=[];failOnce=null;pause=null;
  fetch=async(url,options={})=>{
    const parsed=new URL(url),method=options.method||'GET',path=parsed.pathname.replace(/^\/pg/,'');
    this.calls.push({url,method,headers:{...options.headers},body:options.body?JSON.parse(options.body):undefined});
    if(this.pause)await this.pause;
    const segments=path.split('/').filter(Boolean);let value,status=200;
    if(method==='POST'&&path==='/orders'){
      const body=JSON.parse(options.body),existing=this.orders.get(body.order_id);
      value=existing||{...body,order_status:'ACTIVE',payment_session_id:`session_${body.order_id}`};
      this.orders.set(body.order_id,clone(value));if(!this.payments.has(body.order_id))this.payments.set(body.order_id,[]);
    }else if(method==='PATCH'){
      value=this.orders.get(segments[1]);if(!value){status=404;value={error:'missing'};}else{value.order_status='TERMINATED';value=clone(value);}
    }else if(segments[2]==='payments')value=clone(this.payments.get(segments[1])||[]);
    else value=clone(this.orders.get(segments[1]));
    if(!value){status=404;value={error:'missing'};}
    if(this.failOnce){const failure=this.failOnce;this.failOnce=null;if(failure==='network')throw new Error('connection lost');status=failure;value={message:'Provider failure must not leak merchant secrets'};}
    return {ok:status>=200&&status<300,status,text:async()=>JSON.stringify(value)};
  };
  paid(intent,changes={}){
    this.orders.get(intent.providerOrderId).order_status='PAID';
    const payment={cf_payment_id:String(Math.floor(Math.random()*1e12)+1),order_id:intent.providerOrderId,order_amount:intent.amountPaise/100,order_currency:'INR',payment_amount:intent.amountPaise/100,payment_currency:'INR',payment_status:'SUCCESS',payment_group:'upi',is_captured:true,...changes};
    this.payments.set(intent.providerOrderId,[payment]);return payment;
  }
}

async function setup(t,{origin='https://payments.example.test',withCredentials=true,settleFailure=false}={}){
  const f=await fixture(t),db=f.app.db,provider=new Provider();let timestamp=Date.now(),creds=withCredentials?{clientId:'synthetic-merchant',clientSecret:'synthetic-secret-never-expose'}:null;
  db.exec('CREATE TABLE synthetic_gateway_settlements(order_id TEXT PRIMARY KEY,payment_id TEXT UNIQUE,amount_paise INTEGER NOT NULL)');
  const rawUser=id=>db.prepare('SELECT * FROM users WHERE id=?').get(id),owner=rawUser(f.owner.user.id);
  const fail=(status,message)=>{const error=new Error(message);error.status=status;throw error;};
  const outletFor=(user,id)=>{const outlet=db.prepare('SELECT * FROM outlets WHERE id=?').get(id);if(!outlet)fail(404,'Outlet not found.');if(outlet.business_id!==user.business_id||user.role!=='owner'&&!db.prepare('SELECT 1 FROM user_outlets WHERE user_id=? AND outlet_id=?').get(user.id,id))fail(403,'Outlet denied.');return outlet;};
  const findOrder=(id,outletId)=>{const row=db.prepare('SELECT * FROM orders WHERE id=? AND outlet_id=?').get(id,outletId);if(!row)fail(404,'Order not found.');return row;};
  const orderShape=row=>({id:row.id,number:row.number,totalPaise:row.total_paise,revision:row.revision,status:row.status,paymentStatus:row.payment_status});
  const module=createUpiPayments({db,fail,transaction,outletFor,findOrder,orderShape,permission(user,module,write){if(!permissionsFor(user)[module]?.[write?'write':'read'])fail(403,'Module denied.');},settleVerifiedPayment({order,actor,payment}){
    assert.equal(actor.id,owner.id);assert.equal(payment.expectedTotalPaise,order.total_paise);
    db.prepare('INSERT INTO synthetic_gateway_settlements VALUES (?,?,?)').run(order.id,payment.paymentId,payment.amountPaise);
    db.prepare("UPDATE orders SET status='closed',payment_status='paid',payment_method='upi',paid_at=?,revision=revision+1 WHERE id=?").run(payment.verifiedAt,order.id);
    if(settleFailure)throw new Error('Synthetic inventory failure');
  }},{fetchImpl:provider.fetch,credentialResolver:()=>creds,publicOrigin:()=>origin,now:()=>timestamp});
  const boot=ok(await f.get('/api/bootstrap')),food=boot.menu[0];
  // Gateway sandbox fixtures are explicitly simulated in this temporary DB;
  // production createCashfreeOrder never relabels a POS bill for testing.
  const create=async(values={},source='simulation')=>{const order=ok(await f.write('/api/orders',{orderType:'takeaway',fulfillment:'counter',items:[{menuItemId:food.id,quantity:1}],...values})).order;if(source==='simulation'){db.prepare("UPDATE orders SET source='simulation' WHERE id=?").run(order.id);order.source='simulation';}return order;};
  const settings=(values={})=>module.saveSettings(owner,f.outletId,{manualUpi:{enabled:true,upiId:'plateora@bank',payeeName:'PLATEORA Restaurant'},cashfree:{enabled:true,mode:'sandbox'},...values});
  const start=async(order,values={})=>module.createCashfreeOrder(owner,f.outletId,order.id,{commandId:randomUUID(),revision:order.revision,expectedTotalPaise:order.totalPaise,customerPhone:'9876543210',...values});
  const verify=(order,intent)=>module.verifyCashfreeOrder(owner,f.outletId,order.id,{intentId:intent.id});
  return {...f,db,provider,module,owner,rawUser,create,settings,start,verify,findOrder,fail,advance(ms){timestamp+=ms;},setCredentials(value){creds=value;},now:()=>timestamp,signature(raw,secret=creds.clientSecret,when=timestamp){const time=String(when);return {'x-webhook-timestamp':time,'x-webhook-signature':createHmac('sha256',secret).update(time).update(raw).digest('base64')};}};
}

test('manual UPI settings preserve exact bill amount and reference without claiming a scan verified payment',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),result=f.module.manualForOrder(f.owner,f.outletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise});
  const uri=new URL(result.manual.upiUrl);assert.equal(uri.protocol,'upi:');assert.equal(uri.searchParams.get('pa'),'plateora@bank');assert.equal(uri.searchParams.get('am'),(order.totalPaise/100).toFixed(2));assert.equal(uri.searchParams.get('cu'),'INR');assert.equal(uri.searchParams.get('tr'),result.manual.reference);
  assert.equal(result.manual.requiresManualConfirmation,true);assert.equal(result.manual.verified,false);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');assert.equal(result.cashfree.ready,true);
  denied(()=>f.module.manualForOrder(f.owner,f.outletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise+1}),409);
});

test('disabled manual QR remains an explicit confirmation flow and cannot invent a payment',async t=>{
  const f=await setup(t),order=await f.create();const view=f.module.manualForOrder(f.owner,f.outletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise});assert.equal(view.manual.enabled,false);assert.equal(view.manual.upiUrl,null);assert.equal(view.manual.requiresManualConfirmation,true);assert.equal(view.manual.verified,false);assert.equal(view.cashfree.ready,false);
  assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,0);
});

test('payment settings are owner-only, tenant/outlet scoped, and do not accept or expose merchant secrets',async t=>{
  const f=await setup(t);f.settings();const cashier=await f.staff(),manager=await f.staff({role:'manager'});denied(()=>f.module.getSettings(f.rawUser(cashier.user.id),f.outletId),403);denied(()=>f.module.saveSettings(f.rawUser(manager.user.id),f.outletId,{}),403);denied(()=>f.module.getSettings(f.rawUser(cashier.user.id),f.otherOutletId),403);
  denied(()=>f.module.saveSettings(f.owner,f.outletId,{clientSecret:'not allowed'}),400);denied(()=>f.module.saveSettings(f.owner,f.outletId,{cashfree:{enabled:true,clientSecret:'not allowed'}}),400);denied(()=>f.module.saveSettings(f.owner,f.outletId,{manualUpi:{enabled:'yes'}}),400);
  const settings=f.module.getSettings(f.owner,f.outletId);assert.ok(!JSON.stringify(settings).includes('synthetic-secret'));assert.ok(!JSON.stringify(settings).includes('synthetic-merchant'));
  f.db.prepare("INSERT INTO users(id,name,email,password_hash,role,business_id) VALUES (?,?,?,?,?,'foreign-business')").run('foreign-owner','Other owner',`${randomUUID()}@test.local`,passwordHash('Foreign123!'),'owner');denied(()=>f.module.getSettings(f.rawUser('foreign-owner'),f.outletId),403);
});

test('QR uploads are bounded raster files, private to authorized restaurant users, and removable',async t=>{
  const f=await setup(t);f.settings({manualUpi:{enabled:true,upiId:'',payeeName:''},qrImage:{mimeType:'image/png',base64:PNG}});const cashier=await f.staff();const image=f.module.getQrImage(f.rawUser(cashier.user.id),f.outletId);assert.equal(image.mimeType,'image/png');assert.equal(image.headers['Cache-Control'],'private, no-store');assert.equal(image.bytes.toString('base64'),PNG);
  denied(()=>f.module.saveSettings(f.owner,f.outletId,{qrImage:{mimeType:'image/svg+xml',base64:Buffer.from('<svg/>').toString('base64')}}),400);denied(()=>f.module.saveSettings(f.owner,f.outletId,{qrImage:{mimeType:'image/png',base64:Buffer.from(PNG,'base64').subarray(0,33).toString('base64')}}),400);
  denied(()=>f.module.saveSettings(f.owner,f.outletId,{qrImage:{mimeType:'image/png',base64:Buffer.alloc(512*1024+1).toString('base64')}}),400);
  f.module.saveSettings(f.owner,f.outletId,{manualUpi:{enabled:false},qrImage:null});denied(()=>f.module.getQrImage(f.owner,f.outletId),404);
});

test('gateway readiness requires server credentials and a safe checkout origin, with no network or bill effect when missing',async t=>{
  for(const options of [{withCredentials:false},{origin:''},{origin:'https://unsafe.test/path'},{origin:'https://user:password@unsafe.test'}]){
    const f=await setup(t,options);f.settings();const order=await f.create();assert.equal(f.module.getSettings(f.owner,f.outletId).cashfree.ready,false);await rejected(()=>f.start(order),503);assert.equal(f.provider.calls.length,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_intents').get().n,0);
  }
  const local=await setup(t,{origin:'http://127.0.0.1:4173'});local.settings();assert.equal(local.module.getSettings(local.owner,local.outletId).cashfree.ready,true);local.settings({cashfree:{enabled:true,mode:'live'}});assert.equal(local.module.getSettings(local.owner,local.outletId).cashfree.ready,false);
});

test('checkout creation is frozen and retry-safe, exposes an opaque scoped URL and never settles before verification',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),first=await f.start(order),second=await f.start(order);assert.equal(first.intent.id,second.intent.id);assert.equal(first.intent.checkoutUrl,second.intent.checkoutUrl);assert.equal(f.provider.calls.filter(call=>call.method==='POST').length,1);
  const request=f.provider.calls[0];assert.equal(request.headers['x-api-version'],'2026-01-01');assert.equal(request.headers['x-idempotency-key'],first.intent.id);assert.equal(request.body.order_amount,order.totalPaise/100);assert.equal(request.body.order_meta.payment_methods,'upi');assert.match(first.intent.checkoutUrl,/^https:\/\/payments\.example\.test\/payments\/cashfree\/checkout\/[a-f0-9]{64}$/);
  const token=first.intent.checkoutUrl.split('/').at(-1),page=f.module.checkoutPage(token);assert.match(page.html,/sdk\.cashfree\.com\/js\/v3\/cashfree\.js/);assert.match(page.html,/redirectTarget:'_self'/);assert.ok(!page.html.includes('synthetic-secret'));assert.equal(page.headers['Referrer-Policy'],'no-referrer');assert.match(page.headers['Content-Security-Policy'],/default-src 'none'/);
  assert.equal(f.module.getCashfreeOrder(f.owner,f.outletId,order.id).intent.id,first.intent.id);const manual=f.module.manualForOrder(f.owner,f.outletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise});assert.equal(manual.manual.manualBlocked,true);assert.equal(manual.activeIntent.id,first.intent.id);
  for(const action of ['items','discount','roundoff','cancel','merge','move','pay','edit','delete','void'])denied(()=>f.module.assertFinancialEditAllowed(order.id,action),409);
  f.module.assertFinancialEditAllowed(order.id,'kitchen');assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
  denied(()=>f.module.checkoutPage('0'.repeat(64)),404);f.advance(20*60000+1);denied(()=>f.module.checkoutPage(token),410);assert.equal(f.module.getCashfreeOrder(f.owner,f.outletId,order.id).intent.checkoutUrl,null);
});

test('an uncertain create keeps the original provider id/idempotency key and blocks another manual payment',async t=>{
  const f=await setup(t);f.settings();const order=await f.create();f.provider.failOnce='network';await rejected(()=>f.start(order),503);const original=f.db.prepare('SELECT * FROM cashfree_intents').get();assert.equal(original.state,'creating');denied(()=>f.module.assertFinancialEditAllowed(order.id,'pay'),409);
  const retry=await f.start(order);assert.equal(retry.intent.id,original.id);const posts=f.provider.calls.filter(call=>call.method==='POST');assert.equal(posts.length,2);assert.equal(posts[0].headers['x-idempotency-key'],posts[1].headers['x-idempotency-key']);assert.deepEqual(posts[0].body,posts[1].body);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_intents').get().n,1);
});

test('stale, foreign and invalid-customer requests, plus simulated live sales, do not contact the provider',async t=>{
  const f=await setup(t);f.settings();const order=await f.create();await rejected(()=>f.start(order,{customerPhone:'not a phone'}),400);await rejected(()=>f.start(order,{revision:order.revision+1}),409);const cashier=await f.staff();await rejected(()=>f.module.createCashfreeOrder(f.rawUser(cashier.user.id),f.otherOutletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise,customerPhone:'9876543210'}),403);f.settings({cashfree:{enabled:true,mode:'live'}});await rejected(()=>f.start(order),400);assert.equal(f.provider.calls.length,0);
});

test('sandbox refuses an ordinary POS sale without changing its source, payment, stock or revenue; live verifies a real bill',async t=>{
  const f=await setup(t);f.settings();const order=await f.create({},'pos'),before=clone(f.findOrder(order.id,f.outletId)),stock=clone(f.db.prepare('SELECT * FROM stock_movements ORDER BY rowid').all());
  await assert.rejects(()=>f.start(order),error=>error.status===409&&/simulated test order/.test(error.message));
  assert.deepEqual(clone(f.findOrder(order.id,f.outletId)),before);assert.deepEqual(clone(f.db.prepare('SELECT * FROM stock_movements ORDER BY rowid').all()),stock);assert.equal(f.provider.calls.length,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_intents').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,0);
  const display=f.module.manualForOrder(f.owner,f.outletId,order.id,{revision:order.revision,expectedTotalPaise:order.totalPaise});assert.equal(display.cashfree.ready,false);assert.match(display.cashfree.reason,/live payments for a real bill/);
  f.settings({cashfree:{enabled:true,mode:'live'}});const attempt=await f.start(order);assert.equal(attempt.intent.mode,'live');f.provider.paid(attempt.intent);const paid=await f.verify(order,attempt.intent);assert.equal(paid.verified,true);assert.equal(f.findOrder(order.id,f.outletId).source,'pos');assert.equal(f.findOrder(order.id,f.outletId).payment_status,'paid');
});

test('pending, failed, partially matching and forged browser flags never settle a bill',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);f.provider.payments.set(created.intent.providerOrderId,[{cf_payment_id:'9001',payment_status:'PENDING'}]);const pending=await f.module.verifyCashfreeOrder(f.owner,f.outletId,order.id,{intentId:created.intent.id,verified:true,payment_status:'SUCCESS'});assert.equal(pending.verified,false);assert.equal(pending.status,'pending');assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
  f.provider.orders.get(created.intent.providerOrderId).order_status='PAID';f.provider.payments.set(created.intent.providerOrderId,[]);await rejected(()=>f.verify(order,created.intent),409);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,0);
});

test('successful server verification settles once and permits kitchen-only revision changes without changing the frozen money',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);f.db.prepare('UPDATE orders SET revision=revision+1 WHERE id=?').run(order.id);const payment=f.provider.paid(created.intent),first=await f.verify(order,created.intent),retry=await f.verify(order,created.intent);assert.equal(first.verified,true);assert.equal(retry.order.paymentStatus,'paid');assert.equal(first.verification.paymentId,payment.cf_payment_id);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,1);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_verified_payments').get().n,1);assert.equal(f.module.evidenceForOrder(order.id).verified,true);f.module.assertFinancialEditAllowed(order.id,'pay');
});

test('amount, currency, order identity, capture and duplicate-success mismatches cannot receive gateway credit',async t=>{
  for(const mutation of [{payment_amount:1},{payment_currency:'USD'},{order_currency:'USD'},{order_id:'another-order'},{is_captured:false},{payment_group:'credit_card'}]){
    const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);f.provider.paid(created.intent,mutation);await rejected(()=>f.verify(order,created.intent),409);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_verified_payments').get().n,0);
  }
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order),payment=f.provider.paid(created.intent);f.provider.payments.get(created.intent.providerOrderId).push({...payment,cf_payment_id:'991122'});await rejected(()=>f.verify(order,created.intent),409);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
});

test('even a same-total line change after intent creation enters reconciliation instead of paying the wrong bill',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);f.db.prepare("UPDATE order_items SET name='Changed dish' WHERE order_id=?").run(order.id);f.provider.paid(created.intent);await rejected(()=>f.verify(order,created.intent),409);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');assert.equal(f.db.prepare('SELECT state FROM cashfree_intents WHERE id=?').get(created.intent.id).state,'reconcile');denied(()=>f.module.assertFinancialEditAllowed(order.id,'pay'),409);
});

test('a failed settlement rolls back verification evidence and all local payment effects atomically',async t=>{
  const f=await setup(t,{settleFailure:true});f.settings();const order=await f.create(),created=await f.start(order);f.provider.paid(created.intent);await assert.rejects(()=>f.verify(order,created.intent),/Synthetic inventory failure/);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,0);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM cashfree_verified_payments').get().n,0);assert.equal(f.db.prepare('SELECT state FROM cashfree_intents').get().state,'reconcile');
});

test('cancellation checks Cashfree first, cannot discard paid funds, and unlocks only a terminal unpaid attempt',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);const cancelled=await f.module.cancelCashfreeOrder(f.owner,f.outletId,order.id,{intentId:created.intent.id});assert.equal(cancelled.cancelled,true);f.module.assertFinancialEditAllowed(order.id,'pay');assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
  const second=await f.create(),attempt=await f.start(second);f.provider.paid(attempt.intent);const paid=await f.module.cancelCashfreeOrder(f.owner,f.outletId,second.id,{intentId:attempt.intent.id});assert.equal(paid.verified,true);assert.equal(paid.order.paymentStatus,'paid');
  const third=await f.create(),pending=await f.start(third);f.provider.orders.get(pending.intent.providerOrderId).order_status='EXPIRED';f.provider.payments.set(pending.intent.providerOrderId,[{payment_status:'PENDING'}]);await rejected(()=>f.verify(third,pending.intent),409);denied(()=>f.module.assertFinancialEditAllowed(third.id,'pay'),409);
});

test('webhook signatures use exact raw bytes and a bounded timestamp before provider calls or settlement',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order),payment=f.provider.paid(created.intent);const event={type:'PAYMENT_SUCCESS_WEBHOOK',data:{order:f.provider.orders.get(created.intent.providerOrderId),payment}},raw=Buffer.from(JSON.stringify(event)),headers=f.signature(raw),before=f.provider.calls.length;
  assert.equal(verifyCashfreeWebhookSignature(raw,headers,'synthetic-secret-never-expose',{now:f.now()}),true);assert.equal(verifyCashfreeWebhookSignature(Buffer.from(raw.toString()+' '),headers,'synthetic-secret-never-expose',{now:f.now()}),false);
  await rejected(()=>f.module.handleWebhook(f.outletId,raw,{'x-webhook-timestamp':String(f.now()),'x-webhook-signature':'A'.repeat(43)+'='}),401);await rejected(()=>f.module.handleWebhook(f.outletId,raw,f.signature(raw,undefined,f.now()-300001)),401);await rejected(()=>f.module.handleWebhook(f.outletId,Buffer.from(raw.toString()+' '),headers),401);assert.equal(f.provider.calls.length,before);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
  const verified=await f.module.handleWebhook(f.outletId,raw,headers),duplicate=await f.module.handleWebhook(f.outletId,raw,headers);assert.equal(verified.verified,true);assert.equal(duplicate.duplicate,true);assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,1);
});

test('a signed webhook cannot credit a different transaction or another restaurant outlet',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order),payment=f.provider.paid(created.intent),event={type:'PAYMENT_SUCCESS_WEBHOOK',data:{order:f.provider.orders.get(created.intent.providerOrderId),payment:{...payment,cf_payment_id:'99887766'}}},raw=Buffer.from(JSON.stringify(event));await rejected(()=>f.module.handleWebhook(f.outletId,raw,f.signature(raw)),409);await rejected(()=>f.module.handleWebhook(f.otherOutletId,raw,f.signature(raw)),403);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,0);
});

test('merchant-account rotation does not silently verify an old intent against another account',async t=>{
  const f=await setup(t);f.settings();const order=await f.create(),created=await f.start(order);f.provider.paid(created.intent);f.setCredentials({clientId:'different-account',clientSecret:'other-secret'});await rejected(()=>f.verify(order,created.intent),409);assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
});

test('one provider payment identifier cannot settle a second bill or be hidden behind conflicting duplicate records',async t=>{
  const f=await setup(t);f.settings();const first=await f.create(),one=await f.start(first),payment=f.provider.paid(one.intent);await f.verify(first,one.intent);
  const second=await f.create(),two=await f.start(second);f.provider.paid(two.intent,{cf_payment_id:payment.cf_payment_id});await rejected(()=>f.verify(second,two.intent),409);assert.equal(f.findOrder(second.id,f.outletId).payment_status,'unpaid');assert.equal(f.db.prepare('SELECT COUNT(*) n FROM synthetic_gateway_settlements').get().n,1);
  const third=await f.create(),three=await f.start(third),success=f.provider.paid(three.intent);f.provider.payments.get(three.intent.providerOrderId).push({...success,payment_amount:1});await rejected(()=>f.verify(third,three.intent),409);assert.equal(f.findOrder(third.id,f.outletId).payment_status,'unpaid');
});

test('public checkout HTML escapes restaurant and provider session data, and return navigation never claims verified success',async t=>{
  const f=await setup(t);f.settings();f.db.prepare('UPDATE outlets SET name=? WHERE id=?').run('<script>not-executable</script>',f.outletId);const order=await f.create(),created=await f.start(order),token=created.intent.checkoutUrl.split('/').at(-1);
  f.db.prepare('UPDATE cashfree_intents SET payment_session_id=? WHERE id=?').run('</script><script>not-executable</script>',created.intent.id);
  const page=f.module.checkoutPage(token);assert.ok(page.html.includes('&lt;script&gt;not-executable&lt;/script&gt;'));assert.ok(!page.html.includes('</script><script>not-executable'));assert.ok(page.html.includes('\\u003c/script\\u003e'));
  const returned=f.module.checkoutPage(token,{returned:true});assert.match(returned.html,/awaiting server confirmation/);assert.ok(!returned.html.includes('Continue to Cashfree'));assert.ok(!returned.html.includes('cashfree.js'));assert.equal(f.findOrder(order.id,f.outletId).payment_status,'unpaid');
});

test('environment credentials resolve only exact business/outlet/mode keys and never fall back across restaurants',()=>{
  const env={MALAR_CASHFREE_ACCOUNTS:JSON.stringify({alpha:{sandbox:{clientId:'a',clientSecret:'s'},outlets:{outletA:{live:{clientId:'b',clientSecret:'t'}}}},beta:{sandbox:{clientId:'other',clientSecret:'other'}}})};assert.equal(environmentCashfreeCredentials({businessId:'alpha',outletId:'outletA',mode:'live'},env).clientId,'b');assert.equal(environmentCashfreeCredentials({businessId:'alpha',outletId:'outletA',mode:'sandbox'},env).clientId,'a');assert.equal(environmentCashfreeCredentials({businessId:'missing',outletId:'outletA',mode:'sandbox'},env),null);assert.equal(environmentCashfreeCredentials({businessId:'__proto__',outletId:'outletA',mode:'sandbox'},env),null);
});
