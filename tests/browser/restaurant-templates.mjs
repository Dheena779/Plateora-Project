import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { createApp } from '../../server/app.mjs';

const app = createApp({
  dbPath: ':memory:',
  seed: false,
  assetsDir: resolve('dist'),
  platformEnv: { MALAR_PLATFORM_USERNAME: 'template-admin', MALAR_PLATFORM_PASSWORD: 'TemplateAdmin123!' },
});
await new Promise(ready => app.server.listen(0, '127.0.0.1', ready));
let browser;
try {
  browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let serverUpdated = false;
  await page.route('**/api/platform/restaurants', async route => {
    if (serverUpdated || route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    delete body.restaurantLicenceOptions;
    await route.fulfill({response,json:body});
  });
  await page.goto('http://127.0.0.1:' + app.server.address().port);
  await page.getByLabel('Username', { exact: true }).fill('template-admin');
  await page.getByLabel('Password', { exact: true }).fill('TemplateAdmin123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  const nav = page.getByRole('navigation',{name:'Master navigation'});
  await expect(page.getByRole('heading',{name:'Master admin dashboard'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Create account',exact:true})).toHaveCount(0);
  await expect(nav.getByRole('button',{name:'Workspace templates',exact:true})).toHaveCount(0);
  await nav.getByRole('button',{name:'Restaurants',exact:true}).click();
  const reportBar=page.locator('.master-range');
  const download=await reportBar.getByRole('button',{name:'Download summary'}).boundingBox();
  const dateRange=await reportBar.getByRole('button',{name:'Choose master reporting dates'}).boundingBox();
  const bar=await reportBar.boundingBox();
  assert.ok(Math.abs(dateRange.x-(download.x+download.width)-12)<1);
  assert.ok(Math.abs((download.y+download.height/2)-(dateRange.y+dateRange.height/2))<1);
  assert.ok(bar.x+bar.width-dateRange.x-dateRange.width<24);
  const filters=page.locator('.master-restaurant-filters');
  const searchControl=await filters.locator('.search-control').boundingBox();
  const filterControl=await filters.getByRole('combobox',{name:'Restaurant licence filter'}).boundingBox();
  assert.ok(Math.abs(searchControl.y-filterControl.y)<1,'Search and licence controls share the same top edge');
  assert.ok(Math.abs(searchControl.height-filterControl.height)<1);
  assert.ok(filterControl.x>=searchControl.x+searchControl.width);

  await page.getByRole('button', { name: 'Create account', exact: true }).click();

  const dialog = page.getByRole('dialog', { name: 'Create restaurant account' });
  const save = dialog.getByRole('button', {name:'Save restaurant account',exact:true});
  await expect(save).toBeDisabled();
  const businessName = dialog.getByLabel('Restaurant business name',{exact:true});
  await businessName.fill('Template test restaurant');
  serverUpdated = true;
  await Promise.any([
    dialog.getByRole('button',{name:'Check server',exact:true}).click({timeout:5000}),
    expect(save).toBeEnabled(),
  ]);
  await expect(save).toBeEnabled();
  await expect(businessName).toHaveValue('Template test restaurant');
  await expect(dialog.getByLabel('Business template')).toHaveCount(0);
  const service = dialog.getByLabel('Service template');
  await expect(service.locator('option')).toHaveCount(3);
  await expect(service).toHaveValue('food-court');
  const licencePlan=dialog.getByRole('combobox',{name:'Licence plan',exact:true});
  await expect(licencePlan.locator('option:checked')).toHaveText('Standard');
  await service.selectOption('both');

  for (const [field, value] of [
    ['Restaurant business name', 'Template test restaurant'], ['Owner full name', 'Template Owner'],
    ['Owner username', 'template-owner'], ['Initial owner password', 'TemplateOwner123!'],
    ['First outlet name', 'Main outlet'], ['Unique outlet code', 'TPL-01'],
  ]) await dialog.getByLabel(field, { exact: true }).fill(value);
  await dialog.getByLabel('Subscription term',{exact:true}).selectOption('6');
  const expiry = await dialog.getByLabel('Licence valid through',{exact:true}).inputValue();
  await expect(dialog.getByLabel('Computer allowance',{exact:true})).toHaveCount(0);
  await expect(dialog.getByLabel('Create cashier login',{exact:true})).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save restaurant account', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const restaurant = app.db.prepare('SELECT workspace_config FROM businesses WHERE name=?').get('Template test restaurant');
  assert.deepEqual(JSON.parse(restaurant.workspace_config), { template: 'restaurant' });
  assert.equal(app.db.prepare('SELECT service_workflow FROM outlets WHERE code=?').get('TPL-01').service_workflow, 'both');
  assert.equal(app.db.prepare('SELECT COUNT(*) AS total FROM users u JOIN businesses b ON b.id=u.business_id WHERE b.name=?').get('Template test restaurant').total,1);
  assert.equal(app.db.prepare('SELECT valid_until FROM business_licenses l JOIN businesses b ON b.id=l.business_id WHERE b.name=?').get('Template test restaurant').valid_until,expiry);
  const rowActions=page.getByRole('button',{name:'Actions for Template test restaurant',exact:true});
  const actionPanel=page.getByRole('group',{name:'Actions for Template test restaurant',exact:true});
  await rowActions.focus();
  await rowActions.press('Enter');
  await expect(actionPanel).toBeVisible();
  await expect(actionPanel.getByRole('button')).toHaveText([
    'Restaurant details','View owner dashboard','Manage licence','Reset owner password',
  ]);
  assert.ok(await actionPanel.evaluate(element=>{
    const bounds=element.getBoundingClientRect();
    return element.matches(':popover-open')&&bounds.left>=0&&bounds.right<=innerWidth&&bounds.top>=0&&bounds.bottom<=innerHeight;
  }));
  await page.keyboard.press('Escape');
  await expect(actionPanel).toBeHidden();
  await page.setViewportSize({width:500,height:650});
  await rowActions.click();
  await expect(actionPanel.getByRole('button',{name:'Reset owner password'})).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(actionPanel).toBeHidden();
  await page.setViewportSize({width:1440,height:900});
  await rowActions.click();
  await actionPanel.getByRole('button',{name:'Manage licence'}).click();
  const licenceDialog=page.getByRole('dialog',{name:'Manage licence · Template test restaurant'});
  await expect(licenceDialog).toBeVisible();
  await licenceDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await rowActions.click();
  await actionPanel.getByRole('button',{name:'Restaurant details'}).click();
  const setup = page.getByRole('region', { name: 'Restaurant setup details' });
  await expect(setup.getByText('Template test restaurant', { exact: true })).toBeVisible();
  await expect(setup.getByText('Standard', { exact: true })).toBeVisible();
  const accountSearch=page.getByRole('search',{name:'Restaurant account'});
  const searchInput=accountSearch.getByRole('searchbox',{name:'Search restaurant account'});
  for (const width of [1359,390]) {
    await page.setViewportSize({width,height:722});
    const icon=await accountSearch.locator('svg').boundingBox();
    const input=await searchInput.boundingBox();
    const toolbar=await page.locator('.customer-console-toolbar').boundingBox();
    const control=await accountSearch.boundingBox();
    assert.ok(icon.x+icon.width<=input.x);
    assert.ok(Math.abs((icon.y+icon.height/2)-(input.y+input.height/2))<1);
    assert.ok(Math.abs(control.x+control.width-toolbar.x-toolbar.width)<1);
  }
  await searchInput.fill('licence plan');
  await page.getByRole('button',{name:/Licence plan Standard/}).click();
  await expect(page.getByRole('button',{name:'Licence & payments',exact:true})).toHaveAttribute('aria-pressed','true');
  const accountTabs=page.getByRole('navigation',{name:'Customer console sections'});
  const accounts=accountTabs.locator('#customer-tab-accounts');
  const licence=accountTabs.locator('#customer-tab-license');
  const indicator=button=>button.evaluate(element=>getComputedStyle(element).boxShadow);
  assert.match(await indicator(licence),/inset/);
  if(!await accounts.isVisible())await accountTabs.getByRole('button',{name:'More account sections'}).click();
  await accounts.click();
  await expect(accounts).toHaveAttribute('aria-pressed','true');
  await expect(licence).toHaveAttribute('aria-pressed','false');
  assert.match(await indicator(accounts),/inset/);
  assert.doesNotMatch(await indicator(licence),/inset/);
  await page.setViewportSize({width:1440,height:900});
  await page.reload();
  await expect(accounts).toHaveAttribute('aria-pressed','true');
  await page.getByLabel('Service template',{exact:true}).selectOption('kitchen');
  await page.getByRole('button',{name:'Save account details',exact:true}).click();
  await expect(page.getByText('Account setup saved.',{exact:true})).toBeVisible();
  await accountTabs.getByRole('button',{name:'Overview',exact:true}).click();
  await expect(setup.getByText('Table service (KOT)',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'View owner dashboard',exact:true}).click();
  const supportBanner=page.locator('.support-workspace-access');
  await expect(supportBanner.getByText('Read-only restaurant view')).toBeVisible();
  await supportBanner.getByRole('button',{name:'Edit workspace',exact:true}).click();
  const editDialog=page.getByRole('dialog',{name:'Enable restaurant edit access'});
  await expect(editDialog.getByRole('button',{name:'Confirm edit access'})).toBeDisabled();
  await editDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await expect(supportBanner.getByText('Read-only restaurant view')).toBeVisible();
  await supportBanner.getByRole('button',{name:'Edit workspace',exact:true}).click();
  await editDialog.getByLabel('Reason for edit access').fill('Owner requested service setup');
  await editDialog.getByRole('button',{name:'Confirm edit access'}).click();
  await expect(supportBanner.getByText('Edit access enabled')).toBeVisible();
  await supportBanner.getByRole('button',{name:'Return to read-only'}).click();
  await expect(supportBanner.getByText('Read-only restaurant view')).toBeVisible();
  await supportBanner.getByRole('button',{name:'Return to operator console'}).click();
  await page.getByRole('button',{name:'Back',exact:true}).click();
  await expect(nav.getByRole('button',{name:'Restaurants',exact:true})).toHaveAttribute('aria-current','page');
  await page.reload();
  await expect(nav.getByRole('button',{name:'Restaurants',exact:true})).toHaveAttribute('aria-current','page');



  console.log('PASS Standard includes all features and saves the selected service workflow and subscription term');

  const ownerPage = await browser.newPage({viewport:{width:818,height:722}});
  await ownerPage.goto('http://127.0.0.1:' + app.server.address().port);
  await ownerPage.getByLabel('Username',{exact:true}).fill('template-owner');
  await ownerPage.getByLabel('Password',{exact:true}).fill('TemplateOwner123!');
  await ownerPage.getByRole('button',{name:'Sign in',exact:true}).click();
  const passwordForm = ownerPage.locator('.platform-password-form');
  const savePassword = passwordForm.getByRole('button',{name:'Save password',exact:true});
  await expect(savePassword).toBeVisible();
  await expect(ownerPage.getByRole('button',{name:'Sign out',exact:true})).toHaveCount(0);
  for (const width of [818,360]) {
    await ownerPage.setViewportSize({width,height:722});
    const save = await savePassword.boundingBox();
    const currentPassword = await passwordForm.getByLabel('Current password',{exact:true}).boundingBox();
    assert.equal(save.x,currentPassword.x);
  }
  await ownerPage.getByLabel('Current password',{exact:true}).fill('TemplateOwner123!');
  await ownerPage.getByLabel('New password',{exact:true}).fill('PersonalOwner456!');
  await ownerPage.getByLabel('Confirm new password',{exact:true}).fill('PersonalOwner456!');
  await savePassword.click();
  await expect(ownerPage.getByRole('heading',{name:'Business overview',exact:true})).toBeVisible();
  await expect(ownerPage.getByRole('button',{name:'Sign in',exact:true})).toHaveCount(0);
  console.log('PASS Save password is the only action, aligns with the form, and opens the workspace');
  await ownerPage.setViewportSize({width:1440,height:900});
  const menuNav=ownerPage.locator('#restaurant-navigation').getByRole('button',{name:'Menu management',exact:true});
  await menuNav.click();
  await expect(menuNav).toHaveAttribute('aria-current','page');
  await ownerPage.reload();
  await expect(menuNav).toHaveAttribute('aria-current','page');

  const origin=new URL(ownerPage.url()).origin;
  const ownerSession=await (await ownerPage.request.get(origin+'/api/session')).json();
  const outletId=ownerSession.outlets[0].id;
  async function write(path,body) {
    const response=await ownerPage.request.post(origin+path,{headers:{'x-csrf-token':ownerSession.csrfToken},data:{outletId,commandId:randomUUID(),...body}});
    assert.ok(response.ok(),await response.text());
    return response.json();
  }
  const {material}=await write('/api/inventory/materials',{name:'Live test rice',unit:'kg',openingMilli:1000,unitCostPaise:1000});
  const {item}=await write('/api/menu',{name:'Last serving biryani',category:'Mains',pricePaise:10000});
  await write('/api/inventory/recipes',{menuItemId:item.id,ingredients:[{materialId:material.id,quantityMilli:500}]});
  await write('/api/inventory/cooking/products',{menuItemId:item.id,enabled:true});
  await write('/api/inventory/cooking/batches',{menuItemId:item.id,quantity:1});
  await write('/api/staff',{username:'live-waiter',name:'Live waiter',password:'WaiterLive123!',role:'waiter',outletIds:[outletId]});
  const waiter=await browser.newPage({viewport:{width:1440,height:900}});
  await waiter.goto('http://127.0.0.1:' + app.server.address().port);
  await waiter.getByLabel('Username',{exact:true}).fill('live-waiter');
  await waiter.getByLabel('Password',{exact:true}).fill('WaiterLive123!');
  await waiter.getByRole('button',{name:'Sign in',exact:true}).click();
  const addDish=waiter.getByRole('button',{name:/Add Last serving biryani/});
  await expect(addDish).toContainText('1 left');
  await addDish.click();
  await write('/api/orders',{orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]});
  await expect(addDish).toContainText('Sold out',{timeout:4000});
  await expect(addDish).toBeDisabled();
  await expect(waiter.getByRole('status').filter({hasText:'Stock changed for Last serving biryani'})).toBeVisible();
  console.log('PASS refresh restores operator and restaurant views, and the last portion updates live in a second session');

} finally {
  await browser?.close();
  await app.close();
}
