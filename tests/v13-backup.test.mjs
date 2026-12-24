import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes,createDecipheriv} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {encryptedDatabaseBackup} from '../server/database-backup.mjs';
test('encrypted backup preserves a consistent database, authenticates against tampering and retains configured copies',async t=>{
 const folder=await mkdtemp(join(tmpdir(),'plateora-encrypted-backup-'));t.after(()=>rm(folder,{recursive:true,force:true}));const db=new DatabaseSync(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE records(id INTEGER PRIMARY KEY,value TEXT);INSERT INTO records VALUES(1,'offline sale');");const key=randomBytes(32);
 const result=await encryptedDatabaseBackup(db,{directory:folder,key,retention:1});const bytes=await readFile(join(folder,result.name));assert.equal(bytes.subarray(0,8).toString(),'MALARBK1');assert.equal(bytes.includes(Buffer.from('offline sale')),false);
 const decrypt=input=>{const cipher=createDecipheriv('aes-256-gcm',key,input.subarray(8,20));cipher.setAuthTag(input.subarray(-16));return Buffer.concat([cipher.update(input.subarray(20,-16)),cipher.final()]);};const plain=decrypt(bytes),restoredPath=join(folder,'restored.sqlite');await writeFile(restoredPath,plain);const restored=new DatabaseSync(restoredPath);assert.equal(restored.prepare('SELECT value FROM records').get().value,'offline sale');restored.close();const corrupt=Buffer.from(bytes);corrupt[30]^=1;assert.throws(()=>decrypt(corrupt));await encryptedDatabaseBackup(db,{directory:folder,key,retention:1,now:Date.now()+1000});assert.equal((await readdir(folder)).filter(file=>file.endsWith('.plateorabackup')).length,1);assert.equal((await readdir(folder)).filter(file=>file.startsWith('.')).length,0);
});
