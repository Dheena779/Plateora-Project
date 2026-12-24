import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';
const output=resolve('.test-results/v22-views');await mkdir(output,{recursive:true});
const app=createApp({assetsDir:resolve('dist')});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}),page=await browser.newPage({viewport:{width:1440,height:950}}),pending=new Set(),errors=[],checks=[];
page.on('pageerror',error=>errors.push(error.message));page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/')&&!r.url().includes('/api/events'))pending.add(r);});page.on('requestfinished',r=>pending.delete(r));page.on('requestfailed',r=>pending.delete(r));
try{
 await page.goto(`http://127.0.0.1:${app.server.address().port}`);await page.getByLabel('Email address',{exact:true}).fill('owner@plateora.local');await page.getByLabel('Password',{exact:true}).fill('Plateora123!');await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('heading',{name:'Point of sale',exact:true})).toBeVisible();
 const names=await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button').evaluateAll(buttons=>buttons.map(button=>button.getAttribute('aria-label')));
 for(const width of [1920,939,390]){
  await page.setViewportSize({width,height:width===939?533:950});
  for(const name of names){
   const open=page.getByRole('button',{name:'Open navigation',exact:true});if(await open.isVisible())await open.click();await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true}).click();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));await expect.poll(()=>pending.size,{timeout:15000}).toBe(0);await page.evaluate(()=>new Promise(r=>requestAnimationFrame(r)));
   const size=await page.evaluate(()=>{const main=document.querySelector('.main-content');return {viewport:innerWidth,document:document.documentElement.scrollWidth,mainWidth:main.clientWidth,mainScroll:main.scrollWidth,outerHeight:document.documentElement.scrollHeight,height:innerHeight};});assert.ok(size.document<=size.viewport+2&&size.mainScroll<=size.mainWidth+2&&size.outerHeight<=size.height+2,JSON.stringify({name,width,...size}));checks.push({name,width,...size});
  }
  console.log('PASS '+names.length+' restaurant pages fit '+width+'px');
 }
 assert.deepEqual(errors,[]);await writeFile(resolve(output,'verification.json'),JSON.stringify({ok:true,checks,pageErrors:errors},null,2));
}catch(error){await page.screenshot({path:resolve(output,'failure.png'),fullPage:true});await writeFile(resolve(output,'failure.json'),JSON.stringify({error:error.message,checks,errors},null,2));throw error;}
finally{await browser.close();await app.close();}
