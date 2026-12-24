import {DatabaseSync,backup} from 'node:sqlite';
import {createInterface} from 'node:readline';
import {mkdir,realpath} from 'node:fs/promises';
import {resolve,dirname,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createApp} from '../server/app.mjs';
import {resetToMaster} from '../server/reset-to-master.mjs';
const args=process.argv.slice(2),emailAt=args.indexOf('--email'),email=args[emailAt+1],paths=args.filter((value,index)=>value!=='--confirm-reset'&&index!==emailAt&&index!==emailAt+1);
if(!args.includes('--confirm-reset')||emailAt<0||!paths.length)throw new Error('Usage: node scripts/reset-to-master.mjs --confirm-reset --email ADMIN_EMAIL DATABASE [DATABASE...]');
const input=createInterface({input:process.stdin,terminal:false});console.log('Enter the new master password on stdin (not saved in configuration).');const password=await new Promise(resolve=>input.once('line',resolve));input.close();
if(password.length<8)throw new Error('Use at least eight password characters.');
for(const requested of paths){
 const path=await realpath(resolve(requested)),folder=join(dirname(path),'backups','before-master-reset');await mkdir(folder,{recursive:true});const destination=join(folder,`recovery-${new Date().toISOString().replace(/[:.]/g,'-')}-${randomUUID()}.sqlite`),original=new DatabaseSync(path,{readOnly:true});
 const counts={users:original.prepare('SELECT COUNT(*) n FROM users').get().n,orders:original.prepare('SELECT COUNT(*) n FROM orders').get().n};try{await backup(original,destination);}finally{original.close();}
 const verify=new DatabaseSync(destination,{readOnly:true});try{if(verify.prepare('PRAGMA integrity_check').get().integrity_check!=='ok')throw new Error('Recovery backup integrity check failed. Reset was not performed.');}finally{verify.close();}
 const app=createApp({dbPath:path,seed:false,platformEnv:{}});try{const result=resetToMaster(app.db,{email,password});app.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');console.log(JSON.stringify({database:path,backup:destination,previous:counts,...result}));}finally{await app.close();}
}
