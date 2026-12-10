import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { webkit } from 'playwright';
import { makeServer } from '../server.mjs';

const directory = mkdtempSync(join(tmpdir(), 'bingo-browser-'));
const profile = join(directory, 'browser-profile');
const server = makeServer({ dataDirectory: join(directory, 'data') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = `http://127.0.0.1:${server.address().port}`;
const errors = [];
let context;
let otherBrowser;
let takingScreenshot = false;
const cache = page => page.evaluate(() => JSON.parse(localStorage.getItem('local-bingo.board.v1')));
const watch = page => {
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    // WebKit's screenshot helper inserts a "body {}" style to sync animations.
    // The production CSP correctly rejects that automation-only inline style.
    if (takingScreenshot && message.text().startsWith('Refused to apply a stylesheet')) return;
    if (message.type() === 'error') errors.push(message.text());
  });
};
async function screenshot(page, path) {
  takingScreenshot = true;
  try { await page.screenshot({ path, fullPage: true }); }
  finally { takingScreenshot = false; }
}
const sync = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const ready = page => page.waitForSelector('#board[aria-busy="false"] .square');

try {
  context = await webkit.launchPersistentContext(profile, { headless: true, viewport: { width: 1280, height: 1100 } });
  let player = await context.newPage();
  watch(player);
  await player.goto(base);
  await ready(player);
  assert.equal(await player.locator('.square').count(), 25);
  assert.equal(await player.locator('.square').nth(12).getAttribute('aria-label'), 'Free, always marked');
  await player.locator('.square').nth(0).click();
  await player.locator('.square').nth(4).click();
  const saved = await cache(player);
  await context.close();
  context = await webkit.launchPersistentContext(profile, { headless: true, viewport: { width: 1280, height: 1100 } });
  player = await context.newPage();
  watch(player);
  await player.goto(base);
  await ready(player);
  assert.deepEqual(await cache(player), saved, 'board and marks survive a complete browser restart');

  otherBrowser = await webkit.launch();
  const other = await otherBrowser.newContext();
  const otherPlayer = await other.newPage();
  watch(otherPlayer);
  await otherPlayer.goto(base);
  await ready(otherPlayer);
  const otherCache = await cache(otherPlayer);
  assert.notDeepEqual(otherCache.board, saved.board, 'a separate browser gets its own layout');
  assert.equal(otherCache.selected.filter(Boolean).length, 1);

  const tab = await context.newPage();
  watch(tab);
  await tab.goto(base);
  await ready(tab);
  await player.locator('.square').nth(1).click();
  await tab.waitForFunction(() => document.querySelectorAll('.square')[1].getAttribute('aria-pressed') === 'true');
  assert.deepEqual(await cache(tab), await cache(player), 'tabs synchronize marks');
  for (const index of [2, 3]) await player.locator('.square').nth(index).click();
  assert.match(await player.locator('#bingo-status').textContent(), /Bingo! 1 completed line/);
  await player.locator('.square').nth(2).click();
  assert.equal(await player.locator('#bingo-status').textContent(), '');

  const beforeNew = await cache(player);
  await player.getByRole('button', { name: 'New board', exact: true }).click();
  await player.getByRole('button', { name: 'Keep playing' }).click();
  assert.deepEqual(await cache(player), beforeNew);
  await player.getByRole('button', { name: 'New board', exact: true }).click();
  await player.getByRole('button', { name: 'Deal new board', exact: true }).click();
  assert.equal((await cache(player)).selected.filter(Boolean).length, 1);

  const admin = await other.newPage();
  watch(admin);
  await admin.goto(base + '/admin');
  await admin.waitForSelector('#create-set:enabled');
  await admin.getByRole('button', { name: '+ Create a set', exact: true }).click();
  await admin.getByLabel('Set name', { exact: true }).fill('Browser test set');
  const phrases = Array.from({ length: 28 }, (_, index) => `A ridiculous browser prediction ${index + 1}`);
  await admin.getByLabel('Phrases', { exact: true }).fill(phrases.join('\n'));
  await admin.getByRole('button', { name: 'Create set', exact: true }).click();
  await admin.waitForFunction(() => document.querySelector('#admin-status').textContent.startsWith('Set created.'));
  const beforeInactiveEdit = await cache(player);
  await admin.getByLabel('Set name', { exact: true }).fill('Updated inactive set');
  await admin.getByRole('button', { name: 'Save changes', exact: true }).click();
  await admin.waitForFunction(() => document.querySelector('#admin-status').textContent === 'Changes saved.');
  await sync(player);
  assert.deepEqual(await cache(player), beforeInactiveEdit, 'inactive edits preserve the board');
  await admin.getByRole('button', { name: 'Make active', exact: true }).click();
  await admin.getByRole('button', { name: 'Switch set', exact: true }).click();
  await admin.waitForFunction(() => document.querySelector('#admin-status').textContent.startsWith('Active set switched.'));
  await sync(player);
  await player.waitForFunction(() => document.querySelector('#set-name').textContent === 'Updated inactive set');
  const activated = await cache(player);
  assert.notEqual(activated.game.version, beforeInactiveEdit.game.version);
  assert.equal(activated.selected.filter(Boolean).length, 1);
  assert(activated.board.every((phrase, index) => index === 12 || phrases.includes(phrase)));
  await sync(otherPlayer);
  await otherPlayer.waitForFunction(() => document.querySelector('#set-name').textContent === 'Updated inactive set');
  assert.equal((await cache(otherPlayer)).selected.filter(Boolean).length, 1);

  await player.locator('.square').nth(0).click();
  await admin.getByLabel('Set name', { exact: true }).fill('Updated active set');
  await admin.getByRole('button', { name: 'Save changes', exact: true }).click();
  await admin.getByRole('button', { name: 'Save and reset boards', exact: true }).click();
  await admin.waitForFunction(() => document.querySelector('#admin-status').textContent.startsWith('Changes saved. Everyone'));
  await sync(player);
  await player.waitForFunction(() => document.querySelector('#set-name').textContent === 'Updated active set');
  assert.notEqual((await cache(player)).game.version, activated.game.version);
  assert.equal((await cache(player)).selected.filter(Boolean).length, 1);
  assert(await admin.getByRole('button', { name: 'Save changes', exact: true }).isDisabled());

  // Return screenshots to the real starting content, on this isolated test server.
  await admin.getByRole('button', { name: /The Game Awards 2026/ }).click();
  await admin.getByRole('button', { name: 'Make active', exact: true }).click();
  await admin.getByRole('button', { name: 'Switch set', exact: true }).click();
  await admin.waitForFunction(() => document.querySelector('#active-badge').hidden === false);
  await sync(player);
  await player.waitForFunction(() => document.querySelector('#set-name').textContent === 'The Game Awards 2026');
  mkdirSync('test-results', { recursive: true });
  await screenshot(player, 'test-results/game-desktop.png');
  await screenshot(admin, 'test-results/admin-desktop.png');
  for (const width of [320, 390, 768]) {
    await player.setViewportSize({ width, height: 900 });
    await admin.setViewportSize({ width, height: 900 });
    for (const page of [player, admin]) {
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no horizontal page overflow at ${width}px`);
    }
    assert(await player.evaluate(() => [...document.querySelectorAll('.square')].every(square => square.scrollHeight <= square.clientHeight + 1 && square.scrollWidth <= square.clientWidth + 1)), `square text fits at ${width}px`);
    if (width === 390) {
      await screenshot(player, 'test-results/game-mobile.png');
      await screenshot(admin, 'test-results/admin-mobile.png');
    }
  }
  assert.deepEqual(errors, [], 'no browser or console errors');
  console.log('Browser checks passed: browser restart, separate players, tab sync, win/deselect, new board, create/edit/activate, active resets, mobile layouts.');
} finally {
  await context?.close();
  await otherBrowser?.close();
  await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  rmSync(directory, { recursive: true, force: true });
}
