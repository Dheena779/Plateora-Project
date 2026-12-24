import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {chromium,expect} from '@playwright/test';
import {createApp} from '../../server/app.mjs';
import {createWebEntry} from '../../server/web-entry.mjs';
import {resolveWebTarget} from '../../scripts/web-target.mjs';
const app=createApp({seed:false,assetsDir:resolve('dist'),platformEnv:{MALAR_PLATFORM_EMAIL:'shared-master@qa.test',MALAR_PLATFORM_PASSWORD:'SharedMaster123!'}});
await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const central=`http://127.0.0.1:${app.server.address().port}`;
const entry=createWebEntry({resolveTarget:()=>resolveWebTarget({
  env: {MALAR_WEB_ORIGIN: central},
})});await new Promise(r=>entry.listen(0,'127.0.0.1',r));const start=`http://127.0.0.1:${entry.address().port}`;
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true}),a=await browser.newContext(),b=await browser.newContext(),mobile=await browser.newContext({viewport:{width:390,height:844}}),admin=await a.newPage(),web=await b.newPage(),phone=await mobile.newPage(),errors=[],checks=[],output=resolve('.test-results/v27-browser');await mkdir(output,{recursive:true});
for(const page of [admin,web,phone]){page.setDefaultTimeout(12000);page.on('pageerror',e=>errors.push(e.message));}
async function signIn(page,url,username,password){await page.goto(url);await page.getByLabel('Username',{exact:true}).fill(username);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();}
async function write(page,path,body,method='POST'){const session=await(await page.request.get(central+'/api/session')).json();const response=await page.request.fetch(central+path,{method,headers:{'X-CSRF-Token':session.csrfToken},data:body});assert.equal(response.status(),200,await response.text());return response.json();}
async function attendance(page){const opener=page.getByRole('button',{name:'Open navigation',exact:true});if(await opener.isVisible())await opener.click();await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'My attendance',exact:true}).click();await expect(page.getByRole('heading',{name:'My attendance',exact:true})).toBeVisible();}
try{
 await signIn(admin,central,'shared-master','SharedMaster123!');await signIn(web,start,'shared-master','SharedMaster123!');await expect(web.getByRole('heading',{name:'Master admin dashboard',exact:true})).toBeVisible();assert.equal(new URL(web.url()).origin,central);checks.push('Web entry opens the existing server without creating a second account database');

 const created=await write(admin,'/api/platform/restaurants',{businessName:'Shared Restaurant',ownerName:'Shared Owner',ownerUsername:'shared.owner',ownerEmail:'',initialPassword:'SharedOwner123!',outletName:'Shared Main',outletCode:'SHARED-QA',license:{plan:'Growth',status:'active',validUntil:'2099-12-31'}}),restaurant=created.restaurant;
 await expect(web.getByRole('button',{name:'Shared Restaurant',exact:true}).first()).toBeVisible();checks.push('Restaurant created in one admin session appears live in a separate web session');
 await write(web,'/api/logout',{});await signIn(web,start,'shared.owner','SharedOwner123!');await expect(web.getByRole('heading',{name:'Change your initial password',exact:true})).toBeVisible();await web.getByLabel('Current password',{exact:true}).fill('SharedOwner123!');await web.getByLabel('New password',{exact:true}).fill('OwnerChosen456!');await web.getByLabel('Confirm new password',{exact:true}).fill('OwnerChosen456!');await web.getByRole('button',{name:'Save password',exact:true}).click();await expect(web.getByRole('navigation',{name:'Main navigation'})).toBeAttached();
 const outlet=restaurant.outlets[0].id,employee=(await write(web,'/api/staff',{commandId:randomUUID(),outletId:outlet,name:'Shared Chef',username:'shared.chef',email:'',password:'SharedChef123!',role:'chef',outletIds:[outlet],employeeSetup:{mode:'new',department:'Kitchen',jobTitle:'Chef'}})).user;checks.push('The same centrally created owner signs in through the web entry and creates a shared employee identity');
 await write(web,'/api/logout',{});await signIn(web,central,'shared.chef','SharedChef123!');await signIn(phone,start,'shared.chef','SharedChef123!');await attendance(web);await attendance(phone);
 const accepted=phone.waitForResponse(r=>r.url().endsWith('/api/team/me/attendance')&&r.request().method()==='POST');await phone.getByRole('button',{name:'Clock in',exact:true}).click();assert.equal((await accepted).status(),200);await expect(web.getByRole('button',{name:'Clock out',exact:true})).toBeEnabled();assert.equal(app.db.prepare('SELECT COUNT(*) n FROM attendance WHERE employee_id=?').get(employee.employeeLinks[0].employeeId).n,1);checks.push('Mobile-sized online clock-in appears on the other online client without a second clock-in');
 await phone.screenshot({path:resolve(output,'mobile-clock-in.png')});await web.screenshot({path:resolve(output,'desktop-clock-in.png')});assert.deepEqual(errors,[]);await writeFile(resolve(output,'verification.json'),JSON.stringify({ok:true,checks,errors,sameBackendOnlineClients:true,offlineDesktopReplicaTested:false},null,2));console.log(JSON.stringify({ok:true,checks}));
}finally{await browser.close();await new Promise(r=>entry.close(r));await app.close();}
