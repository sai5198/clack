/* Checks the deployed Clack site: typing, local save after reload, the
 * old-typewriter keyboard, copy, and TXT, Word and PDF export.
 *
 * Run after each deploy:
 *   npm run test:live
 *   npm run test:live -- https://your-site.example
 *   LIVE_URL=https://your-site.example npm run test:live
 *   TEST_ONLY="copy" npm run test:live
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './helpers.mjs';
import { launchBrowser, openApp, waitFor, newDraft, storedDrafts, download, assert, eq, sleep } from './harness.mjs';

const LIVE = String(process.env.LIVE_URL || process.argv[2] || 'https://clack-fawn.vercel.app').replace(/\/+$/, '');
if (!/^https?:\/\//.test(LIVE)) {
  console.error('Live URL must start with http:// or https:// : ' + LIVE);
  process.exit(2);
}
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const TITLE = 'Live check note';
const TEXT = 'buy ink, paper and a new ribbon\ncall the printer at noon';

const browser = await launchBrowser();
const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

async function openNote(page, title, text) {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', title);
  await page.fill('#editor', text);
  await waitFor(async () => (await page.textContent('#statusSaved')).startsWith('Saved'), 5000, 'saved label');
}

async function assertPdf(page) {
  const pdf = await page.pdf({ format: 'Letter', printBackground: true });
  eq(pdf.subarray(0, 5).toString(), '%PDF-', 'valid PDF');
  assert(pdf.length > 1500, 'PDF has content: ' + pdf.length);
}

/* ---------------- checks ---------------- */

test('typing and local save after reload', async ({ page }) => {
  eq(await page.title(), 'Clack — typewriter writing', 'page title');
  eq(await page.locator('#modeGrid .mode-card').count(), 6, 'six modes');
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', TITLE);
  await page.click('#editor');
  await page.keyboard.type(TEXT, { delay: 5 });
  eq(await page.inputValue('#editor'), TEXT, 'typed text');
  eq(await page.textContent('#wordCount'), '12 words', 'word count');
  await waitFor(async () => (await page.textContent('#statusSaved')).startsWith('Saved'), 5000, 'saved label');
  const saved = await storedDrafts(page);
  eq(saved.length, 1, 'one draft stored');
  eq(saved[0].title, TITLE, 'title in local storage');
  eq(saved[0].content, TEXT, 'text in local storage');
  await page.reload();
  await page.waitForSelector('#editor');
  eq(await page.inputValue('#titleInput'), TITLE, 'title after reload');
  eq(await page.inputValue('#editor'), TEXT, 'text after reload');
  eq(await page.textContent('#wordCount'), '12 words', 'word count after reload');
});

test('old-typewriter keyboard: keys, carriage, return, bell and sound', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#editor');
  assert(await page.locator('#keyboard').isVisible(), 'keyboard visible');
  eq(await page.locator('#keyboard .kb-carriage').count(), 1, 'carriage');
  eq(await page.locator('#keyboard .kb-roller').count(), 1, 'roller');
  eq(await page.locator('#keyboard .kb-paper').count(), 1, 'paper');
  eq(await page.locator('#kbBell').count(), 1, 'bell');
  eq(await page.locator('#keyboard .key').count(), 30, '30 keys');
  eq(await page.locator('#keyboard .kb-knob').count(), 2, 'two platen knobs');
  eq(await page.locator('#keyboard .kb-spool').count(), 2, 'two ribbon spools');
  eq(await page.locator('#keyboard .kb-brand').count(), 1, 'machine name plate');
  await page.evaluate(() => {
    window.__kb = { lit: 0, striking: 0, returning: 0, ring: 0 };
    const a = document.querySelector('.key[data-key="s"]');
    new MutationObserver(() => { if (a.classList.contains('lit')) window.__kb.lit++; }).observe(a, { attributes: true, attributeFilter: ['class'] });
    const kb = document.getElementById('keyboard');
    new MutationObserver(() => { if (kb.classList.contains('striking')) window.__kb.striking++; }).observe(kb, { attributes: true, attributeFilter: ['class'] });
    const car = document.getElementById('kbCarriage');
    new MutationObserver(() => { if (car.classList.contains('returning')) window.__kb.returning++; }).observe(car, { attributes: true, attributeFilter: ['class'] });
    const bell = document.getElementById('kbBell');
    new MutationObserver(() => { if (bell.classList.contains('ring')) window.__kb.ring++; }).observe(bell, { attributes: true, attributeFilter: ['class'] });
  });
  await page.keyboard.type('The old keys still sing', { delay: 15 });
  const moved = await page.evaluate(() => ({
    car: document.getElementById('kbCarriage').style.getPropertyValue('--kb-shift'),
    sheet: document.getElementById('paper').style.getPropertyValue('--kb-shift')
  }));
  assert(parseFloat(moved.car) < -20, 'carriage steps left with each key: ' + moved.car);
  eq(moved.sheet, moved.car, 'sheet moves with the carriage');
  await page.keyboard.press('Enter');
  await sleep(260);
  let kb = await page.evaluate(() => window.__kb);
  assert(kb.lit > 0, 'keys dip down when pressed');
  assert(kb.striking > 0, 'paper gets a strike nudge');
  assert(kb.returning > 0, 'carriage returns on Enter');
  assert(kb.ring > 0, 'brass bell swings with the return ding');
  const ringsAfterEnter = kb.ring;
  eq(await page.evaluate(() => document.getElementById('kbCarriage').style.getPropertyValue('--kb-shift')), '0px', 'carriage back at the start');
  eq(await page.evaluate(() => document.getElementById('paper').style.getPropertyValue('--kb-shift')), '0px', 'sheet back at the start');
  await page.keyboard.type(' and the carriage bell rings when the line gets long enough to reach the margin', { delay: 2 });
  await sleep(100);
  kb = await page.evaluate(() => window.__kb);
  const stats = await page.evaluate(() => ({
    keys: window.ClackSound.stats.keys, bells: window.ClackSound.stats.bells, enters: window.ClackSound.stats.enters,
    profile: window.ClackSound.getProfile(), label: window.ClackSound.profiles.classic.label
  }));
  eq(stats.profile, 'classic', 'default sound profile');
  eq(stats.label, 'Old typewriter', 'old typewriter label');
  assert(stats.keys > 80, 'key sounds counted: ' + stats.keys);
  assert(stats.enters >= 1, 'carriage return sound counted');
  assert(stats.bells >= 1, 'margin bell counted');
  assert(kb.ring > ringsAfterEnter, 'brass bell swings at the margin');
  await page.click('#btnKeys');
  assert(!(await page.locator('#keyboard').isVisible()), 'keyboard hides');
  await page.click('#btnKeys');
  assert(await page.locator('#keyboard').isVisible(), 'keyboard shows again');
});

test('copy puts the note text on the clipboard', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  await page.click('#btnCopy');
  await sleep(200);
  const clip = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
  eq(clip, TEXT, 'clipboard text');
  assert((await page.textContent('#toast')).includes('Copied'), 'copy toast');
});

test('TXT export downloads the note', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  const txt = await download(page, 'txt');
  eq(txt.name, TITLE + '.txt', 'txt file name');
  const body = fs.readFileSync(txt.file, 'utf8');
  assert(body.includes('buy ink, paper and a new ribbon'), 'txt has line 1');
  assert(body.includes('call the printer at noon'), 'txt has line 2');
});

test('Word (.doc) export downloads the note', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  const word = await download(page, 'word');
  eq(word.name, TITLE + '.doc', 'word file name');
  const body = fs.readFileSync(word.file, 'utf8');
  assert(body.includes('buy ink, paper and a new ribbon'), 'word has line 1');
  assert(body.includes('call the printer at noon'), 'word has line 2');
});

test('PDF export prints the note as a valid PDF', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.evaluate(() => window.__prints), 1, 'print called once');
  eq(await page.locator('#printRoot .print-title').textContent(), TITLE, 'pdf title');
  assert((await page.locator('#printRoot .print-body').textContent()).includes('buy ink, paper and a new ribbon'), 'pdf body');
  await assertPdf(page);
});

test('backup saves all drafts to a JSON file and restore brings them back in a new browser', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnBackup')]);
  assert(/^clack-backup-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), 'backup file name: ' + dl.suggestedFilename());
  const file = await dl.path();
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  eq(data.app, 'clack', 'backup app');
  eq(data.drafts.length, 1, 'one draft in the backup');
  eq(data.drafts[0].title, TITLE, 'draft title in backup');
  eq(data.drafts[0].content, TEXT, 'draft text in backup');
  assert((await page.textContent('#toast')).includes('1 draft'), 'backup toast');

  const other = await openApp(browser, LIVE, {});
  try {
    assert(await other.page.locator('#welcome').isVisible(), 'new browser starts empty');
    other.page.__onDialog = async (d) => d.accept();
    const [fc] = await Promise.all([other.page.waitForEvent('filechooser'), other.page.click('#btnRestore')]);
    await fc.setFiles(file);
    await waitFor(async () => (await other.page.locator('#draftList .draft-item').count()) === 1, 6000, 'draft restored');
    const saved = await storedDrafts(other.page);
    eq(saved.length, 1, 'one draft stored after restore');
    eq(saved[0].title, TITLE, 'restored title');
    eq(saved[0].content, TEXT, 'restored text');
    await other.page.reload();
    eq(await other.page.inputValue('#titleInput'), TITLE, 'title after reload');
    eq(await other.page.inputValue('#editor'), TEXT, 'text after reload');
    if (other.errors.length) throw new Error(other.errors.join(' | '));
  } finally { await other.context.close(); }
});

test('undo brings a deleted draft back without a backup file', async ({ page }) => {
  await openNote(page, TITLE, TEXT);
  await newDraft(page, 'note');
  await page.fill('#titleInput', 'Undo note');
  await page.fill('#editor', 'bring me back');
  await waitFor(async () => (await page.textContent('#statusSaved')).startsWith('Saved'), 5000, 'saved label');
  page.__onDialog = async (d) => d.accept();
  await page.locator('#draftList .draft-item', { hasText: 'Undo note' }).locator('.di-del').click();
  await waitFor(async () => await page.locator('#toastUndo').isVisible(), 3000, 'Undo button');
  eq(await page.locator('#toastUndo').textContent(), 'Undo', 'Undo label');
  await page.click('#toastUndo');
  await waitFor(async () => (await page.locator('#draftList .draft-item').count()) === 2, 4000, 'two drafts after undo');
  eq(await page.inputValue('#titleInput'), 'Undo note', 'restored draft is open');
  eq(await page.inputValue('#editor'), 'bring me back', 'restored text');
  const saved = await storedDrafts(page);
  eq(saved.find((d) => d.title === 'Undo note').deleted, false, 'draft is live again');
  eq(saved.length, 2, 'both drafts are stored');
  await page.reload();
  eq(await page.locator('#draftList .draft-item').count(), 2, 'draft stays after reload');
});

/* ---------------- runner ---------------- */

let failed = 0;
let ran = 0;
const only = process.env.TEST_ONLY || '';
console.log('Live site: ' + LIVE);
for (let i = 0; i < tests.length; i++) {
  const t = tests[i];
  if (only && !t.name.includes(only)) continue;
  ran++;
  const { context, page, errors } = await openApp(browser, LIVE, {});
  try {
    await t.fn({ page });
    if (errors.length) throw new Error(errors.join(' | '));
    console.log('  ok  ' + t.name);
  } catch (e) {
    failed++;
    console.log(' FAIL ' + t.name + '\n      ' + String(e && e.message ? e.message : e).split('\n')[0]);
    try { await page.screenshot({ path: path.join(ARTIFACTS, 'live-fail-' + i + '.png') }); } catch (err) {}
  }
  await context.close();
}
await browser.close();
console.log(failed ? `\n${failed} of ${ran} live checks failed` : `\nAll ${ran} live checks passed`);
process.exit(failed ? 1 : 0);
