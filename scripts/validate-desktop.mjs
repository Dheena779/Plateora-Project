import { readFile, writeFile, mkdir } from "node:fs/promises";
import { readDesktopConnection } from "../server/desktop-connection.mjs";
const connection = readDesktopConnection({ env: {} });
if (!connection.configured)
  throw new Error(
    "Configure the desktop sign-in service before packaging: node scripts/configure-desktop.mjs --server-url=https://your-server",
  );
if (!["production", "test"].includes(connection.channel))
  throw new Error("Desktop channel must be production or test.");
const host = new URL(connection.serverUrl).hostname;
if (
  connection.channel === "production" &&
  (host.endsWith(".trycloudflare.com") ||
    ["localhost", "127.0.0.1", "[::1]"].includes(host))
)
  throw new Error(
    "A production installer requires a permanent central HTTPS endpoint. Use --channel=test for temporary test links.",
  );
const path = new URL("../server/desktop-service.json", import.meta.url),
  config = JSON.parse(await readFile(path, "utf8")),
  version = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ).version;
config.clientVersion = version;
await writeFile(path, JSON.stringify(config, null, 2) + "\n");
await mkdir(new URL('../desktop-runtime/',import.meta.url),{recursive:true});
await writeFile(new URL('../desktop-runtime/backend-package.json',import.meta.url),JSON.stringify({name:'plateora-backend',version,type:'module'},null,2)+'\n');
console.log(
  JSON.stringify({
    desktopConnectionReady: true,
    channel: connection.channel,
    version,
  }),
);
