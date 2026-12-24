import { access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const dataDir = fileURLToPath(new URL("../data/", import.meta.url));
const dbPath = process.env.PLATEORA_DB_PATH
  ? resolve(process.env.PLATEORA_DB_PATH)
  : join(dataDir, "plateora.sqlite");
const configuredAuthority = process.env.PLATEORA_MASTER_AUTHORITY_DIR || process.env.MALAR_MASTER_AUTHORITY_DIR;
const preferredAuthority = join(process.env.APPDATA, "Plateora", "license-authority");
const authorityDir = configuredAuthority
  ? resolve(configuredAuthority)
  : await access(preferredAuthority).then(() => preferredAuthority, () => join(process.env.APPDATA, "MALAR", "license-authority"));
const privateKey = join(authorityDir, "private.pem");
const backupKey = join(authorityDir, "backup.key");

await Promise.all([
  access(dbPath),
  access(privateKey),
  access(backupKey),
  access(fileURLToPath(new URL("../dist/index.html", import.meta.url))),
]);

const db = new DatabaseSync(dbPath, { readOnly: true });
try {
  const operator = db.prepare(
    "SELECT 1 FROM users WHERE role='platform_admin' AND active=1 LIMIT 1",
  ).get();
  if (!operator) throw new Error("The existing project database has no active application-owner account.");
} finally {
  db.close();
}

if (process.argv.includes("--check")) process.exit(0);

process.env.DB_PATH = dbPath;
process.env.HOST = process.env.MALAR_LAN_ORIGIN ? "0.0.0.0" : "127.0.0.1";
process.env.PORT = "4178";
process.env.MALAR_HUB_MODE = "0";
process.env.MALAR_SEED = "0";
process.env.MALAR_LICENSE_PRIVATE_KEY_FILE = privateKey;
process.env.MALAR_BACKUP_KEY_FILE = backupKey;
process.env.MALAR_BACKUP_DIR = join(dirname(dbPath), "backups", "consolidated-master");
delete process.env.MALAR_PLATFORM_EMAIL;
delete process.env.MALAR_PLATFORM_USERNAME;
delete process.env.MALAR_PLATFORM_PASSWORD;

await import("../server/index.mjs");
