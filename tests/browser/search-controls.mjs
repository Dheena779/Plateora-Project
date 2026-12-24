import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { startWebReview } from '../../scripts/start-web-review.mjs';
import { fixture, ok } from '../service-fixture.mjs';

const cleanup = [];
const f = await fixture({after: callback => cleanup.push(callback)}, ':memory:', {assetsDir: resolve('dist')});
let browser;

async function checkSearch(input, {keyboard = false} = {}) {
  await input.fill('');
  await input.blur();
  const frame = input.locator('..');
  await expect(frame).not.toHaveCSS('outline-style', 'solid');
  if (keyboard) {
    await input.focus();
    await input.press('Shift+Tab');
    await expect(input).not.toBeFocused();
    await input.page().keyboard.press('Tab');
    await expect(input).toBeFocused();
  } else {
    await input.click();
  }
  await expect(input).toHaveCSS('outline-style', 'none');
  await expect(input).toHaveCSS('border-top-width', '0px');
  await expect(input).toHaveCSS('box-shadow', 'none');
  await expect(frame).toHaveCSS('outline-width', '2px');
  await expect(frame).toHaveCSS('outline-offset', '-2px');
  await input.pressSequentially('test search');
  await expect(input).toHaveValue('test search');
  await expect(input).toBeFocused();
  await expect(input).toHaveCSS('outline-style', 'none');
  await expect(frame).toHaveCSS('outline-style', 'solid');
  await expect(frame).toHaveCSS('box-shadow', 'none');

  const overlaps = await frame.evaluate(element => {
    const input = element.querySelector('input').getBoundingClientRect();
    const wrapper = element.getBoundingClientRect();
    return input.width <= 16 || input.left < wrapper.left || input.right > wrapper.right ||
      [...element.querySelectorAll(':scope > svg, :scope > kbd, :scope > button')].some(neighbor => {
        const bounds = neighbor.getBoundingClientRect();
        return bounds.width > 0 && bounds.right > input.left + 1 && bounds.left < input.right - 1;
      });
  });
  assert.equal(overlaps, false, 'the input fits between the search controls: ' + await input.getAttribute('aria-label') + ' ' + JSON.stringify(await frame.boundingBox()));
}

try {
  ok(await f.write('/api/menu', {name: 'Test search dish', category: 'Biryani', pricePaise: 20000}));
  await new Promise(done => f.app.server.listen(0, '127.0.0.1', done));
  const backend = 'http://127.0.0.1:' + f.app.server.address().port;
  const review = await startWebReview({port: 0, env: {MALAR_WEB_ORIGIN: backend}});
  cleanup.push(() => review.close());
  const webOrigin = 'http://127.0.0.1:' + review.httpServer.address().port;
  const sessionResponse = await fetch(webOrigin + '/api/session');
  assert.equal(sessionResponse.status, 401);
  browser = await chromium.launch({executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  await page.goto(webOrigin);
  await page.getByLabel('Username', {exact: true}).fill(f.owner.user.username);
  await page.getByLabel('Password', {exact: true}).fill('Plateora123!');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await expect(page.locator('.app-shell')).toBeVisible();
  const session = await page.request.get(webOrigin + '/api/session');
  assert.equal(session.status(), 200);
  assert.equal((await session.json()).user.id, f.owner.user.id);
  const nav = page.getByRole('navigation', {name: 'Main navigation'});
  await nav.getByRole('button', {name:'Point of sale',exact:true}).click();
  const searchMenu = page.getByRole('textbox', {name: 'Search menu'});
  const clearMenu = page.getByRole('button', {name: 'Clear menu search'});
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({width, height: 900});
    for (const theme of ['Plateora', 'White', 'Current', 'Blue & White', 'Black & White', 'Pink', 'Dark']) {
      await page.getByRole('combobox', {name: 'Choose application theme'}).click();
      await page.getByRole('option', {name: theme, exact: true}).click();
      await checkSearch(searchMenu);
      await expect(page.getByText('Test search dish', {exact: true})).toBeVisible();
      await clearMenu.click();
      await expect(searchMenu).toHaveValue('');
      await expect(searchMenu).toBeFocused();
    }
  }

  await page.setViewportSize({width: 1440, height: 900});
  for (const [view, label] of [['Orders', 'Search orders'], ['Inventory', 'Search materials'], ['Tasks & issues', 'Search tasks']]) {
    await nav.getByRole('button', {name: view, exact: true}).click();
    await checkSearch(page.getByRole('textbox', {name: label, exact: true}), {keyboard: true});
  }

  await nav.getByRole('button', {name: 'Inventory', exact: true}).click();
  const searchMaterials = page.getByRole('textbox', {name: 'Search materials', exact: true});
  for (const theme of ['Current', 'Blue & White', 'Dark', 'White']) {
    await page.getByRole('combobox', {name: 'Choose application theme'}).click();
    await page.getByRole('option', {name: theme, exact: true}).click();
    await checkSearch(searchMaterials, {keyboard: true});
  }
  const output = resolve('.test-results/search-controls');
  await mkdir(output, {recursive: true});
  await searchMaterials.locator('..').screenshot({path: resolve(output, 'inventory-focus.png')});
  console.log('PASS single outer search border, click and Tab focus, seven themes, and narrow POS layouts');
} finally {
  await browser?.close();
  for (const callback of cleanup.reverse()) await callback();
}
