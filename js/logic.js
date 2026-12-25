/* Clack core logic. Works in the browser (window.ClackLogic) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else root.ClackLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MODES = ['story', 'script', 'journal', 'letter', 'poem', 'note'];
  const MODE_INFO = {
    story:   { label: 'Story',   icon: '📖', blurb: 'Chapters, characters and plot cards.' },
    script:  { label: 'Script',  icon: '🎬', blurb: 'Tab cycles the line style. INT./EXT. lines are scenes.' },
    journal: { label: 'Journal', icon: '📔', blurb: 'Daily entries with mood, prompts and streaks.' },
    letter:  { label: 'Letter',  icon: '✉️', blurb: 'Templates, envelope preview and wax seal.' },
    poem:    { label: 'Poem',    icon: '🪶', blurb: 'Lines with syllables and rhymes.' },
    note:    { label: 'Note',    icon: '🗒️', blurb: 'Quick thoughts and lists.' }
  };
  const PLACEHOLDERS = {
    story: 'Once upon a time…',
    script: 'INT. COFFEE SHOP - DAY\n\nMARA sits by the window, typing.\n\nMARA\n(without looking up)\nOne more page, then I stop.\n\nCUT TO:',
    journal: 'What happened today? What do you want to remember?',
    letter: 'Dear friend,\n\n',
    poem: 'Write a line. Let it breathe.',
    note: 'Start typing…'
  };

  function uid(prefix) {
    return (prefix || 'id') + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function numOr(v, def) {
    return (typeof v === 'number' && isFinite(v)) ? v : def;
  }
  function firstString() {
    for (let i = 0; i < arguments.length; i++) {
      if (typeof arguments[i] === 'string' && arguments[i].trim()) return arguments[i];
    }
    return '';
  }
  function firstTime() {
    for (let i = 0; i < arguments.length; i++) {
      const v = arguments[i];
      if (typeof v === 'number' && isFinite(v) && v > 0) return v < 1e12 ? v * 1000 : v;
      if (typeof v === 'string' && v.trim()) { const t = Date.parse(v); if (!isNaN(t)) return t; }
    }
    return 0;
  }

  function wordCount(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return 0;
    let n = 0;
    const parts = t.split(/\s+/);
    for (let i = 0; i < parts.length; i++) if (/[\p{L}\p{N}]/u.test(parts[i])) n++;
    return n;
  }

  function dayKey(d) {
    const dt = d instanceof Date ? d : new Date(d == null ? Date.now() : d);
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  function prettyDay(key) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(key || ''));
    if (!m) return String(key || '');
    const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function timeAgo(ts) {
    const diff = Math.max(0, Date.now() - (ts || 0));
    if (diff < 60e3) return 'just now';
    if (diff < 3600e3) return Math.floor(diff / 60e3) + ' min ago';
    if (diff < 86400e3) return Math.floor(diff / 3600e3) + ' h ago';
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  /* ---------- draft shape ---------- */
  function newDraft(mode, now) {
    const t = now || Date.now();
    const m = MODES.indexOf(mode) >= 0 ? mode : 'note';
    const d = {
      id: uid('d'), title: '', mode: m,
      createdAt: t, updatedAt: t,
      goal: m === 'journal' ? 150 : 300,
      content: '', deleted: false, locked: false
    };
    if (m === 'story') { d.chapters = [{ id: uid('ch'), title: 'Chapter 1', content: '' }]; d.characters = []; d.plots = []; }
    if (m === 'letter') d.letter = { from: '', to: '', address: '', template: '', sealed: false };
    if (m === 'journal') d.journal = { date: dayKey(new Date(t)), mood: '', prompt: '' };
    return d;
  }

  /* What is left of a deleted draft: enough to sync the delete, none of the writing. */
  function tombstone(d) {
    return { id: d.id, title: '', mode: d.mode, createdAt: d.createdAt, updatedAt: d.updatedAt, goal: d.goal, content: '', deleted: true, locked: false };
  }

  function normalizeDraft(raw) {
    const d = (raw && typeof raw === 'object') ? raw : {};
    const now = Date.now();
    const mode = MODES.indexOf(d.mode) >= 0 ? d.mode : 'note';
    const out = {
      id: (typeof d.id === 'string' && d.id) ? d.id : uid('d'),
      title: typeof d.title === 'string' ? d.title : '',
      mode: mode,
      createdAt: numOr(d.createdAt, now),
      updatedAt: numOr(d.updatedAt, numOr(d.createdAt, now)),
      goal: Math.max(1, Math.round(numOr(d.goal, mode === 'journal' ? 150 : 300))),
      content: typeof d.content === 'string' ? d.content : '',
      deleted: !!d.deleted,
      locked: !!d.locked
    };
    if (Array.isArray(d.chapters)) {
      out.chapters = d.chapters.map(function (c, i) {
        c = c && typeof c === 'object' ? c : {};
        return { id: (typeof c.id === 'string' && c.id) ? c.id : uid('ch'), title: typeof c.title === 'string' ? c.title : ('Chapter ' + (i + 1)), content: typeof c.content === 'string' ? c.content : '' };
      });
    }
    if (Array.isArray(d.characters)) {
      out.characters = d.characters.map(function (c) {
        c = c && typeof c === 'object' ? c : {};
        return { id: c.id || uid('chr'), name: String(c.name || ''), role: String(c.role || ''), notes: String(c.notes || '') };
      });
    }
    if (Array.isArray(d.plots)) {
      out.plots = d.plots.map(function (c) {
        c = c && typeof c === 'object' ? c : {};
        return { id: c.id || uid('plt'), title: String(c.title || ''), notes: String(c.notes || ''), status: String(c.status || 'idea') };
      });
    }
    if (d.letter && typeof d.letter === 'object') {
      out.letter = Object.assign({ from: '', to: '', address: '', template: '', sealed: false }, d.letter);
    }
    if (d.journal && typeof d.journal === 'object') {
      out.journal = Object.assign({ date: '', mood: '', prompt: '' }, d.journal);
    }
    return out.deleted ? tombstone(out) : out;
  }

  /* Best-effort import of drafts saved by older versions of the app. */
  function fromLegacy(value) {
    const out = [];
    function add(item) {
      if (!item || typeof item !== 'object') return;
      const content = firstString(item.content, item.text, item.body, item.value, item.entry, item.draft);
      const title = firstString(item.title, item.name, item.subject);
      const mode = MODES.indexOf(item.mode) >= 0 ? item.mode : (MODES.indexOf(item.type) >= 0 ? item.type : 'note');
      const updated = firstTime(item.updatedAt, item.updated, item.modified, item.savedAt, item.date, item.createdAt);
      const created = firstTime(item.createdAt, item.created) || updated || Date.now();
      let goal = item.goal;
      if (typeof goal === 'string') goal = parseInt(goal, 10);
      out.push(normalizeDraft({
        id: typeof item.id === 'string' ? item.id : undefined,
        title: title, mode: mode, content: content,
        createdAt: created, updatedAt: updated || created, goal: goal
      }));
    }
    if (Array.isArray(value)) value.forEach(add);
    else if (value && typeof value === 'object') {
      if ('content' in value || 'text' in value || 'body' in value) add(value);
      else Object.keys(value).forEach(function (k) {
        const v = value[k];
        if (v && typeof v === 'object') { if (!v.id) v.id = k; add(v); }
      });
    }
    return out;
  }

  /* Merge local drafts with rows pulled from the cloud. Newer updatedAt wins. */
  function mergeDrafts(localDrafts, remoteRows) {
    const local = new Map();
    (localDrafts || []).forEach(function (d) { if (d && d.id) local.set(d.id, d); });
    const remote = new Map();
    (remoteRows || []).forEach(function (r) { if (r && r.id && r.payload) remote.set(r.id, r); });
    const ids = new Set();
    local.forEach(function (d, id) { ids.add(id); });
    remote.forEach(function (r, id) { ids.add(id); });
    const merged = [];
    const toPush = [];
    ids.forEach(function (id) {
      const l = local.get(id) || null;
      const r = remote.get(id) || null;
      const rp = r ? normalizeDraft(r.payload) : null;
      let pick;
      if (l && rp) pick = ((l.updatedAt || 0) >= (rp.updatedAt || 0)) ? l : rp;
      else pick = l || rp;
      if (pick) merged.push(pick);
      const remoteTime = rp ? (rp.updatedAt || 0) : -1;
      if (!r || (pick && (pick.updatedAt || 0) > remoteTime)) toPush.push(pick);
    });
    merged.sort(function (a, b) { return (a.updatedAt || 0) - (b.updatedAt || 0); });
    return { merged: merged, toPush: toPush };
  }

  /* Take drafts saved by another tab. The newer updatedAt wins; ties keep ours. */
  function mergeNewer(current, stored) {
    const drafts = (current || []).slice();
    const pos = new Map();
    drafts.forEach(function (d, i) { pos.set(d.id, i); });
    const changed = [];
    (stored || []).forEach(function (raw) {
      if (!raw || !raw.id) return;
      const i = pos.get(raw.id);
      if (i !== undefined && (raw.updatedAt || 0) <= (drafts[i].updatedAt || 0)) return;
      const d = normalizeDraft(raw);
      if (i === undefined) { pos.set(d.id, drafts.length); drafts.push(d); }
      else drafts[i] = d;
      changed.push(d.id);
    });
    return { drafts: drafts, changed: changed };
  }

  /* Search across drafts. Returns hits with a small snippet around the first match. */
  function searchDrafts(drafts, query) {
    const q = String(query == null ? '' : query).trim().toLowerCase();
    if (!q) return [];
    const out = [];
    (drafts || []).forEach(function (d) {
      if (!d || d.deleted || d.locked) return;
      const title = displayTitle(d);
      const titleMatch = title.toLowerCase().indexOf(q) >= 0;
      let hits = 0;
      let first = null;
      function scan(text, where, chapterId) {
        const hay = String(text || '');
        const low = hay.toLowerCase();
        let idx = low.indexOf(q);
        while (idx >= 0) {
          hits++;
          if (!first) first = { text: hay, index: idx, where: where, chapterId: chapterId || null };
          idx = low.indexOf(q, idx + q.length);
        }
      }
      if (d.mode === 'story' && Array.isArray(d.chapters) && d.chapters.length) {
        d.chapters.forEach(function (c, i) {
          scan(c.content, c.title || ('Chapter ' + (i + 1)), c.id);
        });
      } else {
        scan(d.content, '', null);
      }
      if (!hits && !titleMatch) return;
      let snippet = null;
      if (first) {
        const radius = 44;
        let s = Math.max(0, first.index - radius);
        let e = Math.min(first.text.length, first.index + q.length + radius);
        if (s > 0) { const sp = first.text.indexOf(' ', s); if (sp !== -1 && sp < first.index) s = sp + 1; }
        if (e < first.text.length) { const sp = first.text.lastIndexOf(' ', e); if (sp > first.index + q.length) e = sp; }
        snippet = {
          before: (s > 0 ? '…' : '') + first.text.slice(s, first.index),
          match: first.text.slice(first.index, first.index + q.length),
          after: first.text.slice(first.index + q.length, e) + (e < first.text.length ? '…' : '')
        };
      }
      out.push({ id: d.id, title: title, titleMatch: titleMatch, hits: hits, where: first ? first.where : '', chapterId: first ? first.chapterId : null, snippet: snippet });
    });
    out.sort(function (a, b) { return (b.hits + (b.titleMatch ? 1 : 0)) - (a.hits + (a.titleMatch ? 1 : 0)); });
    return out;
  }

  /* Escape text for HTML and wrap each match of query in <mark>. */
  function highlightHtml(text, query) {
    const q = String(query || '').trim();
    const src = String(text == null ? '' : text);
    if (!q) return escapeHtml(src);
    const low = src.toLowerCase();
    const ql = q.toLowerCase();
    let out = '';
    let i = 0;
    let idx = low.indexOf(ql);
    let guard = 0;
    while (idx >= 0 && guard++ < 100) {
      out += escapeHtml(src.slice(i, idx)) + '<mark>' + escapeHtml(src.slice(idx, idx + q.length)) + '</mark>';
      i = idx + q.length;
      idx = low.indexOf(ql, i);
    }
    return out + escapeHtml(src.slice(i));
  }

  function chapterList(d) {
    if (d.mode === 'story' && Array.isArray(d.chapters) && d.chapters.length) {
      return d.chapters.map(function (c, i) {
        return { title: c.title || ('Chapter ' + (i + 1)), content: c.content || '' };
      });
    }
    return [{ title: '', content: d.content || '' }];
  }
  function draftBody(d) {
    if (d.mode === 'story') {
      const chs = chapterList(d);
      if (chs.length === 1 && !chs[0].title) return chs[0].content;
      return chs.map(function (c) { return (c.title ? c.title + '\n\n' : '') + c.content; }).join('\n\n\n').replace(/\s+$/, '');
    }
    return d.content || '';
  }
  function draftWordCount(d) {
    if (!d) return 0;
    if (d.mode === 'story' && Array.isArray(d.chapters) && d.chapters.length) {
      return d.chapters.reduce(function (n, c) { return n + wordCount(c && c.content); }, 0);
    }
    return wordCount(d.content);
  }
  function syllableCountWord(w) {
    w = String(w == null ? '' : w).toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/e$/, '');
    const m = w.match(/[aeiouy]+/g);
    return Math.max(1, m ? m.length : 1);
  }
  function countSyllables(text) {
    const words = String(text == null ? '' : text).trim().split(/\s+/).filter(Boolean);
    let n = 0;
    words.forEach(function (w) { n += syllableCountWord(w); });
    return n;
  }
  function syllableCount(text) { return countSyllables(text); }

  function streakDays(drafts, today) {
    const days = {};
    (drafts || []).forEach(function (d) {
      if (!d || d.deleted || d.mode !== 'journal') return;
      const key = (d.journal && d.journal.date) ? d.journal.date : '';
      if (key) days[key] = true;
    });
    let n = 0;
    const cur = new Date(today || Date.now());
    while (true) {
      const key = cur.getFullYear() + '-' + String(cur.getMonth() + 1).padStart(2, '0') + '-' + String(cur.getDate()).padStart(2, '0');
      if (days[key]) { n++; cur.setDate(cur.getDate() - 1); }
      else break;
    }
    return n;
  }

  function displayTitle(d) {
    const t = (d.title || '').trim();
    if (t) return t;
    if (d.mode === 'journal' && d.journal && d.journal.date) return 'Journal · ' + prettyDay(d.journal.date);
    return 'Untitled ' + MODE_INFO[d.mode].label.toLowerCase();
  }

  /* ---------- backup and restore ---------- */
  const BACKUP_VERSION = 1;
  function looksLikeDraft(v) {
    return !!(v && typeof v === 'object' && !Array.isArray(v) &&
      (typeof v.id === 'string' || typeof v.content === 'string' || typeof v.title === 'string' || typeof v.mode === 'string' || Array.isArray(v.chapters)));
  }
  /* One JSON file with every live draft. Deleted drafts are left out. */
  function buildBackup(drafts, now) {
    const list = [];
    (drafts || []).forEach(function (d) {
      if (!d || typeof d !== 'object' || d.deleted) return;
      list.push(normalizeDraft(d));
    });
    return { app: 'clack', version: BACKUP_VERSION, exportedAt: new Date(now || Date.now()).toISOString(), drafts: list };
  }
  /* Read a backup file. Accepts the Clack format or a plain list of drafts. */
  function parseBackup(input) {
    let data = input;
    if (typeof input === 'string') {
      const text = input.replace(/^\uFEFF/, '').trim();
      if (!text) return { ok: false, error: 'This file is empty.' };
      try { data = JSON.parse(text); }
      catch (e) { return { ok: false, error: 'This file is not a Clack backup. It is not valid JSON.' }; }
    }
    let list = null;
    if (Array.isArray(data)) list = data;
    else if (data && typeof data === 'object' && Array.isArray(data.drafts)) {
      const v = data.version;
      if (v !== undefined && (typeof v !== 'number' || v < 1 || v > BACKUP_VERSION)) {
        return { ok: false, error: 'This backup was made by a newer version of Clack. It cannot be restored here.' };
      }
      list = data.drafts;
    }
    if (!list) return { ok: false, error: 'This file is not a Clack backup.' };
    const out = [];
    const pos = {};
    list.forEach(function (item) {
      if (!looksLikeDraft(item) || item.deleted) return;
      const d = normalizeDraft(item);
      if (pos[d.id] !== undefined) {
        if (d.updatedAt > out[pos[d.id]].updatedAt) out[pos[d.id]] = d;
        return;
      }
      pos[d.id] = out.length;
      out.push(d);
    });
    if (!out.length) return { ok: false, error: 'No drafts found in this backup file.' };
    return { ok: true, drafts: out };
  }
  /* Put backup drafts back next to the local ones. A draft on this device is
   * kept when it is newer than the backup copy. A draft deleted after the
   * backup was made comes back. */
  function mergeRestore(localDrafts, incoming, now) {
    const t = now || Date.now();
    const merged = (localDrafts || []).slice();
    const pos = {};
    merged.forEach(function (d, i) { if (d && d.id) pos[d.id] = i; });
    let added = 0, updated = 0, skipped = 0;
    (incoming || []).forEach(function (raw) {
      if (!looksLikeDraft(raw)) return;
      const inc = normalizeDraft(raw);
      if (inc.deleted) return;
      const i = pos[inc.id];
      if (i === undefined) { pos[inc.id] = merged.length; merged.push(inc); added++; return; }
      const cur = merged[i];
      if (!cur || cur.deleted) {
        if (cur) inc.updatedAt = Math.max(inc.updatedAt || 0, (cur.updatedAt || 0) + 1, t);
        merged[i] = inc; added++; return;
      }
      if ((inc.updatedAt || 0) > (cur.updatedAt || 0)) { merged[i] = inc; updated++; }
      else skipped++;
    });
    return { drafts: merged, added: added, updated: updated, skipped: skipped };
  }

  /* Bring a deleted draft back from the copy kept in memory for the short
   * undo. Deleted drafts are stored without their text. The draft goes back
   * in the same place, with a time newer than the delete, so cloud sync and
   * restore keep it. */
  function restoreDeletedDraft(drafts, copy, now) {
    if (!copy || typeof copy !== 'object' || Array.isArray(copy) || typeof copy.id !== 'string' || !copy.id) return null;
    const list = drafts || [];
    const back = JSON.parse(JSON.stringify(copy));
    back.deleted = false;
    const i = list.findIndex(function (x) { return x && x.id === back.id; });
    const old = i >= 0 ? list[i] : null;
    back.updatedAt = Math.max(now || Date.now(), (copy.updatedAt || 0) + 1, ((old && old.updatedAt) || 0) + 1);
    if (i >= 0) list[i] = back; else list.push(back);
    return back;
  }

  return {
    MODES: MODES, MODE_INFO: MODE_INFO, PLACEHOLDERS: PLACEHOLDERS,
    uid: uid, escapeHtml: escapeHtml, wordCount: wordCount,
    dayKey: dayKey, prettyDay: prettyDay, timeAgo: timeAgo,
    newDraft: newDraft, mergeNewer: mergeNewer, tombstone: tombstone, normalizeDraft: normalizeDraft, fromLegacy: fromLegacy, mergeDrafts: mergeDrafts,
    BACKUP_VERSION: BACKUP_VERSION, buildBackup: buildBackup, parseBackup: parseBackup, mergeRestore: mergeRestore,
    restoreDeletedDraft: restoreDeletedDraft,
    searchDrafts: searchDrafts, highlightHtml: highlightHtml,
    chapterList: chapterList, draftBody: draftBody, draftWordCount: draftWordCount, displayTitle: displayTitle,
    syllableCount: syllableCount, countSyllables: countSyllables, syllableCountWord: syllableCountWord, streakDays: streakDays
  };
});
