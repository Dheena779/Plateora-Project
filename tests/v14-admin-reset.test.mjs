import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../server/app.mjs';
import {resetToMaster} from '../server/reset-to-master.mjs';
import {zoomAction,zoomFactor} from '../electron/zoom.mjs';
import {fixture,ok} from './service-fixture.mjs';
import {randomUUID} from 'node:crypto';
import {masterProfileEnvironment} from '../server/master-profile.mjs';

test('explicit master reset removes restaurants, staff, sales and sessions and restores immutable-history triggers',async t=>{
 const f=await fixture(t),db=f.app.db,triggerCount=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n;assert.ok(db.prepare('SELECT COUNT(*) n FROM users').get().n>1);
 const result=resetToMaster(db,{email:'master-reset@plateora.test',password:'ChosenSecret123!'});assert.equal(result.role,'platform_admin');assert.equal(db.prepare('SELECT COUNT(*) n FROM users').get().n,1);
 const user=db.prepare('SELECT * FROM users').get();assert.notEqual(user.password_hash,'ChosenSecret123!');assert.equal(user.role,'platform_admin');assert.equal(user.email,'master-reset@plateora.test');
 for(const table of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name<>'users'").all())assert.equal(db.prepare('SELECT COUNT(*) n FROM "'+table.name+'"').get().n,0,table.name);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n,triggerCount);assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
 const login=await f.login('master-reset@plateora.test','ChosenSecret123!');assert.equal(login.user.role,'platform_admin');assert.deepEqual(login.outlets,[]);assert.deepEqual(ok(await f.get('/api/platform/restaurants',login)).restaurants,[]);assert.equal((await f.get('/api/session',f.owner)).status,401);
});

test('reset database reopens without resurrecting demo owners or outlets even through the old seeded startup path',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'plateora-master-reset-'));t.after(()=>rm(folder,{recursive:true,force:true}));const path=join(folder,'app.sqlite');let app=createApp({dbPath:path,platformEnv:{}});resetToMaster(app.db,{email:'master@plateora.test',password:'MasterSecret123!'});await app.close();app=createApp({dbPath:path,seed:true,platformEnv:{}});try{assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users').get().n,1);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM outlets').get().n,0);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,0);}finally{await app.close();}
});

test('desktop zoom recognizes plus/equal/numpad shortcuts, supports zoom out/reset and clamps its range',()=>{
 const input={type:'keyDown',control:true};for(const key of ['+','=','Add'])assert.equal(zoomAction({...input,key}),'in');assert.equal(zoomAction({...input,key:'+',shift:true}),'in');assert.equal(zoomAction({...input,key:'-',code:'NumpadSubtract'}),'out');assert.equal(zoomAction({...input,key:'0'}),'reset');assert.equal(zoomAction({...input,key:'=',alt:true}),null);assert.equal(zoomAction({...input,key:'=',control:false}),null);assert.equal(zoomAction({...input,key:'=',type:'keyUp'}),null);assert.equal(zoomAction({type:'keyDown',meta:true,key:'+'}),'in');assert.equal(zoomFactor(1,'in'),1.1);assert.equal(zoomFactor(1.1,'out'),1);assert.equal(zoomFactor(0.5,'out'),0.5);assert.equal(zoomFactor(2.5,'in'),2.5);assert.equal(zoomFactor(1.8,'reset'),1);
});

test('master edits owner identity and password inside the selected restaurant, while owners cannot edit other businesses',async t=>{
 const f=await fixture(t);resetToMaster(f.app.db,{email:'master@plateora.test',password:'MasterSecret123!'});const admin=await f.login('master@plateora.test','MasterSecret123!');
 const provision=async label=>ok(await f.write('/api/platform/restaurants',{businessName:label,ownerName:label+' Owner',ownerEmail:label+'@restaurant.test',initialPassword:'OwnerInitial123!',outletName:label+' Main',outletCode:label,license:{plan:'Growth',status:'active',validUntil:'2099-12-31'}},admin)).restaurant;
 const a=await provision('first'),b=await provision('second'),first=await f.login(a.owners[0].email,'OwnerInitial123!');
 assert.equal((await f.write('/api/platform/restaurants/'+b.id,{name:'Not allowed'},first,'PATCH')).status,403);
 const edited=ok(await f.write('/api/platform/restaurants/'+a.id,{name:'Renamed restaurant',owner:{id:a.owners[0].id,name:'Renamed owner',email:'renamed@restaurant.test',newPassword:'OwnerChanged123!',active:true}},admin,'PATCH'));assert.equal(edited.restaurant.name,'Renamed restaurant');const changed=await f.login('renamed@restaurant.test','OwnerChanged123!');assert.equal(changed.user.mustChangePassword,true);assert.equal((await f.get('/api/session',first)).status,401);
 assert.equal((await f.write('/api/platform/restaurants/'+a.id,{owner:{id:b.owners[0].id,name:'Cross tenant'}},admin,'PATCH')).status,403);assert.equal(f.app.db.prepare('SELECT name FROM businesses WHERE id=?').get(b.id).name,'second');
});

test('master deletion removes only the confirmed restaurant including paid history and provider records, with financial guards restored',async t=>{
 const f=await fixture(t);resetToMaster(f.app.db,{email:'master@plateora.test',password:'MasterSecret123!'});const admin=await f.login('master@plateora.test','MasterSecret123!');const create=async label=>ok(await f.write('/api/platform/restaurants',{businessName:label,ownerName:label+' Owner',ownerEmail:label+'@restaurant.test',initialPassword:'OwnerInitial123!',outletName:label+' Main',outletCode:label,license:{plan:'Growth',status:'active',validUntil:'2099-12-31'}},admin)).restaurant;
 const a=await create('delete-me'),b=await create('keep-me');let owner=await f.login(a.owners[0].email,'OwnerInitial123!');ok(await f.write('/api/me/password',{currentPassword:'OwnerInitial123!',newPassword:'OwnerChanged123!'},owner));owner=await f.login(a.owners[0].email,'OwnerChanged123!');const outletId=a.outlets[0].id,item=ok(await f.write('/api/menu',{outletId,name:'Paid food',category:'Food',pricePaise:10000},owner)).item,order=ok(await f.write('/api/orders',{outletId,orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]},owner)).order;
 ok(await f.write(`/api/orders/${order.id}/pay`,{outletId,revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'},owner));
 const db=f.app.db,at=new Date().toISOString(),intent=randomUUID();db.prepare(`INSERT INTO cashfree_intents(id,business_id,outlet_id,order_id,order_revision,amount_paise,financial_hash,mode,account_fingerprint,provider_order_id,idempotency_key,request_json,state,initiated_by_id,initiated_by_name,initiated_by_role,created_at,updated_at) VALUES (?,?,?,?,?,?,?,'live',?,?,?,'{}','paid',?,?,?,?,?)`).run(intent,a.id,outletId,order.id,1,10000,'QA fingerprint','QA account',randomUUID(),randomUUID(),a.owners[0].id,'QA Owner','owner',at,at);db.prepare('INSERT INTO cashfree_checkout_tokens VALUES (?,?,?,?)').run(randomUUID(),intent,Date.now()+1000,at);db.prepare('INSERT INTO cashfree_webhook_receipts VALUES (?,?,NULL,?,?)').run(randomUUID(),intent,'QA',at);
 const triggers=db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n;
 assert.equal((await f.write('/api/platform/restaurants/'+a.id,{confirmName:'wrong',reason:'QA'},admin,'DELETE')).status,400);
 ok(await f.write('/api/platform/restaurants/'+a.id,{confirmName:a.name,reason:'QA deletion requested'},admin,'DELETE'));
 for(const table of ['orders','outlets','users','cashfree_intents']){const columns=db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name);if(columns.includes('business_id'))assert.equal(db.prepare('SELECT COUNT(*) n FROM '+table+' WHERE business_id=?').get(a.id).n,0);}
 assert.equal(db.prepare('SELECT COUNT(*) n FROM orders').get().n,0);assert.equal(db.prepare('SELECT COUNT(*) n FROM cashfree_checkout_tokens').get().n,0);assert.equal(db.prepare('SELECT name FROM businesses WHERE id=?').get(b.id).name,'keep-me');assert.equal(db.prepare("SELECT COUNT(*) n FROM users WHERE role='platform_admin'").get().n,1);assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'").get().n,triggers);assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
});

test('only a master profile creates a local signing authority and it preserves its keys across restarts',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'plateora-master-authority-'));t.after(()=>rm(folder,{recursive:true,force:true}));const path=join(folder,'app.sqlite'),app=createApp({dbPath:path,seed:false,platformEnv:{}});assert.equal(masterProfileEnvironment(path,{}).MALAR_LICENSE_PRIVATE_KEY_FILE,undefined);resetToMaster(app.db,{email:'master@plateora.test',password:'MasterSecret123!'});await app.close();const first=masterProfileEnvironment(path,{}),second=masterProfileEnvironment(path,{});assert.equal(first.MALAR_LICENSE_PRIVATE_KEY_FILE,second.MALAR_LICENSE_PRIVATE_KEY_FILE);const reopened=createApp({dbPath:path,seed:false,platformEnv:first});assert.ok(reopened.db.prepare("SELECT 1 FROM users WHERE role='platform_admin'").get());await reopened.close();
});
