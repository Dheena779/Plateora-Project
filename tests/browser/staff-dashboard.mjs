import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { mkdir } from 'node:fs/promises';
import { day, fixture, ok, denied } from '../service-fixture.mjs';

const clean = [];
const f = await fixture({after: fn => clean.push(fn)}, ':memory:', {assetsDir:resolve('dist')});
const output = resolve('.test-results/staff-dashboard');
await mkdir(output,{recursive:true});
const chef = await f.staff({name:'Kitchen dashboard chef',role:'chef'});
const cashier = await f.staff({name:'Counter dashboard cashier',role:'cashier',permissions:{
  reports:{read:true,write:true},expenses:{read:true,write:true},head_office:{read:true,write:true},
}});
const waiter = await f.staff({name:'Dining dashboard waiter',role:'waiter'});
const staff = await f.staff({name:'Daily operations staff',role:'staff'});
const manager = await f.staff({name:'Restaurant manager',role:'manager'});
const restrictedCashier = await f.staff({role:'cashier',permissions:{billing:{read:false,write:false}}});
const employee = await f.employee({name:chef.user.name,department:'Kitchen'});
ok(await f.link(employee.id,chef.user.id));
ok(await f.write('/api/tasks/workspace/tasks',{title:'Check opening prep',ticketType:'instant',assigneeIds:[employee.id]}));
ok(await f.write('/api/tasks/workspace/tasks',{title:'Private manager ticket',description:'Must not appear for the chef'}));
const dish = ok(await f.write('/api/menu',{name:'Dashboard kitchen meal',category:'Test',pricePaise:17500,preparationMode:'kitchen'})).item;
const bill = actor => f.write('/api/orders',{orderType:'takeaway',fulfillment:'kitchen',items:[{menuItemId:dish.id,quantity:1}]},actor).then(ok).then(result=>result.order);
const queued = await bill(f.owner);
const paid = await bill(cashier.session);
ok(await f.write(`/api/orders/${paid.id}/pay`,{method:'cash'},cashier.session));

for(const path of ['/api/reports','/api/analytics','/api/business-insights','/api/tax-report','/api/expenses','/api/head-office']) {
  denied(await f.get(path,cashier.session),403);
}
assert.equal(ok(await f.get('/api/bootstrap',cashier.session)).stats.todaySalesPaise,0);
assert.ok(ok(await f.get('/api/bootstrap',manager.session)).stats.todaySalesPaise>0);
const ownWork = ok(await f.get('/api/my-dashboard',cashier.session));
assert.equal(ownWork.counts['order.created'],1);
assert.equal(ownWork.counts['order.paid'],1);
assert.deepEqual(Object.keys(ownWork.recent[0]).sort(),['action','createdAt']);
denied(await f.get('/api/my-dashboard',chef.session,{outletId:f.otherOutletId}),403);

await new Promise(done=>f.app.server.listen(0,'127.0.0.1',done));
const base = `http://127.0.0.1:${f.app.server.address().port}`;
let browser;
try {
  browser = await chromium.launch({headless:true,executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const errors = [];
  const open = async (session, password='Attendance123!', width=1440, hour=9) => {
    const page = await browser.newPage({viewport:{width,height:900},reducedMotion:'reduce'});
    page.on('pageerror',error=>errors.push(error.message));
    await page.clock.setFixedTime(new Date(`${day(0)}T${String(hour).padStart(2,'0')}:00:00+05:30`));
    await page.goto(base);
    await page.getByLabel('Username',{exact:true}).fill(session.user.username);
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    await expect(page.locator('.app-shell')).toBeVisible();
    return page;
  };
  const nav = (page,name) => page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name,exact:true});
  const noBusiness = async page => {
    await expect(page.locator('.staff-dashboard')).toBeVisible();
    await expect(page.getByRole('region',{name:'Sales summary'})).toHaveCount(0);
    await expect(nav(page,'Reports & tax')).toHaveCount(0);
    await expect(nav(page,'Finance')).toHaveCount(0);
    assert.doesNotMatch(await page.locator('.staff-dashboard').innerText(), /₹|Revenue|Net billed sales|Operating profit/);
  };
  const kitchen = await open(chef.session);
  await expect(nav(kitchen,'Kitchen display')).toHaveAttribute('aria-current','page');
  await nav(kitchen,'Dashboard').click();
  await expect(kitchen.getByRole('heading',{name:'Good morning, Kitchen dashboard chef'})).toBeVisible();
  await noBusiness(kitchen);
  await expect(kitchen.getByText('Check opening prep',{exact:true})).toBeVisible();
  await expect(kitchen.getByText('Private manager ticket',{exact:true})).toHaveCount(0);
  await kitchen.getByRole('button',{name:'Clock in',exact:true}).click();
  await expect(kitchen.getByRole('status').filter({hasText:'Clocked in'})).toBeVisible();
  const worker = await open(chef.session);
  await expect(nav(worker,'Kitchen display')).toHaveAttribute('aria-current','page');
  const ticket = worker.locator('.kitchen-ticket').filter({hasText:queued.number});
  const metric = label => kitchen.locator('.wx-metric').filter({has:kitchen.getByText(label,{exact:true})}).locator('strong');
  const preparing = Number(await metric('In progress').innerText());
  const ready = Number(await metric('Completed today').innerText());
  await ticket.getByRole('button',{name:'Start preparing',exact:true}).click();
  await expect(metric('In progress')).toHaveText(String(preparing+1));
  await ticket.getByRole('button',{name:'Mark packed',exact:true}).click();
  await expect(metric('Completed today')).toHaveText(String(ready+1));
  await expect(metric('In progress')).toHaveText(String(preparing));
  await expect(kitchen.getByText('Marked a ticket ready',{exact:true})).toBeVisible();
  await kitchen.getByRole('button',{name:'Clock out',exact:true}).click();
  await expect(kitchen.getByRole('status').filter({hasText:'Shift complete'})).toBeVisible();
  await kitchen.screenshot({path:resolve(output,'chef-desktop.png')});
  await kitchen.setViewportSize({width:390,height:844});
  assert.ok(await kitchen.locator('.main-content').evaluate(node=>node.scrollWidth<=node.clientWidth+2));
  await kitchen.screenshot({path:resolve(output,'chef-phone.png')});

  const counter = await open(cashier.session,'Attendance123!',1440,14);
  await expect(nav(counter,'Point of sale')).toHaveAttribute('aria-current','page');
  await nav(counter,'Dashboard').click();
  await expect(counter.getByRole('heading',{name:'Good afternoon, Counter dashboard cashier'})).toBeVisible();
  await noBusiness(counter);
  await expect(counter.getByText('Payments recorded today',{exact:true})).toBeVisible();
  await nav(counter,'Point of sale').click();
  await expect(counter.getByRole('heading',{name:'Point of sale',exact:true})).toBeVisible();
  const dining = await open(waiter.session,'Attendance123!',1440,19);
  await expect(nav(dining,'Point of sale')).toHaveAttribute('aria-current','page');
  await nav(dining,'Dashboard').click();
  await expect(dining.getByRole('heading',{name:'Good evening, Dining dashboard waiter'})).toBeVisible();
  await noBusiness(dining);
  await expect(dining.getByRole('heading',{name:'My table service'})).toBeVisible();
  const team = await open(staff.session);
  await expect(nav(team,'Dashboard')).toHaveAttribute('aria-current','page');
  await noBusiness(team);
  const restricted = await open(restrictedCashier.session);
  await expect(nav(restricted,'Dashboard')).toHaveAttribute('aria-current','page');
  await expect(nav(restricted,'Point of sale')).toHaveCount(0);
  await expect(team.getByRole('heading',{name:'My tickets'})).toHaveCount(0);
  await expect(team.locator('.staff-dashboard').getByRole('button',{name:'My attendance',exact:true})).toBeVisible();

  for(const [session,password] of [[f.owner,'Plateora123!'],[manager.session,'Attendance123!']]) {
    const page = await open(session,password);
    await expect(nav(page,'Dashboard')).toHaveAttribute('aria-current','page');
    await expect(page.getByRole('region',{name:'Sales summary'})).toBeVisible();
    await expect(page.getByRole('button',{name:/^Open team tickets/})).toBeVisible();
    await expect(nav(page,'Finance')).toBeVisible();
  }
  assert.deepEqual(errors,[]);
  console.log('PASS six roles, India-time greetings, staff report denial, personal tasks, clock-in/out, and live kitchen transitions');
} finally {
  await browser?.close();
  for (const fn of clean) await fn();
}
