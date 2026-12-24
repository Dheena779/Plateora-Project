import test from 'node:test';
import assert from 'node:assert/strict';
import {activationAddress} from '../server/activation-address.mjs';
import {fixture,ok,denied} from './service-fixture.mjs';
test('customer activation addresses distinguish local-only addresses and HTTPS server origins',()=>{
 for(const value of ['http://127.0.0.1:60515','http://127.1:4173','https://localhost','https://test.localhost','http://[::1]:4173','https://0.0.0.0']){assert.equal(activationAddress(value).localOnly,true,value);assert.equal(activationAddress(value).serverUrl,null);}
 for(const value of ['',null,'invalid','http://server.example','https://a:b@server.example','https://server.example/path','https://server.example/?key=x'])assert.equal(activationAddress(value).customerAddress,false,value);
 assert.deepEqual(activationAddress('https://plateora.example/'),{serverUrl:'https://plateora.example',localOnly:false,customerAddress:true});
});
test('only master can obtain configured activation handover address; a local installation does not invent a customer URL',async t=>{
 const env={MALAR_PLATFORM_EMAIL:'admin@qa.test',MALAR_PLATFORM_PASSWORD:'MasterAddress123!'};
 const f=await fixture(t,':memory:',{platformEnv:env}),admin=await f.login('admin@qa.test','MasterAddress123!');denied(await f.get('/api/platform/activation-server'),403);
 const local=ok(await f.get('/api/platform/activation-server',admin));assert.equal(local.serverUrl,null);assert.equal(local.configured,false);
 const g=await fixture(t,':memory:',{platformEnv:{...env,MALAR_PUBLIC_ORIGIN:'https://plateora.example'}}),operator=await g.login('admin@qa.test','MasterAddress123!');assert.deepEqual(ok(await g.get('/api/platform/activation-server',operator)),{serverUrl:'https://plateora.example',localOnly:false,customerAddress:true,configured:true});
});
test('unreachable localhost activation returns actionable guidance and does not modify the new hub',async t=>{
 const {createApp}=await import('../server/app.mjs');const {generateKeyPairSync}=await import('node:crypto');const {Readable}=await import('node:stream');
 const app=createApp({seed:false,platformEnv:{},hubOptions:{enabled:true,autoSync:false,fetchImpl:async()=>{throw new Error('offline');}}});t.after(()=>app.close());
 const body={serverUrl:'http://127.0.0.1:60515',authorityPublicKey:generateKeyPairSync('ed25519').publicKey.export({type:'spki',format:'pem'}),email:'owner@qa.test',password:'Owner123!',deviceName:'Client PC',code:'TEST'};
 const response=await new Promise(resolve=>{const req=Readable.from([Buffer.from(JSON.stringify(body))]);Object.assign(req,{method:'POST',url:'/api/hub/activate',headers:{host:'127.0.0.1:4173','content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}});const res={headersSent:false,status:200,setHeader(){},writeHead(status){this.status=status;this.headersSent=true;},end(value){resolve({status:this.status,body:JSON.parse(String(value))});}};app.server.emit('request',req,res);});
 assert.equal(response.status,502);assert.match(response.body.error,/points to this computer only/);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM users').get().n,0);assert.equal(app.db.prepare('SELECT COUNT(*) n FROM hub_replica_config').get().n,0);
});
