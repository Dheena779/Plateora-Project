import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createPublicKey } from "node:crypto";
export function readDesktopConnection({
  env = process.env,
  file = fileURLToPath(new URL("./desktop-service.json", import.meta.url)),
} = {}) {
  let config = {};
  if (existsSync(file)) config = JSON.parse(readFileSync(file, "utf8"));
  const serverUrl = env.MALAR_CENTRAL_SERVER_URL || config.serverUrl,
    authorityPublicKey =
      env.MALAR_CENTRAL_PUBLIC_KEY || config.authorityPublicKey;
  if (!serverUrl || !authorityPublicKey) return { configured: false };
  const url = new URL(serverUrl),
    loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" &&
      !(config.allowLoopback && loopback && url.protocol === "http:")) ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  )
    throw new Error(
      "The application provider must configure a valid central HTTPS origin.",
    );
  const key = createPublicKey(authorityPublicKey);
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("The desktop licence authority must use Ed25519.");
  return {
    configured: true,
    serverUrl: url.origin,
    authorityPublicKey: key.export({ type: "spki", format: "pem" }).toString(),
    channel: config.channel || "production",
  };
}
