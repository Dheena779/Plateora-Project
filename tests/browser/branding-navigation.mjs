import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';
const output=resolve('.test-results/v24-browser');await mkdir(output,{recursive:true});
const app=createApp({assetsDir:resolve('dist'),platformEnv:{MALAR_PLATFORM_EMAIL:'brand-admin@qa.test',MALAR_PLATFORM_PASSWORD:'BrandMaster123!'}});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}),checks=[],errors=[];let page;
try{
 for(const master of [false,true]){
  const context=await browser.newContext({viewport:{width:1440,height:950}});page=await context.newPage();page.on('pageerror',error=>errors.push(error.message));await page.goto(`http://127.0.0.1:${app.server.address().port}`);await expect(page.locator('.brand-word')).toHaveText('ALAR');await page.getByLabel('Email address',{exact:true}).fill(master?'brand-admin@qa.test':'owner@plateora.local');await page.getByLabel('Password',{exact:true}).fill(master?'BrandMaster123!':'Plateora123!');await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('heading',{name:master?'Master admin dashboard':'Point of sale',exact:true})).toBeVisible();
  for(const width of [1440,939,390])for(const theme of ['white','current','blue-white','dark']){
   await page.setViewportSize({width,height:900});await page.getByLabel('Application theme',{exact:true}).selectOption(theme);
   const open=page.getByRole('button',{name:'Open navigation',exact:true});if(await open.isVisible())await open.click();
   const sidebar=page.locator(master?'.master-sidebar':'.sidebar');await expect.poll(async()=>(await sidebar.boundingBox()).x).toBe(0);await expect(sidebar.locator('.brand-word')).toHaveText('ALAR');
   const {mark,word}=await sidebar.locator('.brand').evaluate(brand=>({mark:brand.querySelector('.brand-mark').getBoundingClientRect().toJSON(),word:brand.querySelector('.brand-word').getBoundingClientRect().toJSON()}));assert.ok(Math.abs(mark.y+mark.height/2-word.y-word.height/2)<1.5,'Wordmark vertical alignment');assert.ok(word.x-(mark.x+mark.width)>=4&&word.x-(mark.x+mark.width)<=6,'Wordmark spacing '+JSON.stringify({master,width,theme,mark,word}));
   const toggle=sidebar.getByRole('button',{name:'Close navigation',exact:true});await expect(toggle).toBeVisible();await expect(toggle.locator('.lucide-menu')).toBeVisible();await expect(sidebar.locator('.lucide-x')).toHaveCount(0);await expect(page.locator(master?'.master-topbar .sidebar-toggle':'.topbar .sidebar-toggle')).toHaveCount(0);
   await page.screenshot({path:resolve(output,`${master?'master':'restaurant'}-${theme}-${width}.png`)});await toggle.click();
   if(width>760){await expect(sidebar.getByRole('button',{name:'Open navigation',exact:true})).toBeVisible();await expect(sidebar.locator('.brand-mark')).toBeVisible();await expect(sidebar.locator('.brand-word')).toBeHidden();await sidebar.getByRole('button',{name:'Open navigation',exact:true}).click();}
   else{await expect(page.locator('.sidebar-launcher')).toBeVisible();await page.locator('.sidebar-launcher').click();}
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));checks.push({master,width,theme});
  }
  console.log(`PASS ${master?'Master':'Restaurant'} aligned M+ALAR wordmark and sidebar-only toggle in 12 theme/viewport combinations`);await context.close();
 }
 assert.deepEqual(errors,[]);await writeFile(resolve(output,'verification.json'),JSON.stringify({ok:true,checks,pageErrors:errors},null,2));
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:resolve(output,'failure.png'),fullPage:true});throw error;}
finally{await browser.close();await app.close();}
