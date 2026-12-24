import {transaction} from './database.mjs';
import {recordAccountAuthority} from './account-authority.mjs';
import {mkdirSync,chmodSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';

export function usernameValue(value,fail) {
  if(typeof value!=='string'||! /^[a-z0-9][a-z0-9._-]{2,63}$/i.test(value.trim()))fail(400,'Username must contain 3–64 letters, numbers, dots, hyphens or underscores, starting with a letter or number.');
  return value.trim().toLowerCase();
}
export function contactEmail(value,fail) {
  if(value===undefined||value===null||value==='')return '';
  if(typeof value!=='string'||value.trim().length>200||! /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim()))fail(400,'Enter a valid contact email address, or leave it blank.');
  return value.trim().toLowerCase();
}
export function assertUsernameAvailable(db,username,userId,fail) {
  const other=db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?').get(username,userId||'');
  if(other)fail(409,'This username is already in use. Choose a different username.');
  const held=db.prepare('SELECT user_id FROM username_reservations WHERE username=? COLLATE NOCASE').get(username);
  if(held&&held.user_id!==userId)fail(409,'This username is already reserved. Choose a different username.');
}
export function generatedUsername(db,email,id,used) {
  let base=String(email||'').split('@')[0].toLowerCase().normalize('NFKD').replace(/[^a-z0-9._-]+/g,'-').replace(/^[^a-z0-9]+|[._-]+$/g,'').slice(0,54);
  if(base.length<3)base='user-'+(base||String(id).replaceAll('-','').slice(0,10));
  const taken=name=>used?used.has(name):!!db.prepare('SELECT 1 FROM users WHERE username=? COLLATE NOCASE AND id<>? UNION ALL SELECT 1 FROM username_reservations WHERE username=? COLLATE NOCASE AND user_id<>?').get(name,id,name,id);
  let name=base,suffix=String(id).replace(/[^a-z0-9]/gi,'').toLowerCase().slice(0,8)||'account',n=0;
  while(taken(name))name=base.slice(0,48)+'-'+suffix+(n++?'-'+n:'');
  used?.add(name);return name;
}

export function reserveUsername(db,{username,userId,businessId,deviceId},fail) {
  username=usernameValue(username,fail);
  if(typeof userId!=='string'||!/^[a-f0-9-]{36}$/i.test(userId))fail(400,'Provide a valid account request ID.');
  const account=db.prepare('SELECT * FROM users WHERE id=?').get(userId);
  if(account&&(account.business_id!==businessId||account.role==='platform_admin'))fail(403,'This account belongs to another workspace.');
  if(db.prepare('SELECT id FROM users WHERE username=? COLLATE NOCASE AND id<>?').get(username,userId))fail(409,'This username is already in use. Choose a different username.');
  const held=db.prepare('SELECT * FROM username_reservations WHERE username=? COLLATE NOCASE').get(username);
  if(held&&held.business_id!==businessId)fail(409,'This username is already reserved. Choose a different username.');
  if(!held&&db.prepare('SELECT COUNT(*) n FROM username_reservations WHERE business_id=?').get(businessId).n>=10000)fail(409,'Contact the application administrator to review this restaurant’s username reservations.');
  return transaction(db,()=>{db.prepare('DELETE FROM username_reservations WHERE business_id=? AND user_id=? AND username<>? COLLATE NOCASE').run(businessId,userId,username);db.prepare('INSERT INTO username_reservations VALUES (?,?,?,?,?) ON CONFLICT(username) DO UPDATE SET user_id=excluded.user_id,device_id=excluded.device_id,created_at=excluded.created_at WHERE username_reservations.business_id=excluded.business_id').run(username,businessId,userId,deviceId,new Date().toISOString());return {username,reserved:true};});
}

export function migrateUsernames(db,dbPath) {
  const columns=db.prepare('PRAGMA table_info(users)').all();
  const added=!columns.some(row=>row.name==='username');
  if(added){const file=dbPath&&dbPath!==':memory:'?dbPath:db.prepare('PRAGMA database_list').all().find(row=>row.name==='main')?.file;if(file){const folder=join(dirname(file),'backups');mkdirSync(folder,{recursive:true,mode:0o700});const target=join(folder,'u25-'+randomUUID().replaceAll('-','').slice(0,12)+'.sqlite');db.prepare('VACUUM INTO ?').run(target);chmodSync(target,0o600);}}
  if(added)db.exec('ALTER TABLE users ADD COLUMN username TEXT');
  const original=db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='users'").get().sql;
  // Email is contact data now: it may be empty or shared by multiple accounts.
  if(/email\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(original)){
    const ddl=original.replace(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"users"|`users`|\[users\]|users)/i,'CREATE TABLE users_username_v25').replace(/email\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i,"email TEXT NOT NULL DEFAULT ''");
    const named=db.prepare("SELECT sql FROM sqlite_master WHERE tbl_name='users' AND type IN ('index','trigger') AND sql IS NOT NULL").all();
    const fk=db.prepare('PRAGMA foreign_keys').get().foreign_keys;
    db.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE');
    try{db.exec(ddl);const names=db.prepare('PRAGMA table_info(users)').all().map(row=>'"'+row.name+'"').join(',');db.exec(`INSERT INTO users_username_v25(${names}) SELECT ${names} FROM users; DROP TABLE users; ALTER TABLE users_username_v25 RENAME TO users;`);for(const row of named)db.exec(row.sql);if(db.prepare('PRAGMA foreign_key_check').all().length)throw Error('Username migration could not preserve account references.');db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}finally{db.exec(`PRAGMA foreign_keys=${fk?1:0}`);}
  }
  db.exec('CREATE TABLE IF NOT EXISTS username_reservations(username TEXT PRIMARY KEY COLLATE NOCASE,business_id TEXT NOT NULL,user_id TEXT NOT NULL,device_id TEXT,created_at TEXT NOT NULL)');
  transaction(db,()=>{
    const used=new Set(db.prepare("SELECT lower(username) AS username FROM users WHERE username IS NOT NULL AND username<>''").all().map(row=>row.username));
    const migrated=[];
    for(const row of db.prepare("SELECT * FROM users WHERE username IS NULL OR username='' ORDER BY CASE WHEN role='platform_admin' THEN 0 ELSE 1 END,id").all()){
      const username=generatedUsername(db,row.email,row.id,used);db.prepare('UPDATE users SET username=? WHERE id=?').run(username,row.id);migrated.push(row.id);
    }
    db.exec("CREATE UNIQUE INDEX IF NOT EXISTS users_username_unique ON users(username COLLATE NOCASE) WHERE username IS NOT NULL");
    // Older tools may still insert email-only rows. Keep them uniquely named;
    // all new account forms explicitly provide a validated username.
    db.exec("CREATE TRIGGER IF NOT EXISTS users_legacy_username AFTER INSERT ON users WHEN NEW.username IS NULL OR NEW.username='' BEGIN UPDATE users SET username='user-'||lower(replace(NEW.id,'-','')) WHERE id=NEW.id; END");
    for(const id of migrated)recordAccountAuthority(db,id);
    if(added&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='hub_account_authority'").get())db.exec('DELETE FROM hub_account_authority');
  });
}
