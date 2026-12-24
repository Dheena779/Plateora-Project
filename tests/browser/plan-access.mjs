import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';
import {call,login,ok} from '../account-setup-fixture.mjs';

const app=createApp({seed:false,assetsDir:resolve('dist'),platformEnv:{MALAR_PLATFORM_EMAIL:'plans-admin@qa.test',MALAR_PLATFORM_PASSWORD:'MasterPlans123!'}});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${app.server.address().port}`,output=resolve('.test-results/v21-browser');await mkdir(output,{recursive:true});
const master=await login(base,'plans-admin@qa.test','MasterPlans123!');
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
const checks=[],errors=[];let page;
const pass=text=>{checks.push(text);console.log('PASS '+text);};
const nav=name=>page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true});
async function open(username){await page.goto(base);await page.getByLabel('Username',{exact:true}).fill(username);await page.getByLabel('Password',{exact:true}).fill('OwnerChosen456!');await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(nav('Point of sale')).toBeVisible();}
try {
  for(const plan of ['Core','Growth','Scale']) {
    const restaurant=ok(await call(base,'/api/platform/restaurants',{businessName:plan+' QA',ownerName:plan+' Owner',ownerEmail:plan.toLowerCase()+'@plans.test',initialPassword:'OwnerInitial123!',outletName:plan+' Main',outletCode:plan.toUpperCase(),license:{plan,status:'active',validUntil:'2099-12-31'}},master)).restaurant;
    let owner=await login(base,restaurant.owners[0].email,'OwnerInitial123!');ok(await call(base,'/api/me/password',{currentPassword:'OwnerInitial123!',newPassword:'OwnerChosen456!'},owner));owner=await login(base,owner.user.email,'OwnerChosen456!');
    const outletId=restaurant.outlets[0].id;
    if(plan==='Scale')ok(await call(base,'/api/outlets',{name:'Scale Second',code:'SCALE-SECOND',commandId:crypto.randomUUID()},owner));
    const context=await browser.newContext({viewport:{width:1440,height:950},reducedMotion:'reduce'});page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(15000);await open(owner.user.username);
    for(const name of ['Inventory','Purchases','Finance','Team & attendance','Tasks & issues','Online orders']) {
      await expect(nav(name)).toBeVisible();if(plan==='Core')await expect(nav(name).locator('.owner-nav-lock')).toHaveCount(1);else await expect(nav(name).locator('.owner-nav-lock')).toHaveCount(0);
    }
    await expect(nav('Head office')).toBeVisible();await expect(nav('Head office').locator('.owner-nav-lock')).toHaveCount(plan==='Scale'?0:1);
    await nav('Dashboard').click();await expect(page.getByRole('heading',{name:plan==='Core'?'Restaurant dashboard':'Business overview',exact:true})).toBeVisible();await expect(page.getByRole('tablist',{name:'Basic reports'})).toHaveCount(0);
    if(plan==='Core'){await nav('Inventory').click();await expect(page.getByRole('heading',{name:'Growth plan feature',exact:true})).toBeVisible();const blocked=await call(base,'/api/inventory?outletId='+outletId,undefined,owner);assert.equal(blocked.status,403);}
    await nav('Features & licence').click();await expect(page.getByRole('heading',{name:'Features & licence access',exact:true})).toBeVisible();await expect(page.locator('.wx-feature-card')).toHaveCount(18);
    await nav('Reports & tax').click();
    if(plan==='Core') {
      await expect(page.getByRole('heading',{name:'Sales & GST reports'})).toBeVisible();await page.getByRole('tab',{name:'GST tracking'}).click();await page.getByRole('button',{name:'Choose date range',exact:true}).click();const calendar=page.getByRole('dialog',{name:'Select reporting dates'});await expect(calendar.getByLabel('Start date',{exact:true})).toBeVisible();await expect(calendar.getByLabel('End date',{exact:true})).toBeVisible();await calendar.getByRole('button',{name:'Cancel',exact:true}).click();await expect(page.getByRole('button',{name:'Export GST data'})).toHaveCount(0);
    }else{
      await expect(page.getByRole('heading',{name:'Reports & tax'})).toBeVisible();
      const options=page.getByLabel('Analytics outlet').getByRole('option',{name:'All authorized outlets'});await expect(options).toHaveCount(plan==='Scale'?1:0);
    }
    await nav('Staff Users').click();await page.getByRole('button',{name:'Create user',exact:true}).click();
    const inventory=page.getByLabel('Inventory read permission');if(plan==='Core')await expect(inventory).toBeDisabled();else await expect(inventory).toBeEnabled();
    await expect(page.getByLabel('Create attendance profiles')).toHaveCount(plan==='Core'?0:1);
    await page.getByRole('button',{name:'Cancel',exact:true}).click();await nav('Settings').click();await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Licence & outlets',exact:true}).click();await expect(page.getByRole('heading',{name:'Your licence plan · '+plan})).toBeVisible();await expect(page.getByRole('button',{name:'Add an outlet',exact:true})).toHaveCount(plan==='Scale'?1:0);
    for(const theme of ['white','current','blue-white','dark'])for(const width of [1440,939]){
      await page.setViewportSize({width,height:950});await page.getByRole('combobox',{name:'Choose application theme'}).click();await page.getByRole('option',{name:({'white':'White','current':'Current','blue-white':'Blue & White','dark':'Dark'})[theme],exact:true}).click();
      await expect(page.getByRole('heading',{name:'Your licence plan · '+plan})).toBeVisible();const layout=await page.evaluate(()=>({inner:innerWidth,scroll:document.documentElement.scrollWidth,offenders:[...document.querySelectorAll('body *')].map(e=>({tag:e.tagName,cls:e.className,right:e.getBoundingClientRect().right,width:e.getBoundingClientRect().width})).filter(e=>e.right>innerWidth+2).slice(0,25)}));if(layout.scroll>layout.inner+2)console.log(JSON.stringify(layout));assert.ok(layout.scroll<=layout.inner+2,'Page overflow '+plan+' '+theme+' '+width);
      await page.screenshot({path:resolve(output,`${plan}-${theme}-${width}.png`)});
    }
    for(const width of [390,939])for(const view of ['Dashboard','Features & licence','Reports & tax']){
      await page.setViewportSize({width,height:850});const opener=page.getByRole('button',{name:'Open navigation',exact:true});if(await opener.isVisible())await opener.click();await nav(view).click();
      await expect(page.getByRole('heading',{name:view==='Dashboard'?(plan==='Core'?'Restaurant dashboard':'Business overview'):view==='Features & licence'?'Features & licence access':plan==='Core'?'Sales & GST reports':'Reports & tax',exact:true})).toBeVisible();
      const fit=await page.evaluate(()=>{const main=document.querySelector('.main-content');return {viewport:innerWidth,document:document.documentElement.scrollWidth,width:main.clientWidth,scroll:main.scrollWidth,left:main.getBoundingClientRect().left};});assert.ok(fit.document<=fit.viewport+2&&fit.scroll<=fit.width+2&&fit.left>=-1,JSON.stringify({plan,view,...fit}));
      await page.screenshot({path:resolve(output,`${plan}-${view.split(' ')[0]}-${width}.png`)});
    }
    pass(plan+' distinct dashboard/report pages, visible feature access, staff controls and responsive themes');
    if(plan==='Scale'){
      await page.setViewportSize({width:1440,height:950});await nav('Reports & tax').click();await page.getByLabel('Analytics outlet').selectOption('all');
      ok(await call(base,`/api/platform/restaurants/${restaurant.id}/license`,{license:{plan:'Growth'}},master,'PATCH'));
      await expect(nav('Head office').locator('.owner-nav-lock')).toHaveCount(1,{timeout:20000});await expect(page.getByLabel('Analytics outlet')).toHaveValue(outletId);await expect(page.getByRole('button',{name:'Add an outlet',exact:true})).toHaveCount(0);
      pass('Live downgrade clearly locks Scale modules and resets consolidated report scope');
    }
    await context.close();
  }
  assert.deepEqual(errors,[]);await writeFile(resolve(output,'verification.json'),JSON.stringify({checks,pageErrors:errors},null,2));
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:resolve(output,'failure.png'),fullPage:true});await writeFile(resolve(output,'failure.json'),JSON.stringify({message:error.message,checks,errors},null,2));throw error;}
finally{await browser.close();await app.close();}
