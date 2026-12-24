/* Shared helpers for the browser test runners (e2e.mjs and samples.mjs). */
import { chromium } from 'playwright-core';

export function launchBrowser() {
  return chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion']
  });
}

export function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }
export function eq(a, b, msg) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error((msg || 'not equal') + ': ' + JSON.stringify(a) + ' !== ' + JSON.stringify(b));
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function openApp(browser, baseURL, opts = {}) {
  const context = await browser.newContext({
    viewport: opts.viewport || { width: 1280, height: 900 },
    acceptDownloads: true,
    permissions: ['clipboard-read', 'clipboard-write']
  });
  if (opts.init) await context.addInitScript(opts.init);
  if (opts.cloud) {
    await context.route('**/js/config.js', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: 'window.CLACK_CONFIG = ' + JSON.stringify({ SUPABASE_URL: opts.cloud.url, SUPABASE_ANON_KEY: opts.cloud.key }) + ';'
    }));
  }
  await context.addInitScript(() => {
    window.__prints = 0;
    window.print = function () { window.__prints++; };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  /* Network failures are part of some cloud tests, so only keep real script errors. */
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  page.on('dialog', async (d) => { if (page.__onDialog) await page.__onDialog(d); else await d.dismiss(); });
  await page.goto(baseURL + '/');
  return { context, page, errors };
}

export async function waitFor(fn, timeout, label) {
  const start = Date.now();
  while (Date.now() - start < (timeout || 8000)) {
    let v = false;
    try { v = await fn(); } catch (e) { v = false; }
    if (v) return v;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + (label || 'condition'));
}

export async function newDraft(page, mode) {
  await page.selectOption('#newMode', mode);
  await page.click('#btnNew');
}

export async function storedDrafts(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('clack.v2.drafts') || '[]'));
}

export async function download(page, kind) {
  await page.click('#btnDownload');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-download="' + kind + '"]')]);
  return { name: dl.suggestedFilename(), file: await dl.path() };
}

export async function signUpUi(page, email, password) {
  await page.click('#btnAccount');
  await page.fill('#authEmail', email);
  await page.fill('#authPass', password);
  await page.click('#authSignUp');
  await waitFor(async () => (await page.textContent('#accountMini')).includes(email), 9000, 'signed in as ' + email);
}
