import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,mkdtemp,rm,realpath} from 'node:fs/promises';
import {join,dirname,basename} from 'node:path';
import {tmpdir} from 'node:os';
import {fixture,service,call,ok} from './account-setup-fixture.mjs';
import {openDatabase} from '../server/database.mjs';
import {migrateV02} from '../server/v02-schema.mjs';
import {migrateRestaurantService} from '../server/restaurant-service.mjs';
import {applyTenantSnapshot,exportTenant} from '../server/tenant-snapshot.mjs';

async function login(base,username,password){const r=await call(base,'/api/login',{username,password});return {...ok(r),cookie:r.cookie};}
async function provision(f,username,email='contact@restaurant.test'){
 return call(f.cloud.base,'/api/platform/restaurants',{businessName:username,ownerName:'Restaurant Owner',ownerUsername:username,ownerEmail:email,initialPassword:'InitialOwner123!',outletName:username+' Main',outletCode:randomUUID().slice(0,8),license:{plan:'Growth',status:'active',validUntil:'2099-12-31'}},f.admin);
}
const staff=(username,email='')=>({name:'Kitchen Member',username,email,password:'StaffMember123!',role:'chef',employeeSetup:{mode:'new',department:'Kitchen',jobTitle:'Chef'}});

test('username migration preserves existing identity, creates collision-safe names and backs up the old disk database',async t=>{
 let s;const directory=await mkdtemp(join(tmpdir(),'plateora-usernames-'));
 t.after(async()=>{await s?.app.close();const target=await realpath(directory);assert.equal(dirname(target),await realpath(tmpdir()));assert.ok(basename(target).startsWith('plateora-usernames-'));await rm(target,{recursive:true,force:true});});
 const path=join(directory,'db.sqlite'),db=openDatabase(path);migrateV02(db);migrateRestaurantService(db);
 db.prepare("UPDATE users SET email='owner@first.test' WHERE id='user-owner'").run();
 db.prepare("UPDATE users SET email='owner@second.test' WHERE id='user-cashier'").run();
 const before=db.prepare('SELECT id,password_hash,email,role FROM users ORDER BY id').all();db.close();
 s=await service(t,{dbPath:path,seed:false});
 assert.deepEqual(s.app.db.prepare('SELECT id,password_hash,email,role FROM users ORDER BY id').all(),before);
 const names=s.app.db.prepare('SELECT username FROM users').all().map(row=>row.username);
 assert.equal(new Set(names).size,names.length);assert.ok(names.includes('owner'));assert.ok(names.some(value=>value.startsWith('owner-')));
 assert.equal(s.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
 assert.equal((await readdir(join(directory,'backups'))).filter(name=>name.endsWith('.sqlite')).length,1);
 assert.equal((await login(s.base,s.app.db.prepare("SELECT username FROM users WHERE id='user-owner'").get().username,'Plateora123!')).user.id,'user-owner');
});

test('master provisions a unique username with a separate optional or shared contact email',async t=>{
 const f=await fixture(t),a=ok(await provision(f,'Star.Owner')).restaurant,b=ok(await provision(f,'billal.owner')).restaurant,c=ok(await provision(f,'noemail.owner','')).restaurant;
 assert.equal(a.owners[0].username,'star.owner');assert.equal(c.owners[0].email,'');
 assert.equal((await login(f.cloud.base,'STAR.OWNER','InitialOwner123!')).user.businessId,a.id);
 assert.equal((await call(f.cloud.base,'/api/login',{username:a.owners[0].email,password:'InitialOwner123!'})).status,401);
 assert.equal((await call(f.cloud.base,'/api/login',{email:a.owners[0].email,password:'InitialOwner123!'})).status,401,'legacy ambiguous email must not pick a restaurant');
 const count=f.cloud.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n;
 assert.equal((await provision(f,'STAR.OWNER','another@test.com')).status,409);
 assert.equal((await provision(f,'bad user','valid@test.com')).status,400);
 assert.equal(f.cloud.app.db.prepare('SELECT COUNT(*) n FROM businesses').get().n,count);
 assert.notEqual(a.id,b.id);
});

test('staff usernames preserve roles and employee links, support blank emails, and changing contact email does not change login',async t=>{
 const f=await fixture(t),r=f.restaurant,o=await login(f.cloud.base,r.owners[0].username,'OwnerInitial123!');
 ok(await call(f.cloud.base,'/api/me/password',{currentPassword:'OwnerInitial123!',newPassword:'OwnerChosen456!'},o));
 const owner=await login(f.cloud.base,r.owners[0].username,'OwnerChosen456!');
 const member=ok(await f.write(f.cloud,'/api/staff',staff('star.prasanth'),owner)).user;
 assert.equal(member.email,'');assert.equal(member.role,'chef');assert.equal(member.employeeLinks.length,1);
 const chef=await login(f.cloud.base,'star.prasanth','StaffMember123!');
 assert.equal((await f.write(f.cloud,'/api/staff',staff('forbidden.user'),chef)).status,403);
 const edited=ok(await f.write(f.cloud,'/api/staff/'+member.id,{username:'star.prasanth',email:'prasanth@contact.test'},owner,'PATCH')).user;
 assert.deepEqual(edited.employeeLinks,member.employeeLinks);
 assert.equal((await login(f.cloud.base,'star.prasanth','StaffMember123!')).user.id,member.id);
 assert.equal((await call(f.cloud.base,'/api/login',{username:'prasanth@contact.test',password:'StaffMember123!'})).status,401);
 const other=ok(await provision(f,'other.owner')).restaurant;
 const otherOwner=await login(f.cloud.base,other.owners[0].username,'InitialOwner123!');
 ok(await call(f.cloud.base,'/api/me/password',{currentPassword:'InitialOwner123!',newPassword:'OwnerFinal123!'},otherOwner));
 const scoped=await login(f.cloud.base,other.owners[0].username,'OwnerFinal123!');
 const reply=await call(f.cloud.base,'/api/staff',{...staff('STAR.PRASANTH'),outletId:other.outlets[0].id,commandId:randomUUID()},scoped);
 assert.equal(reply.status,409);
 assert.equal((await call(f.cloud.base,'/api/staff?outletId='+r.outlets[0].id,undefined,scoped)).status,403);
});

test('desktop username activation reserves staff identities, works offline and restores synced accounts on a replacement computer',async t=>{
 const f=await fixture(t);let offline=false;
 const h=await f.hub({hubOptions:{fetchImpl:(...args)=>{if(offline)throw new TypeError('offline');return fetch(...args);}}});
 let setup=ok(await call(h.base,'/api/hub/account-login',{username:f.restaurant.owners[0].username,password:'OwnerInitial123!'}));
 setup=await f.password(h,setup);const response=await f.finish(h,setup),owner={...ok(response).session,cookie:response.cookie};
 const member=ok(await f.write(h,'/api/staff',staff('test.prasanth'),owner)).user;
 ok(await call(h.base,'/api/hub/sync',{},owner));
 assert.equal((await login(f.cloud.base,'test.prasanth','StaffMember123!')).user.id,member.id);
 assert.equal(f.cloud.app.db.prepare('SELECT user_id FROM username_reservations WHERE username=?').get('test.prasanth').user_id,member.id);
 offline=true;
 assert.equal((await login(h.base,'TEST.PRASANTH','StaffMember123!')).user.id,member.id);
 assert.equal((await f.write(h,'/api/staff',staff('cannot.reserve'),owner)).status,503);
 assert.equal(h.app.db.prepare('SELECT 1 FROM users WHERE username=?').get('cannot.reserve'),undefined);
 offline=false;
 const replacement=await f.hub(),loginSetup=ok(await call(replacement.base,'/api/hub/account-login',{username:f.restaurant.owners[0].username,password:'OwnerChosen456!'}));
 ok(await f.finish(replacement,loginSetup,{confirmReplacement:true,computerName:'Replacement'}));
 assert.equal((await login(replacement.base,'test.prasanth','StaffMember123!')).user.id,member.id);
 assert.equal(replacement.app.db.prepare('PRAGMA foreign_key_check').all().length,0);
});

test('master username corrections reach an existing desktop without losing account identity',async t=>{
 const f=await fixture(t),h=await f.hub(),a=await f.activate(h),id=f.restaurant.owners[0].id;
 ok(await call(f.cloud.base,'/api/platform/restaurants/'+f.restaurant.id,{owner:{id,username:'renamed.owner',email:'new@contact.test'}},f.admin,'PATCH'));
 ok(await call(h.base,'/api/hub/sync',{},a.session));
 assert.equal((await login(h.base,'RENAMED.OWNER','OwnerChosen456!')).user.id,id);
 assert.equal((await call(h.base,'/api/login',{username:f.restaurant.owners[0].username,password:'OwnerChosen456!'})).status,401);
 assert.equal(h.app.db.prepare('SELECT email FROM users WHERE id=?').get(id).email,'new@contact.test');
});

test('duplicate usernames in a synchronized batch fail before changing any accounts',async t=>{
 const f=await fixture(t),owner=await login(f.cloud.base,f.restaurant.owners[0].username,'OwnerInitial123!');
 ok(await call(f.cloud.base,'/api/me/password',{currentPassword:'OwnerInitial123!',newPassword:'OwnerChosen456!'},owner));
 const current=await login(f.cloud.base,f.restaurant.owners[0].username,'OwnerChosen456!');
 ok(await f.write(f.cloud,'/api/staff',staff('duplicate.check'),current));
 const snap=exportTenant(f.cloud.app.db,f.restaurant.id),original=structuredClone(snap);
 snap.tables.users[1].username=snap.tables.users[0].username;
 assert.throws(()=>applyTenantSnapshot(f.cloud.app.db,snap,{businessId:f.restaurant.id}),/username/i);
 assert.deepEqual(exportTenant(f.cloud.app.db,f.restaurant.id),original);
});
