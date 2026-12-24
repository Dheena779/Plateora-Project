import { randomBytes, randomUUID, createPublicKey, verify } from "node:crypto";
import { transaction } from "./database.mjs";
export const accountDeviceMessage = (body) =>
  JSON.stringify({
    purpose: "MALAR-ACCOUNT-DEVICE-V1",
    deviceId: body.deviceId,
    publicKey: body.publicKey,
    kind: "primary",
    replacePrimaryId: body.replacePrimaryId || null,
    confirmReplacement: body.confirmReplacement === true,
  });
export function createAccountDevices({
  db,
  platform,
  fail,
  text,
  certificate,
  requireIssuer,
  deviceShape,
  audit,
  now,
  issueSession,
}) {
  db.exec(
    `CREATE TABLE IF NOT EXISTS business_device_policy(business_id TEXT PRIMARY KEY REFERENCES businesses(id),device_limit INTEGER NOT NULL,offline_days INTEGER NOT NULL,updated_at TEXT NOT NULL);`,
  );
  const label = "Account sign-in";
  const policyFor = (id) => {
    const row =
      db
        .prepare("SELECT * FROM business_device_policy WHERE business_id=?")
        .get(id) ||
      db
        .prepare(
          "SELECT offline_days FROM activation_codes WHERE business_id=? AND disabled=0 ORDER BY created_at DESC,rowid DESC LIMIT 1",
        )
        .get(id);
    return {
      offlineDays: row?.offline_days || 7,
    };
  };
  function ownerOnly(user) {
    if (user.role !== "owner")
      fail(
        403,
        "The restaurant owner must set up or recover a billing computer. Staff can sign in after the computer is set up.",
      );
  }
  function overview(user, protocol) {
    ownerOnly(user);
    if (protocol !== 1)
      fail(
        426,
        "Update Plateora to a supported version before signing in on this computer.",
      );
    const business = db
      .prepare("SELECT id,name FROM businesses WHERE id=?")
      .get(user.business_id);
    if (!business) fail(404, "Restaurant account not found.");
    const primary = db
        .prepare(
          "SELECT * FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0",
        )
        .get(user.business_id),
      sync = db
        .prepare(
          "SELECT version,last_sync_at AS lastSyncAt FROM restaurant_sync_state WHERE business_id=?",
        )
        .get(user.business_id);
    let offlineValidUntil = null;
    try {
      offlineValidUntil = JSON.parse(
        Buffer.from(primary.certificate.split(".")[0], "base64url"),
      ).validUntil;
    } catch {}
    return {
      protocol: 1,
      business,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        username: user.username,
        role: user.role,
        mustChangePassword: !!user.must_change_password,
      },
      license: platform.licenseFor(user),
      devicePolicy: policyFor(user.business_id),
      activePrimary: primary
        ? { ...deviceShape(primary), offlineValidUntil }
        : null,
      sync: sync || { version: 0, lastSyncAt: null },
      hasSavedData: !!db
        .prepare(
          "SELECT 1 FROM menu_items m JOIN outlets o ON o.id=m.outlet_id WHERE o.business_id=? LIMIT 1",
        )
        .get(user.business_id),
    };
  }
  function activate(user, body) {
    ownerOnly(user);
    requireIssuer();
    platform.assertTenantWrite(user, "/api/desktop/activate", "POST");
    if (platform.licenseFor(user).kind !== "licensed-tenant")
      fail(
        403,
        "Ask the application administrator to provision this restaurant licence.",
      );
    const id = text(body.deviceId, "device ID", 100),
      key = text(body.publicKey, "device public key", 4096),
      name = text(body.deviceName, "computer name", 100);
    if (
      body.confirmReplacement !== undefined &&
      typeof body.confirmReplacement !== "boolean"
    )
      fail(400, "Confirm whether this replaces the old billing computer.");
    let valid = false;
    try {
      const parsed = createPublicKey(key);
      valid =
        parsed.asymmetricKeyType === "ed25519" &&
        verify(
          null,
          Buffer.from(accountDeviceMessage(body)),
          parsed,
          Buffer.from(body.signature || "", "base64url"),
        );
    } catch {}
    if (!valid) fail(403, "Device registration signature is invalid.");
    if (
      db
        .prepare(
          "SELECT 1 FROM cashfree_intents WHERE business_id=? AND state IN ('creating','active','reconcile')",
        )
        .get(user.business_id)
    )
      fail(
        409,
        "Resolve pending online payments before activating or replacing the billing computer.",
      );
    return transaction(db, () => {
      const currentOwner=db.prepare('SELECT active,must_change_password,password_hash FROM users WHERE id=? AND business_id=?').get(user.id,user.business_id);
      if(!currentOwner?.active||currentOwner.must_change_password||currentOwner.password_hash!==user.password_hash)fail(401,'Your owner account changed. Please sign in again before activating this computer.');
      let device = db
        .prepare("SELECT * FROM registered_devices WHERE id=?")
        .get(id);
      if (
        device &&
        (device.business_id !== user.business_id ||
          device.public_key !== key ||
          device.kind !== "primary" ||
          device.revoked)
      )
        fail(409, "This device identity cannot be reused.");
      if (!device) {
        const prior = db
          .prepare(
            "SELECT * FROM registered_devices WHERE business_id=? AND kind='primary' AND revoked=0",
          )
          .get(user.business_id);
        if (
          prior &&
          (body.confirmReplacement !== true ||
            body.replacePrimaryId !== prior.id)
        )
          fail(
            409,
            "This restaurant already has a billing computer. Refresh and explicitly confirm its replacement.",
          );
        if (!prior && body.replacePrimaryId)
          fail(
            409,
            "The billing computer registration changed. Refresh the restaurant details before continuing.",
          );
        const policy = policyFor(user.business_id);
        const at = new Date(now()).toISOString();
        let grant = db
          .prepare(
            "SELECT * FROM activation_codes WHERE business_id=? AND label=? AND disabled=0 ORDER BY created_at DESC LIMIT 1",
          )
          .get(user.business_id, label);
        if (!grant) {
          const grantId = randomUUID();
          db.prepare(
            "INSERT INTO activation_codes(id,business_id,code_hash,label,device_limit,offline_days,created_at,created_by) VALUES (?,?,?,?,?,?,?,?)",
          ).run(
            grantId,
            user.business_id,
            randomBytes(32).toString("hex"),
            label,
            3,
            policy.offlineDays,
            at,
            user.id,
          );
          grant = db
            .prepare("SELECT * FROM activation_codes WHERE id=?")
            .get(grantId);
        }
        if (prior) {
          db.prepare(
            "UPDATE registered_devices SET revoked=1 WHERE id=? AND business_id=?",
          ).run(prior.id, user.business_id);
          db.prepare(
            "INSERT INTO platform_audit(actor_id,business_id,action,created_at,details_json) VALUES (?,?,?,?,?)",
          ).run(
            user.id,
            user.business_id,
            "device.replaced",
            at,
            JSON.stringify({
              reason:
                "Owner confirmed recovery of the last synchronized restaurant data",
              oldDeviceId: prior.id,
              newDeviceId: id,
            }),
          );
        }
        device = {
          id,
          business_id: user.business_id,
          activation_id: grant.id,
          public_key: key,
          name,
          kind: "primary",
          revoked: 0,
        };
        const token = certificate(device);
        db.prepare(
          "INSERT INTO registered_devices VALUES (?,?,?,?,?,?,0,?,?,?)",
        ).run(
          id,
          user.business_id,
          grant.id,
          key,
          name,
          "primary",
          at,
          at,
          token,
        );
        audit(
          user,
          null,
          prior ? "device.replacement.activated" : "device.account.activated",
          id,
        );
      }
      device = db
        .prepare("SELECT * FROM registered_devices WHERE id=?")
        .get(id);
      const token = certificate(device);
      db.prepare(
        "UPDATE registered_devices SET certificate=?,last_seen_at=? WHERE id=?",
      ).run(token, new Date(now()).toISOString(), id);
      return {
        device: deviceShape(device),
        certificate: token,
        license: platform.licenseFor(user),
      };
    });
  }
  async function handle(req, res, url, auth, bodyFor, respond) {
    const path = url.pathname,
      user = auth.user;
    if (path === "/api/desktop/account" && req.method === "GET") {
      respond(
        res,
        200,
        overview(user, Number(url.searchParams.get("protocol") || 1)),
      );
      return true;
    }
    if (path === "/api/desktop/initial-password" && req.method === "POST") {
      ownerOnly(user);
      platform.changeInitialPassword(user, await bodyFor(req));
      const session = issueSession(user.id, req);
      respond(res, 200, session.payload, {
        "Set-Cookie": session.cookie + platform.cookieSecurity(req),
      });
      return true;
    }
    if (path === "/api/desktop/activate" && req.method === "POST") {
      respond(res, 200, activate(user, await bodyFor(req)));
      return true;
    }
    const match = path.match(
      /^\/api\/platform\/restaurants\/([^/]+)\/device-policy$/,
    );
    if (!match) return false;
    if (user.role !== "platform_admin")
      fail(403, "Master administrator access is required.");
    if (!db.prepare("SELECT 1 FROM businesses WHERE id=?").get(match[1]))
      fail(404, "Restaurant account not found.");
    const businessId = match[1];
    const devicePolicy = () => policyFor(businessId);
    if (req.method === "GET") {
      respond(res, 200, devicePolicy());
      return true;
    }
    if (req.method !== "PATCH")
      fail(405, "Unsupported computer policy operation.");
    const body = await bodyFor(req);
    if (
      !Number.isSafeInteger(body.offlineDays) ||
      body.offlineDays < 1 ||
      body.offlineDays > 30
    )
      fail(400, "Choose 1–30 offline days.");
    transaction(db, () => {
      db.prepare(
        "INSERT INTO business_device_policy VALUES (?,3,?,?) ON CONFLICT(business_id) DO UPDATE SET offline_days=excluded.offline_days,updated_at=excluded.updated_at",
      ).run(
        match[1],
        body.offlineDays,
        new Date(now()).toISOString(),
      );
      db.prepare(
        "UPDATE activation_codes SET offline_days=? WHERE business_id=? AND label=?",
      ).run(body.offlineDays, match[1], label);
    });
    respond(res, 200, devicePolicy());
    return true;
  }
  return { handle, activate, overview, policyFor };
}
