/* Feature test with real sample content for every writing mode and tool. */
import fs from 'node:fs';
import path from 'node:path';
import { startStaticServer, ROOT } from './helpers.mjs';
import { startMockSupabase } from './mock-supabase.mjs';
import { launchBrowser, openApp as openAppIn, waitFor, signUpUi, newDraft, storedDrafts, download, assert, eq, sleep } from './harness.mjs';

const srv = await startStaticServer();
const cloud = await startMockSupabase();
const cloudCfg = { url: cloud.url, key: cloud.key };
const baseURL = srv.url;
const browser = await launchBrowser();
const ARTIFACTS = path.join(ROOT, 'tests', 'artifacts');
fs.mkdirSync(ARTIFACTS, { recursive: true });

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
const openApp = (opts = {}) => openAppIn(browser, baseURL, opts);

async function assertPdf(page) {
  const pdf = await page.pdf({ format: 'Letter', printBackground: true });
  eq(pdf.subarray(0, 5).toString(), '%PDF-', 'valid PDF');
  assert(pdf.length > 1500, 'PDF has content');
}

/* ---------------- sample 1: typewriter keyboard and sound ---------------- */

test('typewriter sample: key motion, carriage return, bell, sounds and look', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.click('#editor');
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
  const shifted = await page.evaluate(() => document.getElementById('kbCarriage').style.getPropertyValue('--kb-shift'));
  assert(parseFloat(shifted) < -20, 'carriage steps left with each key: ' + shifted);
  await page.keyboard.press('Enter');
  await sleep(260);
  let kb = await page.evaluate(() => window.__kb);
  assert(kb.lit > 0, 'keys dip down when pressed');
  assert(kb.striking > 0, 'paper gets a strike nudge');
  assert(kb.returning > 0, 'carriage returns on Enter');
  assert(kb.ring > 0, 'brass bell swings with the return ding');
  const ringsAfterEnter = kb.ring;
  eq(await page.evaluate(() => document.getElementById('kbCarriage').style.getPropertyValue('--kb-shift')), '0px', 'carriage back at the left');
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

  await page.click('#btnLook');
  eq(await page.locator('.chip[data-sound]').count(), 4, 'four sound styles');
  await page.click('[data-sound="heavy"]');
  eq(await page.evaluate(() => window.ClackSound.getProfile()), 'heavy', 'sound style switches');
  const before = await page.evaluate(() => window.ClackSound.stats.keys);
  await page.click('#lookTest');
  await waitFor(async () => (await page.evaluate(() => window.ClackSound.stats.keys)) > before, 3000, 'test sound plays');
  await page.click('[data-sound="classic"]');
  eq(await page.evaluate(() => window.ClackSound.getProfile()), 'classic', 'back to old typewriter');
  await page.click('#modalClose');

  await page.click('#btnSound');
  const ringsMuted = await page.evaluate(() => window.__kb.ring);
  await page.evaluate(() => window.ClackSound.bell());
  await sleep(30);
  assert((await page.evaluate(() => window.__kb.ring)) > ringsMuted, 'brass bell swings with sound off');
  await page.click('#btnSound');

  await page.click('#btnKeys');
  assert(!(await page.locator('#keyboard').isVisible()), 'keyboard hides');
  await page.click('#btnKeys');
  assert(await page.locator('#keyboard').isVisible(), 'keyboard shows');
});

/* ---------------- sample 2: note ---------------- */

test('note sample: save, reload, copy, export, goal, no-backspace, focus, night, search', async ({ page }) => {
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Shopping list');
  await page.click('#editor');
  await page.keyboard.type('buy ink, paper and a new ribbon\ncall the printer at noon');
  eq(await page.textContent('#wordCount'), '12 words', 'word count');
  await sleep(500);
  assert((await page.textContent('#statusSaved')).startsWith('Saved'), 'saved label');
  const saved = await storedDrafts(page);
  eq(saved[0].title, 'Shopping list', 'title saved');
  eq(saved[0].content, 'buy ink, paper and a new ribbon\ncall the printer at noon', 'text saved');

  await page.reload();
  eq(await page.inputValue('#titleInput'), 'Shopping list', 'title after reload');
  eq(await page.inputValue('#editor'), 'buy ink, paper and a new ribbon\ncall the printer at noon', 'text after reload');

  await page.click('#btnCopy');
  await sleep(150);
  eq((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), 'buy ink, paper and a new ribbon\ncall the printer at noon', 'clipboard text');
  assert((await page.textContent('#toast')).includes('Copied'), 'copy toast');

  const txt = await download(page, 'txt');
  eq(txt.name, 'Shopping list.txt', 'txt name');
  const txtBody = fs.readFileSync(txt.file, 'utf8');
  assert(txtBody.includes('buy ink, paper and a new ribbon\r\ncall the printer at noon'), 'txt has both sample lines');
  const word = await download(page, 'word');
  eq(word.name, 'Shopping list.doc', 'word name');
  assert(fs.readFileSync(word.file, 'utf8').includes('call the printer at noon'), 'word has the sample text');
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.evaluate(() => window.__prints), 1, 'print called once');
  eq(await page.locator('#printRoot .print-title').textContent(), 'Shopping list', 'pdf title');
  assert((await page.locator('#printRoot .print-body').textContent()).includes('buy ink, paper and a new ribbon'), 'pdf body');
  await assertPdf(page);

  page.__onDialog = async (d) => d.accept('12');
  await page.click('#goalChip');
  eq(await page.textContent('#goalText'), '12 / 12 words', 'goal reached');
  assert(await page.locator('#goalChip').evaluate((el) => el.classList.contains('done')), 'goal marked done');

  await page.click('#btnNoBack');
  await page.click('#editor');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  eq(await page.inputValue('#editor'), 'buy ink, paper and a new ribbon\ncall the printer at noon', 'backspace blocked');
  assert((await page.textContent('#toast')).includes('No-backspace'), 'no-backspace toast');
  await page.click('#btnNoBack');
  await page.click('#editor');
  await page.keyboard.press('End');
  await page.keyboard.press('Backspace');
  eq(await page.inputValue('#editor'), 'buy ink, paper and a new ribbon\ncall the printer at noo', 'backspace works again');

  await page.click('#btnFocus');
  assert(await page.evaluate(() => document.body.classList.contains('focus')), 'focus on');
  assert(!(await page.locator('#sidebar').isVisible()), 'sidebar hidden in focus');
  assert(await page.locator('#editor').isVisible(), 'editor visible in focus');
  await page.keyboard.press('Escape');
  assert(!(await page.evaluate(() => document.body.classList.contains('focus'))), 'focus off');
  await page.click('#btnNight');
  eq(await page.evaluate(() => document.body.dataset.theme), 'night', 'night on');
  eq(await page.textContent('#btnNight'), 'Day', 'night button label');
  await page.click('#btnNight');
  eq(await page.evaluate(() => document.body.dataset.theme), 'day', 'day again');

  await newDraft(page, 'story');
  await page.fill('#titleInput', 'The Sea');
  await page.fill('#editor', 'salt wind and sea glass');
  await newDraft(page, 'poem');
  await page.fill('#titleInput', 'Sea song');
  await page.fill('#editor', 'the blue sea hums');
  await sleep(400);
  await page.fill('#searchInput', 'sea');
  eq(await page.locator('#draftList .draft-item').count(), 2, 'two drafts match sea');
  await page.fill('#searchInput', 'ribbon');
  eq(await page.locator('#draftList .draft-item').count(), 1, 'one draft matches ribbon');
  await page.locator('#draftList .draft-item').first().click();
  eq(await page.inputValue('#titleInput'), 'Shopping list', 'search opens the note');
  await page.fill('#searchInput', '');
  eq(await page.locator('#draftList .draft-item').count(), 3, 'all three drafts listed');
});

/* ---------------- sample 3: story ---------------- */

test('story sample: chapters, character card, plot card, TXT, Word and PDF', async ({ page }) => {
  const ch1 = 'The lamp had not been lit for nine nights.\n\nMara climbed the stairs with the storm at her back. She set the match to the wick.';
  const ch2 = 'By morning, a small boat was tied to the jetty.';
  await page.click('#modeGrid [data-mode="story"]');
  await page.fill('#titleInput', 'The Lighthouse Keeper');
  await page.fill('#editor', ch1);
  await page.click('[data-chapter-action="add"]');
  eq(await page.locator('.chapter-tab[data-chapter-action="open"]').count(), 2, 'two chapters');
  eq(await page.inputValue('#editor'), '', 'new chapter is empty');
  page.__onDialog = async (d) => d.accept('The Boat');
  await page.click('[data-chapter-action="rename"]');
  await page.fill('#editor', ch2);
  eq(await page.textContent('#wordCount'), '36 words', 'word count across chapters');
  await page.locator('.chapter-tab[data-chapter-action="open"]').first().click();
  eq(await page.inputValue('#editor'), ch1, 'first chapter text is back');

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
  eq(d.title, 'The Lighthouse Keeper', 'story title saved');
  eq(d.chapters.length, 2, 'two chapters saved');
  eq(d.chapters[1].title, 'The Boat', 'chapter title saved');
  eq(d.chapters[1].content, ch2, 'chapter text saved');
  eq(d.characters[0].name, 'Mara', 'character saved');
  eq(d.characters[0].role, 'Keeper', 'character role saved');
  eq(d.plots[0].title, 'The lamp', 'plot saved');
  eq(d.plots[0].status, 'draft', 'plot status saved');
  await page.reload();
  await page.click('#btnTools');
  eq(await page.inputValue('[data-char-field="name"]'), 'Mara', 'character after reload');
  eq(await page.inputValue('[data-plot-field="title"]'), 'The lamp', 'plot after reload');
  await page.locator('.chapter-tab[data-chapter-action="open"]').first().click();

  const txt = await download(page, 'txt');
  eq(txt.name, 'The Lighthouse Keeper.txt', 'txt name');
  const txtBody = fs.readFileSync(txt.file, 'utf8');
  assert(txtBody.includes('The lamp had not been lit for nine nights.'), 'txt has chapter one');
  assert(txtBody.includes('The Boat') && txtBody.includes('By morning, a small boat was tied to the jetty.'), 'txt has chapter two');
  const word = await download(page, 'word');
  const doc = fs.readFileSync(word.file, 'utf8');
  assert(doc.includes('page-break-before:always') && doc.includes('The Boat'), 'word splits chapters');
  assert(doc.includes('Mara climbed the stairs'), 'word has chapter text');
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.locator('#printRoot .print-chapter').count(), 2, 'pdf has two chapters');
  eq(await page.locator('#printRoot .print-title').textContent(), 'The Lighthouse Keeper', 'pdf title');
  const printText = await page.locator('#printRoot').textContent();
  assert(printText.includes('She set the match to the wick.') && printText.includes('By morning, a small boat'), 'pdf has both chapters');
  await assertPdf(page);
});

/* ---------------- sample 4: script ---------------- */

test('script sample: Tab cycle, scenes, characters, click-to-insert, screenplay PDF', async ({ page }) => {
  const cue = ' '.repeat(22) + 'MARA';
  const script = [
    'INT. COFFEE SHOP - DAY',
    '',
    'Mara sits by the window, typing.',
    '',
    cue,
    ' '.repeat(10) + 'One more page, then I stop.',
    '',
    'EXT. HARBOR - NIGHT',
    '',
    'The lamp is lit.'
  ].join('\n');

  await newDraft(page, 'script');
  await page.click('#editor');
  await page.keyboard.type('ELENA');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'ELENA', 'Tab makes a character cue');
  await page.keyboard.press('Tab');
  await page.keyboard.type('Wait for me.');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'ELENA\n' + ' '.repeat(16) + '(Wait for me.)', 'Tab makes a parenthetical');
  await page.keyboard.press('Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'ELENA\nWAIT FOR ME. TO:', 'Tab makes a transition');
  await page.keyboard.press('Shift+Tab');
  eq(await page.inputValue('#editor'), ' '.repeat(22) + 'ELENA\n' + ' '.repeat(16) + '(WAIT FOR ME. TO:)', 'Shift+Tab goes back');

  await page.fill('#titleInput', 'Coffee with ghosts');
  await page.fill('#editor', script);
  await page.click('#btnTools');
  eq(await page.locator('.scene-list li').count(), 2, 'two scenes found');
  const scenes = await page.locator('.scene-list').textContent();
  assert(scenes.includes('INT. COFFEE SHOP - DAY') && scenes.includes('EXT. HARBOR - NIGHT'), 'scene list shows the sample');
  eq(await page.locator('#toolsBody .chip[data-insert-char="MARA"]').count(), 1, 'MARA listed in tools');
  assert(await page.locator('#paperExtra .char-chip[data-insert-char="MARA"]').isVisible(), 'MARA chip on the paper');
  await page.click('#paperExtra .char-chip[data-insert-char="MARA"]');
  eq(await page.inputValue('#editor'), script + cue + '\n', 'character cue inserted');
  await page.fill('#editor', script);

  const txt = await download(page, 'txt');
  assert(fs.readFileSync(txt.file, 'utf8').includes('INT. COFFEE SHOP - DAY'), 'txt has the scene heading');
  const word = await download(page, 'word');
  const doc = fs.readFileSync(word.file, 'utf8');
  assert(doc.includes('1. INT. COFFEE SHOP - DAY') && doc.includes('2. EXT. HARBOR - NIGHT'), 'word numbers the scenes');
  assert(doc.includes('MARA') && doc.includes('One more page, then I stop.'), 'word has the character and dialogue');
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  assert((await page.locator('#printRoot .sp-page').count()) >= 1, 'pdf has at least one screenplay page');
  eq(await page.locator('#printRoot .sp-scene').count(), 2, 'pdf has two scene rows');
  const nums = await page.locator('#printRoot .sp-num').allTextContents();
  eq(nums, ['1', '2'], 'pdf scene numbers');
  assert((await page.locator('#printRoot .sp-character').first().textContent()).includes('MARA'), 'pdf character cue');
  assert((await page.locator('#printRoot .sp-dialogue').first().textContent()).includes('One more page, then I stop.'), 'pdf dialogue');
  await assertPdf(page);
});

/* ---------------- sample 5: journal ---------------- */

test('journal sample: mood, prompt, calendar, streak, lock and unlock', async ({ page }) => {
  const entry = 'A quiet day by the sea. The wind was soft.';
  await page.click('#modeGrid [data-mode="journal"]');
  await page.fill('#titleInput', 'Today');
  await page.fill('#editor', entry);
  await page.click('#btnTools');
  assert((await page.locator('.streak').textContent()).includes('1 day'), 'streak starts at one day');
  await page.locator('[data-journal-action="mood"]').nth(1).click();
  let d = (await storedDrafts(page))[0];
  assert(d.journal && d.journal.mood.length > 0, 'mood saved');
  eq(await page.locator('.chip[data-journal-action="mood"].active').count(), 1, 'mood highlighted');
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
  assert(await page.locator('.cal-cell.has').count() >= 1, 'entry day marked on calendar');

  page.__onDialog = async (dlg) => dlg.accept('2468');
  await page.click('[data-journal-action="lock"]');
  await waitFor(async () => (await storedDrafts(page))[0].locked === true, 5000, 'draft locked');
  d = (await storedDrafts(page))[0];
  assert(d.content.startsWith('enc:v1:'), 'content encrypted');
  assert(!d.content.includes('quiet day'), 'plain text not stored');
  assert(await page.locator('#editor').isDisabled(), 'editor disabled while locked');
  eq(await page.inputValue('#editor'), '', 'locked editor shows no text');
  await page.fill('#searchInput', 'quiet');
  assert((await page.textContent('#draftList')).includes('No drafts match'), 'locked entry not searchable');
  await page.fill('#searchInput', '');
  page.__onDialog = async (dlg) => dlg.accept('0000');
  await page.click('[data-journal-action="unlock"]');
  await waitFor(async () => (await page.textContent('#toast')).includes('Wrong passcode'), 5000, 'wrong passcode toast');
  assert(await page.locator('#editor').isDisabled(), 'still locked after wrong passcode');
  await sleep(300);
  await page.reload();
  assert(await page.locator('#editor').isDisabled(), 'locked after reload');
  eq((await storedDrafts(page))[0].locked, true, 'still locked in storage');
  await page.click('#btnTools');
  page.__onDialog = async (dlg) => dlg.accept('2468');
  await page.click('[data-journal-action="unlock"]');
  await waitFor(async () => (await page.inputValue('#editor')) === entry, 8000, 'unlocked text');
  d = (await storedDrafts(page))[0];
  eq(d.locked, true, 'still locked in storage while reading');
  assert(d.content.startsWith('enc:v1:'), 'still encrypted while reading');
  assert(await page.locator('#editor').evaluate((el) => el.readOnly), 'reading is read-only');
  await page.click('[data-journal-action="removeLock"]');
  await waitFor(async () => (await storedDrafts(page))[0].locked === false, 8000, 'lock removed');
  eq((await storedDrafts(page))[0].content, entry, 'plain text back');
});

/* ---------------- sample 6: letter ---------------- */

test('letter sample: template, envelope, seal, print and unseal', async ({ page }) => {
  const body = 'Dear Bob,\n\nThank you so much for the tea set.\n\nWith gratitude,\nAda';
  await page.click('#modeGrid [data-mode="letter"]');
  await page.fill('#titleInput', 'A thank-you letter');
  await page.click('#btnTools');
  await page.fill('[data-letter-field="from"]', 'Ada');
  await page.fill('[data-letter-field="to"]', 'Bob');
  await page.fill('[data-letter-field="address"]', '1 Long Road\nTown');
  eq(await page.locator('.env-to').textContent(), 'Bob', 'envelope shows the recipient');
  assert((await page.locator('.env-addr').textContent()).includes('Town'), 'envelope shows the address');
  eq(await page.locator('[data-letter-action="template"]').count(), 4, 'four templates');
  await page.click('[data-letter-action="template"][data-tpl="thanks"]');
  const filled = await page.inputValue('#editor');
  assert(filled.startsWith('Dear Bob,') && filled.endsWith('Ada') && filled.includes('Thank you so much'), 'template fills the letter: ' + filled);
  await page.fill('#editor', body);
  await page.click('[data-letter-action="seal"]');
  eq(await page.locator('.seal-status').textContent(), 'Sealed', 'seal status');
  await sleep(400);
  let d = (await storedDrafts(page))[0];
  eq(d.letter.from, 'Ada', 'sender saved');
  eq(d.letter.to, 'Bob', 'recipient saved');
  eq(d.letter.template, 'thanks', 'template saved');
  eq(d.letter.sealed, true, 'seal saved');
  await page.reload();
  await page.click('#btnTools');
  eq(await page.inputValue('[data-letter-field="to"]'), 'Bob', 'recipient after reload');
  eq(await page.locator('.seal-status').textContent(), 'Sealed', 'seal after reload');

  const txt = await download(page, 'txt');
  const txtBody = fs.readFileSync(txt.file, 'utf8');
  assert(txtBody.includes('A thank-you letter') && txtBody.includes('Thank you so much for the tea set.'), 'txt has the letter');
  await page.click('#btnDownload');
  await page.click('[data-download="pdf"]');
  await sleep(250);
  eq(await page.locator('#printRoot .wax-seal').count(), 1, 'seal prints on the PDF');
  eq(await page.locator('#printRoot .print-title').textContent(), 'A thank-you letter', 'letter title on the PDF');
  assert((await page.locator('#printRoot .print-body').textContent()).includes('Thank you so much for the tea set.'), 'letter body on the PDF');
  await assertPdf(page);
  await page.click('[data-letter-action="seal"]');
  eq(await page.locator('.seal-status').textContent(), 'Not sealed', 'seal removed');
});

/* ---------------- sample 7: poem ---------------- */

test('poem sample: syllable counts, rhyme finder, insert and offline note', async ({ page }) => {
  const poem = 'Morning light is gold\nRivers run and sing\nOld bells softly ring';
  page.__rhymeOffline = false;
  await page.route('https://api.datamuse.com/**', (route) => {
    if (page.__rhymeOffline) return route.abort();
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify([{ word: 'sing' }, { word: 'king' }]) });
  });
  await page.click('#modeGrid [data-mode="poem"]');
  await page.fill('#titleInput', 'Morning song');
  await page.fill('#editor', poem);
  await page.click('#btnTools');
  const summary = await page.locator('#paperExtra .syll-summary').textContent();
  assert(/^Syllables: \d+ · 3 lines$/.test(summary), 'paper syllable summary: ' + summary);
  const expected = await page.evaluate(() => window.ClackLogic.countSyllables('Morning light is gold\nRivers run and sing\nOld bells softly ring'));
  assert(summary.includes('Syllables: ' + expected), 'count matches logic: ' + summary + ' vs ' + expected);
  const total = await page.locator('#poemSyllTotal').textContent();
  assert(total.startsWith(expected + ' total · 3 lines'), 'tools syllable total: ' + total);
  eq(await page.locator('#poemSyllRows .syll-line').count(), 3, 'one syllable count per line');
  await page.fill('#rhymeWord', 'ring');
  await page.click('[data-poem-action="rhyme"]');
  await waitFor(async () => (await page.locator('#rhymeResults .chip').count()) === 2, 4000, 'rhyme results');
  const before = await page.inputValue('#editor');
  await page.click('#rhymeResults .chip[data-insert-char="king"]');
  eq(await page.inputValue('#editor'), before + 'king ', 'rhyme word inserted');
  assert((await page.locator('#poemSyllTotal').textContent()).endsWith('3 lines'), 'tools panel stays live');
  await sleep(400);
  eq((await storedDrafts(page))[0].content, before + 'king ', 'poem saved');
  page.__rhymeOffline = true;
  await page.fill('#rhymeWord', 'moon');
  await page.click('[data-poem-action="rhyme"]');
  await waitFor(async () => (await page.locator('#rhymeResults').textContent()).includes('Offline'), 4000, 'offline fallback');
});

/* ---------------- sample 8: cloud sync ---------------- */

test('cloud sample: sign up, write a note, then get it on a second device', async ({ page }) => {
  await signUpUi(page, 'sample@test.dev', 'secret123');
  await page.click('#modeGrid [data-mode="note"]');
  await page.fill('#titleInput', 'Shared Sample');
  await page.fill('#editor', 'Synced words travel to my phone.');
  await waitFor(() => cloud.state.drafts.size === 1, 9000, 'sample draft pushed');
  const row = Array.from(cloud.state.drafts.values())[0];
  eq(row.payload.title, 'Shared Sample', 'cloud title');
  eq(row.payload.content, 'Synced words travel to my phone.', 'cloud text');
  await waitFor(async () => (await page.textContent('#accountMini')).includes('Synced'), 9000, 'status synced');

  const b = await openApp({ cloud: cloudCfg });
  try {
    await b.page.click('#btnAccount');
    await b.page.fill('#authEmail', 'sample@test.dev');
    await b.page.fill('#authPass', 'secret123');
    await b.page.click('#authSignIn');
    await waitFor(async () => (await b.page.locator('#draftList .draft-item').count()) === 1, 9000, 'sample draft on device B');
    await b.page.locator('.draft-item').first().click();
    eq(await b.page.inputValue('#titleInput'), 'Shared Sample', 'title on device B');
    eq(await b.page.inputValue('#editor'), 'Synced words travel to my phone.', 'text on device B');
    if (b.errors.length) throw new Error(b.errors.join(' | '));
  } finally { await b.context.close(); }
});

/* ---------------- runner ---------------- */

let failed = 0;
const only = process.env.TEST_ONLY || '';
for (let i = 0; i < tests.length; i++) {
  const t = tests[i];
  if (only && !t.name.includes(only)) continue;
  cloud.reset();
  const { context, page, errors } = await openApp({ cloud: cloudCfg });
  try {
    await t.fn({ page, context, errors });
    if (errors.length) throw new Error(errors.join(' | '));
    console.log('  ok  ' + t.name);
  } catch (e) {
    failed++;
    console.log(' FAIL ' + t.name + '\n      ' + String(e && e.message ? e.message : e).split('\n')[0]);
    try { await page.screenshot({ path: path.join(ARTIFACTS, 'sample-fail-' + i + '.png') }); } catch (err) {}
  }
  await context.close();
}
await browser.close();
srv.server.close();
console.log(failed ? `\n${failed} of ${tests.length} sample tests failed` : `\nAll ${tests.length} sample tests passed`);
process.exit(failed ? 1 : 0);
