import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture, call, login, ok} from './account-setup-fixture.mjs';
import {planAccess} from '../server/plan-features.mjs';

async function tenant(t,plan) {
  const f=await fixture(t),restaurant=await f.provision(plan+' Restaurant',{plan});
  let session=await login(f.cloud.base,restaurant.owners[0].email,'OwnerInitial123!');
  ok(await call(f.cloud.base,'/api/me/password',{currentPassword:'OwnerInitial123!',newPassword:'OwnerChosen456!'},session));
  session=await login(f.cloud.base,session.user.email,'OwnerChosen456!');
  const outletId=restaurant.outlets[0].id;
  const get=(path,outlet=outletId,actor=session)=>call(f.cloud.base,path+(path.includes('?')?'&':'?')+'outletId='+outlet,undefined,actor);
  const write=(path,body={},method='POST',actor=session)=>call(f.cloud.base,path,{outletId,commandId:randomUUID(),...body},actor,method);
  const planTo=plan=>call(f.cloud.base,`/api/platform/restaurants/${restaurant.id}/license`,{license:{plan}},f.admin,'PATCH').then(ok);
  return {...f,restaurant,session,outletId,get,write,planTo};
}

test('previous licence codes and Standard grant the same features',()=>{
  for(const plan of ['Core','Growth','Scale','Standard']){
    const access=planAccess({plan,workspace:{disabledModules:['inventory','attendance'],outletLimit:1}});
    assert.ok(Object.values(access.features).every(Boolean));
  }
  assert.ok(Object.values(planAccess({plan:'Other'}).features).every(x=>!x));
});

test('offline hub receives Standard through signed sync without dropping its backed up records',async t=>{
  const f=await fixture(t),h=await f.hub(),{session}=await f.activate(h),outletId=f.restaurant.outlets[0].id;
  const material=ok(await f.write(h,'/api/inventory/materials',{name:'Synced rice',unit:'kg',openingMilli:10000,unitCostPaise:10000},session)).material;
  ok(await call(h.base,'/api/hub/sync',{},session));
  ok(await call(f.cloud.base,`/api/platform/restaurants/${f.restaurant.id}/license`,{license:{plan:'Core'}},f.admin,'PATCH'));
  ok(await call(h.base,'/api/hub/sync',{},session));
  const current=ok(await call(h.base,'/api/session',undefined,session));
  assert.equal(current.user.planAccess.plan,'Growth');
  assert.equal(current.user.permissions.inventory.read,true);
  assert.ok(ok(await call(h.base,'/api/business-export',undefined,session)).records.materials.some(r=>r.id===material.id));
  assert.ok(ok(await call(h.base,'/api/inventory?outletId='+outletId,undefined,session)).materials.some(r=>r.id===material.id));
});

test('legacy plan updates preserve existing sessions, data and outlet access',async t=>{
  const f=await tenant(t,'Scale');
  const second=ok(await f.write('/api/outlets',{name:'Second',code:randomUUID().slice(0,8)})).outlet;
  const material=ok(await f.write('/api/inventory/materials',{name:'Oil',unit:'L',openingMilli:5000,unitCostPaise:10000})).material;
  const item=ok(await f.write('/api/menu',{outletId:second.id,name:'Cake',category:'Snacks',pricePaise:10000,vegetarian:true})).item;
  for(const path of ['/api/analytics','/api/tax-report','/api/staff-activity'])ok(await f.get(path,'all'));
  ok(await f.get('/api/head-office'));
  await f.planTo('Core');
  const session=ok(await call(f.cloud.base,'/api/session',undefined,f.session));
  assert.equal(session.outlets.length,2);
  assert.equal(session.user.planAccess.features.inventory,true);
  const exported=ok(await f.get('/api/business-export'));
  assert.ok(exported.records.materials.some(r=>r.id===material.id));
  assert.ok(exported.records.menu_items.some(r=>r.id===item.id));
  assert.ok(ok(await f.get('/api/inventory')).materials.some(r=>r.id===material.id));assert.ok(ok(await f.get('/api/bootstrap',second.id)).menu.some(r=>r.id===item.id));
});

test('Standard preserves staff roles and tenant boundaries with audited master support access',async t=>{
  const f=await tenant(t,'Core'),other=await f.provision('Other',{plan:'Scale'});
  assert.equal((await f.get('/api/bootstrap',other.outlets[0].id)).status,403);
  const support=ok(await call(f.cloud.base,`/api/platform/restaurants/${f.restaurant.id}/support`,{reason:'Check saved inventory'},f.admin));
  assert.equal(support.user.planAccess.features.inventory,true);
  const response=await fetch(f.cloud.base+'/api/inventory?outletId='+f.outletId,{headers:{Cookie:f.admin.cookie,'X-MALAR-Support':support.supportToken}});
  assert.equal(response.status,200,await response.text());
  await f.planTo('Scale');
  const staff=ok(await f.write('/api/staff',{name:'Chef One',email:randomUUID()+'@qa.test',password:'ChefSetup123!',role:'chef',outletIds:[f.outletId]})).user;
  const actor=await login(f.cloud.base,staff.email,'ChefSetup123!');assert.equal((await f.get('/api/inventory',f.outletId,actor)).status,403);
  assert.equal(actor.user.planAccess.features.inventory,true);assert.equal(actor.user.permissions.inventory.read,false);
});
