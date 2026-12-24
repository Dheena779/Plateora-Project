import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { createApp } from "./app.mjs";
import {masterProfileEnvironment} from './master-profile.mjs';
import {readDesktopConnection} from './desktop-connection.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT ?? 4173),
  host = process.env.HOST ?? "127.0.0.1";
if (!Number.isInteger(port) || port < 0 || port > 65535)
  throw new Error("PORT must be a valid port number.");
const dbPath=process.env.DB_PATH ?? resolve(root, "data", "malar.sqlite");
const app = createApp({
  dbPath,
  platformEnv:masterProfileEnvironment(dbPath),
  assetsDir: resolve(root, "dist"),
  seed: process.env.MALAR_HUB_MODE!=='1' && process.env.MALAR_SEED==='1',
  hubOptions:{enabled:process.env.MALAR_HUB_MODE==='1',connection:readDesktopConnection()},
});
app.server.listen(port, host, () =>
  console.log(
    `Plateora POS is running at http://${host}:${app.server.address().port}`,
  ),
);
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => app.close().then(() => process.exit(0)));
