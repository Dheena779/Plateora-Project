import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { day, fixture, ok } from '../service-fixture.mjs';

const cleanup = [];
const f = await fixture({after: fn => cleanup.push(fn)}, ':memory:', {
  assetsDir: resolve(process.env.MALAR_TEST_WEB_ASSETS || 'dist'),
});
const createExpense = (category, outletId, date = day(-400)) =>
  f.write('/api/expenses', {outletId, date, category, description: 'Test bill', amountPaise: 1200}).then(ok);
let browser;

try {
  await createExpense('Annual kitchen inspection', f.outletId);
  await createExpense('Other outlet expense tag', f.otherOutletId);
  const tags = ok(await f.get('/api/expenses', f.owner, {tagsOnly: 1}));
  assert.deepEqual(tags, {expenseTags: ['Annual kitchen inspection']});

  await new Promise(done => f.app.server.listen(0, '127.0.0.1', done));
  const base = 'http://127.0.0.1:' + f.app.server.address().port;
  browser = await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe'});

  async function open(width, legacyApi = false) {
    const page = await browser.newPage({viewport:{width,height:820}});
    if (legacyApi) {
      await page.route(url => url.pathname === '/api/expenses' && url.searchParams.has('tagsOnly'), async route => {
        const endpoint = new URL(route.request().url());
        endpoint.searchParams.delete('tagsOnly');
        await route.fulfill({response: await route.fetch({url: endpoint.href})});
      });
    }
    await page.goto(base);
    await page.getByLabel('Username',{exact:true}).fill(f.owner.user.username);
    await page.getByLabel('Password',{exact:true}).fill('Plateora123!');
    await page.getByRole('button',{name:'Sign in',exact:true}).click();
    if (width <= 760) await page.getByRole('button',{name:'Open navigation',exact:true}).click();
    await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Finance',exact:true}).click();
    await page.getByRole('button',{name:'Expenses',exact:true}).click();
    await page.getByRole('button',{name:'Add expense',exact:true}).click();
    return page;
  }

  async function save(page, description, amount) {
    const dialog = page.getByRole('dialog',{name:'Add business expense'});
    await dialog.getByLabel('Description (optional)',{exact:true}).fill(description);
    await dialog.getByLabel('Amount (₹)',{exact:true}).fill(amount);
    await dialog.getByRole('button',{name:'Save expense',exact:true}).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByText(description,{exact:true})).toBeVisible();
  }

  const first = await open(1440);
  const tagsField = first.getByRole('combobox',{name:'Bill type',exact:true});
  for (const label of ['Annual kitchen inspection', 'Electricity / EB', 'Gas', 'Kitchen equipment', 'Kitchen supplies', 'Rent']) {
    await expect.poll(() => tagsField.locator('option').allTextContents()).toContain(label);
  }
  assert.ok(!(await tagsField.locator('option').allTextContents()).includes('Other outlet expense tag'));
  const addDialog=first.getByRole('dialog',{name:'Add business expense',exact:true});
  await expect(addDialog.locator('input, select, textarea')).toHaveCount(4);
  await addDialog.getByRole('button',{name:'Cancel',exact:true}).click();
  await first.getByRole('button',{name:'Add bill type',exact:true}).click();
  const kitchenType=first.getByRole('dialog',{name:'Add bill type',exact:true});
  await kitchenType.getByLabel('Bill type name').fill('  Kitchen   appliance upgrades  ');
  await kitchenType.getByRole('button',{name:'Save bill type',exact:true}).click();
  await expect(kitchenType).toHaveCount(0);
  await first.getByRole('button',{name:'Add expense',exact:true}).click();
  await tagsField.selectOption('Kitchen appliance upgrades');
  await save(first,'Two-burner gas stove for the prep area','6500');
  await expect(first.getByRole('table').getByText('Kitchen appliance upgrades',{exact:true})).toBeVisible();

  const second = await open(390,true);
  const secondTags = second.getByRole('combobox',{name:'Bill type',exact:true});
  await expect.poll(() => secondTags.locator('option').allTextContents()).toContain('Kitchen appliance upgrades');
  await secondTags.selectOption('Kitchen appliance upgrades');
  await save(second,'Spare regulator and hose','450');
  const expenses = ok(await f.get('/api/expenses', f.owner, {from:day(0),to:day(0)})).expenses;
  assert.deepEqual(expenses.map(row=>row.category),['Kitchen appliance upgrades','Kitchen appliance upgrades']);
  assert.equal(expenses.reduce((sum,row)=>sum+row.amountPaise,0),695000);
  await first.getByRole('button',{name:'Add bill type',exact:true}).click();
  const typeDialog=first.getByRole('dialog',{name:'Add bill type',exact:true});
  await typeDialog.getByLabel('Bill type name').fill('Shop water connection');
  await typeDialog.getByRole('button',{name:'Save bill type',exact:true}).click();
  await expect(typeDialog).toHaveCount(0);
  await first.getByRole('button',{name:'Add expense',exact:true}).click();
  const expenseDialog=first.getByRole('dialog',{name:'Add business expense',exact:true});
  await expenseDialog.getByRole('combobox',{name:'Bill type',exact:true}).selectOption('Shop water connection');
  await expenseDialog.getByLabel('Amount (₹)',{exact:true}).fill('250');
  await expenseDialog.getByRole('button',{name:'Save expense',exact:true}).click();
  await expect(expenseDialog).toHaveCount(0);
  const closeout=ok(await f.get('/api/expenses/closeout',f.owner,{from:day(0),to:day(0)}));
  assert.equal(closeout.summary.expensesPaise,720000);
  await first.setViewportSize({width:818,height:722});
  await first.getByRole('button',{name:'Daily result',exact:true}).click();
  const period=first.locator('.finance-period');
  const refresh=await period.getByRole('button',{name:'Refresh finance',exact:true}).boundingBox();
  const dates=await period.getByRole('button',{name:'Choose date range',exact:true}).boundingBox();
  assert.ok(dates.x>=refresh.x+refresh.width && dates.x-refresh.x-refresh.width<=14);
  const checkout=first.locator('.finance-checkout-totals');
  await expect(checkout.getByText('Net round-off',{exact:true})).toBeVisible();
  assert.ok(await checkout.locator(':scope > div').evaluateAll(cards=>cards.every(card=>{
    const bounds=card.getBoundingClientRect();
    return Array.from(card.children).every(child=>{
      const inner=child.getBoundingClientRect();
      return inner.left>bounds.left+8 && inner.right<bounds.right-8 && inner.bottom<bounds.bottom-6;
    });
  })));
  console.log('PASS reusable bill types, standalone type creation, outlet isolation, mobile layout and closeout spending');
} finally {
  await browser?.close();
  for (const callback of cleanup.reverse()) await callback();
}
