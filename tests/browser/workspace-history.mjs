import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {chromium,expect} from '@playwright/test';
import {fixture} from '../service-fixture.mjs';

const cleanup=[];
const f=await fixture({after:callback=>cleanup.push(callback)},':memory:',{
  assetsDir:resolve('dist'),
  platformEnv:{MALAR_PLATFORM_EMAIL:'history-admin@qa.test',MALAR_PLATFORM_PASSWORD:'HistoryAdmin123!'},
});
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});
try {
  await new Promise(done=>f.app.server.listen(0,'127.0.0.1',done));
  const base='http://127.0.0.1:'+f.app.server.address().port;
  const errors=[];
  async function login(username,password) {
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    page.on('pageerror',error=>errors.push(error.message));
    page.setDefaultTimeout(7000);
    await page.goto(base);
    await page.getByLabel('Username',{exact:true}).fill(username);
    await page.getByLabel('Password',{exact:true}).fill(password);
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    return page;
  }
  const active=async(nav,name)=>expect(nav.getByRole('button',{name,exact:true})).toHaveAttribute('aria-current','page');
  const owner=await login(f.owner.user.username,'Plateora123!');
  const restaurantNav=owner.getByRole('navigation',{name:'Main navigation'});
  await restaurantNav.getByRole('button',{name:'Orders',exact:true}).click();
  await restaurantNav.getByRole('button',{name:'Menu management',exact:true}).click();
  await owner.getByRole('button',{name:'Add item',exact:true}).click();
  const menuForm=owner.getByRole('dialog',{name:'Add menu item'});
  await menuForm.getByLabel('Item name',{exact:true}).fill('Browser history dosa');
  await menuForm.getByLabel('Selling price (₹)',{exact:true}).fill('90');
  await menuForm.getByRole('button',{name:'Save item',exact:true}).click();
  await expect(menuForm).toBeHidden();
  await owner.goBack();
  await active(restaurantNav,'Orders');
  await owner.goForward();
  await active(restaurantNav,'Menu management');
  await expect(owner.getByText('Browser history dosa',{exact:true})).toBeVisible();
  await owner.reload();
  await active(restaurantNav,'Menu management');
  await owner.goBack();
  await active(restaurantNav,'Orders');

  await restaurantNav.getByRole('button',{name:'Settings',exact:true}).click();
  const settingsNav=owner.getByRole('navigation',{name:'Settings sections'});
  await active(settingsNav,'Restaurant');
  await settingsNav.getByRole('button',{name:'Service & GST',exact:true}).click();
  await active(settingsNav,'Service & GST');
  await owner.goBack();
  await active(settingsNav,'Restaurant');
  await owner.goForward();
  await active(settingsNav,'Service & GST');
  await owner.reload();
  await active(settingsNav,'Service & GST');
  await owner.setViewportSize({width:425,height:820});
  const openNavigation=owner.locator('.topbar').getByRole('button',{name:'Open navigation'});
  await openNavigation.click();
  await expect(owner.getByRole('button',{name:'Close navigation overlay'})).toBeVisible();
  await owner.goBack();
  await expect(openNavigation).toBeVisible();
  await expect(owner.locator('.settings-content').getByRole('heading',{name:'Restaurant',exact:true})).toBeVisible();

  const ownerSession=await (await owner.request.get(base+'/api/session')).json();
  const outletId=ownerSession.outlets[0].id;
  async function ownerWrite(path,data) {
    const response=await owner.request.post(base+path,{
      headers:{'X-CSRF-Token':ownerSession.csrfToken},
      data:{outletId,commandId:crypto.randomUUID(),...data},
    });
    assert.ok(response.ok(),await response.text());
    return response.json();
  }
  const {material}=await ownerWrite('/api/inventory/materials',{name:'Live test rice',unit:'kg',openingMilli:1000,unitCostPaise:1000});
  const {item}=await ownerWrite('/api/menu',{name:'Last serving biryani',category:'Mains',pricePaise:10000});
  await ownerWrite('/api/inventory/recipes',{menuItemId:item.id,ingredients:[{materialId:material.id,quantityMilli:500}]});
  await ownerWrite('/api/inventory/cooking/products',{menuItemId:item.id,enabled:true});
  await ownerWrite('/api/inventory/cooking/batches',{menuItemId:item.id,quantity:1});
  await ownerWrite('/api/staff',{username:'live-waiter',name:'Live waiter',password:'WaiterLive123!',role:'waiter',outletIds:[outletId]});
  const waiter=await login('live-waiter','WaiterLive123!');
  const card=waiter.getByRole('button',{name:/Add Last serving biryani/});
  await expect(card).toContainText('1 left');
  await card.click();
  await ownerWrite('/api/orders',{orderType:'takeaway',items:[{menuItemId:item.id,quantity:1}]});
  await expect(card).toContainText('Sold out',{timeout:4000});
  await expect(card).toBeDisabled();
  await expect(waiter.getByRole('status').filter({hasText:'Stock changed for Last serving biryani'})).toBeVisible();

  const admin=await login('history-admin','HistoryAdmin123!');
  const masterNav=admin.getByRole('navigation',{name:'Master navigation'});
  await masterNav.getByRole('button',{name:'Restaurants',exact:true}).click();
  const session=await (await admin.request.get(base+'/api/session')).json();
  const response=await admin.request.post(base+'/api/platform/restaurants',{
    headers:{'X-CSRF-Token':session.csrfToken},
    data:{businessName:'History restaurant',ownerName:'History owner',ownerUsername:'history.owner',
      initialPassword:'HistoryOwner123!',outletName:'History outlet',outletCode:'HIST-QA',
      license:{plan:'Standard',status:'active',validUntil:'2099-12-31'}},
  });
  assert.ok(response.ok(),await response.text());
  await admin.getByRole('button',{name:'Refresh restaurant accounts',exact:true}).click();
  await admin.getByRole('button',{name:'History restaurant',exact:true}).click();
  const accountNav=admin.getByRole('navigation',{name:'Customer console sections'});
  const accountTab=name=>accountNav.getByRole('button',{name,exact:true});
  await expect(admin.getByRole('heading',{name:'Users & roles',exact:true})).toBeVisible();
  const bottomOfAccount=admin.getByRole('heading',{name:'Recent paid bills',exact:true});
  for(const width of [1360,425]) {
    await admin.setViewportSize({width,height:500});
    await admin.mouse.move(Math.floor(width/2),350);
    await admin.mouse.wheel(0,1800);
    await expect.poll(()=>admin.evaluate(()=>window.scrollY)).toBeGreaterThan(0);
    await expect(bottomOfAccount).toBeInViewport();
    await admin.mouse.wheel(0,-1800);
    await expect.poll(()=>admin.evaluate(()=>window.scrollY)).toBe(0);
  }
  await admin.setViewportSize({width:1440,height:900});
  const supportingRequests=[];
  const recordSupportingRequest=request=>{
    const path=new URL(request.url()).pathname;
    if(/\/(?:devices|purchases|activation-server|device-policy)$/.test(path))supportingRequests.push(path);
  };
  admin.on('request',recordSupportingRequest);
  await admin.getByRole('button',{name:'Choose customer reporting dates',exact:true}).click();
  const overview=admin.waitForResponse(response=>new URL(response.url()).pathname.endsWith('/overview'));
  await admin.getByRole('button',{name:'Last month',exact:true}).click();
  assert.ok((await overview).ok());
  assert.deepEqual(supportingRequests,[]);
  admin.off('request',recordSupportingRequest);
  await accountTab('Owner accounts').click();
  await accountTab('Data & export').click();
  await admin.goBack();
  await expect(accountTab('Owner accounts')).toHaveAttribute('aria-pressed','true');
  await admin.goForward();
  await expect(accountTab('Data & export')).toHaveAttribute('aria-pressed','true');
  await admin.reload();
  await expect(accountTab('Data & export')).toHaveAttribute('aria-pressed','true');
  await admin.getByRole('button',{name:'Back',exact:true}).click();
  await active(masterNav,'Restaurants');
  await admin.goBack();
  await active(masterNav,'Overview');
  await admin.goForward();
  await active(masterNav,'Restaurants');
  await admin.getByRole('button',{name:'History restaurant',exact:true}).click();
  await admin.getByRole('button',{name:'View owner dashboard',exact:true}).click();
  await expect(admin.getByRole('navigation',{name:'Main navigation'})).toBeVisible();
  await admin.goBack();
  await expect(accountTab('Overview')).toHaveAttribute('aria-pressed','true');
  assert.deepEqual(errors,[]);
  console.log('Passed navigation, save, refresh, account reporting and live last-portion updates between sessions');
} finally {
  await browser.close();
  for(const callback of cleanup.reverse())await callback();
}
