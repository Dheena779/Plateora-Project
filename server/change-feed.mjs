export function createChangeFeed(){
 const clients=new Set();let version=0;
 function publish(businessId){const payload=JSON.stringify({version:++version,changedAt:new Date().toISOString()});for(const client of clients)if(!client.res.destroyed&&!client.res.writableEnded&&(client.businessId==='__platform__'||client.businessId===businessId))client.res.write(`event: changed\ndata: ${payload}\n\n`);}
 function subscribe(req,res,businessId,isAllowed){res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});res.flushHeaders?.();res.write('event: connected\ndata: {}\n\n');const client={res,businessId};clients.add(client);const heartbeat=setInterval(()=>{if(!isAllowed()){cleanup();res.end();return;}res.write(': heartbeat\n\n');},15000);heartbeat.unref();function cleanup(){clearInterval(heartbeat);clients.delete(client);}res.once('close',cleanup);}
 function close(){for(const client of clients)client.res.end();clients.clear();}
 return {publish,subscribe,close};
}
