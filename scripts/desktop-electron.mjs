import { mkdir, copyFile, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { downloadArtifact } from '@electron/get';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
const cacheRoot=join(root,'.build-cache','electron');
const tempDirectory=join(root,'.build-cache','temp');
await mkdir(cacheRoot,{recursive:true});
await mkdir(tempDirectory,{recursive:true});
// Keep temporary downloads and their verified cache on the same volume.
const archive=await downloadArtifact({version:pkg.devDependencies.electron,
  platform:'win32',arch:'x64',artifactName:'electron',cacheRoot,tempDirectory});
const destination=join(cacheRoot,`electron-v${pkg.devDependencies.electron}-win32-x64.zip`);
if(archive!==destination)await copyFile(archive,destination);
console.log(`Verified Electron distribution: ${destination}`);
