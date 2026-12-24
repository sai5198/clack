/* Clack cloud sync: email login and private draft sync through Supabase.
 * Uses the public Supabase REST API directly, so there is no SDK to load.
 * Local storage is always written first. Sync only pushes and pulls copies. */
(function () {
  'use strict';
  const L = window.ClackLogic;
  const Store = window.Store;
  const AUTH_KEY = 'clack.v2.auth';
  const CFG = window.CLACK_CONFIG || {};
  const BASE = String(CFG.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const KEY = String(CFG.SUPABASE_ANON_KEY || '').trim();
  const configured = !!(BASE && KEY && /^https?:\/\//.test(BASE));

  let session = null;
  let status = 'signed-out';
  let message = '';
  let lastSync = 0;
  let syncing = null;
  let syncTimer = null;

  const api = {
    configured: configured,
    onChange: null,
    onStatus: null,
    onAuthChange: null
  };

  function setStatus(s, msg) {
    status = s;
    message = msg || '';
    if (api.onStatus) { try { api.onStatus(status, message, api.info()); } catch (e) {} }
  }
  function setSession(s) {
    session = s || null;
    if (session) Store.writeJSON(AUTH_KEY, session);
    else Store.remove(AUTH_KEY);
    status = session ? 'signed-in' : 'signed-out';
    if (api.onAuthChange) { try { api.onAuthChange(api.info()); } catch (e) {} }
  }
  function info() {
    return {
      configured: configured,
      status: status,
      message: message,
      lastSync: lastSync,
      email: (session && session.user) ? session.user.email : '',
      userId: (session && session.user) ? session.user.id : '',
      signedIn: !!session
    };
  }

  async function request(method, path, body, extraHeaders) {
    const headers = Object.assign({ apikey: KEY, 'Content-Type': 'application/json' }, extraHeaders || {});
    if (session && session.access_token && path.indexOf('/auth/v1/') !== 0) {
      headers.Authorization = 'Bearer ' + session.access_token;
    }
    let res;
    try {
      res = await fetch(BASE + path, {
        method: method,
        headers: headers,
        body: body === undefined ? undefined : JSON.stringify(body)
      });
    } catch (e) {
      throw new Error('Network error. Check your connection.');
    }
    const text = await res.text();
    let data = null;
    if (text) { try { data = JSON.parse(text); } catch (e) { data = text; } }
    if (!res.ok) {
      const msg = (data && (data.error_description || data.msg || data.message || data.error)) || ('Request failed (' + res.status + ')');
      const err = new Error(msg);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function sessionFrom(data) {
    if (!data || !data.access_token || !data.user) return null;
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at || (Math.floor(Date.now() / 1000) + (data.expires_in || 3600)),
      user: { id: data.user.id, email: data.user.email }
    };
  }

  async function signUp(email, password) {
    const data = await request('POST', '/auth/v1/signup', { email: email, password: password });
    const s = sessionFrom(data);
    if (s) { setSession(s); return { ok: true, signedIn: true }; }
    return { ok: true, signedIn: false, needsConfirm: !!(data && (data.id || data.user)) };
  }

  async function signIn(email, password) {
    const data = await request('POST', '/auth/v1/token?grant_type=password', { email: email, password: password });
    const s = sessionFrom(data);
    if (!s) throw new Error('Sign in failed. Try again.');
    setSession(s);
    return { ok: true };
  }

  async function ensureFresh() {
    if (!session) return;
    const now = Math.floor(Date.now() / 1000);
    if (session.expires_at && session.expires_at - now > 60) return;
    if (!session.refresh_token) return;
    let data;
    try {
      data = await request('POST', '/auth/v1/token?grant_type=refresh_token', { refresh_token: session.refresh_token });
    } catch (e) {
      if (e.status === 400 || e.status === 401) {
        setSession(null);
        throw new Error('Session expired. Sign in again.');
      }
      throw e;
    }
    const s = sessionFrom(data);
    if (s) { session = s; Store.writeJSON(AUTH_KEY, session); }
  }

  async function signOut() {
    const token = session && session.access_token;
    setSession(null);
    lastSync = 0;
    clearTimeout(syncTimer);
    if (token && configured) {
      try {
        await fetch(BASE + '/auth/v1/logout', { method: 'POST', headers: { apikey: KEY, Authorization: 'Bearer ' + token } });
      } catch (e) {}
    }
  }

  /* Push and pull. Local saves always happen before this runs. */
  async function syncNow() {
    if (!configured) return { ok: false, error: 'Cloud sync is not set up.' };
    if (!session) return { ok: false, error: 'Sign in first.' };
    if (syncing) return syncing;
    if (navigator.onLine === false) {
      setStatus('offline');
      return { ok: false, error: 'You are offline. Drafts are saved on this device.' };
    }
    syncing = (async function () {
      setStatus('syncing');
      try {
        await ensureFresh();
        if (!session) throw new Error('Session expired. Sign in again.');
        const uid = session.user.id;
        const rows = await request('GET', '/rest/v1/drafts?select=id,payload,updated_at,deleted&user_id=eq.' + encodeURIComponent(uid));
        /* From here to replaceAllRaw there is no await, so no local edit can slip in between. */
        const local = Store.loadRawDrafts();
        const result = L.mergeDrafts(local, Array.isArray(rows) ? rows : []);
        const before = JSON.stringify(local);
        Store.replaceAllRaw(result.merged);
        const changed = JSON.stringify(result.merged) !== before;
        if (result.toPush.length) {
          const body = result.toPush.map(function (d) {
            return {
              user_id: uid,
              id: d.id,
              payload: d,
              updated_at: new Date(d.updatedAt || Date.now()).toISOString(),
              deleted: !!d.deleted
            };
          });
          await request('POST', '/rest/v1/drafts?on_conflict=user_id,id', body, { Prefer: 'resolution=merge-duplicates,return=minimal' });
        }
        lastSync = Date.now();
        setStatus('synced');
        if (changed && api.onChange) { try { api.onChange(); } catch (e) {} }
        return { ok: true, changed: changed, pushed: result.toPush.length };
      } catch (e) {
        const msg = (e && e.message) || 'Sync failed.';
        if (!session) setStatus('signed-out', msg);
        else setStatus(navigator.onLine === false ? 'offline' : 'error', msg);
        return { ok: false, error: msg };
      } finally {
        syncing = null;
      }
    })();
    return syncing;
  }

  function scheduleSync(delay) {
    if (!configured || !session) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(function () { syncNow(); }, delay == null ? 1500 : delay);
  }

  api.init = function () {
    if (!configured) { status = 'unconfigured'; return; }
    const saved = Store.readJSON(AUTH_KEY, null);
    if (saved && saved.access_token && saved.user && saved.user.id && saved.user.email) {
      session = saved;
      status = 'signed-in';
    } else {
      session = null;
      status = 'signed-out';
    }
    if (api.onAuthChange) { try { api.onAuthChange(api.info()); } catch (e) {} }
    if (api.onStatus) { try { api.onStatus(status, message, api.info()); } catch (e) {} }
  };
  api.signUp = signUp;
  api.signIn = signIn;
  api.signOut = signOut;
  api.syncNow = syncNow;
  api.scheduleSync = scheduleSync;
  api.info = info;

  window.ClackCloud = api;
})();
