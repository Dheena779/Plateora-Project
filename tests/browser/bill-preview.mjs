import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture, ok } from '../service-fixture.mjs';

const cleanup = [];
const test = await fixture({ after: fn => cleanup.push(fn) }, ':memory:', { assetsDir: resolve(process.env.MALAR_TEST_WEB_ASSETS || 'dist') });
const output = resolve('.test-results/bill-preview');
await mkdir(output, { recursive: true });

const brand = 'Chennai Biryani House';
const outlet = 'Mylapore Outlet';
const address = '14 Temple Road, Chennai';
const phone = '9876543201';
const email = 'counter@example.test';
const gstin = '33AAACB2894G1Z9';
const dish = 'Chicken biryani';

ok(await test.write('/api/restaurant-profile', {
  display_name: brand,
  contact_name: 'QA Counter',
  phone,
  email,
  website: 'https://example.test',
  outletName: outlet,
  outletAddress: address,
}, test.owner, 'PATCH'));
ok(await test.write('/api/outlet-settings', {
  taxConfig: { enabled: true, priceMode: 'exclusive', rateSource: 'outlet', cgstBps: 250, sgstBps: 250, gstin },
}, test.owner, 'PATCH'));
ok(await test.write('/api/payment-settings', {
  manualUpi: { enabled: true, upiId: 'testmerchant@upi', payeeName: brand },
}, test.owner, 'PATCH'));
const food = ok(await test.write('/api/menu', {
  name: dish,
  category: 'Rice and biryani',
  pricePaise: 20000,
  vegetarian: false,
  preparationMode: 'kitchen',
  takeawayPackagingFeePaise: 1250,
})).item;
const bootstrap = () => test.get('/api/bootstrap').then(ok);
const table = (await bootstrap()).tables.find(row => row.status === 'available');
assert.ok(table, 'Seed restaurant needs an available table');
const { order } = ok(await test.write('/api/orders', {
  orderType: 'dine-in',
  tableId: table.id,
  items: [{ menuItemId: food.id, quantity: 1 }],
}));
assert.equal(order.totalPaise, 21000);
const roundingOrders = [];
for (const [name, pricePaise, originalPaise, adjustment, amount] of [
  ['Round up dish', 20080, 21084, 16, '+₹0.16'],
  ['Round down dish', 20110, 21116, -16, '-₹0.16'],
]) {
  const item = ok(await test.write('/api/menu', {
    name, category: 'Tests', pricePaise, preparationMode: 'kitchen',
  })).item;
  const roundedOrder = ok(await test.write('/api/orders', {
    orderType: 'takeaway', items: [{menuItemId: item.id, quantity: 1}],
  })).order;
  assert.equal(roundedOrder.totalPaise, originalPaise);
  roundingOrders.push({order: roundedOrder, adjustment, amount});
}
const sampleDelivery = ok(await test.write('/api/integrations/simulate')).order;

const { app } = test;
await new Promise(done => app.server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${app.server.address().port}`;
let browser;
try {
  browser = await chromium.launch({
    executablePath: process.env.MALAR_CHROME_EXECUTABLE || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(error.message));
  await page.addInitScript(() => {
    window.previewPrintCalls = [];
    window.tokenPrintCalls = [];
    window.print = () => {
      const receipt = document.querySelector('.print-sheet [data-print-copy="customer-receipt"]');
      window.previewPrintCalls.push(receipt?.textContent || '');
      const token = document.querySelector('.print-sheet [data-print-copy="collection-token"]');
      if (token) window.tokenPrintCalls.push(token.textContent);
    };
  });
  const printCalls = () => page.evaluate(() => window.previewPrintCalls);
  const savedOrder = async () => (await bootstrap()).orders.find(row => row.id === order.id);
  const preview = page.getByRole('dialog', { name: 'Bill preview', exact: true });
  const orderDetail = page.getByRole('dialog', { name: `Order ${order.number}`, exact: true });
  const payment = page.getByRole('dialog', { name: 'Settle the bill', exact: true });
  const nav = name => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name, exact: true });
  const openOrder = () => page.getByRole('button', { name: `View order ${order.number}`, exact: true }).click();
  const back = name => preview.getByRole('button', { name, exact: true }).click();

  async function checkBill(status) {
    await expect(preview).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    const receipt = preview.locator('[data-print-copy="customer-receipt"]');
    for (const detail of [brand, outlet, address, phone, email, gstin, order.number, dish, 'CGST', 'SGST', 'Grand Total', status]) {
      await expect(receipt).toContainText(detail, { ignoreCase: true });
    }
    await expect(receipt.locator('dt')).toHaveText(['Subtotal','CGST','SGST','Grand Total']);
    await expect(receipt.locator('.bill-reference time')).toBeVisible();
    await expect(receipt.locator('.bill-identity > :nth-child(2)')).toHaveText(address);
    await expect(receipt.locator('.bill-identity > :nth-child(3)')).toHaveText(`Mobile: ${phone}`);
    await expect(receipt.getByRole('columnheader')).toHaveText(['S.No.','Item name','Qty','Rate','Amount']);
    await expect(receipt.locator('> :last-child')).toHaveText('Thank you. Visit again!');
    await expect(receipt.locator('.bill-reference')).not.toContainText(table.name);
    await expect(receipt).not.toContainText(/Taken by:|Payment recorded by:/i);
    await expect(receipt.getByText(/^₹\s*200(?:\.00)?$/).first()).toBeVisible();
    await expect(receipt.getByText(/^₹\s*5(?:\.00)?$/).first()).toBeVisible();
    await expect(receipt.getByText(/^₹\s*210(?:\.00)?$/).first()).toBeVisible();
    await expect(receipt).not.toContainText(/simulated delivery order|payment not yet recorded/i);
    await expect(preview.getByRole('button', { name: 'Print bill', exact: true })).toBeVisible();
  }

  await page.goto(base);
  await page.getByLabel('Username', { exact: true }).fill('owner');
  await page.getByLabel('Password', { exact: true }).fill('Plateora123!');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();

  await nav('Dashboard').click();
  const themePicker = page.getByRole('combobox', { name: 'Choose application theme' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'plateora');
  await expect(themePicker).toContainText('Plateora');
  await expect(page.locator('.sidebar')).toHaveCSS('background-color', 'rgb(30, 27, 75)');
  await expect(page.locator('.sidebar .nav-item.active')).toHaveCSS('background-color', 'rgb(255, 122, 0)');
  await expect(page.locator('html')).toHaveCSS('font-family', /Poppins/);
  const licence = page.locator('.dash-heading').getByRole('button', { name: 'Features & licence' });
  for (const [label, id] of [['White','white'], ['Blue & White','blue-white'], ['Current','current'], ['Dark','dark'], ['Black & White','black-white'], ['Pink','pink']]) {
    await themePicker.click();
    await page.getByRole('option', { name: label, exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', id);
    await licence.hover();
    await expect(licence).toHaveCSS('color', 'rgb(255, 255, 255)');
    await licence.focus();
    await page.mouse.move(0, 0);
    await expect(licence).toHaveCSS('color', 'rgb(255, 255, 255)');
    if (id === 'pink') {
      await expect(page.locator('.sidebar')).toHaveCSS('background-color', 'rgb(74, 34, 59)');
      await expect(page.locator('html')).toHaveCSS('--theme-primary', '#a12563');
      await expect(page.locator('.sidebar .nav-item.active')).toHaveCSS('color', 'rgb(255, 255, 255)');
    }
    if (id === 'black-white') {
      await expect(page.locator('html')).toHaveCSS('--theme-primary', '#a64926');
      await expect(page.locator('.sidebar')).toHaveCSS('background-color', 'rgb(21, 21, 21)');
      await expect(page.locator('.sidebar .nav-item.active')).toHaveCSS('color', 'rgb(255, 255, 255)');
      await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
    }
  }
  await themePicker.click();
  await page.getByRole('option', { name: 'White', exact: true }).click();
  console.log('PASS Dashboard licence text remains readable across all six themes');

  const dateButton = page.getByRole('button', { name: 'Choose date range' });
  await expect(dateButton).toBeVisible();
  const dateBox = await dateButton.boundingBox();
  const toolbarBox = await page.locator('.dash-toolbar').boundingBox();
  assert.ok(Math.abs(toolbarBox.x + toolbarBox.width - dateBox.x - dateBox.width) < 24);
  await nav('Orders').click();
  await page.getByRole('button', { name: `View order ${sampleDelivery.number}`, exact: true }).click();
  await page.getByRole('button', { name: 'Preview bill', exact: true }).click();
  const sampleDocument = preview.locator('[data-print-copy="customer-receipt"]');
  await expect(sampleDocument).not.toContainText(/simulated|payment not yet recorded/i);
  await preview.getByRole('button', { name: 'Print bill', exact: true }).click();
  await expect.poll(async () => (await printCalls()).length).toBe(1);
  assert.doesNotMatch((await printCalls())[0], /simulated|payment not yet recorded/i);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('afterprint'));
    window.previewPrintCalls = [];
    window.tokenPrintCalls = [];
  });
  await back('Back to bill');
  await page.getByRole('button', { name: 'Delete order', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: 'Delete this order?' });
  await expect(confirmation.getByRole('button', { name: 'Delete order', exact: true })).toBeDisabled();
  await confirmation.getByLabel('Reason for deletion').fill('Remove preview test delivery');
  await confirmation.getByRole('button', { name: 'Delete order', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  await expect(page.getByRole('button', { name: `View order ${sampleDelivery.number}`, exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Deleted', exact: true }).click();
  await expect(page.getByRole('button', { name: `View order ${sampleDelivery.number}`, exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^Open(?:\s+\d+)?$/ }).click();
  console.log('PASS Dashboard period sits at right and simulated receipt is clean in preview and print; deleted order moves to its history filter');
  for (const {order: candidate, adjustment, amount} of roundingOrders) {
    await page.getByRole('button', {name: `View order ${candidate.number}`, exact: true}).click();
    await page.getByRole('button', {name: 'Preview bill', exact: true}).click();
    await preview.getByRole('button', {name: 'Edit open bill', exact: true}).click();
    const currentBill = page.getByRole('dialog', {name: `Order ${candidate.number}`,exact:true});
    const round = currentBill.getByLabel('Round to nearest rupee', {exact: true});
    await round.check();
    await expect.poll(async () => (await bootstrap()).orders.find(row => row.id === candidate.id)?.roundOffPaise).toBe(adjustment);
    const saved = (await bootstrap()).orders.find(row => row.id === candidate.id);
    assert.equal(saved.roundOffPaise, adjustment);
    assert.equal(saved.taxPaise, candidate.taxPaise);
    assert.equal(saved.totalPaise, 21100);
    await page.getByRole('button', {name: 'Preview bill', exact: true}).click();
    const totals = preview.locator('.bill-totals');
    await expect(totals.locator('dt')).toHaveText(['Subtotal', 'CGST', 'SGST', 'Round-off', 'Grand Total']);
    await expect(totals.locator('div').filter({hasText: 'Round-off'}).locator('dd')).toHaveText(amount);
    await expect(totals.locator('.print-total dd')).toHaveText('₹211');
    await preview.locator('.bill-document').screenshot({path: resolve(output, adjustment > 0 ? 'round-up.png' : 'round-down.png')});
    await back('Back to bill');
    await currentBill.getByRole('button', {name:'Close dialog',exact:true}).click();
  }
  console.log('PASS nearest rupee adjusts up or down, keeps tax unchanged, and preview shows one tax breakdown and a signed round-off');

  await openOrder();
  await orderDetail.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await checkBill('Draft bill');
  assert.equal((await savedOrder()).paymentStatus, 'unpaid');
  assert.deepEqual(await printCalls(), []);
  await page.screenshot({ path: resolve(output, 'order-bill-preview.png') });
  await back('Back to bill');
  await expect(orderDetail).toBeVisible();
  console.log('PASS Orders shows the complete unpaid bill without printing or settling it');

  await orderDetail.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await preview.getByRole('button', { name: 'Edit open bill', exact: true }).click();
  await page.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await checkBill('Draft bill');
  await back('Back to bill');
  await expect(orderDetail).toBeVisible();
  assert.deepEqual(await printCalls(), []);
  console.log('PASS Orders returns to the editable bill after previewing');

  await page.getByRole('button', { name: 'Settle bill', exact: true }).click();
  await payment.getByRole('button', { name: 'Card', exact: true }).click();
  await payment.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await checkBill('Draft bill');
  assert.equal((await savedOrder()).paymentStatus, 'unpaid');
  assert.deepEqual(await printCalls(), []);
  await back('Back to payment');
  await expect(payment.getByRole('button', { name: 'Card', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await payment.getByRole('button', { name: 'UPI', exact: true }).click();
  await expect(payment.getByAltText(/Bill-specific UPI QR/)).toBeVisible();
  await payment.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await back('Back to payment');
  await expect(payment.getByAltText(/Bill-specific UPI QR/)).toBeVisible();
  assert.deepEqual(await printCalls(), []);
  await payment.getByRole('button', { name: 'Cash', exact: true }).click();
  await payment.getByRole('button', { name: 'Record payment & print', exact: true }).click();
  await expect.poll(async () => (await savedOrder()).paymentStatus).toBe('paid');
  assert.equal((await savedOrder()).totalPaise, 21000);
  await expect.poll(async () => (await printCalls()).length).toBe(1);
  assert.deepEqual(await page.evaluate(() => window.tokenPrintCalls), []);
  await page.evaluate(() => { window.previewPrintCalls = []; });
  console.log('PASS Settlement preview preserves the chosen method and waits for payment confirmation');

  await nav('Orders').click();
  await page.getByRole('button', { name: 'Paid', exact: true }).click();
  await openOrder();
  await orderDetail.getByRole('button', { name: 'Preview bill', exact: true }).click();
  await checkBill('Payment receipt');
  assert.deepEqual(await printCalls(), []);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(preview).toBeVisible();
  const box = await preview.boundingBox();
  assert.ok(box.x >= 0 && box.x + box.width <= 391, JSON.stringify(box));
  await page.screenshot({ path: resolve(output, 'paid-receipt-mobile.png') });
  await preview.getByRole('button', { name: 'Print bill', exact: true }).click();
  await expect.poll(async () => (await printCalls()).length).toBe(1);
  const [printed] = await printCalls();
  assert.doesNotMatch(printed, /simulated delivery order|payment not yet recorded|Taken by:|Payment recorded by:/i);
  assert.ok(!printed.includes(table.name), 'The printed customer bill omits the table');
  assert.ok(printed.trimEnd().endsWith('Thank you. Visit again!'), 'The thank-you message ends the printed bill');
  for (const detail of [brand, outlet, address, phone, email, gstin, dish, 'CGST', 'SGST', '210']) {
    assert.ok(printed.includes(detail), `Missing from printed customer receipt: ${detail}`);
  }
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('.print-sheet .bill-document')).toBeVisible();
  await expect(preview).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await page.emulateMedia({ media: 'screen' });
  await expect(preview).toBeVisible();
  assert.deepEqual(pageErrors, []);
  console.log('PASS Paid receipt fits mobile and sends the same details to the printer from Print bill');

  await preview.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await orderDetail.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 900 });
  await nav('Point of sale').click();
  await page.getByRole('button', { name: 'Start a new order' }).click();
  await page.getByRole('button', { name: 'Delivery', exact: true }).click();
  await page.getByRole('button', { name: 'Takeaway', exact: true }).click();
  const addDish = page.getByRole('button', { name: new RegExp(`^Add ${dish},`) });
  await addDish.click();
  await addDish.click();
  const fee = page.locator('.order-totals > div', { hasText: 'Packaging fee' });
  await page.setViewportSize({ width: 1024, height: 640 });
  await expect(page.locator('.order-lines')).toHaveCSS('overflow-y', 'visible');
  const panel = page.locator('.order-panel');
  await expect(panel).toHaveCSS('overflow-y', 'auto');
  const fits = await panel.evaluate(element => {
    const viewport = document.querySelector('.main-content').getBoundingClientRect();
    const cart = element.getBoundingClientRect();
    return cart.bottom <= viewport.bottom + 2 && cart.right <= viewport.right + 2;
  });
  assert.ok(fits, 'Cart fits vertically and horizontally in the POS viewport');
  await expect(fee).toContainText('₹25');
  await page.getByRole('button', { name: 'Send to kitchen', exact: true }).click();
  await page.getByRole('button', { name: 'Settle bill', exact: true }).click();
  await payment.getByRole('button', { name: 'Preview bill', exact: true }).click();
  const takeawayReceipt = preview.locator('[data-print-copy="customer-receipt"]');
  await expect(takeawayReceipt.getByText('Packaging fee', { exact: true })).toBeVisible();
  await expect(takeawayReceipt.getByText('₹446.25', { exact: true })).toBeVisible();
  await back('Back to payment');
  await payment.getByRole('button', { name: 'Cash', exact: true }).click();
  await payment.getByRole('button', { name: 'Record payment & print', exact: true }).click();
  const paidTakeaway = async () => (await bootstrap()).orders.find(row => row.packagingFeePaise === 2500);
  await expect.poll(async () => (await paidTakeaway())?.collectionStatus).toBe('awaiting_kitchen');
  await expect.poll(() => page.evaluate(() => window.tokenPrintCalls.length)).toBe(1);
  const takeaway = await paidTakeaway();
  const [token] = await page.evaluate(() => window.tokenPrintCalls);
  for (const value of [brand, takeaway.number, 'S.No.', 'Item name', dish, 'Qty', '2']) assert.ok(token.includes(value));
  assert.match(token, /\d{1,2}:\d{2}/);
  assert.doesNotMatch(token, /₹|GST|Packaging fee|Payment|Total|Note/);
  assert.match((await printCalls()).at(-1), /Packaging fee/);
  await nav('Orders').click();
  await page.getByRole('button', { name: 'Counter pickup', exact: true }).click();
  const pickupOrder = page.getByRole('button', { name: `View order ${takeaway.number}`, exact: true });
  await expect(pickupOrder).toHaveCount(0);
  ok(await test.write(`/api/orders/${takeaway.id}/kitchen`, {status:'ready'}));
  await pickupOrder.click();
  await expect(page.getByRole('button', {name:'Mark collected'})).toHaveCount(0);
  assert.deepEqual(pageErrors, []);
  console.log('PASS Takeaway packaging uses the cart quantity and custom rate on the receipt and at payment');

  await page.getByRole('dialog').getByRole('button', {name:'Close dialog',exact:true}).click();
  await page.setViewportSize({width:1440,height:900});
  await nav('Settings').click();
  await page.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Service & GST',exact:true}).click();
  await page.getByRole('checkbox',{name:'Enable GST on new bills',exact:true}).uncheck();
  await page.getByRole('checkbox',{name:'Automatically round new bills to the nearest rupee'}).check();
  await page.getByRole('checkbox',{name:'Enable takeaway packaging fees'}).check();
  await page.getByRole('button',{name:'Save service and GST settings',exact:true}).click();
  const gstPreview = page.getByRole('dialog', {name:'Preview GST changes'});
  await expect(gstPreview.getByRole('table')).toContainText('GST off');
  assert.equal((await bootstrap()).outlet.taxConfig.enabled, true);
  await gstPreview.getByRole('button', {name:'Confirm and save',exact:true}).click();
  await expect.poll(async () => (await bootstrap()).outlet.automaticRoundOff).toBe(true);
  await nav('Menu management').click();
  await page.getByRole('button',{name:'Add item',exact:true}).click();
  await page.getByLabel('Item name',{exact:true}).fill('Test parcel plate');
  await page.getByLabel('Selling price (₹)',{exact:true}).fill('171.64');
  await page.getByRole('combobox').filter({has:page.getByRole('option',{name:'Custom charge for this item',exact:true})}).selectOption('custom');
  await page.getByLabel('Custom packaging per item (₹)',{exact:true}).fill('7.25');
  const menuCategory = page.getByRole('combobox',{name:'Menu category',exact:true});
  await menuCategory.selectOption(await menuCategory.locator('option').nth(1).getAttribute('value'));
  await page.getByRole('button',{name:'Save item',exact:true}).click();
  await expect.poll(async () => (await bootstrap()).menu.find(item=>item.name==='Test parcel plate')?.takeawayPackagingFeePaise).toBe(725);
  await nav('Point of sale').click();
  await page.getByRole('button',{name:'Start a new order'}).click();
  await page.getByRole('button',{name:'Takeaway',exact:true}).click();
  await page.getByRole('button',{name:/^Add Test parcel plate,/}).click();
  await expect(page.locator('.order-totals .grand-total')).toContainText('₹179');
  await page.getByRole('button',{name:'Send to kitchen',exact:true}).click();
  await page.getByRole('button',{name:'Preview bill',exact:true}).click();
  const roundedReceipt = preview.locator('[data-print-copy="customer-receipt"]');
  await expect(roundedReceipt.locator('dt')).toHaveText(['Subtotal','Packaging fee','Round-off','Grand Total']);
  await expect(roundedReceipt).not.toContainText(/GSTIN|CGST|SGST/);
  await expect(roundedReceipt.getByText(/^₹179(?:\.00)?$/)).toBeVisible();
  console.log('PASS Settings and menu editor apply the per-item fee and round ₹178.89 to ₹179 with GST disabled');


} finally {
  await browser?.close();
  for (const fn of cleanup) await fn();
}
