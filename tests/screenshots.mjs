/* Saves screenshots of the app to tests/artifacts for a visual check. */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { startStaticServer, ROOT } from './helpers.mjs';

const srv = await startStaticServer();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const seed = () => {
  const now = Date.now();
  const drafts = [
    {
      id: 'd1', title: 'The Lighthouse Keeper', mode: 'story', createdAt: now - 86400000, updatedAt: now,
      goal: 300, deleted: false, content: '',
      chapters: [
        { id: 'c1', title: 'Chapter 1 — The Lamp', content: 'The lamp had not been lit for nine nights.\n\nMara climbed the spiral stairs with the storm at her back. Each step hummed under her boots, and the smell of old oil rose to meet her.\n\nShe set the match to the wick.' },
        { id: 'c2', title: 'Chapter 2 — The Boat', content: 'By morning, a small boat was tied to the jetty.' }
      ]
    },
    {
      id: 'd2', title: 'Coffee with ghosts', mode: 'script', createdAt: now - 3600000, updatedAt: now - 3600000,
      goal: 300, deleted: false, content: 'INT. COFFEE SHOP - DAY\n\nMARA sits by the window, typing.\n\nMARA\n(without looking up)\nOne more page, then I stop.\n\nCUT TO:'
    }
  ];
  localStorage.setItem('clack.v2.drafts', JSON.stringify(drafts));
};

async function shot(name, viewport, fn) {
  const context = await browser.newContext({ viewport, permissions: ['clipboard-read', 'clipboard-write'] });
  await context.addInitScript(seed);
  const page = await context.newPage();
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
  await page.goto(srv.url + '/');
  await page.waitForTimeout(400);
  if (fn) await fn(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(ARTIFACTS, name + '.png') });
  await context.close();
}

await shot('desktop-story', { width: 1280, height: 860 });
await shot('desktop-script-tools', { width: 1280, height: 860 }, async (page) => {
  await page.locator('.draft-item[data-id="d2"]').click();
  await page.click('#btnTools');
});
await shot('desktop-story-tools', { width: 1280, height: 860 }, async (page) => {
  await page.click('#btnTools');
});
await shot('desktop-journal-tools', { width: 1280, height: 860 }, async (page) => {
  await page.selectOption('#newMode', 'journal');
  await page.click('#btnNew');
  await page.fill('#editor', 'A quiet day by the sea. The wind was soft.');
  await page.click('#btnTools');
});
await shot('desktop-letter-tools', { width: 1280, height: 860 }, async (page) => {
  await page.selectOption('#newMode', 'letter');
  await page.click('#btnNew');
  await page.click('#btnTools');
  await page.fill('[data-letter-field="from"]', 'Ada');
  await page.fill('[data-letter-field="to"]', 'Bob');
  await page.fill('[data-letter-field="address"]', '1 Long Road\nTown');
  await page.click('[data-letter-action="template"][data-tpl="friendly"]');
  await page.click('[data-letter-action="seal"]');
});
await shot('desktop-poem-tools', { width: 1280, height: 860 }, async (page) => {
  await page.selectOption('#newMode', 'poem');
  await page.click('#btnNew');
  await page.fill('#editor', 'Roses are red\nViolets are blue');
  await page.click('#btnTools');
});
await shot('desktop-night', { width: 1280, height: 860 }, async (page) => {
  await page.click('#btnNight');
});
await shot('desktop-look', { width: 1280, height: 860 }, async (page) => {
  await page.click('#btnLook');
});
await shot('desktop-lined-blue', { width: 1280, height: 860 }, async (page) => {
  await page.click('#btnLook');
  await page.click('.swatch[data-ink="blue"]');
  await page.click('.swatch[data-paper="lined"]');
  await page.click('#modalClose');
});
await shot('mobile-story', { width: 390, height: 844 });
await shot('mobile-sidebar', { width: 390, height: 844 }, async (page) => {
  await page.click('#btnSidebar');
});
await shot('mobile-tools', { width: 390, height: 844 }, async (page) => {
  await page.click('#btnTools');
});

await browser.close();
srv.server.close();
console.log('screenshots saved in tests/artifacts');
