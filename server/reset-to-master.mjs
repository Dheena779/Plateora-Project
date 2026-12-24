import {generatedUsername} from './usernames.mjs';
import {randomUUID} from 'node:crypto';
import {passwordHash,transaction} from './database.mjs';

// Deliberate operator maintenance operation, never exposed as a public API.
// Call only after taking a consistent recovery backup of this database.
export function resetToMaster(db,{email,password,name='Plateora master administrator'}){
 if(typeof email!=='string'||!/^\S+@\S+\.\S+$/.test(email))throw new Error('A valid master-admin email is required.');
 if(typeof password!=='string'||password.length<8||password.length>256)throw new Error('The master password must contain 8–256 characters.');
 const triggers=db.prepare("SELECT name,sql FROM sqlite_master WHERE type='trigger'").all(),tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all(),quote=value=>'"'+value.replaceAll('"','""')+'"';
 const fk=db.prepare('PRAGMA foreign_keys').get().foreign_keys;db.exec('PRAGMA foreign_keys=OFF; PRAGMA secure_delete=ON');
 try{return transaction(db,()=>{
  for(const trigger of triggers)db.exec('DROP TRIGGER '+quote(trigger.name));
  for(const table of tables)db.exec('DELETE FROM '+quote(table.name));
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE name='sqlite_sequence'").get())db.exec('DELETE FROM sqlite_sequence');
  const id=randomUUID();db.prepare("INSERT INTO users(id,name,email,password_hash,role,active,permissions_json,business_id,must_change_password,username) VALUES (?,?,?,?,'platform_admin',1,'{}','__platform__',0,?)").run(id,name,email.trim().toLowerCase(),passwordHash(password),generatedUsername(db,email,id));
  for(const trigger of triggers)db.exec(trigger.sql);
  if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Reset failed its database integrity checks.');
  return {userId:id,email:email.trim().toLowerCase(),role:'platform_admin',restaurants:0,users:1};
 });}finally{db.exec('PRAGMA foreign_keys='+Number(fk));}
}
