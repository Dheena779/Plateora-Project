import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveLanOrigin} from '../server/lan-origin.mjs';
import {service} from './account-setup-fixture.mjs';
test('LAN origin is opt-in and accepts only exact private IPv4 origins',()=>{
 assert.equal(resolveLanOrigin(),null);assert.equal(resolveLanOrigin('http://192.168.1.5:4173/'),'http://192.168.1.5:4173');
 for(const bad of ['http://example.test','http://8.8.8.8','http://127.0.0.1','http://172.32.0.1','http://10.0.0.1/path','http://user:secret@10.0.0.1','http://10.0.0.1?x=1','http://0.0.0.0','file:///test'])assert.throws(()=>resolveLanOrigin(bad),/MALAR_LAN_ORIGIN/);
});
test('configured LAN clients retain same-origin and tenant authentication checks',async t=>{
 const s=await service(t,{platformEnv:{MALAR_LAN_ORIGIN:'http://192.168.1.5:4173'}});
 async function status(base,host,origin,site){return new Promise((resolve,reject)=>{const req=http.request(new URL('/api/login',base),{method:'POST',agent:false,headers:{Host:host,'Content-Type':'application/json',...(origin?{Origin:origin}:{}),...(site?{'Sec-Fetch-Site':site}:{})}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);req.end(JSON.stringify({username:'missing.account',password:'Missing123!'}));});}
 const request=(host,origin,site)=>status(s.base,host,origin,site);
 assert.equal(await request('192.168.1.5:4173','http://192.168.1.5:4173'),401);
 assert.equal(await request('192.168.1.6:4173','http://192.168.1.6:4173'),403);
 assert.equal(await request('192.168.1.5:4173','https://evil.example'),403);
 assert.equal(await request('192.168.1.5:4173','http://192.168.1.5:4173','cross-site'),403);
 const plain=await service(t);assert.equal(await status(plain.base,'192.168.1.5:4173'),403);
});
