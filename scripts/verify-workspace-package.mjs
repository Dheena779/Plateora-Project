import {readFile,readdir,stat,writeFile} from 'node:fs/promises';
import {resolve,join,relative} from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
const root=resolve(import.meta.dirname,'..'),pack=resolve(process.argv[2]||join(root,'release-v28','win-unpacked')),resources=join(pack,'resources'),require=createRequire(import.meta.url),asar=require('@electron/asar'),hash=bytes=>createHash('sha256').update(bytes).digest('hex');
let verified=0;
async function tree(source,target){for(const entry of await readdir(source,{withFileTypes:true})){if(entry.name==='.gitkeep'||entry.name.endsWith('.log')||entry.name.includes('.sqlite'))continue;const path=join(source,entry.name),dest=join(target,entry.name);if(entry.isDirectory())await tree(path,dest);else {if(hash(await readFile(path))!==hash(await readFile(dest)))throw Error('Staged resource differs: '+relative(resources,dest));verified++;}}}
await tree(join(root,'server'),join(resources,'app','server'));await tree(join(root,'dist'),join(resources,'app','dist'));
for(const file of ['node.exe','LICENSE','version.json'])if(hash(await readFile(join(root,'desktop-runtime',file)))!==hash(await readFile(join(resources,'runtime',file))))throw Error('Bundled runtime mismatch: '+file);
const archive=join(resources,'app.asar'),metadata=JSON.parse(asar.extractFile(archive,'package.json').toString()),sourcePackage=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
if(metadata.version!==sourcePackage.version||metadata.main!=='electron/main.mjs')throw Error('Wrong application metadata');
const archived=new Set(asar.listPackage(archive).map(p=>p.replaceAll('\\','/').replace(/^\//,'')));
async function verifyElectron(folder){for(const e of await readdir(folder,{withFileTypes:true})){const path=join(folder,e.name);if(e.isDirectory())await verifyElectron(path);else{const nativeName=relative(root,path),name=nativeName.replaceAll('\\','/'),data=archived.has(name)?asar.extractFile(archive,nativeName):name.startsWith('electron/assets/licenses/')?await readFile(join(resources,'licenses',e.name)):null;if(!data||hash(await readFile(path))!==hash(data))throw Error('Electron archive differs: '+name);verified++;}}}
await verifyElectron(join(root,'electron'));
const backendUrl=pathToFileURL(join(resources,'app','server','app.mjs')).href;
const smoke=`import {createApp} from ${JSON.stringify(backendUrl)};const app=createApp({dbPath:':memory:'});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;try{const res=await fetch(base+'/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username:'owner',password:'Plateora123!'})});if(!res.ok)throw Error('Packaged sign-in failed');const s=await res.json(),cookie=res.headers.get('set-cookie').split(';')[0],outlet=s.outlets[0].id;for(const path of ['/api/analytics','/api/tasks/workspace','/api/operations','/api/business-insights']){const r=await fetch(base+path+'?outletId='+outlet+'&question=profit%20today',{headers:{Cookie:cookie}});if(!r.ok)throw Error(path+': '+await r.text());}console.log(JSON.stringify({ok:true,version:process.version,newEndpoints:4}));}finally{await app.close();}`;
const child=spawnSync(join(resources,'runtime','node.exe'),['--input-type=module','-e',smoke],{encoding:'utf8',timeout:30000,windowsHide:true});if(child.status!==0)throw Error('Bundled backend smoke failed: '+child.stderr+' '+child.stdout);
if(!(await stat(join(pack,'Plateora.exe'))).isFile())throw Error('Missing desktop executable');
const result={ok:true,version:metadata.version,verifiedResourceFiles:verified,bundledBackend:JSON.parse(child.stdout.trim()),interactiveDesktopTested:false};
await writeFile(join(root,'.test-results','v28-workspace','package-verification.json'),JSON.stringify(result,null,2)+'\n');console.log(JSON.stringify(result));
