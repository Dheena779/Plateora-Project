import {backup,DatabaseSync} from 'node:sqlite';
import {createCipheriv,randomBytes,randomUUID} from 'node:crypto';
import {createReadStream,createWriteStream,readFileSync} from 'node:fs';
import {mkdir,readdir,stat,unlink,rename,open} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {pipeline} from 'node:stream/promises';
export async function encryptedDatabaseBackup(db,{directory,key,retention=30,now=Date.now()}){
 if(!(key instanceof Uint8Array)||key.length!==32)throw new Error('Backup encryption requires a private 32-byte key.');
 if(!Number.isSafeInteger(retention)||retention<1||retention>366)throw new Error('Backup retention must be 1–366 files.');
 const folder=resolve(directory);await mkdir(folder,{recursive:true,mode:0o700});const id=randomUUID(),temporary=join(folder,`.snapshot-${id}.sqlite`),part=join(folder,`.encrypted-${id}.part`),name=`plateora-${new Date(now).toISOString().replace(/[:.]/g,'-')}-${id}.plateorabackup`;
 try{
  const reservation=await open(temporary,'wx',0o600);await reservation.close();await backup(db,temporary);
  const check=new DatabaseSync(temporary,{readOnly:true});try{if(check.prepare('PRAGMA integrity_check').get().integrity_check!=='ok'||check.prepare('PRAGMA foreign_key_check').all().length)throw new Error('The database backup failed its integrity check.');}finally{check.close();}
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv),output=createWriteStream(part,{flags:'wx',mode:0o600});output.write(Buffer.concat([Buffer.from('MALARBK1'),iv]));await pipeline(createReadStream(temporary),cipher,output);const handle=await open(part,'a');try{await handle.write(cipher.getAuthTag());await handle.sync();}finally{await handle.close();}await rename(part,join(folder,name));
  const names=(await readdir(folder)).filter(file=>/^(?:malar|plateora)-[\dTZ-]+-[a-f0-9-]{36}\.(?:malar|plateora)backup$/.test(file)).sort((left,right)=>right.slice(right.indexOf('-')).localeCompare(left.slice(left.indexOf('-'))));for(const obsolete of names.slice(retention))await unlink(join(folder,obsolete));return {name,bytes:(await stat(join(folder,name))).size,createdAt:new Date(now).toISOString(),encrypted:true};
 }finally{
  await Promise.all([temporary,`${temporary}-wal`,`${temporary}-shm`,part].map(file=>unlink(file).catch(()=>{})));
 }
}
export function createDatabaseBackups({db,fail},{env=process.env,run=encryptedDatabaseBackup}={}){
 const enabled=!!env.MALAR_BACKUP_DIR&&!!env.MALAR_BACKUP_KEY_FILE;let key,timer,job=null,last=null,error='';if(enabled){key=Buffer.from(readFileSync(env.MALAR_BACKUP_KEY_FILE,'utf8').trim(),'base64');if(key.length!==32)throw new Error('MALAR_BACKUP_KEY_FILE must contain one base64 32-byte encryption key.');}
 const status=()=>({enabled,busy:!!job,lastBackup:last,error,retention:Number(env.MALAR_BACKUP_RETENTION||30),offSiteConfigured:false});
 async function perform(){if(!enabled)fail(503,'Configure the server backup directory and encryption key first.');if(job)fail(409,'A database backup is already running.');job=run(db,{directory:env.MALAR_BACKUP_DIR,key,retention:Number(env.MALAR_BACKUP_RETENTION||30)});try{last=await job;error='';return last;}catch(failure){error=failure.message;throw failure;}finally{job=null;}}
 if(enabled){timer=setInterval(()=>{if(!job&&(!last||Date.now()-Date.parse(last.createdAt)>=86400000))perform().catch(()=>{});},60000);timer.unref();}
 async function handle(req,res,url,auth,respond){if(url.pathname!=='/api/platform/backups')return false;if(auth.user.role!=='platform_admin')fail(403,'Application operator access is required.');if(req.method==='GET')respond(res,200,status());else if(req.method==='POST')respond(res,200,await perform());else fail(405,'Unsupported backup operation.');return true;}
 return {handle,status,close:async()=>{clearInterval(timer);if(job)await job.catch(()=>{});}};
}
