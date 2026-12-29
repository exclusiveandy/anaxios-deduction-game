// Online Werewolf (Lobby Mode): the rules of one game, run on the HOST's phone.
// Pure functions only (no React, no network). `E` carries the engine that already powers the moderator mode:
//   E = { buildNightSteps, resolveNight, computeResult, villagerRole }
// Game state `st` = { phase, day, endsAt, A (assignments), settings, silenced, revenge, after, lastVote, dawn, over }
//   phase: 'night' | 'discuss' | 'vote' | 'trial' | 'revenge' | 'result' | 'over'   ('trial' = the accused stands in the middle, everybody else says lynch / spare)
// Players never see `st`: the host publishes a public view (`publicView`), a private card per player and private prompts.

export const WW_SETTINGS = { nightSecs: 40, discussSecs: 150, voteSecs: 30, revealRoles: false, trial: true, trialSecs: 20 };
export const MIN_WW_PLAYERS = 4;
export const PACK_IDS = ['werewolf', 'wendigo', 'skinwalker'];   // wake up together and share one kill
const inPack = (r) => PACK_IDS.includes(r.id);

const ROLE_FIELDS = ['id', 'name', 'team', 'emoji', 'hasAction', 'order', 'targets', 'nightPrompt', 'desc', 'canTargetSame', 'ratingGain',
  'appearsAs', 'winOnVote', 'winOnTarget', 'uses', 'startNight', 'actsWhenDead', 'selfAction', 'targetDead', 'perHolder', 'onDeathKill', 'canIgnite', 'selfOnce', 'builtIn'];
export const roleToDef = (r) => { const o = {}; ROLE_FIELDS.forEach((k) => { if (r[k] !== undefined && r[k] !== null) o[k] = r[k]; }); return o; };
export const defToRole = (d, defaults) => ({ ...((defaults || []).find((x) => x.id === d.id) || {}), ...d, icon: null });

const shuffleArr = (arr, rand) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const pickRand = (arr, rand) => arr[Math.floor(rand() * arr.length)];

// ---- saving / restoring the host's state (so a restarted host phone can carry on)
export const serialize = (st) => JSON.stringify({
  ...st,
  A: st.A.map((a) => ({ uid: a.player.id, name: a.player.name, roleId: a.role.id, alive: !!a.alive, votedOut: !!a.votedOut, doomed: !!a.doomed, used: a.used || 0, won: !!a.won, target: a.target || null, doused: !!a.doused, selfHealed: !!a.selfHealed })),
});
export const deserialize = (str, roleMap) => {
  const st = JSON.parse(str);
  st.A = st.A.map((x) => ({ player: { id: x.uid, name: x.name }, role: roleMap[x.roleId], alive: x.alive, votedOut: x.votedOut, doomed: x.doomed, used: x.used, won: x.won, doused: !!x.doused, selfHealed: !!x.selfHealed, ...(x.target ? { target: x.target } : {}) }));
  return st;
};

// ---- starting
export const validateCounts = (n, counts, roles) => {
  const total = roles.reduce((a, r) => a + (counts[r.id] || 0), 0);
  if (n < MIN_WW_PLAYERS) return `You need at least ${MIN_WW_PLAYERS} players.`;
  if (total !== n) return `Roles (${total}) must match the number of players (${n}).`;
  const vill = roles.reduce((a, r) => a + (r.team === 'Villain' ? (counts[r.id] || 0) : 0), 0);
  const neut = roles.reduce((a, r) => a + (r.team === 'Neutral' ? (counts[r.id] || 0) : 0), 0);
  if (vill < 1) return 'Add at least one Villain role (for example Werewolf).';
  if (vill >= n - vill) return 'There are too many villains — they would win right away.';
  if (n - vill - neut < 1) return 'Add at least one Townie.';
  return null;
};

export const newGame = ({ players, counts, roles, settings, rand = Math.random }) => {
  const pool = [];
  roles.forEach((r) => { for (let i = 0; i < (counts[r.id] || 0); i++) pool.push(r); });
  if (pool.length !== players.length) throw new Error('Roles must match the number of players');
  const sh = shuffleArr(pool, rand);
  const A = players.map((p, i) => ({ player: { id: p.uid, name: p.name }, role: sh[i], alive: true }));
  A.forEach((a) => {   // an Executioner gets a random target (any other player)
    if (!a.role.winOnTarget) return;
    const others = A.filter((x) => x.player.id !== a.player.id);
    if (others.length) a.target = pickRand(others, rand).player.id;
  });
  return { phase: 'night', day: 1, endsAt: 0, A, settings: { ...WW_SETTINGS, ...(settings || {}) }, silenced: null, revenge: [], after: null, lastVote: null, dawn: '', over: null, log: [] };
};

// the public game log everybody can read: { k: 'n' (night result) | 'd' (day), n: number, t: text }
const logAdd = (st, k, n, t) => (t ? [...(st.log || []), { k, n, t }].slice(-120) : (st.log || []));

const find = (st, uid) => st.A.find((a) => a.player.id === uid);
const names = (st, ids) => ids.map((id) => (find(st, id) || { player: { name: '?' } }).player.name).join(', ');

// the secret card each player sees on their own phone
export const privateCards = (st) => {
  const out = {};
  st.A.forEach((a) => {
    const mates = a.role.team === 'Villain' ? st.A.filter((x) => x.player.id !== a.player.id && (inPack(a.role) ? inPack(x.role) : x.role.id === a.role.id)).map((x) => x.player.name) : [];
    const t = a.target ? find(st, a.target) : null;
    out[a.player.id] = { role: a.role.id, team: a.role.team, mates, target: t ? t.player.name : null, chatKey: inPack(a.role) ? 'pack' : a.role.team === 'Villain' ? a.role.id : null };
  });
  return out;
};

// ---- night
export const enterNight = (st, now) => ({ ...st, phase: 'night', endsAt: now + st.settings.nightSecs * 1000, silenced: null, revenge: [], after: null, lastVote: st.lastVote });

// what each player with a night power sees. Players whose power is unavailable (dead, used up, too early) get an identical-looking
// prompt over EVERYONE — whatever they choose is ignored — so nobody can tell who is gone.
// the Medium has no night choice online: the power is the Ghosts chat, open all game long
const nightSteps = (E, st) => E.buildNightSteps(st.A, st.day).filter((step) => step.role.id !== 'medium');

export const nightPrompts = (E, st) => {
  const steps = nightSteps(E, st);
  const prompts = {};
  const alive = st.A.filter((a) => a.alive);
  const build = (step, p) => {
    const real = new Set(step.holders.map((h) => h.id));
    const rid = step.role.id;
    const ghost = !real.has(p.id);
    const me = find(st, p.id);
    const list = ghost ? st.A
      : step.role.targetDead ? st.A.filter((a) => !a.alive)
      : alive.filter((a) => (step.role.canTargetSame !== false || (step.pack ? !inPack(a.role) : a.role.id !== rid))
        && !(step.role.selfOnce && a.player.id === p.id && me.selfHealed)   // Doctor: self-heal only once
        && !(step.role.canIgnite && a.doused));                              // Arsonist: already doused
    const doused = !ghost && step.role.canIgnite ? alive.filter((a) => a.doused).map((a) => a.player.id) : [];
    const usesLeft = step.role.uses > 0 ? Math.max(0, step.role.uses - (me.used || 0)) : null;
    return {
      night: st.day, roleId: me.role.id, ghost,
      text: step.role.nightPrompt || `${step.role.name}, wake up. Who do you choose?`,
      selfOnly: !!step.role.selfAction,
      need: Math.max(1, Math.min(step.role.perHolder ? 1 : (step.role.targets || 1), list.length)),
      targets: list.map((a) => a.player.id),
      usesLeft,
      ...(step.role.canIgnite && !ghost ? { ignite: doused.length > 0, doused } : {}),
      ...(step.role.selfOnce && !ghost ? { selfLeft: !me.selfHealed } : {}),
    };
  };
  // the Wendigo has a second power (kidnap): it goes inside the same prompt as `second`, because the whole pack is awake together
  steps.filter((step) => step.role.id !== 'wendigo' || step.pack).forEach((step) => { step.all.forEach((p) => { prompts[p.id] = build(step, p); }); });
  steps.filter((step) => step.role.id === 'wendigo' && !step.pack).forEach((step) => {
    step.all.forEach((p) => {
      const k = build(step, p);
      if (!prompts[p.id]) prompts[p.id] = { ...k, text: k.text, second: null };
      else prompts[p.id].second = { text: k.text, selfOnly: false, need: k.need, targets: k.targets, ghost: k.ghost };
    });
  });
  return prompts;
};

// players who must act before the night can end (real powers only; ghost prompts are never waited for)
export const nightActors = (E, st) => {
  const ids = [];
  nightSteps(E, st).forEach((step) => step.holders.forEach((h) => ids.push(h.id)));
  return ids;
};

const sanitize = (prompt, picks) => {
  const p = Array.isArray(picks) ? picks : [];
  if (!prompt || p[0] === 'none' || !p.length) return ['none'];
  if (prompt.selfOnly) return p[0] === 'self' ? ['self'] : ['none'];
  if (prompt.ignite && p[0] === 'self') return ['self'];   // the Arsonist lights the fire
  const ok = [...new Set(p.filter((x) => prompt.targets.includes(x)))].slice(0, prompt.need);
  return ok.length === prompt.need ? ok : ['none'];
};

// turns what every player submitted into the `actions` object that resolveNight understands
export const collectActions = (E, st, submitted, rand = Math.random) => {
  const prompts = nightPrompts(E, st);
  const actions = {};
  nightSteps(E, st).filter((s) => !s.ghost).forEach((step) => {
    const rid = step.role.id;
    const kidnap = rid === 'wendigo' && !step.pack;
    const mine = (h) => sanitize(kidnap ? (prompts[h.id] || {}).second : prompts[h.id], (submitted[h.id] || {})[kidnap ? 'second' : 'picks']);
    if (step.role.perHolder) { actions[rid] = step.holders.map((h) => mine(h)[0]); return; }   // n-th pick belongs to the n-th holder
    const count = new Map();
    step.holders.forEach((h) => { const k = JSON.stringify(mine(h)); count.set(k, (count.get(k) || 0) + 1); });
    const real = [...count.keys()].filter((k) => k !== '["none"]');
    const pool = real.length ? real : ['["none"]'];
    const best = Math.max(...pool.map((k) => count.get(k) || 0));
    actions[rid] = JSON.parse(pickRand(pool.filter((k) => (count.get(k) || 0) === best), rand));   // the group follows the most popular choice
  });
  return actions;
};

const needsRevenge = (a) => !!a && a.role.onDeathKill && (a.used || 0) < (a.role.uses || 1);

// ---- win check (same rules as the moderator mode)
export const checkWin = (E, st) => {
  const alive = st.A.filter((a) => a.alive);
  const villains = alive.filter((a) => a.role.team === 'Villain').length;
  const neutrals = alive.filter((a) => a.role.team === 'Neutral').length;
  const towns = alive.length - villains - neutrals;
  const kind = alive.length === 0 ? 'none' : villains === 0 ? (towns > 0 ? 'townie' : 'none') : villains >= towns + neutrals ? 'villain' : null;
  if (!kind) return null;
  const co = st.A.filter((a) => (a.role.winOnVote && a.votedOut && !a.alive) || (a.role.winOnTarget && a.won));
  const coNames = [...new Set(co.map((a) => a.role.name))];
  const text = kind === 'none' ? 'Nobody wins' : `${kind === 'townie' ? 'Townies win' : 'Villains win'}${coNames.length ? ` with ${coNames.join(' & ')}` : ''}! ${kind === 'townie' ? '' : ''}`;
  const pts = E.computeResult(st.A, kind);
  const gains = {};
  st.A.forEach((a) => { gains[a.player.id] = { pts: pts[a.player.id] || 0, won: pts[a.player.id] != null }; });
  const roles = {};
  st.A.forEach((a) => { roles[a.player.id] = a.role.id; });
  return { kind, text, gains, roles };
};

const goDay = (E, st, now) => {
  const w = checkWin(E, st);
  if (w) return { ...st, phase: 'over', over: w, endsAt: 0 };
  return { ...st, phase: 'discuss', endsAt: now + st.settings.discussSecs * 1000, revenge: [], after: null };
};
const goNight = (E, st, now) => {
  const w = checkWin(E, st);
  if (w) return { ...st, phase: 'over', over: w, endsAt: 0 };
  return enterNight({ ...st, day: st.day + 1 }, now);
};
const afterRevengeOrNext = (E, st, now, next) => {
  if (st.revenge.length) return { ...st, phase: 'revenge', after: next, endsAt: now + 30000 };
  return next === 'day' ? goDay(E, st, now) : goNight(E, st, now);
};

// Ends the night: resolves every power, returns the new state + what each player must be told
export const finishNight = (E, st, submitted, now, rand = Math.random) => {
  const actions = collectActions(E, st, submitted, rand);
  const steps = E.buildNightSteps(st.A, st.day);
  const roleBefore = new Map(st.A.map((a) => [a.player.id, a.role]));
  const teamBefore = new Map(st.A.map((a) => [a.player.id, a.role.appearsAs || a.role.team]));   // what the Seer sees (a Skinwalker looks like a Townie)
  const res = E.resolveNight(st.A, steps, actions, E.villagerRole);
  const notices = {};   // uid -> [text]
  const tell = (uid, text) => { (notices[uid] = notices[uid] || []).push(text); };

  // Seer / Hexer results, told privately at dawn
  steps.filter((s) => !s.ghost).forEach((step) => {
    const pick = (actions[step.role.id] || []).find((x) => x !== 'none' && x !== 'self');
    const t = pick ? find({ A: res.assignments }, pick) : null;
    if (!t) return;
    if (step.role.id === 'seer') {
      const team = teamBefore.get(pick);
      const label = team === 'Villain' ? 'a VILLAIN' : team === 'Neutral' ? 'NEUTRAL (not a villain)' : 'a TOWNIE';
      step.holders.forEach((h) => tell(h.id, `Night ${st.day}: 🔮 Your target ${t.player.name} is ${label}.`));
    }
    if (step.role.id === 'hexer') {
      const wasVamp = roleBefore.get(pick) && roleBefore.get(pick).id === 'vampire';
      step.holders.forEach((h) => tell(h.id, `Night ${st.day}: 🧪 Your target ${t.player.name} ${wasVamp ? 'was a Vampire — now a Villager!' : 'is not a Vampire — nothing happens.'}`));
    }
  });
  // Lookout: who visited the watched player; Arsonist: who was doused
  if (res.lookout) {
    steps.filter((s) => s.role.id === 'lookout' && !s.ghost).forEach((step) => step.holders.forEach((h) => {
      const alive = find({ A: res.assignments }, h.id);
      const seen = res.lookout.per[h.id];
      if (!alive || !alive.alive || !seen) return;
      tell(h.id, `Night ${st.day}: you watched ${find({ A: res.assignments }, res.lookout.target).player.name} — ${seen.length ? `visited by ${seen.join(', ')}` : 'nobody visited them'}.`);
    }));
  }
  steps.filter((s) => s.role.id === 'arsonist' && !s.ghost).forEach((step) => {
    const pick = (actions.arsonist || []).find((x) => x !== 'none');
    const doused = res.assignments.filter((a) => a.doused && a.alive).map((a) => a.player.name);
    step.holders.forEach((h) => {
      if (pick === 'self') tell(h.id, `Night ${st.day}: you lit the fire!`);
      else if (pick) tell(h.id, `Night ${st.day}: doused so far: ${doused.length ? doused.join(', ') : 'nobody'}.`);
    });
  });
  // everything else that happened to somebody tonight (healed, protected, transported, killed by ...)
  (res.notes || []).forEach((nt) => nt.ids.forEach((id) => tell(id, `Night ${st.day}: ${nt.text}`)));
  // role changes (bitten, cured, Executioner whose target died)
  res.assignments.forEach((a) => {
    const before = roleBefore.get(a.player.id);
    if (before && before.id !== a.role.id) tell(a.player.id, `Night ${st.day}: you are now a ${a.role.name}.`);
  });

  let next = { ...st, A: res.assignments };
  const msg = (res.deaths.length ? `${names(next, res.deaths)} ${res.deaths.length > 1 ? 'were' : 'was'} eliminated during the night.` : 'Nobody died last night.')
    + (res.revived.length ? ` ${names(next, res.revived)} returned from the dead!` : '');
  next.dawn = msg;
  // Police silences, Wendigo kidnaps: the player cannot talk during the next day
  const sil = {};
  [['police', 'police'], ['wendigo', 'wendigo']].forEach(([roleId, by]) => {
    const sStep = steps.find((s) => s.role.id === roleId && !s.pack && !s.ghost);
    const pick = sStep && actions[roleId] && actions[roleId][0] && actions[roleId][0] !== 'none' ? actions[roleId][0] : null;
    if (pick && next.A.some((a) => a.player.id === pick && a.alive)) sil[pick] = sil[pick] || by;
  });
  next.silenced = Object.keys(sil).length ? sil : null;
  Object.keys(sil).forEach((id) => {
    if (sil[id] === 'wendigo') next.dawn += ` ${find(next, id).player.name} was kidnapped and cannot talk today.`;
    tell(id, `Night ${st.day}: ${sil[id] === 'wendigo' ? '🤐 You were kidnapped — you cannot talk today.' : '🤐 The Police silenced you — you cannot talk today.'}`);
  });
  next.log = logAdd(next, 'n', st.day, next.dawn);
  next.revenge = res.deaths.map((id) => find(next, id)).filter(needsRevenge).map((a) => a.player.id);
  const out = afterRevengeOrNext(E, next, now, 'day');
  return { st: out, notices, deaths: res.deaths, revived: res.revived, events: res.events };
};

// ---- Avenger's revenge
export const revengeTargets = (st) => {
  const av = find(st, st.revenge[0]);
  if (!av) return [];
  return st.A.filter((a) => a.alive && a.player.id !== av.player.id && (av.role.canTargetSame !== false || a.role.id !== av.role.id)).map((a) => a.player.id);
};
export const doRevenge = (E, st, pick, now) => {
  const A = st.A.map((a) => ({ ...a }));
  const byId = (id) => A.find((a) => a.player.id === id);
  const av = byId(st.revenge[0]);
  const queue = st.revenge.slice(1);
  av.used = (av.used || 0) + 1;
  const allowed = revengeTargets(st);
  const t = pick && allowed.includes(pick) ? byId(pick) : null;
  let msg = '';
  if (t && t.alive) {
    t.alive = false; t.votedOut = false;
    msg = st.settings.revealRoles ? `${av.player.name} (${av.role.name}) took down ${t.player.name}.` : `${av.player.name} took ${t.player.name} down with them.`;
    A.forEach((a) => { if (a.alive && a.role.winOnTarget && !a.won && a.target === t.player.id) { a.role = E.villagerRole; msg += ` ${a.player.name} is now a Villager.`; } });
    if (needsRevenge(t)) queue.push(t.player.id);
  }
  const next = { ...st, A, revenge: queue, log: msg ? logAdd(st, st.after === 'day' ? 'n' : 'd', st.day, msg) : st.log, dawn: st.after === 'day' ? `${st.dawn} ${msg}`.trim() : st.dawn, lastVote: st.after === 'night' && st.lastVote ? { ...st.lastVote, text: `${st.lastVote.text} ${msg}`.trim() } : st.lastVote };
  return afterRevengeOrNext(E, next, now, st.after);
};

// ---- day
export const startVote = (st, now) => ({ ...st, phase: 'vote', endsAt: now + st.settings.voteSecs * 1000 });

// votes = { voterUid: targetUid | 'skip' }. The Mayor's vote counts double. Ties: nobody is voted out.
export const tallyVotes = (E, st, votes, now) => {
  const tally = {};
  st.A.filter((a) => a.alive).forEach((voter) => {
    const t = votes[voter.player.id];
    if (!t || t === 'skip') return;
    const target = find(st, t);
    if (!target || !target.alive) return;
    tally[t] = (tally[t] || 0) + (voter.role.id === 'mayor' ? 2 : 1);
  });
  const ranked = Object.keys(tally).sort((x, y) => tally[y] - tally[x]);
  const outId = ranked.length && (ranked.length === 1 || tally[ranked[0]] > tally[ranked[1]]) ? ranked[0] : null;
  if (!outId) { const text = ranked.length ? 'It was a tie — nobody was voted out.' : 'Nobody was voted out.'; return { ...st, log: logAdd(st, 'd', st.day, text), lastVote: { tally, out: null, text }, revenge: [], phase: 'result', endsAt: now + 9000 }; }
  // final verdict: the accused stands in the middle and the others decide (needs at least 2 other living players)
  const voters = st.A.filter((a) => a.alive && a.player.id !== outId).length;
  if (st.settings.trial !== false && voters >= 2) {
    const o = find(st, outId);
    return { ...st, log: logAdd(st, 'd', st.day, `${o.player.name} got the most votes and stands trial.`), phase: 'trial', trial: { target: outId }, lastVote: { tally, out: null, trial: outId, text: `${o.player.name} stands trial — lynch or spare?` }, revenge: [], endsAt: now + (st.settings.trialSecs || 20) * 1000 };
  }
  return applyLynch(E, st, outId, tally, now);
};

// the accused is voted out for real (no trial, or the village said "lynch")
const applyLynch = (E, st, outId, tally, now, extra = '') => {
  const A = st.A.map((a) => ({ ...a }));
  const o = A.find((a) => a.player.id === outId);
  let text = `${o.player.name} was voted out.${extra}`;
  if (st.settings.revealRoles) {   // role names only when the host switched "show a dead player's role" on
    if (o.role.winOnVote) text += ` 🃏 ${o.role.name} — the game continues!`;
    A.forEach((a) => { if (a.role.winOnTarget && a.alive && a.target === outId) text += ` ${a.player.name} (${a.role.name}) got their target!`; });
  }
  A.forEach((a) => {
    if (a.player.id === outId) { a.alive = false; a.votedOut = true; }
    else if (a.role.winOnTarget && a.alive && a.target === outId) a.won = true;
  });
  const next = { ...st, A, trial: null, log: logAdd(st, 'd', st.day, text), lastVote: { tally, out: outId, text }, revenge: [] };
  if (needsRevenge(find(next, outId))) next.revenge = [outId];
  if (next.revenge.length) return { ...next, phase: 'revenge', after: 'night', endsAt: now + 30000 };
  const w = checkWin(E, next);
  if (w) return { ...next, phase: 'over', over: w, endsAt: 0 };
  return { ...next, phase: 'result', endsAt: now + 9000 };
};

// verdicts = { voterUid: 'lynch' | 'spare' }. Only living players other than the accused count. A tie spares the accused.
export const finishTrial = (E, st, verdicts, now) => {
  const target = st.trial && st.trial.target;
  const tally = (st.lastVote && st.lastVote.tally) || {};
  let lynch = 0; let spare = 0;
  st.A.filter((a) => a.alive && a.player.id !== target).forEach((a) => {
    const v = verdicts[a.player.id];
    if (v === 'lynch') lynch++; else if (v === 'spare') spare++;
  });
  const o = find(st, target);
  if (o && o.alive && lynch > spare) return applyLynch(E, st, target, tally, now, ` (${lynch} lynch, ${spare} spare)`);
  const name = o ? o.player.name : 'The accused';
  const sparedText = `${name} was spared by the village (${lynch} lynch, ${spare} spare).`;
  return { ...st, trial: null, log: logAdd(st, 'd', st.day, sparedText), lastVote: { tally, out: null, spared: target, verdict: { lynch, spare }, text: sparedText }, revenge: [], phase: 'result', endsAt: now + 9000 };
};
export const nextAfterResult = (E, st, now) => goNight(E, st, now);

// ---- what everybody may see
export const publicView = (st, now) => {
  const alive = {}; const dead = {}; const roles = {};
  st.A.forEach((a) => {
    if (a.alive) alive[a.player.id] = true;
    else { dead[a.player.id] = { day: st.day }; if (st.settings.revealRoles) roles[a.player.id] = a.role.id; }
  });
  if (st.over) st.A.forEach((a) => { roles[a.player.id] = a.role.id; });
  return {
    phase: st.phase, day: st.day, endsAt: st.endsAt || 0,
    chatOpen: st.phase === 'discuss' || st.phase === 'vote' || st.phase === 'trial' || st.phase === 'result' || st.phase === 'over',
    silenced: st.silenced || null,
    alive, dead, roles,
    trial: st.phase === 'trial' && st.trial ? { target: st.trial.target } : null,
    dawn: st.dawn || '', lastVote: st.lastVote || null, revenge: st.revenge || [], log: st.log || [],
    over: st.over ? { kind: st.over.kind, text: st.over.text, gains: st.over.gains } : null,
    revealRoles: !!st.settings.revealRoles,
  };
};
