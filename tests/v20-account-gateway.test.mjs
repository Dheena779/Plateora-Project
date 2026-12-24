import test from 'node:test';
import assert from 'node:assert/strict';
import {createTestActivationGateway} from '../scripts/test-activation-gateway.mjs';
import {fixture,call,ok} from './account-setup-fixture.mjs';
test('account-first setup and renewed owner sessions work through the restricted test gateway',async t=>{
 const f=await fixture(t),gateway=createTestActivationGateway({target:f.cloud.base,ownerEmail:f.restaurant.owners[0].email});await new Promise(r=>gateway.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>gateway.close(r)));
 const h=await f.hub({hubOptions:{connection:{configured:true,serverUrl:`http://127.0.0.1:${gateway.address().port}`,authorityPublicKey:f.issuer.publicKey,channel:'test'}}});let setup=await f.signIn(h);setup=await f.password(h,setup);const result=await f.finish(h,setup);ok(result);const session={...result.body.session,cookie:result.cookie};assert.equal((await call(h.base,'/api/hub/sync',{},session)).status,200);assert.equal((await fetch(`http://127.0.0.1:${gateway.address().port}/api/platform/restaurants`)).status,403);
});
