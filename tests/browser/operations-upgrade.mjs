import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium, expect } from '@playwright/test';
import { fixture, day, ok } from '../service-fixture.mjs';

const output = resolve('.test-results/operations-upgrade');
await mkdir(output, { recursive: true });
const cleanup = [];
const f = await fixture({ after: (callback) => cleanup.push(callback) }, ':memory:', { assetsDir: resolve('dist') });
const material = ok(await f.write('/api/inventory/materials', {
  name: 'Live test basmati', unit: 'kg', minimumMilli: 1000, unitCostPaise: 8000,
})).material;
const supplier = ok(await f.write('/api/suppliers', { name: 'Live test supplier' })).supplier;
const dish = ok(await f.write('/api/menu', {
  name: 'Live test biryani', category: 'Meals', pricePaise: 20000, preparationMode: 'counter',
})).item;
const halfSize = ok(await f.write('/api/menu', {
  name: 'Live test half serving', category: 'Meals', pricePaise: 10000, preparationMode: 'counter',
})).item;
ok(await f.write('/api/inventory/recipes', {
  menuItemId: dish.id, ingredients: [{ materialId: material.id, quantityMilli: 400 }],
}));
ok(await f.write('/api/expenses', {
  date: day(0), category: 'Gas', description: 'Live test kitchen fuel', amountPaise: 12000,
}));

const { app } = f;
await new Promise((done) => app.server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${app.server.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.MALAR_CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true,
});
const [writer, reader] = await Promise.all([browser.newPage({ viewport: { width: 1440, height: 960 } }), browser.newPage({ viewport: { width: 390, height: 844 } })]);
writer.setDefaultTimeout(12000);
reader.setDefaultTimeout(12000);
const checks = [];
const errors = [];
const record = (message) => { checks.push(message); console.log(message); };
const nav = async (page, name) => {
  const open = page.getByRole('button', { name: 'Open navigation', exact: true });
  const navigation = page.getByRole('navigation', { name: 'Main navigation' });
  if (page.viewportSize().width < 760 && !(await navigation.isVisible())) await open.click();
  await navigation.getByRole('button', { name, exact: true }).click();
};

async function signIn(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(base);
  await page.getByLabel('Username', { exact: true }).fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('Plateora123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.locator('.app-shell')).toBeVisible();
}

async function fits(page, message) {
  const fit = await page.evaluate(() => {
    const main = document.querySelector('.main-content');
    return { width: innerWidth, document: document.documentElement.scrollWidth, pane: main.clientWidth, content: main.scrollWidth };
  });
  assert.ok(fit.document <= fit.width + 2 && fit.content <= fit.pane + 2, `${message} ${JSON.stringify(fit)}`);
}

const openMaterial = (page) => page.getByRole('button', { name: material.name, exact: true }).click();
const close = (page) => page.getByRole('dialog').getByRole('button', { name: 'Close dialog', exact: true }).click();
async function saveFromWriter(path, body) {
  const session = await (await writer.request.get(`${base}/api/session`)).json();
  const response = await writer.request.post(base + path, {
    headers: { 'X-CSRF-Token': session.csrfToken },
    data: { outletId: f.outletId, commandId: randomUUID(), ...body },
  });
  assert.equal(response.status(), 200, await response.text());
  return response.json();
}

try {
  await Promise.all([signIn(writer), signIn(reader)]);
  const mobileMenu = reader.getByRole('button', { name: 'Open navigation', exact: true });
  await mobileMenu.click();
  await reader.keyboard.press('Escape');
  await expect(mobileMenu).toHaveAttribute('aria-expanded', 'false');
  await nav(reader, 'Inventory');
  await expect(reader.locator('.stock-card').filter({ hasText: material.name })).toBeVisible();
  await expect(reader.locator('.stock-card').filter({ hasText: material.name })).toContainText(/Out of stock/i);
  await openMaterial(reader);
  await reader.getByRole('button', { name: 'Edit stock settings' }).click();
  const threshold = reader.getByLabel('Minimum quantity (kg)', { exact: true });
  await threshold.fill('2');
  await expect(threshold).toBeFocused();

  await nav(writer, 'Purchases');
  await writer.getByRole('button', { name: 'Scan bill image', exact: true }).click();
  await expect(writer.getByRole('heading', { name: 'Import purchase bill', exact: true })).toBeVisible();
  await writer.getByRole('button', { name: 'Close bill import', exact: true }).click();
  await writer.getByRole('button', { name: 'Create purchase order', exact: true }).click();
  const purchaseForm = writer.getByRole('dialog');
  await purchaseForm.getByLabel('Supplier', { exact: true }).selectOption(supplier.id);
  await purchaseForm.getByLabel('Bill / reference number', { exact: true }).fill('VERIFY-LIVE-001');
  await purchaseForm.getByLabel('Material', { exact: true }).selectOption(material.id);
  await purchaseForm.getByLabel('Quantity (kg)', { exact: true }).fill('5');
  await purchaseForm.getByLabel('Tax %', { exact: true }).fill('5');
  await expect(purchaseForm.locator('.stock-purchase-grand')).toContainText('₹420');
  await purchaseForm.getByLabel('Quantity (kg)', { exact: true }).fill('10');
  await expect(purchaseForm.locator('.stock-purchase-grand')).toContainText('₹840');
  await purchaseForm.getByRole('button', { name: 'Create order', exact: true }).click();
  await expect(purchaseForm).toHaveCount(0);
  const purchaseRow = writer.getByRole('row').filter({ hasText: 'VERIFY-LIVE-001' });
  await purchaseRow.getByRole('button', { name: 'Receive stock', exact: true }).click();
  await writer.getByLabel('Amount paid now (₹)', { exact: true }).fill('200');
  const start = performance.now();
  await writer.getByRole('button', { name: 'Save record', exact: true }).click();
  await expect(reader.locator('.stock-card').filter({ hasText: material.name })).toContainText('10 kg', { timeout: 8000 });
  record(`Live purchase receipt reached Inventory on the second session in ${Math.round(performance.now() - start)} ms`);
  await expect(threshold).toHaveValue('2');
  await expect(threshold).toBeFocused();
  await reader.getByRole('button', { name: 'Save stock settings', exact: true }).click();
  await expect(reader.getByRole('dialog')).toHaveCount(0);
  await openMaterial(reader);
  await expect(reader.getByRole('dialog')).toContainText('2 kg');
  await expect(reader.getByRole('dialog')).toContainText('Recent stock movements');
  await close(reader);
  await writer.getByRole('button', { name: /^Purchase history/ }).click();
  await purchaseRow.getByRole('button', { name: 'View purchase', exact: true }).click();
  await expect(writer.getByRole('dialog')).toContainText('₹640');
  record('Editable purchase totals, receiving, stock settings, mobile stock cards and purchase history verified');
  await close(writer);

  await nav(writer, 'Cooking');
  await writer.getByRole('button', { name: 'Manage dish tracking', exact: true }).click();
  await writer.getByRole('dialog').getByRole('combobox').selectOption(dish.id);
  await writer.getByRole('button', { name: 'Start tracking', exact: true }).click();
  await expect(writer.getByRole('dialog')).toHaveCount(0);
  await writer.getByRole('button', { name: 'Link serving sizes', exact: true }).click();
  const sizesDialog = writer.getByRole('dialog');
  await sizesDialog.getByLabel(/^Menu item/).selectOption(halfSize.id);
  await sizesDialog.getByLabel(/^Shared batch/).selectOption(dish.id);
  await sizesDialog.getByLabel('Batch units per serving', { exact: true }).fill('2');
  await sizesDialog.getByRole('button', { name: 'Save serving size', exact: true }).click();
  await expect(sizesDialog).toHaveCount(0);
  await writer.getByRole('button', { name: 'Record batch', exact: true }).click();
  await writer.getByLabel('Portions prepared', { exact: true }).fill('10');
  await expect(writer.getByRole('region', { name: 'Ingredient use for this batch' })).toContainText('4 kg');
  await writer.getByRole('dialog').getByRole('button', { name: 'Record batch', exact: true }).click();
  await expect(writer.getByRole('dialog')).toHaveCount(0);
  await expect(reader.locator('.stock-card').filter({ hasText: material.name })).toContainText('6 kg');
  await nav(reader, 'Cooking');
  const panel = reader.locator('.cooking-metrics');
  const count = (label, value) => expect(panel.locator('.wx-metric').filter({ has: reader.getByText(label, { exact: true }) }).locator('strong')).toHaveText(String(value));
  await count('Remaining', 10);
  await expect(reader.locator('li').filter({hasText:'Live test half serving'})).toContainText('5 available');
  const { order: opened } = await saveFromWriter('/api/orders', { orderType: 'takeaway', items: [{ menuItemId: dish.id, quantity: 3 }] });
  await count('Reserved', 3);
  await count('Remaining', 7);
  await saveFromWriter(`/api/orders/${opened.id}/pay`, { method: 'cash' });
  await count('Sold', 3);
  await count('Reserved', 0);
  await writer.getByRole('button', { name: 'Record wastage', exact: true }).click();
  await writer.getByLabel('Portions discarded', { exact: true }).fill('2');
  await writer.getByLabel('Reason for wastage', { exact: true }).fill('End of service');
  await writer.getByRole('dialog').getByRole('button', { name: 'Record wastage', exact: true }).click();
  await count('Wastage', 2);
  await count('Remaining', 5);
  await reader.screenshot({ path: resolve(output, 'cooking-mobile.png') });
  record('Cooking correctly updated prepared, reserved, sold, remaining and waste across sessions');

  await nav(writer, 'Finance');
  await nav(reader, 'Finance');
  const closeout = reader.getByRole('region', { name: 'Daily closeout' });
  await expect(closeout.getByRole('row', { name: new RegExp(dish.name) })).toContainText('3');
  await expect(closeout.getByText('Live test salary category', { exact: true })).toHaveCount(0);
  await saveFromWriter('/api/expenses', { date: day(0), category: 'Live test salary category', description: 'Live closeout salary', amountPaise: 2000 });
  await expect(closeout.getByText('Live test salary category', { exact: true })).toBeVisible();
  await expect(closeout.getByText('Recorded food cost', { exact: true })).toBeVisible();
  await expect(closeout.getByText('Recorded wastage cost', { exact: true })).toBeVisible();
  await expect(closeout.getByText('operating margin', { exact: false })).toBeVisible();
  await expect(closeout.locator('.finance-daily-investment')).toContainText('₹840');
  await expect(writer.getByRole('region', { name: 'Daily closeout' }).getByText('Live test salary category', { exact: true })).toBeVisible();
  const csv = writer.waitForEvent('download');
  await writer.getByRole('button', { name: 'Export closeout CSV', exact: true }).click();
  const exportFile = await csv;
  assert.match(exportFile.suggestedFilename(), /^plateora-closeout-\d{4}-\d{2}-\d{2}\.csv$/);
  const csvText = await readFile(await exportFile.path(), 'utf8');
  assert.match(csvText, /"Record date","Category","Payee","Reference","Tax \(INR\)"/);
  assert.ok(csvText.includes('"Expense records","Live closeout salary","20"'));
  assert.ok(csvText.includes('"Purchase bills","VERIFY-LIVE-001","840"'));
  assert.ok(csvText.includes('"Total purchases and expenses","980"'));
  await reader.screenshot({ path: resolve(output, 'finance-closeout-mobile.png'), fullPage: true });
  await writer.screenshot({ path: resolve(output, 'finance-closeout-desktop.png'), fullPage: true });
  record('Daily closeout displayed recorded food cost, waste and margin, updated after an expense from a second session, and exported CSV');
  await writer.getByRole('button', { name: 'Expenses', exact: true }).click();
  await expect(writer.getByRole('heading', { name: 'Expense categories', exact: true })).toBeVisible();
  await expect(writer.getByText('Live test kitchen fuel', { exact: true })).toBeVisible();
  await writer.getByRole('button', { name: 'Purchases & payables', exact: true }).click();
  const investment = writer.locator('.finance-investment');
  await expect(investment).toContainText(material.name);
  await expect(investment).toContainText('₹840');
  await writer.screenshot({ path: resolve(output, 'finance-desktop.png') });
  record('Finance shows the recorded expense and ₹840 received investment by product');

  await nav(writer, 'Inventory');
  await writer.getByRole('button', { name: 'Closing stock', exact: true }).click();
  await writer.getByRole('row', { name: new RegExp(material.name) }).getByRole('button', { name: 'Record physical count' }).click();
  await writer.getByLabel('Counted quantity (kg)', { exact: true }).fill('0.5');
  await writer.getByRole('button', { name: 'Save count', exact: true }).click();
  await expect(writer.getByRole('dialog')).toHaveCount(0);
  await nav(reader, 'Dashboard');
  await expect(reader.getByRole('region', { name: 'Live service' }).getByRole('button', { name: /^Low stock/ })).toBeVisible();
  record('A closing stock count updates on-hand stock and triggers the live low-stock notice');

  for (const [theme, label] of [['white', 'White'], ['current', 'Current'], ['blue-white', 'Blue & White'], ['dark', 'Dark']]) {
    await reader.getByRole('combobox', { name: 'Choose application theme', exact: true }).click();
    await reader.getByRole('option', { name: label, exact: true }).click();
    await expect(reader.locator('html')).toHaveAttribute('data-theme', theme);
    for (const width of [390, 1440]) {
      await reader.setViewportSize({ width, height: 900 });
      for (const page of ['Inventory', 'Purchases', 'Cooking', 'Finance', 'Dashboard']) {
        await nav(reader, page);
        await expect(reader.locator('.main-content h1')).toBeVisible();
        await fits(reader, `${theme}/${width}/${page}`);
      }
    }
  }
  await writer.goto(base);
  await nav(writer, 'Inventory');
  await writer.screenshot({ path: resolve(output, 'inventory-desktop.png') });
  assert.deepEqual(errors, []);
  record('Five workspaces fit desktop and mobile in all four themes');
  await writeFile(resolve(output, 'browser-verification.json'), JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  await Promise.all([writer.screenshot({ path: resolve(output, 'writer-failure.png') }), reader.screenshot({ path: resolve(output, 'reader-failure.png') })]);
  throw error;
} finally {
  await browser.close();
  for (const callback of cleanup) await callback();
}
