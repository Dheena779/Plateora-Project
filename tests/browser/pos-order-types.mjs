import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { fixture, ok } from '../service-fixture.mjs';

const cleanup = [];
const assetsDir = resolve(process.env.MALAR_TEST_WEB_ASSETS || 'dist');
const f = await fixture({after: callback => cleanup.push(callback)}, ':memory:', {assetsDir});
let browser;

try {
  const item = ok(await f.write('/api/menu', {
    name: 'Layout test takeaway', category: 'Tests', pricePaise: 30000, taxBps: 600,
  })).item;
  const {tables} = ok(await f.get('/api/bootstrap'));
  const {order} = ok(await f.write('/api/orders', {
    orderType: 'dine-in', tableId: tables.find(table => table.status === 'available').id,
    items: [{menuItemId: item.id, quantity: 1}],
  }));
  await new Promise(done => f.app.server.listen(0, '127.0.0.1', done));
  browser = await chromium.launch({executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page = await browser.newPage({viewport: {width: 1440, height: 900}, reducedMotion: 'reduce'});
  await page.goto('http://127.0.0.1:' + f.app.server.address().port);
  const legacyDraft = 'malar-draft:previous-user:previous-outlet:new';
  const draftContents = JSON.stringify({items: [{menuItemId: item.id, quantity: 2}]});
  await page.evaluate(({key, value}) => localStorage.setItem(key, value), {key: legacyDraft, value: draftContents});
  await page.reload();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('plateora-draft:previous-user:previous-outlet:new'))).toBe(draftContents);
  assert.equal(await page.evaluate(key => localStorage.getItem(key), legacyDraft), null);
  await page.getByLabel('Username', {exact: true}).fill(f.owner.user.username);
  await page.getByLabel('Password', {exact: true}).fill('Plateora123!');
  await page.getByRole('button', {name: 'Sign in', exact: true}).click();
  await page.getByRole('navigation', {name: 'Main navigation'}).getByRole('button', {name: 'Point of sale', exact: true}).click();
  const group = page.getByRole('group', {name: 'Order type', exact: true});
  await expect(group).toBeVisible();
  await expect(group.getByRole('button')).toHaveCount(2);

  async function checkFit(width, height, theme) {
    const result = await group.evaluate(element => {
      const box = element.getBoundingClientRect();
      const buttons = [...element.querySelectorAll('button')];
      const violations = buttons.flatMap((button, index) => {
        const bounds = button.getBoundingClientRect();
        const previous = buttons[index - 1]?.getBoundingClientRect();
        const label = button.querySelector('span') ??
          [...button.childNodes].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
        const text = document.createRange();
        text.selectNodeContents(label);

        return [
          bounds.left < box.left || bounds.right > box.right || bounds.top < box.top || bounds.bottom > box.bottom
            ? button.textContent.trim() + ' escapes the selector' : null,
          previous && previous.right > bounds.left ? button.textContent.trim() + ' overlaps another button' : null,
          [...text.getClientRects()].some(rect => rect.left < bounds.left || rect.right > bounds.right)
            ? button.textContent.trim() + ' label overflows' : null,
        ].filter(Boolean);
      });
      return {violations, group: Math.round(box.width), documentWidth: document.documentElement.scrollWidth};
    });
    assert.deepEqual(result.violations, [], `${width}x${height} ${theme} with ${result.group}px selector`);
    assert.ok(result.documentWidth <= width + 1, 'No page overflow');
  }

  const output = resolve('.test-results/pos-order-types');
  await mkdir(output, {recursive: true});
  for (const [width, height] of [[619,533], [581,533], [768,600], [320,620], [1440,900]]) {
    await page.setViewportSize({width, height});
    for (const theme of ['White', 'Current', 'Blue & White', 'Dark']) {
      await page.getByRole('combobox', {name:'Choose application theme'}).click();
      await page.getByRole('option', {name:theme, exact:true}).click();
      await checkFit(width, height, theme);
      for (const name of ['Takeaway', 'Dine-in']) {
        const button = group.getByRole('button', {name, exact:true});
        await button.click();
        await expect(button).toHaveAttribute('aria-pressed', 'true');
      }
      if (width === 619 && theme === 'White') {
        const takeaway = group.getByRole('button', {name:'Takeaway', exact:true});
        await takeaway.press('Space');
        await expect(takeaway).toHaveAttribute('aria-pressed', 'true');
        await group.screenshot({path: resolve(output, 'order-types-619.png')});
      }
    }
  }
  await page.getByRole('navigation',{name:'Main navigation'}).getByRole('button',{name:'Orders',exact:true}).click();
  await page.getByRole('button',{name:`View order ${order.number}`,exact:true}).click();
  await page.getByRole('button',{name:'Edit in POS',exact:true}).click();
  const totals = page.locator('.order-totals');
  await expect(totals.getByText('Grand Total',{exact:true})).toBeVisible();

  const checkoutTheme = page.getByRole('combobox',{name:'Choose application theme'});
  await checkoutTheme.click();
  await page.getByRole('option',{name:'White',exact:true}).click();
  for (const [width, height] of [[505,533], [580,533], [619,533], [1024,600], [1440,900]]) {
    await page.setViewportSize({width,height});
    const result = await totals.evaluate(element => {
      const panel = element.closest('.order-panel');
      const actions = panel.querySelector('.order-actions');
      const panelBox = panel.getBoundingClientRect();
      const totalsBox = element.getBoundingClientRect();
      const actionsBox = actions.getBoundingClientRect();
      const styles = getComputedStyle(panel);
      return {
        background: styles.backgroundColor,
        totalsBackground: getComputedStyle(element).backgroundColor,
        actionsBackground: getComputedStyle(actions).backgroundColor,
        panelHeight: panelBox.height,
        panelScroll: panel.scrollHeight,
        actionsCoveredByPanel: actionsBox.bottom <= panelBox.top + panel.scrollHeight + 1 &&
          (styles.overflowY !== 'visible' || actionsBox.bottom <= panelBox.bottom + 1),
        actionsBelowTotals: actionsBox.top >= totalsBox.bottom - 1,
      };
    });
    assert.ok(result.actionsCoveredByPanel, `Billing panel at ${width}x${height}: ${JSON.stringify(result)}`);
    assert.ok(result.actionsBelowTotals, 'The payment actions must not overlap the total');
    await page.getByRole('button',{name:'Settle bill',exact:true}).scrollIntoViewIfNeeded();
    await expect(page.getByRole('button',{name:'Settle bill',exact:true})).toBeInViewport();
    if (width === 505) await page.screenshot({path: resolve(output, 'billing-505.png')});
  }
  console.log('PASS POS order types fit at the reported size, four additional viewport sizes, and in all four themes');
} finally {
  await browser?.close();
  for (const callback of cleanup.reverse()) await callback();
}
