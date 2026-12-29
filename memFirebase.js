// An in-memory stand-in for the Firebase Realtime Database REST API + anonymous sign-in.
// It is used ONLY by Test mode (practice with computer players): nothing leaves the phone and no rules are applied.
// createLobbyApi({ config: { apiKey: 'test', databaseURL: 'http://test.local' }, storage, fetchFn: mem.fetch }) works against it.
export function createMemFirebase() {
  let root = {};
  let users = 0;
  let pushN = 0;
  const clean = (v) => {
    if (v === null || v === undefined) return null;
    if (Array.isArray(v)) { const o = {}; v.forEach((x, i) => { const c = clean(x); if (c !== null) o[String(i)] = c; }); return Object.keys(o).length ? o : null; }
    if (typeof v === 'object') { const o = {}; Object.keys(v).forEach((k) => { const c = clean(v[k]); if (c !== null) o[k] = c; }); return Object.keys(o).length ? o : null; }
    return v;
  };
  const resolveSV = (v) => {
    if (v && typeof v === 'object') {
      if (v['.sv'] === 'timestamp') return Date.now();
      const o = Array.isArray(v) ? [] : {};
      Object.keys(v).forEach((k) => { o[k] = resolveSV(v[k]); });
      return o;
    }
    return v;
  };
  const setAt = (node, segs, val) => {
    if (!segs.length) return val;
    const cur = node && typeof node === 'object' ? { ...node } : {};
    const nv = setAt(cur[segs[0]], segs.slice(1), val);
    if (nv === null || nv === undefined) delete cur[segs[0]]; else cur[segs[0]] = nv;
    return Object.keys(cur).length ? cur : null;
  };
  const split = (p) => String(p || '').split('/').filter(Boolean);
  const write = (path, val) => { root = setAt(root, split(path), clean(resolveSV(val))) || {}; };
  const read = (path) => { let n = root; for (const k of split(path)) { if (n && typeof n === 'object' && k in n) n = n[k]; else return null; } return n === undefined ? null : n; };
  // Firebase gives back an object whose keys are 0..n-1 as an array
  const out = (v) => {
    if (v && typeof v === 'object') {
      const keys = Object.keys(v);
      if (keys.length && keys.every((k, i) => String(i) === k)) return keys.map((k) => out(v[k]));
      const o = {}; keys.forEach((k) => { o[k] = out(v[k]); }); return o;
    }
    return v;
  };
  const query = (val, params) => {
    if (!val || typeof val !== 'object' || !params.orderBy) return val;
    const ob = JSON.parse(decodeURIComponent(params.orderBy));
    const lim = params.limitToLast ? parseInt(params.limitToLast, 10) : 0;
    const keys = Object.keys(val);
    const sortKey = (k) => (ob === '$key' ? k : (val[k] && typeof val[k] === 'object' ? val[k][ob] : undefined));
    keys.sort((a, b) => { const x = sortKey(a); const y = sortKey(b); if (x === y) return a < b ? -1 : 1; if (x === undefined) return -1; if (y === undefined) return 1; return x < y ? -1 : 1; });
    const pick = lim ? keys.slice(-lim) : keys;
    const o = {}; pick.forEach((k) => { o[k] = val[k]; });
    return o;
  };
  const reply = (status, data) => Promise.resolve({ ok: status >= 200 && status < 300, status, json: async () => data });

  const fetchFn = async (url, opts = {}) => {
    const method = (opts.method || 'GET').toUpperCase();
    const body = opts.body && typeof opts.body === 'string' && opts.body[0] !== 'g' ? (() => { try { return JSON.parse(opts.body); } catch (e) { return opts.body; } })() : opts.body;
    if (url.indexOf('identitytoolkit.googleapis.com') >= 0) {
      if (url.indexOf('accounts:signUp') >= 0) { users++; return reply(200, { localId: `t${users}`, idToken: `tok${users}`, refreshToken: `ref${users}`, expiresIn: '3600000' }); }
      return reply(400, { error: { message: 'Not available in test mode' } });
    }
    if (url.indexOf('securetoken.googleapis.com') >= 0) {
      const m = /refresh_token=ref(\d+)/.exec(String(opts.body || ''));
      return m ? reply(200, { user_id: `t${m[1]}`, id_token: `tok${m[1]}`, refresh_token: `ref${m[1]}`, expires_in: '3600000' }) : reply(400, { error: { message: 'INVALID_REFRESH_TOKEN' } });
    }
    const noHost = url.replace(/^https?:\/\/[^/]+\/?/, '');
    const qi = noHost.indexOf('?');
    const pathRaw = qi >= 0 ? noHost.slice(0, qi) : noHost;
    const path = pathRaw.replace(/\.json$/, '');
    const params = {};
    if (qi >= 0) noHost.slice(qi + 1).split('&').forEach((kv) => { const i = kv.indexOf('='); if (i > 0) params[kv.slice(0, i)] = kv.slice(i + 1); });
    if (method === 'GET') return reply(200, out(query(read(path), params)));
    if (method === 'PUT') { write(path, body); return reply(200, out(clean(resolveSV(body)))); }
    if (method === 'PATCH') { Object.keys(body || {}).forEach((k) => write(`${path}/${k}`, body[k])); return reply(200, body); }
    if (method === 'POST') { pushN++; const key = `-M${String(pushN).padStart(9, '0')}`; write(`${path}/${key}`, body); return reply(200, { name: key }); }
    if (method === 'DELETE') { write(path, null); return reply(200, null); }
    return reply(400, { error: 'bad method' });
  };
  return { fetch: fetchFn, dump: () => root };
}
