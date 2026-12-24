import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {_electron,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';
const output=resolve('.test-results/v22-native-zoom');await mkdir(output,{recursive:true});
const app=createApp({assetsDir:resolve('dist')});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));let desktop;
try {
 const env={...process.env,MALAR_LAYOUT_TEST_PROFILE:resolve(output,'profile-'+randomUUID()),MALAR_LAYOUT_TEST_URL:`http://127.0.0.1:${app.server.address().port}`};delete env.ELECTRON_RUN_AS_NODE;
 desktop=await _electron.launch({executablePath:resolve('.build-cache/electron-layout-test/electron.exe'),args:[resolve('tests/electron-layout-harness.cjs')],env,timeout:20000});const page=await desktop.firstWindow();page.setDefaultTimeout(15000);await page.getByLabel('Email address',{exact:true}).fill('owner@plateora.local');await page.getByLabel('Password',{exact:true}).fill('Plateora123!');await page.getByRole('button',{name:'Sign in',exact:true}).click();const results=[];
 for(const factor of [.5,.75,1,1.25,1.5,1.75,2,2.5,1]){
  await desktop.evaluate(({BrowserWindow},factor)=>BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(factor),factor);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  for(const compact of [true,false]){
   const button=page.locator('.sidebar .sidebar-header-toggle'),expanded=await button.getAttribute('aria-expanded');if((expanded==='true')===compact)await button.click();
   for(const view of ['Point of sale','Settings']){
    const opener=page.getByRole('button',{name:'Open navigation',exact:true});if(page.viewportSize()?.width<=760&&await opener.isVisible())await opener.click();await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:view,exact:true}).click();
    const metrics=await page.evaluate(()=>({width:innerWidth,height:innerHeight,document:document.documentElement.scrollWidth,main:document.querySelector('.main-content').clientWidth,mainScroll:document.querySelector('.main-content').scrollWidth}));assert.ok(metrics.document<=metrics.width+2&&metrics.mainScroll<=metrics.main+2,JSON.stringify({factor,compact,view,metrics}));results.push({factor,compact,view,...metrics});
   }
  }
  await page.screenshot({path:resolve(output,`zoom-${factor}.png`)});
 }
 await writeFile(resolve(output,'verification.json'),JSON.stringify({ok:true,actualElectronZoom:true,results},null,2));console.log('PASS '+results.length+' actual Electron zoom/layout checks');
}finally{if(desktop)await desktop.close();await app.close();}
