import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fixture,ok,denied} from './history-fixture.mjs';

test('authorized managers create individually linked workers within assigned outlets without creating restaurant owners',async t=>{
  const f=await fixture(t),manager=await f.staff({role:'manager',outletIds:[f.outletId]});
  const email=`managed-${randomUUID()}@plateora.local`,password='ManagedWorker123!';
  const worker=ok(await f.write('/api/staff',{name:'Manager-created chef',email,password,role:'chef',outletIds:[f.outletId],employeeSetup:{mode:'new',department:'Kitchen',jobTitle:'Chef'}},manager.session)).user;
  assert.equal(worker.employeeLinks.length,1);assert.equal(worker.employeeLinks[0].outletId,f.outletId);
  const client=await f.login(email,password),self=ok(await f.get('/api/team',client));assert.equal(self.self.employee.id,worker.employeeLinks[0].employeeId);assert.equal(self.capabilities.manageTeam,false);
  const attendance=ok(await f.clock('in',client)).attendance;assert.equal(attendance.employeeId,worker.employeeLinks[0].employeeId);ok(await f.clock('out',client));
  const visible=ok(await f.get('/api/staff',manager.session)).users;assert.ok(visible.some(row=>row.id===worker.id));assert.ok(!visible.some(row=>['owner','manager'].includes(row.role)));
  for(const role of ['owner','manager'])denied(await f.write('/api/staff',{name:'Forbidden role',email:`${randomUUID()}@plateora.local`,password,role,outletIds:[f.outletId]},manager.session),403);
  denied(await f.write('/api/staff',{name:'No platform role',email:`${randomUUID()}@plateora.local`,password,role:'platform_admin',outletIds:[f.outletId]},manager.session),400);
  denied(await f.write(`/api/staff/${worker.id}`,{role:'owner'},manager.session,'PATCH'),403);
  denied(await f.write(`/api/staff/${manager.user.id}`,{password:'ManagerCannotResetSelfHere123!'},manager.session,'PATCH'),403);
});

test('managers cannot assign other outlets or edit a worker whose account also grants an unmanaged outlet',async t=>{
  const f=await fixture(t),manager=await f.staff({role:'manager',outletIds:[f.outletId]}),shared=await f.staff({role:'cashier',outletIds:[f.outletId,f.otherOutletId]});
  const before=f.app.db.prepare('SELECT COUNT(*) n FROM users').get().n;
  denied(await f.write('/api/staff',{name:'Wrong outlet',email:`${randomUUID()}@plateora.local`,password:'OutletWorker123!',role:'cashier',outletIds:[f.otherOutletId],employeeSetup:{mode:'new',department:'Service',jobTitle:'Cashier'}},manager.session),403);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM users').get().n,before);
  denied(await f.write(`/api/staff/${shared.user.id}`,{outletIds:[f.outletId],name:'Changed cross-outlet'},manager.session,'PATCH'),403);
  assert.ok(!ok(await f.get('/api/staff',manager.session)).users.some(row=>row.id===shared.user.id));
  assert.equal(f.app.db.prepare('SELECT name FROM users WHERE id=?').get(shared.user.id).name,shared.user.name);
});

test('managers can grant only rights they hold, while worker accounts cannot administer staff despite forged permissions',async t=>{
  const f=await fixture(t),manager=await f.staff({role:'manager',permissions:{reports:{read:false,write:false},inventory:{read:false,write:false}}});
  const details={name:'Scoped cashier',email:`${randomUUID()}@plateora.local`,password:'RightsWorker123!',role:'cashier',outletIds:[f.outletId]};
  denied(await f.write('/api/staff',{...details,permissions:{inventory:{read:true,write:true},reports:{read:false,write:false}}},manager.session),403);
  const worker=ok(await f.write('/api/staff',{...details,permissions:{inventory:{read:false,write:false},reports:{read:false,write:false},staff:{read:true,write:true}}},manager.session)).user;
  const client=await f.login(details.email,details.password);assert.equal(worker.permissions.reports.read,false);
  denied(await f.get('/api/staff',client),403);
  denied(await f.write('/api/staff',{...details,email:`${randomUUID()}@plateora.local`,role:'owner'},client),403);
  denied(await f.write(`/api/staff/${manager.user.id}`,{role:'cashier'},client,'PATCH'),403);
});

test('restaurant owners may create co-owners only inside their existing business; staff APIs cannot create platform accounts',async t=>{
  const f=await fixture(t),beforeBusinesses=f.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,coOwner=await f.staff({role:'owner',name:'Second restaurant owner'});
  const stored=f.app.db.prepare('SELECT business_id FROM users WHERE id=?').get(coOwner.user.id);assert.equal(stored.business_id,f.owner.user.businessId);
  assert.equal(coOwner.session.user.businessId,f.owner.user.businessId);assert.equal(coOwner.session.outlets.length,f.owner.outlets.length);
  assert.equal(f.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,beforeBusinesses);
  denied(await f.write('/api/staff',{name:'Forbidden platform',email:`${randomUUID()}@plateora.local`,password:'ForbiddenPlatform123!',role:'platform_admin',outletIds:[f.outletId]}),400);
  denied(await f.get('/api/platform/restaurants',coOwner.session),403);
});
