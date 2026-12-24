import { createRequire } from 'node:module';
import { readFile, mkdir, cp, rm, realpath, writeFile } from 'node:fs/promises';
import { dirname, resolve, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const runtime=join(root,'desktop-runtime'),target=join(runtime,'ocr');
await mkdir(runtime,{recursive:true});
try{const actual=await realpath(target);if(dirname(actual)!==await realpath(runtime)||basename(actual)!=='ocr')throw Error('Unexpected OCR runtime directory');await rm(actual,{recursive:true,force:true});}catch(error){if(error.code!=='ENOENT')throw error;}
await mkdir(join(target,'node_modules'),{recursive:true});
const packages=new Map();
async function collect(name,from){
  const req=createRequire(join(from,'package.json'));
  const packagePath=req.resolve(`${name}/package.json`),directory=dirname(packagePath),meta=JSON.parse(await readFile(packagePath,'utf8'));
  if(packages.has(name)){if(packages.get(name)!==meta.version)throw Error(`Conflicting OCR dependency versions: ${name}`);return;}
  packages.set(name,meta.version);
  await cp(directory,join(target,'node_modules',name),{recursive:true});
  for(const dependency of Object.keys(meta.dependencies||{}))await collect(dependency,directory);
}
await collect('tesseract.js',root);await collect('@tesseract.js-data/eng',root);
const data=await readFile(join(target,'node_modules','@tesseract.js-data','eng','4.0.0','eng.traineddata.gz'));
await writeFile(join(target,'ocr-manifest.json'),JSON.stringify({packages:Object.fromEntries(packages),languageSha256:createHash('sha256').update(data).digest('hex'),offline:true},null,2));
console.log(`Prepared offline OCR runtime (${packages.size} packages); no runtime downloads required.`);
