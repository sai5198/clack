/* Clack app: state, rendering and events. */
(function () {
  'use strict';
  const L = window.ClackLogic;
  const S = window.ClackScript;
  const E = window.ClackExport;
  const Store = window.Store;
  const Sound = window.ClackSound;

  const DEFAULT_PREFS = {
    theme: 'day', ink: 'black', paper: 'cream', sound: 'classic', volume: 0.6,
    soundOn: true, bellOn: true, margin: 64, keyboardOn: true,
    focus: false, noBackspace: false
  };
  const KB_ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];

  const state = {
    drafts: [],
    prefs: Object.assign({}, DEFAULT_PREFS),
    activeId: null,
    activeChapterId: null,
    dirty: false,
    saveTimer: null,
    lastLineLen: 0,
    lastReachedId: null,
    pages: [],
    pageIndex: 0,
    pagesOpen: false,
    searchQuery: '',
    toolsOpen: false,
    keyEls: {},
    calView: null,
    reading: null,
    undoDelete: null
  };
  const UNDO_DELETE_MS = 8000;
  let undoTimer = null;

  /* Hooks and registries that later features use. */
  let onSaved = null;
  let onDraftChanged = null;
  let onDraftOpened = null;
  const TOOL_BUILDERS = {};
  const TOOL_HOOKS = {};
  const PRINT_EXTRAS = {};

  function $(id) { return document.getElementById(id); }

  /* ---------- preferences ---------- */
  function applyPrefs() {
    const p = state.prefs;
    document.body.dataset.theme = p.theme === 'night' ? 'night' : 'day';
    document.body.dataset.ink = p.ink || 'black';
    document.body.dataset.paper = p.paper || 'cream';
    document.body.classList.toggle('focus', !!p.focus);
    document.body.classList.toggle('no-keys', !p.keyboardOn);
    $('btnExitFocus').hidden = !p.focus;
    $('btnNight').textContent = p.theme === 'night' ? 'Day' : 'Night';
    $('btnNight').setAttribute('aria-pressed', String(p.theme === 'night'));
    $('btnFocus').setAttribute('aria-pressed', String(!!p.focus));
    $('btnNoBack').setAttribute('aria-pressed', String(!!p.noBackspace));
    $('btnNoBack').classList.toggle('on', !!p.noBackspace);
    $('btnKeys').setAttribute('aria-pressed', String(!!p.keyboardOn));
    $('btnSound').setAttribute('aria-pressed', String(!!p.soundOn));
    $('btnBell').setAttribute('aria-pressed', String(!!p.bellOn));
    Sound.setEnabled(!!p.soundOn);
    Sound.setBellEnabled(!!p.bellOn);
    Sound.setProfile(p.sound);
    Sound.setVolume(p.volume);
    Store.savePrefs(p);
  }
  function setPref(key, value) {
    state.prefs[key] = value;
    applyPrefs();
  }

  /* ---------- draft access ---------- */
  function visibleDrafts() {
    return state.drafts.filter(function (d) { return !d.deleted; });
  }
  function activeDraft() {
    return state.drafts.find(function (d) { return d.id === state.activeId && !d.deleted; }) || null;
  }
  function activeChapter(d) {
    if (!d.chapters || !d.chapters.length) return { id: '', title: '', content: d.content || '' };
    return d.chapters.find(function (c) { return c.id === state.activeChapterId; }) || d.chapters[0];
  }
  function currentText(d) {
    if (d.mode === 'story' && d.chapters && d.chapters.length) return activeChapter(d).content || '';
    return d.content || '';
  }
  function setCurrentText(d, text) {
    if (d.mode === 'story' && d.chapters && d.chapters.length) activeChapter(d).content = text;
    else d.content = text;
  }

  /* ---------- rendering ---------- */
  function renderAll() {
    renderList();
    const d = activeDraft();
    if (!d) {
      $('paper').hidden = true;
      $('welcome').hidden = false;
      document.body.classList.add('no-draft');
      state.pages = [];
      state.pageIndex = 0;
      state.pagesOpen = false;
      renderPagesUI();
      renderGoal();
      renderTools();
      return;
    }
    $('welcome').hidden = true;
    $('paper').hidden = false;
    document.body.classList.remove('no-draft');
    renderEditor();
    renderGoal();
    renderTools();
  }

  function renderEditor() {
    const d = activeDraft();
    if (!d) return;
    $('welcome').hidden = true;
    $('paper').hidden = false;
    document.body.classList.remove('no-draft');
    document.body.dataset.mode = d.mode;
    $('modeBadge').textContent = L.MODE_INFO[d.mode].label;
    $('titleInput').value = d.title || '';
    const ta = $('editor');
    ta.placeholder = L.PLACEHOLDERS[d.mode] || '';
    ta.readOnly = false;
    if (d.locked && state.reading && state.reading.id === d.id) {
      ta.disabled = false;
      ta.readOnly = true;
      ta.value = state.reading.text;
      showUnpaged(ta);
    } else if (d.locked) {
      ta.value = '';
      ta.disabled = true;
      ta.placeholder = 'Locked entry. Use Tools → Unlock.';
      showUnpaged(ta);
    } else {
      ta.disabled = false;
      ta.value = currentText(d);
      paginateEditor(ta);
    }
    updateMeta();
    renderChapterBar(d);
    refreshExtras(d);
    updateCounts();
    updateSavedLabel();
    state.pagesOpen = false;
    renderPagesUI();
    state.lastLineLen = lineLengthAt(ta.value, ta.value.length);
    state.lastReachedId = L.draftWordCount(d) >= (d.goal || 300) ? d.id : null;
    if (onDraftOpened) onDraftOpened(d);
  }

  function updateMeta() {
    const d = activeDraft();
    if (!d) { $('paperMeta').textContent = ''; return; }
    $('paperMeta').textContent = L.MODE_INFO[d.mode].label + ' · ' + L.timeAgo(d.createdAt).replace(' ago', ' ago');
  }

  function renderChapterBar(d) {
    if (!d || d.mode !== 'story') { $('chapterBar').hidden = true; $('chapterBar').innerHTML = ''; return; }
    if (typeof ensureStory === 'function') ensureStory(d);
    const active = state.activeChapterId || (d.chapters && d.chapters[0] && d.chapters[0].id);
    if (!state.activeChapterId && active) state.activeChapterId = active;
    if (!d.chapters || !d.chapters.length) { $('chapterBar').hidden = true; $('chapterBar').innerHTML = ''; return; }
    let html = '<div class="chapter-tabs">';
    d.chapters.forEach(function (c, i) {
      const on = c.id === state.activeChapterId;
      html += '<button class="chapter-tab' + (on ? ' active' : '') + '" data-chapter-action="open" data-chapter-id="' + L.escapeHtml(c.id) + '">' + L.escapeHtml(c.title || ('Chapter ' + (i + 1))) + '</button>';
    });
    html += '<button class="chapter-tab chapter-add" data-chapter-action="add">+ Chapter</button>';
    html += '</div>';
    html += '<div class="chapter-actions">';
    html += '<button class="mini" data-chapter-action="rename">Rename</button>';
    html += '<button class="mini" data-chapter-action="delete">Delete</button>';
    html += '</div>';
    $('chapterBar').innerHTML = html;
    $('chapterBar').hidden = false;
  }

  function refreshExtras(d) {
    $('paperExtra').innerHTML = '';
    if (!d) return;
    if (d.mode === 'poem') {
      const lines = String(d.content || '').split('\n');
      let total = 0;
      const rows = lines.map(function (ln, i) {
        const n = (window.ClackLogic && window.ClackLogic.syllableCount) ? window.ClackLogic.syllableCount(ln) : countSyllablesSimple(ln);
        total += n;
        return '<span class="syll-line">' + (i + 1) + '. ' + n + '</span>';
      });
      $('paperExtra').innerHTML = '<div class="syll-summary">Syllables: ' + total + ' · ' + lines.length + ' lines</div><div class="syll-rows">' + rows.join(' ') + '</div>';
    }
    if (d.mode === 'script') {
      const chars = extractScriptChars(d.content || '');
      if (chars.length) {
        $('paperExtra').innerHTML = '<div class="script-chars"><span class="sc-label">Characters:</span> ' + chars.map(function (c) { return '<button class="chip char-chip" data-insert-char="' + L.escapeHtml(c) + '">' + L.escapeHtml(c) + '</button>'; }).join(' ') + '</div>';
      }
    }
  }

  function countSyllablesSimple(text) {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    let n = 0;
    words.forEach(function (w) { n += syllableCountWord(w); });
    return n;
  }
  function syllableCountWord(w) {
    w = String(w || '').toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/e$/, '');
    const m = w.match(/[aeiouy]+/g);
    return Math.max(1, m ? m.length : 1);
  }
  function extractScriptChars(text) {
    const set = {};
    String(text || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (raw) {
      const t = raw.trim();
      if (!t) return;
      const indent = raw.length - raw.replace(/^\s+/, '').length;
      if (indent >= 18 && t === t.toUpperCase() && !/TO:$/.test(t)) set[t] = true;
    });
    return Object.keys(set);
  }

  /* chapter helpers */
  function switchChapter(chId) {
    const d = activeDraft(); if (!d || d.mode !== 'story') return;
    flushSave();
    state.activeChapterId = chId;
    renderEditor(); renderList(); renderTools();
  }
  function addChapter() {
    const d = activeDraft(); if (!d || d.mode !== 'story') return;
    ensureStory(d);
    flushSave();
    const ch = { id: L.uid('ch'), title: 'Chapter ' + (d.chapters.length + 1), content: '' };
    d.chapters.push(ch);
    touch(d); saveNow();
    state.activeChapterId = ch.id;
    renderEditor(); renderList(); renderTools();
  }
  function renameChapter() {
    const d = activeDraft(); if (!d || d.mode !== 'story') return;
    const ch = activeChapter(d);
    const ans = window.prompt('Chapter title:', ch.title || '');
    if (ans === null) return;
    ch.title = ans.trim() || ch.title;
    touch(d); saveNow();
    renderEditor(); renderList(); renderTools();
  }
  function deleteChapter() {
    const d = activeDraft(); if (!d || d.mode !== 'story') return;
    if (!d.chapters || d.chapters.length <= 1) { toast('Keep at least one chapter.'); return; }
    const ch = activeChapter(d);
    if (!window.confirm('Delete chapter "' + (ch.title || '') + '"?')) return;
    const idx = d.chapters.findIndex(function (c) { return c.id === ch.id; });
    d.chapters.splice(idx, 1);
    touch(d); saveNow();
    state.activeChapterId = d.chapters[Math.max(0, idx - 1)].id;
    renderEditor(); renderList(); renderTools();
  }
  function insertTextAtCursor(text) {
    const ta = $('editor');
    if (!ta) return;
    const s = ta.selectionStart, e = ta.selectionEnd;
    ta.setRangeText(text, s, e, 'end');
    onEditorInput();
  }

  /* ---------- pages: one sheet at a time; a full sheet flies to the side tab ---------- */
  function resizeEditor() {
    const ta = $('editor');
    ta.style.height = '';
    ta.scrollTop = 0;
  }
  /* Locked journal entries grow with their text; they are not split into pages. */
  function showUnpaged(ta) {
    state.pages = [{ text: ta.value, sep: '' }];
    state.pageIndex = 0;
    ta.style.height = 'auto';
    ta.style.height = Math.max(ta.scrollHeight, 300) + 'px';
  }
  /* Put text into the editor and read back if it fits the fixed sheet. */
  function pageFits(ta, text) {
    ta.value = text;
    return ta.scrollHeight <= ta.clientHeight + 1;
  }
  function pagesFullText(pages) {
    let out = '';
    for (let i = 0; i < pages.length; i++) out += pages[i].text + (i < pages.length - 1 ? pages[i].sep : '');
    return out;
  }
  /* Find where the sheet ends in text, starting at pos. Breaks after a line, or
   * at a word in one very long line. sep is the newline that sits between the
   * sheets ('' when a long line continues on the next sheet). */
  function nextPageCut(ta, text, pos) {
    if (pageFits(ta, text.slice(pos))) return { end: text.length, sep: '', all: true };
    let lo = pos + 1, hi = text.length - 1, best = pos;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pageFits(ta, text.slice(pos, mid))) { best = mid; lo = mid + 1; }
      else hi = mid - 1;
    }
    if (best <= pos) best = Math.min(text.length, pos + 1);
    if (best >= text.length) return { end: text.length, sep: '', all: true };
    if (text.charAt(best) === '\n') return { end: best, sep: '\n' };
    const nl = text.lastIndexOf('\n', best - 1);
    if (nl > pos) return { end: nl, sep: '\n' };
    const sp = text.lastIndexOf(' ', best - 1);
    if (sp >= pos) return { end: sp + 1, sep: '' };
    return { end: best, sep: '' };
  }
  function paginateText(ta, full) {
    full = String(full == null ? '' : full);
    if (!full) return [{ text: '', sep: '' }];
    const pages = [];
    let pos = 0, guard = 0;
    while (pos < full.length && guard++ < 5000) {
      const cut = nextPageCut(ta, full, pos);
      if (cut.all) { pages.push({ text: full.slice(pos), sep: '' }); break; }
      pages.push({ text: full.slice(pos, cut.end), sep: cut.sep });
      pos = cut.sep === '\n' ? cut.end + 1 : cut.end;
    }
    if (!pages.length) pages.push({ text: '', sep: '' });
    return pages;
  }
  function paginateEditor(ta) {
    resizeEditor();
    state.pages = paginateText(ta, ta.value);
    state.pageIndex = state.pages.length - 1;
    ta.value = state.pages[state.pageIndex].text;
    ta.scrollTop = 0;
  }
  /* Start of a page in the full draft text. */
  function pageStartOffset(pages, index) {
    let off = 0;
    for (let i = 0; i < index; i++) off += pages[i].text.length + pages[i].sep.length;
    return off;
  }
  /* Find the page and the place in it for an absolute caret position. */
  function caretSpot(pages, abs) {
    let off = 0;
    for (let i = 0; i < pages.length; i++) {
      const len = pages[i].text.length;
      if (abs <= off + len || i === pages.length - 1) {
        return { index: i, pos: Math.max(0, Math.min(len, abs - off)) };
      }
      off += len + pages[i].sep.length;
    }
    const last = pages[pages.length - 1];
    return { index: pages.length - 1, pos: last.text.length };
  }
  /* After a keystroke: keep the text on the sheet, or move full sheets to the stack. */
  function applyPageEdit(d, ta) {
    if (!state.pages.length) { state.pages = [{ text: '', sep: '' }]; state.pageIndex = 0; }
    let idx = Math.max(0, Math.min(state.pageIndex, state.pages.length - 1));
    state.pages[idx].text = ta.value;
    const sel = Number.isFinite(ta.selectionStart) ? ta.selectionStart : ta.value.length;
    /* The caret keeps its place in the text even when many sheets move forward. */
    const caretAbs = pageStartOffset(state.pages, idx) + sel;
    let ejectedText = null;
    let guard = 0;
    while (guard++ < 500 && !pageFits(ta, state.pages[idx].text)) {
      const cur = state.pages[idx];
      const cut = nextPageCut(ta, cur.text, 0);
      if (cut.all) break;
      const tail = cur.text.slice(cut.sep === '\n' ? cut.end + 1 : cut.end);
      const oldNext = state.pages[idx + 1] || null;
      const done = { text: cur.text.slice(0, cut.end), sep: cut.sep };
      const nextPage = oldNext
        ? { text: tail + cur.sep + oldNext.text, sep: oldNext.sep }
        : { text: tail, sep: '' };
      state.pages[idx] = done;
      state.pages[idx + 1] = nextPage;
      idx += 1;
      if (ejectedText === null) ejectedText = done;
    }
    setCurrentText(d, pagesFullText(state.pages));
    if (ejectedText !== null) {
      const spot = caretSpot(state.pages, caretAbs);
      state.pageIndex = spot.index;
      ta.value = state.pages[spot.index].text;
      try { ta.setSelectionRange(spot.pos, spot.pos); } catch (e) {}
      ta.scrollTop = 0;
      state.lastLineLen = lineLengthAt(ta.value, ta.selectionStart);
      renderPagesUI();
      Sound.feed();
      flyPageToTab(d, ejectedText);
      const paper = $('paper');
      if (paper) pulseClass(paper, 'fresh', 620);
    }
  }
  function pageSnippet(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    return t ? (t.length > 46 ? t.slice(0, 44) + '…' : t) : '(blank page)';
  }
  function renderPagesUI() {
    const d = activeDraft();
    const tab = $('pagesTab'), drawer = $('pagesDrawer'), list = $('pagesList');
    if (!tab || !drawer || !list) return;
    const count = state.pages.length;
    const show = !!d && !d.locked && count > 1;
    if (!show) state.pagesOpen = false;
    tab.hidden = !show;
    $('pagesTabCount').textContent = String(count);
    tab.setAttribute('aria-expanded', String(!!state.pagesOpen));
    tab.setAttribute('aria-label', 'Pages in this draft: ' + count + '. Open the page list.');
    drawer.hidden = !(show && state.pagesOpen);
    if (drawer.hidden) { list.innerHTML = ''; return; }
    list.innerHTML = state.pages.map(function (p, i) {
      const on = i === state.pageIndex;
      return '<button type="button" class="page-item' + (on ? ' active' : '') + '" data-page="' + i + '"' + (on ? ' aria-current="true"' : '') + '>' +
        '<span class="page-mini" aria-hidden="true"></span>' +
        '<span class="page-info"><span class="page-num">Page ' + (i + 1) + (on ? ' · in machine' : '') + '</span>' +
        '<span class="page-snippet">' + L.escapeHtml(pageSnippet(p.text)) + '</span></span></button>';
    }).join('');
  }
  function setPagesOpen(open) {
    state.pagesOpen = !!open;
    renderPagesUI();
  }
  function openPage(i) {
    const d = activeDraft(); if (!d || d.locked) return;
    i = Math.max(0, Math.min(state.pages.length - 1, i));
    if (i === state.pageIndex) return;
    flushSave();
    state.pageIndex = i;
    const ta = $('editor');
    ta.value = state.pages[i].text;
    ta.scrollTop = 0;
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
      try { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); } catch (e) {}
    }
    const paper = $('paper');
    if (paper) pulseClass(paper, 'fresh', 420);
    renderPagesUI();
  }
  function reducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  /* The finished sheet lifts out of the platen and flies to the side tab. */
  function flyPageToTab(d, page) {
    const paper = $('paper'), tab = $('pagesTab');
    if (!paper || !tab || tab.hidden) return;
    if (reducedMotion()) { pulseClass(tab, 'bump', 460); return; }
    const rect = paper.getBoundingClientRect();
    const tr = tab.getBoundingClientRect();
    if (!rect.width || !rect.height || !tr.width) return;
    const fly = document.createElement('div');
    fly.className = 'page-fly';
    fly.setAttribute('aria-hidden', 'true');
    const head = document.createElement('div');
    head.className = 'fly-head';
    head.textContent = (d.title || '').trim() || L.MODE_INFO[d.mode].label;
    const body = document.createElement('div');
    body.className = 'fly-body';
    body.textContent = page.text;
    fly.appendChild(head);
    fly.appendChild(body);
    fly.style.left = rect.left + 'px';
    fly.style.top = rect.top + 'px';
    fly.style.width = rect.width + 'px';
    fly.style.height = rect.height + 'px';
    document.body.appendChild(fly);
    const dx = (tr.left + tr.width / 2) - (rect.left + rect.width / 2);
    const dy = (tr.top + tr.height / 2) - (rect.top + rect.height / 2);
    const scale = Math.max(0.1, Math.min(0.2, (tr.width * 1.2) / rect.width));
    let finished = false;
    const finish = function () {
      if (finished) return;
      finished = true;
      if (fly.parentNode) fly.remove();
      pulseClass(tab, 'bump', 460);
    };
    if (fly.animate) {
      /* Like an old typewriter: pull the sheet straight up out of the platen first, then send it to the tab. */
      const anim = fly.animate([
        { transform: 'translate(0px, 0px) scale(1) rotate(0deg)', opacity: 1 },
        { offset: 0.2, transform: 'translate(0px, -24px) scale(1.01) rotate(-1.4deg)', opacity: 1 },
        { offset: 0.46, transform: 'translate(0px, -58px) scale(.99) rotate(-2.2deg)', opacity: 1 },
        { offset: 0.6, transform: 'translate(8px, -64px) scale(.97) rotate(.5deg)', opacity: 1 },
        { transform: 'translate(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px) scale(' + scale.toFixed(3) + ') rotate(7deg)', opacity: 0 }
      ], { duration: 900, easing: 'cubic-bezier(.4, .05, .25, 1)', fill: 'forwards' });
      anim.onfinish = finish;
      anim.oncancel = finish;
    }
    setTimeout(finish, 1300);
  }

  function renderSearchResults() {
    const q = state.searchQuery.trim();
    const results = L.searchDrafts(state.drafts, q);
    if (!results.length) {
      $('draftList').innerHTML = '<div class="list-empty">No drafts match "' + L.escapeHtml(q) + '".</div>';
      return;
    }
    $('draftList').innerHTML = results.map(function (r) {
      const d = state.drafts.find(function (x) { return x.id === r.id; });
      const info = d ? L.MODE_INFO[d.mode] : null;
      let meta = (info ? info.label + ' · ' : '') + r.hits + (r.hits === 1 ? ' match' : ' matches');
      if (r.where) meta += ' · ' + r.where;
      if (!r.hits && r.titleMatch) meta += ' · title';
      const snip = r.snippet ? '<div class="di-snippet">' + L.escapeHtml(r.snippet.before) + '<mark>' + L.escapeHtml(r.snippet.match) + '</mark>' + L.escapeHtml(r.snippet.after) + '</div>' : '';
      return '<div class="draft-item search-item' + (r.id === state.activeId ? ' active' : '') + '" data-id="' + L.escapeHtml(r.id) + '" data-chapter="' + L.escapeHtml(r.chapterId || '') + '" role="button" tabindex="0">' +
        '<div class="di-title">' + L.highlightHtml(r.title, q) + '</div>' +
        '<div class="di-meta">' + L.escapeHtml(meta) + '</div>' + snip + '</div>';
    }).join('');
  }

  function renderList() {
    if (state.searchQuery.trim()) { renderSearchResults(); return; }
    const items = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    if (!items.length) {
      $('draftList').innerHTML = '<div class="list-empty">No drafts yet.<br>Pick a mode above and press New.</div>';
      return;
    }
    $('draftList').innerHTML = items.map(function (d) {
      const words = L.draftWordCount(d);
      const meta = L.MODE_INFO[d.mode].label + ' · ' + words + (words === 1 ? ' word' : ' words') + ' · ' + L.timeAgo(d.updatedAt);
      return '<div class="draft-item' + (d.id === state.activeId ? ' active' : '') + '" data-id="' + L.escapeHtml(d.id) + '" role="button" tabindex="0">' +
        '<div class="di-title">' + L.escapeHtml(L.displayTitle(d)) + '</div>' +
        '<div class="di-meta">' + L.escapeHtml(meta) + '</div>' +
        '<button class="di-del" data-del="' + L.escapeHtml(d.id) + '" title="Delete draft" aria-label="Delete draft">🗑</button>' +
        '</div>';
    }).join('');
  }

  function renderGoal() {
    const d = activeDraft();
    if (!d) {
      $('goalText').textContent = 'No draft';
      $('goalFill').style.width = '0%';
      $('goalChip').classList.remove('done');
      return;
    }
    const n = L.draftWordCount(d);
    const goal = Math.max(1, d.goal || 300);
    $('goalText').textContent = n + ' / ' + goal + ' words';
    $('goalFill').style.width = Math.min(100, Math.round(n / goal * 100)) + '%';
    $('goalChip').classList.toggle('done', n >= goal);
  }

  function updateCounts() {
    const d = activeDraft();
    if (!d) return;
    const n = L.draftWordCount(d);
    $('wordCount').textContent = n + (n === 1 ? ' word' : ' words');
    renderGoal();
    const goal = Math.max(1, d.goal || 300);
    if (n >= goal && state.lastReachedId !== d.id) {
      state.lastReachedId = d.id;
      toast('Word goal reached. Nice work.');
      Sound.bell();
    } else if (n < goal) {
      state.lastReachedId = null;
    }
  }

  function updateSavedLabel(ok) {
    const el = $('statusSaved');
    if (ok === false) { el.textContent = 'Not saved — storage is full'; return; }
    if (ok === undefined) { el.textContent = state.dirty ? 'Saving…' : 'All changes saved'; return; }
    const d = new Date();
    el.textContent = 'Saved ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }

  function renderTools() {
    document.body.classList.toggle('tools-open', !!state.toolsOpen);
    $('btnTools').classList.toggle('on', !!state.toolsOpen);
    if (!state.toolsOpen) return;
    const d = activeDraft();
    if (!d) {
      $('toolsTitle').textContent = 'Tools';
      $('toolsBody').innerHTML = '<p class="tools-note">Open or create a draft first.</p>';
      return;
    }
    const info = L.MODE_INFO[d.mode];
    $('toolsTitle').textContent = info.label + ' tools';
    const build = TOOL_BUILDERS[d.mode];
    $('toolsBody').innerHTML = build ? build(d) : '<div class="tool-card"><h3>' + info.label + '</h3><p>' + L.escapeHtml(info.blurb) + '</p></div>';
    if (TOOL_HOOKS[d.mode]) TOOL_HOOKS[d.mode](d);
  }
  function refreshToolsLive() {
    if (!state.toolsOpen) return;
    const d = activeDraft();
    if (!d) return;
    if (d.mode === 'script') { renderTools(); return; }
    if (d.mode === 'poem') { updatePoemLive(d); return; }
    const hook = TOOL_HOOKS[d.mode];
    if (hook) hook(d);
  }
  function rerenderTools() {
    if (state.toolsOpen) renderTools();
  }

  /* ---------- saving ---------- */
  function touch(d) { d.updatedAt = Date.now(); }
  function scheduleSave() {
    state.dirty = true;
    updateSavedLabel();
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(flushSave, 300);
  }
  function flushSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = null;
    if (!state.dirty) return;
    /* Another tab may have saved since we last looked. */
    takeStoredDrafts();
    const ok = Store.saveDrafts(state.drafts);
    state.dirty = false;
    updateSavedLabel(ok);
    if (ok && onSaved) { try { onSaved(); } catch (e) { console.warn(e); } }
  }
  function takeStoredDrafts() {
    const res = L.mergeNewer(state.drafts, Store.loadRawDrafts());
    if (!res.changed.length) return;
    state.drafts = res.drafts;
    /* Redraw after the current action has finished. */
    setTimeout(function () { showStoredChanges(res.changed); }, 0);
  }
  function showStoredChanges(ids) {
    const d = activeDraft();
    if (!d) {
      const first = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; })[0];
      state.activeId = null;
      if (first) openDraft(first.id); else renderAll();
      return;
    }
    renderList();
    if (ids.indexOf(d.id) < 0) return;
    if (d.chapters && d.chapters.length && !d.chapters.some(function (c) { return c.id === state.activeChapterId; })) state.activeChapterId = d.chapters[0].id;
    const ta = $('editor');
    const start = ta.selectionStart, end = ta.selectionEnd;
    renderEditor();
    ta.setSelectionRange(start, end);
    renderTools();
  }
  function saveNow() {
    state.dirty = true;
    flushSave();
  }

  /* ---------- draft actions ---------- */
  function ensureStory(d) {
    if (!Array.isArray(d.chapters) || !d.chapters.length) {
      d.chapters = [{ id: L.uid('ch'), title: 'Chapter 1', content: d.content || '' }];
      d.content = '';
    }
    if (!Array.isArray(d.characters)) d.characters = [];
    if (!Array.isArray(d.plots)) d.plots = [];
  }

  function openDraft(id, opts) {
    flushSave();
    const d = state.drafts.find(function (x) { return x.id === id && !x.deleted; });
    if (!d) { state.activeId = null; renderAll(); return; }
    state.activeId = id;
    state.reading = null;
    state.calView = null;
    if (d.mode === 'story') ensureStory(d);
    if (d.mode === 'journal') ensureJournal(d);
    if (d.mode === 'letter') ensureLetter(d);
    state.activeChapterId = (opts && opts.chapterId) ? opts.chapterId : ((d.chapters && d.chapters.length) ? d.chapters[0].id : null);
    if (opts && opts.focusEditor && window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
      setTimeout(function () { $('editor').focus(); }, 30);
    }
    renderEditor();
    renderList();
    renderGoal();
    renderTools();
    document.body.classList.remove('sidebar-open');
  }

  function createDraft(mode) {
    flushSave();
    const d = L.newDraft(L.MODES.indexOf(mode) >= 0 ? mode : 'note');
    state.drafts.push(d);
    saveNow();
    openDraft(d.id);
    document.body.classList.remove('sidebar-open');
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) $('editor').focus();
    toast(L.MODE_INFO[d.mode].label + ' draft created.');
  }

  function deleteDraft(id) {
    const d = state.drafts.find(function (x) { return x.id === id && !x.deleted; });
    if (!d) return;
    const ok = window.confirm('Delete "' + L.displayTitle(d) + '"? You can undo this for a few seconds.');
    if (!ok) return;
    const wasActive = state.activeId === id;
    /* Keep the draft in memory only for the short undo. Storage gets a tombstone with no text. */
    const copy = JSON.parse(JSON.stringify(d));
    d.deleted = true;
    d.updatedAt = Date.now();
    state.drafts[state.drafts.indexOf(d)] = L.tombstone(d);
    state.reading = null;
    if (wasActive) {
      state.activeId = null;
      const next = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; })[0];
      if (next) openDraft(next.id);
    }
    saveNow();
    renderList();
    if (!activeDraft()) renderAll();
    const entry = { id: id, wasActive: wasActive, copy: copy };
    state.undoDelete = entry;
    clearTimeout(undoTimer);
    undoTimer = setTimeout(function () {
      if (state.undoDelete === entry) state.undoDelete = null;
    }, UNDO_DELETE_MS);
    toast('Draft deleted.', UNDO_DELETE_MS, { label: 'Undo', onClick: undoDelete });
  }

  function undoDelete() {
    const entry = state.undoDelete;
    clearTimeout(undoTimer);
    undoTimer = null;
    state.undoDelete = null;
    if (!entry) return;
    const d = L.restoreDeletedDraft(state.drafts, entry.copy, Date.now());
    if (!d) { toast('Nothing to undo.'); return; }
    saveNow();
    if (entry.wasActive) {
      openDraft(d.id);
    } else {
      renderList();
      if (!activeDraft()) renderAll();
    }
    toast('Draft restored.');
  }

  function editGoal() {
    const d = activeDraft();
    if (!d) return;
    const ans = window.prompt('Word goal for this draft:', String(d.goal || 300));
    if (ans === null) return;
    const n = parseInt(ans, 10);
    if (!isFinite(n) || n < 1) { toast('Enter a whole number of words, 1 or more.'); return; }
    d.goal = Math.min(1000000, n);
    touch(d);
    saveNow();
    state.lastReachedId = null;
    updateCounts();
    renderList();
    toast('Word goal set to ' + d.goal + ' words.');
  }

  /* ---------- editor input ---------- */
  function lineLengthAt(text, pos) {
    const start = text.lastIndexOf('\n', Math.max(0, pos - 1)) + 1;
    return pos - start;
  }

    function onEditorInput() {
    const d = activeDraft(); if (!d) return;
    if (d.locked) return;
    const ta = $('editor');
    applyPageEdit(d, ta);
    touch(d);
    updateCounts();
    const len = lineLengthAt(ta.value, ta.selectionStart);
    if (state.lastLineLen < state.prefs.margin && len >= state.prefs.margin) Sound.bell();
    state.lastLineLen = len;
    if (onDraftChanged) onDraftChanged(d);
    if (d.mode === 'poem' || d.mode === 'script') refreshExtras(d);
    refreshToolsLive();
    scheduleSave();
  }

  function updatePoemLive(d) {
    const totalEl = $('poemSyllTotal'), rowsEl = $('poemSyllRows');
    if (!totalEl || !rowsEl) return;
    const lines = String(currentText(d) || '').split('\n');
    const counts = lines.map(function (ln) { return L.syllableCount(ln); });
    const total = counts.reduce(function (a, b) { return a + b; }, 0);
    totalEl.textContent = total + ' total · ' + lines.length + ' lines';
    rowsEl.innerHTML = counts.map(function (n, i) { return '<span class="syll-line">' + (i + 1) + '. ' + n + '</span>'; }).join(' ');
  }

  function onTitleInput() {
    const d = activeDraft();
    if (!d) return;
    d.title = $('titleInput').value;
    touch(d);
    renderList();
    scheduleSave();
  }

  function onEditorKeyDown(e) {
    if (e.key === 'Tab' && !$('editor').readOnly && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const d = activeDraft();
      if (!d) return;
      if (d.mode === 'script') scriptTab(e.shiftKey);
      else insertSpaces(e.shiftKey);
      Sound.key('key');
    }
  }

  function insertSpaces(remove) {
    const ta = $('editor');
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    if (!remove) {
      ta.setRangeText('  ', start, end, 'end');
    } else {
      const lineStart = ta.value.lastIndexOf('\n', start - 1) + 1;
      const before = ta.value.slice(lineStart, start);
      const m = / +$/.exec(before);
      if (!m) return;
      ta.setRangeText('', start - Math.min(2, m[0].length), start, 'end');
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function scriptTab(shift) {
    const ta = $('editor');
    const v = ta.value;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const lineStart = v.lastIndexOf('\n', start - 1) + 1;
    let lineEnd = v.indexOf('\n', end);
    if (lineEnd === -1) lineEnd = v.length;
    const line = v.slice(lineStart, lineEnd);
    const type = S.classifyScriptLine(line);
    if (!shift && type === 'character' && line.trim()) {
      /* After a character cue, Tab starts the dialogue line below. */
      ta.setRangeText('\n' + ' '.repeat(S.INDENT.dialogue), lineEnd, lineEnd, 'end');
    } else {
      const next = S.nextScriptType(type, shift);
      const newLine = S.setScriptLineType(line, next);
      ta.setRangeText(newLine, lineStart, lineEnd, 'end');
      ta.selectionStart = ta.selectionEnd = lineStart + newLine.length;
    }
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  }

  /* ---------- keyboard light, sounds, no-backspace ---------- */
  function isTypingTarget(el) {
    if (!el || !el.tagName) return false;
    return el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable === true;
  }
  function lightKey(key) {
    let k;
    if (key === ' ') k = ' ';
    else if (key === 'Enter') k = 'enter';
    else if (key === 'Backspace' || key === 'Delete') k = 'backspace';
    else if (key === 'Tab') k = 'tab';
    else if (key.length === 1) k = key.toLowerCase();
    else return;
    const el = state.keyEls[k];
    if (el) {
      el.classList.add('lit');
      clearTimeout(el._litTimer);
      el._litTimer = setTimeout(function () { el.classList.remove('lit'); }, 170);
    }
    if (k !== 'tab') kbStrike(k);
  }

  /* Adds a class for a short time and restarts its CSS animation on every call. */
  function pulseClass(el, cls, ms) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(el['_' + cls + 'Timer']);
    el['_' + cls + 'Timer'] = setTimeout(function () { el.classList.remove(cls); }, ms);
  }

  /* The carriage carries the sheet: both step left with each key and return on Enter. */
  let kbShift = 0;
  const KB_SHIFT_STEP = 1.5;
  const KB_SHIFT_MAX = 28;
  function kbStrike(k) {
    const kb = $('keyboard'), car = $('kbCarriage'), sheet = $('paper');
    if (!kb || !car) return;
    if (k === 'enter') {
      if (kbShift < 0) {
        const from = kbShift.toFixed(1) + 'px';
        car.style.setProperty('--kb-from', from);
        pulseClass(car, 'returning', 420);
        if (sheet) {
          sheet.style.setProperty('--kb-from', from);
          pulseClass(sheet, 'returning', 420);
        }
      }
      kbShift = 0;
      car.style.setProperty('--kb-shift', '0px');
      if (sheet) sheet.style.setProperty('--kb-shift', '0px');
      /* The brass bell swings when the carriage return ding sounds. */
      if (state.prefs.bellOn) setTimeout(ringKbBell, 220);
      return;
    }
    if (k === 'backspace') kbShift = Math.min(0, kbShift + KB_SHIFT_STEP);
    else kbShift = Math.max(-KB_SHIFT_MAX, kbShift - KB_SHIFT_STEP);
    car.classList.remove('returning');
    if (sheet) sheet.classList.remove('returning');
    car.style.setProperty('--kb-shift', kbShift.toFixed(1) + 'px');
    if (sheet) sheet.style.setProperty('--kb-shift', kbShift.toFixed(1) + 'px');
    pulseClass(kb, 'striking', 100);
  }
  function ringKbBell() {
    const bell = $('kbBell');
    if (bell) pulseClass(bell, 'ring', 700);
  }
  function buildKeyboard() {
    const rows = KB_ROWS.map(function (row, i) {
      return '<div class="kb-row kb-row-' + (i + 1) + '">' + row.split('').map(function (ch) {
        return '<span class="key" data-key="' + ch + '">' + ch + '</span>';
      }).join('') + '</div>';
    });
    rows.push('<div class="kb-row kb-bottom"><span class="key key-wide" data-key="tab">tab</span><span class="key key-wide" data-key=" ">space</span><span class="key key-wide" data-key="enter">return</span><span class="key key-wide" data-key="backspace">back</span></div>');
    $('kbKeys').innerHTML = rows.join('');
    state.keyEls = {};
    $('kbKeys').querySelectorAll('.key').forEach(function (el) { state.keyEls[el.dataset.key] = el; });
  }

  let lastBlockToast = 0;
  function blockBackspace() {
    const paper = $('paper');
    if (paper && !paper.hidden) {
      paper.classList.remove('shake');
      void paper.offsetWidth;
      paper.classList.add('shake');
      setTimeout(function () { paper.classList.remove('shake'); }, 340);
    }
    const now = Date.now();
    if (now - lastBlockToast > 900) {
      lastBlockToast = now;
      toast('No-backspace mode is on. Backspace and Delete are blocked.');
    }
  }
  function onGlobalKeyDown(e) {
    Sound.unlock();
    if (state.prefs.noBackspace && (e.key === 'Backspace' || e.key === 'Delete') && isTypingTarget(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      blockBackspace();
      return;
    }
    if (e.key === 'Escape') { handleEscape(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (isTypingTarget(e.target) && !e.repeat) {
      lightKey(e.key);
      if (e.key === 'Backspace' || e.key === 'Delete') Sound.key('backspace');
      else if (e.key === 'Enter') Sound.key('enter');
      else if (e.key === ' ') Sound.key('space');
      else if (e.key.length === 1) Sound.key('key');
    }
  }
  function onBeforeInput(e) {
    if (!state.prefs.noBackspace) return;
    if (isTypingTarget(e.target) && /^delete/.test(e.inputType || '')) {
      e.preventDefault();
      blockBackspace();
    }
  }
  function handleEscape() {
    if (!$('modal').hidden) { closeModal(); return; }
    if (!$('downloadMenu').hidden) { closeMenus(); return; }
    if (document.body.classList.contains('more-open')) { setMore(false); return; }
    if (state.toolsOpen) { state.toolsOpen = false; renderTools(); return; }
    if (document.body.classList.contains('sidebar-open')) { document.body.classList.remove('sidebar-open'); return; }
    if (state.pagesOpen) { setPagesOpen(false); return; }
    if (state.prefs.focus) setPref('focus', false);
  }

  /* ---------- toast and modal ---------- */
  let toastTimer = null;
  let toastAction = null;
  function toast(msg, ms, action) {
    const btn = $('toastUndo');
    $('toast').textContent = msg;
    $('toastWrap').hidden = false;
    if (action && action.label) {
      btn.textContent = action.label;
      btn.hidden = false;
      toastAction = action;
    } else {
      btn.hidden = true;
      toastAction = null;
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      $('toastWrap').hidden = true;
      btn.hidden = true;
      toastAction = null;
    }, ms || 2400);
  }
  function openModal(title, html) {
    $('modalTitle').textContent = title;
    $('modalBody').innerHTML = html;
    $('modal').hidden = false;
    const first = $('modalBody').querySelector('input, select, textarea, button');
    if (first) setTimeout(function () {
      try {
        if (!$('modalBody').contains(document.activeElement)) first.focus();
      } catch (e) {}
    }, 40);
  }
  function closeModal() {
    if (!$('modal').hidden) { $('modal').hidden = true; $('modalBody').innerHTML = ''; }
  }

  /* ---------- copy, download and print ---------- */
  function copyActive() {
    const d = activeDraft();
    if (!d) return;
    const text = L.draftBody(d);
    function fallback() {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      toast(ok ? 'Copied to clipboard.' : 'Copy failed. Select the text and copy it.');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied to clipboard.'); }, fallback);
    } else fallback();
  }

  function safeName(s) {
    return String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Clack draft';
  }
  function downloadBlob(filename, blob) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 5000);
  }
  function printDraft(d) {
    let html = E.buildPrintHtml(d);
    if (PRINT_EXTRAS[d.mode]) html = PRINT_EXTRAS[d.mode](d, html);
    $('printRoot').innerHTML = html;
    document.body.classList.add('printing');
    setTimeout(function () { window.print(); }, 60);
  }
  function openDownload(format) {
    const d = activeDraft();
    if (!d) return;
    flushSave();
    const base = safeName(d.title || L.displayTitle(d));
    if (format === 'txt') {
      downloadBlob(base + '.txt', new Blob(['\ufeff' + E.buildTxt(d)], { type: 'text/plain;charset=utf-8' }));
      toast('Text file downloaded.');
    } else if (format === 'word') {
      downloadBlob(base + '.doc', new Blob(['\ufeff' + E.buildDocHtml(d)], { type: 'application/msword' }));
      toast('Word file downloaded.');
    } else if (format === 'pdf') {
      printDraft(d);
      toast('In the print dialog, choose "Save as PDF".');
    }
  }
  window.addEventListener('afterprint', function () {
    document.body.classList.remove('printing');
    $('printRoot').innerHTML = '';
  });

  /* ---------- backup and restore ---------- */
  function backupFileName(now) {
    const d = new Date(now || Date.now());
    return 'clack-backup-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.json';
  }
  function exportBackup() {
    flushSave();
    const data = L.buildBackup(state.drafts);
    if (!data.drafts.length) { toast('No drafts to back up yet.', 3200); return; }
    downloadBlob(backupFileName(), new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    toast('Backup saved: ' + data.drafts.length + (data.drafts.length === 1 ? ' draft.' : ' drafts.'), 3200);
  }
  function importBackupText(text, fileName) {
    const parsed = L.parseBackup(text);
    if (!parsed.ok) { toast(parsed.error, 5200); return; }
    const n = parsed.drafts.length;
    const ok = window.confirm('Restore ' + n + (n === 1 ? ' draft' : ' drafts') + ' from ' + (fileName || 'this file') + '?\n\nDrafts on this device stay. Missing drafts are added. A draft is updated only when the backup copy is newer.');
    if (!ok) return;
    const res = L.mergeRestore(state.drafts, parsed.drafts);
    state.drafts = res.drafts;
    saveNow();
    if (!activeDraft()) {
      const first = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; })[0];
      if (first) openDraft(first.id); else renderAll();
    } else {
      renderList();
      renderEditor();
      renderGoal();
      renderTools();
    }
    toast('Restored: ' + res.added + ' added, ' + res.updated + ' updated, ' + res.skipped + ' unchanged.', 4200);
  }
  function onBackupFileChosen(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      input.value = '';
      importBackupText(String(reader.result || ''), file.name);
    };
    reader.onerror = function () {
      input.value = '';
      toast('Could not read that file. Try again.', 4200);
    };
    reader.readAsText(file);
  }

  /* ---------- download menu ---------- */
  function toggleMenu() {
    const menu = $('downloadMenu');
    const open = menu.hidden;
    menu.hidden = !open;
    $('btnDownload').setAttribute('aria-expanded', String(open));
  }
  function closeMenus() {
    $('downloadMenu').hidden = true;
    $('btnDownload').setAttribute('aria-expanded', 'false');
  }

  /* ---------- More menu (narrow screens) ---------- */
  function setMore(open) {
    document.body.classList.toggle('more-open', open);
    $('btnMore').setAttribute('aria-expanded', String(open));
  }

  /* ---------- events ---------- */
  function bindEvents() {
    document.addEventListener('keydown', onGlobalKeyDown, true);
    document.addEventListener('beforeinput', onBeforeInput, true);
    document.addEventListener('clack:bell', ringKbBell);

    $('btnSidebar').addEventListener('click', function () {
      document.body.classList.toggle('sidebar-open');
    });
    $('backdrop').addEventListener('click', function () {
      document.body.classList.remove('sidebar-open');
      state.toolsOpen = false;
      renderTools();
    });
    $('btnNew').addEventListener('click', function () { createDraft($('newMode').value); });
    $('modeGrid').addEventListener('click', function (e) {
      const b = e.target.closest('[data-mode]');
      if (b) createDraft(b.dataset.mode);
    });
    $('chapterBar').addEventListener('click', function (e) {
      const b = e.target.closest('[data-chapter-action]');
      if (!b) return;
      const act = b.dataset.chapterAction;
      if (act === 'open') switchChapter(b.dataset.chapterId);
      else if (act === 'add') addChapter();
      else if (act === 'rename') renameChapter();
      else if (act === 'delete') deleteChapter();
    });
    $('paperExtra').addEventListener('click', function (e) {
      const c = e.target.closest('[data-insert-char]');
      if (c) insertTextAtCursor(' '.repeat(S.INDENT.character) + c.dataset.insertChar + '\n');
    });
    $('toolsBody').addEventListener('click', function (e) {
      const c = e.target.closest('[data-insert-char]');
      if (!c) return;
      const d = activeDraft();
      if (!d || d.locked) return;
      if (d.mode === 'script') insertTextAtCursor(' '.repeat(S.INDENT.character) + c.dataset.insertChar + '\n');
      else insertTextAtCursor(c.dataset.insertChar + ' ');
    });
    $('draftList').addEventListener('click', function (e) {
      const del = e.target.closest('[data-del]');
      if (del) { e.stopPropagation(); deleteDraft(del.dataset.del); return; }
      const item = e.target.closest('.draft-item');
      if (item) openDraft(item.dataset.id, { chapterId: item.dataset.chapter || null });
    });
    $('draftList').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const item = e.target.closest('.draft-item');
      if (item && e.target === item) { e.preventDefault(); openDraft(item.dataset.id, { chapterId: item.dataset.chapter || null }); }
    });
    $('searchInput').addEventListener('input', function () {
      state.searchQuery = $('searchInput').value;
      renderList();
    });
    $('searchInput').addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { $('searchInput').value = ''; state.searchQuery = ''; renderList(); }
    });

    $('pagesTab').addEventListener('click', function () { setPagesOpen(!state.pagesOpen); });
    $('btnClosePages').addEventListener('click', function () { setPagesOpen(false); });
    $('pagesList').addEventListener('click', function (e) {
      const b = e.target.closest('[data-page]');
      if (b) openPage(parseInt(b.dataset.page, 10));
    });
    $('titleInput').addEventListener('input', onTitleInput);
    $('editor').addEventListener('input', onEditorInput);
    $('editor').addEventListener('keydown', onEditorKeyDown);
    /* While the caret is in the editor, the keys fold away and only the carriage bar stays. */
    $('editor').addEventListener('focus', function () { document.body.classList.add('typing'); });
    $('editor').addEventListener('blur', function () { document.body.classList.remove('typing'); });

    $('goalChip').addEventListener('click', editGoal);
    $('btnFocus').addEventListener('click', function () { setPref('focus', !state.prefs.focus); });
    $('btnExitFocus').addEventListener('click', function () { setPref('focus', false); });
    $('btnNight').addEventListener('click', function () {
      const night = state.prefs.theme !== 'night';
      setPref('theme', night ? 'night' : 'day');
      toast(night ? 'Night mode on.' : 'Day mode on.');
    });
    $('btnNoBack').addEventListener('click', function () {
      const on = !state.prefs.noBackspace;
      setPref('noBackspace', on);
      toast(on ? 'No-backspace mode is on. Backspace and Delete are blocked.' : 'No-backspace mode is off.');
    });
    $('btnCopy').addEventListener('click', copyActive);
    $('btnBackup').addEventListener('click', exportBackup);
    $('btnRestore').addEventListener('click', function () { $('backupFile').click(); });
    $('backupFile').addEventListener('change', onBackupFileChosen);
    $('toastUndo').addEventListener('click', function () {
      const a = toastAction;
      toastAction = null;
      if (a && a.onClick) a.onClick();
    });
    $('btnDownload').addEventListener('click', function (e) { e.stopPropagation(); toggleMenu(); });
    $('downloadMenu').addEventListener('click', function (e) {
      const b = e.target.closest('[data-download]');
      if (!b) return;
      closeMenus();
      openDownload(b.dataset.download);
    });
    document.addEventListener('click', function (e) {
      if (!e.target.closest('.menu-wrap')) closeMenus();
      if (e.target.closest('#btnMore')) setMore(!document.body.classList.contains('more-open'));
      else if (!e.target.closest('#topActions') || e.target.closest('button')) setMore(false);
      /* A click on a page item redraws the list, so the target can be detached. */
      if (state.pagesOpen && e.target.isConnected && !e.target.closest('#pagesDrawer') && !e.target.closest('#pagesTab')) setPagesOpen(false);
    });
    $('btnTools').addEventListener('click', function () {
      state.toolsOpen = !state.toolsOpen;
      renderTools();
    });
    $('btnCloseTools').addEventListener('click', function () {
      state.toolsOpen = false;
      renderTools();
    });

    $('btnKeys').addEventListener('click', function () { setPref('keyboardOn', !state.prefs.keyboardOn); });
    $('btnSound').addEventListener('click', function () {
      setPref('soundOn', !state.prefs.soundOn);
      if (state.prefs.soundOn) { Sound.unlock(); Sound.key('key'); }
      toast(state.prefs.soundOn ? 'Sounds on.' : 'Sounds off.');
    });
    $('btnBell').addEventListener('click', function () {
      setPref('bellOn', !state.prefs.bellOn);
      if (state.prefs.bellOn) Sound.bell();
      toast(state.prefs.bellOn ? 'Margin bell on.' : 'Margin bell off.');
    });

    $('btnAccount').addEventListener('click', renderAccountModal);
    $('accountMini').addEventListener('click', renderAccountModal);
    $('btnLook').addEventListener('click', renderLookModal);
    $('modalBody').addEventListener('input', function (e) {
      if (e.target.id === 'lookVolume') {
        setPref('volume', Number(e.target.value) / 100);
        Sound.unlock();
        Sound.key('key');
      }
    });
    $('modalBody').addEventListener('click', function (e) {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.dataset.ink) { setPref('ink', t.dataset.ink); renderLookModal(); return; }
      if (t.dataset.paper) { setPref('paper', t.dataset.paper); renderLookModal(); return; }
      if (t.dataset.sound) { setPref('sound', t.dataset.sound); Sound.unlock(); Sound.key('key'); renderLookModal(); return; }
      if (t.id === 'lookTest') {
        Sound.unlock();
        Sound.key('key');
        setTimeout(function () { Sound.key('enter'); }, 110);
        setTimeout(function () { Sound.bell(); }, 360);
        return;
      }
      if (t.id === 'authSignIn') doAuth('in');
      else if (t.id === 'authSignUp') doAuth('up');
      else if (t.id === 'acctSyncBtn') syncAndReload();
      else if (t.id === 'acctSignOut') {
        window.ClackCloud.signOut();
        closeModal();
        toast('Signed out. Drafts stay on this device.');
        refreshAccountUI();
      }
    });
    $('modalBody').addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && (e.target.id === 'authEmail' || e.target.id === 'authPass')) {
        e.preventDefault();
        doAuth('in');
      }
    });
    $('modalClose').addEventListener('click', closeModal);
    $('modal').addEventListener('click', function (e) { if (e.target === $('modal')) closeModal(); });

    window.addEventListener('storage', function (e) {
      if (e.key === Store.DRAFTS_KEY) takeStoredDrafts();
    });
    window.addEventListener('beforeunload', flushSave);
    window.addEventListener('pagehide', flushSave);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flushSave();
    });
  }

  /* ---------- init ---------- */
  function init() {
    state.prefs = Object.assign({}, DEFAULT_PREFS, Store.loadPrefs());
    state.drafts = Store.loadDrafts();
    applyPrefs();
    buildNewModeSelect();
    buildWelcome();
    buildKeyboard();
    bindEvents();
    $('searchBox').hidden = false;
    initCloud();
    const first = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; })[0];
    if (first) openDraft(first.id);
    else renderAll();
  }

  function buildNewModeSelect() {
    $('newMode').innerHTML = L.MODES.map(function (m) {
      return '<option value="' + m + '">' + L.MODE_INFO[m].icon + ' ' + L.MODE_INFO[m].label + '</option>';
    }).join('');
  }
  function buildWelcome() {
    $('modeGrid').innerHTML = L.MODES.map(function (m) {
      const info = L.MODE_INFO[m];
      return '<button class="mode-card" data-mode="' + m + '"><span class="mc-icon">' + info.icon + '</span><span class="mc-label">' + info.label + '</span><span class="mc-blurb">' + L.escapeHtml(info.blurb) + '</span></button>';
    }).join('');
  }

  /* ---------- account and cloud sync ---------- */
  function accountStatusText() {
    const Cloud = window.ClackCloud;
    const info = Cloud ? Cloud.info() : null;
    if (!info || !info.configured) return 'Local only · cloud sync is not set up';
    if (!info.signedIn) return 'Local only · sign in to sync';
    const map = { syncing: 'Syncing…', synced: 'Synced', error: 'Sync problem · saved on this device', offline: 'Offline · saved on this device', 'signed-in': 'Signed in' };
    return (info.email ? info.email + ' · ' : '') + (map[info.status] || 'Signed in');
  }
  function refreshAccountUI() {
    $('accountMini').textContent = accountStatusText();
    const st = $('acctStatus');
    if (st) st.textContent = accountStatusText();
  }
  function renderAccountModal() {
    const Cloud = window.ClackCloud;
    const info = Cloud ? Cloud.info() : { configured: false };
    $('modal').dataset.kind = 'account';
    if (!info.configured) {
      openModal('Account and sync',
        '<p>Clack saves your drafts on this device. Cloud sync is not set up yet.</p>' +
        '<p>To sync across devices with a free Supabase project:</p>' +
        '<ol class="acct-steps"><li>Create a free project at supabase.com.</li><li>In the SQL editor, run <code>supabase/schema.sql</code>. It creates the drafts table and the privacy rules.</li><li>Turn on Email sign-in under Authentication.</li><li>Paste the Project URL and the anon public key into <code>js/config.js</code>.</li></ol>' +
        '<p class="modal-note">Until then, every draft stays safe in this browser.</p>');
      return;
    }
    if (!info.signedIn) {
      openModal('Account and sync',
        '<p>Sign in to sync your drafts across devices. Drafts on this device are kept and merged with your account.</p>' +
        '<label class="field-label" for="authEmail">Email</label><input class="tool-input" id="authEmail" type="email" autocomplete="email" placeholder="you@example.com">' +
        '<label class="field-label" for="authPass">Password</label><input class="tool-input" id="authPass" type="password" autocomplete="current-password" placeholder="At least 6 characters">' +
        '<p class="modal-note" id="authMsg" role="alert"></p>' +
        '<div class="modal-actions"><button class="btn solid" id="authSignIn">Sign in</button><button class="btn" id="authSignUp">Create account</button></div>');
      return;
    }
    openModal('Account and sync',
      '<p>Signed in as <strong>' + L.escapeHtml(info.email) + '</strong>.</p>' +
      '<p class="modal-note" id="acctStatus">' + L.escapeHtml(accountStatusText()) + '</p>' +
      '<div class="modal-actions"><button class="btn solid" id="acctSyncBtn">Sync now</button><button class="btn" id="acctSignOut">Sign out</button></div>' +
      '<p class="modal-note">Drafts save on this device first, then sync to your private account. Only you can read them.</p>');
  }
  async function doAuth(kind) {
    const Cloud = window.ClackCloud;
    const msg = $('authMsg');
    function fail(t) { if (msg) { msg.textContent = t; msg.classList.add('error'); } }
    if (msg) { msg.textContent = ''; msg.classList.remove('error'); }
    const email = (($('authEmail') && $('authEmail').value) || '').trim();
    const pass = ($('authPass') && $('authPass').value) || '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Enter a valid email address.');
    if (pass.length < 6) return fail('The password needs at least 6 characters.');
    const btn = kind === 'in' ? $('authSignIn') : $('authSignUp');
    if (btn) btn.disabled = true;
    try {
      const res = kind === 'in' ? await Cloud.signIn(email, pass) : await Cloud.signUp(email, pass);
      if (kind === 'up' && res && res.needsConfirm) {
        if (msg) msg.textContent = 'Account created. Check your email to confirm it, then sign in.';
        if (btn) btn.disabled = false;
        return;
      }
      closeModal();
      toast(kind === 'in' ? 'Signed in. Syncing your drafts…' : 'Account created. Syncing your drafts…');
      await syncAndReload();
    } catch (e) {
      fail((e && e.message) || 'Something went wrong. Try again.');
      if (btn) btn.disabled = false;
    }
  }
  function applyCloudDrafts() {
    const active = activeDraft();
    const typing = !!(active && document.activeElement === $('editor'));
    /* Never replace words the user is typing right now. */
    const keep = typing ? JSON.parse(JSON.stringify(active)) : null;
    state.drafts = Store.loadDrafts();
    if (keep) {
      const i = state.drafts.findIndex(function (d) { return d.id === keep.id; });
      if (i >= 0) state.drafts[i] = keep;
    }
    const first = visibleDrafts().sort(function (a, b) { return b.updatedAt - a.updatedAt; })[0];
    if (!first) { state.activeId = null; renderAll(); refreshAccountUI(); return; }
    const stillActive = state.drafts.find(function (d) { return d.id === state.activeId && !d.deleted; });
    if (!stillActive) { state.activeId = null; openDraft(first.id); }
    else {
      renderList();
      if (!typing) renderEditor(); else { updateCounts(); renderGoal(); }
      renderTools();
    }
    refreshAccountUI();
  }
  async function syncAndReload() {
    const Cloud = window.ClackCloud;
    if (!Cloud || !Cloud.info().signedIn) return;
    flushSave();
    const res = await Cloud.syncNow();
    applyCloudDrafts();
    if (res && res.ok) toast('Drafts synced.');
    else if (res && res.error) toast('Sync problem: ' + res.error + ' Drafts are safe on this device.', 3400);
  }
  function initCloud() {
    const Cloud = window.ClackCloud;
    if (!Cloud) return;
    Cloud.onStatus = function () { refreshAccountUI(); };
    Cloud.onChange = function () { applyCloudDrafts(); };
    Cloud.onAuthChange = function () { refreshAccountUI(); };
    Cloud.init();
    onSaved = function () { Cloud.scheduleSync(1500); };
    window.addEventListener('online', function () { Cloud.scheduleSync(600); });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && Cloud.info().signedIn) Cloud.scheduleSync(1000);
    });
    setInterval(function () { if (Cloud.info().signedIn) Cloud.scheduleSync(0); }, 60000);
    refreshAccountUI();
  }

  /* ---------- look and sound ---------- */
  const INK_OPTIONS = [
    { id: 'black', label: 'Black', color: '#241f1a' },
    { id: 'blue', label: 'Blue-black', color: '#1f3d74' },
    { id: 'sepia', label: 'Sepia', color: '#5a3a1e' },
    { id: 'green', label: 'Forest', color: '#1f5236' },
    { id: 'burgundy', label: 'Burgundy', color: '#6e1f2c' },
    { id: 'violet', label: 'Violet', color: '#46266e' }
  ];
  const PAPER_OPTIONS = [
    { id: 'cream', label: 'Cream', color: '#fbf5e4' },
    { id: 'white', label: 'White', color: '#ffffff' },
    { id: 'lined', label: 'Lined', color: '#fbf5e4' },
    { id: 'grid', label: 'Grid', color: '#f8f7f2' },
    { id: 'parchment', label: 'Parchment', color: '#efdfbf' },
    { id: 'kraft', label: 'Kraft', color: '#d9bd93' }
  ];
  function renderLookModal() {
    const p = state.prefs;
    $('modal').dataset.kind = 'look';
    const inks = INK_OPTIONS.map(function (o) {
      const on = p.ink === o.id;
      return '<button class="swatch' + (on ? ' active' : '') + '" data-ink="' + o.id + '" aria-pressed="' + on + '"><i style="background:' + o.color + '"></i><span>' + o.label + '</span></button>';
    }).join('');
    const papers = PAPER_OPTIONS.map(function (o) {
      const on = p.paper === o.id;
      return '<button class="swatch' + (on ? ' active' : '') + '" data-paper="' + o.id + '" aria-pressed="' + on + '"><i style="background:' + o.color + '"></i><span>' + o.label + '</span></button>';
    }).join('');
    const sounds = Object.keys(Sound.profiles).map(function (id) {
      const on = p.sound === id;
      return '<button class="chip' + (on ? ' active' : '') + '" data-sound="' + id + '" aria-pressed="' + on + '">' + L.escapeHtml(Sound.profiles[id].label) + '</button>';
    }).join('');
    const vol = Math.round((p.volume == null ? 0.6 : p.volume) * 100);
    openModal('Look and sound',
      '<div class="look-section"><h3>Ink colour</h3><div class="swatch-grid">' + inks + '</div></div>' +
      '<div class="look-section"><h3>Paper style</h3><div class="swatch-grid">' + papers + '</div></div>' +
      '<div class="look-section"><h3>Typewriter sound</h3><div class="chip-list">' + sounds + '</div>' +
      '<div class="look-volume"><label for="lookVolume">Volume</label><input type="range" id="lookVolume" min="0" max="100" step="5" value="' + vol + '"><button class="btn small" id="lookTest">Test sound</button></div></div>' +
      '<p class="modal-note">These settings apply to this device.</p>');
  }

  /* ---------- feature 5: story tools ---------- */
  TOOL_BUILDERS.story = function (d) {
    if (typeof ensureStory === 'function') ensureStory(d);
    let html = '';
    html += '<div class="tool-card"><h3>Characters</h3>';
    html += '<button class="btn small" data-story-action="addChar">+ Add character</button>';
    html += '<div class="card-list">';
    (d.characters || []).forEach(function (c) {
      html += '<div class="story-card">';
      html += '<input class="tool-input" data-char-field="name" data-char-id="' + L.escapeHtml(c.id) + '" placeholder="Name" value="' + L.escapeHtml(c.name) + '">';
      html += '<input class="tool-input" data-char-field="role" data-char-id="' + L.escapeHtml(c.id) + '" placeholder="Role" value="' + L.escapeHtml(c.role) + '">';
      html += '<textarea class="tool-textarea" data-char-field="notes" data-char-id="' + L.escapeHtml(c.id) + '" placeholder="Notes">' + L.escapeHtml(c.notes) + '</textarea>';
      html += '<button class="mini danger" data-story-action="delChar" data-id="' + L.escapeHtml(c.id) + '">Delete</button>';
      html += '</div>';
    });
    html += '</div></div>';
    html += '<div class="tool-card"><h3>Plot cards</h3>';
    html += '<button class="btn small" data-story-action="addPlot">+ Add plot card</button>';
    html += '<div class="card-list">';
    (d.plots || []).forEach(function (p) {
      html += '<div class="story-card">';
      html += '<input class="tool-input" data-plot-field="title" data-plot-id="' + L.escapeHtml(p.id) + '" placeholder="Title" value="' + L.escapeHtml(p.title) + '">';
      html += '<select class="tool-select" data-plot-field="status" data-plot-id="' + L.escapeHtml(p.id) + '">';
      ['idea', 'draft', 'done'].forEach(function (s) { html += '<option value="' + s + '"' + (p.status === s ? ' selected' : '') + '>' + s + '</option>'; });
      html += '</select>';
      html += '<textarea class="tool-textarea" data-plot-field="notes" data-plot-id="' + L.escapeHtml(p.id) + '" placeholder="Notes">' + L.escapeHtml(p.notes) + '</textarea>';
      html += '<button class="mini danger" data-story-action="delPlot" data-id="' + L.escapeHtml(p.id) + '">Delete</button>';
      html += '</div>';
    });
    html += '</div></div>';
    return html;
  };
  TOOL_HOOKS.story = function (d) { if (typeof ensureStory === 'function') ensureStory(d); };

  /* toolsBody delegation for story */
  $('toolsBody').addEventListener('input', function (e) {
    const d = activeDraft(); if (!d) return;
    const t = e.target;
    if (t.dataset.charField) {
      const c = (d.characters || []).find(function (x) { return x.id === t.dataset.charId; });
      if (c) { c[t.dataset.charField] = t.value; touch(d); scheduleSave(); }
    }
    if (t.dataset.plotField) {
      const p = (d.plots || []).find(function (x) { return x.id === t.dataset.plotId; });
      if (p) { p[t.dataset.plotField] = t.value; touch(d); scheduleSave(); }
    }
  });
  $('toolsBody').addEventListener('change', function (e) {
    const d = activeDraft(); if (!d) return;
    const t = e.target;
    if (t.dataset.plotField === 'status') {
      const p = (d.plots || []).find(function (x) { return x.id === t.dataset.plotId; });
      if (p) { p.status = t.value; touch(d); saveNow(); }
    }
  });
  $('toolsBody').addEventListener('click', function (e) {
    const d = activeDraft(); if (!d) return;
    const b = e.target.closest('[data-story-action]');
    if (!b) return;
    const act = b.dataset.storyAction;
    if (act === 'addChar') {
      if (!Array.isArray(d.characters)) d.characters = [];
      d.characters.push({ id: L.uid('chr'), name: '', role: '', notes: '' });
      touch(d); saveNow(); renderTools();
    } else if (act === 'delChar') {
      d.characters = (d.characters || []).filter(function (x) { return x.id !== b.dataset.id; });
      touch(d); saveNow(); renderTools();
    } else if (act === 'addPlot') {
      if (!Array.isArray(d.plots)) d.plots = [];
      d.plots.push({ id: L.uid('plt'), title: '', notes: '', status: 'idea' });
      touch(d); saveNow(); renderTools();
    } else if (act === 'delPlot') {
      d.plots = (d.plots || []).filter(function (x) { return x.id !== b.dataset.id; });
      touch(d); saveNow(); renderTools();
    }
  });

  /* ---------- feature 6: script tools ---------- */
  TOOL_BUILDERS.script = function (d) {
    const chars = extractScriptChars(d.content || '');
    const scenes = [];
    let n = 0;
    String(d.content || '').replace(/\r\n?/g, '\n').split('\n').forEach(function (raw) {
      const t = raw.trim();
      if (/^(INT\.?\/EXT\.?|EXT\.?\/INT\.?|INT\.?|EXT\.?|I\/E)(\s|$)/i.test(t)) { n += 1; scenes.push(n + '. ' + t); }
    });
    let html = '<div class="tool-card"><h3>Scenes</h3>';
    if (!scenes.length) html += '<p class="tools-note">No scene headings yet. Start a line with INT. or EXT.</p>';
    else html += '<ol class="scene-list">' + scenes.map(function (s) { return '<li>' + L.escapeHtml(s) + '</li>'; }).join('') + '</ol>';
    html += '</div>';
    html += '<div class="tool-card"><h3>Characters</h3>';
    if (!chars.length) html += '<p class="tools-note">Type a character name in capitals to add one.</p>';
    else html += '<div class="chip-list">' + chars.map(function (c) { return '<button class="chip" data-insert-char="' + L.escapeHtml(c) + '">' + L.escapeHtml(c) + '</button>'; }).join(' ') + '</div>';
    html += '<p class="tools-note">Click a name to insert it. Tab cycles line styles.</p></div>';
    return html;
  };

  /* ---------- feature 7: journal tools ---------- */
  const JOURNAL_MOODS = ['😊 Happy', '😢 Sad', '😴 Tired', '🤩 Excited', '😌 Calm', '😰 Anxious', '🙏 Grateful', '😤 Frustrated'];
  const JOURNAL_PROMPTS = [
    'What made you smile today?',
    'What are you grateful for right now?',
    'What is one thing you learned today?',
    'Describe a moment you want to remember.',
    'What would make tomorrow better?',
    'What is on your mind that you have not said aloud?'
  ];
  function journalKey(d) { return (d.journal && d.journal.date) ? d.journal.date : L.dayKey(new Date()); }
  function ensureJournal(d) {
    if (!d.journal) d.journal = { date: L.dayKey(new Date()), mood: '', prompt: '' };
    if (!d.journal.date) d.journal.date = L.dayKey(new Date());
  }
  function calendarHtml(d) {
    ensureJournal(d);
    const key = d.journal.date;
    const shown = (state.calView && state.calView.id === d.id) ? state.calView.month : key;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(shown);
    const y = m ? Number(m[1]) : new Date().getFullYear();
    const mo = m ? Number(m[2]) - 1 : new Date().getMonth();
    const first = new Date(y, mo, 1);
    const startDay = first.getDay();
    const daysInMonth = new Date(y, mo + 1, 0).getDate();
    const entryDays = {};
    state.drafts.forEach(function (dd) {
      if (dd && dd.mode === 'journal' && dd.journal && dd.journal.date) entryDays[dd.journal.date] = true;
    });
    let html = '<div class="cal-head"><button class="mini" data-journal-action="prevMonth">‹</button><span>' + first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) + '</span><button class="mini" data-journal-action="nextMonth">›</button></div>';
    html += '<div class="cal-grid">';
    ['S', 'M', 'T', 'W', 'T', 'F', 'S'].forEach(function (wd) { html += '<div class="cal-wd">' + wd + '</div>'; });
    for (let i = 0; i < startDay; i++) html += '<div class="cal-cell empty"></div>';
    for (let day = 1; day <= daysInMonth; day++) {
      const k = y + '-' + String(mo + 1).padStart(2, '0') + '-' + String(day).padStart(2, '0');
      const on = k === key;
      const has = !!entryDays[k];
      html += '<button class="cal-cell' + (on ? ' active' : '') + (has ? ' has' : '') + '" data-journal-action="pickDay" data-day="' + k + '">' + day + '</button>';
    }
    html += '</div>';
    return html;
  }
  TOOL_BUILDERS.journal = function (d) {
    ensureJournal(d);
    const streak = (window.ClackLogic && window.ClackLogic.streakDays) ? window.ClackLogic.streakDays(state.drafts, Date.now()) : 0;
    let html = '';
    html += '<div class="tool-card"><h3>Streak</h3><p class="streak">🔥 ' + streak + ' day' + (streak === 1 ? '' : 's') + ' in a row</p></div>';
    html += '<div class="tool-card"><h3>Mood</h3><div class="chip-list">';
    JOURNAL_MOODS.forEach(function (m) {
      const on = d.journal.mood === m;
      html += '<button class="chip' + (on ? ' active' : '') + '" data-journal-action="mood" data-mood="' + L.escapeHtml(m) + '">' + L.escapeHtml(m) + '</button>';
    });
    html += '</div></div>';
    html += '<div class="tool-card"><h3>Daily prompt</h3>';
    html += '<p class="prompt-text">' + L.escapeHtml(d.journal.prompt || 'No prompt yet.') + '</p>';
    html += '<button class="btn small" data-journal-action="newPrompt">New prompt</button></div>';
    html += '<div class="tool-card"><h3>Calendar</h3>' + calendarHtml(d) + '</div>';
    html += '<div class="tool-card"><h3>Passcode lock</h3>';
    if (d.locked) {
      if (state.reading && state.reading.id === d.id) {
        html += '<p class="tools-note">Reading only. The saved entry stays locked. Remove the lock to edit.</p>';
        html += '<button class="btn small" data-journal-action="hide">Hide</button> ';
      } else {
        html += '<p class="tools-note">This entry is locked.</p>';
        html += '<button class="btn small" data-journal-action="unlock">Unlock to read</button> ';
      }
      html += '<button class="btn small" data-journal-action="removeLock">Remove lock</button>';
    } else {
      html += '<button class="btn small" data-journal-action="lock">Lock with passcode</button>';
    }
    html += '</div>';
    return html;
  };
  TOOL_HOOKS.journal = function (d) { ensureJournal(d); };

  async function deriveKey(passcode, salt) {
    const enc = new TextEncoder();
    const km = await crypto.subtle.importKey('raw', enc.encode(passcode), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt, iterations: 100000, hash: 'SHA-256' }, km, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encryptText(passcode, text) {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passcode, salt);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, new TextEncoder().encode(text));
    const buf = new Uint8Array(salt.length + iv.length + ct.byteLength);
    buf.set(salt, 0); buf.set(iv, 16); buf.set(new Uint8Array(ct), 28);
    let s = ''; for (let i = 0; i < buf.length; i++) s += String.fromCharCode(buf[i]);
    return 'enc:v1:' + btoa(s);
  }
  async function decryptText(passcode, blob) {
    if (!blob || !String(blob).startsWith('enc:v1:')) return blob;
    const raw = atob(String(blob).slice('enc:v1:'.length));
    const buf = Uint8Array.from(raw, function (c) { return c.charCodeAt(0); });
    const salt = buf.slice(0, 16), iv = buf.slice(16, 28), ct = buf.slice(28);
    const key = await deriveKey(passcode, salt);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    return new TextDecoder().decode(pt);
  }

  async function lockJournal(d) {
    const pw = window.prompt('Choose a passcode (at least 4 characters):');
    if (pw === null) return;
    if (pw.length < 4) { toast('Passcode too short.'); return; }
    const again = window.prompt('Type the passcode again. It cannot be recovered if you forget it.');
    if (again === null) return;
    if (again !== pw) { toast('Passcodes do not match. Entry not locked.'); return; }
    const content = currentText(d);
    const enc = await encryptText(pw, content);
    setCurrentText(d, enc);
    d.locked = true;
    state.reading = null;
    touch(d); saveNow();
    renderEditor(); renderTools();
    toast('Entry locked.');
  }
  async function openLocked(d, remove) {
    const pw = window.prompt('Enter passcode:');
    if (!pw) return;
    const id = d.id;
    try {
      const dec = await decryptText(pw, currentText(d));
      const now = activeDraft();
      if (!now || now.id !== id || !now.locked) return;
      if (remove) {
        setCurrentText(now, dec);
        now.locked = false;
        state.reading = null;
        touch(now); saveNow();
      } else {
        state.reading = { id: id, text: dec };
      }
      renderEditor(); renderTools();
      toast(remove ? 'Lock removed.' : 'Entry opened for reading.');
    } catch (e) {
      toast('Wrong passcode.');
    }
  }

  /* toolsBody delegation for journal */
  $('toolsBody').addEventListener('click', function (e) {
    const d = activeDraft(); if (!d || d.mode !== 'journal') return;
    const b = e.target.closest('[data-journal-action]');
    if (!b) return;
    const act = b.dataset.journalAction;
    if (act === 'mood') {
      ensureJournal(d);
      d.journal.mood = b.dataset.mood;
      touch(d); saveNow(); renderTools();
    } else if (act === 'newPrompt') {
      ensureJournal(d);
      d.journal.prompt = JOURNAL_PROMPTS[Math.floor(Math.random() * JOURNAL_PROMPTS.length)];
      touch(d); saveNow(); renderTools();
    } else if (act === 'pickDay') {
      ensureJournal(d);
      state.calView = null;
      d.journal.date = b.dataset.day;
      touch(d); saveNow(); renderTools(); renderEditor();
    } else if (act === 'prevMonth' || act === 'nextMonth') {
      ensureJournal(d);
      const parts = ((state.calView && state.calView.id === d.id) ? state.calView.month : d.journal.date).split('-');
      let y = Number(parts[0]), mo = Number(parts[1]) - 1;
      if (act === 'prevMonth') { mo -= 1; if (mo < 0) { mo = 11; y -= 1; } }
      else { mo += 1; if (mo > 11) { mo = 0; y += 1; } }
      state.calView = { id: d.id, month: y + '-' + String(mo + 1).padStart(2, '0') + '-01' };
      renderTools();
    } else if (act === 'lock') {
      lockJournal(d);
    } else if (act === 'unlock') {
      openLocked(d, false);
    } else if (act === 'removeLock') {
      openLocked(d, true);
    } else if (act === 'hide') {
      state.reading = null;
      renderEditor(); renderTools();
    }
  });

  /* handle locked journal display */
  const _openDraftOrig = openDraft;
  // wrap openDraft to decrypt if passcode known
  /* (handled in renderEditor below via hook) */

  /* ---------- feature 8: letter tools ---------- */
  const LETTER_TEMPLATES = {
    formal: 'Dear {to},\n\nI am writing to you regarding...\n\nYours sincerely,\n{from}',
    friendly: 'Dear {to},\n\nHow have you been? I wanted to share...\n\nWarmly,\n{from}',
    thanks: 'Dear {to},\n\nThank you so much for...\n\nWith gratitude,\n{from}',
    invite: 'Dear {to},\n\nYou are warmly invited to...\n\nLooking forward to seeing you,\n{from}'
  };
  function ensureLetter(d) {
    if (!d.letter) d.letter = { from: '', to: '', address: '', template: '', sealed: false };
  }
  TOOL_BUILDERS.letter = function (d) {
    ensureLetter(d);
    const Lr = d.letter;
    let html = '';
    html += '<div class="tool-card"><h3>Templates</h3><div class="chip-list">';
    Object.keys(LETTER_TEMPLATES).forEach(function (k) {
      html += '<button class="chip' + (Lr.template === k ? ' active' : '') + '" data-letter-action="template" data-tpl="' + k + '">' + k + '</button>';
    });
    html += '</div></div>';
    html += '<div class="tool-card"><h3>Envelope</h3>';
    html += '<label class="field-label">From</label><input class="tool-input" data-letter-field="from" placeholder="Your name" value="' + L.escapeHtml(Lr.from) + '">';
    html += '<label class="field-label">To</label><input class="tool-input" data-letter-field="to" placeholder="Recipient" value="' + L.escapeHtml(Lr.to) + '">';
    html += '<label class="field-label">Address</label><textarea class="tool-textarea" data-letter-field="address" placeholder="Street, city, country">' + L.escapeHtml(Lr.address) + '</textarea>';
    html += '<div class="envelope-preview"><div class="env-to">' + L.escapeHtml(Lr.to || 'Recipient') + '</div><div class="env-addr">' + L.escapeHtml(Lr.address) + '</div></div>';
    html += '</div>';
    html += '<div class="tool-card"><h3>Wax seal</h3>';
    html += '<button class="btn small" data-letter-action="seal">' + (Lr.sealed ? 'Remove seal' : 'Add wax seal') + '</button>';
    html += '<span class="seal-status">' + (Lr.sealed ? 'Sealed' : 'Not sealed') + '</span></div>';
    return html;
  };
  TOOL_HOOKS.letter = function (d) { ensureLetter(d); };

  /* toolsBody delegation for letter */
  $('toolsBody').addEventListener('input', function (e) {
    const d = activeDraft(); if (!d || d.mode !== 'letter') return;
    const t = e.target;
    if (t.dataset.letterField) {
      ensureLetter(d);
      d.letter[t.dataset.letterField] = t.value;
      const box = $('toolsBody');
      const toEl = box.querySelector('.env-to'), addrEl = box.querySelector('.env-addr');
      if (toEl) toEl.textContent = d.letter.to || 'Recipient';
      if (addrEl) addrEl.textContent = d.letter.address || '';
      touch(d); scheduleSave();
    }
  });
  $('toolsBody').addEventListener('click', function (e) {
    const d = activeDraft(); if (!d || d.mode !== 'letter') return;
    ensureLetter(d);
    const b = e.target.closest('[data-letter-action]');
    if (!b) return;
    if (b.dataset.letterAction === 'template') {
      const tpl = LETTER_TEMPLATES[b.dataset.tpl];
      if (tpl) {
        if (currentText(d).trim() && !window.confirm('Replace the text of this letter with the template? Your current text will be lost.')) return;
        d.letter.template = b.dataset.tpl;
        const body = tpl.replace(/\{to\}/g, d.letter.to || '').replace(/\{from\}/g, d.letter.from || '');
        setCurrentText(d, body);
        touch(d); saveNow();
        renderEditor(); renderTools();
      }
    } else if (b.dataset.letterAction === 'seal') {
      d.letter.sealed = !d.letter.sealed;
      touch(d); saveNow(); renderTools();
    }
  });

  /* PRINT_EXTRAS.letter */
  PRINT_EXTRAS.letter = function (d, html) {
    if (d.letter && d.letter.sealed) {
      return html + '<div class="wax-seal" aria-hidden="true"><svg viewBox="0 0 60 60" width="60" height="60"><circle cx="30" cy="30" r="26" fill="#8b1e2d"/><circle cx="30" cy="30" r="20" fill="none" stroke="#f5e6d0" stroke-width="1.5"/><text x="30" y="36" text-anchor="middle" font-size="16" fill="#f5e6d0" font-family="serif">C</text></svg></div>';
    }
    return html;
  };

  /* ---------- feature 9: poem tools ---------- */
  TOOL_BUILDERS.poem = function (d) {
    const lines = String(d.content || '').split('\n');
    const counts = lines.map(function (ln) { return (window.ClackLogic && window.ClackLogic.syllableCount) ? window.ClackLogic.syllableCount(ln) : 0; });
    const total = counts.reduce(function (a, b) { return a + b; }, 0);
    let html = '';
    html += '<div class="tool-card"><h3>Syllables</h3><p class="streak" id="poemSyllTotal">' + total + ' total · ' + lines.length + ' lines</p>';
    html += '<div class="syll-rows" id="poemSyllRows">' + counts.map(function (n, i) { return '<span class="syll-line">' + (i + 1) + '. ' + n + '</span>'; }).join(' ') + '</div></div>';
    html += '<div class="tool-card"><h3>Rhyme finder</h3>';
    html += '<input class="tool-input" id="rhymeWord" placeholder="Type a word">';
    html += '<button class="btn small" data-poem-action="rhyme">Find rhymes</button>';
    html += '<div id="rhymeResults" class="rhyme-results"></div></div>';
    return html;
  };
  TOOL_HOOKS.poem = function (d) { };

  $('toolsBody').addEventListener('click', function (e) {
    const d = activeDraft(); if (!d || d.mode !== 'poem') return;
    const b = e.target.closest('[data-poem-action]');
    if (!b) return;
    if (b.dataset.poemAction === 'rhyme') {
      const input = $('rhymeWord');
      const word = input ? input.value.trim() : '';
      if (!word) return;
      const out = $('rhymeResults');
      if (out) out.innerHTML = 'Loading…';
      fetch('https://api.datamuse.com/words?rel_rhy=' + encodeURIComponent(word) + '&max=12')
        .then(function (r) { return r.json(); })
        .then(function (data) {
          const words = (data || []).map(function (x) { return x.word; }).filter(Boolean);
          if (out) out.innerHTML = words.length ? words.map(function (w) { return '<button class="chip" data-insert-char="' + L.escapeHtml(w) + '">' + L.escapeHtml(w) + '</button>'; }).join(' ') : 'No rhymes found.';
        })
        .catch(function () {
          if (out) out.innerHTML = 'Offline. Try endings like -ight, -ound, -ake.';
        });
    }
  });

  /* MORE */

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
