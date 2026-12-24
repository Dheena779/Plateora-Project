// Development asset generation only; the generated PNG is checked in for Mac builds.
import {chromium} from '../../node_modules/@playwright/test/index.mjs';
import {readFile} from 'node:fs/promises';
import {dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const browser=await chromium.launch({executablePath:process.env.MALAR_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{const page=await browser.newPage({viewport:{width:1024,height:1024},deviceScaleFactor:1});await page.setContent('<style>body{margin:0;background:#ff7a00}svg{display:block}</style>'+await readFile(resolve(root,'branding/app-icon.svg'),'utf8'));await page.screenshot({path:resolve(root,'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png')});}finally{await browser.close();}
