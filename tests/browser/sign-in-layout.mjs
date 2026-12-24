import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture } from '../service-fixture.mjs';

const cleanup = [];
const f = await fixture({after: callback => cleanup.push(callback)}, ':memory:', {assetsDir: resolve('dist')});
let browser;

try {
  await new Promise(done => f.app.server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch({executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page = await browser.newPage();
  await page.goto('http://127.0.0.1:' + f.app.server.address().port);
  const username = page.getByLabel('Username', {exact: true});
  const password = page.getByLabel('Password', {exact: true});
  const signIn = page.getByRole('button', {name: 'Sign in', exact: true});
  const fit = async ({width, height}) => {
    await page.setViewportSize({width, height});
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(username).toBeInViewport({ratio: 1});
    await expect(password).toBeInViewport({ratio: 1});
    await expect(signIn).toBeInViewport({ratio: 1});
    await expect(page.locator('.login-footnote'), 'Full sign-in content at ' + width + 'x' + height).toBeInViewport({ratio: 1});
    const actual = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    }));
    assert.ok(actual.width <= width + 1 && actual.height <= height + 1,
      'No page overflow at ' + width + 'x' + height + ' (' + actual.width + 'x' + actual.height + ' content)');
  };

  const viewports = [{width: 1920, height: 823}, {width: 1366, height: 600}, {width: 1024, height: 500}, {width: 390, height: 667}];
  for (const viewport of viewports) await fit(viewport);

  await username.fill(f.owner.user.username);
  await password.fill('incorrect@example');
  await expect(password).toHaveAttribute('type', 'password');
  await password.press('Tab');
  const toggle = page.getByRole('button', {name: 'Show password', exact: true});
  await expect(toggle).toBeFocused();
  await toggle.press('Space');
  await expect(password).toHaveAttribute('type', 'text');
  await expect(password).toHaveValue('incorrect@example');
  await page.getByRole('button', {name: 'Hide password', exact: true}).click();
  await expect(password).toHaveAttribute('type', 'password');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await page.route('**/api/login', route => route.fulfill({status: 502, body: 'Gateway unavailable'}), {times: 1});
  await signIn.click();
  await expect(page.getByRole('alert')).toContainText('The workspace server is unavailable');
  for (const viewport of viewports) await fit(viewport);

  await password.fill('Plateora123!');
  await password.press('Enter');
  await expect(page.locator('.app-shell')).toBeVisible();
  console.log('PASS full sign-in layout with and without errors at four viewport sizes, eye control by keyboard and mouse, and successful login');
} finally {
  await browser?.close();
  for (const callback of cleanup.reverse()) await callback();
}
