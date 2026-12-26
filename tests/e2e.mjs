import fs from 'node:fs';
import path from 'node:path';
import { startStaticServer, ROOT } from './helpers.mjs';
import { startMockSupabase } from './mock-supabase.mjs';
import { launchBrowser, openApp as openAppIn, waitFor, signUpUi, newDraft, storedDrafts, assert, eq, sleep } from './harness.mjs';

const srv = await startStaticServer();
const cloud = await startMockSupabase();
const cloudCfg = { url: cloud.url, key: cloud.key };
const baseURL = srv.url;
const browser = await launchBrowser();
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const tests = [];
function test(name, fn, opts) { tests.push({ name, fn, opts: opts || {} }); }
const openApp = (opts = {}) => openAppIn(browser, baseURL, opts);

/* ---------------- core ---------------- */

test('welcome shows the six modes and starts a draft', async ({ page }) => {
  eq(await page.locator('#modeGrid .mode-card').count(), 6, 'mode cards');
  assert(await page.locator('#welcome').isVisible(), 'welcome visible');
  await page.click('#modeGrid [data-mode="story"]');
  assert(await page.locator('#paper').isVisible(), 'paper visible');
  eq(await page.textContent('#modeBadge'), 'Story');
  eq(await page.locator('#draftList .draft-item').count(), 1);
  eq(await page.evaluate(() => document.body.dataset.mode), 'story');
});

test('typing saves locally and survives a reload', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'My Note');
  await page.fill('#editor', 'Hello clack world');
  eq(await page.textContent('#wordCount'), '3 words');
  await sleep(500);
  assert((await page.textContent('#statusSaved')).startsWith('Saved'), 'saved label');
  const saved = await storedDrafts(page);
  eq(saved.length, 1);
  eq(saved[0].title, 'My Note');
  eq(saved[0].content, 'Hello clack world');
  await page.reload();
  eq(await page.inputValue('#titleInput'), 'My Note');
  eq(await page.inputValue('#editor'), 'Hello clack world');
  eq(await page.textContent('#wordCount'), '3 words');
});

test('unsaved text survives an instant reload', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#editor');
  await page.keyboard.type('do not lose this');
  await page.reload();
  eq(await page.inputValue('#editor'), 'do not lose this');
});

test('lit keyboard, key sounds and margin bell work', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.evaluate(() => {
    window.__lit = 0;
    const el = document.querySelector('.key[data-key="a"]');
    new MutationObserver(() => { if (el.classList.contains('lit')) window.__lit++; }).observe(el, { attributes: true, attributeFilter: ['class'] });
  });
  await page.click('#editor');
  await page.keyboard.type('a', { delay: 20 });
  assert((await page.evaluate(() => window.__lit)) > 0, 'key a lights up');
  const stats = await page.evaluate(() => ({ keys: window.ClackSound.stats.keys, bells: window.ClackSound.stats.bells, ready: window.ClackSound.isReady() }));
  assert(stats.keys > 0, 'key sounds counted');
  assert(stats.bells === 0, 'no bell before the margin');
  await page.keyboard.type('b'.repeat(70), { delay: 2 });
  assert((await page.evaluate(() => window.ClackSound.stats.bells)) >= 1, 'margin bell rings');
  await page.click('#btnKeys');
  assert(!(await page.locator('#keyboard').isVisible()), 'keyboard hides');
  await page.click('#btnKeys');
  assert(await page.locator('#keyboard').isVisible(), 'keyboard shows');
});

test('the sheet sits in the typewriter machine and moves with the carriage', async ({ page }) => {
  const boxes = await page.evaluate(() => {
    const box = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top }; };
    return { welcome: box('welcome'), kb: box('keyboard') };
  });
  assert(await page.locator('#welcome').isVisible(), 'welcome sheet visible');
  assert(Math.abs(boxes.welcome.l - boxes.kb.l) < 2 && Math.abs(boxes.welcome.r - boxes.kb.r) < 2, 'welcome sheet matches the machine width');
  assert(Math.abs(boxes.kb.t - boxes.welcome.t) < 600, 'machine sits under the welcome sheet');

  await page.click('#modeGrid [data-mode="note"]');
  const fit = await page.evaluate(() => {
    const box = (id) => { const b = document.getElementById(id).getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; };
    return { sheet: box('paper'), kb: box('keyboard') };
  });
  assert(Math.abs(fit.sheet.l - fit.kb.l) < 2 && Math.abs(fit.sheet.r - fit.kb.r) < 2, 'sheet matches the machine width');
  assert(Math.abs(fit.sheet.b - fit.kb.t) <= 2, 'sheet meets the machine at the platen');
  eq(await page.locator('#keyboard .kb-knob').count(), 2, 'two platen knobs');
  eq(await page.locator('#keyboard .kb-brand').count(), 1, 'machine name plate');

  await page.click('#editor');
  await page.keyboard.type('hello', { delay: 15 });
  await sleep(150);
  const moved = await page.evaluate(() => ({
    car: document.getElementById('kbCarriage').style.getPropertyValue('--kb-shift'),
    sheet: document.getElementById('paper').style.getPropertyValue('--kb-shift'),
    x: new DOMMatrixReadOnly(getComputedStyle(document.getElementById('paper')).transform).m41
  }));
  assert(parseFloat(moved.car) < 0, 'carriage steps left');
  eq(moved.sheet, moved.car, 'sheet moves with the carriage');
  assert(moved.x < 0, 'sheet slides left on screen: ' + moved.x);
  await page.keyboard.press('Enter');
  eq(await page.evaluate(() => document.getElementById('paper').style.getPropertyValue('--kb-shift')), '0px', 'sheet back at the start');
});

test('typing folds the keys away, the sheet moves up, and a full sheet pulls out', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#titleInput');
  await sleep(450);
  const rest = await page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect();
    return {
      wrap: rect(document.querySelector('.kb-keys-wrap')).height,
      bar: rect(document.querySelector('#keyboard .kb-carriage')).height,
      top: rect(document.getElementById('paper')).top
    };
  });
  assert(rest.wrap > 60, 'keys show when not typing: ' + rest.wrap);
  assert(!(await page.evaluate(() => document.body.classList.contains('typing'))), 'not typing yet');

  await page.click('#editor');
  await waitFor(async () => await page.evaluate(() => document.body.classList.contains('typing')), 1000, 'typing mode');
  await sleep(500);
  const typing = await page.evaluate(() => {
    const rect = (el) => el.getBoundingClientRect();
    return {
      wrap: rect(document.querySelector('.kb-keys-wrap')).height,
      bar: rect(document.querySelector('#keyboard .kb-carriage')).height,
      top: rect(document.getElementById('paper')).top
    };
  });
  assert(typing.wrap < 2, 'keys fold away while typing: ' + typing.wrap);
  assert(typing.bar > 20, 'carriage bar stays while typing: ' + typing.bar);
  assert(typing.top < rest.top - 4, 'sheet moves up while typing: ' + typing.top + ' vs ' + rest.top);

  const cap = await page.evaluate(() => {
    const ta = document.getElementById('editor');
    return Math.floor(ta.clientHeight / parseFloat(getComputedStyle(ta).lineHeight));
  });
  const lines = [];
  for (let i = 1; i <= cap; i++) lines.push('Bar sheet line ' + i);
  await page.fill('#editor', lines.join('\n'));
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.page-fly', { timeout: 1500 });
  const fly = await page.evaluate(() => {
    const el = document.querySelector('.page-fly');
    const anims = el && el.getAnimations ? el.getAnimations() : [];
    return {
      frames: anims.length ? anims[0].effect.getKeyframes().map((k) => k.transform) : [],
      fresh: document.getElementById('paper').classList.contains('fresh')
    };
  });
  assert(fly.fresh, 'the new sheet feeds in');
  assert(fly.frames.some((t) => /translate\(0px, -\d/.test(t || '')), 'finished sheet lifts out of the typewriter first: ' + JSON.stringify(fly.frames));
  await waitFor(async () => (await page.locator('.page-fly').count()) === 0, 2500, 'the sheet lands on the tab');
  eq(await page.textContent('#pagesTabCount'), '2', 'the flown sheet is counted');
  assert((await page.evaluate(() => window.ClackSound.stats.feeds)) > 0, 'paper feed sound plays');

  /* With sound off, the page still changes but the paper sound stays quiet. */
  await page.click('#btnSound');
  const feedsOff = await page.evaluate(() => window.ClackSound.stats.feeds);
  await page.fill('#editor', lines.join('\n'));
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await waitFor(async () => (await page.locator('.page-fly').count()) === 0, 2500, 'the second sheet lands on the tab');
  eq(await page.textContent('#pagesTabCount'), '3', 'the second flown sheet is counted');
  eq(await page.evaluate(() => window.ClackSound.stats.feeds), feedsOff, 'no paper sound when sound is off');
});

test('all six modes, multiple drafts, switching and deleting', async ({ page }) => {
  const modes = ['story', 'script', 'journal', 'letter', 'poem', 'note'];
  for (const m of modes) await newDraft(page, m);
  eq(await page.locator('#draftList .draft-item').count(), 6);
  const drafts = await storedDrafts(page);
  eq(drafts.map((d) => d.mode).sort(), modes.slice().sort());
  const firstId = drafts[0].id;
  await page.locator(`.draft-item[data-id="${firstId}"]`).click();
  eq(await page.evaluate(() => document.body.dataset.mode), 'story');
  eq(await page.inputValue('#editor'), '');
  // Delete the active draft.
  page.__onDialog = async (d) => d.accept();
  await page.locator(`.draft-item[data-id="${firstId}"] .di-del`).click();
  eq(await page.locator('#draftList .draft-item').count(), 5);
  const after = await storedDrafts(page);
  eq(after.find((d) => d.id === firstId).deleted, true, 'delete is a tombstone');
  await sleep(100);
  await page.reload();
  eq(await page.locator('#draftList .draft-item').count(), 5);
});

test('delete offers Undo and brings the draft back with its text', async ({ page }) => {
  await page.click('#modeGrid [data-mode="story"]');
  await page.fill('#titleInput', 'Keep this tale');
  await page.fill('#editor', 'Chapter one words');
  await newDraft(page, 'note');
  await page.fill('#titleInput', 'Second note');
  await page.fill('#editor', 'note text');
  await sleep(450);
  const secondId = (await storedDrafts(page)).find((d) => d.title === 'Second note').id;

  /* Cancel the delete: nothing changes and no Undo is offered. */
  page.__onDialog = async (d) => d.dismiss();
  await page.locator('#draftList .draft-item', { hasText: 'Second note' }).locator('.di-del').click();
  eq(await page.locator('#draftList .draft-item').count(), 2, 'cancelled delete keeps the draft');
  assert(!(await page.locator('#toastUndo').isVisible()), 'no Undo without a delete');

  /* Delete the open draft, then press Undo with the keyboard. */
  let asked = '';
  page.__onDialog = async (d) => { asked = d.message(); await d.accept(); };
  await page.locator('#draftList .draft-item', { hasText: 'Second note' }).locator('.di-del').click();
  assert(asked.includes('You can undo'), 'delete dialog says it can be undone: ' + asked);
  eq(await page.locator('#draftList .draft-item').count(), 1, 'draft removed from the list');
  eq(await page.textContent('#toast'), 'Draft deleted.', 'delete message');
  const rawAfterDelete = await page.evaluate(() => localStorage.getItem('clack.v2.drafts'));
  assert(!rawAfterDelete.includes('note text'), 'deleted text is removed from storage');
  assert(await page.locator('#toastUndo').isVisible(), 'Undo button is shown');
  eq(await page.locator('#toastUndo').textContent(), 'Undo', 'Undo label');
  const deletedAt = (await storedDrafts(page)).find((d) => d.id === secondId).updatedAt;
  await sleep(30);
  await page.focus('#toastUndo');
  await page.keyboard.press('Enter');
  eq(await page.locator('#draftList .draft-item').count(), 2, 'draft is back in the list');
  eq(await page.inputValue('#titleInput'), 'Second note', 'restored draft opens again');
  eq(await page.inputValue('#editor'), 'note text', 'restored text');
  let saved = await storedDrafts(page);
  let back = saved.find((d) => d.id === secondId);
  eq(back.deleted, false, 'draft is live again');
  assert(back.updatedAt > deletedAt, 'restored time is newer than the delete');
  assert(!(await page.locator('#toastUndo').isVisible()), 'Undo button hides after use');
  eq(await page.textContent('#toast'), 'Draft restored.', 'restored message');

  /* Delete a draft that is not open, then undo: the open draft stays. */
  await page.locator('#draftList .draft-item', { hasText: 'Keep this tale' }).click();
  page.__onDialog = async (d) => d.accept();
  await page.locator('#draftList .draft-item', { hasText: 'Second note' }).locator('.di-del').click();
  eq(await page.locator('#draftList .draft-item').count(), 1, 'other draft removed');
  await page.click('#toastUndo');
  eq(await page.locator('#draftList .draft-item').count(), 2, 'other draft is back');
  eq(await page.inputValue('#titleInput'), 'Keep this tale', 'open draft stays open');
  eq(await page.inputValue('#editor'), 'Chapter one words', 'open draft text stays');

  await page.reload();
  eq(await page.locator('#draftList .draft-item').count(), 2, 'both drafts stay after reload');
  saved = await storedDrafts(page);
  back = saved.find((d) => d.id === secondId);
  eq(back.deleted, false, 'restored draft stays live after reload');
  eq(back.content, 'note text', 'restored text stays after reload');
});

test('script Tab cycles line styles; other modes indent by two spaces', async ({ page }) => {
  await newDraft(page, 'script');
  await page.click('#editor');
  await page.keyboard.type('MARA');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\n' + ' '.repeat(10));
  await page.keyboard.type('Hello there');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\n' + ' '.repeat(16) + '(Hello there)');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\nHELLO THERE TO:');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\nHELLO THERE');
  await page.keyboard.press('Shift+Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\nHELLO THERE TO:');
  await page.keyboard.press('Shift+Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'MARA\n' + ' '.repeat(16) + '(HELLO THERE TO:)');

  await newDraft(page, 'note');
  await page.click('#editor');
  await page.keyboard.type('ab');
  await page.keyboard.press('Tab');
  await page.keyboard.type('cd');
  eq(await page.inputValue('#editor'), 'ab  cd');
});

test('word goal can be set and shows progress', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  page.__onDialog = async (d) => d.accept('3');
  await page.click('#goalChip');
  eq(await page.textContent('#goalText'), '0 / 3 words');
  await page.fill('#editor', 'one two three');
  eq(await page.textContent('#goalText'), '3 / 3 words');
  assert(await page.locator('#goalChip').evaluate((el) => el.classList.contains('done')), 'goal done');
  assert((await page.textContent('#toast')).includes('Word goal reached'), 'goal toast');
  eq((await storedDrafts(page))[0].goal, 3);
});

test('focus mode hides chrome and Esc exits', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'Focus text');
  await page.click('#btnFocus');
  assert(await page.evaluate(() => document.body.classList.contains('focus')), 'focus class');
  assert(!(await page.locator('#sidebar').isVisible()), 'sidebar hidden');
  assert(!(await page.locator('#topbar, .topbar').isVisible()), 'top bar hidden');
  assert(await page.locator('#editor').isVisible(), 'editor visible');
  assert(await page.locator('#btnExitFocus').isVisible(), 'exit button visible');
  await page.keyboard.press('Escape');
  assert(!(await page.evaluate(() => document.body.classList.contains('focus'))), 'focus off');
  assert(await page.locator('#sidebar').isVisible(), 'sidebar back');
});

test('night mode toggles and persists', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#btnNight');
  eq(await page.evaluate(() => document.body.dataset.theme), 'night');
  eq(await page.textContent('#btnNight'), 'Day');
  await page.reload();
  eq(await page.evaluate(() => document.body.dataset.theme), 'night');
  await page.click('#btnNight');
  eq(await page.evaluate(() => document.body.dataset.theme), 'day');
});

test('no-backspace mode blocks Backspace and Delete', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#editor');
  await page.keyboard.type('abc');
  await page.click('#btnNoBack');
  await page.click('#editor');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Delete');
  eq(await page.inputValue('#editor'), 'abc');
  assert((await page.textContent('#toast')).includes('No-backspace'), 'toast shown');
  await page.click('#btnNoBack');
  await page.click('#editor');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  eq(await page.inputValue('#editor'), 'ab');
});

test('copy puts the draft text on the clipboard', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'Copy this text.');
  await page.click('#btnCopy');
  await sleep(150);
  eq(await page.evaluate(() => navigator.clipboard.readText()), 'Copy this text.');
  assert((await page.textContent('#toast')).includes('Copied'), 'copy toast');
});

test('download TXT, Word and PDF', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Test Piece');
  await page.fill('#editor', 'Line one <b>bold</b> & "quotes"\nLine two');

  // TXT
  await page.click('#btnDownload');
  let [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-download="txt"]')]);
  eq(dl.suggestedFilename(), 'Test Piece.txt');
  let buf = fs.readFileSync(await dl.path());
  let txt = buf.toString('utf8');
  assert(txt.charCodeAt(0) === 0xFEFF, 'BOM present');
  assert(txt.includes('Test Piece\r\n\r\nLine one <b>bold</b> & "quotes"\r\nLine two'), 'txt body');

  // Word
  await page.click('#btnDownload');
  [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-download="word"]')]);
  eq(dl.suggestedFilename(), 'Test Piece.doc');
  let doc = fs.readFileSync(await dl.path(), 'utf8');
  assert(doc.includes('urn:schemas-microsoft-com:office:word'), 'word namespace');
  assert(doc.includes('Test Piece'), 'word title');
  assert(doc.includes('Line one &lt;b&gt;bold&lt;/b&gt; &amp; &quot;quotes&quot;'), 'word escapes');

  // PDF (print view)
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.evaluate(() => window.__prints), 1, 'print called once');
  assert((await page.locator('#printRoot .print-title').textContent()) === 'Test Piece', 'print title');
  assert((await page.locator('#printRoot .print-body').textContent()).includes('Line one <b>bold</b>'), 'print body');
  const pdf = await page.pdf({ format: 'Letter', printBackground: true });
  eq(pdf.subarray(0, 5).toString(), '%PDF-', 'valid pdf header');
  assert(pdf.length > 1500, 'pdf has content');
});

test('old saved drafts load from a legacy storage key', async ({ page }) => {
  eq(await page.inputValue('#titleInput'), 'Old Draft');
  eq(await page.inputValue('#editor'), 'Saved by the first version.');
  const saved = await storedDrafts(page);
  eq(saved.length, 1);
  eq(saved[0].id, 'legacy-1');
});

/* ---------------- feature 3: search ---------------- */

test('search across drafts shows matches, snippets and opens the right draft', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Shopping list');
  await page.fill('#editor', 'apples and bananas');
  await newDraft(page, 'story');
  await page.fill('#titleInput', 'The Sea');
  await page.fill('#editor', 'banana bread at dawn');
  await newDraft(page, 'poem');
  await page.fill('#titleInput', 'Sea song');
  await page.fill('#editor', 'the blue sea hums');
  await sleep(400);

  assert(await page.locator('#searchBox').isVisible(), 'search box visible');
  await page.fill('#searchInput', 'sea');
  eq(await page.locator('#draftList .draft-item').count(), 2, 'two drafts match sea');
  const titles = await page.locator('#draftList .di-title').allTextContents();
  assert(titles.includes('The Sea') && titles.includes('Sea song'), 'titles listed');
  assert((await page.locator('#draftList .di-snippet mark').first().textContent()).toLowerCase() === 'sea', 'snippet marked');
  await page.locator('#draftList .draft-item', { hasText: 'The Sea' }).first().click();
  eq(await page.inputValue('#titleInput'), 'The Sea');
  eq(await page.inputValue('#editor'), 'banana bread at dawn');

  await page.fill('#searchInput', 'banana');
  eq(await page.locator('#draftList .draft-item').count(), 2, 'two drafts match banana');
  const storyMeta = await page.locator('#draftList .draft-item', { hasText: 'The Sea' }).locator('.di-meta').textContent();
  assert(storyMeta.includes('1 match') && storyMeta.includes('Chapter 1'), 'story match shows chapter: ' + storyMeta);
  await page.locator('#draftList .draft-item', { hasText: 'Shopping list' }).click();
  eq(await page.inputValue('#editor'), 'apples and bananas');

  await page.fill('#searchInput', 'zzz');
  assert((await page.textContent('#draftList')).includes('No drafts match'), 'empty search message');
  await page.fill('#searchInput', '');
  eq(await page.locator('#draftList .draft-item').count(), 3, 'full list returns');
});

/* ---------------- feature 2: cloud sync ---------------- */

test('cloud: account explains setup when cloud is not configured', async ({ page }) => {
  await page.click('#btnAccount');
  const text = await page.textContent('#modalBody');
  assert(text.includes('not set up yet'), 'setup text');
  assert(text.includes('js/config.js'), 'config hint');
  eq(await page.textContent('#accountMini'), 'Local only · cloud sync is not set up');
}, { noCloud: true });

test('cloud: sign up, write, then sign in on a second device to get the draft', async ({ page }) => {
  await signUpUi(page, 'alice@test.dev', 'secret123');
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Shared Draft');
  await page.fill('#editor', 'Hello from device A');
  await waitFor(() => cloud.state.drafts.size === 1, 9000, 'draft pushed');
  const row = Array.from(cloud.state.drafts.values())[0];
  eq(row.payload.title, 'Shared Draft');
  eq(row.payload.content, 'Hello from device A');

  const b = await openApp({ cloud: cloudCfg });
  try {
    await b.page.click('#btnAccount');
    await b.page.fill('#authEmail', 'alice@test.dev');
    await b.page.fill('#authPass', 'secret123');
    await b.page.click('#authSignIn');
    await waitFor(async () => (await b.page.locator('#draftList .draft-item').count()) === 1, 9000, 'draft on device B');
    await b.page.locator('.draft-item').first().click();
    eq(await b.page.inputValue('#titleInput'), 'Shared Draft');
    eq(await b.page.inputValue('#editor'), 'Hello from device A');
    if (b.errors.length) throw new Error(b.errors.join(' | '));
  } finally { await b.context.close(); }
});

test('cloud: each user sees only their own drafts', async ({ page }) => {
  await signUpUi(page, 'alice@test.dev', 'secret123');
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'Alice secret words');
  await waitFor(() => cloud.state.drafts.size === 1, 9000, 'alice draft pushed');
  const alice = cloud.state.users.get('alice@test.dev');

  const b = await openApp({ cloud: cloudCfg });
  try {
    await signUpUi(b.page, 'bob@test.dev', 'secret456');
    await waitFor(async () => (await b.page.textContent('#accountMini')).includes('Synced'), 9000, 'bob synced');
    assert(await b.page.locator('#welcome').isVisible(), 'bob sees the welcome screen');
    eq(await b.page.locator('#draftList .draft-item').count(), 0);
    const stolen = await b.page.evaluate(async ({ url, aliceId }) => {
      const auth = JSON.parse(localStorage.getItem('clack.v2.auth'));
      const res = await fetch(url + '/rest/v1/drafts?user_id=eq.' + aliceId, { headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + auth.access_token } });
      return res.json();
    }, { url: cloudCfg.url, aliceId: alice.id });
    eq(stolen.length, 0, 'bob cannot read alice rows');
    const rejected = await b.page.evaluate(async ({ url, aliceId }) => {
      const auth = JSON.parse(localStorage.getItem('clack.v2.auth'));
      const res = await fetch(url + '/rest/v1/drafts?on_conflict=user_id,id', { method: 'POST', headers: { apikey: 'test-anon-key', Authorization: 'Bearer ' + auth.access_token, 'Content-Type': 'application/json' }, body: JSON.stringify([{ user_id: aliceId, id: 'x', payload: {}, updated_at: new Date().toISOString(), deleted: false }]) });
      return res.status;
    }, { url: cloudCfg.url, aliceId: alice.id });
    eq(rejected, 403, 'writing a row for another user is rejected');
    if (b.errors.length) throw new Error(b.errors.join(' | '));
  } finally { await b.context.close(); }
});

test('cloud: a failed sync keeps the text local and a retry pushes it', async ({ page }) => {
  await signUpUi(page, 'carol@test.dev', 'secret123');
  await page.click('#modeGrid [data-mode="note"]');
  cloud.state.failWrites = true;
  await page.fill('#editor', 'Kept locally');
  await waitFor(async () => (await page.textContent('#accountMini')).includes('Sync problem'), 14000, 'sync error shown');
  eq((await storedDrafts(page))[0].content, 'Kept locally');
  eq(cloud.state.drafts.size, 0);
  cloud.state.failWrites = false;
  await page.click('#btnAccount');
  await page.click('#acctSyncBtn');
  await waitFor(() => cloud.state.drafts.size === 1, 8000, 'draft pushed after retry');
  eq(Array.from(cloud.state.drafts.values())[0].payload.content, 'Kept locally');
  await waitFor(async () => (await page.textContent('#acctStatus')).includes('Synced'), 8000, 'status synced');
});

test('cloud: newer edits and deletes move between devices', async ({ page }) => {
  await signUpUi(page, 'dave@test.dev', 'secret123');
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Travels');
  await page.fill('#editor', 'Version one');
  await waitFor(() => cloud.state.drafts.size === 1, 9000, 'v1 pushed');

  const b = await openApp({ cloud: cloudCfg });
  try {
    await b.page.click('#btnAccount');
    await b.page.fill('#authEmail', 'dave@test.dev');
    await b.page.fill('#authPass', 'secret123');
    await b.page.click('#authSignIn');
    await waitFor(async () => (await b.page.inputValue('#editor')) === 'Version one', 9000, 'device B has v1');

    await b.page.fill('#editor', 'Version two from B');
    await waitFor(() => {
      const r = Array.from(cloud.state.drafts.values())[0];
      return r && r.payload.content === 'Version two from B';
    }, 9000, 'v2 pushed');

    await page.click('#btnAccount');
    await page.click('#acctSyncBtn');
    await waitFor(async () => (await page.inputValue('#editor')) === 'Version two from B', 8000, 'device A gets v2');

    b.page.__onDialog = async (d) => d.accept();
    await b.page.locator('.draft-item .di-del').first().click();
    await waitFor(() => {
      const r = Array.from(cloud.state.drafts.values())[0];
      return r && r.payload.deleted === true;
    }, 9000, 'delete pushed');
    await page.click('#acctSyncBtn');
    await waitFor(async () => (await page.locator('#draftList .draft-item').count()) === 0, 8000, 'draft gone on A');
    assert(await page.locator('#welcome').isVisible(), 'welcome back on A');
    if (b.errors.length) throw new Error(b.errors.join(' | '));
  } finally { await b.context.close(); }
});

/* ---------------- feature 4: ink, paper, sound ---------------- */

test('look: ink colour, paper style, sound style and volume persist', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'Ink and paper');
  await page.click('#btnLook');
  assert(await page.locator('.swatch[data-ink="blue"]').isVisible(), 'ink options shown');
  await page.click('.swatch[data-ink="blue"]');
  eq(await page.evaluate(() => document.body.dataset.ink), 'blue');
  eq(await page.evaluate(() => getComputedStyle(document.getElementById('editor')).color), 'rgb(31, 61, 116)', 'blue ink');
  await page.click('.swatch[data-paper="lined"]');
  eq(await page.evaluate(() => document.body.dataset.paper), 'lined');
  assert((await page.evaluate(() => getComputedStyle(document.getElementById('editor')).backgroundImage)).includes('gradient'), 'lined paper lines');
  await page.click('.swatch[data-paper="parchment"]');
  eq(await page.evaluate(() => document.body.dataset.paper), 'parchment');
  await page.click('[data-sound="heavy"]');
  eq(await page.evaluate(() => window.ClackSound.getProfile()), 'heavy');
  const before = await page.evaluate(() => window.ClackSound.stats.keys);
  await page.click('#lookTest');
  await sleep(150);
  assert((await page.evaluate(() => window.ClackSound.stats.keys)) > before, 'test sound plays');
  await page.locator('#lookVolume').fill('30');
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem('clack.v2.prefs')).volume), 0.3);
  await page.click('#modalClose');
  await page.reload();
  eq(await page.evaluate(() => document.body.dataset.ink), 'blue');
  eq(await page.evaluate(() => document.body.dataset.paper), 'parchment');
  eq(await page.evaluate(() => window.ClackSound.getProfile()), 'heavy');
  eq(await page.evaluate(() => getComputedStyle(document.getElementById('editor')).color), 'rgb(31, 61, 116)');
});

/* ---------------- feature 5: story chapters and cards ---------------- */

test('story: chapters add, switch, rename, delete and persist', async ({ page }) => {
  await page.click('#modeGrid [data-mode="story"]');
  assert(await page.locator('#chapterBar').isVisible(), 'chapter bar visible');
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').count(), 1);
  await page.fill('#editor', 'Chapter one text');
  await page.click('[data-chapter-action="add"]');
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').count(), 2);
  eq(await page.inputValue('#editor'), '');
  await page.fill('#editor', 'Chapter two text');
  await page.locator('.chapter-tab[data-chapter-action="open"]').first().click();
  eq(await page.inputValue('#editor'), 'Chapter one text');
  page.__onDialog = async (d) => d.accept('Opening');
  await page.click('[data-chapter-action="rename"]');
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').first().textContent(), 'Opening');
  page.__onDialog = async (d) => d.accept();
  await page.click('[data-chapter-action="delete"]');
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').count(), 1);
  eq(await page.inputValue('#editor'), 'Chapter two text');
  await sleep(400);
  await page.reload();
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').count(), 1);
  eq(await page.inputValue('#editor'), 'Chapter two text');
});

test('story: character and plot cards save and persist', async ({ page }) => {
  await page.click('#modeGrid [data-mode="story"]');
  await page.click('#btnTools');
  await page.click('[data-story-action="addChar"]');
  await page.fill('[data-char-field="name"]', 'Mara');
  await page.fill('[data-char-field="role"]', 'Keeper');
  await page.fill('[data-char-field="notes"]', 'Afraid of the dark');
  await page.click('[data-story-action="addPlot"]');
  await page.fill('[data-plot-field="title"]', 'The lamp');
  await page.fill('[data-plot-field="notes"]', 'She lights it at dawn');
  await page.selectOption('[data-plot-field="status"]', 'draft');
  await sleep(400);
  let d = (await storedDrafts(page))[0];
  eq(d.characters[0].name, 'Mara');
  eq(d.characters[0].role, 'Keeper');
  eq(d.characters[0].notes, 'Afraid of the dark');
  eq(d.plots[0].title, 'The lamp');
  eq(d.plots[0].status, 'draft');
  eq(d.plots[0].notes, 'She lights it at dawn');
  await page.reload();
  await page.click('#btnTools');
  eq(await page.inputValue('[data-char-field="name"]'), 'Mara');
  eq(await page.inputValue('[data-plot-field="status"]'), 'draft');
  await page.click('[data-story-action="delChar"]');
  await sleep(150);
  d = (await storedDrafts(page))[0];
  eq(d.characters.length, 0);
});

/* ---------------- feature 6: script tools ---------------- */

test('script: scene list, character list and click-to-insert', async ({ page }) => {
  await page.click('#modeGrid [data-mode="script"]');
  const cue = ' '.repeat(22) + 'MARA';
  const base = 'INT. CAFE - DAY\n\nMARA sits by the window.\n\n' + cue + '\n' + ' '.repeat(10) + 'One more page.\n\nEXT. STREET - NIGHT\n';
  await page.fill('#editor', base);
  await page.click('#btnTools');
  eq(await page.locator('.scene-list li').count(), 2, 'two scenes');
  assert((await page.locator('.scene-list').textContent()).includes('INT. CAFE - DAY'), 'scene text');
  eq(await page.locator('#toolsBody .chip[data-insert-char="MARA"]').count(), 1, 'character chip in tools');
  assert(await page.locator('#paperExtra .char-chip[data-insert-char="MARA"]').isVisible(), 'character chip on paper');
  await page.click('#paperExtra .char-chip[data-insert-char="MARA"]');
  eq(await page.inputValue('#editor'), base + cue + '\n', 'cue inserted from paper chip');
  await page.click('#toolsBody .chip[data-insert-char="MARA"]');
  eq(await page.inputValue('#editor'), base + cue + '\n' + cue + '\n', 'cue inserted from tools chip');
});

/* ---------------- feature 7: journal tools ---------------- */

test('journal: mood, prompt, calendar and streak save', async ({ page }) => {
  await page.click('#modeGrid [data-mode="journal"]');
  await page.fill('#titleInput', 'Today');
  await page.fill('#editor', 'A quiet day by the sea.');
  await page.click('#btnTools');
  assert((await page.locator('.streak').textContent()).includes('1 day'), 'streak starts at one day');
  await page.locator('[data-journal-action="mood"]').nth(1).click();
  let d = (await storedDrafts(page))[0];
  assert(d.journal && d.journal.mood.length > 0, 'mood saved');
  eq(await page.locator('.chip[data-journal-action="mood"].active').count(), 1, 'mood highlighted');
  eq(await page.locator('[data-journal-action="mood"].active').textContent(), d.journal.mood, 'active mood matches');
  await page.click('[data-journal-action="newPrompt"]');
  d = (await storedDrafts(page))[0];
  assert(d.journal.prompt.length > 5, 'prompt saved');
  eq(await page.locator('.prompt-text').textContent(), d.journal.prompt, 'prompt shown');
  const before = d.journal.date;
  await page.click('[data-journal-action="prevMonth"]');
  d = (await storedDrafts(page))[0];
  eq(d.journal.date, before, 'browsing months keeps the entry date');
  const cell = page.locator('.cal-cell[data-journal-action="pickDay"]').nth(9);
  const day = await cell.getAttribute('data-day');
  await cell.click();
  d = (await storedDrafts(page))[0];
  eq(d.journal.date, day, 'picked day saved');
  eq(await page.locator('.cal-cell[data-day="' + day + '"].active').count(), 1, 'picked day highlighted');
  assert(await page.locator('.cal-cell.has').count() >= 1, 'entry day marked on the calendar');
});

test('journal: passcode lock encrypts the text and unlock restores it', async ({ page }) => {
  await page.click('#modeGrid [data-mode="journal"]');
  await page.fill('#titleInput', 'Private');
  await page.fill('#editor', 'zebra secrets live here');
  await page.click('#btnTools');
  page.__onDialog = async (d) => d.accept('1234');
  await page.click('[data-journal-action="lock"]');
  await waitFor(async () => (await storedDrafts(page))[0].locked === true, 5000, 'draft locked');
  let d = (await storedDrafts(page))[0];
  assert(d.content.startsWith('enc:v1:'), 'content encrypted');
  assert(!d.content.includes('zebra'), 'plain text not stored');
  assert(await page.locator('#editor').isDisabled(), 'editor disabled while locked');
  eq(await page.inputValue('#editor'), '');
  assert((await page.textContent('#toolsBody')).includes('This entry is locked'), 'locked note in tools');
  await page.fill('#searchInput', 'zebra');
  assert((await page.textContent('#draftList')).includes('No drafts match'), 'locked entry not searchable');
  await page.fill('#searchInput', '');
  page.__onDialog = async (d) => d.accept('9999');
  await page.click('[data-journal-action="unlock"]');
  await waitFor(async () => (await page.textContent('#toast')).includes('Wrong passcode'), 5000, 'wrong passcode toast');
  assert(await page.locator('#editor').isDisabled(), 'still locked after a wrong passcode');
  await sleep(300);
  await page.reload();
  assert(await page.locator('#editor').isDisabled(), 'locked after reload');
  eq((await storedDrafts(page))[0].locked, true);
  await page.click('#btnTools');
  page.__onDialog = async (d) => d.accept('1234');
  await page.click('[data-journal-action="unlock"]');
  await waitFor(async () => (await page.inputValue('#editor')) === 'zebra secrets live here', 8000, 'unlocked text');
  d = (await storedDrafts(page))[0];
  eq(d.locked, true, 'still locked in storage while reading');
  assert(d.content.startsWith('enc:v1:'), 'still encrypted while reading');
  assert(await page.locator('#editor').evaluate((el) => el.readOnly), 'reading is read-only');
  await page.click('[data-journal-action="removeLock"]');
  await waitFor(async () => (await storedDrafts(page))[0].locked === false, 8000, 'lock removed');
  eq((await storedDrafts(page))[0].content, 'zebra secrets live here', 'plain text back');
});

test('letter: a template asks before replacing written text', async ({ page }) => {
  await page.click('#modeGrid [data-mode="letter"]');
  await page.fill('#editor', 'my own words');
  await page.click('#btnTools');
  page.__onDialog = async (d) => d.dismiss();
  await page.click('[data-letter-action="template"][data-tpl="formal"]');
  eq(await page.inputValue('#editor'), 'my own words');
  page.__onDialog = async (d) => d.accept();
  await page.click('[data-letter-action="template"][data-tpl="formal"]');
  assert((await page.inputValue('#editor')).startsWith('Dear'), 'replaced after confirming');
});

test('two tabs keep each other\'s drafts', async ({ page, context }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'tab one');
  await sleep(500);
  const other = await context.newPage();
  await other.goto(page.url());
  await other.selectOption('#newMode', 'note');
  await other.click('#btnNew');
  await other.fill('#editor', 'tab two');
  await sleep(500);
  await page.fill('#editor', 'tab one again');
  await sleep(500);
  const texts = (await storedDrafts(page)).map((d) => d.content).sort();
  eq(texts.join('|'), 'tab one again|tab two');
});

test('a deleted draft keeps none of its text', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#editor', 'remove me completely');
  await sleep(500);
  page.__onDialog = async (d) => d.accept();
  await page.click('.draft-item [data-del]', { force: true });
  const raw = await page.evaluate(() => localStorage.getItem('clack.v2.drafts'));
  assert(!raw.includes('remove me completely'), 'text removed from storage');
  assert(raw.includes('"deleted":true'), 'delete still recorded');
});

test('journal: mismatched passcodes leave the entry unlocked', async ({ page }) => {
  await page.click('#modeGrid [data-mode="journal"]');
  await page.fill('#editor', 'keep me readable');
  await page.click('#btnTools');
  let n = 0;
  page.__onDialog = async (d) => d.accept(n++ ? '4321' : '1234');
  await page.click('[data-journal-action="lock"]');
  await waitFor(async () => (await page.textContent('#toast')).includes('do not match'), 5000, 'mismatch toast');
  await sleep(400);
  eq((await storedDrafts(page))[0].content, 'keep me readable');
});

test('phone width: every top button is reachable through More', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.click('#modeGrid [data-mode="note"]');
  assert(!(await page.locator('#btnAccount').isVisible()), 'actions start closed');
  await page.click('#btnMore');
  for (const id of ['btnFocus', 'btnNight', 'btnNoBack', 'btnCopy', 'btnDownload', 'btnTools', 'btnAccount']) {
    const box = await page.locator('#' + id).boundingBox();
    assert(box && box.x >= 0 && box.x + box.width <= 360, id + ' is on screen');
  }
  await page.click('#btnDownload');
  assert(await page.locator('[data-download="txt"]').isVisible(), 'download choices shown');
  await page.click('#btnNight');
  assert(!(await page.locator('#btnNight').isVisible()), 'menu closes after a choice');
});

test('phone: the welcome machine fits on screen without scrolling', async ({ page }) => {
  for (const [width, height] of [[390, 844], [360, 740], [375, 667], [320, 640]]) {
    await page.setViewportSize({ width, height });
    const fit = await page.evaluate(() => ({
      scroll: document.documentElement.scrollHeight - window.innerHeight,
      kb: document.getElementById('keyboard').getBoundingClientRect().bottom,
      win: window.innerHeight
    }));
    assert(fit.scroll <= 0, width + 'x' + height + ' welcome page does not scroll: ' + fit.scroll);
    assert(fit.kb <= fit.win, width + 'x' + height + ' keyboard is on screen: ' + Math.round(fit.kb) + ' > ' + fit.win);
  }
});

test('phone: buttons are at least 44px and the editor text is 16px', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.click('#modeGrid [data-mode="story"]');
  await page.fill('#editor', Array.from({ length: 20 }, (_, i) => 'Tap test line ' + i).join('\n'));
  const tooSmall = (sel) => page.evaluate((s) => {
    const out = [];
    for (const el of document.querySelectorAll(s)) {
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      const r = el.getBoundingClientRect();
      if (!r.width && !r.height) continue;
      if (r.width < 43.5 || r.height < 43.5) out.push((el.id || el.className || el.tagName) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
    }
    return out;
  }, sel);
  eq(await page.evaluate(() => getComputedStyle(document.getElementById('editor')).fontSize), '16px', 'editor text is 16px');
  eq(await tooSmall('.paper-foot button, .chapter-bar button'), [], 'sheet buttons are 44px');
  eq(await tooSmall('#btnSidebar, #btnMore, #goalChip, #pagesTab'), [], 'top bar buttons are 44px');
  await page.click('#btnMore');
  eq(await tooSmall('#topActions button:not([hidden])'), [], 'More menu items are 44px');
  const bar = await page.locator('.topbar').boundingBox();
  const actions = await page.locator('#topActions').boundingBox();
  assert(actions.y >= bar.y + bar.height - 1, 'More menu opens below the top bar');
  await page.click('#btnDownload');
  eq(await tooSmall('#downloadMenu button'), [], 'Download choices are 44px');
  await page.click('#btnMore');
  await page.click('#btnSidebar');
  eq(await tooSmall('.sidebar button, .sidebar select, .sidebar input:not([type="file"]), .sidebar .draft-item'), [], 'sidebar controls are 44px');
  await page.click('#btnSidebar');
  await page.click('#btnMore');
  await page.click('#btnTools');
  eq(await tooSmall('#toolsPanel button, #toolsPanel input, #toolsPanel select, #toolsPanel textarea'), [], 'Tools panel controls are 44px');
  await page.click('#btnCloseTools');
  await page.click('#btnLook');
  eq(await tooSmall('.modal button, .modal input'), [], 'Look dialog controls are 44px');
});

/* ---------------- feature 8: letter tools ---------------- */

test('letter: envelope preview, template, wax seal and print', async ({ page }) => {
  await page.click('#modeGrid [data-mode="letter"]');
  await page.click('#btnTools');
  await page.fill('[data-letter-field="from"]', 'Ada');
  await page.fill('[data-letter-field="to"]', 'Bob');
  await page.fill('[data-letter-field="address"]', '1 Long Road\nTown');
  eq(await page.locator('.env-to').textContent(), 'Bob');
  assert((await page.locator('.env-addr').textContent()).includes('Town'), 'address preview');
  await page.click('[data-letter-action="template"][data-tpl="friendly"]');
  const body = await page.inputValue('#editor');
  assert(body.startsWith('Dear Bob,') && body.endsWith('Ada'), 'template filled: ' + body);
  await page.click('[data-letter-action="seal"]');
  eq(await page.locator('.seal-status').textContent(), 'Sealed');
  await sleep(400);
  let d = (await storedDrafts(page))[0];
  eq(d.letter.from, 'Ada');
  eq(d.letter.sealed, true);
  await page.reload();
  await page.click('#btnTools');
  eq(await page.inputValue('[data-letter-field="to"]'), 'Bob');
  eq(await page.locator('.seal-status').textContent(), 'Sealed');
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.locator('#printRoot .wax-seal').count(), 1, 'seal in print view');
  await page.click('[data-letter-action="seal"]');
  eq(await page.locator('.seal-status').textContent(), 'Not sealed');
});

/* ---------------- feature 9: poem tools ---------------- */

test('poem: live syllable counts and rhyme finder', async ({ page }) => {
  page.__rhymeOffline = false;
  await page.route('https://api.datamuse.com/**', (route) => {
    if (page.__rhymeOffline) return route.abort();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ word: 'said' }, { word: 'bed' }]) });
  });
  await page.click('#modeGrid [data-mode="poem"]');
  await page.click('#btnTools');
  await page.fill('#editor', 'Roses are red\nViolets are blue');
  const summary = await page.locator('#paperExtra .syll-summary').textContent();
  assert(/^Syllables: \d+ · 2 lines$/.test(summary), 'paper syllable summary: ' + summary);
  const total = await page.locator('#poemSyllTotal').textContent();
  assert(/^\d+ total · 2 lines$/.test(total), 'tools syllable total: ' + total);
  const expected = await page.evaluate(() => window.ClackLogic.countSyllables('Roses are red\nViolets are blue'));
  assert(summary.includes('Syllables: ' + expected), 'count matches logic: ' + summary + ' vs ' + expected);
  await page.fill('#rhymeWord', 'red');
  await page.click('[data-poem-action="rhyme"]');
  await waitFor(async () => (await page.locator('#rhymeResults .chip').count()) === 2, 4000, 'rhyme results');
  const before = await page.inputValue('#editor');
  await page.click('#rhymeResults .chip[data-insert-char="bed"]');
  eq(await page.inputValue('#editor'), before + 'bed ', 'rhyme word inserted');
  assert((await page.locator('#poemSyllTotal').textContent()).endsWith('2 lines'), 'tools panel stays live');
  page.__rhymeOffline = true;
  await page.fill('#rhymeWord', 'moon');
  await page.click('[data-poem-action="rhyme"]');
  await waitFor(async () => (await page.locator('#rhymeResults').textContent()).includes('Offline'), 4000, 'offline fallback');
});

/* ---------------- pages ---------------- */

test('pages: a full sheet flies to the side tab and a new sheet feeds in', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Long note');
  const cap = await page.evaluate(() => {
    const ta = document.getElementById('editor');
    return Math.floor(ta.clientHeight / parseFloat(getComputedStyle(ta).lineHeight));
  });
  assert(cap >= 8, 'a sheet holds at least 8 lines: ' + cap);
  const lines = [];
  for (let i = 1; i <= cap + 3; i++) lines.push('Line ' + i + ' of a long note');
  const firstPage = lines.slice(0, cap).join('\n');
  await page.fill('#editor', firstPage);
  assert(!(await page.locator('#pagesTab').isVisible()), 'one sheet: no side tab yet');
  await page.focus('#editor');
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.page-fly', { timeout: 1500 });
  eq(await page.inputValue('#editor'), '', 'the next sheet is blank');
  assert(await page.locator('#pagesTab').isVisible(), 'side tab shows after the first sheet');
  eq(await page.textContent('#pagesTabCount'), '2', 'two pages');
  await page.keyboard.type('Second page words');
  eq(await page.inputValue('#editor'), 'Second page words', 'typing goes on the new sheet');
  await waitFor(async () => (await page.locator('.page-fly').count()) === 0, 2500, 'the flying sheet lands');
  await sleep(450);
  let saved = (await storedDrafts(page))[0];
  eq(saved.content, firstPage + '\nSecond page words', 'the draft keeps all text');
  eq(await page.textContent('#wordCount'), (cap * 6 + 3) + ' words', 'words count all pages');

  await page.click('#pagesTab');
  assert(await page.locator('#pagesDrawer').isVisible(), 'page list opens');
  eq(await page.locator('#pagesList .page-item').count(), 2, 'two pages in the list');
  const first = await page.locator('#pagesList .page-item').nth(0).textContent();
  assert(first.includes('Page 1') && first.includes('Line 1 of a long note'), 'first page in the list: ' + first);
  const second = await page.locator('#pagesList .page-item').nth(1).textContent();
  assert(second.includes('in machine') && second.includes('Second page words'), 'current page marked: ' + second);
  await page.locator('#pagesList .page-item').nth(0).click();
  eq(await page.inputValue('#editor'), firstPage, 'the first sheet comes back to the machine');
  eq(await page.locator('#pagesList .page-item.active').getAttribute('data-page'), '0', 'first page is active');
  await page.locator('#pagesList .page-item').nth(1).click();
  eq(await page.inputValue('#editor'), 'Second page words', 'the second sheet goes back in');
  await page.keyboard.press('Escape');
  assert(!(await page.locator('#pagesDrawer').isVisible()), 'Esc closes the page list');

  /* A big paste fills several sheets and keeps every line. */
  await newDraft(page, 'note');
  const many = [];
  for (let i = 1; i <= cap * 3 + 5; i++) many.push('Pasted line ' + i);
  await page.fill('#editor', many.join('\n'));
  await waitFor(async () => parseInt(await page.textContent('#pagesTabCount'), 10) >= 3, 2500, 'paste makes three pages');
  await sleep(450);
  saved = (await storedDrafts(page)).find((d) => d.content.startsWith('Pasted line 1'));
  eq(saved.content, many.join('\n'), 'the big paste keeps all text');
  const lastPage = many[cap * 3] + '\n' + many.slice(cap * 3 + 1).join('\n');
  eq(await page.inputValue('#editor'), lastPage, 'the last sheet holds the rest');

  await page.reload();
  assert(await page.locator('#pagesTab').isVisible(), 'pages stay after a reload');
  assert(parseInt(await page.textContent('#pagesTabCount'), 10) >= 3, 'pages are counted again after reload');
  eq(await page.inputValue('#editor'), lastPage, 'the last sheet is in the machine after reload');
  await page.click('#pagesTab');
  await page.locator('#pagesList .page-item').nth(0).click();
  eq(await page.inputValue('#editor'), many.slice(0, cap).join('\n'), 'the first sheet is there after reload');
});

test('pages: editing an earlier page keeps every word', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Earlier page edit');
  const cap = await page.evaluate(() => {
    const ta = document.getElementById('editor');
    return Math.floor(ta.clientHeight / parseFloat(getComputedStyle(ta).lineHeight));
  });
  const lines = [];
  for (let i = 1; i <= cap * 3; i++) lines.push('Line ' + i);
  await page.fill('#editor', lines.join('\n'));
  await waitFor(async () => parseInt(await page.textContent('#pagesTabCount'), 10) >= 3, 2500, 'three pages');
  await sleep(450);

  await page.click('#pagesTab');
  await page.locator('#pagesList .page-item').nth(0).click();
  const firstPage = lines.slice(0, cap).join('\n');
  eq(await page.inputValue('#editor'), firstPage, 'first page in machine');

  const extra = [];
  for (let i = 1; i <= cap + 2; i++) extra.push('Extra ' + i);
  await page.fill('#editor', firstPage + '\n' + extra.join('\n'));
  await waitFor(async () => (await page.locator('.page-fly').count()) === 0, 3000, 'fly done').catch(() => {});
  await sleep(500);

  const expected = [...lines.slice(0, cap), ...extra, ...lines.slice(cap)].join('\n');
  const saved = (await storedDrafts(page))[0];
  eq(saved.content, expected, 'all words kept, none doubled');
  assert(parseInt(await page.textContent('#pagesTabCount'), 10) >= 3, 'still has pages');

  /* More typing goes after the new lines, before the old next page. */
  await page.keyboard.type(' ADDED');
  await sleep(600);
  const typed = (await storedDrafts(page))[0];
  const after = [...lines.slice(0, cap), ...extra.slice(0, -1), extra[extra.length - 1] + ' ADDED', ...lines.slice(cap)].join('\n');
  eq(typed.content, after, 'typing goes on after the new words');
});

test('phone: the pages tab and page list work on a small screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.click('#modeGrid [data-mode="note"]');
  const cap = await page.evaluate(() => {
    const ta = document.getElementById('editor');
    return Math.floor(ta.clientHeight / parseFloat(getComputedStyle(ta).lineHeight));
  });
  const lines = [];
  for (let i = 1; i <= cap + 2; i++) lines.push('Phone line ' + i);
  await page.fill('#editor', lines.join('\n'));
  await waitFor(async () => await page.locator('#pagesTab').isVisible(), 2500, 'pages tab shows on the phone');
  const tab = await page.locator('#pagesTab').boundingBox();
  assert(tab && tab.x >= 0 && tab.x + tab.width <= 360 && tab.y >= 0 && tab.y + tab.height <= 740, 'pages tab is on screen: ' + JSON.stringify(tab));
  assert(tab.height >= 44, 'pages tab is easy to tap: ' + Math.round(tab.height));
  await page.click('#pagesTab');
  eq(await page.locator('#pagesList .page-item').count(), 2, 'two pages on the phone');
  const item = await page.locator('#pagesList .page-item').nth(0).boundingBox();
  assert(item && item.x >= 0 && item.x + item.width <= 360 && item.height >= 44, 'page item is on screen and easy to tap');
  await page.locator('#pagesList .page-item').nth(0).click();
  eq(await page.inputValue('#editor'), lines.slice(0, cap).join('\n'), 'the first page opens on the phone');
  await page.click('#btnClosePages');
  assert(!(await page.locator('#pagesDrawer').isVisible()), 'close button hides the page list');
});

/* ---------------- backup and restore ---------------- */

test('backup exports all drafts to one JSON file and restore brings them back on a new browser', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Backup note');
  await page.fill('#editor', 'ink and paper');
  await newDraft(page, 'story');
  await page.fill('#titleInput', 'Backup story');
  await page.fill('#editor', 'Chapter one words');
  await page.click('[data-chapter-action="add"]');
  await page.fill('#editor', 'Chapter two words');
  await newDraft(page, 'poem');
  await page.fill('#titleInput', 'Backup poem');
  await page.fill('#editor', 'roses are red');
  await sleep(450);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnBackup')]);
  assert(/^clack-backup-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), 'backup file name: ' + dl.suggestedFilename());
  const file = await dl.path();
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  eq(data.app, 'clack', 'backup app');
  eq(data.version, 1, 'backup version');
  assert(!isNaN(Date.parse(data.exportedAt)), 'exportedAt is a date');
  eq(data.drafts.length, 3, 'three drafts in the backup');
  assert(data.drafts.some(function (d) { return d.title === 'Backup note' && d.content === 'ink and paper'; }), 'note in backup');
  const story = data.drafts.find(function (d) { return d.title === 'Backup story'; });
  eq(story.chapters.length, 2, 'story chapters in backup');
  eq(story.chapters[1].content, 'Chapter two words', 'second chapter in backup');
  assert((await page.textContent('#toast')).includes('3 drafts'), 'export toast');

  const b = await openApp({ cloud: cloudCfg });
  try {
    assert(await b.page.locator('#welcome').isVisible(), 'new browser starts empty');
    b.page.__onDialog = async (d) => d.accept();
    const [fc] = await Promise.all([b.page.waitForEvent('filechooser'), b.page.click('#btnRestore')]);
    await fc.setFiles(file);
    await waitFor(async () => (await b.page.locator('#draftList .draft-item').count()) === 3, 6000, 'three drafts restored');
    assert((await b.page.textContent('#toast')).includes('3 added'), 'restore toast');
    const titles = await b.page.locator('#draftList .di-title').allTextContents();
    assert(titles.includes('Backup note') && titles.includes('Backup story') && titles.includes('Backup poem'), 'restored titles: ' + titles.join(', '));
    const saved = await storedDrafts(b.page);
    eq(saved.length, 3, 'three drafts stored');
    assert(saved.some(function (d) { return d.title === 'Backup poem' && d.content === 'roses are red'; }), 'poem text stored');
    await b.page.locator('#draftList .draft-item', { hasText: 'Backup story' }).click();
    eq(await b.page.inputValue('#editor'), 'Chapter one words', 'restored story chapter one');
    eq(await b.page.locator('.chapter-tab[data-chapter-action="open"]').count(), 2, 'restored story has two chapters');
    await b.page.locator('#draftList .draft-item', { hasText: 'Backup note' }).click();
    eq(await b.page.inputValue('#editor'), 'ink and paper', 'restored note text');
    await b.page.reload();
    eq(await b.page.locator('#draftList .draft-item').count(), 3, 'restored drafts stay after reload');
    if (b.errors.length) throw new Error(b.errors.join(' | '));
  } finally { await b.context.close(); }
});

test('restore keeps newer local drafts, brings back a deleted draft and skips unchanged ones', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Alpha');
  await page.fill('#editor', 'first version');
  await newDraft(page, 'note');
  await page.fill('#titleInput', 'Beta');
  await page.fill('#editor', 'beta text');
  await sleep(450);

  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnBackup')]);
  const backup = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));

  /* Change the device after the backup: delete Beta, edit Alpha, add Gamma. */
  page.__onDialog = async (d) => d.accept();
  await page.locator('#draftList .draft-item', { hasText: 'Beta' }).locator('.di-del').click();
  await page.locator('#draftList .draft-item', { hasText: 'Alpha' }).click();
  await page.fill('#editor', 'second version');
  await newDraft(page, 'note');
  await page.fill('#titleInput', 'Gamma');
  await page.fill('#editor', 'gamma text');
  await sleep(450);

  let asked = '';
  page.__onDialog = async (d) => { asked = d.message(); await d.accept(); };
  let [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(await dl.path());
  await waitFor(async () => (await page.textContent('#toast')).includes('1 unchanged'), 5000, 'restore toast');
  assert(asked.startsWith('Restore 2 drafts from ') && asked.includes('Drafts on this device stay'), 'confirm names the draft count and keeps local drafts: ' + asked);
  eq(await page.textContent('#toast'), 'Restored: 1 added, 0 updated, 1 unchanged.', 'restore counts');
  eq(await page.locator('#draftList .draft-item').count(), 3, 'Alpha, Beta and Gamma are listed');
  let saved = await storedDrafts(page);
  const alpha = saved.find(function (d) { return d.title === 'Alpha'; });
  const beta = saved.find(function (d) { return d.title === 'Beta'; });
  eq(alpha.content, 'second version', 'newer local Alpha stays');
  eq(beta.content, 'beta text', 'deleted Beta comes back');
  eq(beta.deleted, false, 'Beta is live again');
  assert(saved.some(function (d) { return d.title === 'Gamma' && d.content === 'gamma text'; }), 'Gamma not in the backup stays');

  /* A backup copy with a newer time updates the draft on this device. */
  const edited = backup.drafts.find(function (d) { return d.title === 'Alpha'; });
  edited.content = 'from a newer backup';
  edited.updatedAt = Math.max(alpha.updatedAt, Date.now()) + 100000;
  const newerFile = path.join(ARTIFACTS, 'backup-newer.json');
  fs.writeFileSync(newerFile, JSON.stringify(backup));
  page.__onDialog = async (d) => d.dismiss();
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(newerFile);
  await sleep(300);
  eq((await storedDrafts(page)).find(function (d) { return d.title === 'Alpha'; }).content, 'second version', 'cancelled restore changes nothing');

  page.__onDialog = async (d) => d.accept();
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(newerFile);
  await waitFor(async () => (await page.textContent('#toast')).includes('1 updated'), 5000, 'update toast');
  eq(await page.textContent('#toast'), 'Restored: 0 added, 1 updated, 1 unchanged.', 'update counts');
  saved = await storedDrafts(page);
  eq(saved.find(function (d) { return d.title === 'Alpha'; }).content, 'from a newer backup', 'newer backup copy updates Alpha');
  eq(saved.length, 3, 'no extra drafts');
});

test('restore rejects files that are not backups and an empty backup downloads nothing', async ({ page }) => {
  await page.click('#btnBackup');
  await sleep(200);
  assert((await page.textContent('#toast')).includes('No drafts to back up'), 'empty backup message');
  eq(await page.locator('#draftList .draft-item').count(), 0, 'no drafts');

  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Keep me');
  await page.fill('#editor', 'safe words');
  await sleep(450);
  let confirmed = false;
  page.__onDialog = async (d) => { confirmed = true; await d.dismiss(); };

  const badJson = path.join(ARTIFACTS, 'not-a-backup.json');
  fs.writeFileSync(badJson, '{not json');
  let [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(badJson);
  await waitFor(async () => (await page.textContent('#toast')).includes('not valid JSON'), 4000, 'bad json message');

  const wrong = path.join(ARTIFACTS, 'wrong-shape.json');
  fs.writeFileSync(wrong, JSON.stringify({ hello: 'world' }));
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(wrong);
  await waitFor(async () => (await page.textContent('#toast')).includes('not a Clack backup'), 4000, 'wrong shape message');

  const future = path.join(ARTIFACTS, 'future-backup.json');
  fs.writeFileSync(future, JSON.stringify({ app: 'clack', version: 99, drafts: [{ id: 'z', title: 'Z', mode: 'note', content: 'z' }] }));
  [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btnRestore')]);
  await fc.setFiles(future);
  await waitFor(async () => (await page.textContent('#toast')).includes('newer version'), 4000, 'future version message');

  assert(!confirmed, 'bad files never ask to restore');
  const saved = await storedDrafts(page);
  eq(saved.length, 1, 'one draft stored');
  eq(saved[0].title, 'Keep me', 'draft unchanged');
  eq(await page.inputValue('#editor'), 'safe words', 'editor unchanged');
});

/* ---------------- runner ---------------- */

let failed = 0;
const only = process.env.TEST_ONLY || '';
for (let i = 0; i < tests.length; i++) {
  const t = tests[i];
  if (only && !t.name.includes(only)) continue;

  cloud.reset();
  const init = t.name.startsWith('old saved drafts')
    ? () => {
        localStorage.setItem('clack.drafts', JSON.stringify([
          { id: 'legacy-1', title: 'Old Draft', text: 'Saved by the first version.', mode: 'note', updated: 1690000000 }
        ]));
      }
    : null;
  const { context, page, errors } = await openApp({ init, cloud: t.opts.noCloud ? null : cloudCfg });
  try {
    await t.fn({ page, context, errors });
    if (errors.length) throw new Error(errors.join(' | '));
    console.log('  ok  ' + t.name);
  } catch (e) {
    failed++;
    console.log(' FAIL ' + t.name + '\n      ' + String(e && e.message ? e.message : e).split('\n')[0]);
    try { await page.screenshot({ path: path.join(ARTIFACTS, 'fail-' + i + '.png'), fullPage: false }); } catch (err) {}
  }
  await context.close();
}
await browser.close();
srv.server.close();
console.log(failed ? `\n${failed} of ${tests.length} failed` : `\nAll ${tests.length} tests passed`);
process.exit(failed ? 1 : 0);
