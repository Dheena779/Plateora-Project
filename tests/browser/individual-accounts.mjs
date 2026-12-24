import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, realpath, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';

const project=resolve(process.env.MALAR_ROOT||resolve(dirname(fileURLToPath(import.meta.url)),'../..')),output=join(project,'.test-results','individual-accounts');
const { createApp } = await import(pathToFileURL(join(project,'server/app.mjs')));
const { chromium, expect } = await import(pathToFileURL(join(project,'node_modules/@playwright/test/index.mjs')));
await mkdir(output,{recursive:true});
const directory = await mkdtemp(join(tmpdir(),'plateora-individual-accounts-browser-'));
const app = createApp({dbPath:join(directory,'qa.sqlite'),assetsDir:join(project,'dist')});
let browser, ownerPage, currentPage, base, owner, outletId;
const checks=[],errors=[],responses=[],accounts=[];
const done=message=>{checks.push(message);console.log('PASS '+message);};
const success=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
async function api(path,{client=owner,body,method=body===undefined?'GET':'POST'}={}) {
  const headers={};if(client){headers.Cookie=client.cookie;headers['X-CSRF-Token']=client.csrfToken;}if(body!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});
  return {status:response.status,body:await response.json(),headers:response.headers};
}
async function login(email='owner@plateora.local',password='Plateora123!') {
  const response=await api('/api/login',{client:null,body:{email,password}});
  return {...success(response),cookie:response.headers.get('set-cookie').split(';')[0]};
}
const write=(path,body={},client=owner,method='POST')=>api(path,{client,method,body:{outletId,commandId:randomUUID(),...body}});
const nav=(p,name)=>p.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true});
async function navigate(p,name) {const opener=p.getByRole('button',{name:'Open navigation',exact:true});if(await opener.isVisible())await opener.click();await nav(p,name).click();}
function observe(p) {p.setDefaultTimeout(15000);p.on('pageerror',error=>errors.push(error.message));p.on('response',response=>{if(response.url().startsWith(base+'/api/')){responses.push({path:response.url().slice(base.length),status:response.status()});if(responses.length>25)responses.shift();}});}
async function loginUi(p,email,password) {await p.goto(base);await p.getByLabel('Username',{exact:true}).fill(email.split('@')[0]);await p.getByLabel('Password',{exact:true}).fill(password);await p.getByRole('button',{name:'Sign in',exact:true}).click();await expect(p.getByRole('navigation',{name:'Main navigation'})).toBeAttached();}
async function clock(p,action,label,employeeId) {const pending=p.waitForResponse(response=>response.url().endsWith('/api/team/me/attendance')&&response.request().method()==='POST');await p.getByRole('button',{name:label,exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());const body=await response.json();assert.equal(response.request().postDataJSON().action,action);assert.equal(body.attendance.employeeId,employeeId);await expect(p.getByText('Your attendance was updated.',{exact:true})).toBeVisible();if(action==='in')await expect(p.getByRole('button',{name:'Clock out',exact:true})).toBeEnabled();else await expect(p.getByText('Your shift is completed for today.',{exact:true})).toBeVisible();return body.attendance;}
async function overflow(p,label) {const size=await p.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));assert.ok(size.document<=size.viewport+1,`${label}: ${JSON.stringify(size)}`);}
try {
  const listening=once(app.server,'listening');app.server.listen(0,'127.0.0.1');await listening;base=`http://127.0.0.1:${app.server.address().port}`;
  owner=await login();outletId=owner.outlets[0].id;
  browser=await chromium.launch({executablePath:process.env.MALAR_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  ownerPage=await browser.newPage({viewport:{width:1440,height:1000}});currentPage=ownerPage;observe(ownerPage);await loginUi(ownerPage,'owner@plateora.local','Plateora123!');await navigate(ownerPage,'Staff Users');
  const password='IndividualQa123!';
  for(const role of ['cashier','chef','staff']) {
    const name=`QA UI ${role}`,email=`qa-ui-${role}@plateora.local`;
    await ownerPage.getByRole('button',{name:'Create user',exact:true}).click();const dialog=ownerPage.getByRole('dialog',{name:'Create staff login',exact:true});await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel('Create attendance profiles',{exact:true})).toBeChecked();
    await dialog.getByLabel('Full name',{exact:true}).fill(name);await dialog.getByLabel('Username',{exact:true}).fill(email.split('@')[0]);await dialog.getByLabel('Email address',{exact:true}).fill(email);await dialog.getByLabel('Password',{exact:true}).fill(password);await dialog.getByRole('combobox',{name:/^Role\b/}).selectOption(role);
    await expect(dialog.getByLabel('Employee department',{exact:true})).toHaveValue(role==='chef'?'Kitchen':role==='cashier'?'Service':'General');
    await expect(dialog.getByLabel('Employee job title',{exact:true})).toHaveValue(role);
    for(const outlet of owner.outlets) await dialog.getByRole('group',{name:'Outlet access',exact:true}).getByLabel(outlet.name,{exact:true}).setChecked(outlet.id===outletId);
    const saved=ownerPage.waitForResponse(response=>response.url().endsWith('/api/staff')&&response.request().method()==='POST');await dialog.getByRole('button',{name:'Save user rights',exact:true}).click();const response=await saved;assert.equal(response.status(),200,await response.text());const payload=await response.json(),user=payload.user;await expect(dialog).toHaveCount(0);
    const submitted=response.request().postDataJSON();assert.deepEqual(submitted.employeeSetup,{mode:'new',department:role==='chef'?'Kitchen':role==='cashier'?'Service':'General',jobTitle:role});
    assert.equal(user.role,role);assert.equal(user.employeeLinks.length,1);assert.deepEqual(user.permissions.attendance,{read:true,write:true});
    for(const module of role==='staff'?['billing','kitchen','inventory','reports','staff']:['staff','inventory'])assert.deepEqual(user.permissions[module],{read:false,write:false});
    const row=ownerPage.getByRole('row').filter({hasText:email});await expect(row).toContainText('1 linked');
    const client=await login(email,password),team=success(await api(`/api/team?outletId=${outletId}`,{client}));assert.equal(team.self.employee.id,user.employeeLinks[0].employeeId);assert.equal(team.self.employee.userId,user.id);accounts.push({name,email,password,user,client,employee:team.self.employee});
    done(`Owner creates ${role} through the real user form with role defaults and one distinct linked attendance profile`);
  }
  assert.equal(new Set(accounts.map(account=>account.employee.id)).size,3);
  for(const account of accounts) {
    const context=await browser.newContext({viewport:{width:1440,height:1000}}),p=await context.newPage();currentPage=p;observe(p);await loginUi(p,account.email,account.password);
    await expect(nav(p,'My attendance')).toHaveCount(1);await expect(nav(p,'Team & attendance')).toHaveCount(0);await expect(nav(p,'Staff Users')).toHaveCount(0);
    if(account.user.role==='staff'){await expect(nav(p,'Point of sale')).toHaveCount(0);await expect(nav(p,'Kitchen display')).toHaveCount(0);}
    await navigate(p,'My attendance');await expect(p.getByRole('heading',{name:'My attendance',exact:true})).toBeVisible();await expect(p.getByRole('heading',{name:'Today’s attendance',exact:true}).locator('..')).toContainText(account.name);
    for(const other of accounts.filter(other=>other!==account))assert.ok(!(await p.locator('main').innerText()).includes(other.name));
    await expect(p.getByRole('button',{name:'Clock in',exact:true})).toBeEnabled();const entered=await clock(p,'in','Clock in',account.employee.id);const exited=await clock(p,'out','Clock out',account.employee.id);assert.equal(entered.id,exited.id);assert.ok(exited.clockOut);
    assert.equal((await write('/api/team/attendance',{action:'in',employeeId:accounts.find(other=>other!==account).employee.id},account.client)).status,403);
    await context.close();done(`${account.user.role} signs in using its own credentials and clocks only its own linked employee`);
  }
  const staff=accounts.find(account=>account.user.role==='staff'),chef=accounts.find(account=>account.user.role==='chef');
  const task=success(await write('/api/tasks',{title:'QA assigned cleaning task',description:'Only this staff member can advance it',kind:'task',department:'General',assigneeId:staff.employee.id})).task;
  const privateTask=success(await write('/api/tasks',{title:'QA private chef task',kind:'task',department:'Kitchen',assigneeId:chef.employee.id})).task;
  const context=await browser.newContext({viewport:{width:1440,height:1000}}),staffPage=await context.newPage();currentPage=staffPage;observe(staffPage);await loginUi(staffPage,staff.email,staff.password);await navigate(staffPage,'Tasks & issues');
  await expect(staffPage.getByRole('heading',{name:'Tickets & routines',exact:true})).toBeVisible();
  const assigned = staffPage.getByRole('button',{name:task.title,exact:true});
  await expect(assigned).toBeVisible();
  await expect(staffPage.getByRole('button',{name:privateTask.title,exact:true})).toHaveCount(0);
  await expect(staffPage.getByRole('button',{name:'Instant ticket',exact:true})).toHaveCount(0);
  await assigned.click();
  const ticket = staffPage.getByRole('dialog',{name:task.title,exact:true});
  await expect(ticket.getByRole('button',{name:'Edit details',exact:true})).toHaveCount(0);
  const isTicketStatus = response => response.url().endsWith(`/api/tasks/workspace/tasks/${task.id}/status`) && response.request().method()==='POST';
  for(const [label,status] of [['Start work','in_progress'],['Mark completed','done']]) {
    const pending = staffPage.waitForResponse(isTicketStatus);
    await ticket.getByRole('button',{name:label,exact:true}).click();
    const response = await pending;
    assert.equal(response.status(),200,await response.text());
    assert.equal((await response.json()).task.status,status);
  }
  await expect(ticket.getByRole('button',{name:'Review & close ticket',exact:true})).toHaveCount(0);
  await ticket.getByRole('button',{name:'Close dialog',exact:true}).click();
  assert.equal((await write(`/api/tasks/${privateTask.id}`,{status:'in_progress'},staff.client,'PATCH')).status,403);
  done('General staff can advance its own ticket but cannot create, edit, reassign or review tickets');
  for(const width of [1440,390]) for(const [theme,label] of [['white','White'],['current','Current'],['blue-white','Blue & White'],['dark','Dark']]) {
    await staffPage.setViewportSize({width,height:width===390?844:1000});
    await staffPage.getByRole('combobox',{name:'Choose application theme',exact:true}).click();
    await staffPage.getByRole('option',{name:label,exact:true}).click();
    await overflow(staffPage,`staff tasks ${theme}/${width}`);
    await expect(assigned).toBeVisible();
  }
  await navigate(ownerPage,'Tasks & issues');
  await expect(ownerPage.getByRole('button',{name:'Instant ticket',exact:true})).toBeVisible();
  await ownerPage.getByRole('button',{name:task.title,exact:true}).click();
  const review = ownerPage.getByRole('dialog',{name:task.title,exact:true});
  const verifying = ownerPage.waitForResponse(isTicketStatus);
  await review.getByRole('button',{name:'Review & close ticket',exact:true}).click();
  assert.equal((await verifying).status(),200);
  await review.getByRole('button',{name:'Close dialog',exact:true}).click();
  assert.equal(app.db.prepare("SELECT COUNT(*) AS n FROM staff_activity_events WHERE action='task.completed' AND entity_id=? AND user_id=?").get(task.id,staff.user.id).n,1);
  await context.close();done('All four themes fit at desktop and mobile widths; owner verifies completion and staff activity credits exactly one task');
  currentPage=ownerPage;await navigate(ownerPage,'Staff Users');await ownerPage.getByRole('button',{name:'Create user',exact:true}).click();const inactive=ownerPage.getByRole('dialog',{name:'Create staff login',exact:true});await inactive.getByLabel('Full name',{exact:true}).fill('QA Inactive account');await inactive.getByLabel('Username',{exact:true}).fill('qa-inactive-ui');await inactive.getByLabel('Email address',{exact:true}).fill('qa-inactive-ui@plateora.local');await inactive.getByLabel('Password',{exact:true}).fill(password);await inactive.getByLabel('Account is active',{exact:true}).uncheck();
  const pending=ownerPage.waitForResponse(response=>response.url().endsWith('/api/staff')&&response.request().method()==='POST');await inactive.getByRole('button',{name:'Save user rights',exact:true}).click();const response=await pending;assert.equal(response.status(),200,await response.text());const user=(await response.json()).user;assert.equal(user.active,false);assert.deepEqual(user.employeeLinks,[]);await expect(inactive).toHaveCount(0);done('Creating an inactive login succeeds without attempting inactive attendance setup');
  assert.deepEqual(errors,[]);await writeFile(join(output,'verification.json'),JSON.stringify({ok:true,transport:'real HTTP + Chrome',checks,errors,scope:'temporary database only'},null,2));
} catch(error) {await currentPage?.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(output,'failure.json'),JSON.stringify({checks,error:error.message,errors,responses},null,2));throw error;}
finally {await browser?.close();await app.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-individual-accounts-browser-'));await rm(target,{recursive:true,force:true});}
