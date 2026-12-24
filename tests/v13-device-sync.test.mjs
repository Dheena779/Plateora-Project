import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,randomUUID,randomBytes,sign,verify,createHash} from 'node:crypto';
const {createApp}=await import(process.env.MALAR_TEST_APP_MODULE||'../server/app.mjs');
import {activationMessage,verifyDeviceCertificate} from '../server/device-licensing.mjs';
import {exportTenant,applyTenantSnapshot} from '../server/tenant-snapshot.mjs';

const keys=()=>{const pair=generateKeyPairSync('ed25519');return {privateKey:pair.privateKey.export({type:'pkcs8',format:'pem'}).toString(),publicKey:pair.publicKey.export({type:'spki',format:'pem'}).toString()};};
const issuer=keys(),password='CloudOwner123!',changed='ChangedOwner456!';
async function service(t,options={}){const app=createApp({seed:false,platformEnv:{},...options});await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));t.after(()=>app.close());const base=`http://127.0.0.1:${app.server.address().port}`;return {app,base};}
async function call(base,path,body,session,method){const response=await fetch(base+path,{method:method||(body===undefined?'GET':'POST'),headers:{'Content-Type':'application/json',...(session?{Cookie:session.cookie,'X-CSRF-Token':session.csrfToken}:{})},body:body===undefined?undefined:JSON.stringify(body)});const value=await response.json();return {status:response.status,body:value,cookie:response.headers.get('set-cookie')?.split(';')[0]};}
const ok=result=>{assert.equal(result.status,200,JSON.stringify(result.body));return result.body;};
async function login(base,email,pwd){const r=await call(base,'/api/login',{email,password:pwd});return {...ok(r),cookie:r.cookie};}
async function fixture(t){const cloud=await service(t,{deviceOptions:issuer,platformEnv:{MALAR_PLATFORM_EMAIL:'admin@plateora.test',MALAR_PLATFORM_PASSWORD:'OperatorSecret123!'}});const operator=await login(cloud.base,'admin@plateora.test','OperatorSecret123!');async function provision(label){const result=ok(await call(cloud.base,'/api/platform/restaurants',{businessName:label,ownerName:label+' Owner',ownerEmail:label.toLowerCase()+'@plateora.test',initialPassword:password,outletName:label,outletCode:label,license:{plan:'Growth',status:'active',validUntil:'2099-12-31'}},operator));const restaurant=result.restaurant;const first=await login(cloud.base,restaurant.owners[0].email,password);ok(await call(cloud.base,'/api/me/password',{currentPassword:password,newPassword:changed},first));const owner=await login(cloud.base,restaurant.owners[0].email,changed);const activation=ok(await call(cloud.base,`/api/platform/restaurants/${restaurant.id}/activation-codes`,{paymentReceived:true,amountPaise:100000,method:'gpay',reference:'QA ONLY',deviceLimit:2,offlineDays:7},operator));return {restaurant,owner,activation};}return {...cloud,operator,provision};}
function registration(code,pair=keys(),kind='primary'){const body={code,deviceId:randomUUID(),deviceName:'QA hub',publicKey:pair.publicKey,kind};body.signature=sign(null,Buffer.from(activationMessage(body)),pair.privateKey).toString('base64url');return {body,pair};}
function signed(device,pair,path,body,nonce=randomUUID()){const raw=JSON.stringify(body),at=String(Date.now()),digest=createHash('sha256').update(raw).digest('hex');return {method:'POST',headers:{'content-type':'application/json','x-malar-device':device,'x-malar-time':at,'x-malar-nonce':nonce,'x-malar-signature':sign(null,Buffer.from(at+'\n'+nonce+'\n'+path+'\n'+digest),pair.privateKey).toString('base64url')},body:raw};}

test('activation codes are tenant-bound, signed, support multiple terminals, are idempotent and revocable',async t=>{
  const f=await fixture(t),a=await f.provision('Alpha'),b=await f.provision('Beta');assert.match(a.activation.activationCode,/^PLATEORA-(?:[A-HJ-NP-Z2-9]{4}-){4}[A-HJ-NP-Z2-9]{4}$/);
  const device=registration(a.activation.activationCode);assert.equal((await call(f.base,'/api/devices/activate',device.body,b.owner)).status,403);
  assert.equal((await call(f.base,'/api/devices/activate',{...device.body,signature:'forged'},a.owner)).status,403);
  const result=ok(await call(f.base,'/api/devices/activate',device.body,a.owner));assert.ok(verify(null,Buffer.from(result.certificate.split('.')[0],'base64url'),issuer.publicKey,Buffer.from(result.certificate.split('.')[1],'base64url')));assert.ok(verifyDeviceCertificate(result.certificate,issuer.publicKey),Buffer.from(result.certificate.split('.')[0],'base64url').toString());assert.ok(verifyDeviceCertificate(result.certificate,issuer.publicKey,{deviceId:device.body.deviceId,devicePublicKey:device.pair.publicKey,businessId:a.restaurant.id}));
  assert.equal(verifyDeviceCertificate(result.certificate,keys().publicKey),null);assert.equal(verifyDeviceCertificate(result.certificate,issuer.publicKey,{now:Date.now()+8*86400000}),null);
  ok(await call(f.base,'/api/devices/activate',device.body,a.owner));assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM registered_devices').get().n,1);
  assert.equal((await call(f.base,'/api/devices/activate',registration(a.activation.activationCode).body,a.owner)).status,409);
  ok(await call(f.base,'/api/devices/activate',registration(a.activation.activationCode,keys(),'terminal').body,a.owner));ok(await call(f.base,'/api/devices/activate',registration(a.activation.activationCode,keys(),'terminal').body,a.owner));
  const req=signed(device.body.deviceId,device.pair,'/api/device-sync/bootstrap',{});let r=await fetch(f.base+'/api/device-sync/bootstrap',req);assert.equal(r.status,200);const snapshot=await r.json();assert.equal(snapshot.snapshot.businessId,a.restaurant.id);assert.ok(snapshot.snapshot.tables.users.every(row=>row.business_id===a.restaurant.id));assert.equal((await fetch(f.base+'/api/device-sync/bootstrap',req)).status,409);
  ok(await call(f.base,`/api/platform/restaurants/${a.restaurant.id}/devices/${device.body.deviceId}/revoke`,{},f.operator));assert.equal((await fetch(f.base+'/api/device-sync/bootstrap',signed(device.body.deviceId,device.pair,'/api/device-sync/bootstrap',{}))).status,403);
});

test('fresh hub activates, bills offline, uploads exactly once after lost acknowledgement and enforces offline expiry',async t=>{
  const f=await fixture(t),a=await f.provision('Gamma');let unavailable=false,dropReply=false,clock=Date.now();const fetchImpl=async(url,options)=>{if(unavailable)throw new Error('QA offline');const response=await fetch(url,options);if(dropReply&&url.endsWith('/upload')){dropReply=false;await response.text();throw new Error('QA lost acknowledgement');}return response;};
  const hub=await service(t,{hubOptions:{enabled:true,autoSync:false,fetchImpl,now:()=>clock,keySecret:randomBytes(32).toString('base64')}});
  ok(await call(hub.base,'/api/hub/activate',{serverUrl:f.base,authorityPublicKey:issuer.publicKey,email:a.restaurant.owners[0].email,password:changed,code:a.activation.activationCode,deviceName:'Test counter'}));
  const owner=await login(hub.base,a.restaurant.owners[0].email,changed),outletId=owner.outlets[0].id;
  assert.deepEqual(owner.outlets.map(o=>o.id),[a.restaurant.outlets[0].id]);
  unavailable=true;const item=ok(await call(hub.base,'/api/menu',{outletId,commandId:randomUUID(),name:'QA Snack',category:'Snacks',description:'',pricePaise:20000,vegetarian:true,preparationMode:'counter'},owner)).item;
  ok(await call(hub.base,'/api/restaurant-profile',{outletId,display_name:'Offline restaurant details',contact_name:'QA Owner',phone:'9000000000',email:'qa-contact@example.test',website:'',outletName:'Offline main outlet',outletAddress:'QA restaurant address'},owner,'PATCH'));
  const order=ok(await call(hub.base,'/api/orders',{outletId,commandId:randomUUID(),orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]},owner)).order;
  ok(await call(hub.base,`/api/orders/${order.id}/pay`,{outletId,commandId:randomUUID(),revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash',amountPaise:order.totalPaise},owner));
  assert.equal((await call(hub.base,'/api/hub/sync',{},owner)).status,502);assert.equal(ok(await call(hub.base,'/api/hub/status')).pending,true);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);
  unavailable=false;dropReply=true;assert.equal((await call(hub.base,'/api/hub/sync',{},owner)).status,502);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
  ok(await call(hub.base,'/api/hub/sync',{},owner));assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);assert.equal(f.app.db.prepare('SELECT version FROM restaurant_sync_state WHERE business_id=?').get(a.restaurant.id).version,1);assert.equal(ok(await call(hub.base,'/api/hub/status')).pending,false);assert.equal(f.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
  assert.equal(f.app.db.prepare('SELECT display_name FROM restaurant_profiles WHERE business_id=?').get(a.restaurant.id).display_name,'Offline restaurant details');
  assert.equal((await call(f.base,'/api/menu',{outletId,commandId:randomUUID(),name:'Conflicting cloud edit',category:'Snacks',pricePaise:100},a.owner)).status,409);
  ok(await call(f.base,`/api/platform/restaurants/${a.restaurant.id}/license`,{license:{plan:'Growth',status:'suspended',validUntil:'2099-12-31'}},f.operator,'PATCH'));ok(await call(hub.base,'/api/hub/sync',{},owner));assert.equal(ok(await call(hub.base,'/api/hub/status')).writeAllowed,false);assert.equal(hub.app.db.prepare('SELECT status FROM business_licenses').get().status,'suspended');
  ok(await call(f.base,`/api/platform/restaurants/${a.restaurant.id}/license`,{license:{plan:'Growth',status:'active',validUntil:'2099-12-30'}},f.operator,'PATCH'));hub.app.db.prepare("UPDATE business_licenses SET valid_until='2000-01-01'").run();ok(await call(hub.base,'/api/hub/sync',{},owner));assert.equal(hub.app.db.prepare('SELECT valid_until FROM business_licenses').get().valid_until,'2099-12-30');assert.equal(ok(await call(hub.base,'/api/hub/status')).writeAllowed,true);
  clock+=8*86400000;assert.equal((await call(hub.base,'/api/menu',{outletId,commandId:randomUUID(),name:'Expired',category:'Food',pricePaise:100},owner)).status,402);assert.equal(hub.app.db.prepare('SELECT COUNT(*) n FROM orders').get().n,1);
});

test('activation retries keep the same protected identity after bootstrap interruption',async t=>{
  const f=await fixture(t),a=await f.provision('Delta');let interrupt=true;const hub=await service(t,{hubOptions:{enabled:true,autoSync:false,keySecret:randomBytes(32).toString('base64'),fetchImpl:async(url,options)=>{if(interrupt&&url.endsWith('/bootstrap'))throw new Error('QA download interrupted');return fetch(url,options);}}});
  const body={serverUrl:f.base,authorityPublicKey:issuer.publicKey,email:a.restaurant.owners[0].email,password:changed,code:a.activation.activationCode,deviceName:'Recovery hub'};
  assert.equal((await call(hub.base,'/api/hub/activate',body)).status,502);assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM registered_devices').get().n,1);assert.equal(hub.app.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);
  interrupt=false;ok(await call(hub.base,'/api/hub/activate',body));assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM registered_devices').get().n,1);
});

test('snapshot import rejects foreign tenant references, platform promotion and paid invoice overwrites',async t=>{
  const f=await fixture(t),a=await f.provision('Epsilon'),b=await f.provision('Zeta'),snapshot=exportTenant(f.app.db,a.restaurant.id);
  const rogue=structuredClone(snapshot);rogue.tables.users[0].role='platform_admin';assert.throws(()=>applyTenantSnapshot(f.app.db,rogue,{businessId:a.restaurant.id}),/platform account/);
  const foreign=structuredClone(snapshot);foreign.tables.user_outlets[0].outlet_id=b.restaurant.outlets[0].id;assert.throws(()=>applyTenantSnapshot(f.app.db,foreign,{businessId:a.restaurant.id}),/outside/);
  const collision=structuredClone(snapshot);collision.tables.outlets[0].id=b.restaurant.outlets[0].id;collision.tables.user_outlets[0].outlet_id=collision.tables.outlets[0].id;assert.throws(()=>applyTenantSnapshot(f.app.db,collision,{businessId:a.restaurant.id}),/collides/);
  const outletId=a.restaurant.outlets[0].id,item=ok(await call(f.base,'/api/menu',{outletId,commandId:randomUUID(),name:'Paid snapshot item',category:'Food',pricePaise:10000},a.owner)).item,order=ok(await call(f.base,'/api/orders',{outletId,commandId:randomUUID(),orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]},a.owner)).order;
  ok(await call(f.base,`/api/orders/${order.id}/pay`,{outletId,commandId:randomUUID(),revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'},a.owner));
  const paid=exportTenant(f.app.db,a.restaurant.id);paid.tables.orders[0].total_paise=1;assert.throws(()=>applyTenantSnapshot(f.app.db,paid,{businessId:a.restaurant.id}),/paid invoice/);
  assert.equal(f.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('operator monitoring and support remain scoped to one business, audited and bound to the operator session',async t=>{
 const f=await fixture(t),a=await f.provision('Eta'),b=await f.provision('Theta');
 const path=`/api/platform/restaurants/${a.restaurant.id}`;
 assert.equal((await call(f.base,path+'/overview',undefined,a.owner)).status,403);
 const overview=ok(await call(f.base,path+'/overview',undefined,f.operator));assert.equal(overview.summary.netBilledPaise,0);assert.ok(overview.users.every(row=>row.id===a.restaurant.owners[0].id));
 const support=ok(await call(f.base,path+'/support',{reason:'QA owner console review'},f.operator));
 const req=async(path,session=f.operator)=>{const response=await fetch(f.base+path,{headers:{Cookie:session.cookie,'X-MALAR-Support':support.supportToken}});return {status:response.status,body:await response.json()};};
 assert.equal((await req('/api/bootstrap?outletId='+a.restaurant.outlets[0].id)).status,200);assert.equal((await req('/api/bootstrap?outletId='+b.restaurant.outlets[0].id)).status,403);assert.equal((await req('/api/bootstrap?outletId='+a.restaurant.outlets[0].id,a.owner)).status,403);
 const writeResponse=await fetch(f.base+'/api/menu',{method:'POST',headers:{Cookie:f.operator.cookie,'X-CSRF-Token':f.operator.csrfToken,'X-MALAR-Support':support.supportToken,'Content-Type':'application/json'},body:JSON.stringify({outletId:a.restaurant.outlets[0].id,name:'Blocked',category:'QA',pricePaise:100})});assert.equal(writeResponse.status,403);assert.equal(f.app.db.prepare("SELECT COUNT(*) n FROM menu_items WHERE name='Blocked'").get().n,0);
 const second=await login(f.base,'admin@plateora.test','OperatorSecret123!');assert.equal((await req('/api/session',second)).status,401);assert.ok(f.app.db.prepare('SELECT COUNT(*) n FROM operator_support_events').get().n>=2);
 const outlet=a.restaurant.outlets[0],foreign=b.restaurant.outlets[0];
 const api=async(path,method,body,token=support.supportToken)=>{
   const response=await fetch(f.base+path,{method,headers:{Cookie:f.operator.cookie,'X-CSRF-Token':f.operator.csrfToken,'X-MALAR-Support':token,'Content-Type':'application/json'},body:body&&JSON.stringify(body)});
   return {status:response.status,body:await response.json()};
 };
 const outletEdit={id:outlet.id,name:'Updated outlet',address:'Updated address',code:'UPDATED-ETA',serviceWorkflow:'kitchen'};
 assert.equal((await call(f.base,path,{outlet:{...outletEdit,id:foreign.id}},f.operator,'PATCH')).status,404);
 const updated=ok(await call(f.base,path,{outlet:outletEdit},f.operator,'PATCH')).restaurant.outlets[0];
 assert.deepEqual(updated,outletEdit);
 const enable={access:'edit',confirmed:true,reason:'Owner requested menu and staffing setup'};
 assert.equal((await api(path+'/support/access','PATCH',{...enable,confirmed:false})).status,400);
 assert.equal((await api('/api/platform/restaurants/'+b.restaurant.id+'/support/access','PATCH',enable)).status,403);
 const editing=ok(await api(path+'/support/access','PATCH',enable));
 assert.equal(editing.support.access,'edit');
 assert.equal(editing.support.expiresAt,support.support.expiresAt);
 assert.equal((await req('/api/bootstrap?outletId='+outlet.id)).status,401);
 const menu={commandId:randomUUID(),name:'Configured by support',category:'QA',pricePaise:2000};
 assert.equal((await api('/api/menu','POST',{...menu,outletId:foreign.id},editing.supportToken)).status,403);
 assert.equal((await api(path,'PATCH',{name:'Blocked through support'},editing.supportToken)).status,403);
 const item=ok(await api('/api/menu','POST',{...menu,outletId:outlet.id},editing.supportToken)).item;
 ok(await api('/api/staff','POST',{outletId:outlet.id,role:'manager',name:'Support manager',username:'support-eta-manager',password:'Example123!'},editing.supportToken));
 assert.ok(f.app.db.prepare("SELECT 1 FROM users WHERE username='support-eta-manager' AND business_id=?").get(a.restaurant.id));
 ok(await api('/api/menu/'+item.id,'DELETE',{outletId:outlet.id,commandId:randomUUID()},editing.supportToken));
 assert.ok(f.app.db.prepare('SELECT removed_at FROM menu_items WHERE id=?').get(item.id).removed_at);
 const view=ok(await api(path+'/support/access','PATCH',{access:'view'},editing.supportToken));
 assert.equal((await api('/api/menu','POST',{...menu,outletId:outlet.id},editing.supportToken)).status,401);
 assert.equal((await api('/api/menu','POST',{...menu,outletId:outlet.id},view.supportToken)).status,403);
 ok(await api(path+'/support/access','DELETE',undefined,view.supportToken));
 assert.equal((await api('/api/bootstrap?outletId='+outlet.id,'GET',undefined,view.supportToken)).status,401);
 assert.ok(f.app.db.prepare("SELECT 1 FROM operator_support_events WHERE business_id=? AND method='ENABLE EDIT' AND reason=?").get(a.restaurant.id,enable.reason));

});

test('owner adds outlets within its business and request retries neither duplicate outlets nor change their details',async t=>{
 const f=await fixture(t),a=await f.provision('Iota'),b=await f.provision('Kappa'),body={commandId:randomUUID(),name:'Second outlet',code:'SECOND-QA',address:'QA address'};
 ok(await call(f.base,'/api/platform/restaurants/'+a.restaurant.id+'/license',{plan:'Scale'},f.operator,'PATCH'));
 const first=ok(await call(f.base,'/api/outlets',body,a.owner));assert.equal(ok(await call(f.base,'/api/outlets',body,a.owner)).outlet.id,first.outlet.id);assert.equal((await call(f.base,'/api/outlets',{...body,name:'Wrong retry'},a.owner)).status,409);const session=ok(await call(f.base,'/api/session',undefined,a.owner));assert.equal(session.outlets.length,2);assert.equal((await call(f.base,'/api/bootstrap?outletId='+first.outlet.id,undefined,b.owner)).status,403);assert.equal(f.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('central master password resets reach the hub without losing offline sales or being overwritten by its stale user snapshot',async t=>{
 const f=await fixture(t),a=await f.provision('PasswordSync'),hub=await service(t,{hubOptions:{enabled:true,autoSync:false,keySecret:randomBytes(32).toString('base64')}});
 ok(await call(hub.base,'/api/hub/activate',{serverUrl:f.base,authorityPublicKey:issuer.publicKey,email:a.restaurant.owners[0].email,password:changed,code:a.activation.activationCode,deviceName:'Password test hub'}));let local=await login(hub.base,a.restaurant.owners[0].email,changed);const outletId=local.outlets[0].id,item=ok(await call(hub.base,'/api/menu',{outletId,commandId:randomUUID(),name:'Offline preserved item',category:'Food',pricePaise:10000},local)).item;
 ok(await call(f.base,'/api/platform/restaurants/'+a.restaurant.id,{owner:{id:a.restaurant.owners[0].id,name:'Master reset owner',email:'reset-owner@plateora.test',active:true}},f.operator,'PATCH'));
 ok(await call(f.base,`/api/platform/restaurants/${a.restaurant.id}/owners/${a.restaurant.owners[0].id}/reset-password`,{newPassword:'MasterReset789!',reason:'Owner forgot their password'},f.operator));
 ok(await call(hub.base,'/api/hub/sync',{},local));assert.equal((await call(hub.base,'/api/session',undefined,local)).status,401);assert.equal((await call(hub.base,'/api/login',{email:a.restaurant.owners[0].email,password:changed})).status,401);local=await login(hub.base,'reset-owner@plateora.test','MasterReset789!');assert.equal(local.user.mustChangePassword,true);
 ok(await call(hub.base,'/api/me/password',{currentPassword:'MasterReset789!',newPassword:'OwnerFinal789!'},local));local=await login(hub.base,'reset-owner@plateora.test','OwnerFinal789!');ok(await call(hub.base,'/api/hub/sync',{},local));await login(f.base,'reset-owner@plateora.test','OwnerFinal789!');assert.equal(f.app.db.prepare('SELECT name FROM menu_items WHERE id=?').get(item.id).name,'Offline preserved item');assert.equal(f.app.db.prepare('SELECT must_change_password FROM users WHERE id=?').get(local.user.id).must_change_password,0);
});
