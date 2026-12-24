import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,ok,denied,day} from './service-fixture.mjs';
import {resetToMaster} from '../server/reset-to-master.mjs';
async function setup(t){const f=await fixture(t);resetToMaster(f.app.db,{email:'master@qa.test',password:'MasterQA123!'});f.admin=await f.login('master@qa.test','MasterQA123!');f.provision=async label=>ok(await f.write('/api/platform/restaurants',{businessName:label,ownerName:label+' Owner',ownerEmail:label+'@qa.test',initialPassword:'InitialQA123!',outletName:label+' Main',outletCode:label,license:{plan:'Growth',status:'active',validUntil:day(10)}},f.admin)).restaurant;f.a=await f.provision('first');f.b=await f.provision('second');f.first=await f.login(f.a.owners[0].email,'InitialQA123!');f.second=await f.login(f.b.owners[0].email,'InitialQA123!');f.reset=(values={},session=f.admin,id=f.a.id,ownerId=f.a.owners[0].id)=>f.write(`/api/platform/restaurants/${id}/owners/${ownerId}/reset-password`,{newPassword:'ReplacedQA123!',reason:'Owner forgot password',...values},session);return f;}

test('master resets owner password without knowing the current password and isolates sessions and hashes',async t=>{
 const f=await setup(t);ok(await f.reset());const user=f.app.db.prepare('SELECT * FROM users WHERE id=?').get(f.a.owners[0].id);assert.notEqual(user.password_hash,'ReplacedQA123!');assert.equal(user.must_change_password,1);
 denied(await f.get('/api/session',f.first),401);ok(await f.get('/api/session',f.second));ok(await f.get('/api/session',f.admin));
 const replacement=await f.login(f.a.owners[0].email,'ReplacedQA123!');assert.equal(replacement.user.mustChangePassword,true);denied(await f.write('/api/menu',{outletId:f.a.outlets[0].id,name:'Blocked',category:'Food',pricePaise:1000},replacement),403);
 ok(await f.write('/api/me/password',{currentPassword:'ReplacedQA123!',newPassword:'MyChosenQA456!'},replacement));assert.equal((await f.login(f.a.owners[0].email,'MyChosenQA456!')).user.mustChangePassword,false);
 const audit=f.app.db.prepare("SELECT * FROM platform_audit WHERE action='owner.password.reset'").get();assert.equal(audit.actor_id,f.admin.user.id);assert.equal(JSON.parse(audit.details_json).reason,'Owner forgot password');assert.ok(!JSON.stringify(audit).includes('ReplacedQA123!'));ok(await f.reset({newPassword:'AnotherQA789!'}));await f.login(f.a.owners[0].email,'AnotherQA789!');
});

test('owner reset rejects non-admins, foreign owner IDs and invalid requests without partial changes',async t=>{
 const f=await setup(t),hash=f.app.db.prepare('SELECT password_hash FROM users WHERE id=?').get(f.a.owners[0].id).password_hash;
 denied(await f.reset({},f.first),403);denied(await f.reset({},f.admin,f.a.id,f.b.owners[0].id),404);denied(await f.reset({},f.admin,f.a.id,f.admin.user.id),404);denied(await f.reset({newPassword:'short'}),400);denied(await f.reset({reason:''}),400);
 assert.equal(f.app.db.prepare('SELECT password_hash FROM users WHERE id=?').get(f.a.owners[0].id).password_hash,hash);ok(await f.get('/api/session',f.first));assert.equal(f.app.db.prepare("SELECT COUNT(*) n FROM platform_audit WHERE action='owner.password.reset'").get().n,0);
 ok(await f.write(`/api/platform/restaurants/${f.a.id}/license`,{license:{plan:'Core',status:'expired',validUntil:day(-1)}},f.admin,'PATCH'));ok(await f.reset());
});

test('dashboard is master-only, validates periods and totals real sales and credit adjustments without secrets',async t=>{
 const f=await setup(t);denied(await f.get('/api/platform/dashboard',f.first),403);denied(await f.get('/api/platform/dashboard',f.admin,{from:'2026-02-30',to:'2026-03-02'}),400);denied(await f.get('/api/platform/dashboard',f.admin,{from:day(1),to:day(-1)}),400);
 ok(await f.write('/api/me/password',{currentPassword:'InitialQA123!',newPassword:'OwnerQA456!'},f.first));const owner=await f.login(f.a.owners[0].email,'OwnerQA456!'),outletId=f.a.outlets[0].id;
 const item=ok(await f.write('/api/menu',{outletId,name:'Food',category:'Food',pricePaise:10000,preparationMode:'counter'},owner)).item;
 let order=ok(await f.write('/api/orders',{outletId,orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]},owner)).order;order=ok(await f.write(`/api/orders/${order.id}/pay`,{outletId,revision:order.revision,expectedTotalPaise:order.totalPaise,method:'cash'},owner)).order;
 ok(await f.write('/api/bill-history/settings',{outletId,policy:{allowPaidVoids:true}},owner,'PATCH'));ok(await f.write(`/api/orders/${order.id}/void`,{outletId,revision:order.revision,reason:'Duplicate bill confirmed'},owner));
 ok(await f.reset());const dashboard=ok(await f.get('/api/platform/dashboard',f.admin,{from:day(0),to:day(0)}));assert.equal(dashboard.summary.restaurants,2);assert.equal(dashboard.summary.active,2);assert.equal(dashboard.summary.expiring,2);assert.equal(dashboard.summary.paidOrders,1);assert.equal(dashboard.summary.grossBilledPaise,order.totalPaise);assert.equal(dashboard.summary.creditedPaise,order.totalPaise);assert.equal(dashboard.summary.netBilledPaise,0);assert.equal(dashboard.summary.netTaxPaise,0);assert.equal(dashboard.summary.licenceRevenuePaise,0);assert.equal(dashboard.restaurants.find(row=>row.id===f.b.id).netBilledPaise,0);assert.equal(dashboard.activity.find(row=>row.action==='owner.password.reset').details.ownerEmail,f.a.owners[0].email);
 const serialized=JSON.stringify(dashboard);for(const key of ['password_hash','passwordHash','InitialQA123!','ReplacedQA123!','certificate','private_key'])assert.ok(!serialized.includes(key),key);
 assert.equal(ok(await f.get('/api/platform/dashboard',f.admin,{from:day(-2),to:day(-1)})).summary.paidOrders,0);
});
