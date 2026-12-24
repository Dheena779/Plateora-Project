import http from 'node:http';
export function createWebEntry({resolveTarget}){
 return http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  let host;try{host=new URL('http://'+req.headers.host).hostname;}catch{host='';}
  if(!['localhost','127.0.0.1','[::1]'].includes(host)){res.writeHead(403,{'Content-Type':'text/plain'});res.end('This local web entry accepts only loopback requests.');return;}
  // Never forward credentials, writes, sessions or customer data between servers.
  if(!['GET','HEAD'].includes(req.method)){res.writeHead(409,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'The web entry now uses the shared Plateora server. Reload this page before signing in or saving changes.'}));return;}
  try{
   const target=await resolveTarget();
   if(req.url==='/api/health'){res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:true,version:target.version,entryPointOnly:true,workspaceOrigin:target.origin}));return;}
   if(req.url.startsWith('/api/')){res.writeHead(409,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Reload the page to open the shared Plateora workspace.',workspaceOrigin:target.origin}));return;}
   res.writeHead(302,{Location:target.origin+'/'});res.end();
  }catch(error){
   if(req.url==='/api/health'){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({ok:false,entryPointOnly:true,error:error.message}));return;}
   if(req.url.startsWith('/api/')){res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:error.message}));return;}
   res.writeHead(503,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"});
   res.end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Open Plateora</title><style>body{font:16px system-ui;background:#f4f7fc;color:#173457;margin:0;padding:24px}main{max-width:560px;margin:12vh auto;background:white;padding:32px;border:1px solid #dce5f3;border-radius:16px}p{line-height:1.7}a{color:#275cf6}</style><main><h1>Plateora workspace is unavailable</h1><p>Open Plateora desktop and wait for its sign-in screen. Then select Try again to connect to the same workspace and use your existing account.</p><p>If you use a hosted workspace, open the HTTPS address provided by your administrator.</p><a href="/">Try again</a></main></html>`);
  }
 });
}
