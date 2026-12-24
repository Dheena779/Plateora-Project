import test from 'node:test';
import assert from 'node:assert/strict';
import {workspaceOrigin,resolveWebTarget} from '../scripts/web-target.mjs';
import {createWebEntry} from '../server/web-entry.mjs';
import {fixture,call,ok,login} from './account-setup-fixture.mjs';
const good=async()=>({ok:true,json:async()=>({ok:true,version:'0.4.0'})});
test('shared web target uses the installed desktop port and never opens a second database',async()=>{
 let file,probe;const target=await resolveWebTarget({env:{APPDATA:'C:/sample'},read:async p=>{file=p;return '{"port":60515}';},fetchImpl:async url=>{probe=url;return good();}});
 assert.match(file,/desktop-port\.json$/);assert.equal(probe,'http://127.0.0.1:60515/api/health');assert.equal(target.origin,'http://127.0.0.1:60515');assert.equal(target.source,'installed-desktop');
 const cloud=await resolveWebTarget({env:{MALAR_WEB_ORIGIN:'https://plateora.example'},read:async()=>{throw Error('must not read desktop');},fetchImpl:good});assert.equal(cloud.origin,'https://plateora.example');
});
test('bad addresses, missing desktop, unreachable servers and entry loops fail without fallback accounts',async()=>{
 for(const value of ['file:///tmp','http://public.example','https://user:secret@example.test','https://example.test/path','https://example.test?token=x'])assert.throws(()=>workspaceOrigin(value));
 await assert.rejects(resolveWebTarget({env:{APPDATA:'C:/missing'},read:async()=>{throw Object.assign(Error(),{code:'ENOENT'});},fetchImpl:good}),/No separate database/);
 await assert.rejects(resolveWebTarget({env:{APPDATA:'C:/bad'},read:async()=>'{"port":"60515"}',fetchImpl:good}),/invalid/);
 await assert.rejects(resolveWebTarget({env:{MALAR_WEB_ORIGIN:'http://localhost:4173'},excludeOrigin:'http://127.0.0.1:4173',fetchImpl:()=>{throw Error('must not fetch itself');}}),/itself/);
 await assert.rejects(resolveWebTarget({env:{MALAR_WEB_ORIGIN:'https://plateora.example'},fetchImpl:async()=>{throw Error('offline');}}),/No alternative account database/);
});
test('web entry redirects to the single account service and never proxies login bodies or cookies',async t=>{
 const f=await fixture(t),entry=createWebEntry({resolveTarget:async()=>({origin:f.cloud.base,version:'0.4.0'})});await new Promise(r=>entry.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>entry.close(r)));const base=`http://127.0.0.1:${entry.address().port}`;
 const r=await fetch(base+'/',{redirect:'manual'});assert.equal(r.status,302);assert.equal(r.headers.get('location'),f.cloud.base+'/');assert.equal(r.headers.get('cache-control'),'no-store');
 const health=await(await fetch(base+'/api/health')).json();assert.equal(health.entryPointOnly,true);assert.equal(health.workspaceOrigin,f.cloud.base);
 const rejected=await call(base,'/api/login',{username:f.restaurant.owners[0].username,password:'OwnerInitial123!'});assert.equal(rejected.status,409);assert.equal(rejected.cookie,undefined);
 const session=await login(f.cloud.base,f.restaurant.owners[0].email,'OwnerInitial123!');assert.equal(session.user.businessId,f.restaurant.id);
 const list=ok(await call(health.workspaceOrigin,'/api/platform/restaurants',undefined,f.admin));assert.ok(list.restaurants.some(row=>row.id===f.restaurant.id));
});

test('an unavailable desktop keeps the launcher identifiable and retry opens the same workspace', async t => {
  let connected = false;
  const target = 'http://127.0.0.1:60515';
  const entry = createWebEntry({resolveTarget: async () => {
    if (!connected) throw Error('Workspace is closed');
    return {origin: target, version: '0.7.5'};
  }});
  await new Promise(done => entry.listen(0, '127.0.0.1', done));
  t.after(() => new Promise(done => entry.close(done)));
  const origin = 'http://127.0.0.1:' + entry.address().port;
  const offline = await fetch(origin);
  assert.equal(offline.status, 503);
  assert.match(await offline.text(), /Try again/);
  const health = await fetch(origin + '/api/health');
  assert.equal(health.status, 503);
  assert.equal((await health.json()).entryPointOnly, true);
  connected = true;
  const retry = await fetch(origin, {redirect: 'manual'});
  assert.equal(retry.status, 302);
  assert.equal(retry.headers.get('location'), target + '/');
});
