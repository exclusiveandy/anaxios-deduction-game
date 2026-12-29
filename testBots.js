// Test mode: a private practice lobby on an in-memory database, filled with computer players ("bots").
// The bots are normal lobby clients (they use createLobbyApi like a real phone), so the real lobby screens and the
// real host logic run unchanged. Nothing is sent to Firebase.
import { createLobbyApi } from './lobbyApi';
import { createMemFirebase } from './memFirebase';
import { HEADS, OUTFITS } from './characters';

export const BOT_NAMES = ['Ana', 'Andy', 'Edwin', 'Mika', 'Leo', 'Sara', 'Ben', 'Cleo', 'Dan', 'Eve', 'Finn', 'Gia', 'Hugo', 'Iris', 'Jack'];
const PHRASES = ['I think it is %n', 'Who was out last night?', 'I am just a villager, trust me', 'Be quiet %n, you are suspicious', 'Anyone have info?', 'Let us vote %n', 'It was not me!', 'Hmm, %n is acting strange', 'I saw nothing', 'We should stay calm'];
const WHISPERS = ['psst, can I trust you?', 'I think %n is a villain', 'Vote with me today', 'Check your notes', 'Who is your suspect?'];
const mem = () => { const m = {}; return { getItem: async (k) => (k in m ? m[k] : null), setItem: async (k, v) => { m[k] = v; }, removeItem: async (k) => { delete m[k]; } }; };
const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (a) => { const r = a.slice(); for (let i = r.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [r[i], r[j]] = [r[j], r[i]]; } return r; };

// players = total players including you. settings = the lobby settings (counts, timers ...)
export async function createTestSession({ players, settings, myName = 'You' }) {
  const server = createMemFirebase();
  const mk = () => createLobbyApi({ config: { apiKey: 'test', databaseURL: 'http://test.local' }, storage: mem(), fetchFn: server.fetch });
  const hostApi = mk();
  const code = await hostApi.createLobby(myName, settings, 'werewolf');
  const hostUid = await hostApi.me();
  const bots = [];
  const names = shuffle(BOT_NAMES);
  for (let i = 0; i < Math.max(0, players - 1); i++) {
    const api = mk();
    const name = names[i % names.length];
    await api.joinLobby(code, name);
    const uid = await api.me();
    try { await api.equip(rnd(HEADS).id, rnd(OUTFITS).id, code); } catch (e) {}
    bots.push({ api, uid, name, done: {} });
  }
  return { code, hostApi, hostUid, bots, myName, server };
}

// the bots' brain. opts: { chat, whisper, voteMe, verdict: 'random' | 'lynch' | 'spare' }. Returns a stop() function.
export function runBots(session, opts, onLobbyGone) {
  let stop = false; let busy = false; let timer = null;
  const { code, bots, hostUid } = session;
  const choose = (b, p) => {
    if (!p) return ['none'];
    if (p.selfOnly) return Math.random() < 0.6 ? ['self'] : ['none'];
    if (p.ignite && Math.random() < 0.5) return ['self'];   // Arsonist lights the fire
    const t = shuffle((p.targets || []).filter((x) => x !== b.uid));
    return t.slice(0, p.need || 1);
  };
  const nameOf = (ww, snap, uid) => { const p = (snap.players || []).find((x) => x.uid === uid); return p ? p.name : 'someone'; };
  const tick = async (b) => {
    const snap = await b.api.snapshot(code);
    if (!snap || !snap.meta) return 'gone';
    b.api.heartbeat(code).catch(() => {});
    const ww = snap.ww;
    if (snap.meta.state !== 'playing' || !ww) return null;
    const alive = Object.keys(ww.alive || {});
    const imAlive = !!(ww.alive && ww.alive[b.uid]);
    const p = snap.prompt;
    if ((ww.phase === 'night' || ww.phase === 'revenge') && p) {
      const live = ww.phase === 'night' ? p.night === ww.day : String(p.night).startsWith('rev');
      const key = `a${p.night}`;
      if (live && !b.done[key] && Math.random() < 0.5) { b.done[key] = 1; await b.api.submitAction(code, p.night, choose(b, p), p.second ? choose(b, p.second) : undefined); }
    } else if (ww.phase === 'vote' && imAlive) {
      const key = `v${ww.day}`;
      if (!b.done[key] && Math.random() < 0.4) {
        b.done[key] = 1;
        const others = alive.filter((x) => x !== b.uid);
        let target = others.length && Math.random() > 0.1 ? rnd(others) : 'skip';
        if (opts.voteMe && alive.includes(hostUid)) target = hostUid;
        await b.api.submitVote(code, ww.day, target);
      }
    } else if (ww.phase === 'trial' && imAlive && ww.trial && ww.trial.target !== b.uid) {
      const key = `t${ww.day}`;
      if (!b.done[key] && Math.random() < 0.4) {
        b.done[key] = 1;
        const v = opts.verdict === 'lynch' || opts.verdict === 'spare' ? opts.verdict : (Math.random() < 0.5 ? 'lynch' : 'spare');
        await b.api.submitTrialVote(code, ww.day, v);
      }
    }
    if (ww.chatOpen && imAlive && ww.phase !== 'over') {
      const other = rnd(snap.players.filter((x) => x.uid !== b.uid)) || { name: 'someone' };
      if (opts.chat && Math.random() < 0.05) await b.api.sendChat(code, b.name, rnd(PHRASES).replace('%n', other.name));
      if (opts.whisper && Math.random() < 0.03) await b.api.sendWhisper(code, hostUid, b.name, rnd(WHISPERS).replace('%n', other.name));
    }
    return null;
  };
  const loop = async () => {
    if (stop || busy) return;
    busy = true;
    try {
      const res = await Promise.all(bots.map((b) => tick(b).catch(() => null)));
      if (res.length && res.every((r) => r === 'gone')) { stop = true; if (onLobbyGone) onLobbyGone(); }
    } catch (e) {}
    busy = false;
    if (!stop) timer = setTimeout(loop, 1200);
  };
  loop();
  return () => { stop = true; clearTimeout(timer); };
}
