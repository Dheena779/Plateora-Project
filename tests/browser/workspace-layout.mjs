import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';

const output=resolve('.test-results/v22-browser');await mkdir(output,{recursive:true});
const app=createApp({assetsDir:resolve('dist'),platformEnv:{MALAR_PLATFORM_EMAIL:'layout-admin@qa.test',MALAR_PLATFORM_PASSWORD:'LayoutMaster123!'}});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${app.server.address().port}`;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}),checks=[],errors=[];let page;
const pass=text=>{checks.push(text);console.log('PASS '+text);};
async function login(email,password){await page.goto(base);await page.getByLabel('Email address',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();}
async function navigate(name,master=false){if(await page.getByRole('button',{name:'Open navigation',exact:true}).isVisible())await page.getByRole('button',{name:'Open navigation',exact:true}).click();await page.getByRole('navigation',{name:master?'Master navigation':'Main navigation'}).getByRole('button',{name,exact:true}).click();if(page.viewportSize().width<=760)await expect.poll(async()=>{const box=await page.locator(master?'#master-navigation':'#restaurant-navigation').boundingBox();return box.x+box.width;}).toBeLessThanOrEqual(1);}
async function chooseSettings(label){const picker=page.getByRole('combobox',{name:'Choose settings section',exact:true});if(await picker.isVisible()){await picker.click();await page.getByRole('option',{name:label,exact:true}).click();}else await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:label,exact:true}).click();}
async function fits(label){const data=await page.evaluate(()=>{const main=document.querySelector('.main-content,.master-main');return {inner:innerWidth,body:document.documentElement.scrollWidth,mainWidth:main?.clientWidth,mainScroll:main?.scrollWidth,documentY:document.documentElement.scrollHeight,viewportY:innerHeight,offenders:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+2&&!e.closest('[hidden],aside,[aria-hidden="true"],.op-table-wrap,.business-table-wrap,.admin-table-wrap,.platform-table-wrap,.category-tabs,.styled-select-menu')).slice(0,12).map(e=>({tag:e.tagName,cls:e.className,right:e.getBoundingClientRect().right}))};});assert.ok(data.body<=data.inner+2,label+' page overflow '+JSON.stringify(data));assert.ok(data.mainScroll<=data.mainWidth+2,label+' content overflow '+JSON.stringify(data));assert.ok(data.documentY<=data.viewportY+2,label+' outer vertical overflow '+JSON.stringify(data));}
try{
  const context=await browser.newContext({viewport:{width:1440,height:950},acceptDownloads:true});page=await context.newPage();page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));await login('owner@plateora.local','Plateora123!');await expect(page.getByRole('heading',{name:'Point of sale',exact:true})).toBeVisible();
  const initial=await page.locator('.workspace').boundingBox();await page.locator('.topbar').getByRole('button',{name:'Close navigation',exact:true}).click();await expect(page.locator('.app-shell')).toHaveClass(/sidebar-compact/);await expect(page.locator('#restaurant-navigation')).toHaveAttribute('aria-hidden','false');await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Point of sale',exact:true})).toBeVisible();const expanded=await page.locator('.workspace').boundingBox();assert.ok(expanded.width>initial.width+120);await page.reload();await expect(page.getByRole('button',{name:'Open navigation',exact:true})).toBeVisible();await page.getByRole('button',{name:'Open navigation',exact:true}).click();await expect(page.locator('#restaurant-navigation')).toHaveAttribute('aria-hidden','false');pass('Desktop hamburger keeps a fixed logo/icon rail when collapsed, expands labels and remembers the choice after reload');
  for(let i=0;i<6;i++)await page.locator('.menu-card:not([disabled])').nth(i).click();await expect(page.locator('.order-line')).toHaveCount(6);
  await navigate('Settings');await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();const sections=page.getByRole('navigation',{name:'Settings sections'});
  await page.getByLabel('Restaurant display name',{exact:true}).fill('Retained unsaved restaurant name');await chooseSettings('Payments');await chooseSettings('Restaurant');await expect(page.getByLabel('Restaurant display name',{exact:true})).toHaveValue('Retained unsaved restaurant name');await page.getByLabel('Restaurant display name',{exact:true}).fill('Layout QA Restaurant');await page.getByRole('button',{name:'Save restaurant details',exact:true}).click();await expect(page.locator('.toast')).toContainText('Restaurant details saved');pass('Settings categories retain unsaved edits and restaurant details still save correctly');
  for(const label of ['Restaurant','Service & GST','Payments','Bill controls','Licence & outlets','Backups & data','Account & security','Delivery tools']){await chooseSettings(label);await expect(page.locator('.settings-section:not([hidden])')).toHaveCount(1);await fits('Settings '+label);}
  await chooseSettings('Backups & data');const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download restaurant data',exact:true}).click();assert.match((await download).suggestedFilename(),/Plateora-restaurant/);pass('All eight Settings categories display separately and restaurant data downloads remain available');
  for(const width of [1440,1366,1024,939,768,683,390,360,320]){
    await page.setViewportSize({width,height:width===683?384:width===1366?768:width<600?844:900});
    for(const theme of ['white','current','blue-white','dark']){
      await page.getByRole('combobox',{name:'Choose application theme'}).click();await page.getByRole('option',{name:({'white':'White','current':'Current','blue-white':'Blue & White','dark':'Dark'})[theme],exact:true}).click();
      await chooseSettings('Restaurant');await fits('Restaurant '+theme+' '+width);await expect(page.getByRole('button',{name:'Save restaurant details'})).toBeVisible();
      await chooseSettings('Payments');await fits('Payments '+theme+' '+width);
      await page.screenshot({path:resolve(output,`settings-${theme}-${width}.png`)});
    }
    await navigate('Point of sale');await fits('POS '+width);await expect(page.locator('.order-line')).toHaveCount(6);await page.locator('.order-line').last().scrollIntoViewIfNeeded();await expect(page.locator('.order-line').last()).toBeInViewport();await page.locator('.send-order').scrollIntoViewIfNeeded();await expect(page.locator('.send-order')).toBeInViewport();await page.screenshot({path:resolve(output,`pos-${width}.png`)});
    if(width<=1100){await page.getByRole('button',{name:'Open navigation',exact:true}).click();await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeVisible();await page.keyboard.press('Escape');await expect(page.locator('#restaurant-navigation')).toHaveAttribute('aria-hidden',width<=760?'true':'false');if(width>760)await expect(page.locator('.app-shell')).toHaveClass(/sidebar-compact/);}
    await navigate('Settings');
  }
  pass('Six-item POS cart, checkout and Settings fit nine viewport widths in four themes; tablet/mobile drawer closes after navigation and Escape');
  for(const factor of [.5,.75,1,1.25,1.5,2,2.5]){
    await page.setViewportSize({width:Math.round(1440/factor),height:Math.round(900/factor)});
    for(const view of ['Point of sale','Settings']){await navigate(view);await fits('Effective zoom '+factor+' '+view);}
  }
  pass('Layouts reflow at effective CSS viewport sizes for 50–250% zoom without outer horizontal or vertical scrolling');
  await page.setViewportSize({width:1440,height:950});await navigate('Point of sale');await page.locator('.sidebar .sidebar-header-toggle').click();
  await expect(page.locator('.app-shell')).toHaveClass(/sidebar-compact/);await expect(page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Kitchen display',exact:true})).toBeVisible();await fits('Fixed compact icon rail');await page.screenshot({path:resolve(output,'compact-icon-rail.png')});
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Settings',exact:true}).click();await expect(page.getByRole('heading',{name:'Settings',exact:true})).toBeVisible();await expect(page.locator('.app-shell')).toHaveClass(/sidebar-compact/);
  pass('Collapsed sidebar icons remain clickable and keep the logo visible while changing pages');

  await context.close();const adminContext=await browser.newContext({viewport:{width:1440,height:950}});page=await adminContext.newPage();page.on('pageerror',e=>errors.push(e.message));await login('layout-admin@qa.test','LayoutMaster123!');await expect(page.getByRole('heading',{name:'Master admin dashboard'})).toBeVisible();await page.locator('.master-topbar').getByRole('button',{name:'Close navigation'}).click();await expect(page.locator('.master-layout')).toHaveClass(/sidebar-compact/);await expect(page.locator('#master-navigation')).toHaveAttribute('aria-hidden','false');await page.getByRole('button',{name:'Open navigation'}).click();
  for(const width of [1440,939,390,320]){await page.setViewportSize({width,height:900});await navigate('Restaurants',true);await fits('Master '+width);await page.screenshot({path:resolve(output,`master-${width}.png`)});}
  pass('Master console uses the same sidebar toggle and fits desktop, tablet and mobile widths');
  assert.deepEqual(errors,[]);await writeFile(resolve(output,'verification.json'),JSON.stringify({checks,pageErrors:errors},null,2));await adminContext.close();
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:resolve(output,'failure.png'),fullPage:true});await writeFile(resolve(output,'failure.json'),JSON.stringify({message:error.message,checks,errors},null,2));throw error;}
finally{await browser.close();await app.close();}
