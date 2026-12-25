const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../js/logic.js');
const S = require('../js/script.js');
const E = require('../js/export.js');

test('wordCount counts words and ignores empty space', function () {
  assert.equal(L.wordCount(''), 0);
  assert.equal(L.wordCount('   \n '), 0);
  assert.equal(L.wordCount('One two three.'), 3);
  assert.equal(L.wordCount('A well-known writer wrote 2 books.'), 6);
});

test('newDraft and normalizeDraft keep a stable shape', function () {
  const d = L.newDraft('story', 1700000000000);
  assert.equal(d.mode, 'story');
  assert.equal(d.chapters.length, 1);
  assert.equal(d.goal, 300);
  const n = L.normalizeDraft({ id: 'x', mode: 'bogus', content: 'hi' });
  assert.equal(n.mode, 'note');
  assert.equal(n.content, 'hi');
  assert.equal(n.deleted, false);
  assert.ok(n.updatedAt > 0);
});

test('fromLegacy imports an array of drafts and an object map', function () {
  const a = L.fromLegacy([{ title: 'Old', text: 'Hello old world', mode: 'poem', updated: 1700000000 }]);
  assert.equal(a.length, 1);
  assert.equal(a[0].title, 'Old');
  assert.equal(a[0].content, 'Hello old world');
  assert.equal(a[0].mode, 'poem');
  assert.equal(a[0].updatedAt, 1700000000000);
  const b = L.fromLegacy({ k1: { name: 'Keyed', body: 'Body text' } });
  assert.equal(b.length, 1);
  assert.equal(b[0].id, 'k1');
  assert.equal(b[0].content, 'Body text');
});

test('mergeDrafts keeps the newer copy and lists what to push', function () {
  const local = [
    { id: 'a', title: 'A local newer', content: 'new', updatedAt: 300, deleted: false },
    { id: 'b', title: 'B local older', content: 'old', updatedAt: 100, deleted: false },
    { id: 'c', title: 'C local only', content: 'mine', updatedAt: 50, deleted: false }
  ];
  const remote = [
    { id: 'a', payload: { id: 'a', title: 'A remote older', content: 'old', updatedAt: 200 } },
    { id: 'b', payload: { id: 'b', title: 'B remote newer', content: 'new', updatedAt: 200 } },
    { id: 'd', payload: { id: 'd', title: 'D remote only', content: 'theirs', updatedAt: 200 } }
  ];
  const r = L.mergeDrafts(local, remote);
  const byId = {};
  r.merged.forEach(function (d) { byId[d.id] = d; });
  assert.equal(byId.a.title, 'A local newer');
  assert.equal(byId.b.title, 'B remote newer');
  assert.equal(byId.c.title, 'C local only');
  assert.equal(byId.d.title, 'D remote only');
  assert.deepEqual(r.toPush.map(function (d) { return d.id; }).sort(), ['a', 'c']);
  // Equal timestamps keep local data.
  const tie = L.mergeDrafts([{ id: 'x', title: 'local', updatedAt: 5 }], [{ id: 'x', payload: { id: 'x', title: 'remote', updatedAt: 5 } }]);
  assert.equal(tie.merged[0].title, 'local');
  assert.equal(tie.toPush.length, 0);
});

test('draftBody joins story chapters and draftWordCount adds them', function () {
  const d = L.normalizeDraft({
    mode: 'story',
    chapters: [{ title: 'One', content: 'Hello there' }, { title: 'Two', content: 'More words here' }]
  });
  const body = L.draftBody(d);
  assert.match(body, /^One\n\nHello there\n\n\nTwo\n\nMore words here$/);
  assert.equal(L.draftWordCount(d), 5);
});

test('classifyScriptLine detects screenplay elements', function () {
  assert.equal(S.classifyScriptLine('INT. COFFEE SHOP - DAY'), 'scene');
  assert.equal(S.classifyScriptLine('EXT. HOUSE - NIGHT'), 'scene');
  assert.equal(S.classifyScriptLine('INT./EXT. CAR - DAY'), 'scene');
  assert.equal(S.classifyScriptLine('Mara runs to the door.'), 'action');
  assert.equal(S.classifyScriptLine(' '.repeat(22) + 'MARA'), 'character');
  assert.equal(S.classifyScriptLine(' '.repeat(10) + 'Hello there.'), 'dialogue');
  assert.equal(S.classifyScriptLine(' '.repeat(16) + '(softly)'), 'parenthetical');
  assert.equal(S.classifyScriptLine('CUT TO:'), 'transition');
  assert.equal(S.classifyScriptLine('   '), 'blank');
});

test('nextScriptType and setScriptLineType cycle the line style', function () {
  assert.equal(S.nextScriptType('action', false), 'character');
  assert.equal(S.nextScriptType('character', false), 'dialogue');
  assert.equal(S.nextScriptType('dialogue', false), 'parenthetical');
  assert.equal(S.nextScriptType('parenthetical', false), 'transition');
  assert.equal(S.nextScriptType('transition', false), 'action');
  assert.equal(S.nextScriptType('action', true), 'transition');
  assert.equal(S.nextScriptType('blank', false), 'character');

  assert.equal(S.setScriptLineType('Mara opens the door', 'character'), ' '.repeat(22) + 'MARA OPENS THE DOOR');
  assert.equal(S.setScriptLineType(' '.repeat(10) + 'Hello there', 'parenthetical'), ' '.repeat(16) + '(Hello there)');
  assert.equal(S.setScriptLineType(' '.repeat(16) + '(softly)', 'transition'), 'SOFTLY TO:');
  assert.equal(S.setScriptLineType('CUT TO:', 'action'), 'CUT');
  assert.equal(S.setScriptLineType('FADE IN.', 'action'), 'FADE IN.');
  assert.equal(S.setScriptLineType('', 'dialogue'), ' '.repeat(10));
  assert.equal(S.setScriptLineType(' '.repeat(22) + 'mara', 'dialogue'), ' '.repeat(10) + 'mara');
});

test('wrapText wraps by word and breaks long words', function () {
  assert.deepEqual(S.wrapText('one two three four', 9), ['one two', 'three', 'four']);
  assert.deepEqual(S.wrapText('abcdefghij', 4), ['abcd', 'efgh', 'ij']);
  assert.deepEqual(S.wrapText('', 10), ['']);
});

test('paginateScreenplay numbers scenes, wraps dialogue and keeps cues with dialogue', function () {
  const script = [
    'INT. ROOM - DAY', '', 'Mara types.', '',
    ' '.repeat(22) + 'MARA', ' '.repeat(10) + 'This is a fairly long line of dialogue that should wrap across more than one line on the page for sure.', '',
    'EXT. STREET - NIGHT', '', 'She walks home.', '', 'CUT TO:', ''
  ].join('\n');
  const pages = S.paginateScreenplay(script);
  assert.equal(pages.length, 1);
  const all = pages[0];
  const scenes = all.filter(function (l) { return l.type === 'scene'; });
  assert.equal(scenes.length, 2);
  assert.equal(scenes[0].sceneNumber, 1);
  assert.equal(scenes[1].sceneNumber, 2);
  assert.equal(all.filter(function (l) { return l.type === 'dialogue'; }).length >= 2, true);
  assert.equal(all[all.length - 1].type, 'transition');

  const flow = [];
  for (let i = 0; i < 53; i++) flow.push('Action line number ' + i + '.');
  flow.push('', ' '.repeat(22) + 'MARA', ' '.repeat(10) + 'Hello.');
  const p2 = S.paginateScreenplay(flow.join('\n'));
  assert.equal(p2.length, 2);
  assert.ok(p2[0].length <= S.METRICS.pageLines);
  assert.notEqual(p2[0][p2[0].length - 1].type, 'character');
  assert.equal(p2[1][0].type, 'character');

  const many = [];
  for (let i = 0; i < 120; i++) many.push('Action line.');
  const p3 = S.paginateScreenplay(many.join('\n'));
  assert.equal(p3.length, 3);
  assert.equal(p3[0].length, 55);
  assert.equal(p3[2].length, 10);
});

test('buildTxt has the title, CRLF line endings and the body', function () {
  const d = L.newDraft('note', 1700000000000);
  d.title = 'My Note';
  d.content = 'Line one\nLine two';
  const txt = E.buildTxt(d);
  assert.ok(txt.startsWith('My Note\r\n\r\nLine one\r\nLine two'));
  assert.ok(txt.endsWith('\r\n'));
});

test('buildDocHtml makes a Word file with escaped text', function () {
  const d = L.newDraft('note', 1700000000000);
  d.title = 'A & B';
  d.content = '<b>Hello</b> & "friends"';
  const html = E.buildDocHtml(d);
  assert.ok(html.includes('urn:schemas-microsoft-com:office:word'));
  assert.ok(html.includes('A &amp; B'));
  assert.ok(html.includes('&lt;b&gt;Hello&lt;/b&gt; &amp; &quot;friends&quot;'));
  assert.ok(html.includes('Courier New'));

  const s = L.newDraft('script', 1700000000000);
  s.content = 'INT. ROOM - DAY\n\n' + ' '.repeat(22) + 'MARA\n' + ' '.repeat(10) + 'Hello.';
  const doc = E.buildDocHtml(s);
  assert.ok(doc.includes('1. INT. ROOM - DAY'));
  assert.ok(doc.includes('margin:0 0 0 2.2in'));
  assert.ok(doc.includes('>MARA</p>'));
});

test('buildPrintHtml paginates scripts and escapes prose', function () {
  const s = L.newDraft('script', 1700000000000);
  s.content = 'INT. ROOM - DAY\n\nMara types.';
  const html = E.buildPrintHtml(s);
  assert.ok(html.includes('print-script'));
  assert.ok(html.includes('class="sp-page"'));
  assert.ok(html.includes('<span class="sp-num">1</span>'));

  const n = L.newDraft('note', 1700000000000);
  n.title = 'Title <x>';
  n.content = 'a < b';
  const h2 = E.buildPrintHtml(n);
  assert.ok(h2.includes('print-title">Title &lt;x&gt;<'));
  assert.ok(h2.includes('a &lt; b'));
});

test('searchDrafts finds matches in titles, text and story chapters', function () {
  const drafts = [
    { id: '1', title: 'Shopping list', mode: 'note', content: 'apples and bananas, more bananas', updatedAt: 1, deleted: false },
    { id: '2', title: 'The Sea', mode: 'story', content: '', updatedAt: 2, deleted: false, chapters: [
      { id: 'c1', title: 'Dawn', content: 'the lighthouse waits' },
      { id: 'c2', title: 'Dusk', content: 'a banana bread picnic by the sea' }
    ] },
    { id: '3', title: 'Gone', mode: 'note', content: 'sea sea sea', updatedAt: 3, deleted: true }
  ];
  const r = L.searchDrafts(drafts, 'banana');
  assert.equal(r.length, 2);
  const shop = r.find(function (x) { return x.id === '1'; });
  assert.equal(shop.hits, 2);
  assert.equal(shop.snippet.match, 'banana');
  assert.equal(shop.titleMatch, false);
  const story = r.find(function (x) { return x.id === '2'; });
  assert.equal(story.where, 'Dusk');
  assert.equal(story.chapterId, 'c2');
  const sea = L.searchDrafts(drafts, 'SEA');
  assert.equal(sea.length, 1, 'deleted drafts are skipped');
  assert.equal(sea[0].titleMatch, true);
  assert.equal(sea[0].hits, 1);
  assert.deepEqual(L.searchDrafts(drafts, '   '), []);
  assert.deepEqual(L.searchDrafts(drafts, 'zzz'), []);
});

test('highlightHtml escapes text and marks every match', function () {
  assert.equal(L.highlightHtml('a <b> & cat', 'b'), 'a &lt;<mark>b</mark>&gt; &amp; cat');
  assert.equal(L.highlightHtml('Sea sea SEArch', 'sea'), '<mark>Sea</mark> <mark>sea</mark> <mark>SEA</mark>rch');
  assert.equal(L.highlightHtml('<x>', ''), '&lt;x&gt;');
});

/* ---------- backup and restore ---------- */

test('buildBackup keeps live drafts and skips deleted ones', function () {
  const a = L.newDraft('note', 1700000000000);
  a.title = 'Alpha'; a.content = 'first';
  const s = L.newDraft('story', 1700000001000);
  s.title = 'Tale';
  s.chapters = [{ id: 'c1', title: 'One', content: 'chapter one' }, { id: 'c2', title: 'Two', content: 'chapter two' }];
  s.characters = [{ id: 'x1', name: 'Mara', role: 'hero', notes: 'notes' }];
  const gone = L.newDraft('note', 1700000002000);
  gone.title = 'Gone'; gone.deleted = true;
  const b = L.buildBackup([a, s, gone], 1700000009000);
  assert.equal(b.app, 'clack');
  assert.equal(b.version, L.BACKUP_VERSION);
  assert.equal(b.exportedAt, new Date(1700000009000).toISOString());
  assert.equal(b.drafts.length, 2);
  assert.equal(b.drafts[0].title, 'Alpha');
  assert.equal(b.drafts[0].content, 'first');
  assert.equal(b.drafts[1].mode, 'story');
  assert.equal(b.drafts[1].chapters.length, 2);
  assert.equal(b.drafts[1].chapters[1].content, 'chapter two');
  assert.equal(b.drafts[1].characters[0].name, 'Mara');
  assert.equal(b.drafts.some(function (d) { return d.deleted; }), false);
  assert.deepEqual(L.buildBackup([], 1700000009000).drafts, []);
});

test('parseBackup reads its own export, plain arrays and messy text', function () {
  const a = L.newDraft('note', 1700000000000);
  a.title = 'Round trip'; a.content = 'line one\nline two';
  const json = JSON.stringify(L.buildBackup([a], 1700000009000));
  const parsed = L.parseBackup('\uFEFF' + json);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.drafts.length, 1);
  assert.equal(parsed.drafts[0].id, a.id);
  assert.equal(parsed.drafts[0].title, 'Round trip');
  assert.equal(parsed.drafts[0].content, 'line one\nline two');

  const plain = L.parseBackup(JSON.stringify([{ id: 'p1', title: 'Plain', content: 'hi' }]));
  assert.equal(plain.ok, true);
  assert.equal(plain.drafts[0].title, 'Plain');

  const deleted = L.parseBackup(JSON.stringify({ drafts: [{ id: 'd1', content: 'x', deleted: true }, { id: 'd2', content: 'keep' }] }));
  assert.equal(deleted.drafts.length, 1);
  assert.equal(deleted.drafts[0].id, 'd2');

  const dup = L.parseBackup(JSON.stringify([{ id: 'x', content: 'old', updatedAt: 1 }, { id: 'x', content: 'new', updatedAt: 2 }]));
  assert.equal(dup.drafts.length, 1);
  assert.equal(dup.drafts[0].content, 'new');
});

test('parseBackup rejects files that are not backups', function () {
  assert.equal(L.parseBackup('').ok, false);
  assert.equal(L.parseBackup('not json {').ok, false);
  assert.equal(L.parseBackup('{}').ok, false);
  assert.equal(L.parseBackup('123').ok, false);
  assert.equal(L.parseBackup('[1, 2, 3]').ok, false);
  assert.equal(L.parseBackup(JSON.stringify({ app: 'clack', version: 2, drafts: [{ id: 'a', content: 'x' }] })).ok, false);
  assert.equal(L.parseBackup(JSON.stringify({ version: 1, drafts: [] })).ok, false);
  assert.ok(L.parseBackup('{"foo": 1}').error.length > 0);
});

test('mergeRestore adds missing drafts, updates older ones and keeps newer local ones', function () {
  const localNewer = { id: 'a', title: 'Local newer', mode: 'note', content: 'second version', updatedAt: 200, createdAt: 100, deleted: false };
  const localOnly = { id: 'c', title: 'Only here', mode: 'note', content: 'local only', updatedAt: 50, createdAt: 50, deleted: false };
  const incoming = [
    { id: 'a', title: 'Alpha', mode: 'note', content: 'first version', updatedAt: 100, createdAt: 100 },
    { id: 'b', title: 'Beta', mode: 'story', content: '', updatedAt: 150, createdAt: 150, chapters: [{ id: 'ch1', title: 'One', content: 'chapter text' }] },
    { id: 'c', title: 'Older copy', mode: 'note', content: 'old', updatedAt: 40, createdAt: 40 }
  ];
  const r = L.mergeRestore([localNewer, localOnly], incoming, 1000);
  assert.equal(r.added, 1);
  assert.equal(r.updated, 0);
  assert.equal(r.skipped, 2);
  assert.equal(r.drafts.length, 3);
  assert.equal(r.drafts[0].content, 'second version', 'newer local copy stays');
  assert.equal(r.drafts.find(function (d) { return d.id === 'b'; }).chapters[0].content, 'chapter text');
  assert.equal(r.drafts.find(function (d) { return d.id === 'c'; }).content, 'local only', 'draft missing from the backup stays');

  const newer = L.mergeRestore(r.drafts, [{ id: 'a', title: 'Alpha', mode: 'note', content: 'from backup', updatedAt: 300, createdAt: 100 }], 1000);
  assert.equal(newer.updated, 1);
  assert.equal(newer.added, 0);
  assert.equal(newer.skipped, 0);
  assert.equal(newer.drafts.find(function (d) { return d.id === 'a'; }).content, 'from backup', 'newer backup copy wins');

  const tomb = { id: 'b', mode: 'story', content: '', updatedAt: 500, createdAt: 150, deleted: true, chapters: [{ id: 'ch1', title: 'One', content: 'chapter text' }] };
  const back = L.mergeRestore([tomb], [{ id: 'b', title: 'Beta', mode: 'story', content: '', updatedAt: 150, createdAt: 150, chapters: [{ id: 'ch1', title: 'One', content: 'chapter text' }] }], 1000);
  assert.equal(back.added, 1);
  assert.equal(back.drafts[0].deleted, false);
  assert.equal(back.drafts[0].title, 'Beta');
  assert.ok(back.drafts[0].updatedAt > 500, 'brought-back draft gets a time newer than the delete: ' + back.drafts[0].updatedAt);
});

/* ---------- undo delete ---------- */

test('restoreDeletedDraft puts an in-memory copy back in place of the tombstone', function () {
  const live = { id: 'a', title: 'Alpha', mode: 'note', content: 'hello', updatedAt: 100, createdAt: 50, deleted: false };
  const copy = { id: 'b', title: 'Beta', mode: 'story', content: '', updatedAt: 500, createdAt: 60, deleted: false, chapters: [{ id: 'c1', title: 'One', content: 'chapter one' }] };
  const tomb = { id: 'b', title: '', mode: 'story', content: '', createdAt: 60, updatedAt: 600, deleted: true, locked: false };
  const drafts = [live, tomb];
  assert.equal(L.restoreDeletedDraft(drafts, null, 1000), null, 'no copy gives null');
  assert.equal(L.restoreDeletedDraft(drafts, { title: 'No id' }, 1000), null, 'copy without id gives null');
  const back = L.restoreDeletedDraft(drafts, copy, 1000);
  assert.equal(drafts.length, 2, 'no extra draft');
  assert.equal(drafts[1], back, 'same place in the list');
  assert.equal(back.deleted, false);
  assert.equal(back.title, 'Beta');
  assert.equal(back.chapters[0].content, 'chapter one', 'story chapters stay');
  assert.equal(back.updatedAt, 1000, 'restored time is newer than the tombstone');
  assert.equal(copy.deleted, false, 'the kept copy is not changed');
  assert.notEqual(back, copy, 'the restored draft is a copy');
  assert.equal(live.title, 'Alpha', 'other drafts stay');

  const lone = [];
  const oldCopy = { id: 'c', mode: 'note', content: 'x', updatedAt: 9000, deleted: false };
  const added = L.restoreDeletedDraft(lone, oldCopy, 1000);
  assert.equal(lone.length, 1, 'a copy with no tombstone is added back');
  assert.equal(added.updatedAt, 9001, 'restored time is always newer than the copy');

  const later = L.restoreDeletedDraft([{ id: 'd', content: '', updatedAt: 5000, deleted: true }], { id: 'd', content: 'x', updatedAt: 100, deleted: false }, 1000);
  assert.equal(later.updatedAt, 5001, 'restored time is newer than the tombstone');
});
