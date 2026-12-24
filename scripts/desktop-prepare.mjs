import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

if (process.platform !== "win32" || process.arch !== "x64") {
  throw new Error(
    "Prepare the Plateora Windows x64 runtime on Windows x64 using official Node.js.",
  );
}
if (
  process.versions.electron ||
  Number(process.versions.node.split(".")[0]) < 26
) {
  throw new Error(
    "Run desktop:prepare with the official Node.js 26+ runtime, not Electron.",
  );
}
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(root, "desktop-runtime");
await mkdir(target, { recursive: true });
await copyFile(process.execPath, join(target, "node.exe"));

// Preserve the complete upstream license, including bundled third-party terms.
// A caller can supply it offline. Otherwise obtain the exact version's LICENSE
// from the official Node.js repository during the developer build step.
let license;
const candidates = [
  process.env.MALAR_NODE_LICENSE,
  join(dirname(process.execPath), "LICENSE"),
  join(dirname(process.execPath), "LICENSE.txt"),
].filter(Boolean);
for (const candidate of candidates) {
  try {
    license = await readFile(candidate, "utf8");
    break;
  } catch {}
}
if (!license) {
  try {
    const existing = await JSON.parse(
      await readFile(join(target, "version.json"), "utf8"),
    );
    if (existing.version === process.version)
      license = await readFile(join(target, "LICENSE"), "utf8");
  } catch {}
}
if (!license) {
  const url = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok)
    throw new Error(
      `Could not obtain the official Node license (${response.status}). Set MALAR_NODE_LICENSE to an offline copy.`,
    );
  license = await response.text();
}
if (
  !license.includes("Node.js") ||
  !license.includes("Permission is hereby granted")
) {
  throw new Error(
    "The Node.js redistribution license did not pass validation.",
  );
}
await writeFile(join(target, "LICENSE"), license);
const executable = await readFile(join(target, "node.exe"));
await writeFile(
  join(target, "version.json"),
  `${JSON.stringify(
    {
      version: process.version,
      platform: process.platform,
      arch: process.arch,
      sha256: createHash("sha256").update(executable).digest("hex"),
      licenseSource: `https://github.com/nodejs/node/blob/${process.version}/LICENSE`,
    },
    null,
    2,
  )}\n`,
);
console.log(
  `Prepared bundled Node ${process.version} (${process.arch}); end users do not need Node installed.`,
);
