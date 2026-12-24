/* Clack local storage. Drafts are always written here first. */
(function () {
  'use strict';
  const L = window.ClackLogic;
  const DRAFTS_KEY = 'clack.v2.drafts';
  const PREFS_KEY = 'clack.v2.prefs';
  const LEGACY_KEYS = [
    'clack.drafts', 'clackDrafts', 'clack_drafts', 'clackdrafts', 'clack.draft', 'clackDraft',
    'typewriter-drafts', 'typewriter_drafts', 'typewriterDrafts', 'clack-v1-drafts'
  ];

  function readJSON(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw == null) return fallback;
      return JSON.parse(raw);
    } catch (e) { return fallback; }
  }

  const Store = {
    DRAFTS_KEY: DRAFTS_KEY,
    PREFS_KEY: PREFS_KEY,
    readJSON: readJSON,
    writeJSON: function (key, value) {
      try { localStorage.setItem(key, JSON.stringify(value)); return true; }
      catch (e) { console.warn('Clack: could not save to this browser', e); return false; }
    },
    remove: function (key) { try { localStorage.removeItem(key); } catch (e) {} },

    loadPrefs: function () {
      const v = readJSON(PREFS_KEY, null);
      return (v && typeof v === 'object') ? v : {};
    },
    savePrefs: function (prefs) {
      try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch (e) {}
    },

    loadDrafts: function () {
      let list = null;
      const parsed = readJSON(DRAFTS_KEY, null);
      if (Array.isArray(parsed)) list = parsed;
      if (!list) {
        list = [];
        for (let i = 0; i < LEGACY_KEYS.length; i++) {
          const legacy = readJSON(LEGACY_KEYS[i], null);
          if (!legacy) continue;
          const converted = L.fromLegacy(legacy);
          if (converted.length) { list = converted; break; }
        }
        /* Keep the old keys as a backup. */
        if (list.length) this.saveDrafts(list);
      }
      return list.map(L.normalizeDraft);
    },
    saveDrafts: function (list) {
      try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(list)); return true; }
      catch (e) { console.warn('Clack: save failed', e); return false; }
    },
    /* Raw (not normalized) drafts, used by cloud sync. */
    loadRawDrafts: function () {
      const parsed = readJSON(DRAFTS_KEY, null);
      return Array.isArray(parsed) ? parsed : [];
    },
    replaceAllRaw: function (list) {
      try { localStorage.setItem(DRAFTS_KEY, JSON.stringify(list)); return true; }
      catch (e) { return false; }
    }
  };

  window.Store = Store;
})();
