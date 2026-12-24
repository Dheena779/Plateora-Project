import assert from "node:assert/strict";
import { randomUUID, randomBytes, generateKeyPairSync } from "node:crypto";
const {createApp}=await import(process.env.MALAR_TEST_APP_MODULE||"../server/app.mjs");
export const ok = (result) => {
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
};
export async function call(base, path, body, session, method) {
  const response = await fetch(base + path, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: {
      "Content-Type": "application/json",
      ...(session
        ? { Cookie: session.cookie, "X-CSRF-Token": session.csrfToken }
        : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
    cookie: response.headers.get("set-cookie")?.split(";")[0],
  };
}
export async function login(base, email, password) {
  const result = await call(base, "/api/login", { email, password });
  return { ...ok(result), cookie: result.cookie };
}
export async function service(t, options = {}) {
  const app = createApp({ seed: false, platformEnv: {}, ...options });
  await new Promise((r) => app.server.listen(0, "127.0.0.1", r));
  t.after(() => app.close());
  return { app, base: `http://127.0.0.1:${app.server.address().port}` };
}
export async function fixture(t) {
  const pair = generateKeyPairSync("ed25519"),
    issuer = {
      privateKey: pair.privateKey.export({ type: "pkcs8", format: "pem" }),
      publicKey: pair.publicKey.export({ type: "spki", format: "pem" }),
    },
    cloud = await service(t, {
      deviceOptions: issuer,
      platformEnv: {
        MALAR_PLATFORM_EMAIL: "master@qa.test",
        MALAR_PLATFORM_PASSWORD: "MasterSetup123!",
      },
    }),
    admin = await login(cloud.base, "master@qa.test", "MasterSetup123!");
  const provision = async (label = "Test Restaurant", license = {}) =>
    ok(
      await call(
        cloud.base,
        "/api/platform/restaurants",
        {
          businessName: label,
          ownerName: label + " Owner",
          ownerEmail: randomUUID() + "@qa.test",
          initialPassword: "OwnerInitial123!",
          outletName: label + " Main",
          outletCode: randomUUID().slice(0, 8),
          license: {
            plan: "Growth",
            status: "active",
            validUntil: "2099-12-31",
            ...license,
          },
        },
        admin,
      ),
    ).restaurant;
  const restaurant = await provision(),
    secret = randomBytes(32).toString("base64");
  const hub = (options = {}) =>
    service(t, {
      hubOptions: {
        enabled: true,
        autoSync: false,
        keySecret: secret,
        connection: {
          configured: true,
          serverUrl: cloud.base,
          authorityPublicKey: issuer.publicKey,
          channel: "test",
        },
        ...options.hubOptions,
      },
      ...Object.fromEntries(
        Object.entries(options).filter(([key]) => key !== "hubOptions"),
      ),
    });
  const signIn = async (h, password = "OwnerInitial123!") =>
    ok(
      await call(h.base, "/api/hub/account-login", {
        email: restaurant.owners[0].email,
        password,
      }),
    );
  const password = async (h, setup) => {
    const value = ok(
      await call(h.base, "/api/hub/account-password", {
        setupToken: setup.setupToken,
        newPassword: "OwnerChosen456!",
      }),
    );
    return { ...setup, ...value };
  };
  const finish = (h, setup, extra = {}) =>
    call(h.base, "/api/hub/account-complete", {
      setupToken: setup.setupToken,
      computerName: "QA Billing PC",
      ...extra,
    });
  const activate = async (h) => {
    let setup = await signIn(h);
    if (setup.account.user.mustChangePassword) setup = await password(h, setup);
    const result = await finish(h, setup);
    return {
      setup,
      result,
      session: { ...ok(result).session, cookie: result.cookie },
    };
  };
  const write = (h, path, values, session, method) =>
    call(
      h.base,
      path,
      {
        commandId: randomUUID(),
        outletId: restaurant.outlets[0].id,
        ...values,
      },
      session,
      method,
    );
  return {
    cloud,
    issuer,
    admin,
    restaurant,
    provision,
    hub,
    signIn,
    password,
    finish,
    activate,
    write,
  };
}
