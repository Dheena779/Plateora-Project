import {SERVICE_WORKFLOWS} from './service-templates.mjs';
import {randomUUID} from 'node:crypto';
import {backup} from 'node:sqlite';
import {mkdir} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {passwordHash,transaction} from './database.mjs';
import {exportTenant} from './tenant-snapshot.mjs';
import {recordAccountAuthority} from './account-authority.mjs';
import {usernameValue,contactEmail,assertUsernameAvailable} from './usernames.mjs';
const quote=value=>'"'+value.replaceAll('"','""')+'"';
export function createRestaurantAccounts({db,dbPath,fail,text,platform}){
 function businessFor(id){const row=db.prepare('SELECT * FROM businesses WHERE id=?').get(id);if(!row||id==='__platform__')fail(404,'Restaurant account not found.');return row;}
 function resetPassword(actor,id,ownerId,body){
  businessFor(id);
  const owner=db.prepare("SELECT * FROM users WHERE id=? AND business_id=? AND role='owner'").get(ownerId,id);if(!owner)fail(404,'Owner account not found in this restaurant.');
  const pwd=body.newPassword;if(typeof pwd!=='string'||pwd.length<8||pwd.length>256||pwd!==pwd.trim())fail(400,'The new owner password must contain 8–256 characters with no surrounding spaces.');
  const reason=text(body.reason,'password reset reason',500);
  return transaction(db,()=>{
   db.prepare('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?').run(passwordHash(pwd),owner.id);
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(owner.id);
   db.prepare('DELETE FROM sign_in_devices WHERE user_id=?').run(owner.id);
   recordAccountAuthority(db,owner.id);
   db.prepare('INSERT INTO platform_audit(actor_id,business_id,action,created_at,details_json) VALUES (?,?,?,?,?)').run(actor.id,id,'owner.password.reset',new Date().toISOString(),JSON.stringify({ownerId:owner.id,ownerEmail:owner.email,reason}));
   return {ok:true,ownerId:owner.id,requiresPasswordChange:true,message:'Owner password reset. Existing sessions were signed out. Share the replacement password securely.'};
  });
 }
 function edit(actor,id,body){businessFor(id);return transaction(db,()=>{
  if(body.name!==undefined)db.prepare('UPDATE businesses SET name=? WHERE id=?').run(text(body.name,'restaurant business name',150),id);
  if(body.outlet!==undefined){
   if(!body.outlet||typeof body.outlet!=='object'||Array.isArray(body.outlet))fail(400,'Choose an outlet to edit.');
   const outlet=db.prepare('SELECT * FROM outlets WHERE id=? AND business_id=?').get(body.outlet.id??'',id);
   if(!outlet)fail(404,'Outlet not found in this restaurant.');
   const name=text(body.outlet.name??outlet.name,'outlet name',150);
   const address=text(body.outlet.address??outlet.address,'outlet address',500,true);
   const code=text(body.outlet.code??outlet.code,'outlet code',30);
   const workflow=body.outlet.serviceWorkflow??outlet.service_workflow;
   if(!SERVICE_WORKFLOWS.includes(workflow))fail(400,'Choose a supported service template.');
   if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$/.test(code))fail(400,'Outlet code must use letters, numbers, hyphens or underscores.');
   if(db.prepare('SELECT 1 FROM outlets WHERE code=? AND id<>?').get(code,outlet.id))fail(409,'This outlet code is already in use.');
   if(name!==outlet.name||address!==outlet.address||code!==outlet.code||workflow!==outlet.service_workflow){
    if(db.prepare("SELECT 1 FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0").get(id))
      fail(409,'This restaurant uses a primary hub. Update outlet settings on that hub.');
    db.prepare('UPDATE outlets SET name=?,address=?,code=?,service_workflow=? WHERE id=? AND business_id=?')
      .run(name,address,code,workflow,outlet.id,id);
   }
  }
  if(body.owner){const owner=db.prepare("SELECT * FROM users WHERE id=? AND business_id=? AND role='owner'").get(body.owner.id,id);if(!owner)fail(403,'Choose an owner inside this restaurant.');const name=text(body.owner.name??owner.name,'owner name',150),email=contactEmail(body.owner.email??owner.email,fail),username=body.owner.username===undefined?owner.username:usernameValue(body.owner.username,fail);assertUsernameAvailable(db,username,owner.id,fail);if(body.owner.username===undefined&&email&&db.prepare('SELECT 1 FROM users WHERE email=? AND id<>?').get(email,owner.id))fail(409,'That email is already in use.');if(body.owner.active!==undefined&&typeof body.owner.active!=='boolean')fail(400,'Owner account status must be enabled or disabled.');
   db.prepare('UPDATE users SET name=?,email=?,username=?,active=? WHERE id=?').run(name,email,username,body.owner.active===undefined?owner.active:Number(body.owner.active),owner.id);
   db.prepare('DELETE FROM username_reservations WHERE business_id=? AND user_id=? AND username<>? COLLATE NOCASE').run(id,owner.id,username);
   if(body.owner.newPassword){const pwd=body.owner.newPassword;if(typeof pwd!=='string'||pwd.length<8||pwd.length>256||pwd!==pwd.trim())fail(400,'The new owner password must contain 8–256 characters.');db.prepare('UPDATE users SET password_hash=?,must_change_password=1 WHERE id=?').run(passwordHash(pwd),owner.id);}
   db.prepare('DELETE FROM sessions WHERE user_id=?').run(owner.id);
   recordAccountAuthority(db,owner.id);
  }
  db.prepare('INSERT INTO platform_audit(actor_id,business_id,action,created_at) VALUES (?,?,?,?)').run(actor.id,id,'restaurant.account.updated',new Date().toISOString());return {restaurant:platform.restaurantShape(businessFor(id))};
 });}
 async function remove(actor,id,body){const business=businessFor(id);if(body.confirmName!==business.name)fail(400,'Enter the exact restaurant business name to confirm deletion.');const reason=text(body.reason,'deletion reason',500);
  let backupFile=null;if(dbPath&&dbPath!==':memory:'){const folder=join(dirname(dbPath),'backups','restaurant-deletions');await mkdir(folder,{recursive:true});backupFile=join(folder,`before-delete-${randomUUID()}.sqlite`);await backup(db,backupFile);}
  return transaction(db,()=>{
   // Re-check after asynchronous backup. All row deletion below is one synchronous
   // transaction and is scoped to this business's actual primary keys.
   if(businessFor(id).name!==body.confirmName)fail(409,'Restaurant details changed. Review them and retry.');const intents=db.prepare('SELECT id FROM cashfree_intents WHERE business_id=?').all(id).map(row=>row.id);const snapshot=exportTenant(db,id),devices=db.prepare('SELECT id FROM registered_devices WHERE business_id=?').all(id).map(row=>row.id),triggers=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all();db.exec('PRAGMA defer_foreign_keys=ON');for(const trigger of triggers)db.exec('DROP TRIGGER '+quote(trigger.name));
   for(const [table,rows]of Object.entries(snapshot.tables).reverse()){const keys=db.prepare(`PRAGMA table_info(${quote(table)})`).all().filter(row=>row.pk).sort((a,b)=>a.pk-b.pk).map(row=>row.name);for(const row of rows)db.prepare(`DELETE FROM ${quote(table)} WHERE ${keys.map(key=>quote(key)+'=?').join(' AND ')}`).run(...keys.map(key=>row[key]));}
   // These authority/session/audit tables are intentionally excluded from tenant
   // synchronization and need their own narrowly scoped cleanup.
   const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();const outletIds=snapshot.tables.outlets.map(row=>row.id),userIds=snapshot.tables.users.map(row=>row.id);
   for(const {name:table}of tables){if(Object.hasOwn(snapshot.tables,table)||table==='businesses')continue;const columns=db.prepare(`PRAGMA table_info(${quote(table)})`).all().map(row=>row.name);if(columns.includes('business_id'))db.prepare(`DELETE FROM ${quote(table)} WHERE business_id=?`).run(id);else for(const [column,ids]of [['outlet_id',outletIds],['user_id',userIds],['device_id',devices],['owner_id',userIds],['intent_id',intents]])if(columns.includes(column)&&ids.length){db.prepare(`DELETE FROM ${quote(table)} WHERE ${quote(column)} IN (${ids.map(()=>'?').join(',')})`).run(...ids);break;}}
   db.prepare('DELETE FROM businesses WHERE id=?').run(id);for(const trigger of triggers)db.exec(trigger.sql);if(db.prepare('PRAGMA foreign_key_check').all().length)fail(409,'Deletion could not safely remove all restaurant references. No records were deleted.');
   db.prepare('INSERT INTO platform_audit(actor_id,business_id,action,created_at) VALUES (?,NULL,?,?)').run(actor.id,`restaurant.deleted:${id}:${business.name}:${reason}`,new Date().toISOString());return {ok:true,deletedBusinessId:id,recoveryBackupCreated:!!backupFile};
  });
 }
 async function handle(req,res,url,auth,bodyFor,respond){
  const reset=url.pathname.match(/^\/api\/platform\/restaurants\/([^/]+)\/owners\/([^/]+)\/reset-password$/),match=url.pathname.match(/^\/api\/platform\/restaurants\/([^/]+)$/);if(!match&&!reset)return false;if(auth.user.role!=='platform_admin')fail(403,'Master administrator access is required.');
  if(reset){if(req.method!=='POST')fail(405,'Owner password resets require POST.');respond(res,200,resetPassword(auth.user,reset[1],reset[2],await bodyFor(req)));return true;}
  const body=await bodyFor(req);if(req.method==='PATCH')respond(res,200,edit(auth.user,match[1],body));else if(req.method==='DELETE')respond(res,200,await remove(auth.user,match[1],body));else fail(405,'Unsupported restaurant account operation.');return true;
 }
 return {handle};
}
