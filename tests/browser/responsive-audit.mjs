import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture } from '../service-fixture.mjs';

const cleanup = [];
const assetsDir = resolve(process.env.MALAR_TEST_WEB_ASSETS || 'dist');
const f = await fixture({after: callback => cleanup.push(callback)}, ':memory:', {
  assetsDir,
  platformEnv: {MALAR_PLATFORM_EMAIL: 'layout-admin@qa.test', MALAR_PLATFORM_PASSWORD: 'LayoutMaster123!'},
});
const browser = await chromium.launch({executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
const layouts = [[320,640], [375,812], [425,800], [505,533], [619,533], [768,1024], [1024,600], [1280,720],
  [1440,900], [1920,1080], [2560,1440], [3440,1440], [3840,2160]];
const issues = [];
const zoomResults = [];
let zoomContext;
let pagesChecked = 0;
let dialogsChecked = 0;
let controlsChecked = 0;
const screensChecked = new Set();

async function login(page, username, password) {
  await page.goto('http://127.0.0.1:' + f.app.server.address().port);
  await page.getByLabel('Username', {exact: true}).fill(username);
  await page.getByLabel('Password', {exact: true}).fill(password);
  await page.getByRole('button', {name:'Sign in', exact:true}).click();
}

async function navigate(page, nav, name) {
  await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const open = page.locator('.topbar,.master-topbar').getByRole('button',{name:'Open navigation',exact:true});
  const target = nav.getByRole('button', {name, exact: true});
  if (await page.evaluate(() => matchMedia('(max-width:760px)').matches)) {
    await expect(open).toBeVisible();
    await open.click();
  }
  await target.click();
  if (await page.evaluate(() => matchMedia('(max-width:760px)').matches)) await expect(open).toBeVisible();

}

async function audit(page, mainSelector, view) {
  await expect(page.locator(mainSelector).locator('.view-loading')).toHaveCount(0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  const metrics = await page.locator(mainSelector).evaluate(main => {
    const boundary = main.getBoundingClientRect();
    const contentRight = boundary.left + main.clientWidth;
    const toolbar = document.querySelector('.topbar,.master-topbar');
    const controls = main.querySelectorAll('button, input:not([type=hidden]), select, textarea, a[href], h1, h2, h3, [role=combobox]');
    const outerOverflow = document.documentElement.scrollWidth > innerWidth + 2 || main.scrollWidth > main.clientWidth + 2;
    const outside = [...controls].flatMap(element => {
      const box = element.getBoundingClientRect();
      if (!box.width || !box.height || getComputedStyle(element).visibility === 'hidden') return [];
      for(let parent = element.parentElement; parent && parent !== main; parent = parent.parentElement) {
        const canScroll = ['auto','scroll'].includes(getComputedStyle(parent).overflowX);
        if(canScroll && parent.scrollWidth > parent.clientWidth) return [];
      }
      return box.right > contentRight + 2 || box.left < boundary.left - 2
        ? [(element.getAttribute('aria-label') || element.textContent.trim() || element.getAttribute('placeholder') || element.tagName).slice(0, 80)]
        : [];
    });
    const headerOverflow = toolbar && toolbar.scrollWidth > toolbar.clientWidth + 2;
    const visibleControls=[...controls].filter(element=>element.getClientRects().length&&getComputedStyle(element).visibility!=='hidden').length;
    return {width:innerWidth,height:innerHeight,outerOverflow,headerOverflow,visibleControls,outside:[...new Set(outside)].slice(0,8)};
  });
  pagesChecked++;
  controlsChecked+=metrics.visibleControls;
  screensChecked.add(view.replace(/ at \d+%$/, ''));
  if (metrics.outerOverflow || metrics.headerOverflow || metrics.outside.length) issues.push({view, ...metrics});
}

async function openOverflow(page, label) {
  const trigger = page.getByRole('button', {name:label,exact:true});
  await expect(trigger).toBeVisible();
  await trigger.focus();
  await trigger.press('Enter');
  const menu = page.getByRole('group', {name:label,exact:true});
  await expect(menu).toBeVisible();
  const bounds = await menu.evaluate(element => {
    const {top,right,bottom,left} = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  });
  assert.ok(bounds, label + ' fits the window');
  return {trigger, menu};
}

async function checkDialog(page, title, closeLabel) {
  const dialog = page.getByRole('dialog', {name:title,exact:true});
  await expect(dialog).toBeVisible();
  const bounds = await dialog.evaluate(element => {
    const {top,right,bottom,left} = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight;
  });
  assert.ok(bounds, title + ' fits the window');
  await dialog.getByRole('button',{name:closeLabel,exact:true}).click();
  await expect(dialog).toBeHidden();
  dialogsChecked++;
}

try {
  await new Promise(done => f.app.server.listen(0, '127.0.0.1', done));
  const page = await browser.newPage({viewport: {width:1440,height:900}, reducedMotion: 'reduce'});
  page.setDefaultTimeout(7000);
  await login(page, f.owner.user.username, 'Plateora123!');
  await expect(page.locator('.app-shell')).toBeVisible();
  const nav = page.getByRole('navigation',{name:'Main navigation'});
  const views = await nav.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label') || button.title));
  assert.ok(views.length >= 15);
  for (const [width, height] of layouts) {
    await page.setViewportSize({width,height});
    for (const view of views) {
      await navigate(page, nav, view);
      await audit(page, '.main-content', view);
    }
    console.log('Audited restaurant pages at ' + width);
  }

  for (const [width, height] of [[320,640], [505,533], [768,1024], [1920,1080]]) {
    await page.setViewportSize({width,height});
    await navigate(page, nav, 'Settings');
    const sections = page.getByRole('navigation',{name:'Settings sections'});
    const labels = await page.locator('.settings-navigation button > span').allTextContents();
    const picker = page.getByRole('combobox',{name:'Choose settings section',exact:true});
    for (const label of labels) {
      if (await picker.isVisible()) {
        await picker.click();
        await page.getByRole('option',{name:label,exact:true}).click();
      } else {
        await sections.getByRole('button',{name:label,exact:true}).click();
      }
      await expect(page.locator('.settings-content').getByRole('heading',{name:label,exact:true}).first()).toBeVisible();
      await audit(page,'.main-content','Settings ' + label);
    }
    await navigate(page, nav, 'Tasks & issues');
    for (const label of ['Board', 'Projects', 'Progress', 'Routine schedules', 'Templates']) {
      const button = page.locator('.wx-tabs').getByRole('button',{name:label,exact:true});
      const more = page.getByRole('button',{name:'More task sections',exact:true});
      await expect.poll(async () => await button.isVisible() || await more.isVisible()).toBe(true);
      if (!await button.isVisible()) await more.click();
      await button.click();
      await expect(button).toHaveClass('active');
      await audit(page,'.main-content','Tasks ' + label);
    }
  }

  await page.setViewportSize({width:320,height:360});
  await navigate(page,nav,'Menu management');
  const addItem = page.getByRole('button',{name:'Add item',exact:true});
  await expect(addItem).toBeVisible();
  const {trigger,menu} = await openOverflow(page,'More menu actions');
  await expect(menu.getByRole('button',{name:'Download Excel template'})).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
  await addItem.click();
  await checkDialog(page,'Add menu item','Cancel');

  await navigate(page,nav,'Purchases');
  const createPurchase=page.getByRole('button',{name:'Create purchase order',exact:true});
  if(!await createPurchase.isVisible())await (await openOverflow(page,'More page actions')).menu
    .getByRole('button',{name:'Create purchase order',exact:true}).click();
  else await createPurchase.click();
  const purchase=page.getByRole('dialog',{name:'Create purchase order',exact:true});
  await expect(purchase.getByLabel('Bill date',{exact:true})).toBeVisible();
  await checkDialog(page,'Create purchase order','Cancel');

  await navigate(page,nav,'Staff Users');
  await page.getByRole('button',{name:'Create user',exact:true}).click();
  await checkDialog(page,'Create staff login','Cancel');

  const admin = await browser.newPage({viewport:{width:1440,height:900}, reducedMotion:'reduce'});
  admin.setDefaultTimeout(7000);
  await login(admin, 'layout-admin', 'LayoutMaster123!');
  await expect(admin.locator('.master-layout')).toBeVisible();
  const masterNav = admin.getByRole('navigation',{name:'Master navigation'});
  const masterViews = await masterNav.getByRole('button').allTextContents();
  for (const [width, height] of layouts) {
    await admin.setViewportSize({width,height});
    for (const name of masterViews) {
      await navigate(admin, masterNav, name.trim());
      await audit(admin, '.master-main', 'Master ' + name.trim());
    }
    console.log('Audited admin pages at ' + width);
  }

  await admin.setViewportSize({width:320,height:360});
  await navigate(admin,masterNav,'Restaurants');
  await admin.getByRole('button',{name:'Create account',exact:true}).click();
  await checkDialog(admin,'Create restaurant account','Cancel');
  const adminOverflow = await openOverflow(admin,'More administrator actions');
  await adminOverflow.menu.getByRole('button',{name:'Server connection',exact:true}).click();
  await checkDialog(admin,'Workspace connection','Done');

  const adminSession = await (await admin.request.get(new URL('/api/session',admin.url()).href)).json();
  const created = await admin.request.post(new URL('/api/platform/restaurants',admin.url()).href, {
    headers:{'X-CSRF-Token':adminSession.csrfToken},
    data:{
      businessName:'Responsive test restaurant', ownerName:'Test owner', ownerUsername:'responsive.test',
      ownerEmail:'responsive-owner@qa.test', initialPassword:'TempResponsive123!',
      outletName:'Test outlet', outletCode:'RESP-QA',
      license:{plan:'Standard',status:'active',validUntil:'2099-12-31'},
    },
  });
  assert.ok(created.ok(), await created.text());
  await admin.getByRole('button',{name:'Refresh restaurant accounts',exact:true}).click();
  await admin.getByRole('button',{name:'Responsive test restaurant',exact:true}).click();
  const accountNav = admin.getByRole('navigation',{name:'Customer console sections'});
  await expect(accountNav.getByRole('button',{name:'Overview',exact:true})).toBeVisible();
  const accountOverflow = await openOverflow(admin,'More account sections');
  await accountOverflow.menu.getByRole('button',{name:'Data & export',exact:true}).click();
  await expect(accountNav.getByRole('button',{name:'Data & export',exact:true})).toHaveAttribute('aria-pressed','true');
  const accountTabs = await accountNav.locator('button[aria-pressed]').allTextContents();
  for (const [width,height] of [[320,640],[425,800],[768,1024],[1440,900],[2560,1440]]) {
    await admin.setViewportSize({width,height});
    for (const label of accountTabs) {
      const tab=accountNav.locator('button[aria-pressed]').filter({hasText:label});
      await expect.poll(async()=>await tab.isVisible() || await admin.getByRole('button',{name:'More account sections'}).isVisible()).toBe(true);
      if(!await tab.isVisible())await admin.getByRole('button',{name:'More account sections'}).click();
      await tab.click();
      await expect(tab).toHaveAttribute('aria-pressed','true');
      await audit(admin,'.customer-page','Restaurant account '+label);
    }
  }
  await admin.getByRole('button',{name:'Back',exact:true}).click();

  if (!process.env.PLATEORA_SKIP_ZOOM_AUDIT) {
    zoomContext = await chromium.launchPersistentContext('', {
      executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
      viewport: null,
      args: ['--window-size=1500,900'],
    });
    const settings = await zoomContext.newPage();
    await settings.goto('chrome://settings/appearance');
    const zoomPicker = settings.getByRole('combobox', {name:'Page zoom',exact:true});
    const zoomed = await zoomContext.newPage();
    await login(zoomed, f.owner.user.username, 'Plateora123!');
    await expect(zoomed.locator('.app-shell')).toBeVisible();
    const zoomNav = zoomed.getByRole('navigation',{name:'Main navigation'});
    const before = await zoomed.evaluate(() => ({width:innerWidth,dpr:devicePixelRatio}));
    async function auditAtZoom(percent, nav, names, selector, label = '') {
      await zoomPicker.selectOption({label:percent+'%'});
      await expect.poll(() => zoomed.evaluate(() => Math.round(devicePixelRatio * 100))).toBe(Math.round(before.dpr * percent));
      const width = await zoomed.evaluate(() => innerWidth);
      assert.ok(Math.abs(width - before.width * 100 / percent) < 3);
      for (const view of names) {
        await navigate(zoomed, nav, view);
        await audit(zoomed,selector,label + view + ' at ' + percent + '%');
      }
      return {percent,width};
    }
    const percentages = [80,90,100,110,125,150,175,200];
    for (const percent of percentages) {
      const result = await auditAtZoom(percent, zoomNav, views, '.main-content');
      zoomResults.push(result);
      console.log('Audited restaurant Chrome zoom at ' + percent + '% (' + result.width + ' CSS px)');
    }
    await zoomPicker.selectOption({label:'100%'});
    await zoomed.getByRole('button',{name:'Sign out',exact:true}).click();
    await login(zoomed,'layout-admin','LayoutMaster123!');
    await expect(zoomed.locator('.master-layout')).toBeVisible();
    const zoomMasterNav = zoomed.getByRole('navigation',{name:'Master navigation'});
    for (const percent of percentages) {
      await auditAtZoom(percent, zoomMasterNav, masterViews.map(name => name.trim()), '.master-main', 'Master ');
      console.log('Audited admin Chrome zoom at ' + percent + '%');
    }
  }
  await writeFile(resolve('.test-results/responsive-audit.json'), JSON.stringify({
    restaurantPages:views, adminPages:masterViews, screensChecked:[...screensChecked],
    controlsChecked,pagesChecked,dialogsChecked,zoomResults,issues,
  },null,2));
  assert.equal(issues.length, 0, JSON.stringify(issues.slice(0,8), null, 2));
  console.log('PASS ' + pagesChecked + ' restaurant and administration layouts across ' + layouts.length + ' viewport sizes');
} finally {
  await zoomContext?.close();
  await browser.close();
  for (const callback of cleanup.reverse()) await callback();
}
