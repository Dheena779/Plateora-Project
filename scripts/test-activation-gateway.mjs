// Temporary cross-computer activation test. This is not a production web server.
import http from 'node:http';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const hash=value=>createHash('sha256').update(value).digest('hex');
const cookie=value=>String(value||'').split(';').map(p=>p.trim()).find(p=>p.startsWith('malar_session='));
export function createTestActivationGateway({target,ownerEmail,ownerUsername,onEvent=()=>{}}){
 const upstream=new URL(target);if(upstream.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(upstream.hostname)||upstream.pathname!=='/'||upstream.search||upstream.hash||upstream.username||upstream.password)throw new Error('The test gateway must target an exact loopback HTTP server origin.');
 const owner=String(ownerEmail||'').trim().toLowerCase();if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner))throw new Error('Specify the one restaurant owner email allowed in this test.');
 const allowedUsername=String(ownerUsername||owner.split('@')[0]).trim().toLowerCase();
 const sessions=new Map();
 function reply(res,status,error){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error}));}
 const server=http.createServer(async(req,res)=>{
  const path=req.url;const sessionGet=req.method==='GET'&&['/api/desktop/account','/api/desktop/account?protocol=1'].includes(path);const publicGet=req.method==='GET'&&['/api/health','/api/license/public-key'].includes(path),login=req.method==='POST'&&path==='/api/login',sessionPost=req.method==='POST'&&['/api/me/password','/api/devices/activate','/api/desktop/initial-password','/api/desktop/activate'].includes(path),devicePost=req.method==='POST'&&['/api/device-sync/bootstrap','/api/device-sync/upload','/api/device-sync/reserve-username'].includes(path);
  if(req.headers.origin||!(publicGet||login||sessionGet||sessionPost||devicePost)){reply(res,403,'This temporary gateway permits only native restaurant activation and signed synchronization. Web/admin routes are unavailable.');return;}
  for(const [key,expires]of sessions)if(expires<Date.now())sessions.delete(key);
  if((sessionPost||sessionGet)&&!sessions.has(hash(cookie(req.headers.cookie)||''))){reply(res,403,'Sign in with the permitted restaurant owner through this test gateway first.');return;}
  let bytes;
  if(login){try{const chunks=[];let length=0;for await(const chunk of req){length+=chunk.length;if(length>16384)throw new Error('limit');chunks.push(chunk);}bytes=Buffer.concat(chunks);const data=JSON.parse(bytes);if(data.username!==undefined?String(data.username).trim().toLowerCase()!==allowedUsername:String(data.email||'').trim().toLowerCase()!==owner){reply(res,403,'Only the selected restaurant owner can sign in through this test gateway.');return;}}catch{reply(res,400,'Provide a valid owner sign-in request.');return;}}
  const headers={...req.headers,host:upstream.host};delete headers['x-forwarded-host'];delete headers['forwarded'];delete headers['connection'];
  const request=http.request(new URL(path,upstream),{method:req.method,headers,timeout:25000},response=>{
   onEvent({method:req.method,path,status:response.statusCode});
   if(login||path==='/api/desktop/initial-password'){const chunks=[];let size=0;response.on('data',chunk=>{size+=chunk.length;if(size>1048576){response.destroy();return;}chunks.push(chunk);});response.on('end',()=>{try{const body=Buffer.concat(chunks),data=JSON.parse(body);if(response.statusCode===200){if(data.user?.role!=='owner'||(data.user.username?data.user.username.toLowerCase()!==allowedUsername:data.user.email?.toLowerCase()!==owner)){reply(res,403,'This gateway cannot sign in master administrators or other accounts.');return;}const session=cookie(response.headers['set-cookie']?.[0]);if(!session){reply(res,502,'The central server did not return an owner session.');return;}sessions.set(hash(session),Date.now()+86400000);}res.writeHead(response.statusCode,{...response.headers,'Cache-Control':'no-store'});res.end(body);}catch{if(!res.headersSent)reply(res,502,'The central sign-in response was invalid.');else res.destroy();}});response.on('error',()=>{if(!res.headersSent)reply(res,502,'The central sign-in response was interrupted.');else res.destroy();});
   }else{res.writeHead(response.statusCode,{...response.headers,'Cache-Control':'no-store'});response.pipe(res);response.on('error',()=>res.destroy());}
  });
  request.on('timeout',()=>request.destroy(new Error('timeout')));request.on('error',()=>{if(!res.headersSent)reply(res,502,'The local master service is unavailable. Keep Plateora open on the admin computer.');else res.destroy();});req.on('aborted',()=>request.destroy());if(bytes)request.end(bytes);else req.pipe(request);
 });
 server.requestTimeout=30000;server.headersTimeout=10000;return server;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){const option=name=>process.argv.find(arg=>arg.startsWith(name+'='))?.slice(name.length+1),server=createTestActivationGateway({target:option('--target'),ownerEmail:option('--owner-email'),ownerUsername:option('--owner-username'),onEvent:event=>console.log(JSON.stringify({testRequest:{...event,at:new Date().toISOString()}}))}),port=Number(option('--port')||0);server.listen(port,'127.0.0.1',()=>console.log(JSON.stringify({localTestGateway:`http://127.0.0.1:${server.address().port}`,adminWebAccess:false})));for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>server.close(()=>process.exit(0)));}
