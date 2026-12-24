import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
export function workspaceOrigin(value){
 let url;try{url=new URL(value);}catch{throw Error('Configure one complete Plateora workspace origin.');}
 if(url.username||url.password||url.search||url.hash||url.pathname!=='/'||!['https:','http:'].includes(url.protocol)||url.protocol==='http:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname)||url.port==='0')throw Error('The web workspace must use HTTPS, or loopback HTTP for this computer, without a path or credentials.');
 return url.origin;
}
export async function resolveWebTarget({env=process.env,read=readFile,fetchImpl=fetch,excludeOrigin}={}){
 let origin;
 if(env.MALAR_WEB_ORIGIN)origin=workspaceOrigin(env.MALAR_WEB_ORIGIN);
 else{
  const roaming=[env.APPDATA,env.USERPROFILE&&join(env.USERPROFILE,'AppData','Roaming')].filter(Boolean);
  const folders=env.MALAR_DESKTOP_PROFILE?[env.MALAR_DESKTOP_PROFILE]:roaming.flatMap(folder=>['Plateora','MALAR'].map(name=>join(folder,name)));
  if(!folders.length)throw Error('Open Plateora desktop, or configure MALAR_WEB_ORIGIN for the hosted workspace.');
  let saved;for(const folder of [...new Set(folders)]){try{saved=JSON.parse(await read(join(folder,'desktop-port.json'),'utf8'));break;}catch(error){if(error.code!=='ENOENT')throw Error('The saved desktop service configuration could not be read.');}}
  if(!saved)throw Error('No installed desktop service was found. Open Plateora desktop first, or configure MALAR_WEB_ORIGIN. No separate database was started.');
  if(!Number.isInteger(saved.port)||saved.port<1024||saved.port>65535)throw Error('The saved Plateora desktop port is invalid.');
  origin=`http://127.0.0.1:${saved.port}`;
 }
 if(excludeOrigin){const a=new URL(workspaceOrigin(excludeOrigin)),b=new URL(origin),local=new Set(['127.0.0.1','localhost','[::1]']);if(a.origin===b.origin||a.protocol===b.protocol&&a.port===b.port&&local.has(a.hostname)&&local.has(b.hostname))throw Error('The web entry cannot point to itself.');}
 let health;try{const response=await fetchImpl(origin+'/api/health',{signal:AbortSignal.timeout(4000),redirect:'error'});if(!response.ok)throw Error();health=await response.json();}catch{throw Error('The selected Plateora server is unavailable. Open the desktop application or reconnect to the hosted workspace. No alternative account database was opened.');}
 if(health.ok!==true||typeof health.version!=='string'||health.entryPointOnly)throw Error('This address is not a running Plateora data server.');
 return {origin,version:health.version,source:env.MALAR_WEB_ORIGIN?'configured-workspace':'installed-desktop'};
}
