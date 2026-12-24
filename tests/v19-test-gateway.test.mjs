import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createTestActivationGateway} from '../scripts/test-activation-gateway.mjs';
test('temporary gateway confines sign-in to the chosen owner and blocks web/admin and unrelated sessions',async t=>{
 const calls=[],origin=http.createServer(async(req,res)=>{const chunks=[];for await(const chunk of req)chunks.push(chunk);calls.push(req.url);res.setHeader('Content-Type','application/json');if(req.url==='/api/login'){assert.equal(JSON.parse(Buffer.concat(chunks)).email,'client@qa.test');res.setHeader('Set-Cookie','malar_session=test-owner-session; HttpOnly; SameSite=Strict; Path=/');res.end(JSON.stringify({user:{role:'owner',email:'client@qa.test'},csrfToken:'qa'}));}else res.end(JSON.stringify({ok:true}));});await new Promise(r=>origin.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>origin.close(r)));
 const gateway=createTestActivationGateway({target:`http://127.0.0.1:${origin.address().port}`,ownerEmail:'client@qa.test'});await new Promise(r=>gateway.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>gateway.close(r)));const base=`http://127.0.0.1:${gateway.address().port}`;
 for(const path of ['/','/api/platform/restaurants','/api/bootstrap','/api/login?other=true'])assert.equal((await fetch(base+path)).status,403);
 const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
 assert.equal((await post('/api/login',{email:'admin@qa.test',password:'not-sent'})).status,403);assert.equal(calls.length,0);
 assert.equal((await post('/api/me/password',{}, {Cookie:'malar_session=unrelated'})).status,403);
 assert.equal((await post('/api/login',{email:'client@qa.test'},{Origin:'https://unrelated.example'})).status,403);
 assert.equal((await post('/api/login',{email:'client@qa.test',password:'synthetic'})).status,200);
 assert.equal((await post('/api/me/password',{}, {Cookie:'malar_session=test-owner-session'})).status,200);
 assert.equal((await fetch(base+'/api/license/public-key')).status,200);assert.equal((await post('/api/device-sync/upload',{})).status,200);assert.deepEqual(calls,['/api/login','/api/me/password','/api/license/public-key','/api/device-sync/upload']);
});
