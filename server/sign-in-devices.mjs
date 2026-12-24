import { createHash, randomUUID } from "node:crypto";

export function migrateSignInDevices(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS sign_in_devices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    browser_key TEXT NOT NULL, label TEXT NOT NULL, last_signed_in_at INTEGER NOT NULL,
    UNIQUE(user_id, browser_key)
  );
  CREATE TABLE IF NOT EXISTS session_sign_in_devices (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL REFERENCES sign_in_devices(id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS session_sign_in_devices_by_device ON session_sign_in_devices(device_id);`);
}

export function signInDevice(db, userId, browserToken, replacing, now, userAgent) {
  const browserKey = typeof browserToken === "string" && /^[\da-f]{64}$/i.test(browserToken)
    ? createHash("sha256").update(browserToken).digest("hex") : null;
  const device = browserKey
    ? db.prepare("SELECT * FROM sign_in_devices WHERE user_id=? AND browser_key=?").get(userId, browserKey)
    : db.prepare(`SELECT d.* FROM sign_in_devices d JOIN session_sign_in_devices sd ON sd.device_id=d.id
        WHERE d.user_id=? AND sd.session_id=?`).get(userId, replacing);
  if (!device) {
    const id = randomUUID();
    const label = typeof userAgent === "string" ? userAgent.slice(0, 240) : "";
    db.prepare("INSERT INTO sign_in_devices VALUES (?,?,?,?,?)").run(id, userId, browserKey ?? id, label, now);
    return id;
  }
  db.prepare("UPDATE sign_in_devices SET last_signed_in_at=? WHERE id=?").run(now, device.id);
  db.prepare("DELETE FROM sessions WHERE id IN (SELECT session_id FROM session_sign_in_devices WHERE device_id=?)").run(device.id);
  return device.id;
}

export function signInDevicesFor(db, userId, sessionId, now) {
  return db.prepare(`SELECT d.id, d.label AS userAgent, d.last_signed_in_at AS lastSignedInAt,
    EXISTS (SELECT 1 FROM session_sign_in_devices sd WHERE sd.device_id=d.id AND sd.session_id=?) AS current,
    EXISTS (SELECT 1 FROM session_sign_in_devices sd JOIN sessions s ON s.id=sd.session_id
      WHERE sd.device_id=d.id AND s.expires_at>?) AS signedIn
    FROM sign_in_devices d WHERE d.user_id=? ORDER BY d.last_signed_in_at DESC, d.id`)
    .all(sessionId, now, userId).map(device => ({...device, current:Boolean(device.current), signedIn:Boolean(device.signedIn)}));
}
