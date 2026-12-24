import { createPublicKey } from "node:crypto";
import { writeFile, readFile } from "node:fs/promises";
const option = (name) =>
    process.argv
      .find((arg) => arg.startsWith(name + "="))
      ?.slice(name.length + 1),
  value = option("--server-url");
if (!value)
  throw new Error(
    "Provide --server-url=https://your-central-host (operator build step).",
  );
const url = new URL(value);
if (
  url.protocol !== "https:" ||
  url.pathname !== "/" ||
  url.search ||
  url.hash ||
  url.username ||
  url.password
)
  throw new Error("Use an exact HTTPS server origin.");
const authorityFile = option("--authority-file");
let pem;
if (authorityFile) pem = await readFile(authorityFile, "utf8");
else {
  const response = await fetch(url.origin + "/api/license/public-key", {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok)
    throw new Error("The central licence service is unavailable.");
  pem = (await response.json()).publicKey;
}
const key = createPublicKey(pem);
if (key.asymmetricKeyType !== "ed25519")
  throw new Error("The central licence authority is invalid.");
const version = JSON.parse(
    await readFile(new URL("../package.json", import.meta.url), "utf8"),
  ).version,
  config = {
    serverUrl: url.origin,
    authorityPublicKey: key.export({ type: "spki", format: "pem" }).toString(),
    channel: option("--channel") || "production",
    clientVersion: version,
  };
await writeFile(
  new URL("../server/desktop-service.json", import.meta.url),
  JSON.stringify(config, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    configured: true,
    serverUrl: config.serverUrl,
    clientVersion: version,
    channel: config.channel,
  }),
);
