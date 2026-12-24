import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import test from "node:test";
import {denied, fixture, ok} from "./service-fixture.mjs";

test("multiple active and remembered devices can be used independently", async t => {
  const f = await fixture(t);
  ok(await f.write("/api/logout", {}, f.owner));
  const keys = Array.from({length:6}, () => randomBytes(32).toString("hex"));
  const credentials = {email:"owner@plateora.local", password:"Plateora123!"};
  const login = (key, credentialsForDevice = credentials) => f.write("/api/login", credentialsForDevice, {deviceToken:key});
  const session = (result, deviceToken) => ({...ok(result), deviceToken, cookie:result.headers["set-cookie"].split(";")[0]});
  const list = async actor => ok(await f.get("/api/me/sign-in-devices", actor)).devices;

  let first = session(await login(keys[0]), keys[0]);
  const second = session(await login(keys[1]), keys[1]);
  session(await login(keys[2]), keys[2]);
  assert.equal((await list(first)).filter(device => device.signedIn).length, 3);

  const staff = await f.login("cashier@plateora.local", "Plateora123!");
  assert.equal((await list(staff)).filter(device => device.signedIn).length, 1);
  const secondDevice = (await list(second)).find(device => device.current);
  denied(await f.write(`/api/me/sign-in-devices/${secondDevice.id}`, {}, staff, "DELETE"), 404);
  ok(await f.write(`/api/me/sign-in-devices/${secondDevice.id}/sign-out`, {}, first));
  denied(await f.get("/api/session", second), 401);
  assert.equal((await list(first)).find(device => device.id === secondDevice.id).signedIn, false);

  const replacement = session(await login(keys[0]), keys[0]);
  denied(await f.get("/api/session", first), 401);
  first = replacement;
  const initialRemembered = (await list(first)).length;
  assert.equal(initialRemembered, 4);
  for (const key of keys.slice(2,4)) {
    const signedIn = session(await login(key), key);
    ok(await f.write("/api/logout", {}, signedIn));
  }
  assert.equal((await list(first)).length, 5);
  session(await login(keys[4]), keys[4]);
  session(await login(keys[5]), keys[5]);
  assert.equal((await list(first)).length, 7);
  const remembered = session(await login(keys[1]), keys[1]);
  ok(await f.write("/api/logout", {}, remembered));
  const current = (await list(first)).find(device => device.current);
  denied(await f.write(`/api/me/sign-in-devices/${current.id}`, {}, first, "DELETE"), 409);
  ok(await f.write(`/api/me/sign-in-devices/${secondDevice.id}`, {}, first, "DELETE"));
  assert.equal((await list(first)).length, 6);
});

test("ten users in one restaurant can each keep multiple sessions", async t => {
  const f = await fixture(t);
  const members = await Promise.all(Array.from({length:10}, () => f.staff()));
  for (const {user} of members) {
    const credentials = {email:user.email, password:"Attendance123!"};
    const signIn = () => f.write("/api/login", credentials, {deviceToken:randomBytes(32).toString("hex")});
    ok(await signIn());
    ok(await signIn());
  }
  for (const {session: actor} of members) {
    const {devices} = ok(await f.get("/api/me/sign-in-devices", actor));
    assert.equal(devices.filter(device => device.signedIn).length, 3);
  }
});
