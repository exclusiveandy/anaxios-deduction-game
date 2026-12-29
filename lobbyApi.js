// Lobby mode client: talks to a Firebase Realtime Database over plain HTTPS (fetch). No extra packages are needed.
// - Sign-in is anonymous (no accounts, no e-mail). The app keeps the anonymous id on the phone.
// - The HOST's phone is the game master: it deals the roles and writes each player's secret card to private/<uid>.
//   The database rules (firebase-rules.json) only let a player read their own card.
// - Phones poll every couple of seconds (no sockets needed, works inside Expo Go).
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O/1/I to avoid mix-ups
export const MAX_PLAYERS = 16;
export const MAX_TEXT = 300;
const AUTH_KEY = 'ww_lobby_auth_v1';
const SV = { '.sv': 'timestamp' };

export const makeCode = (rand = Math.random) => Array.from({ length: 5 }, () => CHARS[Math.floor(rand() * CHARS.length)]).join('');
export const cleanCode = (t) => String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
export const cleanName = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 16);
// rating points: the winning side gets points (impostors have the harder job, so they get more)
export const GAIN_TOWN = 10;
export const GAIN_IMPOSTOR = 25;
// in-game coins (earned by playing, spent in the character shop)
export const WELCOME_COINS = 100;
export const COINS_PER_GAME = 15;
export const COINS_PER_WIN = 25;
export const cleanId = (t) => String(t || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
export const cleanText = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
const q = (code, path) => `lobbies/${code}${path ? '/' + path : ''}`;
const LAST = 'orderBy=%22%24key%22&limitToLast=60';
const toList = (o) => (o ? Object.keys(o).sort().map((id) => ({ id, ...o[id] })) : []);

/* ---------- dealing a round (pure, runs on the host's phone) ---------- */
const shuffleArr = (arr, rand) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
// players = [{ uid, name }]; settings = { count, hints, mins, seeCat, seeMates, cats: { id: true } }
export const dealRound = ({ players, settings, categories, seen = new Set(), rand = Math.random }) => {
  const pool = [];
  categories.forEach((c) => { if (settings.cats && settings.cats[c.id]) c.words.forEach((x) => pool.push({ word: x.w, hints: x.h, category: c.name })); });
  if (!pool.length || players.length === 0) return null;
  let fresh = pool.filter((x) => !seen.has(x.word));
  if (!fresh.length) { seen.clear(); fresh = pool; }
  const pick = fresh[Math.floor(rand() * fresh.length)];
  seen.add(pick.word);
  const count = Math.max(1, Math.min(settings.count || 1, players.length));
  const impSet = new Set(shuffleArr(players, rand).slice(0, count).map((p) => p.uid));
  const impNames = players.filter((p) => impSet.has(p.uid)).map((p) => p.name);
  const privates = {};
  players.forEach((p) => {
    const isImp = impSet.has(p.uid);
    privates[p.uid] = isImp
      ? { impostor: true, category: settings.seeCat ? pick.category : null,
          hints: shuffleArr(pick.hints, rand).slice(0, Math.min(settings.hints || 0, pick.hints.length)),
          mates: settings.seeMates ? impNames.filter((n) => n !== p.name) : [] }
      : { impostor: false, word: pick.word, category: pick.category, hints: [], mates: [] };
  });
  return {
    privates,
    info: { first: players[Math.floor(rand() * players.length)].name, clockwise: rand() < 0.5, mins: settings.mins || 3, extra: 0 },
    result: { word: pick.word, category: pick.category, impostors: impNames, impostorUids: players.filter((p) => impSet.has(p.uid)).map((p) => p.uid) },
  };
};

export function createLobbyApi({ config, storage, fetchFn, now = () => Date.now() }) {
  const f = fetchFn || ((...a) => fetch(...a));
  const configured = !!(config && config.apiKey && config.databaseURL);
  const base = configured ? String(config.databaseURL).replace(/\/+$/, '') : '';
  let auth = null;
  let authP = null;
  let offset = 0;   // server clock minus phone clock (ms)

  const jfetch = async (url, opts) => {
    let res;
    try { res = await f(url, opts); } catch (e) { throw new Error('No internet connection'); }
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const raw = data && data.error;
      const err = new Error(String((raw && (raw.message || raw)) || res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  };
  const saveAuth = () => Promise.resolve(storage.setItem(AUTH_KEY, JSON.stringify(auth))).catch(() => {});
  const signUp = async () => {
    const d = await jfetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${config.apiKey}`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
    auth = { uid: d.localId, idToken: d.idToken, refreshToken: d.refreshToken, exp: now() + (Number(d.expiresIn) || 3600) * 1000 };
    await saveAuth();
  };
  const refresh = async () => {
    const d = await jfetch(`https://securetoken.googleapis.com/v1/token?key=${config.apiKey}`,
      { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(auth.refreshToken)}` });
    auth = { uid: d.user_id, idToken: d.id_token, refreshToken: d.refresh_token, exp: now() + (Number(d.expires_in) || 3600) * 1000 };
    await saveAuth();
  };
  const ensureAuth = async () => {
    if (!auth) { try { const raw = await storage.getItem(AUTH_KEY); if (raw) auth = JSON.parse(raw); } catch (e) {} }
    if (!auth) return signUp();
    if (auth.exp - now() < 120000) {
      try { await refresh(); } catch (e) { if (e.status === 400) { auth = null; await signUp(); } else throw e; }
    }
    return undefined;
  };
  const token = async () => {
    if (!authP) authP = ensureAuth().finally(() => { authP = null; });
    await authP;
    return auth.idToken;
  };
  const me = async () => { await token(); return auth.uid; };

  const call = async (method, path, body, query, retried = false) => {
    const t = await token();
    const url = `${base}/${path}.json?auth=${encodeURIComponent(t)}${query ? '&' + query : ''}`;
    try {
      return await jfetch(url, { method, headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined, body: body !== undefined ? JSON.stringify(body) : undefined });
    } catch (e) {
      if ((e.status === 401 || e.status === 403) && /expired|invalid/i.test(e.message) && !retried) { auth.exp = 0; return call(method, path, body, query, true); }
      if (e.status === 401 || e.status === 403) { const d = new Error('Not allowed — the database rules are not set up correctly'); d.denied = true; throw d; }
      throw e;
    }
  };
  const get = (p, query) => call('GET', p, undefined, query);
  const put = (p, b) => call('PUT', p, b);
  const patch = (p, b) => call('PATCH', p, b);
  const post = (p, b) => call('POST', p, b);
  const del = (p) => call('DELETE', p);

  const idpUrl = () => `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${config.apiKey}`;
  const serverNow = () => now() + offset;
  const heartbeat = async (code) => {   // also measures the server clock, used for the shared timer
    const my = await me();
    const t0 = now();
    const v = await put(q(code, `players/${my}/seen`), SV);
    if (typeof v === 'number') offset = v - Math.round((t0 + now()) / 2);
    return v;
  };

  const ensureProfile = async (name) => {
    const my = await me();
    const cur = await get(`profiles/${my}`).catch(() => null);
    const n = cleanName(name);
    if (!cur) { const fresh = { name: n, rating: 0, games: 0, wins: 0, coins: WELCOME_COINS }; await put(`profiles/${my}`, fresh).catch(() => {}); return fresh; }
    if (n && cur.name !== n) await patch(`profiles/${my}`, { name: n }).catch(() => {});
    return { ...cur, name: n || cur.name };
  };
  const playerRecord = async (name) => {
    const prof = await ensureProfile(name);
    const av = prof.avatar && prof.avatar.h ? { h: cleanId(prof.avatar.h), o: cleanId(prof.avatar.o), ...(prof.avatar.g ? { g: cleanId(prof.avatar.g) } : {}) } : null;
    return { name: cleanName(name), rating: prof.rating || 0, games: prof.games || 0, ...(av ? { av } : {}), joinedAt: SV, seen: SV };
  };

  return {
    configured, me, serverNow, heartbeat, ensureProfile,
    async account() {
      await token();
      return { uid: auth.uid, linked: !!auth.linked, email: auth.email || null, name: auth.name || null };
    },
    // Link the phone's anonymous profile to a Google account (the rating then follows the player to any phone).
    // If that Google account already has a profile (e.g. on an older phone), sign in to it instead.
    async googleSignIn(googleIdToken) {
      await token();
      const send = (link) => jfetch(idpUrl(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        postBody: `id_token=${encodeURIComponent(googleIdToken)}&providerId=google.com`, requestUri: 'http://localhost', returnIdpCredential: true, returnSecureToken: true,
        ...(link ? { idToken: auth.idToken } : {}),
      }) });
      const taken = (m) => /FEDERATED_USER_ID_ALREADY_LINKED|CREDENTIAL_ALREADY_IN_USE|EMAIL_EXISTS/.test(String(m || ''));
      let d;
      try { d = await send(true); } catch (e) { if (!taken(e.message)) throw e; d = { errorMessage: e.message }; }
      if (d.errorMessage && taken(d.errorMessage)) d = await send(false);
      if (!d.idToken) throw new Error(d.errorMessage || 'Google sign-in failed');
      auth = { uid: d.localId, idToken: d.idToken, refreshToken: d.refreshToken, exp: now() + (Number(d.expiresIn) || 3600) * 1000, linked: true, email: d.email || null, name: d.displayName || null };
      await saveAuth();
      return { uid: auth.uid, email: auth.email, name: auth.name, isNewUser: !!d.isNewUser };
    },
    // back to a fresh guest identity on this phone
    async signOut() { auth = null; await Promise.resolve(storage.removeItem ? storage.removeItem(AUTH_KEY) : storage.setItem(AUTH_KEY, '')).catch(() => {}); },
    // Google Play requires an in-app way to delete the account and its data
    async deleteAccount() {
      const my = await me();
      await del(`profiles/${my}`).catch(() => {});
      await jfetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${config.apiKey}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken: auth.idToken }) });
      auth = null;
      await Promise.resolve(storage.removeItem ? storage.removeItem(AUTH_KEY) : storage.setItem(AUTH_KEY, '')).catch(() => {});
    },
    async profile() { const my = await me(); return (await get(`profiles/${my}`)) || null; },
    // ---- wardrobe & shop. Everything lives in my own profile: coins, owned items { id: true }, the look I wear { h: face, o: outfit, g: headgear }
    async wardrobe() {
      const my = await me();
      const p = (await get(`profiles/${my}`)) || null;
      if (!p) return { coins: WELCOME_COINS, owned: {}, avatar: null };
      if (p.coins === undefined) { await patch(`profiles/${my}`, { coins: WELCOME_COINS }).catch(() => {}); p.coins = WELCOME_COINS; }   // welcome gift for older profiles
      return { coins: p.coins, owned: p.owned || {}, avatar: p.avatar || null };
    },
    async buyItem(id, price) {
      const my = await me();
      const iid = cleanId(id);
      const p = (await get(`profiles/${my}`)) || {};
      const coins = p.coins === undefined ? WELCOME_COINS : p.coins;
      if ((p.owned || {})[iid]) return { coins, owned: p.owned };
      if (coins < price) throw new Error('Not enough coins');
      const owned = { ...(p.owned || {}), [iid]: true };
      await patch(`profiles/${my}`, { coins: coins - price, owned });
      return { coins: coins - price, owned };
    },
    async equip(head, outfit, code, gear) {
      const my = await me();
      const avatar = { h: cleanId(head), o: cleanId(outfit), g: cleanId(gear) || 'none' };
      await patch(`profiles/${my}`, { avatar });
      if (code) await patch(q(code, `players/${my}`), { av: avatar }).catch(() => {});
      return avatar;
    },
    async leaderboard(limit = 10) {
      const o = await get('profiles', `orderBy=%22rating%22&limitToLast=${Math.max(1, Math.min(1000, limit | 0))}`);
      return o ? Object.keys(o).map((uid) => ({ uid, ...o[uid] })).sort((a, b) => (b.rating || 0) - (a.rating || 0)) : [];
    },
    // each phone adds its OWN points once per finished round
    async award(code, round, entry) {
      const my = await me();
      const key = `${code}:${round}`;
      const p = (await get(`profiles/${my}`)) || { name: '', rating: 0, games: 0, wins: 0 };
      if (p.lastKey === key) return p.rating || 0;
      const base = p.coins === undefined ? WELCOME_COINS : p.coins;
      const next = { ...p, rating: (p.rating || 0) + (entry.pts || 0), games: (p.games || 0) + 1, wins: (p.wins || 0) + (entry.won ? 1 : 0), coins: base + COINS_PER_GAME + (entry.won ? COINS_PER_WIN : 0), lastKey: key };
      await put(`profiles/${my}`, next);
      await patch(q(code, `players/${my}`), { rating: next.rating, games: next.games }).catch(() => {});
      return next.rating;
    },
    async createLobby(name, settings, game = 'impostor') {
      const my = await me();
      for (let i = 0; i < 6; i++) {
        const code = makeCode();
        const exists = await get(q(code, 'meta'));
        if (exists) continue;
        await put(q(code, 'meta'), { hostUid: my, state: 'lobby', game: game === 'werewolf' ? 'werewolf' : 'impostor', round: 0, settings, createdAt: SV });
        await put(q(code, `players/${my}`), await playerRecord(name));
        await heartbeat(code).catch(() => {});
        return code;
      }
      throw new Error('Could not create a lobby, try again');
    },
    async joinLobby(rawCode, name) {
      const code = cleanCode(rawCode);
      if (code.length !== 5) throw new Error('Enter the 5-character lobby code');
      const my = await me();
      const meta = await get(q(code, 'meta'));
      if (!meta) throw new Error('No lobby with that code');
      if (meta.kicked && meta.kicked[my]) throw new Error('You were removed from this lobby');
      await put(q(code, `players/${my}`), await playerRecord(name));
      const players = (await get(q(code, 'players'))) || {};
      if (Object.keys(players).length > MAX_PLAYERS) {
        await del(q(code, `players/${my}`));
        throw new Error(`This lobby is full (${MAX_PLAYERS} players)`);
      }
      await heartbeat(code).catch(() => {});
      return { code, meta };
    },
    async setVersion(code, ver) { const my = await me(); return patch(q(code, `players/${my}`), { ver: Number(ver) || 0 }); },   // which app update this phone runs (shown in the lobby)
    async leave(code, isHost) {
      const my = await me();
      if (isHost) return del(q(code, ''));   // the host leaving closes the lobby for everybody
      return del(q(code, `players/${my}`));
    },
    async snapshot(code) {
      const my = await me();
      const [meta, players, mine] = await Promise.all([
        get(q(code, 'meta')),
        get(q(code, 'players')).catch((e) => { if (e.denied) return null; throw e; }),
        get(q(code, `private/${my}`)).catch((e) => { if (e.denied) return null; throw e; }),
      ]);
      const list = players ? Object.keys(players).map((uid) => ({ uid, ...players[uid] })).sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0)) : [];
      let ww = null; let prompt = null;
      if (meta && meta.game === 'werewolf' && meta.state !== 'lobby') {   // Werewolf: the public game state + my own night prompt
        [ww, prompt] = await Promise.all([
          get(q(code, 'ww')).catch((e) => { if (e.denied) return null; throw e; }),
          get(q(code, `prompts/${my}`)).catch((e) => { if (e.denied) return null; throw e; }),
        ]);
      }
      return { meta, players: list, mine, me: my, ww, prompt };
    },
    setSettings: (code, settings) => put(q(code, 'meta/settings'), settings),
    // host: write every player's secret card, then open the round
    async startRound(code, deal, round) {
      const writes = {};
      Object.keys(deal.privates).forEach((uid) => { writes[uid] = { ...deal.privates[uid], round }; });
      await put(q(code, 'private'), writes);
      await put(q(code, 'hostSecret'), { round, result: deal.result });
      await patch(q(code, 'meta'), { state: 'playing', round, info: { ...deal.info, startedAt: SV }, result: null });
    },
    async addMinute(code, extra) { return put(q(code, 'meta/info/extra'), extra); },
    // winner: 'town' (the impostors were caught) or 'impostors' (they got away)
    async reveal(code, winner) {
      const secret = await get(q(code, 'hostSecret'));
      if (!secret) throw new Error('The round data is missing — start a new round');
      const playersObj = (await get(q(code, 'players'))) || {};
      const imp = new Set(secret.result.impostorUids || []);
      const gains = {};
      Object.keys(playersObj).forEach((uid) => {
        const won = winner === 'impostors' ? imp.has(uid) : !imp.has(uid);
        gains[uid] = { won, pts: won ? (winner === 'impostors' ? GAIN_IMPOSTOR : GAIN_TOWN) : 0 };
      });
      return patch(q(code, ''), { 'meta/state': 'revealed', 'meta/result': { ...secret.result, winner: winner === 'impostors' ? 'impostors' : 'town', gains } });
    },
    backToLobby: (code) => patch(q(code, ''), { 'meta/state': 'lobby', 'meta/result': null, private: null, hostSecret: null, ww: null, prompts: null, actions: null, votes: null, trial: null, teamchat: null, graveyard: null, notes: null }),
    // ---- online Werewolf. The host's phone runs the game and publishes what each player may see.
    // d = { roleDefs, cards: {uid: card}, prompts: {uid: prompt}, pub, state }
    async wwBegin(code, round, d) {
      const cards = {};
      Object.keys(d.cards).forEach((uid) => { cards[uid] = { ...d.cards[uid], round }; });
      return patch(q(code, ''), {
        private: cards, prompts: d.prompts || null, ww: { ...d.pub, roleDefs: d.roleDefs }, hostSecret: { round, state: d.state },
        actions: null, votes: null, trial: null, teamchat: null, graveyard: null, notes: null,
        'meta/state': 'playing', 'meta/round': round, 'meta/result': null, 'meta/info': null,
      });
    },
    wwPublish: (code, paths) => patch(q(code, ''), paths),            // multi-path update (host only)
    wwHostState: (code) => get(q(code, 'hostSecret/state')),
    wwSubmissions: (code, kind, n) => get(q(code, `${kind}/${n}`)),     // host: 'actions' or 'votes'
    async wwFinish(code, over, roles) {
      return patch(q(code, ''), { 'meta/state': 'revealed', 'meta/result': { ww: true, kind: over.kind, text: over.text, gains: over.gains, roles }, prompts: null });
    },
    async submitAction(code, night, picks, second) { const my = await me(); return put(q(code, `actions/${night}/${my}`), { picks: (picks || []).slice(0, 4), ...(second ? { second: second.slice(0, 2) } : {}), ts: SV }); },
    async submitTrialVote(code, day, v) { const my = await me(); return put(q(code, `trial/${day}/${my}`), { v: v === 'lynch' ? 'lynch' : 'spare', ts: SV }); },
    async submitVote(code, day, target) { const my = await me(); return put(q(code, `votes/${day}/${my}`), { target: String(target || 'skip'), ts: SV }); },
    // my notes ("will"): other players can read it only after I die
    async saveNote(code, text) { const my = await me(); return put(q(code, `notes/${my}`), { text: String(text || '').slice(0, 1000), ts: SV }); },
    async getNote(code, uid) { try { return await get(q(code, `notes/${uid}`)); } catch (e) { if (e.denied) return null; throw e; } },
    async sendGroup(code, kind, key, name, text) {   // kind: 'teamchat' (key = role id) | 'graveyard'
      const my = await me();
      const t = cleanText(text);
      if (!t) return null;
      return post(q(code, kind === 'teamchat' ? `teamchat/${key}` : 'graveyard'), { uid: my, name: cleanName(name), text: t, ts: SV });
    },
    async getGroup(code, kind, key) {
      try { return toList(await get(q(code, kind === 'teamchat' ? `teamchat/${key}` : 'graveyard'), LAST)); } catch (e) { if (e.denied) return []; throw e; }
    },
    async kick(code, uid) {
      await patch(q(code, ''), { [`meta/kicked/${uid}`]: true, [`players/${uid}`]: null, [`private/${uid}`]: null });
    },
    async sendChat(code, name, text) {
      const my = await me();
      const t = cleanText(text);
      if (!t) return null;
      return post(q(code, 'chat'), { uid: my, name: cleanName(name), text: t, ts: SV });
    },
    async getChat(code) { return toList(await get(q(code, 'chat'), LAST)); },
    async sendWhisper(code, toUid, fromName, text) {
      const my = await me();
      const t = cleanText(text);
      if (!t) return null;
      const msg = { from: my, to: toUid, name: cleanName(fromName), text: t, ts: SV };
      const r = await post(q(code, `inbox/${my}`), msg);          // my own copy first, it gives the shared message id
      await put(q(code, `inbox/${toUid}/${r.name}`), msg);
      return r;
    },
    async getInbox(code) { const my = await me(); return toList(await get(q(code, `inbox/${my}`), LAST)); },
    async report(code, target, text, reason) {
      const my = await me();
      const rec = { by: my, target: target.uid, targetName: target.name, text: cleanText(text), reason: String(reason || '').slice(0, 60), code, ts: SV };
      await post(q(code, 'reports'), rec).catch(() => {});
      await post('reportsAll', rec);   // kept for the app owner, even after the lobby is deleted
    },
  };
}
