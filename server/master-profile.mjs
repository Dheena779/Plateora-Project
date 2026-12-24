import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {generateKeyPairSync,randomBytes} from 'node:crypto';
import {dirname,join} from 'node:path';
import {spawnSync} from 'node:child_process';
// A master-owned local profile is an authority. Ordinary restaurant installs
// never generate authority keys and continue to require their supplied licence.
export function masterProfileEnvironment(dbPath,env=process.env){
 const result={...env};if(dbPath===':memory:'||!existsSync(dbPath))return result;const db=new DatabaseSync(dbPath,{readOnly:true});let master=false;try{if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get())master=!!db.prepare("SELECT 1 FROM users WHERE role='platform_admin' AND active=1").get();}finally{db.close();}if(!master||result.MALAR_LICENSE_PRIVATE_KEY_FILE)return result;
 const folder=join(dirname(dbPath),'license-authority');mkdirSync(folder,{recursive:true,mode:0o700});
 if(process.platform==='win32'){const who=spawnSync('whoami.exe',['/user','/fo','csv','/nh'],{encoding:'utf8',windowsHide:true}),sid=who.stdout?.match(/S-1-5-[\d-]+/)?.[0];if(!sid)throw new Error('Could not identify the Windows account protecting master licence keys.');const acl=spawnSync('icacls.exe',[folder,'/inheritance:r','/grant:r',`*${sid}:(OI)(CI)(F)`,'*S-1-5-18:(OI)(CI)(F)','/Q'],{windowsHide:true,encoding:'utf8'});if(acl.status!==0)throw new Error('Could not protect master licence key storage.');}
 const privateFile=join(folder,'private.pem'),publicFile=join(folder,'public.pem'),backupFile=join(folder,'backup.key');if(!existsSync(privateFile)){if(existsSync(publicFile))throw new Error('The private signing key is missing. Restore it instead of rotating the authority silently.');const keys=generateKeyPairSync('ed25519');writeFileSync(privateFile,keys.privateKey.export({type:'pkcs8',format:'pem'}),{mode:0o600,flag:'wx'});writeFileSync(publicFile,keys.publicKey.export({type:'spki',format:'pem'}),{mode:0o644,flag:'wx'});}
 if(!existsSync(backupFile))writeFileSync(backupFile,randomBytes(32).toString('base64'),{mode:0o600,flag:'wx'});
 return {...result,MALAR_LICENSE_PRIVATE_KEY_FILE:privateFile,MALAR_BACKUP_KEY_FILE:result.MALAR_BACKUP_KEY_FILE||backupFile,MALAR_BACKUP_DIR:result.MALAR_BACKUP_DIR||join(dirname(dbPath),'backups','encrypted')};
}
