import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, basename } from "node:path";
import { fixture, ok, call, login } from "./account-setup-fixture.mjs";
import http from 'node:http';

test('an admin password reset invalidates an initial-password request already waiting for its body',async t=>{
 const f=await fixture(t),owner=await login(f.cloud.base,f.restaurant.owners[0].email,'OwnerInitial123!'),data=JSON.stringify({newPassword:'StaleAttempt789!'});
 let started;const entered=new Promise(resolve=>started=resolve);const listener=req=>{if(req.url==='/api/desktop/initial-password')started();};f.cloud.app.server.on('request',listener);t.after(()=>f.cloud.app.server.off('request',listener));
 let request;const pending=new Promise((resolve,reject)=>{request=http.request(new URL('/api/desktop/initial-password',f.cloud.base),{method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(data),Cookie:owner.cookie,'X-CSRF-Token':owner.csrfToken}},response=>{const chunks=[];response.on('data',chunk=>chunks.push(chunk));response.on('end',()=>resolve({status:response.statusCode,body:JSON.parse(Buffer.concat(chunks))}));});request.on('error',reject);request.flushHeaders();});
 await entered;ok(await call(f.cloud.base,`/api/platform/restaurants/${f.restaurant.id}/owners/${f.restaurant.owners[0].id}/reset-password`,{newPassword:'MasterReplacement123!',reason:'Owner recovery'},f.admin));request.end(data);assert.equal((await pending).status,401);
 await login(f.cloud.base,f.restaurant.owners[0].email,'MasterReplacement123!');assert.equal((await call(f.cloud.base,'/api/login',{email:f.restaurant.owners[0].email,password:'StaleAttempt789!'})).status,401);
});

test("account-first setup uses only credentials, changes the initial password and opens a scoped local session", async (t) => {
  const f = await fixture(t),
    h = await f.hub(),
    other = await f.provision("Other Restaurant");
  let setup = await f.signIn(h);
  assert.equal(setup.account.business.id, f.restaurant.id);
  assert.equal(setup.account.user.mustChangePassword, true);
  assert.equal(setup.account.license.plan, "Growth");
  assert.equal((await f.finish(h, setup)).status, 403);
  setup = await f.password(h, setup);
  assert.equal(setup.account.user.mustChangePassword, false);
  const response = await f.finish(h, setup),
    result = ok(response),
    session = { ...result.session, cookie: response.cookie };
  assert.equal(session.user.businessId, f.restaurant.id);
  assert.equal(session.user.mustChangePassword, false);
  assert.ok(session.csrfToken);
  assert.equal(
    (await call(h.base, "/api/session", undefined, session)).status,
    200,
  );
  const boot = ok(
    await call(
      h.base,
      "/api/bootstrap?outletId=" + f.restaurant.outlets[0].id,
      undefined,
      session,
    ),
  );
  assert.equal(boot.outlets.length, 1);
  assert.ok(!JSON.stringify(boot).includes(other.owners[0].email));
  assert.equal(
    (
      await call(
        h.base,
        "/api/bootstrap?outletId=" + other.outlets[0].id,
        undefined,
        session,
      )
    ).status,
    404,
  );
  assert.equal(
    f.cloud.app.db.prepare("SELECT COUNT(*) n FROM licence_purchases").get().n,
    0,
  );
  assert.equal(
    f.cloud.app.db.prepare("SELECT COUNT(*) n FROM registered_devices").get().n,
    1,
  );
  assert.equal(
    h.app.db.prepare("SELECT COUNT(*) n FROM hub_replica_setup").get().n,
    0,
  );
  assert.equal((await f.finish(h, setup)).status, 401);
  assert.equal(
    (
      await call(h.base, "/api/hub/account-login", {
        email: other.owners[0].email,
        password: "OwnerInitial123!",
      })
    ).status,
    409,
  );
});

test("initial password changes require the verified setup session and preserve the account on invalid input", async (t) => {
  const f = await fixture(t),
    h = await f.hub(),
    setup = await f.signIn(h),
    other = await f.hub();
  assert.equal(
    (
      await call(h.base, "/api/hub/account-password", {
        setupToken: "wrong",
        newPassword: "Different123!",
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call(other.base, "/api/hub/account-password", {
        setupToken: setup.setupToken,
        newPassword: "Different123!",
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await call(h.base, "/api/hub/account-password", {
        setupToken: setup.setupToken,
        newPassword: "short",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await call(h.base, "/api/hub/account-password", {
        setupToken: setup.setupToken,
        newPassword: "OwnerInitial123!",
      })
    ).status,
    400,
  );
  const updated = await f.password(h, setup);
  assert.equal(updated.account.user.mustChangePassword, false);
  assert.equal(
    (
      await call(h.base, "/api/hub/account-password", {
        setupToken: setup.setupToken,
        newPassword: "Another123!",
      })
    ).status,
    409,
  );
  const owner = await login(
    f.cloud.base,
    f.restaurant.owners[0].email,
    "OwnerChosen456!",
  );
  assert.equal(owner.user.mustChangePassword, false);
});

test("inactive licences permit sign-in and licence refresh without registering a device until the admin renews", async (t) => {
  const f = await fixture(t);
  ok(
    await call(
      f.cloud.base,
      `/api/platform/restaurants/${f.restaurant.id}/license`,
      { license: { status: "expired" } },
      f.admin,
      "PATCH",
    ),
  );
  const h = await f.hub();
  let setup = await f.signIn(h);
  setup = await f.password(h, setup);
  assert.equal(setup.account.license.effectiveStatus, "expired");
  assert.equal((await f.finish(h, setup)).status, 402);
  assert.equal(h.app.db.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
  assert.equal(
    f.cloud.app.db.prepare("SELECT COUNT(*) n FROM registered_devices").get().n,
    0,
  );
  ok(
    await call(
      f.cloud.base,
      `/api/platform/restaurants/${f.restaurant.id}/license`,
      { license: { status: "active", validUntil: "2099-12-31" } },
      f.admin,
      "PATCH",
    ),
  );
  setup = {
    ...setup,
    ...ok(
      await call(h.base, "/api/hub/account-refresh", {
        setupToken: setup.setupToken,
      }),
    ),
  };
  assert.equal(setup.account.license.writeAllowed, true);
  ok(await f.finish(h, setup));
});

test("replacement restores only synced records, revokes the old writer and preserves unsynced data on that old computer", async (t) => {
  const f = await fixture(t),
    a = await f.hub(),
    first = await f.activate(a),
    owner = first.session;
  const item = ok(
    await f.write(
      a,
      "/api/menu",
      {
        name: "Synced biryani",
        category: "Food",
        pricePaise: 25000,
        preparationMode: "both",
      },
      owner,
    ),
  ).item;
  const order = ok(
    await f.write(
      a,
      "/api/orders",
      { orderType: "takeaway", items: [{ menuItemId: item.id, quantity: 1 }] },
      owner,
    ),
  ).order;
  ok(
    await f.write(
      a,
      `/api/orders/${order.id}/pay`,
      {
        revision: order.revision,
        expectedTotalPaise: order.totalPaise,
        method: "cash",
      },
      owner,
    ),
  );
  ok(await call(a.base, "/api/hub/sync", {}, owner));
  const unsynced = ok(
    await f.write(
      a,
      "/api/orders",
      { orderType: "takeaway", items: [{ menuItemId: item.id, quantity: 2 }] },
      owner,
    ),
  ).order;
  const b = await f.hub(),
    setup = await f.signIn(b, "OwnerChosen456!");
  assert.equal(setup.account.activePrimary.id, ok(first.result).deviceId);
  assert.ok(setup.account.sync.lastSyncAt);
  assert.equal((await f.finish(b, setup)).status, 409);
  assert.equal(
    f.cloud.app.db
      .prepare("SELECT revoked FROM registered_devices WHERE id=?")
      .get(ok(first.result).deviceId).revoked,
    0,
  );
  const restored = ok(
    await f.finish(b, setup, {
      confirmReplacement: true,
      computerName: "Replacement PC",
    }),
  );
  assert.equal(b.app.db.prepare("SELECT COUNT(*) n FROM orders").get().n, 1);
  assert.equal(b.app.db.prepare("SELECT id FROM orders").get().id, order.id);
  assert.equal(
    a.app.db.prepare("SELECT id FROM orders WHERE id=?").get(unsynced.id).id,
    unsynced.id,
  );
  assert.equal((await call(a.base, "/api/hub/sync", {}, owner)).status, 403);
  assert.equal(
    f.cloud.app.db
      .prepare("SELECT revoked FROM registered_devices WHERE id=?")
      .get(ok(first.result).deviceId).revoked,
    1,
  );
  assert.equal(
    f.cloud.app.db
      .prepare("SELECT revoked FROM registered_devices WHERE id=?")
      .get(restored.deviceId).revoked,
    0,
  );
  assert.equal(
    f.cloud.app.db
      .prepare(
        "SELECT COUNT(*) n FROM platform_audit WHERE action='device.replaced'",
      )
      .get().n,
    1,
  );
});

for (const dropPath of ["/api/desktop/activate", "/api/device-sync/bootstrap"])
  test(
    "interrupted account activation resumes the same protected device after a lost reply at " +
      dropPath,
    async (t) => {
      const f = await fixture(t);
      let dropped = false;
      const h = await f.hub({
        hubOptions: {
          fetchImpl: async (url, options) => {
            const response = await fetch(url, options);
            if (!dropped && url.endsWith(dropPath) && response.status === 200) {
              dropped = true;
              await response.text();
              throw new Error("lost reply");
            }
            return response;
          },
        },
      });
      let setup = await f.password(h, await f.signIn(h));
      assert.equal((await f.finish(h, setup)).status, 502);
      assert.equal(h.app.db.prepare("SELECT COUNT(*) n FROM users").get().n, 0);
      assert.equal(
        f.cloud.app.db
          .prepare("SELECT COUNT(*) n FROM registered_devices")
          .get().n,
        1,
      );
      setup = {
        ...setup,
        ...ok(
          await call(h.base, "/api/hub/account-refresh", {
            setupToken: setup.setupToken,
          }),
        ),
      };
      assert.equal(setup.account.resumeSetup, true);
      ok(await f.finish(h, setup));
      assert.equal(
        f.cloud.app.db
          .prepare("SELECT COUNT(*) n FROM registered_devices")
          .get().n,
        1,
      );
      assert.equal(
        f.cloud.app.db.prepare("SELECT COUNT(*) n FROM activation_codes").get()
          .n,
        1,
      );
    },
  );

test("two replacement attempts cannot silently replace a different primary selected after sign-in", async (t) => {
  const f = await fixture(t),
    a = await f.hub();
  await f.activate(a);
  const b = await f.hub(),
    c = await f.hub(),
    sb = await f.signIn(b, "OwnerChosen456!"),
    sc = await f.signIn(c, "OwnerChosen456!"),
    winner = ok(await f.finish(b, sb, { confirmReplacement: true }));
  assert.equal(
    (await f.finish(c, sc, { confirmReplacement: true })).status,
    409,
  );
  assert.equal(
    f.cloud.app.db
      .prepare(
        "SELECT id FROM registered_devices WHERE kind='primary' AND revoked=0",
      )
      .get().id,
    winner.deviceId,
  );
});

test("setup rejects platform/staff accounts and unsupported protocols while computer policy remains master-only", async (t) => {
  const f = await fixture(t),
    h = await f.hub();
  assert.equal(
    (
      await call(h.base, "/api/hub/account-login", {
        email: "master@qa.test",
        password: "MasterSetup123!",
      })
    ).status,
    403,
  );
  const owner = await login(
    f.cloud.base,
    f.restaurant.owners[0].email,
    "OwnerInitial123!",
  );
  assert.equal(
    (
      await call(
        f.cloud.base,
        "/api/desktop/account?protocol=99",
        undefined,
        owner,
      )
    ).status,
    426,
  );
  assert.equal(
    (
      await call(
        f.cloud.base,
        `/api/platform/restaurants/${f.restaurant.id}/device-policy`,
        undefined,
        owner,
      )
    ).status,
    403,
  );
  ok(
    await call(
      f.cloud.base,
      `/api/platform/restaurants/${f.restaurant.id}/device-policy`,
      { offlineDays: 4 },
      f.admin,
      "PATCH",
    ),
  );
  assert.deepEqual(
    ok(
      await call(
        f.cloud.base,
        `/api/platform/restaurants/${f.restaurant.id}/device-policy`,
        undefined,
        f.admin,
      ),
    ),
    { offlineDays: 4 },
  );
  assert.equal(
    (
      await call(
        f.cloud.base,
        `/api/platform/restaurants/${f.restaurant.id}/device-policy`,
        { offlineDays: 90 },
        f.admin,
        "PATCH",
      )
    ).status,
    400,
  );
  let setup = await f.password(h, await f.signIn(h));
  const response = await f.finish(h, setup),
    session = { ...ok(response).session, cookie: response.cookie },
    staff = ok(
      await f.write(
        h,
        "/api/staff",
        {
          name: "Cashier",
          email: "staff@qa.test",
          password: "CashierQA123!",
          role: "cashier",
          outletIds: [f.restaurant.outlets[0].id],
          createEmployee: false,
          permissions: {},
        },
        session,
      ),
    ).user;
  ok(await call(h.base, "/api/hub/sync", {}, session));
  const other = await f.hub();
  assert.equal(
    (
      await call(other.base, "/api/hub/account-login", {
        email: staff.email,
        password: "CashierQA123!",
      })
    ).status,
    403,
  );
  const localStaff = await login(h.base, staff.email, "CashierQA123!");
  assert.equal(localStaff.user.role, "cashier");
});

test("application restart/update preserves the activated identity, restaurant and offline sign-in", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "plateora-v20-reopen-"));
  t.after(async () => {
    const target = await realpath(directory);
    assert.equal(dirname(target), await realpath(tmpdir()));
    assert.ok(basename(target).startsWith("plateora-v20-reopen-"));
    await rm(target, { recursive: true, force: true });
  });
  const f = await fixture(t),
    path = join(directory, "restaurant.sqlite"),
    h = await f.hub({ dbPath: path }),
    first = await f.activate(h),
    deviceId = ok(first.result).deviceId;
  ok(
    await f.write(
      h,
      "/api/menu",
      { name: "Retained item", category: "Food", pricePaise: 5000 },
      first.session,
    ),
  );
  await h.app.close();
  const reopened = await f.hub({
    dbPath: path,
    hubOptions: {
      fetchImpl: async () => {
        throw new Error("offline");
      },
    },
  });
  const status = ok(await call(reopened.base, "/api/hub/status"));
  assert.equal(status.activated, true);
  assert.equal(status.deviceId, deviceId);
  assert.equal(status.writeAllowed, true);
  const session = await login(
    reopened.base,
    f.restaurant.owners[0].email,
    "OwnerChosen456!",
  );
  assert.equal(session.user.businessId, f.restaurant.id);
  assert.equal(
    reopened.app.db.prepare("SELECT name FROM menu_items").get().name,
    "Retained item",
  );
  await reopened.app.close();
});
