import { createRequire } from 'node:module';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, resolve, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const stage=join(root,'desktop-runtime','ocr'),pack=join(process.env.MALAR_PACKAGE_DIRECTORY||join(root,'release','win-unpacked'),'resources','app');
const manifest=JSON.parse(await readFile(join(pack,'ocr-manifest.json'),'utf8'));
const require=createRequire(join(pack,'server','receipt-ocr-fallback.mjs'));
if(!require.resolve('tesseract.js').startsWith(join(pack,'node_modules')+'\\')&& !require.resolve('tesseract.js').startsWith(join(pack,'node_modules')+'/'))throw Error('The package must resolve OCR from its own resources.');
let count=0;
async function verify(folder){for(const entry of await readdir(folder,{withFileTypes:true})){if(entry.name==='.gitkeep')continue;const path=join(folder,entry.name);if(entry.isDirectory())await verify(path);else{const target=join(pack,relative(stage,path)),hash=bytes=>createHash('sha256').update(bytes).digest('hex');if(hash(await readFile(path))!==hash(await readFile(target)))throw Error(`Packaged OCR file differs: ${target}`);count++;}}}
await verify(stage);
console.log(`Verified ${count} offline OCR files from ${Object.keys(manifest.packages).length} packages, with local module resolution.`);
