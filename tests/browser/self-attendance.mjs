import assert from 'node:assert/strict';
import {once} from 'node:events';
import {randomUUID} from 'node:crypto';
import {mkdtemp,realpath,rm,mkdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname,basename} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';

// Run after npm run build; requires local Chrome or MALAR_CHROME. All users, salary values and
// attendance entries below belong only to a guarded temporary test database.
const project=resolve(process.env.MALAR_ROOT||resolve(dirname(fileURLToPath(import.meta.url)),'../..')),output=join(project,'.test-results','self-attendance');
const {createApp}=await import(pathToFileURL(join(project,'server/app.mjs')));
const {MODULES}=await import(pathToFileURL(join(project,'server/v02-schema.mjs')));
const {chromium,expect}=await import(pathToFileURL(join(project,'node_modules/@playwright/test/index.mjs')));
await mkdir(output,{recursive:true});const directory=await mkdtemp(join(tmpdir(),'plateora-attendance-browser-'));
const app=createApp({dbPath:join(directory,'qa.sqlite'),assetsDir:join(project,'dist')});
let browser,ownerPage,chefPage,base,owner,outletId,otherOutletId;const checks=[],errors=[],responses=[];
const done=message=>{checks.push(message);console.log('PASS '+message);};
const success=response=>{assert.equal(response.status,200,JSON.stringify(response.body));return response.body;};
const localDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
const today=()=>localDay(Date.now()),yesterday=()=>localDay(Date.now()-86400000);
async function api(path,{client=owner,body,method=body===undefined?'GET':'POST'}={}){
  const headers={};if(client){headers.Cookie=client.cookie;headers['X-CSRF-Token']=client.csrfToken;}if(body!==undefined)headers['Content-Type']='application/json';
  const response=await fetch(base+path,{method,headers,body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,body:await response.json(),headers:response.headers};
}
async function login(email='owner@plateora.local',password='Plateora123!'){
  const response=await api('/api/login',{client:null,body:{email,password}}),session=success(response);return {...session,cookie:response.headers.get('set-cookie').split(';')[0]};
}
const getTeam=(client=owner,date=today(),outlet=outletId)=>api(`/api/team?outletId=${encodeURIComponent(outlet)}&date=${date}`,{client});
const write=(path,body={},client=owner,method='POST')=>api(path,{client,method,body:{outletId,commandId:randomUUID(),...body}});
const nav=(page,name)=>page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true});
async function teamUi(page){const opener=page.getByRole('button',{name:'Open navigation',exact:true});if(await opener.isVisible())await opener.click();const name=await nav(page,'Team & attendance').count()?'Team & attendance':'My attendance';await nav(page,name).click();}
const tab=(page,name)=>page.getByRole('group',{name:'Workspace sections'}).getByRole('button',{name:new RegExp(`^${name}(?:\\s*\\d+)?$`)});
function observe(page){page.on('pageerror',error=>errors.push(error.message));page.on('response',response=>{if(response.url().startsWith(base+'/api/')){responses.push({path:response.url().slice(base.length),status:response.status()});if(responses.length>25)responses.shift();}});page.setDefaultTimeout(15000);}
async function loginUi(page,email,password){await page.goto(base);await page.getByLabel('Email address',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign in',exact:true}).click();await expect(page.getByRole('navigation',{name:'Main navigation'})).toBeAttached();}
async function overflow(page,label){const value=await page.evaluate(()=>({viewport:innerWidth,document:document.documentElement.scrollWidth}));assert.ok(value.document<=value.viewport+1,`${label}: ${JSON.stringify(value)}`);}
async function staffPrivate(page,others){
  await expect(page.getByRole('heading',{name:'My attendance',exact:true})).toBeVisible();
  await expect(nav(page,'My attendance')).toHaveCount(1);await expect(nav(page,'Team & attendance')).toHaveCount(0);
  for(const label of ['Add employee','Add shift','Edit employee','Approve','Reject'])await expect(page.getByRole('button',{name:label,exact:true})).toHaveCount(0);
  for(const label of ['Employees','Shifts','Leave requests'])await expect(tab(page,label)).toHaveCount(0);
  const text=await page.locator('main').innerText();assert.doesNotMatch(text,/monthly salary|salary records|employee directory/i);for(const other of others)assert.ok(!text.includes(other.name),'Another employee appeared in chef UI');
}
async function ownClock(page,action,label){
  const responsePromise=page.waitForResponse(response=>response.url().endsWith('/api/team/me/attendance')&&response.request().method()==='POST');
  await page.getByRole('button',{name:label,exact:true}).click();const response=await responsePromise;assert.equal(response.status(),200,`${action}: ${await response.text()}`);const body=await response.json();assert.equal(response.request().postDataJSON().action,action);return {entry:body.attendance,body:response.request().postDataJSON()};
}
async function manualClock(page,employee,action,label){
  const pending=page.waitForResponse(response=>response.url().endsWith('/api/team/attendance')&&response.request().method()==='POST');
  await page.getByRole('row').filter({hasText:employee.name}).getByRole('button',{name:label,exact:true}).click();const response=await pending;assert.equal(response.status(),200);const result=await response.json();assert.equal(result.attendance.employeeId,employee.id);assert.equal(response.request().postDataJSON().action,action);return result.attendance;
}
async function editEmployee(page,employee){await teamUi(page);await tab(page,'Employees').click();await page.getByRole('row').filter({hasText:employee.name}).getByRole('button',{name:'Edit',exact:true}).click();const dialog=page.getByRole('dialog');await expect(dialog).toBeVisible();return dialog;}
try{
  const ready=once(app.server,'listening');app.server.listen(0,'127.0.0.1');await ready;base=`http://127.0.0.1:${app.server.address().port}`;
  owner=await login();outletId=owner.outlets[0].id;otherOutletId=owner.outlets[1].id;
  const password='AttendanceQa123!',permissions=Object.fromEntries(MODULES.map(name=>[name,{read:name==='attendance',write:name==='attendance'}]));
  const createUser=async(name,email,role='chef')=>success(await write('/api/staff',{name,email,password,role,outletIds:[outletId],permissions})).user;
  const chef=await createUser('QA Prasanth Chef','qa-attendance-chef@plateora.local');
  const manager=await createUser('QA Attendance Manager','qa-attendance-manager@plateora.local','manager');
  const overnight=await createUser('QA Overnight Chef','qa-attendance-overnight@plateora.local');
  const employee=success(await write('/api/team/employees',{name:'QA Explicit Chef Payroll Record',department:'Kitchen',jobTitle:'Chef',monthlySalaryPaise:3212300,active:true})).employee;
  const other=success(await write('/api/team/employees',{name:'QA Other Private Employee',department:'Private QA Department',jobTitle:'Private QA Job',monthlySalaryPaise:7432100,active:true})).employee;
  const manualOwner=success(await write('/api/team/employees',{name:'QA Owner Manual Employee',department:'QA',jobTitle:'QA',monthlySalaryPaise:100,active:true})).employee;
  const manualManager=success(await write('/api/team/employees',{name:'QA Manager Manual Employee',department:'QA',jobTitle:'QA',monthlySalaryPaise:200,active:true})).employee;
  const foreign=success(await write('/api/team/employees',{outletId:otherOutletId,name:'QA Foreign Employee',department:'QA',jobTitle:'QA',monthlySalaryPaise:300,active:true})).employee;
  const leaveDay=localDay(Date.now()+7*86400000),privateLeave=success(await write('/api/team/leaves',{employeeId:other.id,from:leaveDay,to:leaveDay,reason:'Private QA leave reason'})).leave;
  const chefClient=await login('qa-attendance-chef@plateora.local',password),managerClient=await login('qa-attendance-manager@plateora.local',password);
  const unlinked=success(await getTeam(chefClient));assert.equal(unlinked.self.employee,null);assert.equal((await write('/api/team/me/attendance',{action:'in'},chefClient)).status,409);
  browser=await chromium.launch({executablePath:process.env.MALAR_CHROME||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  ownerPage=await browser.newPage({viewport:{width:1440,height:1000}});observe(ownerPage);await ownerPage.goto(base);await ownerPage.getByRole('button',{name:/Owner workspace/}).click();await teamUi(ownerPage);
  const chefContext=await browser.newContext({viewport:{width:1440,height:1000}});chefPage=await chefContext.newPage();observe(chefPage);await loginUi(chefPage,'qa-attendance-chef@plateora.local',password);await teamUi(chefPage);await staffPrivate(chefPage,[other,manualOwner,manualManager]);await expect(chefPage.getByRole('button',{name:'Clock in',exact:true})).toBeDisabled();
  const link=await editEmployee(ownerPage,employee);await link.getByLabel('Login account',{exact:true}).selectOption(chef.id);await link.getByRole('button',{name:'Save record',exact:true}).click();await expect(link).toHaveCount(0);
  const linked=success(await getTeam(chefClient));assert.equal(linked.self.employee.id,employee.id);assert.equal(linked.self.employee.monthlySalaryPaise,undefined);assert.equal(linked.capabilities.manageTeam,false);assert.equal(linked.capabilities.viewTeam,false);assert.equal(linked.capabilities.clockSelf,true);assert.equal(linked.capabilities.linkLogins,false);
  const serialized=JSON.stringify(linked);for(const secret of [other.name,other.id,'7432100','Private QA Department','Private QA Job',foreign.id,privateLeave.id,'Private QA leave reason'])assert.ok(!serialized.includes(secret),'Chef team payload contains another employee’s data');assert.equal(linked.summary?.monthlySalaryPaise,undefined);assert.ok(!linked.loginAccounts?.length);
  await chefPage.reload();await teamUi(chefPage);await expect(chefPage.getByRole('button',{name:'Clock in',exact:true})).toBeEnabled();done('Owner explicitly links a differently named employee to synthetic Prasanth Chef; no automatic name matching');

  for(const width of [1440,390])for(const theme of ['white','current','blue-white','dark']){
    for(const [page,label]of [[ownerPage,'owner'],[chefPage,'chef']]){await page.setViewportSize({width,height:width===390?844:1000});await page.getByLabel('Application theme',{exact:true}).selectOption(theme);await teamUi(page);await overflow(page,`${label}/${theme}/${width}`);}
    await staffPrivate(chefPage,[other,manualOwner,manualManager]);await expect(ownerPage.getByRole('button',{name:'Add employee',exact:true})).toBeVisible();done(`${theme} ${width}px: owner management and chef-only attendance fit`);
  }
  await chefPage.setViewportSize({width:1440,height:1000});await chefPage.getByLabel('Application theme',{exact:true}).selectOption('white');
  const entered=await ownClock(chefPage,'in','Clock in');assert.equal(entered.entry.employeeId,employee.id);assert.equal(entered.entry.date,today());
  assert.equal((await write(`/api/team/employees/${employee.id}`,{userId:null},owner,'PATCH')).status,409,'Cannot unlink an open punch');
  await chefPage.getByLabel('Attendance date',{exact:true}).fill(yesterday());await expect(chefPage.getByRole('button',{name:'Start break',exact:true})).toBeEnabled();const started=await ownClock(chefPage,'break-start','Start break');assert.equal(started.entry.id,entered.entry.id);assert.ok(started.entry.breakStartedAt);await expect(chefPage.getByRole('button',{name:'Clock out',exact:true})).toBeDisabled();
  const ended=await ownClock(chefPage,'break-end','End break');assert.equal(ended.entry.id,entered.entry.id);assert.equal(ended.entry.breakStartedAt,null);const exited=await ownClock(chefPage,'out','Clock out');assert.equal(exited.entry.id,entered.entry.id);assert.ok(exited.entry.clockOut);assert.equal(exited.entry.employeeId,employee.id);
  const retry=success(await api('/api/team/me/attendance',{client:chefClient,body:entered.body}));assert.equal(retry.attendance.id,entered.entry.id);const after=success(await getTeam(chefClient));assert.equal(after.self.todayAttendance.id,entered.entry.id);assert.ok(after.self.todayAttendance.clockOut);assert.equal(after.self.openAttendance,null);
  const past=success(await getTeam(chefClient,yesterday()));assert.ok(!past.self.attendance||past.self.attendance.length===0);await chefPage.getByLabel('Attendance date',{exact:true}).fill(today());await expect(chefPage.locator('.op-page')).toContainText(/clocked out|completed|clock out/i);done('Chef clocks only self through in/break/end/out while viewing another history date; retries do not duplicate attendance');

  for(const [path,body,method]of [
    ['/api/team/attendance',{employeeId:other.id,action:'in'},'POST'],
    ['/api/team/employees',{name:'Forbidden chef employee',department:'QA',jobTitle:'QA',monthlySalaryPaise:1},'POST'],
    [`/api/team/employees/${other.id}`,{name:'Forbidden change'},'PATCH'],
    ['/api/team/shifts',{name:'Forbidden chef shift',startTime:'09:00',endTime:'18:00'},'POST'],
    [`/api/team/leaves/${privateLeave.id}`,{status:'approved'},'PATCH'],
  ])assert.equal((await write(path,body,chefClient,method)).status,403,path);
  for(const key of ['employeeId','staffId','userId'])assert.equal((await write('/api/team/me/attendance',{action:'in',[key]:other.id},chefClient)).status,400,key);
  assert.equal((await getTeam(chefClient,today(),otherOutletId)).status,403);assert.equal((await write('/api/team/me/attendance',{outletId:otherOutletId,action:'in'},chefClient)).status,403);
  const ownerRecords=success(await getTeam());assert.ok(!ownerRecords.attendance.some(row=>row.employeeId===other.id||row.employeeId===foreign.id));done('Chef cannot submit another employee ID, administer employees/shifts or clock in another outlet');

  await ownerPage.setViewportSize({width:1440,height:1000});await teamUi(ownerPage);await tab(ownerPage,'Attendance').click();
  const manualIn=await manualClock(ownerPage,manualOwner,'in','Clock in'),manualOut=await manualClock(ownerPage,manualOwner,'out','Clock out');assert.equal(manualIn.id,manualOut.id);assert.ok(manualOut.clockOut);
  const managerContext=await browser.newContext({viewport:{width:1440,height:1000}}),managerPage=await managerContext.newPage();observe(managerPage);await loginUi(managerPage,'qa-attendance-manager@plateora.local',password);await teamUi(managerPage);await expect(managerPage.getByRole('button',{name:'Add employee',exact:true})).toBeVisible();
  const managerIn=await manualClock(managerPage,manualManager,'in','Clock in'),managerOut=await manualClock(managerPage,manualManager,'out','Clock out');assert.equal(managerIn.id,managerOut.id);assert.ok(managerOut.clockOut);assert.equal(success(await getTeam(managerClient)).capabilities.manageTeam,true);await managerContext.close();done('Owner and manager retain manual attendance UI for team employees');

  const nightEmployee=success(await write('/api/team/employees',{name:'QA Overnight Linked Record',department:'Kitchen',jobTitle:'Chef',monthlySalaryPaise:123,active:true,userId:overnight.id})).employee,nightClient=await login('qa-attendance-overnight@plateora.local',password);
  const nightIn=success(await write('/api/team/me/attendance',{action:'in'},nightClient)).attendance;
  // Synthetic overnight fixture: move only this temporary DB row to yesterday.
  const previousStart=`${yesterday()}T18:00:00.000Z`;app.db.prepare('UPDATE attendance SET date=?,clock_in=? WHERE id=?').run(yesterday(),previousStart,nightIn.id);
  const nightTeam=success(await getTeam(nightClient));assert.equal(nightTeam.self.todayAttendance,null);assert.equal(nightTeam.self.openAttendance.id,nightIn.id);
  const nightOut=success(await write('/api/team/me/attendance',{action:'out'},nightClient)).attendance;assert.equal(nightOut.id,nightIn.id);assert.equal(nightOut.date,yesterday());assert.ok(nightOut.clockOut);assert.equal(success(await getTeam(nightClient,yesterday())).self.attendance.id,nightIn.id);const nightFinal=success(await getTeam(nightClient));assert.equal(nightFinal.self.todayAttendance,null);assert.equal(nightFinal.self.openAttendance,null);done('Overnight self attendance closes the prior-day open punch without creating a new today row');

  success(await write(`/api/team/employees/${employee.id}`,{userId:null},owner,'PATCH'));assert.equal((await write('/api/team/me/attendance',{action:'in'},chefClient)).status,409);await chefPage.reload();await teamUi(chefPage);await expect(chefPage.getByRole('button',{name:'Clock in',exact:true})).toBeDisabled();await expect(chefPage.locator('.op-page')).toContainText(/link|owner/i);
  success(await write(`/api/team/employees/${employee.id}`,{userId:chef.id,active:false},owner,'PATCH'));assert.equal((await write('/api/team/me/attendance',{action:'in'},chefClient)).status,409);await chefPage.reload();await teamUi(chefPage);await expect(chefPage.locator('.op-page')).toContainText(/inactive/i);await expect(chefPage.locator('.op-self-actions button:not(:disabled)')).toHaveCount(0);done('Unlinked and inactive employee states clearly block self punches');
  assert.deepEqual(errors,[]);await writeFile(join(output,'verification.json'),JSON.stringify({ok:true,transport:'real HTTP + Chrome',checks,errors,scope:'synthetic temporary database only; no live Prasanth attendance writes'},null,2));
}catch(error){await chefPage?.screenshot({path:join(output,'failure.png'),fullPage:true}).catch(()=>{});await writeFile(join(output,'failure.json'),JSON.stringify({checks,error:error.message,errors,responses},null,2));throw error;}
finally{await browser?.close();await app.close();const target=await realpath(directory),parent=await realpath(tmpdir());assert.equal(dirname(target),parent);assert.ok(basename(target).startsWith('plateora-attendance-browser-'));await rm(target,{recursive:true,force:true});}
