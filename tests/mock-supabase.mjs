/* A tiny fake Supabase (GoTrue auth + PostgREST drafts table) for tests. */
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export function startMockSupabase() {
  const state = {
    users: new Map(),      // email -> { id, email, password }
    tokens: new Map(),     // access_token -> user id
    refresh: new Map(),    // refresh_token -> user id
    drafts: new Map(),     // userId + '/' + draftId -> row
    failAll: false,
    failWrites: false,
    requests: []
  };

  function session(user) {
    const t = 'at-' + randomUUID();
    const r = 'rt-' + randomUUID();
    state.tokens.set(t, user.id);
    state.refresh.set(r, user.id);
    return {
      access_token: t, token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: r, user: { id: user.id, email: user.email }
    };
  }

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://localhost');
    const p = u.pathname;
    const h = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
      'Content-Type': 'application/json'
    };
    const send = (code, data) => { res.writeHead(code, h); res.end(data === undefined ? '' : JSON.stringify(data)); };
    if (req.method === 'OPTIONS') { res.writeHead(204, h); res.end(); return; }
    let raw = '';
    for await (const chunk of req) raw += chunk;
    let data = null;
    if (raw) { try { data = JSON.parse(raw); } catch (e) { data = null; } }
    state.requests.push({ method: req.method, path: p, query: u.search });

    if (state.failAll) return send(503, { message: 'Mock outage' });
    if (req.headers['apikey'] !== 'test-anon-key') return send(401, { message: 'Invalid API key' });

    const bearer = /^Bearer (.+)$/.exec(req.headers['authorization'] || '');
    const uid = bearer ? state.tokens.get(bearer[1]) : null;
    const userById = (id) => Array.from(state.users.values()).find((x) => x.id === id);

    // ----- auth -----
    if (p === '/auth/v1/signup' && req.method === 'POST') {
      const email = String((data && data.email) || '').toLowerCase();
      const password = String((data && data.password) || '');
      const existing = Array.from(state.users.values()).find((x) => x.email === email);
      if (existing) return send(422, { msg: 'User already registered' });
      if (!email || password.length < 6) return send(422, { msg: 'Weak password or bad email' });
      const user = { id: randomUUID(), email, password };
      state.users.set(email, user);
      if (email.startsWith('confirm.')) return send(200, { id: user.id, email: user.email });
      return send(200, session(user));
    }
    if (p === '/auth/v1/token' && req.method === 'POST') {
      const grant = u.searchParams.get('grant_type');
      if (grant === 'password') {
        const email = String((data && data.email) || '').toLowerCase();
        const user = state.users.get(email);
        if (!user || user.password !== data.password) return send(400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
        return send(200, session(user));
      }
      if (grant === 'refresh_token') {
        const id = state.refresh.get(data && data.refresh_token);
        const user = id && userById(id);
        if (!user) return send(400, { error: 'invalid_grant', error_description: 'Invalid refresh token' });
        return send(200, session(user));
      }
      return send(400, { error: 'unsupported_grant_type' });
    }
    if (p === '/auth/v1/logout' && req.method === 'POST') {
      if (bearer) state.tokens.delete(bearer[1]);
      return send(204);
    }

    // ----- drafts (row level security: rows always belong to the token user) -----
    if (p === '/rest/v1/drafts') {
      if (!uid) return send(401, { message: 'No signed-in user' });
      if (req.method === 'GET') {
        const rows = Array.from(state.drafts.values())
          .filter((r) => r.user_id === uid)
          .map((r) => ({ id: r.id, payload: r.payload, updated_at: r.updated_at, deleted: r.deleted }));
        return send(200, rows);
      }
      if (req.method === 'POST') {
        if (state.failWrites) return send(503, { message: 'Mock write outage' });
        const rows = Array.isArray(data) ? data : [data];
        for (const row of rows) {
          if (!row || !row.id) return send(400, { message: 'Bad row' });
          if (row.user_id && row.user_id !== uid) return send(403, { message: 'Row level security: wrong user' });
          state.drafts.set(uid + '/' + row.id, {
            user_id: uid, id: row.id, payload: row.payload,
            updated_at: row.updated_at || new Date().toISOString(), deleted: !!row.deleted
          });
        }
        return send(201, {});
      }
    }
    return send(404, { message: 'Not found: ' + req.method + ' ' + p });
  });

  return new Promise(function (resolve) {
    server.listen(0, '127.0.0.1', function () {
      resolve({
        server: server,
        url: 'http://127.0.0.1:' + server.address().port,
        key: 'test-anon-key',
        state: state,
        reset: function () {
          state.users.clear(); state.tokens.clear(); state.refresh.clear(); state.drafts.clear();
          state.failAll = false; state.failWrites = false; state.requests.length = 0;
        },
        close: function () { return new Promise((r) => server.close(r)); }
      });
    });
  });
}
