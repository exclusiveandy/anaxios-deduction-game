import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, FlatList, Image, ImageBackground, Modal, Switch, KeyboardAvoidingView, useWindowDimensions,
  StyleSheet, SafeAreaView, ScrollView, Alert, Platform, AppState, Animated, Easing, Pressable, Share, StatusBar as RNStatusBar, BackHandler, ToastAndroid, PanResponder,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { useKeepAwake } from 'expo-keep-awake';
import { createAudioPlayer, setAudioModeAsync } from 'expo-audio';
import * as ExpoAudio from 'expo-audio';   // recording (Reverse game)
import { File, Directory, Paths } from 'expo-file-system';   // recording library (Reverse game)
import * as Sharing from 'expo-sharing';   // share a recording (Reverse game)
// reverses + plays the recordings (Reverse game). Not available in the web version, so it is only loaded on phones.
let WebView = null;
if (Platform.OS !== 'web') { try { WebView = require('react-native-webview').WebView; } catch (e) { WebView = null; } }
import { IMPOSTOR_CATEGORIES } from './impostorWords';
import { createLobbyApi, dealRound, cleanCode, cleanName, MAX_PLAYERS, COINS_PER_GAME as COIN_GAME, COINS_PER_WIN as COIN_WIN } from './lobbyApi';
import { HEADS, OUTFITS, GEARS, lookOf, isOwned, usingArt } from './characters';
import { createTestSession, runBots } from './testBots';
import * as WW from './wwOnline';
import { FIREBASE } from './firebaseConfig';
import { REVERSE_CATEGORIES, REVERSE_LEVELS, reverseWordsFor } from './reverseWords';

/* ---------- audio ---------- */
// To change a sound later, just replace the file in assets/audio (keep the same file name).
const MUSIC = {
  main:  { src: require('./assets/audio/the_clue_march.m4a'), vol: 0.5 },  // menus, setup, role handout
  night: { src: require('./assets/audio/night.m4a'),          vol: 0.5 },  // when the game turns to night
  day:   { src: require('./assets/audio/day_strategy.m4a'),   vol: 0.4 },  // when it turns to day (20% quieter)
};
const SOUND_FILES = {
  proceed: require('./assets/audio/proceed.wav'),   // tap that moves the game forward
  deny: require('./assets/audio/deny.wav'),         // tap that cancels / goes back
  killed: require('./assets/audio/killed.wav'),     // someone is killed
  victory: require('./assets/audio/victory.wav'),   // townies win
  villain: require('./assets/audio/villain.wav'),   // villains win
  ping: require('./assets/audio/ping.wav'),         // a new chat message from somebody else
  whisper: require('./assets/audio/whisper.wav'),   // a new private whisper
};
// ---- web version: react-native-web does not implement Alert.alert, so use the browser's own dialogs
if (Platform.OS === 'web') {
  Alert.alert = (title, message, buttons) => {
    const text = [title, message].filter(Boolean).join('\n\n');
    const list = buttons && buttons.length ? buttons : [{ text: 'OK' }];
    const run = (b) => { if (b && b.onPress) b.onPress(); };
    if (list.length === 1) { window.alert(text); run(list[0]); return; }
    const cancel = list.find((b) => b.style === 'cancel');
    const act = list.filter((b) => b !== cancel);
    if (act.length === 1) { if (window.confirm(text)) run(act[0]); else run(cancel); return; }
    for (let k = 0; k < act.length; k++) { if (window.confirm(`${text}\n\n${act[k].text}?`)) { run(act[k]); return; } }
    run(cancel);
  };
}
// share a text: the phone's share sheet, or the browser's share / clipboard on the web
const shareText = async (message) => {
  if (Platform.OS !== 'web') return Share.share({ message });
  try {
    if (typeof navigator !== 'undefined' && navigator.share) { await navigator.share({ text: message }); return undefined; }
    if (typeof navigator !== 'undefined' && navigator.clipboard) { await navigator.clipboard.writeText(message); window.alert('Invite copied. Paste it to your friends!'); return undefined; }
  } catch (e) {}
  window.prompt('Copy this invite:', message);
  return undefined;
};
const Sound = {
  muted: false,
  whisperOn: true,      // the whisper sound can be switched off so nobody notices a whisper in a group game
  wanted: false,        // should music be playing right now?
  track: 'main',        // which music track is current
  lastKilled: 0,
  players: {},
  get(name, src) {
    try {
      if (!this.players[name]) this.players[name] = createAudioPlayer(src);
      return this.players[name];
    } catch (e) { return null; }
  },
  init() { try { setAudioModeAsync({ playsInSilentMode: true }); } catch (e) {} },
  _restart(p) {
    try {
      Promise.resolve(p.seekTo(0)).then(() => p.play()).catch(() => { try { p.play(); } catch (e) {} });
    } catch (e) {}
  },
  play(name) {                       // 'proceed' | 'deny' | 'killed' | 'victory' | 'villain' | 'none'
    if (this.muted || !name || name === 'none' || !SOUND_FILES[name]) return;
    if (name === 'whisper' && !this.whisperOn) return;
    if (name === 'killed') this.lastKilled = Date.now();
    const p = this.get(name, SOUND_FILES[name]);
    if (p) this._restart(p);
  },
  stop(name) { try { if (this.players[name]) this.players[name].pause(); } catch (e) {} },
  pauseAll() {                       // pause every music track (the "wanted" flag is kept)
    Object.keys(this.players).forEach((k) => { if (k.indexOf('music_') === 0) { try { this.players[k].pause(); } catch (e) {} } });
  },
  playMusic() {                      // play / resume the current track
    this.wanted = true;
    if (this.muted) return;
    const t = MUSIC[this.track];
    const p = this.get('music_' + this.track, t.src);
    if (!p) return;
    try { p.loop = true; p.volume = t.vol; p.play(); } catch (e) {}
  },
  pauseMusic() { this.wanted = false; this.pauseAll(); },
  setTrack(name) {                   // switch to another track, starting from the beginning
    if (this.track === name && this.wanted) return;
    this.pauseAll();
    this.track = name;
    const p = this.get('music_' + name, MUSIC[name].src);
    try { if (p) p.seekTo(0); } catch (e) {}
    this.playMusic();
  },
  setMuted(m) {
    this.muted = m;
    if (m) this.pauseAll();
    else if (this.wanted) this.playMusic();
  },
};

/* ---------- pictures (put your own files in assets/roles, same file names) ---------- */
const WALLPAPER = require('./assets/anaxios-main-wallpaper.jpg');
const ROLE_ASSETS = {
  villager: require('./assets/roles/villager.png'),
  doctor: require('./assets/roles/doctor.png'),
  jester: require('./assets/roles/jester.png'),
  avenger: require('./assets/roles/avenger.png'),
  werewolf: require('./assets/roles/werewolf.png'),
  wendigo: require('./assets/roles/wendigo.png'),
  skinwalker: require('./assets/roles/skinwalker.png'),
  police: require('./assets/roles/police.png'),
  mayor: require('./assets/roles/mayor.png'),
  hunter: require('./assets/roles/hunter.png'),
  vampire: require('./assets/roles/vampire.png'),
  bodyguard: require('./assets/roles/bodyguard.png'),
  seer: require('./assets/roles/seer.png'),
  transporter: require('./assets/roles/transporter.png'),
  medium: require('./assets/roles/medium.png'),
  lookout: require('./assets/roles/lookout.png'),
  arsonist: require('./assets/roles/arsonist.png'),
  veteran: require('./assets/roles/veteran.png'),               // placeholder art
  executioner: require('./assets/roles/executioner.png'),       // placeholder art
  retributionist: require('./assets/roles/retributionist.png'), // placeholder art
  hexer: require('./assets/roles/hexer.png'),                   // placeholder art
  default: require('./assets/roles/default.png'), // used for custom roles without a picture
};

/* ---------- constants & helpers ---------- */
const APP_VERSION = '1.2';      // major.minor (app.json); the full version shown is APP_VERSION.UPDATE_NO, e.g. 1.2.34
const UPDATE_NO = 35;          // bump with every update zip: shown in the menu and in the lobby so you can see who runs an old version
const PLAYERS_KEY = 'ww_players_v1';
const ROLES_KEY = 'ww_roles_v1';
const SEED_KEY = 'ww_roles_seed_v3';
const PSEED_KEY = 'ww_players_seed_v1';
const SEED4_KEY = 'ww_roles_seed_v4';
const MUTE_KEY = 'ww_muted_v1';
const SEED5_KEY = 'ww_roles_seed_v5';
const SEED6_KEY = 'ww_roles_seed_v6';
const SEED7_KEY = 'ww_roles_seed_v7';
const SEED8_KEY = 'ww_roles_seed_v8';
const SEED9_KEY = 'ww_roles_seed_v9';
const SEED10_KEY = 'ww_roles_seed_v10';
const SEED11_KEY = 'ww_roles_seed_v11';
const PSEED2_KEY = 'ww_players_seed_v2';
const SESSION_KEY = 'ww_session_v1';            // lets the app come back to where you were after the phone slept / the app was closed
const SESSION_MAX_AGE = 12 * 60 * 60 * 1000;   // ...for up to 12 hours
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

// hasAction = wakes up at night. order = who is called first (lower = earlier).
// targets = how many players the role picks each night.
// Extra per-role options (all editable in Available Roles):
//   uses = how many times the night power can be used per game (0 = unlimited)
//   startNight = first night the power can be used
//   actsWhenDead = the power is used after the player has died (Avenger)
//   selfAction = no player is chosen, the moderator only asks "use it or not?" (Veteran alert)
//   targetDead = the power is aimed at a dead player (Retributionist)
//   winOnVote = shares the win with the winning team if this player is voted out (Jester)
//   winOnTarget = shares the win with the winning team if its random target is voted out (Executioner)
// Rating points a player gains when their role wins (editable per role in Available Roles).
const BASE_GAIN = { villager: 15, doctor: 15, jester: 40, avenger: 15, werewolf: 25, wendigo: 25, skinwalker: 25, police: 15, mayor: 15, hunter: 15, vampire: 10, bodyguard: 15, seer: 15, transporter: 15, veteran: 15, executioner: 30, retributionist: 15, hexer: 15, medium: 15, lookout: 15, arsonist: 25 };
const OLD_GAIN = { villager: 10, doctor: 10, jester: 30, avenger: 10, werewolf: 20, police: 10, mayor: 10, hunter: 10, vampire: 8, bodyguard: 10, seer: 10, transporter: 10 };
const OLD_ORDER = { police: 1, transporter: 2, werewolf: 3, vampire: 4, bodyguard: 5, doctor: 6, seer: 7 };
const mk = (id, name, team, emoji, hasAction, order, targets, nightPrompt, desc, extra = {}) => ({
  id, name, team, emoji, icon: null, builtIn: true, hasAction, order, targets, nightPrompt, desc,
  canTargetSame: team !== 'Villain',
  ratingGain: BASE_GAIN[id] ?? 10,
  winOnVote: id === 'jester',
  winOnTarget: false, uses: 0, startNight: 1, actsWhenDead: false, selfAction: false, targetDead: false,
  perHolder: false, onDeathKill: false, canIgnite: false, selfOnce: false,
  ...extra,
});
const DEFAULT_ROLES = [
  mk('villager', 'Villager', 'Townie', '🧑‍🌾', false, 50, 1, '',
    'An ordinary townsperson with no special power. Find the werewolves and vote them out.'),
  mk('doctor', 'Doctor', 'Townie', '🩺', true, 9, 1, 'Doctor, wake up. Who do you want to protect tonight?',
    'Each night, choose one player to protect from attacks. You can protect yourself only once per game.',
    { selfOnce: true }),
  mk('jester', 'Jester', 'Neutral', '🃏', false, 50, 1, '',
    'Neutral — you are neither Townie nor Villain. You want to be voted out! If the town votes you out you win — together with whichever team wins the game.'),
  mk('avenger', 'Avenger', 'Townie', '🗡️', false, 50, 1, '',
    'When you die — killed at night or voted out — you immediately choose one player to take down with you, before anything else happens. This can be done only once.',
    { uses: 1, onDeathKill: true, canTargetSame: false }),
  mk('werewolf', 'Werewolf', 'Villain', '🐺', true, 4, 1, 'Werewolves, wake up. Who do you want to eliminate tonight?',
    'Each night, the werewolves agree on one player to eliminate. Blend in during the day.'),
  mk('wendigo', 'Wendigo', 'Villain', '🦌', true, 4, 1, 'Wendigo, who do you want to kidnap tonight? (the others stay awake)',
    'A Villain. You wake up with the werewolves and help choose the one player the villains kill each night. On top of that, every night you kidnap one player: they cannot talk during the next day.',
    { canTargetSame: true }),
  mk('skinwalker', 'Skinwalker', 'Villain', '🎭', true, 4, 1, 'Skinwalkers, wake up with the werewolves. Who do you want to eliminate tonight?',
    'A Villain. You wake up with the werewolves and help choose the one player the villains kill each night. If the Seer checks you, you look like a Townie.',
    { appearsAs: 'Townie' }),
  mk('police', 'Police', 'Townie', '👮', true, 2, 1, 'Police, wake up. Who do you want to silence tomorrow?',
    'Each night, choose one player to silence. That player is not allowed to talk during the next day.'),
  mk('mayor', 'Mayor', 'Townie', '🎩', false, 50, 1, '',
    'Your vote counts as two votes during the day discussion and voting.'),
  mk('hunter', 'Hunter', 'Townie', '🤠', true, 7, 1, 'Hunter, wake up. Who do you want to shoot tonight?',
    'Every night you can choose a player to kill — each active Hunter picks one target. If you hit a Vampire you succeed. If you hit a Townie, you die the next night.',
    { canTargetSame: false, perHolder: true }),
  mk('vampire', 'Vampire', 'Villain', '🧛', true, 5, 1, 'Vampire, wake up. Who do you want to bite tonight?',
    'Each night, bite one player to turn them into a vampire. Bitten players become your villain allies.'),
  mk('bodyguard', 'Bodyguard', 'Townie', '🕶️', true, 8, 1, 'Bodyguard, wake up. Who do you want to guard tonight?',
    'Each night, guard one player. If the werewolves attack them, you die in their place.'),
  mk('seer', 'Seer', 'Townie', '🔮', true, 11, 1, 'Seer, wake up. Who do you want to check tonight?',
    'Each night, point at a player and the moderator tells you if they are a villain.'),
  mk('transporter', 'Transporter', 'Townie', '🌀', true, 3, 2, 'Transporter, wake up. Which two players do you want to swap tonight?',
    'Each night, choose two players to swap places. Any night action aimed at one hits the other instead.'),
  mk('veteran', 'Veteran', 'Townie', '💂', true, 1, 1, 'Veteran, wake up. Do you want to go on alert tonight?',
    'You can stay alert once. While on alert, any player who visits you that night will die. This can be done only once.',
    { selfAction: true, uses: 1 }),
  mk('executioner', 'Executioner', 'Neutral', '⚔️', false, 50, 1, '',
    'Neutral — you are neither Townie nor Villain. You get a random target who must be voted out. If your target is voted out, you win (together with the winning team). If your target is killed at night, you become a Villager.',
    { winOnTarget: true }),
  mk('retributionist', 'Retributionist', 'Townie', '🪦', true, 10, 1, 'Retributionist, wake up. Which dead player do you want to bring back to life?',
    'At night you can bring back to life a player who was voted out or killed, of your choice. This can be done only once.',
    { targetDead: true, uses: 1 }),
  mk('hexer', 'Hexer', 'Townie', '🧪', true, 6, 1, 'Hexer, wake up. Who do you want to hex tonight?',
    'From the second night on, choose a player to cure of vampirism. If they are a Vampire they become a Villager. Can be used twice, once per night.',
    { startNight: 2, uses: 2 }),
  mk('arsonist', 'Arsonist', 'Villain', '🔥', true, 12, 1, 'Arsonist, wake up. Who do you want to douse tonight? Or do you want to ignite everyone you doused?',
    'A Villain who works alone. Every night you either douse one player in gasoline, or ignite the fire and burn ALL doused players to death at once. Nobody can stop the fire.',
    { canIgnite: true }),
  mk('lookout', 'Lookout', 'Townie', '🔭', true, 13, 1, 'Lookout, wake up. Which player do you want to watch tonight?',
    'Each night, choose one player to watch. You learn the names of everybody who visited that player during the night.'),
  mk('medium', 'Medium', 'Townie', '🕯️', true, 14, 1, 'Medium, wake up. Which dead player do you want to speak with tonight?',
    'You can talk with the dead. Online: you can read and write in the Ghosts tab at any time — the dead hear a "Medium", not who you are. In a moderator game: each night you choose a dead player, the moderator wakes them and they whisper a message to you.',
    { targetDead: true }),
];

// Makes roles saved by an older version of the app compatible (adds the new fields).
const normalizeRoles = (saved) => {
  const defaults = {};
  DEFAULT_ROLES.forEach((r) => (defaults[r.id] = r));
  return saved.map((r) => {
    const d = defaults[r.id];
    const base = d ? { ...d } : { hasAction: false, order: 50, targets: 1, nightPrompt: '', canTargetSame: true, ratingGain: 10, winOnVote: false, winOnTarget: false, uses: 0, startNight: 1, actsWhenDead: false, selfAction: false, targetDead: false, perHolder: false, onDeathKill: false };
    return { ...base, ...r };
  });
};

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Suggested role counts for n players
const suggestCounts = (n, roles) => {
  const c = {};
  roles.forEach((r) => (c[r.id] = 0));
  const has = (id) => roles.some((r) => r.id === id);
  let left = n;
  const put = (id, k) => { if (has(id) && k > 0 && left > 0) { const t = Math.min(k, left); c[id] += t; left -= t; } };
  const wolfId = has('werewolf') ? 'werewolf' : (roles.find((r) => r.team === 'Villain') || {}).id;
  if (wolfId) put(wolfId, Math.max(1, Math.round(n / 4)));
  if (n >= 5) put('seer', 1);
  if (n >= 5) put('doctor', 1);
  if (n >= 8) put('avenger', 1);
  if (has('villager')) c.villager += left; else if (roles[0]) c[roles[0].id] += left;
  return c;
};

const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;

const pickImage = async () => {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) { Alert.alert('Permission needed', 'Please allow photo access.'); return null; }
  const res = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.5,
  });
  return res.canceled ? null : res.assets[0].uri;
};

// Builds the list of roles the moderator must call tonight. EVERY role that is in the game is called — even when all its players
// are dead, voted out, used up their power, or it is too early (e.g. Hexer on night 1) — so nobody can tell who is gone.
// `holders` = players who can really act tonight, `all` = every player with the role, `ghost` = nobody can really act.
// Werewolves, Skinwalkers and Wendigos wake up TOGETHER and share ONE kill per night: their steps are merged into a single step
// (role id 'werewolf'). A Wendigo also gets its own "kidnap" step right after it, because the Wendigo has a second power.
const PACK_IDS = ['werewolf', 'wendigo', 'skinwalker'];
const buildNightSteps = (assignments, night) => {
  const anyDead = assignments.some((a) => !a.alive);
  const map = {};
  assignments.forEach((a) => {
    const r = a.role;
    if (!r.hasAction) return;
    if (!map[r.id]) map[r.id] = { role: r.id === 'doctor' && !r.selfOnce ? { ...r, selfOnce: true } : r, holders: [], all: [] };   // the Doctor heals himself only once, even if the saved role is from an older version
    map[r.id].all.push(a.player);
    const can = !a.doomed && (r.actsWhenDead ? !a.alive : a.alive)
      && !(r.uses > 0 && (a.used || 0) >= r.uses) && night >= (r.startNight || 1) && !(r.targetDead && !anyDead);
    if (can) map[r.id].holders.push(a.player);
  });
  // a pack member who is in the game but has hasAction switched off still belongs to the pack
  assignments.forEach((a) => {
    if (!PACK_IDS.includes(a.role.id) || map[a.role.id]) return;
    map[a.role.id] = { role: a.role, holders: a.alive && !a.doomed ? [a.player] : [], all: [a.player] };
  });
  const groups = Object.values(map);
  const packParts = PACK_IDS.map((id) => map[id]).filter(Boolean);
  const rest = groups.filter((g) => !PACK_IDS.includes(g.role.id) || g.role.id === 'wendigo');   // wendigo stays for the kidnap step
  const out = rest.filter((g) => g.role.id !== 'wendigo').map((g) => ({ ...g, ghost: g.holders.length === 0 }));
  if (packParts.length) {
    const uniq = (list) => { const seen = new Set(); return list.filter((p) => (seen.has(p.id) ? false : seen.add(p.id))); };
    const holders = uniq([].concat(...packParts.map((g) => g.holders)));
    const all = uniq([].concat(...packParts.map((g) => g.all)));
    const werewolfGroup = map.werewolf;
    const base = werewolfGroup ? werewolfGroup.role : DEFAULT_ROLES.find((r) => r.id === 'werewolf');
    const alone = packParts.length === 1 && !!werewolfGroup;
    const nameList = packParts.map((g) => g.role.name + 's');
    const names = nameList.length > 1 ? `${nameList.slice(0, -1).join(', ')} and ${nameList[nameList.length - 1]}` : nameList[0];
    const role = alone ? base : { ...base, id: 'werewolf', name: packParts.map((g) => g.role.name).join(' · '), canTargetSame: false, nightPrompt: `${names}, wake up. Who do you want to eliminate tonight? (one kill for all of you)` };
    out.push({ role, holders, all, ghost: holders.length === 0, pack: true });
  }
  const wen = map.wendigo;
  if (wen) out.push({ role: wen.role, holders: wen.holders, all: wen.all, ghost: wen.holders.length === 0 });
  const orderOf = (st) => (st.role.id === 'wendigo' ? ((map.werewolf ? map.werewolf.role.order : 4) ?? 4) + 0.5 : st.pack ? (map.werewolf ? map.werewolf.role.order : packParts[0].role.order) ?? 4 : (st.role.order ?? 50));
  return out.sort((x, y) => orderOf(x) - orderOf(y));
};
// what the Seer sees: Skinwalkers look like Townies
const seenTeam = (role) => role.appearsAs || role.team;

const rnd = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Works out everything that happens during a night. Pure function: returns the new assignments + a list of events
// for the moderator's summary. actions = { roleId: [playerId] | ['none'] | ['self'] }.
const resolveNight = (assignments, allSteps, actions, villagerRole) => {
  const steps = allSteps.filter((st) => !st.ghost);   // ghost steps (dead / unavailable roles) have no effect
  const A = assignments.map((a) => ({ ...a }));
  const events = [];            // { kind: 'death' | 'info', text }
  const dead = new Set();       // players who die tonight
  const revived = [];
  const byId = (id) => A.find((a) => a.player.id === id);
  const nm = (id) => (byId(id) ? byId(id).player.name : '?');
  const stepOf = (rid) => steps.find((st) => st.role.id === rid);
  const picks = (rid) => (stepOf(rid) ? (actions[rid] || []).filter((x) => x !== 'none') : []);
  // Hunters keep their position: the n-th entry belongs to the n-th Hunter, and 'none' means that Hunter skipped
  const hunterPicks = () => (stepOf('hunter') ? (actions.hunter || []) : []);   // a ghost step (dead / unavailable role) has no effect
  const notes = [];             // private messages for the players concerned (shown in their log): { ids, text }
  const note = (ids, text) => { const l = [].concat(ids).filter(Boolean); if (l.length) notes.push({ ids: l, text }); };
  const kill = (id, text, cause) => { if (dead.has(id)) return; dead.add(id); events.push({ kind: 'death', text }); if (cause) note(id, cause); };
  const info = (text) => events.push({ kind: 'info', text });

  // Transporter swaps the targets of the other roles
  const sw = picks('transporter');
  const swapOn = !!stepOf('transporter') && sw.length === 2;
  const swap = (id) => (!swapOn ? id : id === sw[0] ? sw[1] : id === sw[1] ? sw[0] : id);
  const tgt = (rid) => { const p = picks(rid); return p.length && p[0] !== 'self' ? swap(p[0]) : null; };
  if (swapOn) {
    info(`🌀 ${nm(sw[0])} and ${nm(sw[1])} were swapped.`);
    note([sw[0], sw[1]], '🌀 You were transported to a different place last night.');
    note(stepOf('transporter').holders.map((h) => h.id), `🌀 You swapped ${nm(sw[0])} and ${nm(sw[1])}.`);
  }

  // A Hunter who shot a Townie last night dies of guilt
  A.filter((a) => a.alive && a.doomed).forEach((a) => kill(a.player.id, `🕯️ ${a.player.name} (${a.role.name}) died of guilt for shooting a Townie.`, '🕯️ You died of guilt for shooting a Townie.'));

  // Veteran on alert: every visitor dies (one holder of each visiting role), and the Veteran survives attacks
  const alertVets = new Set();
  if (stepOf('veteran') && picks('veteran').includes('self')) {
    stepOf('veteran').holders.forEach((h) => alertVets.add(h.id));
    info('🛡️ The Veteran is on alert tonight.');
  }
  steps.forEach((st) => {
    const rid = st.role.id;
    if (rid === 'transporter' || rid === 'veteran') return;
    if (rid === 'hunter') {   // each Hunter has their own target
      hunterPicks().forEach((raw, i) => {
        const h = st.holders[i];
        if (raw !== 'none' && h && alertVets.has(swap(raw)) && byId(h.id).alive && !dead.has(h.id)) kill(h.id, `💀 ${h.name} (${st.role.name}) visited the alert Veteran and died.`, '💀 You visited the Veteran, who was on alert, and were shot.');
      });
      return;
    }
    const t = rid === 'retributionist' ? picks(rid)[0] : tgt(rid);
    if (!t || !alertVets.has(t)) return;
    const holders = st.holders.filter((h) => byId(h.id).alive && !dead.has(h.id));
    if (holders.length) { const v = rnd(holders); kill(v.id, `💀 ${v.name} (${st.role.name}) visited the alert Veteran and died.`, '💀 You visited the Veteran, who was on alert, and were shot.'); note(stepOf('veteran').holders.map((x) => x.id), `🛡️ ${v.name} visited you and was shot.`); }
  });

  // Attacks: Werewolves, Hunter and the dead Avenger. The Doctor saves, the alert Veteran is immune.
  // The Doctor may protect themselves only once per game
  let doc = tgt('doctor');
  const docStep = stepOf('doctor');
  if (doc && docStep && docStep.role.selfOnce) {
    const dh = docStep.holders.find((h) => h.id === doc);
    if (dh) {
      const da = byId(dh.id);
      if (da.selfHealed) { info(`🩺 ${da.player.name} (Doctor) already healed themselves once — the heal does not work.`); doc = null; }
      else { da.selfHealed = true; info(`🩺 ${da.player.name} (Doctor) healed themselves — this can only be done once.`); }
    }
  }
  const guardTarget = tgt('bodyguard');
  const guard = A.find((a) => a.alive && a.role.id === 'bodyguard');
  const attack = (id, label, kind) => {
    if (!id) return false;
    const t = byId(id);
    if (!t || !t.alive || dead.has(id)) return false;
    if (alertVets.has(id)) { info(`🛡️ The ${label} attack on ${t.player.name} failed — the Veteran was on alert.`); return false; }
    if (doc === id) {
      info(`🩺 The Doctor saved ${t.player.name} from the ${label}.`);
      note(id, '🩺 You were attacked last night, but you have been healed!');
      if (docStep) note(docStep.holders.map((h) => h.id), `🩺 Your patient ${t.player.name} was attacked — you saved them.`);
      return false;
    }
    if (kind === 'werewolf' && guardTarget === id && guard && !dead.has(guard.player.id)) {
      kill(guard.player.id, `🛡️ ${guard.player.name} (Bodyguard) died protecting ${t.player.name}.`, `🛡️ You died protecting ${t.player.name}.`);
      note(id, '🛡️ You were attacked last night, but a protector gave their life for you.');
      return false;
    }
    kill(id, `💀 ${t.player.name} was killed by the ${label}.`, `💀 You were killed by the ${label}.`);
    return true;
  };
  attack(tgt('werewolf'), 'werewolves', 'werewolf');
  const hunterStep = stepOf('hunter');
  if (hunterStep) {
    hunterPicks().forEach((raw, i) => {   // the n-th target belongs to the n-th Hunter
      const holder = hunterStep.holders[i];
      if (raw === 'none') return;
      const shot = swap(raw);
      if (!holder || !byId(holder.id).alive || dead.has(holder.id)) return;
      if (attack(shot, 'Hunter', 'hunter') && byId(shot).role.team === 'Townie') {
        const hh = byId(holder.id);
        hh.doomed = true;
        note(holder.id, `🕯️ You shot ${nm(shot)}, a Townie. You will die of guilt tomorrow night.`);
        info(`🕯️ ${hh.player.name} (Hunter) shot a Townie and will die next night.`);
      }
    });
  }

  // Arsonist: douse one player, or ignite and burn every doused player. A fire cannot be stopped.
  const arsStep = stepOf('arsonist');
  if (arsStep) {
    const arsAlive = arsStep.holders.some((h) => byId(h.id).alive && !dead.has(h.id));
    const arsPick = picks('arsonist')[0];
    if (arsAlive && arsPick === 'self') {
      const burn = A.filter((a) => a.doused && a.alive && !dead.has(a.player.id));
      if (burn.length) { info(`🔥 The Arsonist ignited the fire!`); burn.forEach((a) => kill(a.player.id, `🔥 ${a.player.name} burned in the fire.`, '🔥 You burned to death in a fire.')); }
      else info('🔥 The Arsonist wanted to ignite, but nobody is doused.');
      A.forEach((a) => { a.doused = false; });
    } else if (arsAlive && arsPick) {
      const dt = tgt('arsonist');
      const t = dt ? byId(dt) : null;
      if (t && t.alive && !dead.has(dt) && !alertVets.has(dt) && !t.doused) { t.doused = true; info(`🛢️ ${t.player.name} was doused in gasoline.`); }
    }
  }

  // Hexer cures a Vampire (becomes a Villager). This happens before the bite.
  const hexId = tgt('hexer');
  if (hexId) {
    const t = byId(hexId);
    if (t && t.alive && !dead.has(hexId) && t.role.id === 'vampire') {
      t.role = villagerRole;
      info(`🧪 ${t.player.name} was a Vampire — now a Villager.`);
    } else if (t) info(`🧪 ${t.player.name} is not a Vampire — the hex had no effect.`);
  }

  // Vampire bite
  const vStep = stepOf('vampire');
  const biteId = tgt('vampire');
  if (vStep && biteId) {
    const t = byId(biteId);
    const stillVamp = vStep.holders.some((h) => byId(h.id).alive && !dead.has(h.id) && byId(h.id).role.id === 'vampire');
    if (stillVamp && t && t.alive && !dead.has(biteId) && t.role.team !== 'Villain' && !alertVets.has(biteId)) {
      t.role = vStep.role;
      info(`🧛 ${t.player.name} was bitten and becomes a Vampire — tell them secretly.`);
    }
  }

  // Retributionist revives a dead player
  const retId = picks('retributionist')[0];
  if (retId) {
    const t = byId(retId);
    if (t && !t.alive) { t.alive = true; t.votedOut = false; t.doomed = false; t.doused = false; revived.push(retId); info(`✨ ${t.player.name} will be brought back to life.`); note(retId, '✨ You were brought back to life!'); if (stepOf('retributionist')) note(stepOf('retributionist').holders.map((h) => h.id), `✨ You brought ${t.player.name} back to life.`); }
  }

  // Medium: the moderator wakes the chosen dead player so they can whisper to the Medium
  const medStep = stepOf('medium');
  const medId = medStep ? picks('medium')[0] : null;
  if (medId && byId(medId) && !byId(medId).alive) info(`🕯️ The Medium speaks with ${nm(medId)} (dead). Quietly wake ${nm(medId)} so they can whisper a message to the Medium.`);

  // Who visited whom tonight (the Lookout sees this)
  const visits = [];
  steps.forEach((st) => {
    const rid = st.role.id;
    if (['veteran', 'medium', 'retributionist'].includes(rid) || !st.holders.length) return;
    if (rid === 'transporter') { if (swapOn) { const by = rnd(st.holders).id; visits.push({ by, at: sw[0] }, { by, at: sw[1] }); } return; }
    if (rid === 'hunter') { hunterPicks().forEach((raw, i) => { const h = st.holders[i]; if (raw !== 'none' && h) visits.push({ by: h.id, at: swap(raw) }); }); return; }
    const at = tgt(rid);
    if (at) visits.push({ by: rnd(st.holders).id, at });
  });
  let lookout = null;
  const lookStep = stepOf('lookout');
  const lookAt = lookStep ? tgt('lookout') : null;
  if (lookAt) {
    lookout = { target: lookAt, per: {} };
    lookStep.holders.forEach((h) => {
      const seen = [...new Set(visits.filter((v) => v.at === lookAt && v.by !== h.id).map((v) => nm(v.by)))].sort();
      lookout.per[h.id] = seen;
      info(`👁️ ${h.name} (Lookout) watched ${nm(lookAt)}: ${seen.length ? `visited by ${seen.join(', ')}` : 'nobody visited'}. Tell the Lookout.`);
    });
  }

  // Powers with limited uses are used up
  steps.forEach((st) => {
    if (!(st.role.uses > 0)) return;
    if ((actions[st.role.id] || []).some((x) => x !== 'none')) st.holders.forEach((h) => { const x = byId(h.id); x.used = (x.used || 0) + 1; });
  });

  // Executioner: if the target dies at night (not by a vote) the Executioner becomes a Villager
  A.forEach((a) => {
    if (a.role.winOnTarget && !a.won && a.target && dead.has(a.target)) {
      info(`⚔️ ${a.player.name}'s target (${nm(a.target)}) died at night — the Executioner becomes a Villager.`);
      a.role = villagerRole;
    }
  });

  dead.forEach((id) => { const a = byId(id); a.alive = false; a.votedOut = false; });
  return { assignments: A, events, deaths: [...dead], revived, lookout, notes };
};

/* ---------- animation helpers (built-in Animated API, no extra packages) ---------- */
// slides + fades its content in when it appears
const FadeUp = ({ delay = 0, dx = 0, dy = 18, duration = 380, style, children }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(v, { toValue: 1, duration, delay, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, []);
  return (
    <Animated.View style={[{ alignItems: 'center' }, style, {
      opacity: v,
      transform: [
        { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [dx, 0] }) },
        { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [dy, 0] }) },
      ],
    }]}>{children}</Animated.View>
  );
};

// pops in with a springy overshoot
const PopIn = ({ delay = 0, from = 0.3, style, children }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, friction: 5, tension: 120, useNativeDriver: true })]).start();
  }, []);
  return (
    <Animated.View style={[{ alignItems: 'center' }, style, {
      opacity: v.interpolate({ inputRange: [0, 0.4], outputRange: [0, 1], extrapolate: 'clamp' }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [from, 1] }) }],
    }]}>{children}</Animated.View>
  );
};

// card-flip + pop (used when a role is revealed)
const FlipIn = ({ delay = 0, style, children }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.sequence([Animated.delay(delay), Animated.spring(v, { toValue: 1, friction: 6, tension: 70, useNativeDriver: true })]).start();
  }, []);
  return (
    <Animated.View style={[style, {
      opacity: v.interpolate({ inputRange: [0, 0.25], outputRange: [0, 1], extrapolate: 'clamp' }),
      transform: [
        { perspective: 900 },
        { rotateY: v.interpolate({ inputRange: [0, 1], outputRange: ['90deg', '0deg'] }) },
        { scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.5, 1] }) },
      ],
    }]}>{children}</Animated.View>
  );
};

// small bounce every time `trigger` changes (selecting a card, changing a counter)
const Bounce = ({ trigger, style, children }) => {
  const v = useRef(new Animated.Value(1)).current;
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    Animated.sequence([
      Animated.timing(v, { toValue: 1.09, duration: 110, useNativeDriver: true }),
      Animated.spring(v, { toValue: 1, friction: 4, useNativeDriver: true }),
    ]).start();
  }, [trigger]);
  return <Animated.View style={[style, { transform: [{ scale: v }] }]}>{children}</Animated.View>;
};

// gentle floating up/down
const Bob = ({ amount = 7, duration = 1000, style, children }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return <Animated.View style={[style, { transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, -amount] }) }] }]}>{children}</Animated.View>;
};

// pulsing glow behind an image
const Glow = ({ color, size }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
      Animated.timing(v, { toValue: 0, duration: 1100, easing: Easing.inOut(Easing.sin), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <Animated.View pointerEvents="none" style={{
      position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color,
      opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.18, 0.45] }),
      transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1.12] }) }],
    }} />
  );
};

// emoji sparkles flying outward once
const Burst = ({ emoji = '✨', count = 8, radius = 105 }) => {
  const vals = useRef(Array.from({ length: count }, () => new Animated.Value(0))).current;
  useEffect(() => {
    Animated.stagger(45, vals.map((v) => Animated.timing(v, { toValue: 1, duration: 900, easing: Easing.out(Easing.cubic), useNativeDriver: true }))).start();
  }, []);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, alignItems: 'center', justifyContent: 'center' }}>
      {vals.map((v, i) => {
        const ang = (i / count) * Math.PI * 2;
        return (
          <Animated.Text key={i} style={{
            position: 'absolute', fontSize: 22,
            opacity: v.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 0] }),
            transform: [
              { translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(ang) * radius] }) },
              { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(ang) * radius] }) },
              { scale: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.3, 1.2, 0.6] }) },
            ],
          }}>{emoji}</Animated.Text>
        );
      })}
    </View>
  );
};

// every screen fades / slides in when it opens
const Screen = ({ children }) => <FadeUp dy={14} duration={260} style={{ flex: 1, alignItems: 'stretch' }}>{children}</FadeUp>;

const APressable = Animated.createAnimatedComponent(Pressable);

/* ---------- small UI pieces ---------- */
// sfx: 'proceed' (default) | 'deny' (cancel / back) | 'none'.  Buttons squish a little when pressed.
const Btn = ({ title, onPress, kind = 'primary', disabled, style, sfx = 'proceed' }) => {
  const sc = useRef(new Animated.Value(1)).current;
  const to = (v) => Animated.spring(sc, { toValue: v, friction: 6, tension: 220, useNativeDriver: true }).start();
  return (
    <APressable
      onPress={() => { Sound.play(sfx); if (onPress) onPress(); }}
      onPressIn={() => to(0.95)} onPressOut={() => to(1)} disabled={disabled}
      style={[s.btn, kind === 'ghost' && s.btnGhost, kind === 'danger' && s.btnDanger, disabled && { opacity: 0.4 }, style, { transform: [{ scale: sc }] }]}>
      <Text style={s.btnText}>{title}</Text>
    </APressable>
  );
};

const Avatar = ({ uri, fallback, size = 48 }) =>
  uri ? (
    <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#333' }} />
  ) : (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#2d2f45', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ fontSize: size * 0.5, color: '#fff' }}>{fallback}</Text>
    </View>
  );

// Role picture: your uploaded picture > built-in role picture > generic default.png
const RoleAvatar = ({ role, size = 48 }) => {
  const r = size * 0.22;
  if (role.icon) return <Image source={{ uri: role.icon }} style={{ width: size, height: size, borderRadius: r, backgroundColor: '#333' }} />;
  if (ROLE_ASSETS[role.id]) return <Image source={ROLE_ASSETS[role.id]} resizeMode="contain" style={{ width: size, height: size }} />;
  return <Image source={ROLE_ASSETS.default} resizeMode="contain" style={{ width: size, height: size }} />;
};

const TEAM_COLOR = { Villain: '#7a1f2b', Neutral: '#8a6a14', Townie: '#1f6b4a' };
const Tag = ({ team }) => (
  <View style={[s.tag, { backgroundColor: TEAM_COLOR[team] || TEAM_COLOR.Townie }]}>
    <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{team}</Text>
  </View>
);

const Header = ({ title, onBack, right }) => (
  <View style={s.header}>
    {onBack ? <TouchableOpacity onPress={() => { Sound.play('deny'); onBack(); }} style={{ width: 60 }}><Text style={s.link}>‹ Back</Text></TouchableOpacity> : <View style={{ width: 60 }} />}
    <Text style={s.title}>{title}</Text>
    <View style={{ width: 60, alignItems: 'flex-end' }}>{right}</View>
  </View>
);

/* ---------- main app ---------- */
// On Android the app draws behind the system buttons bar (back / home / recents). The safe-area insets tell us how tall it is,
// so the whole app gets bottom padding and the bottom buttons / tabs stay tappable.
export default function App() {
  const inner = (
    <SafeAreaProvider>
      <AppInner />
    </SafeAreaProvider>
  );
  if (Platform.OS !== 'web') return inner;
  // web: keep the game phone-shaped and centred on wide screens
  return (
    <View style={{ flex: 1, backgroundColor: '#05060f', alignItems: 'center' }}>
      <View style={{ flex: 1, width: '100%', maxWidth: 520 }}>{inner}</View>
    </View>
  );
}

function AppInner() {
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState('home');
  const [players, setPlayers] = useState([]);
  const [roles, setRoles] = useState(DEFAULT_ROLES);
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState({});   // playerId -> true
  const [counts, setCounts] = useState({});
  const [game, setGame] = useState(null);         // { assignments: [{player, role, alive}] }
  const [muted, setMuted] = useState(false);
  // Impostor game settings + current round
  const [customWords, setCustomWords] = useState([]);
  const [imp, setImp] = useState({ cats: {}, count: 1, hints: 3, seeCat: false, mins: 3, seeMates: false, deal: null });
  const seenWords = useRef(new Set());   // words already used this session (avoids repeats)
  const [lobby, setLobby] = useState(null);   // Lobby mode: { code, name }
  const [testSess, setTestSess] = useState(null);   // Test mode session (computer players)
  useEffect(() => { if (!testSess) return undefined; return runBots(testSess, testSess.opts); }, [testSess]);
  const endTest = () => { setTestBackend(null); TEST.active = false; TEST.myRole = null; setTestSess(null); };
  const [lobbyGame, setLobbyGame] = useState('impostor');   // which game the lobby screen creates: 'werewolf' | 'impostor'
  const [rev, setRev] = useState({ cats: {}, level: 'easy', word: null, category: null });   // Reverse game
  const [revSet, changeRevSet] = useRevSettings();
  const revLib = useRevLib();
  const lastBack = useRef(0);
  const [lbFrom, setLbFrom] = useState('home');
  const [chFrom, setChFrom] = useState('account');
  const seenRev = useRef(new Set());
  const [snapInit, setSnapInit] = useState(null);   // saved Werewolf-game state to restore after the app was closed / the phone slept
  const snapGetter = useRef(null);
  const persistTimer = useRef(null);
  const latest = useRef({});

  useEffect(() => {
    (async () => {
      try {
        const mu = await AsyncStorage.getItem(MUTE_KEY);
        Sound.setMuted(mu === '1'); setMuted(mu === '1');
        try {
          const cw = await AsyncStorage.getItem(IMP_CUSTOM_KEY);
          if (cw) setCustomWords(JSON.parse(cw));
          else {   // old version stored plain words without hints: keep them as incomplete entries so they can be finished
            const old = await AsyncStorage.getItem(IMP_CUSTOM_OLD);
            if (old) setCustomWords(JSON.parse(old).map((w) => ({ id: uid(), w, h: ['', '', ''] })));
          }
        } catch (e) {}
        const p = await AsyncStorage.getItem(PLAYERS_KEY);
        const r = await AsyncStorage.getItem(ROLES_KEY);
        let plist = p ? JSON.parse(p) : [];
        const pSeeded = await AsyncStorage.getItem(PSEED_KEY);
        if (!pSeeded) {
          // first launch: start with 7 default players
          if (plist.length === 0) plist = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ id: `default-${n}`, name: `Player ${n}`, photo: null }));
          await AsyncStorage.setItem(PSEED_KEY, '1');
        }
        const pSeeded2 = await AsyncStorage.getItem(PSEED2_KEY);
        if (!pSeeded2) {   // one-time: the untouched starter list of 4 grows to 7 players
          const untouched = plist.length === 4 && plist.every((x, k) => x.id === `default-${k + 1}`);
          if (plist.length === 0 || untouched) {
            const old = Object.fromEntries(plist.map((x) => [x.id, x]));
            plist = [1, 2, 3, 4, 5, 6, 7].map((n) => old[`default-${n}`] || { id: `default-${n}`, name: `Player ${n}`, photo: null });
          }
          await AsyncStorage.setItem(PSEED2_KEY, '1');
        }
        setPlayers(plist);
        let list = r ? normalizeRoles(JSON.parse(r)) : DEFAULT_ROLES;
        const seeded = await AsyncStorage.getItem(SEED_KEY);
        if (!seeded) {
          // one-time: add the new default roles to an existing library and refresh built-in night order
          const defs = {};
          DEFAULT_ROLES.forEach((d) => (defs[d.id] = d));
          const have = new Set(list.map((x) => x.id));
          list = list.map((x) => (defs[x.id] && x.builtIn ? { ...x, order: defs[x.id].order } : x));
          DEFAULT_ROLES.forEach((d) => { if (!have.has(d.id)) list.push(d); });
          await AsyncStorage.setItem(SEED_KEY, '1');
        }
        const seeded4 = await AsyncStorage.getItem(SEED4_KEY);
        if (!seeded4) {
          const fix = {};
          DEFAULT_ROLES.filter((d) => d.id === 'police' || d.id === 'vampire').forEach((d) => (fix[d.id] = d));
          list = list.map((x) => (fix[x.id] && x.builtIn ? { ...x, desc: fix[x.id].desc, nightPrompt: fix[x.id].nightPrompt } : x));
          await AsyncStorage.setItem(SEED4_KEY, '1');
        }
        const seeded5 = await AsyncStorage.getItem(SEED5_KEY);
        if (!seeded5) {   // one-time: new Jester description
          const jd = DEFAULT_ROLES.find((d) => d.id === 'jester');
          list = list.map((x) => (x.id === 'jester' && x.builtIn ? { ...x, desc: jd.desc } : x));
          await AsyncStorage.setItem(SEED5_KEY, '1');
        }
        const seeded6 = await AsyncStorage.getItem(SEED6_KEY);
        if (!seeded6) {   // one-time: move built-in roles from the old default gains to the new ones (your own edits are kept)
          list = list.map((x) => (x.builtIn && BASE_GAIN[x.id] != null && (x.ratingGain == null || x.ratingGain === OLD_GAIN[x.id]) ? { ...x, ratingGain: BASE_GAIN[x.id] } : x));
          await AsyncStorage.setItem(SEED6_KEY, '1');
        }
        const seeded7 = await AsyncStorage.getItem(SEED7_KEY);
        if (!seeded7) {   // one-time: new Hunter / Avenger / Jester rules, new night order, and the 4 new roles
          const defs = {};
          DEFAULT_ROLES.forEach((d) => (defs[d.id] = d));
          const have = new Set(list.map((x) => x.id));
          const redo = ['hunter', 'avenger', 'jester'];
          list = list.map((x) => {
            const d = defs[x.id];
            if (!d || !x.builtIn) return x;
            if (redo.includes(x.id)) return { ...d, icon: x.icon || null, ratingGain: x.ratingGain ?? d.ratingGain };
            if (x.order === OLD_ORDER[x.id]) return { ...x, order: d.order };
            return x;
          });
          DEFAULT_ROLES.forEach((d) => { if (!have.has(d.id)) list.push(d); });
          await AsyncStorage.setItem(SEED7_KEY, '1');
        }
        const seeded8 = await AsyncStorage.getItem(SEED8_KEY);
        if (!seeded8) {   // one-time: Hunter (one target per Hunter) and Avenger (revenge as soon as he dies) get their new rules
          const defs = {};
          DEFAULT_ROLES.forEach((d) => (defs[d.id] = d));
          list = list.map((x) => (x.builtIn && (x.id === 'hunter' || x.id === 'avenger') ? { ...defs[x.id], icon: x.icon || null, ratingGain: x.ratingGain ?? defs[x.id].ratingGain } : x));
          await AsyncStorage.setItem(SEED8_KEY, '1');
        }
        const seeded9 = await AsyncStorage.getItem(SEED9_KEY);
        if (!seeded9) {   // one-time: Jester and Executioner become Neutral
          list = list.map((x) => (x.builtIn && (x.id === 'jester' || x.id === 'executioner') ? { ...x, team: 'Neutral' } : x));
          await AsyncStorage.setItem(SEED9_KEY, '1');
        }
        const seeded10 = await AsyncStorage.getItem(SEED10_KEY);
        if (!seeded10) {   // one-time: add the Wendigo and Skinwalker right after the Werewolf
          const have = new Set(list.map((x) => x.id));
          const add = ['wendigo', 'skinwalker'].filter((id) => !have.has(id)).map((id) => DEFAULT_ROLES.find((d) => d.id === id));
          const wi = list.findIndex((x) => x.id === 'werewolf');
          list = wi >= 0 ? [...list.slice(0, wi + 1), ...add, ...list.slice(wi + 1)] : [...list, ...add];
          await AsyncStorage.setItem(SEED10_KEY, '1');
        }
        const seeded11 = await AsyncStorage.getItem(SEED11_KEY);
        if (!seeded11) {   // one-time: add Arsonist, Lookout and Medium; the Doctor may heal himself only once
          const have = new Set(list.map((x) => x.id));
          ['arsonist', 'lookout', 'medium'].forEach((id) => { if (!have.has(id)) list.push(DEFAULT_ROLES.find((d) => d.id === id)); });
          const oldDoc = 'Each night, choose one player to protect from the werewolves.';
          list = list.map((x) => (x.builtIn && x.id === 'doctor' ? { ...x, selfOnce: true, desc: x.desc === oldDoc ? DEFAULT_ROLES.find((d) => d.id === 'doctor').desc : x.desc } : x));
          await AsyncStorage.setItem(SEED11_KEY, '1');
        }
        setRoles(list);
        // come back to where you were (the phone slept, or the system closed the app in the background)
        try {
          const ss = await AsyncStorage.getItem(SESSION_KEY);
          const o = ss ? JSON.parse(ss) : null;
          if (o && o.ts && Date.now() - o.ts < SESSION_MAX_AGE && o.screen && o.screen !== 'home') {
            const bad = (['reveal', 'game'].includes(o.screen) && !o.game)
              || (['imp-reveal', 'imp-play'].includes(o.screen) && !(o.imp && o.imp.deal))
              || (o.screen === 'rev-play' && !(o.rev && o.rev.word))
              || (o.screen === 'lob-room' && !(o.lobby && o.lobby.code))
              || o.screen === 'lob-home' || o.screen === 'character' || o.screen === 'wwtest';
            if (!bad) {
              if (o.selected) setSelected(o.selected);
              if (o.counts) setCounts(o.counts);
              if (o.imp) setImp(o.imp);
              if (o.rev) setRev(o.rev);
              if (o.lobby) setLobby(o.lobby);
              if (o.game) setGame(o.game);
              if (o.snap && o.screen === 'game') setSnapInit(o.snap);
              setScreen(o.screen);
            }
          }
        } catch (e) {}
      } catch (e) {}
      setLoaded(true);
    })();
  }, []);
  // background music: starts when the app is ready, pauses while the app is in the background
  useEffect(() => {
    if (!loaded) return undefined;
    Sound.init();
    Sound.playMusic();
    const sub = AppState.addEventListener('change', (st) => {
      if (st === 'active') { if (Sound.wanted && !Sound.muted) Sound.playMusic(); }
      else { Sound.pauseAll(); persistNow(); }
    });
    return () => sub.remove();
  }, [loaded]);
  // music: Impostor rounds use the day music, the Reverse game is silent (the microphone would pick the music up), the rest uses the main theme
  useEffect(() => {
    if (!loaded) return;
    if (screen.indexOf('rev-') === 0) Sound.pauseMusic();
    else if (screen.indexOf('imp-') === 0 || screen.indexOf('lob-') === 0) Sound.setTrack('day');
    else if (screen !== 'game') Sound.setTrack('main');
  }, [screen, loaded]);
  // save where we are (debounced) so the app can come back after the phone sleeps
  latest.current = { loaded, screen, game, imp, rev, lobby, selected, counts, snapInit };
  const persistNow = () => {
    const L = latest.current;
    if (!L.loaded) return;
    let snap = null;
    try { snap = snapGetter.current ? snapGetter.current() : null; } catch (e) {}
    const data = { ts: Date.now(), screen: L.screen, game: L.game, imp: L.imp, rev: L.rev, lobby: L.lobby, selected: L.selected, counts: L.counts, snap: snap || (L.screen === 'game' ? L.snapInit : null) };
    AsyncStorage.setItem(SESSION_KEY, JSON.stringify(data)).catch(() => {});
  };
  const schedulePersist = () => { clearTimeout(persistTimer.current); persistTimer.current = setTimeout(persistNow, 400); };
  useEffect(() => { if (loaded) schedulePersist(); }, [screen, game, imp, rev, lobby, selected, counts, loaded]);
  // rating only ever goes up: gains = { playerId: points }
  const awardGains = (gains) => setPlayers((ps) => ps.map((p) => (gains[p.id] ? { ...p, rating: (p.rating || 0) + gains[p.id] } : p)));
  const toggleMute = () => {
    const m = !muted;
    setMuted(m); Sound.setMuted(m);
    AsyncStorage.setItem(MUTE_KEY, m ? '1' : '0').catch(() => {});
  };
  useEffect(() => { if (loaded) AsyncStorage.setItem(PLAYERS_KEY, JSON.stringify(players)).catch(() => {}); }, [players, loaded]);
  useEffect(() => { if (loaded) AsyncStorage.setItem(ROLES_KEY, JSON.stringify(roles)).catch(() => {}); }, [roles, loaded]);

  const selectedPlayers = useMemo(() => players.filter((p) => selected[p.id]), [players, selected]);

  const saveCustom = (list) => { setCustomWords(list); AsyncStorage.setItem(IMP_CUSTOM_KEY, JSON.stringify(list)).catch(() => {}); };
  // picks a random word from the chosen categories and decides who the impostors are
  const dealImpostor = () => {
    const pool = [];
    const mine = customWords.filter(isCompleteEntry).map((e) => ({ w: e.w.trim(), h: e.h.map((x) => x.trim()) }));
    [...IMPOSTOR_CATEGORIES, { ...CUSTOM_CAT, words: mine }].forEach((c) => {
      if (imp.cats[c.id]) c.words.forEach((x) => pool.push({ word: x.w, hints: x.h, category: c.name }));
    });
    if (!pool.length || selectedPlayers.length === 0) return null;
    let fresh = pool.filter((x) => !seenWords.current.has(x.word));
    if (!fresh.length) { seenWords.current.clear(); fresh = pool; }
    const pick = fresh[Math.floor(Math.random() * fresh.length)];
    seenWords.current.add(pick.word);
    const impIds = new Set(shuffle(selectedPlayers).slice(0, Math.min(imp.count, selectedPlayers.length)).map((p) => p.id));
    // every impostor gets their own random set of hints
    return {
      word: pick.word, category: pick.category, seeMates: imp.seeMates, seeCat: !!imp.seeCat, mins: imp.mins || 3, clockwise: Math.random() < 0.5,
      cards: selectedPlayers.map((p) => {
        const isImp = impIds.has(p.id);
        return { player: p, impostor: isImp, hints: isImp ? shuffle(pick.hints).slice(0, Math.min(imp.hints, pick.hints.length)) : [] };
      }),
      first: selectedPlayers[Math.floor(Math.random() * selectedPlayers.length)],
    };
  };
  // Reverse game: pick a random word from the chosen categories
  const startReverse = () => {
    const pool = [];
    const lvl = rev.level || 'easy';
    const lvLabel = (id) => REVERSE_LEVELS.find((l) => l.id === id).label;
    REVERSE_CATEGORIES.forEach((c) => { if (rev.cats[c.id]) reverseWordsFor(c, lvl).forEach((x) => pool.push({ word: x.w, category: `${c.name} · ${lvLabel(x.level)}` })); });
    if (!pool.length) return;
    let fresh = pool.filter((x) => !seenRev.current.has(x.word));
    if (!fresh.length) { seenRev.current.clear(); fresh = pool; }
    const pick = fresh[Math.floor(Math.random() * fresh.length)];
    seenRev.current.add(pick.word);
    setRev({ ...rev, word: pick.word, category: pick.category });
    setScreen('rev-play');
  };
  const startImpostor = () => { const d = dealImpostor(); if (d) { setImp({ ...imp, deal: d }); setScreen('imp-reveal'); } };

  const revCats = REVERSE_CATEGORIES.map((c) => ({ id: c.id, name: c.name, emoji: c.emoji, words: reverseWordsFor(c, 'mixed') }));

  // Android back button / swipe-back: go one screen back instead of closing the app
  const BACKS = { library: 'home', roles: 'home', guide: 'home', account: 'home', 'ww-mode': 'home', 'imp-mode': 'home', pick: 'ww-mode', assign: 'pick',
    'imp-pick': 'imp-mode', 'imp-cat': 'imp-pick', 'imp-setup': 'imp-cat', 'rev-home': 'home', 'rev-cat': 'rev-home', 'rev-level': 'rev-cat', 'rev-lib': 'rev-home', 'rev-set': 'rev-home',
    'lob-home': lobbyGame === 'werewolf' ? 'ww-mode' : 'imp-mode', wwtest: 'lob-home', leaderboard: lbFrom, character: chFrom };
  useBack(() => {
    if (!loaded) return true;
    if (screen === 'home') {
      const now = Date.now();
      if (now - lastBack.current < 2200) return false;          // second swipe: let the system close the app
      lastBack.current = now;
      if (Platform.OS === 'android') ToastAndroid.show('Swipe back again to exit', ToastAndroid.SHORT);
      return true;
    }
    if (BACKS[screen]) { setScreen(BACKS[screen]); return true; }
    if (screen === 'imp-reveal') { setScreen('imp-setup'); return true; }
    return true;   // game screens ask for confirmation themselves; never close the app by accident
  });

  let body = null;
  if (!loaded) body = <View style={s.center}><Text style={s.sub}>Loading…</Text></View>;
  else if (screen === 'home') body = <Home go={(sc) => { if (sc === 'leaderboard') setLbFrom('home'); setScreen(sc); }} onNew={() => setScreen('ww-mode')} onImpostor={() => setScreen('imp-mode')} onReverse={() => setScreen('rev-home')} muted={muted} onToggleMute={toggleMute} />;
  else if (screen === 'library') body = <Library players={players} setPlayers={setPlayers} onBack={() => setScreen('home')} />;
  else if (screen === 'roles') body = <Roles roles={roles} setRoles={setRoles} onBack={() => setScreen('home')} />;
  else if (screen === 'pick') body = (
    <PickPlayers players={players} selected={selected} setSelected={setSelected}
      onBack={() => setScreen('home')}
      onNext={() => { setCounts(suggestCounts(selectedPlayers.length, roles)); setScreen('assign'); }}
      goLibrary={() => setScreen('library')} />
  );
  else if (screen === 'assign') body = (
    <AssignRoles roles={roles} counts={counts} setCounts={setCounts} total={selectedPlayers.length}
      onBack={() => setScreen('pick')}
      onReset={() => setCounts(suggestCounts(selectedPlayers.length, roles))}
      onStart={() => {
        const pool = [];
        roles.forEach((r) => { for (let i = 0; i < (counts[r.id] || 0); i++) pool.push(r); });
        const shuffled = shuffle(pool);
        const asg = selectedPlayers.map((p, i) => ({ player: p, role: shuffled[i], alive: true }));
        // an Executioner gets a random target (any other player)
        const withTargets = asg.map((a) => {
          if (!a.role.winOnTarget) return a;
          const others = asg.filter((x) => x.player.id !== a.player.id);
          return others.length ? { ...a, target: others[Math.floor(Math.random() * others.length)].player.id } : a;
        });
        setGame({ assignments: withTargets });
        setSnapInit(null);
        setScreen('reveal');
      }} />
  );
  else if (screen === 'reveal' && game) body = (
    <RevealRoles game={game}
      onCancel={() => { setGame(null); setScreen('assign'); }}
      onDone={() => setScreen('game')} />
  );
  else if (screen === 'imp-pick') body = (
    <PickPlayers title="Impostor – Players" min={3} players={players} selected={selected} setSelected={setSelected}
      onBack={() => setScreen('home')}
      onNext={() => { setImp({ ...imp, count: Math.min(Math.max(1, imp.count), selectedPlayers.length) }); setScreen('imp-cat'); }}
      goLibrary={() => setScreen('library')} />
  );
  else if (screen === 'imp-cat') body = (
    <ImpCategories custom={customWords} picked={imp.cats} setPicked={(m) => setImp({ ...imp, cats: m })} onSaveCustom={saveCustom}
      onBack={() => setScreen('imp-pick')} onNext={() => setScreen('imp-setup')} />
  );
  else if (screen === 'imp-setup') body = (
    <ImpSetup n={selectedPlayers.length} count={Math.min(imp.count, selectedPlayers.length)} setCount={(c) => setImp({ ...imp, count: c })}
      hints={imp.hints} setHints={(v) => setImp({ ...imp, hints: v })} mins={imp.mins || 3} setMins={(v) => setImp({ ...imp, mins: v })} seeCat={!!imp.seeCat} setSeeCat={(v) => setImp({ ...imp, seeCat: v })} seeMates={imp.seeMates} setSeeMates={(v) => setImp({ ...imp, seeMates: v })}
      onBack={() => setScreen('imp-cat')} onStart={startImpostor} />
  );
  else if (screen === 'imp-reveal' && imp.deal) body = (
    <ImpReveal deal={imp.deal} onCancel={() => setScreen('imp-setup')} onDone={() => setScreen('imp-play')} />
  );
  else if (screen === 'imp-play' && imp.deal) body = (
    <ImpPlay deal={imp.deal} onAgain={startImpostor} onSettings={() => setScreen('imp-setup')} onExit={() => { setImp({ ...imp, deal: null }); setScreen('home'); }} />
  );
  else if (screen === 'guide') body = <Guide roles={roles} onBack={() => setScreen('home')} />;
  else if (screen === 'ww-mode') body = <ModeChoice title="Werewolf" accent="#e0952b" blurb="How do you want to play?" modTitle="Moderator mode" modSub="One phone, one moderator. The moderator runs the night and everybody plays around the table." onBack={() => setScreen('home')} onModerator={() => { setSelected({}); setScreen('pick'); }} onLobby={() => { setLobbyGame('werewolf'); setScreen('lob-home'); }} />;
  else if (screen === 'imp-mode') body = <ModeChoice title="Impostor" accent="#b3303f" blurb="How do you want to play?" modTitle="Pass the phone" modSub="One phone is passed around the table. Each player secretly sees their word, or that they are the impostor." onBack={() => setScreen('home')} onModerator={() => { setSelected({}); setScreen('imp-pick'); }} onLobby={() => { setLobbyGame('impostor'); setScreen('lob-home'); }} />;
  else if (screen === 'account') body = <AccountScreen onBack={() => setScreen('home')} onLeaderboard={() => { setLbFrom('account'); setScreen('leaderboard'); }} onCharacter={() => { setChFrom('account'); setScreen('character'); }} />;
  else if (screen === 'character') body = <CharacterScreen onBack={() => setScreen(chFrom)} />;
  else if (screen === 'leaderboard') body = <LeaderboardScreen onBack={() => setScreen(lbFrom)} />;
  else if (screen === 'lob-home') body = <LobbyHome game={lobbyGame} onBack={() => setScreen(lobbyGame === 'werewolf' ? 'ww-mode' : 'imp-mode')} onAccount={() => setScreen('account')} onCharacter={() => { setChFrom('lob-home'); setScreen('character'); }} onTest={() => setScreen('wwtest')} onEnter={(l) => { setLobby(l); setScreen('lob-room'); }} />;
  else if (screen === 'wwtest') body = <TestSetup roles={roles} onBack={() => setScreen('lob-home')} onStart={(sess, opts) => { setTestBackend(sess.hostApi); TEST.active = true; TEST.myRole = opts.myRole; setTestSess({ ...sess, opts }); setLobby({ code: sess.code, name: 'You' }); setScreen('lob-room'); }} />;
  else if (screen === 'lob-room' && lobby) body = (
    <View style={{ flex: 1 }}>
      {!!testSess && <View style={{ backgroundColor: '#7a4fd8', paddingVertical: 3 }}><Text style={{ color: '#fff', textAlign: 'center', fontSize: 11, fontWeight: '800' }}>TEST MODE — computer players, nothing is saved</Text></View>}
      <LobbyRoom lobby={lobby} roles={roles} onExit={() => { setLobby(null); if (testSess) { endTest(); setScreen('lob-home'); } else setScreen('home'); }} />
    </View>
  );
  else if (screen === 'rev-home') body = <RevMenu count={revLib.clips.length} onBack={() => setScreen('home')} onPlay={() => setScreen('rev-cat')} onLibrary={() => setScreen('rev-lib')} onSettings={() => setScreen('rev-set')} />;
  else if (screen === 'rev-set') body = <RevSettingsScreen set={revSet} onChange={changeRevSet} onBack={() => setScreen('rev-home')} />;
  else if (screen === 'rev-lib') body = <RevLibrary clips={revLib.clips} settings={revSet} onSettings={changeRevSet} onAdd={revLib.add} onRename={revLib.rename} onRemove={revLib.remove} onBack={() => setScreen('rev-home')} />;
  else if (screen === 'rev-cat') body = (
    <ImpCategories title="Reverse Game" hideCustom custom={[]} cats={revCats} hint="Pick one or more categories. You choose the difficulty next." picked={rev.cats} setPicked={(m) => setRev({ ...rev, cats: m })} onSaveCustom={() => {}}
      onBack={() => setScreen('rev-home')} onNext={() => setScreen('rev-level')} />
  );
  else if (screen === 'rev-level') body = (
    <RevLevel cats={rev.cats} level={rev.level || 'easy'} onLevel={(l) => setRev({ ...rev, level: l })} onBack={() => setScreen('rev-cat')} onStart={startReverse} />
  );
  else if (screen === 'rev-play' && rev.word) body = (
    <ReverseGame word={rev.word} category={rev.category} settings={revSet} onSettings={changeRevSet} onSaveClips={revLib.add}
      onNewWord={startReverse} onCategory={() => setScreen('rev-cat')} onLevel={() => setScreen('rev-level')}
      onExit={() => { setRev({ ...rev, word: null }); setScreen('rev-home'); }} />
  );
  else if (screen === 'game' && game) body = (
    <Game game={game} setGame={setGame} roles={roles} snap={snapInit}
      registerSnap={(f) => { snapGetter.current = f; }} onPersist={schedulePersist}
      onExit={() => { setSnapInit(null); setGame(null); setScreen('home'); }} onRematch={() => { setSnapInit(null); setGame(null); setScreen('assign'); }} onAward={awardGains} />
  );

  if (loaded && screen === 'home') {
    return (
      <View style={{ flex: 1, backgroundColor: '#000', paddingBottom: insets.bottom }}>
        <StatusBar style="light" translucent />
        <Screen key={screen + loaded}>{body}</Screen>
      </View>
    );
  }

  return (
    <SafeAreaView style={[s.safe, { paddingBottom: insets.bottom }]}>
      <StatusBar style="light" />
      <Screen key={screen + loaded}>{body}</Screen>
    </SafeAreaView>
  );
}

/* ---------- home ---------- */
function Home({ go, onNew, onImpostor, onReverse, muted, onToggleMute }) {
  const zoom = useRef(new Animated.Value(0)).current;
  useEffect(() => {   // slow "breathing" zoom on the wallpaper
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(zoom, { toValue: 1, duration: 12000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.timing(zoom, { toValue: 0, duration: 12000, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, []);
  return (
    <View style={{ flex: 1, overflow: 'hidden', backgroundColor: '#000' }}>
      <Animated.Image source={WALLPAPER} resizeMode="cover"
        style={[StyleSheet.absoluteFill, { width: '100%', height: '100%', transform: [{ scale: zoom.interpolate({ inputRange: [0, 1], outputRange: [1, 1.07] }) }] }]} />
      <TouchableOpacity onPress={onToggleMute} style={s.muteBtn} activeOpacity={0.8}>
        <Text style={{ fontSize: 20 }}>{muted ? '🔇' : '🔊'}</Text>
      </TouchableOpacity>
      <View style={{ flex: 1, justifyContent: 'flex-end', padding: 20, paddingBottom: Platform.OS === 'ios' ? 134 : 118 }}>
        <View>
          <FadeUp delay={150} dy={30} style={{ alignItems: 'stretch' }}><Btn title="Werewolf Game" onPress={onNew} style={[s.wide, { backgroundColor: '#e0952b' }]} /></FadeUp>
          <FadeUp delay={260} dy={30} style={{ alignItems: 'stretch' }}><Btn title="Impostor Game" onPress={onImpostor} style={[s.wide, { backgroundColor: '#b3303f' }]} /></FadeUp>
          {Platform.OS !== 'web' && <FadeUp delay={370} dy={30} style={{ alignItems: 'stretch' }}><Btn title="Reverse Game" onPress={onReverse} style={[s.wide, { backgroundColor: '#2f8f83' }]} /></FadeUp>}
          <FadeUp delay={480} dy={30} style={{ alignItems: 'stretch' }}>
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
              <View style={{ flex: 1 }}><Btn title="Players Library" kind="ghost" onPress={() => go('library')} style={s.menuGhost} /></View>
              <View style={{ flex: 1 }}><Btn title="Available Roles" kind="ghost" onPress={() => go('roles')} style={s.menuGhost} /></View>
            </View>
          </FadeUp>
          <FadeUp delay={590} dy={30} style={{ alignItems: 'stretch' }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Btn title="Guide" onPress={() => go('guide')} style={{ backgroundColor: '#6a4fd6', paddingHorizontal: 4 }} /></View>
              <View style={{ flex: 1.4 }}><Btn title="Leaderboard" onPress={() => go('leaderboard')} style={{ backgroundColor: '#b3303f', paddingHorizontal: 4 }} /></View>
              <View style={{ flex: 1 }}><Btn title="Account" onPress={() => go('account')} style={{ backgroundColor: '#3a6fd8', paddingHorizontal: 4 }} /></View>
            </View>
          </FadeUp>
        </View>
      </View>
      <Text pointerEvents="none" style={{ position: 'absolute', bottom: 6, left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.65)', fontSize: 11, fontWeight: '700' }}>Version {APP_VERSION}.{UPDATE_NO}</Text>
    </View>
  );
}

/* ---------- players library ---------- */
function Library({ players, setPlayers, onBack }) {
  const [editing, setEditing] = useState(null); // {id?, name, photo}
  const save = () => {
    const name = editing.name.trim();
    if (!name) return Alert.alert('Name required');
    if (editing.id) setPlayers(players.map((p) => (p.id === editing.id ? { ...p, name, photo: editing.photo } : p)));
    else setPlayers([...players, { id: uid(), name, photo: editing.photo }]);
    setEditing(null);
  };
  const remove = (p) => Alert.alert('Delete player', `Remove ${p.name}?`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => setPlayers(players.filter((x) => x.id !== p.id)) },
  ]);
  return (
    <View style={{ flex: 1 }}>
      <Header title="Players Library" onBack={onBack} right={<TouchableOpacity onPress={() => setEditing({ name: '', photo: null })}><Text style={s.link}>＋ Add</Text></TouchableOpacity>} />
      <FlatList
        data={players} keyExtractor={(p) => p.id} contentContainerStyle={{ padding: 16 }}
        ListEmptyComponent={<Text style={[s.sub, { textAlign: 'center', marginTop: 40 }]}>No players yet. Tap “＋ Add”.</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity style={s.row} onPress={() => setEditing({ ...item })} onLongPress={() => remove(item)}>
            <Avatar uri={item.photo} fallback={item.name[0]?.toUpperCase()} size={76} />
            <View style={{ flex: 1 }}>
              <Text style={[s.rowText, { fontSize: 20 }]}>{item.name}</Text>
              <Text style={[s.sub, { color: '#ffd66b', marginTop: 2 }]}>⭐ {item.rating || 0}</Text>
            </View>
            <Text style={s.sub}>Edit ›</Text>
          </TouchableOpacity>
        )}
      />
      <Text style={[s.sub, { textAlign: 'center', padding: 8 }]}>Tap to edit · Long-press to delete</Text>
      <Modal visible={!!editing} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <View style={s.modalWrap}>
          <View style={s.modal}>
            {editing && (<>
              <Text style={[s.title, { marginBottom: 12 }]}>{editing.id ? 'Edit Player' : 'Add Player'}</Text>
              <TouchableOpacity onPress={async () => { const u = await pickImage(); if (u) setEditing({ ...editing, photo: u }); }} style={{ alignSelf: 'center', alignItems: 'center' }}>
                <Avatar uri={editing.photo} fallback="📷" size={110} />
                <Text style={[s.link, { textAlign: 'center', marginTop: 6 }]}>{editing.photo ? 'Change picture' : 'Upload picture'}</Text>
              </TouchableOpacity>
              <TextInput style={s.input} placeholder="Player name" placeholderTextColor="#777" value={editing.name} onChangeText={(t) => setEditing({ ...editing, name: t })} />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Btn title="Cancel" kind="ghost" sfx="deny" onPress={() => setEditing(null)} style={{ flex: 1 }} />
                <Btn title="Save" onPress={save} style={{ flex: 1 }} />
              </View>
              {editing.id && <Btn title="Delete player" kind="danger" sfx="deny" onPress={() => { const p = editing; setEditing(null); remove(p); }} style={{ marginTop: 10 }} />}
            </>)}
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ---------- available roles ---------- */
const SwitchRow = ({ title, sub, value, onChange }) => (
  <View style={[s.row, { marginTop: 6 }]}>
    <View style={{ flex: 1 }}>
      <Text style={s.rowText}>{title}</Text>
      {!!sub && <Text style={s.sub}>{sub}</Text>}
    </View>
    <Switch value={!!value} onValueChange={onChange} />
  </View>
);
const StepRow = ({ label, value, onChange, min = 0, max = 9, step = 1, format }) => (
  <>
    <Text style={s.label}>{label}</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
      <TouchableOpacity style={s.stepper} onPress={() => onChange(Math.max(min, value - step))}><Text style={s.stepText}>−</Text></TouchableOpacity>
      <Text style={s.rowText}>{format ? format(value) : value}</Text>
      <TouchableOpacity style={s.stepper} onPress={() => onChange(Math.min(max, value + step))}><Text style={s.stepText}>＋</Text></TouchableOpacity>
    </View>
  </>
);

function Roles({ roles, setRoles, onBack }) {
  const [editing, setEditing] = useState(null);
  const save = () => {
    const name = editing.name.trim();
    if (!name) return Alert.alert('Name required');
    const clean = { ...editing, name, nightPrompt: (editing.nightPrompt || '').trim() };
    if (editing.id) setRoles(roles.map((r) => (r.id === editing.id ? { ...r, ...clean } : r)));
    else setRoles([...roles, { ...clean, id: uid(), builtIn: false }]);
    setEditing(null);
  };
  const remove = (r) => {
    if (r.id === 'villager') return Alert.alert('Villager is required and cannot be deleted.');
    Alert.alert('Delete role', `Remove ${r.name}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { setRoles(roles.filter((x) => x.id !== r.id)); setEditing(null); } },
    ]);
  };
  const blank = { name: '', team: 'Townie', desc: '', icon: null, hasAction: false, order: 50, targets: 1, nightPrompt: '', canTargetSame: true, ratingGain: 10, winOnVote: false, winOnTarget: false, uses: 0, startNight: 1, actsWhenDead: false, selfAction: false, targetDead: false, perHolder: false, onDeathKill: false };
  return (
    <View style={{ flex: 1 }}>
      <Header title="Available Roles" onBack={onBack} right={<TouchableOpacity onPress={() => setEditing(blank)}><Text style={s.link}>＋ Add</Text></TouchableOpacity>} />
      <FlatList
        data={roles} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 16 }}
        renderItem={({ item }) => (
          <TouchableOpacity style={s.row} onPress={() => setEditing({ ...item })} onLongPress={() => remove(item)}>
            <RoleAvatar role={item} size={76} />
            <View style={{ flex: 1 }}>
              <Text style={[s.rowText, { fontSize: 19 }]}>{item.name}{item.hasAction ? '  🌙' : ''}</Text>
              <Text style={s.sub} numberOfLines={2}>{item.desc}</Text>
              <Text style={[s.sub, { color: '#ffd66b', marginTop: 2 }]}>⭐ +{item.ratingGain ?? 10} on win{item.winOnVote ? ' · wins if voted out' : ''}{item.winOnTarget ? ' · wins if its target is voted out' : ''}</Text>
            </View>
            <Tag team={item.team} />
          </TouchableOpacity>
        )}
      />
      <Text style={[s.sub, { textAlign: 'center', padding: 8 }]}>🌙 = has a night action · Tap to edit</Text>
      <Modal visible={!!editing} transparent animationType="slide" onRequestClose={() => setEditing(null)}>
        <View style={s.modalWrap}>
          <View style={s.modal}>
            {editing && (<>
              <Text style={[s.title, { marginBottom: 10, textAlign: 'center' }]}>{editing.id ? 'Edit Role' : 'Add Role'}</Text>
              <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 12 }}>
                <TouchableOpacity onPress={async () => { const u = await pickImage(); if (u) setEditing({ ...editing, icon: u }); }} style={{ alignSelf: 'center', alignItems: 'center' }}>
                  <RoleAvatar role={editing} size={110} />
                  <Text style={[s.link, { textAlign: 'center', marginTop: 6 }]}>{editing.icon ? 'Change picture' : 'Upload picture / icon'}</Text>
                </TouchableOpacity>
                {editing.icon && <TouchableOpacity onPress={() => setEditing({ ...editing, icon: null })}><Text style={[s.sub, { textAlign: 'center' }]}>Remove my picture (use default)</Text></TouchableOpacity>}
                <Text style={s.label}>Name</Text>
                <TextInput style={s.input} placeholder="Role name" placeholderTextColor="#777" value={editing.name} onChangeText={(t) => setEditing({ ...editing, name: t })} />
                <Text style={s.label}>Category</Text>
                <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
                  {['Townie', 'Villain', 'Neutral'].map((t) => (
                    <TouchableOpacity key={t} onPress={() => setEditing({ ...editing, team: t })}
                      style={[s.chip, editing.team === t && (t === 'Townie' ? s.chipTown : t === 'Villain' ? s.chipVill : s.chipNeut)]}>
                      <Text style={s.btnText}>{t}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <Text style={s.label}>Description</Text>
                <TextInput style={[s.input, { height: 90, textAlignVertical: 'top' }]} multiline placeholder="What does this role do?" placeholderTextColor="#777" value={editing.desc} onChangeText={(t) => setEditing({ ...editing, desc: t })} />

                <Text style={s.label}>Rating gained when this role wins</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
                  <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, ratingGain: Math.max(0, (editing.ratingGain ?? 10) - 5) })}><Text style={s.stepText}>−</Text></TouchableOpacity>
                  <Text style={s.rowText}>⭐ +{editing.ratingGain ?? 10}</Text>
                  <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, ratingGain: Math.min(100, (editing.ratingGain ?? 10) + 5) })}><Text style={s.stepText}>＋</Text></TouchableOpacity>
                </View>
                <SwitchRow title="Wins if voted out" sub="Like the Jester: shares the win with the winning team if voted out in the day"
                  value={editing.winOnVote} onChange={(v) => setEditing({ ...editing, winOnVote: v })} />
                <SwitchRow title="Takes someone down when it dies" sub="Like the Avenger: picks a player to kill as soon as it is killed or voted out (once per Uses)"
                  value={editing.onDeathKill} onChange={(v) => setEditing({ ...editing, onDeathKill: v })} />
                <SwitchRow title="Wins if its target is voted out" sub="Like the Executioner: gets a random target at the start of the game"
                  value={editing.winOnTarget} onChange={(v) => setEditing({ ...editing, winOnTarget: v })} />

                <View style={[s.row, { marginTop: 6 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowText}>Has a night action</Text>
                    <Text style={s.sub}>Moderator wakes this role up each night</Text>
                  </View>
                  <Switch value={!!editing.hasAction} onValueChange={(v) => setEditing({ ...editing, hasAction: v })} />
                </View>
                {editing.hasAction && (<>
                  <Text style={s.label}>Night order (lower wakes up first)</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
                    <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, order: Math.max(1, (editing.order ?? 50) - 1) })}><Text style={s.stepText}>−</Text></TouchableOpacity>
                    <Text style={s.rowText}>{editing.order ?? 50}</Text>
                    <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, order: (editing.order ?? 50) + 1 })}><Text style={s.stepText}>＋</Text></TouchableOpacity>
                  </View>
                  <Text style={s.label}>Players chosen each night</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 6 }}>
                    <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, targets: Math.max(1, (editing.targets ?? 1) - 1) })}><Text style={s.stepText}>−</Text></TouchableOpacity>
                    <Text style={s.rowText}>{editing.targets ?? 1}</Text>
                    <TouchableOpacity style={s.stepper} onPress={() => setEditing({ ...editing, targets: Math.min(3, (editing.targets ?? 1) + 1) })}><Text style={s.stepText}>＋</Text></TouchableOpacity>
                  </View>
                  <View style={[s.row, { marginTop: 6 }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={s.rowText}>Can choose same-role players</Text>
                      <Text style={s.sub}>Turn off so e.g. werewolves can't pick each other</Text>
                    </View>
                    <Switch value={editing.canTargetSame !== false} onValueChange={(v) => setEditing({ ...editing, canTargetSame: v })} />
                  </View>
                  <StepRow label="Uses per game (0 = unlimited)" value={editing.uses ?? 0} min={0} max={9} onChange={(v) => setEditing({ ...editing, uses: v })} />
                  <StepRow label="First night it can act" value={editing.startNight ?? 1} min={1} max={9} onChange={(v) => setEditing({ ...editing, startNight: v })} />
                  <SwitchRow title="No player target" sub="Moderator only asks use it or skip (like the Veteran's alert)"
                    value={editing.selfAction} onChange={(v) => setEditing({ ...editing, selfAction: v })} />
                  <SwitchRow title="Acts after death" sub="Wakes up only once the player is dead (like the Avenger)"
                    value={editing.actsWhenDead} onChange={(v) => setEditing({ ...editing, actsWhenDead: v })} />
                  <SwitchRow title="Picks a dead player" sub="Aimed at dead players (like the Retributionist)"
                    value={editing.targetDead} onChange={(v) => setEditing({ ...editing, targetDead: v })} />
                  <SwitchRow title="One target per player" sub="If 2 players have this role, they pick 2 targets (like the Hunter)"
                    value={editing.perHolder} onChange={(v) => setEditing({ ...editing, perHolder: v })} />
                  <Text style={s.label}>What the moderator asks at night</Text>
                  <TextInput style={[s.input, { height: 70, textAlignVertical: 'top' }]} multiline placeholder="e.g. Doctor, wake up. Who do you want to protect?" placeholderTextColor="#777" value={editing.nightPrompt} onChangeText={(t) => setEditing({ ...editing, nightPrompt: t })} />
                </>)}
              </ScrollView>

              {/* fixed at the bottom */}
              <View style={s.modalFooter}>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <Btn title="Cancel" kind="ghost" sfx="deny" onPress={() => setEditing(null)} style={{ flex: 1 }} />
                  <Btn title="Save" onPress={save} style={{ flex: 1 }} />
                </View>
                {editing.id && editing.id !== 'villager' && <Btn title="Delete role" kind="danger" sfx="deny" onPress={() => remove(editing)} style={{ marginTop: 10 }} />}
              </View>
            </>)}
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ---------- card grid helper ---------- */
const useGrid = () => {
  const { width } = useWindowDimensions();
  const cols = width >= 700 ? 4 : 3;
  const gap = 10;
  const cardW = Math.floor((width - 32 - gap * (cols - 1)) / cols);
  return { cols, gap, cardW };
};

/* ---------- new game: pick players (cards) ---------- */
function PickPlayers({ players, selected, setSelected, onBack, onNext, goLibrary, title = 'Select Players', min = 4 }) {
  const { cols, gap, cardW } = useGrid();
  const n = players.filter((p) => selected[p.id]).length;
  const allOn = players.length > 0 && n === players.length;
  return (
    <View style={{ flex: 1 }}>
      <Header title={title} onBack={onBack}
        right={players.length ? <TouchableOpacity onPress={() => { const m = {}; if (!allOn) players.forEach((p) => (m[p.id] = true)); setSelected(m); }}><Text style={s.link}>{allOn ? 'None' : 'All'}</Text></TouchableOpacity> : null} />
      <FlatList
        key={cols} numColumns={cols} columnWrapperStyle={{ gap }}
        data={players} keyExtractor={(p) => p.id} contentContainerStyle={{ padding: 16 }}
        ListEmptyComponent={
          <View style={{ alignItems: 'center', marginTop: 40 }}>
            <Text style={s.sub}>Your library is empty.</Text>
            <Btn title="Add players" onPress={goLibrary} style={{ marginTop: 12 }} />
          </View>}
        renderItem={({ item }) => {
          const on = !!selected[item.id];
          return (
            <Bounce trigger={on} style={{ width: cardW, marginBottom: gap }}>
              <TouchableOpacity activeOpacity={0.85} style={[s.card, on && s.cardOn]}
                onPress={() => setSelected({ ...selected, [item.id]: !on })}>
                <View>
                  <Avatar uri={item.photo} fallback={item.name[0]?.toUpperCase()} size={Math.min(72, cardW - 40)} />
                  {on && <PopIn from={0.1} style={s.badge}><Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text></PopIn>}
                </View>
                <Text style={s.cardName} numberOfLines={1}>{item.name}</Text>
                <Text style={[s.sub, { color: '#ffd66b', fontSize: 12 }]}>⭐ {item.rating || 0}</Text>
              </TouchableOpacity>
            </Bounce>
          );
        }}
      />
      <View style={s.footer}>
        <Text style={[s.sub, { textAlign: 'center', marginBottom: 8 }]}>{n} player{n === 1 ? '' : 's'} selected (min {min})</Text>
        <Btn title="Next" onPress={onNext} disabled={n < min} />
      </View>
    </View>
  );
}

/* ---------- new game: assign roles (cards) ---------- */
function AssignRoles({ roles, counts, setCounts, total, onBack, onReset, onStart }) {
  const { cols, gap, cardW } = useGrid();
  const sum = Object.values(counts).reduce((a, b) => a + b, 0);
  const sumOk = sum === total;
  const wolves = roles.filter((r) => r.team === 'Villain').reduce((a, r) => a + (counts[r.id] || 0), 0);
  const townies = roles.filter((r) => r.team === 'Townie').reduce((a, r) => a + (counts[r.id] || 0), 0);
  const ok = sumOk && wolves >= 1 && townies >= 1;
  const change = (id, d) => setCounts({ ...counts, [id]: Math.max(0, (counts[id] || 0) + d) });
  const CARD_ORDER = ['villager', 'doctor', 'seer', 'avenger', 'jester', 'werewolf', 'wendigo', 'skinwalker'];
  const rank = (r) => { const i = CARD_ORDER.indexOf(r.id); return i < 0 ? CARD_ORDER.length : i; };
  const cards = roles.map((r, i) => ({ r, i })).sort((x, y) => rank(x.r) - rank(y.r) || x.i - y.i).map((x) => x.r);
  return (
    <View style={{ flex: 1 }}>
      <Header title="Confirm Roles" onBack={onBack} right={<TouchableOpacity onPress={onReset}><Text style={s.link}>Auto</Text></TouchableOpacity>} />
      <View style={{ paddingHorizontal: 16 }}>
        <Text style={[s.sub, { textAlign: 'center' }]}>
          Roles set: <Text style={{ color: sumOk ? '#6ee7a8' : '#ff8a8a', fontWeight: '700' }}>{sum} / {total}</Text> players
        </Text>
      </View>
      <FlatList
        key={cols} numColumns={cols} columnWrapperStyle={{ gap }}
        data={cards} keyExtractor={(r) => r.id} contentContainerStyle={{ padding: 16 }}
        renderItem={({ item }) => {
          const c = counts[item.id] || 0;
          return (
            <Bounce trigger={c} style={{ width: cardW, marginBottom: gap }}>
            <View style={[s.card, c > 0 && s.cardOn]}>
              <RoleAvatar role={item} size={Math.min(64, cardW - 30)} />
              <Text style={s.cardName} numberOfLines={1}>{item.name}{item.hasAction ? ' 🌙' : ''}</Text>
              <View style={{ alignSelf: 'center' }}><Tag team={item.team} /></View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <TouchableOpacity style={s.miniStep} onPress={() => change(item.id, -1)}><Text style={s.stepText}>−</Text></TouchableOpacity>
                <Text style={[s.rowText, { minWidth: 20, textAlign: 'center' }]}>{c}</Text>
                <TouchableOpacity style={s.miniStep} onPress={() => change(item.id, 1)}><Text style={s.stepText}>＋</Text></TouchableOpacity>
              </View>
            </View>
            </Bounce>
          );
        }}
      />
      <View style={s.footer}>
        {!sumOk && <Text style={[s.sub, { textAlign: 'center', color: '#ff8a8a', marginBottom: 6 }]}>Total roles must equal {total}.</Text>}
        {sumOk && wolves === 0 && <Text style={[s.sub, { textAlign: 'center', color: '#ff8a8a', marginBottom: 6 }]}>Add at least one Villain role (e.g. Werewolf).</Text>}
        {sumOk && wolves > 0 && townies === 0 && <Text style={[s.sub, { textAlign: 'center', color: '#ff8a8a', marginBottom: 6 }]}>Add at least one Townie role.</Text>}
        <Btn title="Confirm & Hand Out Roles" onPress={onStart} disabled={!ok} />
      </View>
    </View>
  );
}

/* ---------- pass the device: each player checks their own role ---------- */
function RevealRoles({ game, onCancel, onDone }) {
  useBack(() => { Alert.alert('Cancel role reveal?', 'Roles will be dealt again next time.', [{ text: 'Keep going', style: 'cancel' }, { text: 'Cancel', style: 'destructive', onPress: onCancel }]); return true; });
  const [i, setI] = useState(0);
  const [stage, setStage] = useState('pass');   // 'pass' -> 'role' -> (next player) ... -> 'ready'
  const total = game.assignments.length;
  const a = game.assignments[i];
  const last = i === total - 1;
  const villain = a.role.team === 'Villain';
  const neutral = a.role.team === 'Neutral';
  const targetA = a.target ? game.assignments.find((x) => x.player.id === a.target) : null;   // Executioner's target

  const confirmCancel = () =>
    Alert.alert('Cancel role reveal?', 'Roles will be dealt again next time.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Cancel', style: 'destructive', onPress: onCancel },
    ]);

  const next = () => {
    if (last) setStage('ready');
    else { setStage('pass'); setI(i + 1); }
  };

  return (
    <View style={{ flex: 1 }}>
      <Header title={stage === 'ready' ? 'Ready to start' : `Player ${i + 1} / ${total}`} onBack={confirmCancel} />
      {/* every stage uses the same scroll layout so the content always starts at the top */}
      <ScrollView contentContainerStyle={s.revealWrap}>

        {/* 1) the next player slides in from the right ("passing the device") */}
        {stage === 'pass' && (
          <FadeUp key={`pass-${i}`} dx={110} dy={0} duration={450} style={{ width: '100%' }}>
            <Text style={[s.sub, { marginBottom: 10 }]}>Pass the device to</Text>
            <Bob><PopIn delay={150} from={0.2}><Avatar uri={a.player.photo} fallback={a.player.name[0]?.toUpperCase()} size={150} /></PopIn></Bob>
            <Text style={[s.title, { fontSize: 34, marginTop: 14 }]}>{a.player.name}</Text>
            <View style={{ height: 26 }} />
            <Text style={[s.sub, { textAlign: 'center', marginVertical: 18 }]}>Make sure nobody else is looking at the screen.</Text>
            <Btn title="Show my role" onPress={() => setStage('role')} style={s.wide} />
          </FadeUp>
        )}

        {/* 2) the role image flips + pops out with a glow and sparkles */}
        {stage === 'role' && (
          <View key={`role-${i}`} style={{ alignItems: 'center', width: '100%' }}>
            <FadeUp dy={8}><Text style={[s.sub, { marginBottom: 10 }]}>{a.player.name}, your role is</Text></FadeUp>
            <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
              <Glow color={villain ? '#ff4d5e' : neutral ? '#ffcf70' : '#3ddc97'} size={200} />
              <Burst emoji={villain ? '🔥' : neutral ? '🃏' : '✨'} />
              <FlipIn delay={100}><RoleAvatar role={a.role} size={150} /></FlipIn>
            </View>
            <FadeUp delay={450}><Text style={[s.title, { fontSize: 34, marginTop: 14 }]}>{a.role.name}</Text></FadeUp>
            <FadeUp delay={550}><Tag team={a.role.team} /></FadeUp>
            <FadeUp delay={700}><Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', marginVertical: 18 }]}>{a.role.desc || 'No description.'}</Text></FadeUp>
            {a.role.hasAction && <FadeUp delay={850}><Text style={[s.sub, { textAlign: 'center', marginBottom: 14 }]}>🌙 You will be woken up at night by the moderator.</Text></FadeUp>}
            {!!targetA && <FadeUp delay={850}><Text style={[s.rowText, { textAlign: 'center', color: '#ffd66b', marginBottom: 14 }]}>🎯 Your target: {targetA.player.name}</Text></FadeUp>}
            <FadeUp delay={950} style={{ width: '100%' }}>
              <Btn title={last ? 'Hide my role' : 'Hide role & pass to next player'} onPress={next} style={s.wide} />
            </FadeUp>
          </View>
        )}

        {/* 3) last confirmation before Night 1 */}
        {stage === 'ready' && (
          <View key="ready" style={{ alignItems: 'center', width: '100%' }}>
            <Bob amount={10} duration={1200}><PopIn from={0.2}><Text style={{ fontSize: 64, marginTop: 20 }}>🌙</Text></PopIn></Bob>
            <FadeUp delay={200}><Text style={[s.title, { fontSize: 30, marginTop: 14, textAlign: 'center' }]}>All roles handed out</Text></FadeUp>
            <FadeUp delay={350}>
              <Text style={[s.sub, { textAlign: 'center', marginVertical: 18, lineHeight: 21 }]}>
                Hand the device back to the moderator.{'\n\n'}When everyone has closed their eyes, the moderator starts Night 1.
              </Text>
            </FadeUp>
            <FadeUp delay={500} style={{ width: '100%' }}>
              <Btn title="Start the game (Night 1)" onPress={onDone} style={s.wide} />
            </FadeUp>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

/* ---------- IMPOSTOR game (separate from Werewolf) ---------- */
// Flow: pick players -> pick categories -> how many impostors -> pass the device (each player sees the word or "IMPOSTOR") -> discuss -> reveal.
const IMP_CUSTOM_KEY = 'ww_imp_custom_v2';       // [{ id, w, h: [hint1, hint2, hint3] }]
const IMP_CUSTOM_OLD = 'ww_imp_custom_v1';       // old format: plain list of words (no hints)
const CUSTOM_CAT = { id: 'custom', name: 'My words', emoji: '✏️' };
// a custom word is usable only when it has the word and all 3 hints
const isCompleteEntry = (e) => !!e.w && !!e.w.trim() && Array.isArray(e.h) && e.h.length >= 3 && e.h.slice(0, 3).every((x) => !!x && !!x.trim());
// Impostor mode pictures: genuine = knows the word, impostor = the impostor (replace the files in assets/impostor to change them)
const IMP_IMG = { genuine: require('./assets/impostor/genuine.png'), impostor: require('./assets/impostor/impostor.png') };
const ImpImg = ({ kind, size }) => <Image source={IMP_IMG[kind]} style={{ width: size, height: size, borderRadius: size * 0.2 }} />;

// Clockwise / counterclockwise banner (decided randomly at the start of each round)
const Direction = ({ clockwise }) => (
  <View style={{ alignItems: 'center', marginTop: 14 }}>
    <Text style={{ fontSize: 46, color: '#ffd66b' }}>{clockwise ? '↻' : '↺'}</Text>
    <Text style={[s.rowText, { color: '#ffd66b' }]}>{clockwise ? 'Clockwise' : 'Counterclockwise'}</Text>
    <Text style={[s.sub, { textAlign: 'center', marginTop: 2 }]}>
      After each clue, the turn passes to the player on {clockwise ? 'the left' : 'the right'}.
    </Text>
  </View>
);

// Full-screen editor for "My words": each word needs 3 hints
function CustomEditor({ visible, entries, onSave, onClose }) {
  const insets = useSafeAreaInsets();
  const [list, setList] = useState([]);
  useEffect(() => { if (visible) setList(entries.length ? entries.map((e) => ({ ...e, h: [...e.h] })) : [{ id: uid(), w: '', h: ['', '', ''] }]); }, [visible]);
  const upd = (i, patch) => setList(list.map((e, k) => (k === i ? { ...e, ...patch } : e)));
  const updHint = (i, j, t) => upd(i, { h: list[i].h.map((x, k) => (k === j ? t : x)) });
  const doSave = () => onSave(list.filter((e) => e.w.trim() || e.h.some((x) => x.trim())).map((e) => ({ id: e.id, w: e.w.trim(), h: e.h.map((x) => x.trim()) })));
  const save = () => {
    const bad = list.filter((e) => (e.w.trim() || e.h.some((x) => x.trim())) && !isCompleteEntry(e)).length;
    if (bad) Alert.alert('Missing hints', `${bad} word${bad === 1 ? '' : 's'} need a word and 3 hints. Incomplete words are skipped in the game.`, [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Save anyway', onPress: doSave },
    ]);
    else doSave();
  };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={{ flex: 1, backgroundColor: '#14162b', paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight : 0, paddingBottom: insets.bottom }}>
        <Header title="My words" onBack={onClose} right={<TouchableOpacity onPress={save}><Text style={s.link}>Save</Text></TouchableOpacity>} />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
            <Text style={[s.sub, { marginBottom: 10 }]}>Type the secret word and 3 hints about it. Impostors will see the hints (never the word).</Text>
            {list.map((e, i) => (
              <View key={e.id} style={[s.row, { flexDirection: 'column', alignItems: 'stretch', gap: 0 }, !isCompleteEntry(e) && (e.w.trim() || e.h.some((x) => x.trim())) && { borderColor: '#ffcf70' }]}>
                <Text style={s.label}>Word {i + 1}</Text>
                <TextInput style={s.input} placeholder="Secret word (e.g. Dog)" placeholderTextColor="#777" value={e.w} onChangeText={(t) => upd(i, { w: t })} />
                {[0, 1, 2].map((j) => (
                  <TextInput key={j} style={s.input} placeholder={`Hint ${j + 1}`} placeholderTextColor="#777" value={e.h[j]} onChangeText={(t) => updHint(i, j, t)} />
                ))}
                <TouchableOpacity onPress={() => setList(list.filter((_, k) => k !== i))} style={{ alignSelf: 'flex-end', paddingVertical: 4 }}>
                  <Text style={[s.link, { color: '#ff8a8a' }]}>Delete</Text>
                </TouchableOpacity>
              </View>
            ))}
            <Btn title="＋ Add another word" kind="ghost" onPress={() => setList([...list, { id: uid(), w: '', h: ['', '', ''] }])} />
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function ImpCategories({ custom, picked, setPicked, onSaveCustom, onBack, onNext, title = 'Choose Categories', hideCustom = false, cats = null, header = null, hint = 'Pick one or more. The secret word is chosen randomly from them.' }) {
  const { cols, gap, cardW } = useGrid();
  const [editing, setEditing] = useState(false);
  const ready = custom.filter(isCompleteEntry).map((e) => ({ w: e.w.trim(), h: e.h.map((x) => x.trim()) }));
  const all = hideCustom ? [...(cats || IMPOSTOR_CATEGORIES)] : [...IMPOSTOR_CATEGORIES, { ...CUSTOM_CAT, words: ready }];
  const chosen = all.filter((c) => picked[c.id]);
  const total = chosen.reduce((a, c) => a + c.words.length, 0);
  const allOn = chosen.length === all.length;
  return (
    <View style={{ flex: 1 }}>
      <Header title={title} onBack={onBack}
        right={<TouchableOpacity onPress={() => { const m = {}; if (!allOn) all.forEach((c) => (m[c.id] = true)); setPicked(m); }}><Text style={s.link}>{allOn ? 'None' : 'All'}</Text></TouchableOpacity>} />
      <Text style={[s.sub, { textAlign: 'center', paddingHorizontal: 16 }]}>{hint}</Text>
      <FlatList
        key={cols} numColumns={cols} columnWrapperStyle={{ gap }}
        data={all} keyExtractor={(c) => c.id} contentContainerStyle={{ padding: 16 }}
        ListHeaderComponent={header}
        ListFooterComponent={hideCustom ? null :
          <TouchableOpacity onPress={() => setEditing(true)} style={{ alignItems: 'center', paddingVertical: 6 }}>
            <Text style={s.link}>✏️ Add / edit my own words ({ready.length}{custom.length > ready.length ? `, ${custom.length - ready.length} incomplete` : ''})</Text>
          </TouchableOpacity>}
        renderItem={({ item }) => {
          const on = !!picked[item.id];
          return (
            <Bounce trigger={on} style={{ width: cardW, marginBottom: gap }}>
              <TouchableOpacity activeOpacity={0.85} style={[s.card, on && s.cardOn]} onPress={() => setPicked({ ...picked, [item.id]: !on })}>
                <View>
                  <Text style={{ fontSize: Math.min(44, cardW - 50) }}>{item.emoji}</Text>
                  {on && <PopIn from={0.1} style={s.badge}><Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text></PopIn>}
                </View>
                <Text style={s.cardName} numberOfLines={2}>{item.name}</Text>
                <Text style={[s.sub, { fontSize: 12 }]}>{item.words.length} words</Text>
              </TouchableOpacity>
            </Bounce>
          );
        }}
      />
      <View style={s.footer}>
        <Text style={[s.sub, { textAlign: 'center', marginBottom: 8 }]}>{chosen.length} categor{chosen.length === 1 ? 'y' : 'ies'} · {total} words</Text>
        <Btn title="Next" onPress={onNext} disabled={total === 0} />
      </View>
      {!hideCustom && <CustomEditor visible={editing} entries={custom} onSave={(l) => { onSaveCustom(l); setEditing(false); }} onClose={() => setEditing(false)} />}
    </View>
  );
}

function ImpSetup({ n, count, setCount, hints, setHints, mins, setMins, seeCat, setSeeCat, seeMates, setSeeMates, onBack, onStart }) {
  const all = count === n;
  return (
    <View style={{ flex: 1 }}>
      <Header title="Impostors" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={{ alignItems: 'center', marginVertical: 12 }}>
          <Bob><ImpImg kind="impostor" size={120} /></Bob>
          <Text style={[s.sub, { marginTop: 10 }]}>How many impostors?</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 22, marginTop: 8 }}>
            <TouchableOpacity style={[s.stepper, { width: 52, height: 52, borderRadius: 26 }]} onPress={() => setCount(Math.max(1, count - 1))}><Text style={s.stepText}>−</Text></TouchableOpacity>
            <Text style={{ color: '#fff', fontSize: 54, fontWeight: '800', minWidth: 70, textAlign: 'center' }}>{count}</Text>
            <TouchableOpacity style={[s.stepper, { width: 52, height: 52, borderRadius: 26 }]} onPress={() => setCount(Math.min(n, count + 1))}><Text style={s.stepText}>＋</Text></TouchableOpacity>
          </View>
          <Text style={[s.rowText, { marginTop: 10, fontWeight: '400' }]}>{count} impostor{count === 1 ? '' : 's'} · {n - count} with the word</Text>
          <TouchableOpacity onPress={() => setCount(n)} style={{ marginTop: 8 }}><Text style={s.link}>Make everyone an impostor</Text></TouchableOpacity>
          {all && <Text style={[s.sub, { color: '#ffcf70', textAlign: 'center', marginTop: 8 }]}>Everyone is an impostor — nobody will know the word!</Text>}
        </View>
        <StepRow label="Hints shown to each impostor (0 = none, 3 recommended)" value={hints} min={0} max={5} onChange={setHints} />
        <Text style={[s.sub, { marginBottom: 10 }]}>Hints are picked at random from the word's hint list, so they differ every round.</Text>
        <SwitchRow title="Impostors see the category" sub="Off by default — the hints are usually enough" value={seeCat} onChange={setSeeCat} />
        <StepRow label="Discussion timer (minutes)" value={mins} min={1} max={15} onChange={setMins} />
        <SwitchRow title="Impostors know each other" sub="Each impostor is shown the other impostors" value={seeMates} onChange={setSeeMates} />
      </ScrollView>
      <View style={s.footer}><Btn title="Confirm & Hand Out Cards" onPress={onStart} /></View>
    </View>
  );
}

function ImpReveal({ deal, onCancel, onDone }) {
  useBack(() => { Alert.alert('Cancel?', 'A new word will be picked next time.', [{ text: 'Keep going', style: 'cancel' }, { text: 'Cancel', style: 'destructive', onPress: onCancel }]); return true; });
  const [i, setI] = useState(0);
  const [stage, setStage] = useState('pass');   // 'pass' -> 'card' -> (next player) ... -> 'ready'
  const total = deal.cards.length;
  const c = deal.cards[i];
  const last = i === total - 1;
  const mates = deal.seeMates ? deal.cards.filter((x) => x.impostor && x.player.id !== c.player.id) : [];
  const confirmCancel = () =>
    Alert.alert('Cancel?', 'A new word will be picked next time.', [
      { text: 'Keep going', style: 'cancel' },
      { text: 'Cancel', style: 'destructive', onPress: onCancel },
    ]);
  const next = () => { if (last) setStage('ready'); else { setStage('pass'); setI(i + 1); } };
  return (
    <View style={{ flex: 1 }}>
      <Header title={stage === 'ready' ? 'Ready to play' : `Player ${i + 1} / ${total}`} onBack={confirmCancel} />
      <ScrollView contentContainerStyle={s.revealWrap}>
        {stage === 'pass' && (
          <FadeUp key={`pass-${i}`} dx={110} dy={0} duration={450} style={{ width: '100%' }}>
            <Text style={[s.sub, { marginBottom: 10 }]}>Pass the device to</Text>
            <Bob><PopIn delay={150} from={0.2}><Avatar uri={c.player.photo} fallback={c.player.name[0]?.toUpperCase()} size={150} /></PopIn></Bob>
            <Text style={[s.title, { fontSize: 34, marginTop: 14 }]}>{c.player.name}</Text>
            <View style={{ height: 26 }} />
            <Text style={[s.sub, { textAlign: 'center', marginVertical: 18 }]}>Make sure nobody else is looking at the screen.</Text>
            <Btn title="Show my card" onPress={() => setStage('card')} style={s.wide} />
          </FadeUp>
        )}
        {stage === 'card' && (
          <View key={`card-${i}`} style={{ alignItems: 'center', width: '100%' }}>
            <FadeUp dy={8}><Text style={[s.rowText, { marginBottom: 6, textAlign: 'center', fontWeight: '400' }]}>{c.player.name}, you are</Text></FadeUp>
            <View style={{ width: 170, height: 150, alignItems: 'center', justifyContent: 'center' }}>
              <Glow color={c.impostor ? '#ff4d5e' : '#3ddc97'} size={210} />
              <Burst emoji={c.impostor ? '🔥' : '✨'} />
              <FlipIn delay={100}><ImpImg kind={c.impostor ? 'impostor' : 'genuine'} size={150} /></FlipIn>
            </View>
            {c.impostor ? (
              <>
                <FadeUp delay={450}><Text style={[s.title, { fontSize: 38, marginTop: 14, color: '#ff6b7a' }]}>IMPOSTOR</Text></FadeUp>
                <FadeUp delay={600}><Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', marginTop: 16 }]}>You don't know the word. Blend in!</Text></FadeUp>
                {deal.seeCat && <FadeUp delay={700}><Text style={[s.rowText, { textAlign: 'center', color: '#ffd66b', marginTop: 12 }]}>Category: {deal.category}</Text></FadeUp>}
                {c.hints.length > 0 && (
                  <FadeUp delay={750} style={{ width: '100%', marginTop: 14 }}>
                    <Text style={[s.sub, { textAlign: 'center', marginBottom: 6 }]}>Your hints about the word</Text>
                    {c.hints.map((h, k) => (
                      <View key={k} style={[s.row, { justifyContent: 'center', backgroundColor: '#2b2250', marginBottom: 8 }]}>
                        <Text style={[s.rowText, { color: '#ffd66b', textAlign: 'center' }]}>{h}</Text>
                      </View>
                    ))}
                  </FadeUp>
                )}
                {mates.length > 0 && <FadeUp delay={850}><Text style={[s.rowText, { textAlign: 'center', marginTop: 12 }]}>Other impostors: {mates.map((m) => m.player.name).join(', ')}</Text></FadeUp>}
              </>
            ) : (
              <>
                <FadeUp delay={450}><Text style={[s.title, { fontSize: 38, marginTop: 14, color: '#6ee7a8' }]}>Legitimate</Text></FadeUp>
                <FadeUp delay={550}><Text style={[s.sub, { marginTop: 14, textAlign: 'center' }]}>The secret word is</Text></FadeUp>
                <FadeUp delay={650}><Text style={[s.title, { fontSize: 40, marginTop: 6, textAlign: 'center', color: '#ffffff' }]}>{deal.word}</Text></FadeUp>
                <FadeUp delay={800}><Text style={[s.rowText, { textAlign: 'center', color: '#ffd66b', marginTop: 12 }]}>Category: {deal.category}</Text></FadeUp>
              </>
            )}
            <FadeUp delay={1000} style={{ width: '100%', marginTop: 26 }}>
              <Btn title={last ? 'Hide my card' : 'Hide card & pass to next player'} onPress={next} style={s.wide} />
            </FadeUp>
          </View>
        )}
        {stage === 'ready' && (
          <View key="ready" style={{ alignItems: 'center', width: '100%' }}>
            <Bob amount={10} duration={1200}><PopIn from={0.2}><View style={{ marginTop: 20 }}><ImpImg kind="genuine" size={120} /></View></PopIn></Bob>
            <FadeUp delay={200}><Text style={[s.title, { fontSize: 30, marginTop: 14, textAlign: 'center' }]}>Everyone has their card</Text></FadeUp>
            <FadeUp delay={350}>
              <Text style={[s.sub, { textAlign: 'center', marginTop: 18, lineHeight: 21 }]}>Put the device in the middle of the table.</Text>
              <Direction clockwise={deal.clockwise} />
              <View style={{ height: 18 }} />
            </FadeUp>
            <FadeUp delay={500} style={{ width: '100%' }}><Btn title="Start the round" onPress={onDone} style={s.wide} /></FadeUp>
          </View>
        )}
      </ScrollView>
    </View>
  );
}

function ImpPlay({ deal, onAgain, onSettings, onExit }) {
  useBack(() => { Alert.alert('End round?', 'Return to the main menu?', [{ text: 'Cancel', style: 'cancel' }, { text: 'End', style: 'destructive', onPress: onExit }]); return true; });
  const [shown, setShown] = useState(false);
  const total = (deal.mins || 3) * 60;
  const [left, setLeft] = useState(total);
  const [running, setRunning] = useState(true);
  useEffect(() => { setShown(false); setLeft((deal.mins || 3) * 60); setRunning(true); }, [deal]);
  useEffect(() => {
    if (!running || shown) return undefined;
    const t = setInterval(() => setLeft((l) => { if (l <= 1) { setRunning(false); return 0; } return l - 1; }), 1000);
    return () => clearInterval(t);
  }, [running, shown]);
  return (
    <View style={{ flex: 1 }}>
      <Header title={shown ? 'Result' : 'Discussion'} onBack={() => Alert.alert('End round?', 'Return to the main menu?', [{ text: 'Cancel', style: 'cancel' }, { text: 'End', style: 'destructive', onPress: onExit }])} />
      <ScrollView contentContainerStyle={{ padding: 20, alignItems: 'center' }}>
        {!shown ? (
          <>
            <Bob><View style={{ marginTop: 4 }}><ImpImg kind="genuine" size={100} /></View></Bob>
            <Text style={[s.title, { fontSize: 26, textAlign: 'center', marginTop: 10 }]}>{deal.first.name} starts!</Text>
            <Text style={{ fontSize: 54, color: left === 0 ? '#ff6b7a' : '#fff', fontWeight: '800', fontVariant: ['tabular-nums'], marginTop: 8 }}>{mmss(left)}</Text>
            <Text style={s.sub}>{left === 0 ? "Time's up — vote!" : running ? 'Discussion time' : 'Paused'}</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <Btn title={running ? 'Pause' : 'Resume'} kind="ghost" sfx="none" disabled={left === 0} onPress={() => setRunning(!running)} style={s.small} />
              <Btn title="+1 min" kind="ghost" sfx="none" onPress={() => { setLeft(left + 60); if (left === 0) setRunning(true); }} style={s.small} />
              <Btn title="Reset" kind="ghost" sfx="none" onPress={() => { setLeft(total); setRunning(false); }} style={s.small} />
            </View>
            <Direction clockwise={deal.clockwise} />
            <Text style={[s.sub, { textAlign: 'center', marginTop: 14, lineHeight: 21 }]}>
              Take turns saying one clue about the word without saying it.{'\n'}Impostors try to blend in.{'\n'}When everyone is ready, vote for who you think the impostor is.
            </Text>
          </>
        ) : (
          <>
            <Text style={s.sub}>The secret word was</Text>
            <Text style={[s.title, { fontSize: 40, color: '#6ee7a8', marginVertical: 6, textAlign: 'center' }]}>{deal.word}</Text>
            <Text style={[s.sub, { marginBottom: 14 }]}>Category: {deal.category}</Text>
            {deal.cards.map((c, idx) => (
              <FadeUp key={c.player.id} delay={idx * 80} dy={14} style={{ width: '100%' }}>
                <View style={[s.row, { width: '100%' }, c.impostor && { borderColor: '#ff6b7a', backgroundColor: '#3a1820' }]}>
                  <Avatar uri={c.player.photo} fallback={c.player.name[0]?.toUpperCase()} />
                  <Text style={[s.rowText, { flex: 1 }]}>{c.player.name}</Text>
                  <ImpImg kind={c.impostor ? 'impostor' : 'genuine'} size={36} />
                  <Text style={[s.rowText, { color: c.impostor ? '#ff6b7a' : '#6ee7a8' }]}>{c.impostor ? 'Impostor' : 'Legitimate'}</Text>
                </View>
              </FadeUp>
            ))}
          </>
        )}
      </ScrollView>
      <View style={s.footer}>
        {!shown ? (
          <Btn title="Reveal the impostors" onPress={() => setShown(true)} />
        ) : (
          <>
            <Btn title="Play again (new word)" onPress={onAgain} style={{ marginBottom: 10 }} />
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <Btn title="Change settings" kind="ghost" sfx="deny" onPress={onSettings} style={{ flex: 1 }} />
              <Btn title="Main menu" kind="ghost" sfx="deny" onPress={onExit} style={{ flex: 1 }} />
            </View>
          </>
        )}
      </View>
    </View>
  );
}

/* ---------- LOBBY MODE: play on several phones. The host's phone deals the roles, everybody sees their own card ---------- */
const realLobbyApi = createLobbyApi({ config: FIREBASE, storage: AsyncStorage });
// Test mode swaps the online backend for a private in-memory one (see testBots.js); everything else keeps calling `lobbyApi`.
let testBackend = null;
const setTestBackend = (api) => { testBackend = api; };
const lobbyApi = new Proxy(realLobbyApi, { get: (target, key) => (testBackend || target)[key] });
const TEST = { active: false, myRole: null };   // Test mode: which role the player wants to try
// Test mode: give the player the role they want to try (swap with whoever got it)
const forceRole = (st, uid, roleId) => {
  const A = st.A.map((a) => ({ ...a }));
  const mine = A.find((a) => a.player.id === uid);
  const other = A.find((a) => a.role.id === roleId && a.player.id !== uid);
  if (!mine || !other || mine.role.id === roleId) return st;
  const r = mine.role; mine.role = other.role; other.role = r;
  A.forEach((a) => { delete a.target; });
  A.forEach((a) => { if (a.role.winOnTarget) { const o = A.filter((x) => x.player.id !== a.player.id); if (o.length) a.target = o[Math.floor(Math.random() * o.length)].player.id; } });
  return { ...st, A };
};
// Google sign-in is a native module: it only exists in an APK built with it (not in Expo Go), so load it defensively
let GoogleSDK = null;
if (Platform.OS !== 'web') { try { GoogleSDK = require('@react-native-google-signin/google-signin'); } catch (e) { GoogleSDK = null; } }
const LOBBY_NAME_KEY = 'ww_lobby_name_v1';
const LAST_LOBBY_KEY = 'ww_last_lobby_v1';   // the lobby I was in, so I can come back after a dropped connection
const BLOCK_KEY = 'ww_blocked_v1';
const DEFAULT_LOBBY = () => ({ count: 1, hints: 3, mins: 3, seeCat: false, seeMates: false, cats: Object.fromEntries(IMPOSTOR_CATEGORIES.map((c) => [c.id, true])) });
const lastId = (l) => (l.length ? l[l.length - 1].id : '');

const DEFAULT_WW = () => ({ counts: null, auto: true, nightSecs: 40, discussSecs: 150, voteSecs: 30, revealRoles: false, trial: true, trialSecs: 20 });
const TIERS = [
  { id: 'gullible', name: 'Gullible', min: 0, color: '#b58f5e', blurb: 'Easily swayed by lies and crowd panic.', img: require('./assets/ranks/gullible.png') },
  { id: 'bystander', name: 'Bystander', min: 100, color: '#c9ad82', blurb: 'Watches events unfold without reading the room.', img: require('./assets/ranks/bystander.png') },
  { id: 'skeptic', name: 'Skeptic', min: 200, color: '#9fb6cc', blurb: 'Starts questioning alibis and spotting contradictions.', img: require('./assets/ranks/skeptic.png') },
  { id: 'observant', name: 'Observant', min: 300, color: '#8f8cff', blurb: 'Tracks voting patterns and subtle behavioral tells.', img: require('./assets/ranks/observant.png') },
  { id: 'deceiver', name: 'Deceiver', min: 400, color: '#c48cff', blurb: 'Capable of holding a convincing bluff under pressure.', img: require('./assets/ranks/deceiver.png') },
  { id: 'schemer', name: 'Schemer', min: 500, color: '#e8a23a', blurb: 'Plants seeds of doubt and sets multi-turn traps.', img: require('./assets/ranks/schemer.png') },
  { id: 'manipulator', name: 'Manipulator', min: 600, color: '#ff6b6b', blurb: 'Steers town votes and turns allies against each other.', img: require('./assets/ranks/manipulator.png') },
  { id: 'conspirator', name: 'Conspirator', min: 700, color: '#4fd1a1', blurb: 'Controls the narrative from the shadows.', img: require('./assets/ranks/conspirator.png') },
  { id: 'mastermind', name: 'Mastermind', min: 800, color: '#6fa8ff', blurb: 'Orchestrates the entire lobby with cold precision.', img: require('./assets/ranks/mastermind.png') },
  { id: 'oracle', name: 'Oracle', min: 900, color: '#ffd66b', blurb: 'Sees through every lie — or pulls every string.', img: require('./assets/ranks/oracle.png') },
];
const LB_LIMIT = 500;   // how many top players the leaderboard page loads
const RankBadge = ({ tier, size = 44 }) => (
  <Image source={tier.img} style={{ width: size, height: size, borderRadius: size * 0.22 }} resizeMode="cover" />
);
const tierOf = (rating) => {
  const r = rating || 0;
  let i = 0;
  TIERS.forEach((t, k) => { if (r >= t.min) i = k; });
  const cur = TIERS[i]; const next = TIERS[i + 1] || null;
  return { cur, next, pct: next ? Math.min(1, (r - cur.min) / (next.min - cur.min)) : 1, toNext: next ? next.min - r : 0 };
};

// Home → Werewolf / Impostor: play with a moderator on one phone, or online with everybody's own phone
function ModeChoice({ title, accent, blurb, modTitle, modSub, onModerator, onLobby, onBack }) {
  return (
    <View style={{ flex: 1 }}>
      <Header title={title} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Text style={[s.sub, { textAlign: 'center', lineHeight: 21, marginBottom: 16 }]}>{blurb}</Text>
        <FadeUp dy={20}>
          <TouchableOpacity activeOpacity={0.85} onPress={onModerator} style={{ backgroundColor: '#1e2140', borderRadius: 18, padding: 18, marginBottom: 14, borderWidth: 2, borderColor: accent }}>
            <RoleAvatar role={{ id: 'police' }} size={48} />
            <Text style={[s.title, { marginTop: 6 }]}>{modTitle}</Text>
            <Text style={[s.sub, { marginTop: 4, lineHeight: 20 }]}>{modSub}</Text>
          </TouchableOpacity>
        </FadeUp>
        <FadeUp dy={20} delay={120}>
          <TouchableOpacity activeOpacity={0.85} onPress={onLobby} style={{ backgroundColor: '#1d2a55', borderRadius: 18, padding: 18, borderWidth: 2, borderColor: '#3a6fd8' }}>
            <RoleAvatar role={{ id: 'seer' }} size={48} />
            <Text style={[s.title, { marginTop: 6 }]}>Lobby mode (online)</Text>
            <Text style={[s.sub, { marginTop: 4, lineHeight: 20 }]}>Everybody plays on their own phone — no moderator needed. The host makes a lobby, friends join with a code, and each player sees their own secret role. Chat, whisper and earn rating.</Text>
          </TouchableOpacity>
        </FadeUp>
      </ScrollView>
    </View>
  );
}

/* ---------- Leaderboard: every player, search, and your own ranking ---------- */
function LeaderboardScreen({ onBack }) {
  const [rows, setRows] = useState(null);       // sorted by rating, highest first
  const [me, setMe] = useState('');
  const [myProf, setMyProf] = useState(null);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const load = async () => {
    if (!lobbyApi.configured) { setLoading(false); return; }
    setLoading(true); setErr('');
    try {
      const a = await lobbyApi.account(); setMe(a.uid);
      setMyProf(await lobbyApi.profile().catch(() => null));
      setRows(await lobbyApi.leaderboard(LB_LIMIT));
    } catch (e) { setErr(String((e && e.message) || e)); }
    setLoading(false);
  };
  useEffect(() => { load(); }, []);
  // rank = 1 + how many players have a higher rating (ties share a rank)
  const ranked = useMemo(() => {
    const list = rows || [];
    let rank = 0, prev = null;
    return list.map((r, i) => { if (r.rating !== prev) { rank = i + 1; prev = r.rating; } return { ...r, rank }; });
  }, [rows]);
  const mine = ranked.find((r) => r.uid === me);
  const myRating = (mine && mine.rating) || (myProf && myProf.rating) || 0;
  const t = tierOf(myRating);
  const needle = q.trim().toLowerCase();
  const shown = needle ? ranked.filter((r) => String(r.name || 'Player').toLowerCase().includes(needle)) : ranked;
  const full = ranked.length >= LB_LIMIT;
  return (
    <View style={{ flex: 1 }}>
      <Header title="Leaderboard" onBack={onBack} right={<TouchableOpacity onPress={load} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={{ color: '#a9acc9', fontWeight: '700' }}>Refresh</Text></TouchableOpacity>} />
      {!lobbyApi.configured ? (
        <View style={{ padding: 16 }}><Text style={s.sub}>Online features are not set up yet.</Text></View>
      ) : (
        <FlatList data={shown} keyExtractor={(r) => r.uid} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 14, paddingBottom: 30 }}
          ListHeaderComponent={(
            <View>
              <FadeUp dy={14} style={{ alignItems: 'stretch' }}>
                <View style={{ backgroundColor: '#1d2150', borderRadius: 22, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 14, borderWidth: 2, borderColor: t.cur.color }}>
                  <RankBadge tier={t.cur} size={78} />
                  <View style={{ flex: 1 }}>
                    <Text style={[s.sub, { fontSize: 12 }]}>YOUR RANKING</Text>
                    <Text style={{ color: '#fff', fontSize: 34, fontWeight: '900' }}>{loading && !mine ? '…' : mine ? `#${mine.rank}` : full ? `#${LB_LIMIT}+` : '–'}</Text>
                    <Text style={{ color: t.cur.color, fontWeight: '800' }}>{t.cur.name} · ⭐ {myRating}</Text>
                    <Text style={[s.sub, { fontSize: 12 }]}>{ranked.length ? `of ${ranked.length}${full ? '+' : ''} players` : 'Win online rounds to get ranked'}</Text>
                  </View>
                </View>
              </FadeUp>
              <TextInput style={[s.input, { marginTop: 12, marginBottom: 8 }]} placeholder="Search players by name" placeholderTextColor="#777" value={q} onChangeText={setQ} autoCorrect={false} autoCapitalize="none" maxLength={16} />
              {loading && <Text style={[s.sub, { textAlign: 'center', marginVertical: 8 }]}>Loading…</Text>}
              {!!err && <Text style={[s.sub, { textAlign: 'center', color: '#ff8a8a', marginVertical: 8 }]}>Could not load the leaderboard. Pull Refresh to try again.</Text>}
              {!loading && !err && shown.length === 0 && <Text style={[s.sub, { textAlign: 'center', marginVertical: 14 }]}>{needle ? `No player named "${q.trim()}"` : 'No ratings yet — be the first!'}</Text>}
            </View>
          )}
          renderItem={({ item: b, index }) => {
            const you = b.uid === me;
            const tt = tierOf(b.rating).cur;
            return (
              <FadeUp delay={Math.min(index, 10) * 40} dy={12} style={{ alignItems: 'stretch' }}>
                <View style={[s.row, { paddingVertical: 8 }, you && { borderColor: '#6f78ff', backgroundColor: '#262a55' }]}>
                  <Text style={{ width: 38, color: b.rank <= 3 ? '#ffd66b' : '#a9acc9', fontWeight: '900', fontSize: b.rank <= 3 ? 20 : 15, textAlign: 'center' }}>{b.rank <= 3 ? ['🥇', '🥈', '🥉'][b.rank - 1] : b.rank}</Text>
                  <RankBadge tier={tt} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowText} numberOfLines={1}>{b.name || 'Player'}{you ? ' (you)' : ''}</Text>
                    <Text style={{ color: tt.color, fontSize: 12, fontWeight: '700' }}>{tt.name}</Text>
                  </View>
                  <Text style={[s.rowText, { color: '#ffd66b', minWidth: 58, textAlign: 'right' }]}>⭐ {b.rating || 0}</Text>
                </View>
              </FadeUp>
            );
          }} />
      )}
    </View>
  );
}

/* ---------- Account page: profile, rank, stats, Google sign-in, leaderboard, delete account ---------- */
function AccountScreen({ onBack, onLeaderboard, onCharacter }) {
  const [name, setName] = useState('');
  const [acct, setAcct] = useState(null);       // { linked, email }
  const [prof, setProf] = useState(null);       // { rating, games, wins }
  const [board, setBoard] = useState(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState('');
  useEffect(() => { AsyncStorage.getItem(LOBBY_NAME_KEY).then((v) => { if (v) setName(v); }).catch(() => {}); }, []);
  const refresh = async () => {
    if (!lobbyApi.configured) { setLoading(false); return; }
    try {
      const a = await lobbyApi.account(); setAcct(a); setMe(a.uid);
      setProf(await lobbyApi.profile());
    } catch (e) {}
    setLoading(false);
  };
  useEffect(() => { refresh(); }, []);
  const saveName = () => {
    const n = cleanName(name);
    if (!n) return;
    setName(n);
    AsyncStorage.setItem(LOBBY_NAME_KEY, n).catch(() => {});
    lobbyApi.ensureProfile(n).then(() => Alert.alert('Saved', 'Your display name was updated.')).catch(() => {});
  };
  const googleIn = async () => {
    if (!GoogleSDK || !FIREBASE.googleWebClientId) return Alert.alert('Google sign-in is not set up', 'This build needs the Google sign-in package and a Web client ID (see LOBBY_SETUP.md, step "Google accounts"). You can keep playing as a guest.');
    setBusy(true);
    try {
      const G = GoogleSDK.GoogleSignin;
      G.configure({ webClientId: FIREBASE.googleWebClientId });
      await G.hasPlayServices();
      const r = await G.signIn();
      if (r && r.type === 'cancelled') { setBusy(false); return; }
      const idToken = (r && r.data && r.data.idToken) || (r && r.idToken);
      if (!idToken) throw new Error('Google did not return a sign-in token');
      const res = await lobbyApi.googleSignIn(idToken);
      if (!name && res.name) { const n = cleanName(res.name); setName(n); AsyncStorage.setItem(LOBBY_NAME_KEY, n).catch(() => {}); }
      await refresh();
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (!/cancel/i.test(msg)) Alert.alert('Google sign-in failed', msg);
    }
    setBusy(false);
  };
  const googleOut = () => Alert.alert('Sign out?', 'You will play as a new guest on this phone. Sign in again to get your rating back.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Sign out', style: 'destructive', onPress: async () => { try { if (GoogleSDK) await GoogleSDK.GoogleSignin.signOut(); } catch (e) {} await lobbyApi.signOut(); setProf(null); await refresh(); } },
  ]);
  const deleteAcct = () => Alert.alert('Delete my account?', 'This permanently deletes your online profile and rating. This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await lobbyApi.deleteAccount(); try { if (GoogleSDK) await GoogleSDK.GoogleSignin.signOut(); } catch (e) {} setProf(null); setBoard(null); await refresh(); Alert.alert('Deleted', 'Your online profile was deleted.'); }
      catch (e) { Alert.alert('Could not delete', String((e && e.message) || e)); }
    } },
  ]);
  const rating = (prof && prof.rating) || 0; const games = (prof && prof.games) || 0; const wins = (prof && prof.wins) || 0;
  const t = tierOf(rating);
  const linked = !!(acct && acct.linked);
  const tile = (value, label, color) => (
    <View style={{ flex: 1, backgroundColor: '#1e2140', borderRadius: 14, paddingVertical: 14, alignItems: 'center' }}>
      <Text style={{ color: color || '#fff', fontSize: 24, fontWeight: '800' }}>{value}</Text>
      <Text style={[s.sub, { fontSize: 12, marginTop: 2 }]}>{label}</Text>
    </View>
  );
  return (
    <View style={{ flex: 1 }}>
      <Header title="Account" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {!lobbyApi.configured ? (
          <View style={[s.row, { backgroundColor: '#3a3320', borderColor: '#ffcf70', alignItems: 'flex-start' }]}>
            <Text style={[s.rowText, { flex: 1, fontWeight: '400', lineHeight: 21 }]}>⚙️ Online features are not set up yet. The app owner needs to add the Firebase keys (see LOBBY_SETUP.md). The offline game modes work without it.</Text>
          </View>
        ) : (
          <>
            {/* profile hero */}
            <FadeUp dy={16}>
              <View style={{ backgroundColor: '#1d2150', borderRadius: 22, padding: 18, alignItems: 'center', borderWidth: 2, borderColor: t.cur.color }}>
                <RankBadge tier={t.cur} size={104} />
                <Text style={[s.title, { marginTop: 10, fontSize: 22 }]}>{cleanName(name) || 'Guest player'}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4, backgroundColor: 'rgba(255,255,255,0.08)', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 14 }}>
                  <Text style={{ color: t.cur.color, fontWeight: '800' }}>{t.cur.name}</Text>
                  <Text style={s.sub}>· ⭐ {rating}</Text>
                </View>
                <View style={{ width: '100%', marginTop: 14 }}>
                  <View style={{ height: 10, borderRadius: 5, backgroundColor: '#2d3160', overflow: 'hidden' }}>
                    <View style={{ width: `${Math.round(t.pct * 100)}%`, height: 10, backgroundColor: t.cur.color }} />
                  </View>
                  <Text style={[s.sub, { textAlign: 'center', marginTop: 6, fontSize: 12 }]}>{t.next ? `${t.toNext} more ⭐ to reach ${t.next.name}` : 'Top rank reached 🎉'}</Text>
                  <Text style={[s.sub, { textAlign: 'center', marginTop: 4, fontSize: 12, fontStyle: 'italic' }]}>{t.cur.blurb}</Text>
                </View>
              </View>
            </FadeUp>
            {/* stats */}
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              {tile(rating, 'Rating', '#ffd66b')}{tile(games, 'Games')}{tile(wins, 'Wins', '#6ee7a8')}{tile(games ? `${Math.round((wins / games) * 100)}%` : '–', 'Win rate')}
            </View>
            {/* display name */}
            <Text style={[s.label, { marginTop: 18, marginLeft: 4 }]}>Display name</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
              <TextInput style={[s.input, { flex: 1, marginVertical: 0 }]} placeholder="Name shown to other players" placeholderTextColor="#777" maxLength={16} value={name} onChangeText={setName} />
              <Btn title="Save" sfx="none" onPress={saveName} style={{ paddingHorizontal: 18 }} />
            </View>
            {/* sign-in status */}
            <Text style={[s.label, { marginTop: 18, marginLeft: 4 }]}>Sign-in</Text>
            <View style={{ backgroundColor: '#1e2140', borderRadius: 16, padding: 14 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ fontSize: 26 }}>{linked ? '✅' : '👤'}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={s.rowText}>{linked ? 'Signed in with Google' : 'Playing as a guest'}</Text>
                  <Text style={s.sub}>{linked ? (acct.email || 'Your rating follows you to any phone.') : 'Your rating is saved only on this phone.'}</Text>
                </View>
              </View>
              {linked ? (
                <Btn title="Sign out" kind="ghost" onPress={googleOut} style={{ marginTop: 12 }} />
              ) : (
                <>
                  <Btn title="Sign in with Google" onPress={googleIn} disabled={busy} style={{ marginTop: 12 }} />
                  <Text style={[s.sub, { fontSize: 12, marginTop: 8, textAlign: 'center' }]}>Keep your rating if you change or lose your phone.</Text>
                </>
              )}
            </View>
            {/* leaderboard */}
            <TouchableOpacity activeOpacity={0.85} onPress={onCharacter} style={[s.row, { marginTop: 18, borderColor: '#7a4fd8', backgroundColor: '#2a1d55' }]}>
              <Character av={prof && prof.avatar ? { h: prof.avatar.h, o: prof.avatar.o, g: prof.avatar.g } : null} uid={me || 'me'} size={46} />
              <View style={{ flex: 1 }}><Text style={s.rowText}>My character &amp; shop</Text><Text style={s.sub}>{prof && prof.coins !== undefined ? `${prof.coins} coins · ` : ''}Change your head and outfit</Text></View>
              <Text style={s.link}>Open ›</Text>
            </TouchableOpacity>
            <TouchableOpacity activeOpacity={0.85} onPress={onLeaderboard} style={[s.row, { marginTop: 10, borderColor: '#3a6fd8', backgroundColor: '#1d2a55' }]}>
              <Text style={{ fontSize: 26 }}>🏆</Text>
              <View style={{ flex: 1 }}><Text style={s.rowText}>Leaderboard</Text><Text style={s.sub}>See every player and your ranking</Text></View>
              <Text style={s.link}>Open ›</Text>
            </TouchableOpacity>
            {/* how ratings work */}
            <Text style={[s.label, { marginTop: 18, marginLeft: 4 }]}>Rank tiers</Text>
            <Text style={[s.sub, { fontSize: 12, marginBottom: 6 }]}>Win online rounds to earn ⭐. Rating never goes down.</Text>
            {TIERS.map((tr) => (
              <View key={tr.id} style={[s.row, { paddingVertical: 8 }, tr.id === t.cur.id && { borderColor: tr.color, backgroundColor: '#262a55' }]}>
                <RankBadge tier={tr} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={[s.rowText, { color: tr.color }]}>{tr.name} <Text style={s.sub}>· {tr.min}{tr.id === 'oracle' ? '+' : `–${TIERS[TIERS.findIndex((x) => x.id === tr.id) + 1].min - 1}`}</Text></Text>
                  <Text style={[s.sub, { fontSize: 12, lineHeight: 16 }]}>{tr.blurb}</Text>
                </View>
              </View>
            ))}
            {/* danger zone */}
            <View style={{ marginTop: 24, borderTopWidth: 1, borderTopColor: '#2d3160', paddingTop: 16 }}>
              <Text style={[s.label, { color: '#ff8a8a' }]}>Danger zone</Text>
              <Text style={[s.sub, { fontSize: 12, marginBottom: 8 }]}>Permanently deletes your online profile, rating and sign-in. This cannot be undone.</Text>
              <Btn title="Delete my account" kind="danger" onPress={deleteAcct} />
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}

// Test mode: choose how many computer players and which roles, then play a real lobby against them
function TestSetup({ roles, onBack, onStart }) {
  const list = roles && roles.length ? roles : DEFAULT_ROLES;
  const [n, setN] = useState(8);
  const [auto, setAuto] = useState(true);
  const [counts, setCounts] = useState(() => suggestCounts(8, list));
  const [fast, setFast] = useState(true);
  const [myRole, setMyRole] = useState('random');
  const [chat, setChat] = useState(true);
  const [whisper, setWhisper] = useState(true);
  const [voteMe, setVoteMe] = useState('random');
  const [verdict, setVerdict] = useState('random');
  const [busy, setBusy] = useState(false);
  const eff = auto ? suggestCounts(n, list) : counts;
  const err = WW.validateCounts(n, eff, list);
  const total = list.reduce((a, r) => a + (eff[r.id] || 0), 0);
  const setPlayers = (v) => { const k = Math.max(WW.MIN_WW_PLAYERS, Math.min(MAX_PLAYERS, v)); setN(k); if (!auto) setCounts(suggestCounts(k, list)); setMyRole('random'); };
  const bump = (id, d) => { setCounts((c) => ({ ...c, [id]: Math.max(0, (c[id] || 0) + d) })); setMyRole('random'); };
  const go = async () => {
    if (err) { Alert.alert('Roles', err); return; }
    setBusy(true);
    try {
      const settings = { auto, counts: auto ? null : counts, nightSecs: fast ? 20 : 40, discussSecs: fast ? 40 : 150, voteSecs: fast ? 20 : 30, revealRoles: false, trial: true, trialSecs: fast ? 12 : 20 };
      const sess = await createTestSession({ players: n, settings, myName: 'You' });
      onStart(sess, { chat, whisper, voteMe: voteMe === 'me', verdict, myRole: myRole === 'random' || !(eff[myRole] > 0) ? null : myRole });
    } catch (e) { Alert.alert('Test mode', String((e && e.message) || e)); setBusy(false); }
  };
  const stepBtn = (label, onPress) => <TouchableOpacity activeOpacity={0.8} onPress={onPress} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#2d3160', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 24, fontWeight: '800' }}>{label}</Text></TouchableOpacity>;
  return (
    <View style={{ flex: 1 }}>
      <Header title="Test mode" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 30 }}>
        <Text style={[s.sub, { lineHeight: 20, marginBottom: 12 }]}>You are the host of a private practice lobby on this phone. Computer players join, vote, give verdicts, chat and whisper to you. Nothing is saved online: no rating, no coins.</Text>
        <Text style={s.label}>Players (you + computer players)</Text>
        <View style={[s.row, { justifyContent: 'center', gap: 22 }]}>
          {stepBtn('−', () => setPlayers(n - 1))}
          <Text style={{ color: '#fff', fontSize: 34, fontWeight: '900', minWidth: 60, textAlign: 'center' }}>{n}</Text>
          {stepBtn('+', () => setPlayers(n + 1))}
        </View>
        <Text style={[s.sub, { textAlign: 'center', marginTop: -4 }]}>{WW.MIN_WW_PLAYERS} to {MAX_PLAYERS} players</Text>

        <Text style={[s.label, { marginTop: 14 }]}>Roles</Text>
        <SwitchRow title="Pick roles myself" sub={auto ? 'Off: the game picks a balanced set of roles' : 'On: set how many of each role'} value={!auto} onChange={(v) => { setAuto(!v); if (v) setCounts(suggestCounts(n, list)); setMyRole('random'); }} />
        {!auto && (
          <View style={{ marginTop: 6 }}>
            {list.map((r) => (
              <View key={r.id} style={[s.row, { paddingVertical: 6 }]}>
                <RoleAvatar role={r} size={40} />
                <View style={{ flex: 1 }}><Text style={s.rowText}>{r.name}</Text><Text style={[s.sub, { color: r.team === 'Villain' ? '#ff8a9a' : r.team === 'Neutral' ? '#ffd66b' : '#6ee7a8' }]}>{r.team}</Text></View>
                {stepBtn('−', () => bump(r.id, -1))}
                <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800', width: 28, textAlign: 'center' }}>{eff[r.id] || 0}</Text>
                {stepBtn('+', () => bump(r.id, 1))}
              </View>
            ))}
          </View>
        )}
        <Text style={[s.sub, { marginTop: 6, color: err ? '#ff8a8a' : '#6ee7a8' }]}>{err || `${total} roles for ${n} players ✓`}</Text>

        <Text style={[s.label, { marginTop: 14 }]}>Your role</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {[{ id: 'random', name: 'Random' }, ...list.filter((r) => (eff[r.id] || 0) > 0)].map((r) => (
            <TouchableOpacity key={r.id} activeOpacity={0.85} onPress={() => setMyRole(r.id)} style={{ paddingVertical: 8, paddingHorizontal: 14, borderRadius: 18, backgroundColor: myRole === r.id ? '#6f78ff' : '#252848' }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>{r.name}</Text>
            </TouchableOpacity>
          ))}
        </View>

        <Text style={[s.label, { marginTop: 14 }]}>Computer players</Text>
        <SwitchRow title="Fast timers" sub="Night 20 s, day 40 s, vote 20 s, trial 12 s" value={fast} onChange={setFast} />
        <SwitchRow title="They chat" sub="Speech bubbles and the chat ping" value={chat} onChange={setChat} />
        <SwitchRow title="They whisper to me" sub="Test the whisper sound and tab" value={whisper} onChange={setWhisper} />
        <Text style={[s.sub, { marginTop: 10, marginBottom: 4 }]}>Who do they vote for?</Text>
        <Segmented value={voteMe} onChange={setVoteMe} options={[{ id: 'random', label: 'Random' }, { id: 'me', label: 'Always me' }]} />
        <Text style={[s.sub, { marginTop: 10, marginBottom: 4 }]}>Their final verdict</Text>
        <Segmented value={verdict} onChange={setVerdict} options={[{ id: 'random', label: 'Random' }, { id: 'lynch', label: 'Lynch' }, { id: 'spare', label: 'Spare' }]} />
        <View style={{ height: 18 }} />
        <Btn title={busy ? 'Setting up…' : 'Start test lobby'} onPress={go} disabled={busy} />
        <Text style={[s.sub, { textAlign: 'center', marginTop: 10, fontSize: 12, lineHeight: 18 }]}>You arrive in the lobby as host. Press "Start game" there. "Always me" is handy to test the trial and the final verdict.</Text>
      </ScrollView>
    </View>
  );
}

function LobbyHome({ game, onBack, onEnter, onAccount, onCharacter, onTest }) {
  const ww = game === 'werewolf';
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [prof, setProf] = useState(null);
  useEffect(() => { AsyncStorage.getItem(LOBBY_NAME_KEY).then((v) => { if (v) setName(v); }).catch(() => {}); }, []);
  const [last, setLast] = useState(null);
  useEffect(() => { AsyncStorage.getItem(LAST_LOBBY_KEY).then((v) => { const o = v ? JSON.parse(v) : null; if (o && o.code && Date.now() - (o.ts || 0) < 6 * 60 * 60 * 1000) setLast(o); }).catch(() => {}); }, []);
  const comeBack = async () => {
    setBusy(true);
    try { const r = await lobbyApi.joinLobby(last.code, last.name || cleanName(name) || 'Player'); onEnter({ code: r.code, name: last.name || cleanName(name) }); }
    catch (e) { AsyncStorage.removeItem(LAST_LOBBY_KEY).catch(() => {}); setLast(null); Alert.alert('Could not return', `${String((e && e.message) || e)}\n\nThe lobby may be closed. You can join with a code instead.`); }
    setBusy(false);
  };
  const [myUid, setMyUid] = useState('');
  useEffect(() => { if (lobbyApi.configured) { lobbyApi.profile().then(setProf).catch(() => {}); lobbyApi.me().then(setMyUid).catch(() => {}); } }, []);
  const go = async (host) => {
    const n = cleanName(name);
    if (!n) return Alert.alert('Your name', 'Type the name other players will see.');
    if (!host && cleanCode(code).length !== 5) return Alert.alert('Lobby code', 'Type the 5-character code from the host.');
    setBusy(true);
    try {
      AsyncStorage.setItem(LOBBY_NAME_KEY, n).catch(() => {});
      if (host) onEnter({ code: await lobbyApi.createLobby(n, ww ? DEFAULT_WW() : DEFAULT_LOBBY(), ww ? 'werewolf' : 'impostor'), name: n });
      else {
        const r = await lobbyApi.joinLobby(code, n);
        onEnter({ code: r.code, name: n });
      }
    } catch (e) { Alert.alert(host ? 'Could not create the lobby' : 'Could not join', String((e && e.message) || e)); }
    setBusy(false);
  };
  const t = tierOf(prof && prof.rating);
  return (
    <View style={{ flex: 1 }}>
      <Header title={ww ? 'Werewolf · Lobby' : 'Impostor · Lobby'} onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
        <Text style={[s.sub, { textAlign: 'center', lineHeight: 21, marginBottom: 12 }]}>
          Everybody plays on their own phone. The host creates a lobby and shares the code; each player sees their own secret card.
        </Text>
        {ww && <TouchableOpacity activeOpacity={0.85} onPress={onTest} style={[s.row, { borderColor: '#7a4fd8', backgroundColor: '#251d4a', marginBottom: 12 }]}>
          <View style={{ flex: 1 }}><Text style={s.rowText}>Test mode</Text><Text style={s.sub}>Practice alone with computer players — pick the players and roles. No internet needed.</Text></View>
          <Text style={s.link}>Open ›</Text>
        </TouchableOpacity>}
        {!lobbyApi.configured ? (
          <View style={[s.row, { backgroundColor: '#3a3320', borderColor: '#ffcf70', alignItems: 'flex-start' }]}>
            <Text style={[s.rowText, { flex: 1, fontWeight: '400', lineHeight: 21 }]}>
              ⚙️ Lobby Mode is not set up yet. The app owner needs to add the free Firebase keys in firebaseConfig.js and the rules from firebase-rules.json (see LOBBY_SETUP.md). The other game modes work without it.
            </Text>
          </View>
        ) : (
          <>
            {!!last && (
              <TouchableOpacity activeOpacity={0.85} onPress={comeBack} disabled={busy} style={[s.row, { borderColor: '#3ddc97', backgroundColor: '#14352a', marginBottom: 12 }]}>
                <View style={{ flex: 1 }}><Text style={s.rowText}>Return to my game</Text><Text style={s.sub}>You were in lobby {last.code}. Tap to get back in — your role and progress are kept.</Text></View>
                <Text style={s.link}>Return ›</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity activeOpacity={0.85} onPress={onAccount} style={[s.row, { borderColor: t.cur.color }]}>
              <RankBadge tier={t.cur} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowText}>{cleanName(name) || 'Guest player'}</Text>
                <Text style={s.sub}>{t.cur.name} · ⭐ {(prof && prof.rating) || 0}</Text>
              </View>
              <Text style={s.link}>Account ›</Text>
            </TouchableOpacity>
            {ww && <TouchableOpacity activeOpacity={0.85} onPress={onCharacter} style={[s.row, { paddingVertical: 8 }]}>
              <Character av={prof && prof.avatar ? { h: prof.avatar.h, o: prof.avatar.o, g: prof.avatar.g } : null} uid={myUid || 'me'} size={44} />
              <View style={{ flex: 1 }}><Text style={s.rowText}>My character &amp; shop</Text><Text style={s.sub}>{prof && prof.coins !== undefined ? `${prof.coins} coins` : 'Customize your look'}</Text></View>
              <Text style={s.link}>Open ›</Text>
            </TouchableOpacity>}
            <Text style={s.label}>Your name</Text>
            <TextInput style={s.input} placeholder="Name shown to other players" placeholderTextColor="#777" maxLength={16} value={name} onChangeText={setName} />
            <View style={{ height: 14 }} />
            <Btn title="＋ Create a lobby (I'm the host)" onPress={() => go(true)} disabled={busy} />
            <Text style={[s.sub, { textAlign: 'center', marginVertical: 14 }]}>— or join a friend —</Text>
            <TextInput style={[s.input, { textAlign: 'center', fontSize: 28, letterSpacing: 6, fontWeight: '800' }]} placeholder="CODE" placeholderTextColor="#555"
              autoCapitalize="characters" autoCorrect={false} maxLength={5} value={code} onChangeText={(t2) => setCode(cleanCode(t2))} />
            <View style={{ height: 10 }} />
            <Btn title="Join lobby" kind="ghost" onPress={() => go(false)} disabled={busy} />
            {busy && <Text style={[s.sub, { textAlign: 'center', marginTop: 10 }]}>Connecting…</Text>}
            <Text style={[s.sub, { textAlign: 'center', marginTop: 18, lineHeight: 19, fontSize: 12 }]}>
              Online play stores your display name, chat messages and game state on a Firebase server until the host closes the lobby. Be respectful: harassment is not allowed, and you can report or block any player.
            </Text>
          </>
        )}
      </ScrollView>
    </View>
  );
}

// the secret card on a player's own phone (hidden until tapped, so nobody can peek by accident)
function OnlineCard({ mine, name }) {
  const [shown, setShown] = useState(false);
  useEffect(() => { setShown(false); }, [mine.round]);
  if (!shown) {
    return (
      <View style={{ alignItems: 'center', width: '100%' }}>
        <Bob><ImpImg kind="genuine" size={110} /></Bob>
        <Text style={[s.sub, { textAlign: 'center', marginVertical: 14 }]}>{name}, your secret card is ready.{'\n'}Make sure nobody is looking at your screen.</Text>
        <Btn title="Show my card" onPress={() => setShown(true)} style={s.wide} />
      </View>
    );
  }
  return (
    <View style={{ alignItems: 'center', width: '100%' }}>
      <Text style={[s.rowText, { fontWeight: '400' }]}>{name}, you are</Text>
      <View style={{ width: 170, height: 150, alignItems: 'center', justifyContent: 'center' }}>
        <Glow color={mine.impostor ? '#ff4d5e' : '#3ddc97'} size={210} />
        <Burst emoji={mine.impostor ? '🔥' : '✨'} />
        <FlipIn delay={100}><ImpImg kind={mine.impostor ? 'impostor' : 'genuine'} size={150} /></FlipIn>
      </View>
      {mine.impostor ? (
        <>
          <Text style={[s.title, { fontSize: 36, marginTop: 10, color: '#ff6b7a' }]}>IMPOSTOR</Text>
          <Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', marginTop: 10 }]}>You don't know the word. Blend in!</Text>
          {!!mine.category && <Text style={[s.rowText, { textAlign: 'center', color: '#ffd66b', marginTop: 10 }]}>Category: {mine.category}</Text>}
          {(mine.hints || []).length > 0 && (
            <View style={{ width: '100%', marginTop: 12 }}>
              <Text style={[s.sub, { textAlign: 'center', marginBottom: 6 }]}>Your hints about the word</Text>
              {mine.hints.map((h, k) => (
                <View key={k} style={[s.row, { justifyContent: 'center', backgroundColor: '#2b2250', marginBottom: 8 }]}><Text style={[s.rowText, { color: '#ffd66b', textAlign: 'center' }]}>{h}</Text></View>
              ))}
            </View>
          )}
          {(mine.mates || []).length > 0 && <Text style={[s.rowText, { textAlign: 'center', marginTop: 10 }]}>Other impostors: {mine.mates.join(', ')}</Text>}
        </>
      ) : (
        <>
          <Text style={[s.title, { fontSize: 34, marginTop: 10, color: '#6ee7a8' }]}>Legitimate</Text>
          <Text style={[s.sub, { marginTop: 12 }]}>The secret word is</Text>
          <Text style={[s.title, { fontSize: 38, marginTop: 4, textAlign: 'center' }]}>{mine.word}</Text>
          <Text style={[s.rowText, { color: '#ffd66b', marginTop: 10 }]}>Category: {mine.category}</Text>
        </>
      )}
      <Btn title="Hide my card" kind="ghost" onPress={() => setShown(false)} style={{ marginTop: 18, alignSelf: 'stretch' }} />
    </View>
  );
}

/* ---------- ONLINE WEREWOLF ---------- */
// the engine that already runs the moderator mode, handed to the pure rules in wwOnline.js
const wwEngine = (villager) => ({ buildNightSteps, resolveNight, computeResult, villagerRole: villager || DEFAULT_ROLES[0] });
const wwHostCmd = { current: null };   // the host's buttons ("skip", "extend") reach the runner through this
const revKey = (st) => `rev${st.day}_${st.after}_${st.revenge.length}`;
const wwPromptsFor = (E, st) => {
  if (st.phase === 'night') return WW.nightPrompts(E, st);
  if (st.phase === 'revenge' && st.revenge.length) {
    const av = st.A.find((a) => a.player.id === st.revenge[0]);
    return { [st.revenge[0]]: { night: revKey(st), roleId: av ? av.role.id : 'avenger', ghost: false, selfOnly: false, need: 1, targets: WW.revengeTargets(st), text: 'You have fallen! Choose one player to take down with you.', usesLeft: null } };
  }
  return null;
};

// Runs ONLY on the host's phone while a Werewolf game is playing: collects the night actions and votes, advances the phases,
// and publishes what each player may see. It resumes from the saved state if the host's app was closed.
function WwHostRunner({ code, roleDefs }) {
  useEffect(() => {
    let stop = false; let timer = null; let running = false; let over = false;
    const roles = Object.values(roleDefs || {}).map((d) => WW.defToRole(d, DEFAULT_ROLES));
    const roleMap = Object.fromEntries(roles.map((r) => [r.id, r]));
    const E = wwEngine(roleMap.villager);
    const R = { st: null, notices: {}, cmds: [], ready: 0 };
    const publish = async (st, changed) => {
      const now = lobbyApi.serverNow();
      const pub = WW.publicView(st, now);
      const paths = {};
      Object.keys(pub).forEach((k) => { paths[`ww/${k}`] = pub[k] === undefined ? null : pub[k]; });
      const prompts = wwPromptsFor(E, st);
      paths.prompts = prompts;
      const needN = st.phase === 'vote' ? st.A.filter((a) => a.alive).length : st.phase === 'trial' ? st.A.filter((a) => a.alive && a.player.id !== st.trial.target).length : prompts ? Object.keys(prompts).length : 0;
      paths['ww/need'] = needN || null; paths['ww/ready'] = null; R.ready = 0;   // "3 / 6 ready" counter
      (changed || []).forEach((uid) => { paths[`private/${uid}/notices`] = R.notices[uid] || null; });
      paths['hostSecret/state'] = JSON.stringify({ s: WW.serialize(st), n: R.notices });
      await lobbyApi.wwPublish(code, paths);
    };
    const step = async () => {
      if (!R.st) {
        const raw = await lobbyApi.wwHostState(code);
        if (!raw) return;
        const o = JSON.parse(raw);
        R.st = WW.deserialize(o.s, roleMap); R.notices = o.n || {};
      }
      let st = R.st;
      const now = lobbyApi.serverNow();
      const cmds = R.cmds.splice(0);
      const has = (c) => cmds.includes(c);
      let changed = false; let touched = [];
      if (has('extend') && st.endsAt) { st = { ...st, endsAt: st.endsAt + 30000 }; changed = true; }
      if (st.phase === 'night') {
        const subs = (await lobbyApi.wwSubmissions(code, 'actions', st.day)) || {};
        const ids = Object.keys(WW.nightPrompts(E, st));   // everybody who got a prompt (also the decoy ones, so the end time leaks nothing)
        const cnt = Object.keys(subs).length;
        if (cnt !== R.ready) { R.ready = cnt; lobbyApi.wwPublish(code, { 'ww/ready': cnt }).catch(() => {}); }
        // a short grace after the timer reaches zero: ballots sent in the last second still arrive and are counted
        if (has('skip') || now >= st.endsAt + 2500 || ids.every((id) => subs[id])) {
          const r = WW.finishNight(E, st, subs, now);
          Object.keys(r.notices).forEach((uid) => { R.notices[uid] = [...(R.notices[uid] || []), ...r.notices[uid]]; touched.push(uid); });
          st = r.st; changed = true;
        }
      } else if (st.phase === 'discuss') {
        if (has('skip') || now >= st.endsAt) { st = WW.startVote(st, now); changed = true; }
      } else if (st.phase === 'vote') {
        const subs = (await lobbyApi.wwSubmissions(code, 'votes', st.day)) || {};
        const alive = st.A.filter((a) => a.alive).map((a) => a.player.id);
        const cnt = Object.keys(subs).length;
        if (cnt !== R.ready) { R.ready = cnt; lobbyApi.wwPublish(code, { 'ww/ready': cnt }).catch(() => {}); }
        if (has('skip') || now >= st.endsAt + 2500 || alive.every((id) => subs[id])) {
          const votes = {}; Object.keys(subs).forEach((u) => { votes[u] = subs[u] && subs[u].target; });
          st = WW.tallyVotes(E, st, votes, now); changed = true;
        }
      } else if (st.phase === 'trial') {
        const subs = (await lobbyApi.wwSubmissions(code, 'trial', st.day)) || {};
        const judges = st.A.filter((a) => a.alive && a.player.id !== st.trial.target).map((a) => a.player.id);
        const cnt = Object.keys(subs).length;
        if (cnt !== R.ready) { R.ready = cnt; lobbyApi.wwPublish(code, { 'ww/ready': cnt }).catch(() => {}); }
        if (has('skip') || now >= st.endsAt + 2500 || judges.every((id) => subs[id])) {
          const verdicts = {}; Object.keys(subs).forEach((u) => { verdicts[u] = subs[u] && subs[u].v; });
          st = WW.finishTrial(E, st, verdicts, now); changed = true;
        }
      } else if (st.phase === 'revenge') {
        const key = revKey(st);
        const subs = (await lobbyApi.wwSubmissions(code, 'actions', key)) || {};
        const av = st.revenge[0];
        if (has('skip') || now >= st.endsAt || subs[av]) {
          const pick = subs[av] && subs[av].picks && subs[av].picks[0];
          st = WW.doRevenge(E, st, pick, now); changed = true;
        }
      } else if (st.phase === 'result') {
        if (has('skip') || now >= st.endsAt) { st = WW.nextAfterResult(E, st, now); changed = true; }
      }
      if (changed) {
        R.st = st;
        await publish(st, touched);
        if (st.phase === 'over' && !over) {
          over = true;
          const roleOf = {}; st.A.forEach((a) => { roleOf[a.player.id] = a.role.id; });
          await lobbyApi.wwFinish(code, st.over, roleOf);
        }
      }
    };
    const loop = async () => {
      if (stop || running) return;
      running = true;
      try { await step(); } catch (e) {}
      running = false;
      if (!stop && !over) timer = setTimeout(loop, 1500);
    };
    wwHostCmd.current = (c) => { R.cmds.push(c); clearTimeout(timer); loop(); };
    loop();
    return () => { stop = true; clearTimeout(timer); wwHostCmd.current = null; };
  }, [code]);
  return null;
}

// small building blocks for the online lobby: card grid (same look as the moderator mode)
const secsText = (v) => `${Math.floor(v / 60)}:${String(v % 60).padStart(2, '0')}`;
const GridCtx = React.createContext(null);
const CardGrid = ({ children, cols, pad = 32 }) => {
  const base = useGrid();
  const { width } = useWindowDimensions();
  const c = cols || base.cols;
  const gap = cols ? 8 : base.gap;
  const cardW = Math.floor((width - pad - gap * (c - 1)) / c);
  return (
    <GridCtx.Provider value={{ cardW }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, marginBottom: 10 }}>{children}</View>
    </GridCtx.Provider>
  );
};
// one card: a role picture (from the moderator mode assets) or a player's initial. Pops in, bounces when selected.
const PCard = ({ role, look, name, sub, subColor, dim, dead, on, onPress, delay = 0, children }) => {
  const base = useGrid();
  const ctx = React.useContext(GridCtx);
  const cardW = ctx ? ctx.cardW : base.cardW;
  const size = Math.max(34, Math.min(60, cardW - 26));
  return (
    <PopIn delay={delay} from={0.7} style={{ width: cardW }}>
      <Bounce trigger={!!on} style={{ width: '100%' }}>
        <TouchableOpacity activeOpacity={onPress ? 0.85 : 1} disabled={!onPress} onPress={onPress}
          style={[s.card, { width: '100%', paddingHorizontal: 4 }, on && s.cardOn, dead && { borderColor: '#7a1f2b' }, dim && { opacity: 0.5 }]}>
          <View>
            {role ? <RoleAvatar role={role} size={size} /> : look ? <Character av={look.av} uid={look.uid} size={size + 6} /> : <Avatar fallback={(name || '?')[0].toUpperCase()} size={size} />}
            {on && <View style={s.badge}><Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text></View>}
          </View>
          <Text style={[s.cardName, { fontSize: 13 }]} numberOfLines={1}>{name}</Text>
          {!!sub && <Text style={[s.sub, { fontSize: 11 }, subColor && { color: subColor }]} numberOfLines={1}>{sub}</Text>}
          {children}
        </TouchableOpacity>
      </Bounce>
    </PopIn>
  );
};
const teamColor = (team) => (team === 'Villain' ? '#ff8a9a' : team === 'Neutral' ? '#ffd66b' : '#6ee7a8');

// ----- animated pieces
const STARS = Array.from({ length: 18 }, (_, i) => ({ x: (i * 37 + 11) % 97, y: (i * 53 + 7) % 93, r: 2 + (i % 3), d: (i * 230) % 1800 }));
const Twinkle = ({ st }) => {
  const v = useRef(new Animated.Value(0.15)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.sequence([
      Animated.delay(st.d),
      Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.15, duration: 1100, useNativeDriver: true }),
    ]));
    l.start();
    return () => l.stop();
  }, []);
  return <Animated.View style={{ position: 'absolute', left: `${st.x}%`, top: `${st.y}%`, width: st.r, height: st.r, borderRadius: st.r / 2, backgroundColor: '#fff', opacity: v }} />;
};
const StarField = () => <View pointerEvents="none" style={StyleSheet.absoluteFill}>{STARS.map((st, i) => <Twinkle key={i} st={st} />)}</View>;
const Moon = ({ size = 90 }) => (
  <View style={{ width: size, height: size }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: '#f3e9b5' }} />
    <View style={{ position: 'absolute', left: size * 0.24, top: -size * 0.05, width: size * 0.9, height: size * 0.9, borderRadius: size * 0.45, backgroundColor: '#0d1030' }} />
  </View>
);
// background that fades between day (warm) and night (dark blue with stars)
const PhaseBg = ({ night, children }) => {
  const v = useRef(new Animated.Value(night ? 1 : 0)).current;
  useEffect(() => { Animated.timing(v, { toValue: night ? 1 : 0, duration: 900, useNativeDriver: false }).start(); }, [night]);
  const bg = v.interpolate({ inputRange: [0, 1], outputRange: ['#3a2f12', '#0d1030'] });
  return (
    <Animated.View style={{ flex: 1, backgroundColor: bg }}>
      {night && <StarField />}
      {children}
    </Animated.View>
  );
};
// coloured sparks flying outwards once (no emoji)
const Sparks = ({ color = '#ffd66b', count = 14, radius = 130 }) => {
  const vals = useRef(Array.from({ length: count }, () => new Animated.Value(0))).current;
  useEffect(() => { Animated.stagger(35, vals.map((v) => Animated.timing(v, { toValue: 1, duration: 1000, easing: Easing.out(Easing.cubic), useNativeDriver: true }))).start(); }, []);
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, alignItems: 'center', justifyContent: 'center' }}>
      {vals.map((v, i) => {
        const ang = (i / count) * Math.PI * 2;
        return <Animated.View key={i} style={{ position: 'absolute', width: 9, height: 9, borderRadius: 5, backgroundColor: i % 3 === 0 ? '#fff' : color,
          opacity: v.interpolate({ inputRange: [0, 0.2, 1], outputRange: [0, 1, 0] }),
          transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, Math.cos(ang) * radius] }) }, { translateY: v.interpolate({ inputRange: [0, 1], outputRange: [0, Math.sin(ang) * radius] }) }, { scale: v.interpolate({ inputRange: [0, 0.3, 1], outputRange: [0.4, 1.3, 0.5] }) }] }} />;
      })}
    </View>
  );
};
// countdown bar that glides down and turns red at the end
const TimerBar = ({ left, total, color = '#6f78ff' }) => {
  const pct = total > 0 ? Math.max(0, Math.min(1, left / total)) : 0;
  const v = useRef(new Animated.Value(pct)).current;
  useEffect(() => { Animated.timing(v, { toValue: pct, duration: 900, easing: Easing.linear, useNativeDriver: false }).start(); }, [pct]);
  return (
    <View style={{ height: 7, borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.14)', overflow: 'hidden' }}>
      <Animated.View style={{ height: 7, borderRadius: 4, backgroundColor: left <= 10 ? '#ff5c6c' : color, width: v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} />
    </View>
  );
};
// horizontal bar that grows to its value when it appears (vote results)
const GrowBar = ({ pct, color }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => { Animated.timing(v, { toValue: pct, duration: 700, easing: Easing.out(Easing.cubic), useNativeDriver: false }).start(); }, [pct]);
  return <View style={{ height: 10, borderRadius: 5, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden', flex: 1 }}><Animated.View style={{ height: 10, borderRadius: 5, backgroundColor: color, width: v.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }) }} /></View>;
};
// big title that flashes across the screen when the phase changes
const PhaseSplash = ({ id, title, sub, color = '#fff' }) => {
  const v = useRef(new Animated.Value(0)).current;
  const [vis, setVis] = useState(false);
  useEffect(() => {
    if (!id) return;
    setVis(true); v.setValue(0);
    Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 380, easing: Easing.out(Easing.back(1.6)), useNativeDriver: true }),
      Animated.delay(950),
      Animated.timing(v, { toValue: 2, duration: 420, useNativeDriver: true }),
    ]).start(() => setVis(false));
  }, [id]);
  if (!vis) return null;
  return (
    <Animated.View pointerEvents="none" style={{ ...StyleSheet.absoluteFillObject, zIndex: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(4,5,18,0.6)',
      opacity: v.interpolate({ inputRange: [0, 1, 2], outputRange: [0, 1, 0] }) }}>
      <Animated.View style={{ alignItems: 'center', transform: [{ scale: v.interpolate({ inputRange: [0, 1, 2], outputRange: [0.6, 1, 1.25] }) }] }}>
        <Text style={{ color, fontSize: 46, fontWeight: '900', letterSpacing: 1, textAlign: 'center' }}>{title}</Text>
        {!!sub && <Text style={{ color: '#d6d9f5', fontSize: 16, marginTop: 6, textAlign: 'center' }}>{sub}</Text>}
      </Animated.View>
    </Animated.View>
  );
};
// "Waiting…" with animated dots
const Dots = ({ text }) => {
  const [n, setN] = useState(0);
  useEffect(() => { const t = setInterval(() => setN((x) => (x + 1) % 4), 450); return () => clearInterval(t); }, []);
  return <Text style={[s.rowText, { textAlign: 'center' }]}>{text}{'.'.repeat(n)}</Text>;
};
// two or three options in one rounded switch
const Segmented = ({ options, value, onChange }) => (
  <View style={{ flexDirection: 'row', backgroundColor: '#1b1e3b', borderRadius: 14, padding: 3 }}>
    {options.map((o) => (
      <TouchableOpacity key={o.id} activeOpacity={0.85} onPress={() => onChange(o.id)} style={{ flex: 1, alignItems: 'center', paddingVertical: 9, borderRadius: 11, backgroundColor: value === o.id ? '#5b6cff' : 'transparent', flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
        <Text style={{ color: value === o.id ? '#fff' : '#a9acc9', fontWeight: '800', fontSize: 14 }}>{o.label}</Text>
        {!!o.badge && <View style={[s.dot, { backgroundColor: o.badgeColor || '#d63a4a' }]}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{o.badge}</Text></View>}
      </TouchableOpacity>
    ))}
  </View>
);
// the lobby code as 5 tiles + a share button, one slim row
const CodeBar = ({ code, onShare }) => (
  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1e2140', borderRadius: 14, paddingVertical: 8, paddingHorizontal: 10 }}>
    <Text style={[s.sub, { fontSize: 12, marginRight: 2 }]}>CODE</Text>
    {code.split('').map((c, i) => (
      <PopIn key={i} delay={i * 70} from={0.4}><View style={{ width: 30, height: 38, borderRadius: 8, backgroundColor: '#2d3160', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>{c}</Text></View></PopIn>
    ))}
    <View style={{ flex: 1 }} />
    <TouchableOpacity onPress={onShare} style={{ backgroundColor: '#3a6fd8', paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10 }}><Text style={{ color: '#fff', fontWeight: '800' }}>Invite</Text></TouchableOpacity>
  </View>
);
// pulsing "invite" card shown after the last player
const InviteCard = ({ onPress }) => {
  const base = useGrid();
  const ctx = React.useContext(GridCtx);
  const cardW = ctx ? ctx.cardW : base.cardW;
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const l = Animated.loop(Animated.sequence([Animated.timing(v, { toValue: 1, duration: 900, useNativeDriver: true }), Animated.timing(v, { toValue: 0, duration: 900, useNativeDriver: true })]));
    l.start(); return () => l.stop();
  }, []);
  return (
    <Animated.View style={{ width: cardW, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.45, 1] }) }}>
      <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={[s.card, { width: '100%', borderStyle: 'dashed', borderColor: '#4a4f90', backgroundColor: 'transparent', minHeight: 96, justifyContent: 'center' }]}>
        <Text style={{ color: '#8ab4ff', fontSize: 30, fontWeight: '300' }}>＋</Text>
        <Text style={[s.sub, { fontSize: 11 }]}>Invite</Text>
      </TouchableOpacity>
    </Animated.View>
  );
};
// ± stepper on a small card (timers)
const MiniStepper = ({ label, value, onChange, min, max, step = 10, format }) => (
  <View style={{ flex: 1, backgroundColor: '#1e2140', borderRadius: 14, paddingVertical: 10, alignItems: 'center' }}>
    <Text style={[s.sub, { fontSize: 12 }]}>{label}</Text>
    <Bounce trigger={value}><Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', marginVertical: 4 }}>{format ? format(value) : value}</Text></Bounce>
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <TouchableOpacity style={s.miniStep} onPress={() => onChange(Math.max(min, value - step))}><Text style={s.stepText}>−</Text></TouchableOpacity>
      <TouchableOpacity style={s.miniStep} onPress={() => onChange(Math.min(max, value + step))}><Text style={s.stepText}>＋</Text></TouchableOpacity>
    </View>
  </View>
);
const QUICK_PHRASES = ['I agree', "I don't trust you", "Who's the villain?", "I'm a Townie!", 'Vote them out!', 'Let us wait'];
const QuickChips = ({ onPick }) => (
  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 10, paddingVertical: 6, gap: 8 }}>
    {QUICK_PHRASES.map((q) => <TouchableOpacity key={q} onPress={() => onPick(q)} style={{ backgroundColor: '#2d3160', paddingVertical: 7, paddingHorizontal: 12, borderRadius: 16 }}><Text style={{ color: '#fff', fontSize: 13, fontWeight: '600' }}>{q}</Text></TouchableOpacity>)}
  </ScrollView>
);

// what the host chose, shown to the joiners
function SettingsView({ isWw, settings }) {
  const line = (t) => <Text style={[s.sub, { lineHeight: 21 }]}>{t}</Text>;
  if (isWw) {
    const counts = settings.counts || {};
    const names = settings.roleNames || {};
    const ids = Object.keys(counts).filter((id) => counts[id] > 0);
    return (
      <View>
        <Text style={[s.label, { marginLeft: 4 }]}>Roles in this game</Text>
        {ids.length === 0 && line('The host is choosing the roles…')}
        <CardGrid cols={4}>
          {ids.map((id, i) => {
            const def = DEFAULT_ROLES.find((r) => r.id === id);
            return <PCard key={id} delay={i * 40} role={{ id, icon: null }} name={names[id] || (def && def.name) || id} sub={`× ${counts[id]}`} subColor="#ffd66b" />;
          })}
        </CardGrid>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {[['Night', settings.nightSecs], ['Discussion', settings.discussSecs], ['Voting', settings.voteSecs], ...(settings.trial !== false ? [['Trial', settings.trialSecs || 20]] : [])].map(([l, v]) => (
            <View key={l} style={{ flex: 1, backgroundColor: '#1e2140', borderRadius: 14, paddingVertical: 10, alignItems: 'center' }}>
              <Text style={[s.sub, { fontSize: 12 }]}>{l}</Text>
              <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>{secsText(v)}</Text>
            </View>
          ))}
        </View>
        <Text style={[s.sub, { marginTop: 10, textAlign: 'center' }]}>{settings.trial !== false ? 'Final verdict on: the accused stands in the middle and the village decides.' : 'No final verdict: the most voted player is out right away.'}</Text>
        <Text style={[s.sub, { marginTop: 4, textAlign: 'center' }]}>{settings.revealRoles ? "A dead player's role is shown to everyone" : "A dead player's role stays hidden"}</Text>
      </View>
    );
  }
  const cats = IMPOSTOR_CATEGORIES.filter((c) => settings.cats && settings.cats[c.id]);
  const tile = (l, v) => <View style={{ flex: 1, backgroundColor: '#1e2140', borderRadius: 14, paddingVertical: 10, alignItems: 'center' }}><Text style={[s.sub, { fontSize: 12 }]}>{l}</Text><Text style={{ color: '#fff', fontSize: 22, fontWeight: '800' }}>{v}</Text></View>;
  return (
    <View>
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>{tile('Impostors', settings.count)}{tile('Hints', settings.hints)}{tile('Minutes', settings.mins)}</View>
      <View style={[s.row, { flexDirection: 'column', alignItems: 'flex-start', gap: 2 }]}>
        {line(settings.seeCat ? 'Impostors see the category' : 'Impostors do not see the category')}
        {line(settings.seeMates ? 'Impostors know each other' : 'Impostors do not know each other')}
        {line(`Categories: ${cats.map((c) => c.name).join(', ') || 'none'}`)}
      </View>
    </View>
  );
}

// the counts the host's settings stand for (Auto = suggested for the number of players)
const wwCountsFor = (settings, n, list) => (settings.auto !== false ? suggestCounts(n, list) : (settings.counts || suggestCounts(n, list)));
// settings the host sees for Werewolf (roles, timers) — the Start button lives in the pinned footer
function WwSettings({ players, roles, settings, update }) {
  const n = players.length;
  const auto = settings.auto !== false;
  const counts = wwCountsFor(settings, n, roles);
  const total = roles.reduce((a, r) => a + (counts[r.id] || 0), 0);
  const setCount = (id, v) => update({ auto: false, counts: { ...counts, [id]: Math.max(0, v) } });
  return (
    <>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <Text style={[s.sub, { marginLeft: 4 }]}>Roles <Text style={{ color: total === n ? '#6ee7a8' : '#ff8a8a', fontWeight: '800' }}>{total} / {n}</Text> players</Text>
        <TouchableOpacity onPress={() => update({ auto: true })} style={{ backgroundColor: auto ? '#1f6b4a' : '#262a4d', paddingVertical: 6, paddingHorizontal: 12, borderRadius: 12 }}><Text style={{ color: '#fff', fontWeight: '700' }}>{auto ? 'Auto on' : 'Auto'}</Text></TouchableOpacity>
      </View>
      <CardGrid cols={4}>
        {roles.map((r, i) => (
          <PCard key={r.id} delay={i * 30} role={r} name={r.name} sub={r.team} subColor={teamColor(r.team)} on={(counts[r.id] || 0) > 0}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 }}>
              <TouchableOpacity hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} style={[s.miniStep, { width: 26, height: 26, borderRadius: 13 }]} onPress={() => setCount(r.id, (counts[r.id] || 0) - 1)}><Text style={s.stepText}>−</Text></TouchableOpacity>
              <Text style={[s.rowText, { minWidth: 16, textAlign: 'center', fontSize: 15 }]}>{counts[r.id] || 0}</Text>
              <TouchableOpacity hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} style={[s.miniStep, { width: 26, height: 26, borderRadius: 13 }]} onPress={() => setCount(r.id, (counts[r.id] || 0) + 1)}><Text style={s.stepText}>＋</Text></TouchableOpacity>
            </View>
          </PCard>
        ))}
      </CardGrid>
      <Text style={[s.label, { marginLeft: 4 }]}>Timers</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <MiniStepper label="Night" value={settings.nightSecs} min={10} max={180} format={secsText} onChange={(v) => update({ nightSecs: v })} />
        <MiniStepper label="Discussion" value={settings.discussSecs} min={30} max={600} format={secsText} onChange={(v) => update({ discussSecs: v })} />
        <MiniStepper label="Voting" value={settings.voteSecs} min={10} max={120} format={secsText} onChange={(v) => update({ voteSecs: v })} />
      </View>
      <SwitchRow title="Final verdict (trial)" sub="The most voted player stands in the middle; the others choose lynch or spare" value={settings.trial !== false} onChange={(v) => update({ trial: v })} />
      {settings.trial !== false && <View style={{ flexDirection: 'row', marginBottom: 10 }}><MiniStepper label="Trial length" value={settings.trialSecs || 20} min={10} max={60} format={secsText} onChange={(v) => update({ trialSecs: v })} /></View>}
      <SwitchRow title="Show a dead player's role" sub="Everybody learns the role of players who die" value={settings.revealRoles} onChange={(v) => update({ revealRoles: v })} />
    </>
  );
}

// ===================== CHARACTERS: head + outfit, the town circle, the shop =====================
// One character = an outfit layer with a head layer on top (images from assets/characters, or coloured placeholders).
const Character = ({ av, uid, size = 56, look, dead }) => {
  const { head, outfit, gear } = look || lookOf(av, uid);
  const S = size;
  const abs = { position: 'absolute', left: 0, top: 0, width: S, height: S };
  return (
    <View style={{ width: S, height: S, opacity: dead ? 0.4 : 1 }}>
      {outfit.src ? <Image source={outfit.src} style={abs} resizeMode="contain" /> : (
        <>
          <View style={{ position: 'absolute', left: S * 0.2, top: S * 0.52, width: S * 0.6, height: S * 0.46, borderTopLeftRadius: S * 0.26, borderTopRightRadius: S * 0.26, borderBottomLeftRadius: S * 0.08, borderBottomRightRadius: S * 0.08, backgroundColor: outfit.color }} />
          <View style={{ position: 'absolute', left: S * 0.4, top: S * 0.52, width: S * 0.2, height: S * 0.1, borderBottomLeftRadius: S * 0.1, borderBottomRightRadius: S * 0.1, backgroundColor: outfit.trim }} />
          <View style={{ position: 'absolute', left: S * 0.1, top: S * 0.6, width: S * 0.13, height: S * 0.13, borderRadius: S * 0.07, backgroundColor: head.skin || '#f5d0b0' }} />
          <View style={{ position: 'absolute', left: S * 0.77, top: S * 0.6, width: S * 0.13, height: S * 0.13, borderRadius: S * 0.07, backgroundColor: head.skin || '#f5d0b0' }} />
        </>
      )}
      {head.src ? <Image source={head.src} style={abs} resizeMode="contain" /> : (
        <>
          <View style={{ position: 'absolute', left: S * 0.27, top: S * 0.06, width: S * 0.46, height: S * 0.46, borderRadius: S * 0.23, backgroundColor: head.skin }} />
          {!!head.hair && <View style={{ position: 'absolute', left: S * 0.27, top: S * 0.04, width: S * 0.46, height: S * 0.2, borderTopLeftRadius: S * 0.23, borderTopRightRadius: S * 0.23, borderBottomLeftRadius: S * 0.05, borderBottomRightRadius: S * 0.05, backgroundColor: head.hair }} />}
          <View style={{ position: 'absolute', left: S * 0.38, top: S * 0.28, width: S * 0.06, height: S * 0.07, borderRadius: S * 0.03, backgroundColor: '#1a1a24' }} />
          <View style={{ position: 'absolute', left: S * 0.56, top: S * 0.28, width: S * 0.06, height: S * 0.07, borderRadius: S * 0.03, backgroundColor: '#1a1a24' }} />
          <View style={{ position: 'absolute', left: S * 0.42, top: S * 0.4, width: S * 0.16, height: S * 0.04, borderRadius: S * 0.02, backgroundColor: 'rgba(30,20,20,0.55)' }} />
        </>
      )}
      {!!gear && (gear.src ? <Image source={gear.src} style={abs} resizeMode="contain" /> : gear.kind === 'cap' ? (
        <View style={{ position: 'absolute', left: S * 0.25, top: S * 0.0, width: S * 0.5, height: S * 0.2, borderTopLeftRadius: S * 0.25, borderTopRightRadius: S * 0.25, backgroundColor: gear.color }} />
      ) : gear.kind === 'crown' ? (
        <View style={{ position: 'absolute', left: S * 0.3, top: S * 0.0, width: S * 0.4, height: S * 0.13, borderBottomWidth: S * 0.04, borderBottomColor: '#b3862a', borderTopLeftRadius: S * 0.04, borderTopRightRadius: S * 0.04, backgroundColor: gear.color }} />
      ) : null)}
    </View>
  );
};

// one player on the ring. The accused glides to the middle of the circle.
const CircleSlot = ({ p, x, y, size, cx, cy, accused, isMe, dead, silenced, badge, ring, check, onPress }) => {
  const t = useRef(new Animated.Value(accused ? 1 : 0)).current;
  useEffect(() => { Animated.spring(t, { toValue: accused ? 1 : 0, friction: 6, tension: 50, useNativeDriver: true }).start(); }, [accused]);
  const W = size + 18;
  const label = isMe ? 'You' : p.name;
  return (
    <Animated.View style={{ position: 'absolute', left: x - W / 2, top: y - size / 2, width: W, alignItems: 'center', zIndex: accused ? 20 : 1,
      transform: [{ translateX: t.interpolate({ inputRange: [0, 1], outputRange: [0, cx - x] }) }, { translateY: t.interpolate({ inputRange: [0, 1], outputRange: [0, cy - y - 6] }) }, { scale: t.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }] }}>
      <TouchableOpacity activeOpacity={0.8} onPress={onPress} hitSlop={{ top: 4, bottom: 10, left: 4, right: 4 }} style={{ alignItems: 'center' }}>
        <Bounce trigger={dead}>
          <View style={{ borderRadius: size / 2 + 4, borderWidth: ring ? 2 : 0, borderColor: ring || 'transparent', backgroundColor: ring ? 'rgba(255,255,255,0.08)' : 'transparent' }}>
            <Character av={p.av} uid={p.uid} size={size} dead={dead} />
            {dead && <Text style={{ position: 'absolute', alignSelf: 'center', top: size * 0.22, color: '#ff5c6c', fontSize: size * 0.5, fontWeight: '900' }}>✕</Text>}
            {check && <View style={{ position: 'absolute', top: -2, right: -4, width: 18, height: 18, borderRadius: 9, backgroundColor: '#2fbf84', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#fff', fontWeight: '900', fontSize: 11 }}>✓</Text></View>}
            {!!badge && <PopIn from={0.3} style={{ position: 'absolute', top: -4, left: -4 }}><View style={{ minWidth: 20, height: 20, borderRadius: 10, backgroundColor: '#d63a4a', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}><Text style={{ color: '#fff', fontWeight: '900', fontSize: 11 }}>{badge}</Text></View></PopIn>}
            {silenced && !dead && <View style={{ position: 'absolute', bottom: 0, right: -4, backgroundColor: '#ffcf70', borderRadius: 8, paddingHorizontal: 4 }}><Text style={{ color: '#3a2a00', fontWeight: '900', fontSize: 9 }}>MUTE</Text></View>}
          </View>
        </Bounce>
        <Text style={{ color: isMe ? '#ffd66b' : dead ? '#8a8ca8' : '#e8eaff', fontSize: 10, fontWeight: isMe ? '800' : '600', marginTop: 1, maxWidth: W + 6, textAlign: 'center' }} numberOfLines={1}>{label}</Text>
      </TouchableOpacity>
    </Animated.View>
  );
};

// All living players stand in a circle (up to 16). Tap one to act. `pickable`: ids that can be chosen right now. `marked`: ids with a check.
function TownCircle({ players, ww, me, chat, onTap, pickable, marked, height = 300, center }) {
  const { width: winW } = useWindowDimensions();
  const [w, setW] = useState(winW);
  const N = Math.max(1, players.length);
  const h = height;
  const cx = w / 2; const cy = h / 2 - 4;
  const calc = (sz) => ({ rx: Math.max(40, w / 2 - sz / 2 - 10), ry: Math.max(40, h / 2 - sz / 2 - 16) });
  let size = 56; let { rx, ry } = calc(size);
  const per = (a, b) => 2 * Math.PI * Math.sqrt((a * a + b * b) / 2);
  size = Math.max(30, Math.min(64, (per(rx, ry) / N) * 0.88));
  ({ rx, ry } = calc(size));
  const meIdx = Math.max(0, players.findIndex((p) => p.uid === me));
  const pos = players.map((p, i) => {
    const a = Math.PI / 2 + ((i - meIdx) / N) * Math.PI * 2;   // I stand at the bottom
    return { p, x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
  });
  const accused = ww.trial && ww.trial.target;
  const tally = (ww.phase === 'trial' || ww.phase === 'result') && ww.lastVote ? ww.lastVote.tally || {} : {};
  const now = lobbyApi.serverNow();
  const bubbles = [];
  const seenU = new Set();
  for (let i = chat.length - 1; i >= 0 && bubbles.length < 3; i--) {
    const m = chat[i];
    if (seenU.has(m.uid) || !m.ts || now - m.ts > 7000) continue;
    seenU.add(m.uid);
    const at = pos.find((q) => q.p.uid === m.uid);
    if (at) bubbles.push({ m, at });
  }
  const sq = Math.min(rx, ry) * 1.15;
  return (
    <View style={{ height: h }} onLayout={(e) => setW(e.nativeEvent.layout.width)}>
      {w > 0 && (
        <>
          <View pointerEvents="none" style={{ position: 'absolute', left: cx - sq * 0.8, top: cy - sq * 0.8, width: sq * 1.6, height: sq * 1.6, borderRadius: sq * 0.8, backgroundColor: accused ? 'rgba(214,58,74,0.14)' : 'rgba(255,255,255,0.05)', borderWidth: 2, borderColor: accused ? 'rgba(255,92,108,0.5)' : 'rgba(255,255,255,0.1)' }} />
          {!accused && !!center && <View pointerEvents="none" style={{ position: 'absolute', left: cx - sq * 0.62, top: cy - 38, width: sq * 1.24, height: 76, alignItems: 'center', justifyContent: 'center' }}>{center}</View>}
          {pos.map(({ p, x, y }) => {
            const isDead = !!(ww.dead && ww.dead[p.uid]);
            const isPick = !!(pickable && pickable.has(p.uid));
            return (
              <CircleSlot key={p.uid} p={p} x={x} y={y} size={size} cx={cx} cy={cy} accused={accused === p.uid} isMe={p.uid === me} dead={isDead}
                silenced={!!(ww.silenced && ww.silenced[p.uid])} badge={tally[p.uid] || 0} check={!!(marked && marked.includes(p.uid))}
                ring={accused === p.uid ? '#ff5c6c' : isPick ? '#6f78ff' : null} onPress={() => onTap(p.uid)} />
            );
          })}
          {bubbles.map(({ m, at }) => {
            const bw = 120;
            const left = Math.max(2, Math.min(w - bw - 2, at.x - bw / 2));
            const top = Math.max(0, at.y - size / 2 - 34);
            return (
              <FadeUp key={m.id} dy={6} duration={200} style={{ position: 'absolute', left, top, width: bw, zIndex: 40, alignItems: 'center' }}>
                <View style={{ backgroundColor: '#fff', borderRadius: 10, paddingVertical: 3, paddingHorizontal: 7 }}>
                  <Text style={{ color: '#1a1d38', fontSize: 11, fontWeight: '600' }} numberOfLines={2}>{m.text}</Text>
                </View>
              </FadeUp>
            );
          })}
        </>
      )}
    </View>
  );
}

// bottom sheet when you tap a character: look at them, whisper, vote …
function PlayerSheet({ p, ww, isMe, roleById, rounds, onClose }) {
  const isDead = !!(ww.dead && ww.dead[p.uid]);
  const rid = ww.roles && ww.roles[p.uid];
  const t = tierOf(p.rating);
  const status = isDead ? `Dead${rid ? ` — was ${roleById(rid).name}` : ''}` : (ww.silenced && ww.silenced[p.uid]) ? 'Alive (cannot talk today)' : 'Alive';
  return (
    <Overlay onClose={onClose}><View style={{ flex: 1, backgroundColor: 'rgba(4,5,18,0.78)', justifyContent: 'flex-end' }}>
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      <FadeUp dy={40} style={{ alignItems: 'stretch' }}>
        <View style={{ backgroundColor: '#1a1d38', padding: 16, borderTopLeftRadius: 22, borderTopRightRadius: 22, gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
            <View style={{ backgroundColor: '#25284a', borderRadius: 18, padding: 4 }}><Character av={p.av} uid={p.uid} size={84} dead={isDead} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[s.title, { fontSize: 21 }]} numberOfLines={1}>{p.name}{isMe ? ' (you)' : ''}</Text>
              <Text style={[s.sub, { marginTop: 2 }]}>{t.cur.name} · ⭐ {p.rating || 0}</Text>
              <Text style={{ color: isDead ? '#ff8a9a' : '#6ee7a8', fontWeight: '700', marginTop: 4 }}>{status}</Text>
            </View>
          </View>
          {rounds}
          <Btn title="Close" kind="ghost" sfx="none" onPress={onClose} />
        </View>
      </FadeUp>
    </View></Overlay>
  );
}

// the wardrobe + shop: try things on, buy with coins, wear them
function CharacterScreen({ onBack, code, embedded }) {
  const [data, setData] = useState(null);       // { coins, owned, avatar }
  const [err, setErr] = useState('');
  const [mode, setMode] = useState('wardrobe');  // wardrobe | shop
  const [part, setPart] = useState('head');      // head (face) | gear (headgear) | outfit
  const [look, setLook] = useState(null);        // what is shown on the preview { h, o }
  const [busy, setBusy] = useState(false);
  const [uid, setUid] = useState('');
  useEffect(() => {
    if (!lobbyApi.configured) { setErr('Online features are not set up in this build.'); return; }
    Promise.all([lobbyApi.wardrobe(), lobbyApi.account()]).then(([d, a]) => {
      setData(d); setUid(a.uid);
      const l = lookOf(d.avatar, a.uid);
      setLook({ h: l.head.id, o: l.outfit.id, g: l.gear.id });
    }).catch(() => setErr('Could not load your wardrobe. Check your connection.'));
  }, []);
  const worn = data ? lookOf(data.avatar, uid) : null;
  const items = part === 'head' ? HEADS : part === 'gear' ? GEARS : OUTFITS;
  const KEY = { head: 'h', gear: 'g', outfit: 'o' };
  const list = data ? items.filter((it) => (mode === 'shop' ? !isOwned(it, data.owned) : isOwned(it, data.owned))) : [];
  const sel = look ? look[KEY[part]] : null;
  const previewLook = look ? lookOf(look, uid) : null;
  const wornId = worn ? (part === 'head' ? worn.head.id : part === 'gear' ? worn.gear.id : worn.outfit.id) : null;
  const hItem = look ? findOr(HEADS, look.h) : null; const oItem = look ? findOr(OUTFITS, look.o) : null; const gItem = look ? findOr(GEARS, look.g) : null;
  const needBuy = !data || !look ? null : !isOwned(hItem, data.owned) ? hItem : !isOwned(oItem, data.owned) ? oItem : !isOwned(gItem, data.owned) ? gItem : null;   // what the preview still needs to be bought
  const otherLocked = false;
  const same = !!(worn && look && worn.head.id === look.h && worn.outfit.id === look.o && worn.gear.id === look.g);
  const wear = async () => {
    setBusy(true);
    try { const av = await lobbyApi.equip(look.h, look.o, code, look.g); setData((d) => ({ ...d, avatar: av })); Sound.play('proceed'); } catch (e) { Alert.alert('Could not save', String((e && e.message) || e)); }
    setBusy(false);
  };
  const buy = async () => {
    setBusy(true);
    try {
      const r = await lobbyApi.buyItem(needBuy.id, needBuy.price);
      setData((d) => ({ ...d, coins: r.coins, owned: r.owned }));
      Sound.play('proceed');
    } catch (e) { Alert.alert('Could not buy', String((e && e.message) || e)); }
    setBusy(false);
  };
  const confirmBuy = () => Alert.alert(`Buy ${needBuy.name}?`, `${needBuy.price} coins`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Buy', onPress: buy }]);
  const tile = (it, i) => {
    const on = it.id === sel;
    const base = look || { h: '', o: '', g: 'none' };
    const tl = lookOf({ ...base, [KEY[part]]: it.id }, uid);
    return (
      <PopIn key={it.id} delay={i * 25} from={0.7} style={{ width: '31.5%' }}>
        <TouchableOpacity activeOpacity={0.85} onPress={() => setLook({ ...base, [KEY[part]]: it.id })} style={[s.card, { width: '100%' }, on && s.cardOn]}>
          <Character look={tl} size={64} />
          <Text style={[s.cardName, { fontSize: 12 }]} numberOfLines={1}>{it.name}</Text>
          <Text style={[s.sub, { fontSize: 11, color: it.id === wornId ? '#6ee7a8' : isOwned(it, data.owned) ? '#a9acc9' : '#ffd66b' }]}>{it.id === wornId ? 'Wearing' : isOwned(it, data.owned) ? 'Owned' : `${it.price} coins`}</Text>
        </TouchableOpacity>
      </PopIn>
    );
  };
  return (
    <View style={{ flex: 1 }}>
      <Header title="My character" onBack={onBack} right={data ? <View style={{ backgroundColor: '#3a3320', borderRadius: 14, paddingVertical: 5, paddingHorizontal: 12 }}><Text style={{ color: '#ffd66b', fontWeight: '900' }}>{data.coins} coins</Text></View> : null} />
      {!data ? <View style={s.center}><Text style={s.sub}>{err || 'Loading…'}</Text></View> : (
        <>
          <View style={{ alignItems: 'center', paddingVertical: 10 }}>
            <View style={{ width: 170, height: 150, alignItems: 'center', justifyContent: 'center' }}>
              <Glow color="#6f78ff" size={150} />
              <Bob amount={4} duration={1400}><Character look={previewLook} size={130} /></Bob>
            </View>
          </View>
          <View style={{ paddingHorizontal: 12, gap: 8 }}>
            <Segmented value={mode} onChange={setMode} options={[{ id: 'wardrobe', label: 'Wardrobe' }, { id: 'shop', label: 'Shop' }]} />
            <Segmented value={part} onChange={setPart} options={[{ id: 'head', label: 'Faces' }, { id: 'gear', label: 'Headgear' }, { id: 'outfit', label: 'Outfits' }]} />
          </View>
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 12, flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {list.length === 0 && <Text style={[s.sub, { textAlign: 'center', width: '100%', marginTop: 20 }]}>{mode === 'shop' ? 'You own everything here. Nice!' : 'Nothing here yet.'}</Text>}
            {list.map(tile)}
            {!usingArt && <Text style={[s.sub, { width: '100%', textAlign: 'center', fontSize: 11, marginTop: 8 }]}>Placeholder art — add your own pictures in assets/characters.</Text>}
          </ScrollView>
          <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: '#2d3160', backgroundColor: '#14162b', gap: 6 }}>
            {needBuy ? (
              <>
                <Text style={[s.sub, { textAlign: 'center', color: data.coins >= needBuy.price ? '#a9acc9' : '#ff8a8a' }]}>{data.coins >= needBuy.price ? `${needBuy.name} — ${needBuy.price} coins` : `You need ${needBuy.price - data.coins} more coins. Play and win games to earn coins.`}</Text>
                <Btn title={`Buy for ${needBuy.price} coins`} onPress={confirmBuy} disabled={busy || data.coins < needBuy.price} />
              </>
            ) : (
              <>
                {otherLocked && <Text style={[s.sub, { textAlign: 'center', fontSize: 12, color: '#ffcf70' }]}>Your preview has an item you have not bought yet — open the Shop tab to buy it.</Text>}
                <Btn title={same ? 'Wearing this look' : 'Wear this look'} onPress={wear} disabled={busy || same || otherLocked} />
              </>
            )}
            <Text style={[s.sub, { textAlign: 'center', fontSize: 11 }]}>Earn coins: +{COIN_GAME} per game, +{COIN_WIN} more for a win.</Text>
          </View>
        </>
      )}
    </View>
  );
}
const findOr = (list, id) => list.find((x) => x.id === id) || list[0];

// the role card: flips open when the game starts, can be opened again from the top bar
// full-screen layer that always sits on top of everything (a real Modal, so it can never end up inside the layout)
const Overlay = ({ onClose, children }) => (
  <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>{children}</Modal>
);
function RoleSheet({ role, mine, intro, onClose }) {
  const [flipped, setFlipped] = useState(!intro);
  const tc = role.team === 'Villain' ? '#ff5c6c' : role.team === 'Neutral' ? '#ffd24d' : '#3ddc97';
  return (
    <Overlay onClose={onClose}><View style={{ flex: 1, backgroundColor: 'rgba(6,7,22,0.98)' }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20, paddingTop: 44, paddingBottom: 32 }}>
        {!flipped ? (
          <TouchableOpacity activeOpacity={0.9} onPress={() => setFlipped(true)} style={{ alignItems: 'center' }}>
            <Bob>
              <View style={{ width: 210, height: 290, borderRadius: 22, borderWidth: 3, borderColor: '#6f78ff', backgroundColor: '#1d2150', alignItems: 'center', justifyContent: 'center' }}>
                <Glow color="#6f78ff" size={250} />
                <Text style={{ color: '#8ab4ff', fontSize: 90, fontWeight: '900' }}>?</Text>
              </View>
            </Bob>
            <Text style={[s.title, { marginTop: 22, textAlign: 'center' }]}>Your secret role</Text>
            <Text style={[s.sub, { marginTop: 6, textAlign: 'center' }]}>Make sure nobody is looking, then tap the card.</Text>
          </TouchableOpacity>
        ) : (
          <View style={{ alignItems: 'center', width: '100%' }}>
            <View style={{ width: 150, height: 150, alignItems: 'center', justifyContent: 'center' }}>
              <Glow color={tc} size={170} />
              <Sparks color={tc} radius={100} />
              <FlipIn><RoleAvatar role={role} size={128} /></FlipIn>
            </View>
            <FadeUp delay={250} dy={14}><Text style={{ color: tc, fontSize: 32, fontWeight: '900', marginTop: 2 }}>{role.name}</Text></FadeUp>
            <FadeUp delay={350} dy={14}><Tag team={role.team} /></FadeUp>
            <FadeUp delay={450} dy={14}><Text style={[s.sub, { marginTop: 12, lineHeight: 21, textAlign: 'center' }]}>{role.desc}</Text></FadeUp>
            {(mine.mates || []).length > 0 && <FadeUp delay={550} dy={14}><Text style={[s.rowText, { marginTop: 14, color: '#ff8a9a', textAlign: 'center' }]}>Your villain team: {mine.mates.join(', ')}</Text></FadeUp>}
            {!!mine.target && <FadeUp delay={550} dy={14}><Text style={[s.rowText, { marginTop: 14, color: '#ffd66b', textAlign: 'center' }]}>Your target: {mine.target}</Text></FadeUp>}
            {(mine.notices || []).length > 0 && (
              <View style={{ width: '100%', backgroundColor: '#1e2140', borderRadius: 14, padding: 12, marginTop: 14 }}>
                <Text style={s.label}>Secret news</Text>
                {Object.values(mine.notices).map((t, i) => <Text key={i} style={[s.rowText, { fontWeight: '400', fontSize: 15, marginBottom: 4 }]}>{t}</Text>)}
              </View>
            )}
            <Btn title={intro ? "Got it — let's play" : 'Close'} onPress={onClose} style={{ marginTop: 18, alignSelf: 'stretch' }} />
          </View>
        )}
      </ScrollView>
    </View></Overlay>
  );
}

// players in one swipeable row: alive / dead / silenced at a glance
function PlayerStrip({ players, ww, me, roleById }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 6, gap: 10 }}>
      {players.map((p) => {
        const isDead = !!(ww.dead && ww.dead[p.uid]);
        const rid = ww.roles && ww.roles[p.uid];
        const r = rid ? roleById(rid) : null;
        const sil = ww.silenced && ww.silenced[p.uid];
        return (
          <Bounce key={p.uid} trigger={isDead} style={{ alignItems: 'center', width: 64, opacity: isDead ? 0.45 : 1 }}>
            <View style={{ borderWidth: 2, borderColor: isDead ? '#7a1f2b' : sil ? '#ffcf70' : '#3ddc97', borderRadius: 26, padding: 2 }}>
              {r ? <RoleAvatar role={r} size={38} /> : <Avatar fallback={p.name[0].toUpperCase()} size={38} />}
            </View>
            <Text style={{ color: p.uid === me ? '#ffd66b' : '#d6d9f5', fontSize: 12, marginTop: 2, fontWeight: p.uid === me ? '800' : '600' }} numberOfLines={1}>{p.uid === me ? `${p.name} (you)` : p.name}</Text>
          </Bounce>
        );
      })}
    </ScrollView>
  );
}

// What a player sees during an online Werewolf game: ONE focused screen per phase, buttons pinned at the bottom (no long scrolling)
function WwPlay({ code, snap, roleById, isHost, onAgain, onBack, onLeave, chat, talkBlock, onSend, onWhisper, goTab, introSeen, setIntroSeen }) {
  const { meta, ww, mine, prompt, me, players } = snap;
  const [picks, setPicks] = useState([]);
  const [picks2, setPicks2] = useState([]);   // the Wendigo's second choice (who to kidnap)
  const [stage, setStage] = useState(0);      // 0 = eliminate, 1 = kidnap
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState(false);
  const [roleOpen, setRoleOpen] = useState(false);
  const [hostOpen, setHostOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [sheet, setSheet] = useState(null);     // uid of the player whose card is open
  const [newsHidden, setNewsHidden] = useState(0);   // day whose secret news the player tapped away
  const { height: winH } = useWindowDimensions();
  const nowS = lobbyApi.serverNow();
  useBack(() => { if (sheet) setSheet(null); else if (hostOpen) setHostOpen(false); else setRoleOpen(false); return true; }, hostOpen || roleOpen || !!sheet);
  const nameOf = (uid) => (players.find((p) => p.uid === uid) || {}).name || '?';
  const phase = ww ? ww.phase : '';
  const dead = !!(ww && ww.dead && ww.dead[me]);
  const left = ww && ww.endsAt ? Math.max(0, Math.round((ww.endsAt - nowS) / 1000)) : 0;
  const keyNow = ww ? `${phase}:${ww.day}:${prompt ? prompt.night : ''}` : '';
  useEffect(() => { setPicks([]); setPicks2([]); setStage(0); setSent(''); setSheet(null); }, [keyNow]);
  const revealed = meta.state === 'revealed';
  const introOpen = !!(mine && mine.role && introSeen !== mine.round && !revealed);
  const night = phase === 'night' || phase === 'revenge';
  const totalRef = useRef({ k: '', v: 1 });
  const tk = ww ? `${phase}:${ww.day}` : '';
  if (totalRef.current.k !== tk) totalRef.current = { k: tk, v: Math.max(1, left) }; else if (left > totalRef.current.v) totalRef.current.v = left;
  // sounds: the same night / day music, killed and win jingles as the moderator mode
  useEffect(() => { if (ww && !revealed) Sound.setTrack(night ? 'night' : 'day'); }, [night, revealed, !!ww]);
  useEffect(() => {
    if (!revealed) return undefined;
    Sound.pauseMusic();
    const kind = meta.result && meta.result.kind;
    const t = setTimeout(() => Sound.play(kind === 'villain' ? 'villain' : kind === 'none' ? 'deny' : 'victory'), 700);
    return () => { clearTimeout(t); Sound.stop('victory'); Sound.stop('villain'); };
  }, [revealed, meta.round]);
  const deadCount = ww && ww.dead ? Object.keys(ww.dead).length : 0;
  const prevDead = useRef(null);
  useEffect(() => { if (prevDead.current !== null && deadCount > prevDead.current && !revealed) Sound.play('killed'); prevDead.current = deadCount; }, [deadCount]);
  useEffect(() => () => { Sound.setTrack('day'); }, []);
  const myRole = mine && mine.role ? roleById(mine.role) : null;
  const newsNow = mine && mine.notices ? Object.values(mine.notices).filter((t) => String(t).startsWith(`Night ${ww ? ww.day : 0}:`)) : [];   // what the Seer / Lookout / ... learned last night
  const cmd = (c) => { if (wwHostCmd.current) wwHostCmd.current(c); };
  const send = async (kind, value, value2) => {
    setBusy(true);
    try {
      if (kind === 'action') await lobbyApi.submitAction(code, prompt.night, value, value2);
      else if (kind === 'trial') await lobbyApi.submitTrialVote(code, ww.day, value);
      else await lobbyApi.submitVote(code, ww.day, value);
      setSent(JSON.stringify([value, value2 || null]));
    } catch (e) { Alert.alert('Could not send', String((e && e.message) || e)); }
    setBusy(false);
  };
  // a dead player has no night power: the decoy prompt is answered silently ("none") so the night can still end early, and nothing is shown
  const deadDecoy = !!(dead && prompt && prompt.ghost && phase === 'night' && prompt.night === (ww && ww.day));
  useEffect(() => { if (deadDecoy && !sent) lobbyApi.submitAction(code, prompt.night, ['none'], prompt.second ? ['none'] : null).then(() => setSent(JSON.stringify([['none'], null]))).catch(() => {}); }, [deadDecoy, sent]);
  const aliveIds = ww && ww.alive ? Object.keys(ww.alive) : [];

  if (!ww || !mine || !myRole) return <View style={s.center}><Dots text="Getting your role" /></View>;

  const tc = night ? '#8ab4ff' : '#ffd66b';
  const title = revealed ? 'Game over' : { night: 'Night', discuss: 'Day', vote: 'Vote', trial: 'Trial', result: 'Result', revenge: 'Revenge' }[phase] || '';
  const ready = ww.need > 0 ? `${ww.ready || 0} / ${ww.need} ready` : '';
  const splash = { night: [`Night ${ww.day}`, 'The village falls asleep', '#8ab4ff'], discuss: [`Day ${ww.day}`, 'Who can be trusted?', '#ffd66b'], vote: ['Vote!', 'Choose who to eliminate', '#ff8a9a'], trial: ['Final verdict', 'Lynch or spare?', '#ff8a9a'], revenge: ['Revenge!', 'The Avenger strikes back', '#ff8a9a'] }[phase];

  // ---- top bar
  const topBar = (
    <View style={{ paddingHorizontal: 12, paddingTop: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <TouchableOpacity onPress={onLeave} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={{ color: '#fff', fontSize: 30, fontWeight: '300', marginTop: -4 }}>‹</Text></TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={{ color: tc, fontSize: 20, fontWeight: '900' }}>{title}{!revealed ? ` · Day ${ww.day}` : ''}</Text>
          <Text style={{ color: '#ffd66b', fontSize: 12, fontWeight: '700' }} numberOfLines={1}>{nameOf(me)} · {myRole.name}{!revealed && !!ready ? `  ·  ${ready}` : ''}</Text>
        </View>
        {!revealed && ww.endsAt > 0 && <Bounce trigger={left <= 5 ? left : 'x'}><Text style={{ fontSize: 30, color: left <= 10 ? '#ff6b7a' : '#fff', fontWeight: '800', fontVariant: ['tabular-nums'] }}>{mmss(left)}</Text></Bounce>}
        <TouchableOpacity onPress={() => setRoleOpen(true)} style={{ borderWidth: 2, borderColor: TEAM_COLOR[myRole.team], borderRadius: 14, padding: 2 }}><RoleAvatar role={myRole} size={34} /></TouchableOpacity>
        {isHost && !revealed && <TouchableOpacity onPress={() => setHostOpen(true)} style={{ backgroundColor: '#262a4d', borderRadius: 12, paddingVertical: 8, paddingHorizontal: 10 }}><Text style={{ color: '#ffd66b', fontWeight: '800', fontSize: 12 }}>HOST</Text></TouchableOpacity>}
      </View>
      {!revealed && ww.endsAt > 0 && <View style={{ marginTop: 6 }}><TimerBar left={left} total={totalRef.current.v} color={night ? '#6f78ff' : '#e0952b'} /></View>}
      {dead && <Text style={{ color: '#ff8a9a', fontWeight: '700', textAlign: 'center', marginTop: 6, fontSize: 12 }}>You are dead — chat with the other ghosts in the Ghosts tab</Text>}
      {!!(ww.silenced && ww.silenced[me]) && !dead && <Text style={{ color: '#ffcf70', fontWeight: '700', textAlign: 'center', marginTop: 6, fontSize: 12 }}>{ww.silenced[me] === 'wendigo' ? 'You were kidnapped — you cannot talk today' : 'The Police silenced you today'}</Text>}
    </View>
  );

  const targetGrid = (ids, isOn, onTap) => (
    <CardGrid cols={4} pad={24}>
      {ids.map((id, i) => <PCard key={id} delay={i * 25} name={`${nameOf(id)}${id === me ? ' (you)' : ''}`} on={isOn(id)} onPress={() => onTap(id)} />)}
    </CardGrid>
  );

  let main = null; let footer = null;
  const promptNow = !deadDecoy && prompt && ((phase === 'night' && prompt.night === ww.day) || (phase === 'revenge' && String(prompt.night).startsWith('rev')));
  const pr = promptNow ? prompt : null;
  const two = !!(pr && pr.second);
  const stg = two ? stage : 0;
  const cur = pr ? (stg === 1 ? pr.second : pr) : null;
  const curPicks = stg === 1 ? picks2 : picks;
  const setCur = stg === 1 ? setPicks2 : setPicks;
  const mySent = sent ? JSON.parse(sent)[0] : null;
  const accusedId = ww.trial && ww.trial.target;
  // the circle: who can be tapped for the current job, who has a check mark
  let pickable = null; let marked = [];
  if (!revealed && night && pr && !pr.selfOnly && cur) { pickable = new Set(cur.targets); marked = curPicks; }
  else if (!revealed && phase === 'vote' && !dead) { pickable = new Set(aliveIds.filter((id) => id !== me)); marked = mySent && mySent !== 'skip' ? [mySent] : []; }
  const onCircleTap = (uid) => {
    if (pickable && night && pr && pickable.has(uid)) {   // night: one tap picks (or un-picks) the player
      const has = curPicks.includes(uid);
      setSent('');
      setCur(has ? curPicks.filter((x) => x !== uid) : (cur.need === 1 ? [uid] : [...curPicks, uid].slice(-cur.need)));
      return;
    }
    setSheet(uid);
  };

  if (revealed && meta.result) {
    const R = meta.result;
    const iWon = !!(R.gains && R.gains[me] && R.gains[me].won);
    const col = R.kind === 'villain' ? '#ff5c6c' : R.kind === 'none' ? '#a9acc9' : '#3ddc97';
    main = (
      <ScrollView contentContainerStyle={{ padding: 12, alignItems: 'center' }}>
        <View style={{ height: 130, alignItems: 'center', justifyContent: 'center', width: '100%' }}>
          <Glow color={col} size={170} />
          <Sparks color={col} radius={150} count={18} />
          <PopIn from={0.2}><Text style={{ color: col, fontSize: 40, fontWeight: '900', textAlign: 'center' }}>{R.kind === 'villain' ? 'VILLAINS WIN' : R.kind === 'townie' ? 'TOWN WINS' : 'DRAW'}</Text></PopIn>
        </View>
        <FadeUp delay={300}><Text style={[s.rowText, { textAlign: 'center', marginBottom: 4 }]}>{R.text}</Text></FadeUp>
        {iWon && <FadeUp delay={500}><Text style={{ color: '#ffd66b', fontWeight: '800', marginBottom: 8 }}>You won +{R.gains[me].pts} rating</Text></FadeUp>}
        <View style={{ width: '100%', marginTop: 8 }}>
          <CardGrid cols={4} pad={24}>
            {players.map((p, i) => {
              const r = roleById((R.roles || {})[p.uid]);
              const g = R.gains && R.gains[p.uid];
              return (
                <PCard key={p.uid} delay={400 + i * 90} role={r} name={`${p.name}${p.uid === me ? ' (you)' : ''}`} sub={r.name} subColor={teamColor(r.team)} on={!!(g && g.won)}>
                  {!!g && <Text style={[s.sub, { fontSize: 11, color: g.won ? '#ffd66b' : '#a9acc9' }]}>{g.won ? `+${g.pts}` : '+0'}</Text>}
                </PCard>
              );
            })}
          </CardGrid>
        </View>
      </ScrollView>
    );
    footer = isHost ? (
      <View style={{ gap: 8 }}>
        <Btn title="Play again (new roles)" onPress={onAgain} />
        <Btn title="Back to the lobby" kind="ghost" sfx="deny" onPress={onBack} />
      </View>
    ) : <Dots text="Waiting for the host" />;
  } else if (night) {
    if (promptNow) {
      const done = !!sent;
      const okAll = picks.length === pr.need && (!two || picks2.length === pr.second.need);
      main = (
        <View style={{ flex: 1 }}>
          <FadeUp key={`h${stg}`} dy={10} style={{ alignItems: 'stretch', paddingHorizontal: 12, paddingTop: 6 }}>
            <View style={[s.row, { backgroundColor: 'rgba(43,34,80,0.9)', marginBottom: 6 }]}>
              <RoleAvatar role={roleById(pr.roleId)} size={44} />
              <View style={{ flex: 1 }}>
                <Text style={[s.rowText, { fontSize: 15 }]}>{stg === 1 ? pr.second.text : pr.text}</Text>
                {pr.usesLeft != null && <Text style={s.sub}>Uses left: {pr.usesLeft}</Text>}
                {pr.doused !== undefined && <Text style={s.sub}>🛢️ Doused: {pr.doused.length ? pr.doused.map(nameOf).join(', ') : 'nobody yet'}</Text>}
                {pr.selfLeft !== undefined && <Text style={s.sub}>{pr.selfLeft ? '🩺 You may heal yourself once this game.' : '🩺 You already healed yourself once — pick someone else.'}</Text>}
              </View>
            </View>
            {two && <Segmented value={String(stg)} onChange={(v) => setStage(Number(v))} options={[{ id: '0', label: 'Eliminate', badge: picks.length === pr.need ? '✓' : '', badgeColor: '#1f6b4a' }, { id: '1', label: 'Kidnap', badge: picks2.length === pr.second.need ? '✓' : '', badgeColor: '#1f6b4a' }]} />}
          </FadeUp>
          {pr.selfOnly ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
              <PopIn><RoleAvatar role={roleById(pr.roleId)} size={110} /></PopIn>
              <Text style={[s.sub, { marginTop: 12, textAlign: 'center' }]}>{done ? 'Locked in.' : 'Choose now.'}</Text>
            </View>
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 }}>
              <Text style={[s.sub, { textAlign: 'center' }]}>{cur.need > 1 ? `Tap ${cur.need} characters in the circle (${curPicks.length}/${cur.need})` : 'Tap a character in the circle'}</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 8 }}>
                {curPicks.map((id) => <PopIn key={id} from={0.5}><View style={{ backgroundColor: '#2d3160', borderRadius: 14, paddingVertical: 6, paddingHorizontal: 12 }}><Text style={{ color: '#fff', fontWeight: '800' }}>{nameOf(id)}</Text></View></PopIn>)}
                {curPicks.length === 0 && <Text style={{ color: '#6f78ff', fontWeight: '700' }}>Nobody chosen yet</Text>}
              </View>
            </View>
          )}
        </View>
      );
      footer = pr.selfOnly ? (
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <View style={{ flex: 1 }}><Btn title="Use it" onPress={() => send('action', ['self'])} disabled={busy} /></View>
          <View style={{ flex: 1 }}><Btn title="Not tonight" kind="ghost" onPress={() => send('action', ['none'])} disabled={busy} /></View>
        </View>
      ) : (
        <View>
          {done && <Text style={[s.sub, { textAlign: 'center', marginBottom: 6, color: '#6ee7a8' }]}>Locked in — waiting for the night to end{ready ? ` · ${ready}` : ''}</Text>}
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 2 }}>
              {two && stg === 0 && !done && picks.length === pr.need && picks2.length !== pr.second.need
                ? <Btn title="Next: who to kidnap" onPress={() => setStage(1)} />
                : <Btn title={done ? 'Change my choice' : 'Confirm'} onPress={() => send('action', picks, two ? picks2 : null)} disabled={busy || !okAll} />}
            </View>
            <View style={{ flex: 1 }}><Btn title="Skip" kind="ghost" onPress={() => { setPicks([]); setPicks2([]); send('action', ['none'], two ? ['none'] : null); }} disabled={busy} /></View>
          </View>
          {!!pr.ignite && <View style={{ marginTop: 8 }}><Btn title="🔥 Ignite — burn everyone doused" kind="danger" onPress={() => { setPicks([]); send('action', ['self']); }} disabled={busy} /></View>}
        </View>
      );
    } else {
      main = (
        <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: 20 }}>
          <Bob amount={10} duration={1800}><View><Glow color="#f3e9b5" size={150} /><Moon size={84} /></View></Bob>
          <FadeUp delay={200}><Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', marginTop: 28, textAlign: 'center' }}>{phase === 'night' ? 'The village sleeps…' : 'The Avenger is choosing…'}</Text></FadeUp>
          <FadeUp delay={350}><Text style={[s.sub, { marginTop: 6, textAlign: 'center' }]}>{dead ? 'You can only watch now.' : 'Stay quiet. Your turn will come with the sun.'}</Text></FadeUp>
          {!!ready && <FadeUp delay={450}><View style={{ marginTop: 16, backgroundColor: 'rgba(255,255,255,0.1)', paddingVertical: 6, paddingHorizontal: 14, borderRadius: 14 }}><Text style={{ color: '#d6d9f5', fontWeight: '700' }}>{ready}</Text></View></FadeUp>}
          {phase === 'night' && !!ww.lastVote && <FadeUp delay={550} style={{ alignItems: 'stretch', width: '100%' }}><View style={[s.row, { backgroundColor: 'rgba(30,33,64,0.85)', marginTop: 18 }]}><Text style={[s.sub, { flex: 1, textAlign: 'center' }]}>Yesterday: {ww.lastVote.text}</Text></View></FadeUp>}
        </ScrollView>
      );
    }
  } else if (phase === 'discuss') {
    const recent = chat.slice(-3);
    main = (
      <View style={{ flex: 1 }}>
        {!!ww.dawn && (
          <PopIn from={0.85} style={{ alignItems: 'stretch', paddingHorizontal: 12, paddingTop: 8 }}>
            <View style={{ backgroundColor: 'rgba(70,50,18,0.95)', borderRadius: 16, padding: 14, borderWidth: 2, borderColor: '#e0952b' }}>
              <Text style={{ color: '#ffd66b', fontSize: 12, fontWeight: '800', letterSpacing: 1 }}>DAWN</Text>
              <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700', marginTop: 4, lineHeight: 22 }}>{ww.dawn}</Text>
            </View>
          </PopIn>
        )}
        <View style={{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: 12, paddingBottom: 4 }}>
          {recent.length === 0 && <Text style={[s.sub, { textAlign: 'center', marginBottom: 10 }]}>Nobody has spoken yet. Break the silence!</Text>}
          {recent.map((m) => {
            const mineMsg = m.uid === me;
            return (
              <FadeUp key={m.id} dy={8} duration={220} style={{ alignSelf: mineMsg ? 'flex-end' : 'flex-start', alignItems: 'flex-start', maxWidth: '85%', marginBottom: 6 }}>
                <View style={{ backgroundColor: mineMsg ? '#3a4a9a' : 'rgba(37,40,74,0.95)', borderRadius: 14, paddingVertical: 6, paddingHorizontal: 12 }}>
                  {!mineMsg && <Text style={{ color: '#8ab4ff', fontSize: 11, fontWeight: '700' }}>{m.name}</Text>}
                  <Text style={{ color: '#fff', fontSize: 14 }}>{m.text}</Text>
                </View>
              </FadeUp>
            );
          })}
        </View>
      </View>
    );
    footer = talkBlock ? <Text style={[s.sub, { textAlign: 'center' }]}>{talkBlock}</Text> : (
      <View style={{ marginHorizontal: -12 }}>
        <QuickChips onPick={(q) => onSend(q)} />
        <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 12 }}>
          <TextInput style={[s.input, { flex: 1, marginVertical: 0 }]} placeholder="Say something…" placeholderTextColor="#777" maxLength={300} value={draft} onChangeText={setDraft}
            onSubmitEditing={() => { if (draft.trim()) { onSend(draft); setDraft(''); } }} returnKeyType="send" />
          <Btn title="Send" sfx="none" onPress={() => { if (draft.trim()) { onSend(draft); setDraft(''); } }} style={{ paddingHorizontal: 16 }} />
        </View>
      </View>
    );
  } else if (phase === 'vote') {
    const myVote = mySent;
    main = (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 }}>
        {dead ? <Bob><Text style={[s.rowText, { textAlign: 'center' }]}>The living are voting…</Text></Bob> : (
          <>
            <Text style={[s.rowText, { textAlign: 'center' }]}>Who should be voted out?</Text>
            <Text style={[s.sub, { textAlign: 'center', marginTop: 4 }]}>Tap a character in the circle, then choose "Vote". You can change it until time is up.</Text>
          </>
        )}
        {!!ready && <Text style={[s.sub, { marginTop: 8 }]}>{ready}</Text>}
      </View>
    );
    footer = dead ? null : (
      <View>
        <Text style={[s.sub, { textAlign: 'center', marginBottom: 6, color: myVote ? '#6ee7a8' : '#a9acc9' }]}>{myVote ? (myVote === 'skip' ? 'You voted to skip' : `Your vote: ${nameOf(myVote)}`) : 'You have not voted yet'}</Text>
        <Btn title={myVote === 'skip' ? 'Skipping (tap a player to change)' : 'Skip — vote nobody'} kind="ghost" onPress={() => send('vote', 'skip')} />
      </View>
    );
  } else if (phase === 'trial') {
    const iAmAccused = accusedId === me;
    const against = ((ww.lastVote && ww.lastVote.tally) || {})[accusedId] || 0;
    main = (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20 }}>
        <PopIn from={0.6}><Text style={{ color: '#ff8a9a', fontSize: 12, fontWeight: '900', letterSpacing: 2 }}>FINAL VERDICT</Text></PopIn>
        <FadeUp delay={150}><Text style={[s.title, { textAlign: 'center', marginTop: 4 }]}>{iAmAccused ? 'You stand accused!' : `${nameOf(accusedId)} stands accused`}</Text></FadeUp>
        <Text style={[s.sub, { textAlign: 'center', marginTop: 6, lineHeight: 20 }]}>{against} vote{against === 1 ? '' : 's'} against them. {iAmAccused ? 'Plead your case in the Chat tab — the others decide your fate.' : 'Lynch them, or spare them? A tie spares them.'}</Text>
        {!!ready && <Text style={[s.sub, { marginTop: 8 }]}>{ready}</Text>}
      </View>
    );
    footer = dead || iAmAccused ? <Text style={[s.sub, { textAlign: 'center' }]}>{dead ? 'You can only watch now.' : 'Waiting for the village to decide…'}</Text> : (
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Btn title={mySent === 'lynch' ? '✓ Lynch' : 'Lynch'} kind="danger" sfx="none" onPress={() => send('trial', 'lynch')} disabled={busy} /></View>
        <View style={{ flex: 1 }}><Btn title={mySent === 'spare' ? '✓ Spare' : 'Spare'} sfx="none" onPress={() => send('trial', 'spare')} disabled={busy} /></View>
      </View>
    );
  } else if (phase === 'result') {
    const lv = ww.lastVote || {};
    const tally = lv.tally || {};
    const ids = Object.keys(tally).sort((a, b) => tally[b] - tally[a]);
    const max = Math.max(1, ...ids.map((id) => tally[id]));
    main = (
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <PopIn from={0.8} style={{ alignItems: 'stretch' }}>
          <View style={{ backgroundColor: 'rgba(43,34,80,0.95)', borderRadius: 18, padding: 18, borderWidth: 2, borderColor: lv.out ? '#ff5c6c' : lv.spared ? '#3ddc97' : '#6f78ff' }}>
            <Text style={{ color: '#a9acc9', fontSize: 12, fontWeight: '800', letterSpacing: 1 }}>THE VILLAGE HAS SPOKEN</Text>
            <Text style={{ color: '#fff', fontSize: 20, fontWeight: '800', marginTop: 6, lineHeight: 27 }}>{lv.text}</Text>
          </View>
        </PopIn>
        <View style={{ marginTop: 16, gap: 10 }}>
          {ids.map((id, i) => (
            <FadeUp key={id} delay={300 + i * 120} dy={10} style={{ alignItems: 'stretch' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Avatar fallback={nameOf(id)[0].toUpperCase()} size={34} />
                <Text style={{ color: '#fff', fontWeight: '700', width: 84 }} numberOfLines={1}>{nameOf(id)}</Text>
                <GrowBar pct={tally[id] / max} color={id === lv.out ? '#ff5c6c' : '#6f78ff'} />
                <Text style={{ color: '#fff', fontWeight: '800', width: 22, textAlign: 'right' }}>{tally[id]}</Text>
              </View>
            </FadeUp>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <PhaseBg night={night}>
      {topBar}
      {!revealed && !night && newsNow.length > 0 && newsHidden !== ww.day && (
        <PopIn from={0.9} style={{ alignItems: 'stretch', paddingHorizontal: 12, paddingTop: 6 }}>
          <TouchableOpacity activeOpacity={0.9} onPress={() => setNewsHidden(ww.day)} style={{ backgroundColor: 'rgba(32,52,92,0.96)', borderRadius: 14, borderWidth: 2, borderColor: '#6f78ff', padding: 10 }}>
            <Text style={{ color: '#8ab4ff', fontSize: 11, fontWeight: '800', letterSpacing: 1 }}>🔮 SECRET NEWS · only you can see this · tap to hide</Text>
            {newsNow.map((t, i) => <Text key={i} style={{ color: '#fff', fontSize: 14, fontWeight: '700', marginTop: 3 }}>{String(t).replace(/^Night \d+: /, '')}</Text>)}
          </TouchableOpacity>
        </PopIn>
      )}
      {!revealed && (
        <TownCircle players={players} ww={ww} me={me} chat={chat} height={Math.max(230, Math.min(360, Math.round(winH * 0.4)))} onTap={onCircleTap} pickable={pickable} marked={marked}
          center={<><Text style={{ color: night ? '#8ab4ff' : '#ffd66b', fontSize: 18, fontWeight: '900' }}>{night ? 'Night' : 'Day'} {ww.day}</Text><Text style={{ color: '#d6d9f5', fontSize: 12, fontWeight: '600' }}>{aliveIds.length} alive</Text></>} />
      )}
      <View style={{ flex: 1 }}>{main}</View>
      {!!footer && <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)', backgroundColor: 'rgba(8,9,26,0.55)' }}>{footer}</View>}
      <PhaseSplash id={splash && !introOpen && !roleOpen ? tk : ''} title={splash ? splash[0] : ''} sub={splash ? splash[1] : ''} color={splash ? splash[2] : '#fff'} />
      {hostOpen && (
        <Overlay onClose={() => setHostOpen(false)}><View style={{ flex: 1, backgroundColor: 'rgba(4,5,18,0.8)', justifyContent: 'flex-end' }}>
          <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={() => setHostOpen(false)} />
          <FadeUp dy={40} style={{ alignItems: 'stretch' }}>
            <View style={{ backgroundColor: '#1a1d38', padding: 16, borderTopLeftRadius: 22, borderTopRightRadius: 22, gap: 10 }}>
              <Text style={[s.title, { textAlign: 'center' }]}>Host controls</Text>
              <Btn title="+30 seconds" kind="ghost" sfx="none" onPress={() => { cmd('extend'); setHostOpen(false); }} />
              <Btn title={{ night: 'End the night now', discuss: 'Start the vote now', vote: 'Count the votes now', result: 'Start the next night', revenge: 'Skip the revenge', trial: 'End the trial now' }[phase] || 'Next'} onPress={() => { cmd('skip'); setHostOpen(false); }} />
              <Btn title="Cancel the game" kind="danger" sfx="deny" onPress={() => { setHostOpen(false); onBack(); }} />
              <Btn title="Close" kind="ghost" sfx="none" onPress={() => setHostOpen(false)} />
            </View>
          </FadeUp>
        </View></Overlay>
      )}
      {!!sheet && (() => {
        const sp = players.find((x) => x.uid === sheet);
        if (!sp) return null;
        const isMe = sp.uid === me; const tDead = !!(ww.dead && ww.dead[sp.uid]);
        const canTalk = !isMe && !tDead && !dead && !revealed;
        return (
          <PlayerSheet p={sp} ww={ww} isMe={isMe} roleById={roleById} onClose={() => setSheet(null)} rounds={(
            <View style={{ gap: 8 }}>
              {canTalk && (talkBlock ? <Text style={[s.sub, { textAlign: 'center' }]}>{talkBlock}</Text> : <Btn title={`Whisper to ${sp.name}`} sfx="none" onPress={() => { setSheet(null); onWhisper(sp.uid); }} />)}
              {phase === 'vote' && !dead && !isMe && !tDead && <Btn title={mySent === sp.uid ? 'Remove my vote' : `Vote to eliminate ${sp.name}`} kind={mySent === sp.uid ? 'ghost' : 'danger'} sfx="none" onPress={() => { send('vote', mySent === sp.uid ? 'skip' : sp.uid); setSheet(null); }} />}
              {phase === 'trial' && !isMe && <Text style={[s.sub, { textAlign: 'center' }]}>{accusedId === sp.uid ? 'This player is on trial.' : 'Waiting for the final verdict.'}</Text>}
            </View>
          )} />
        );
      })()}
      {(introOpen || roleOpen) && <RoleSheet role={myRole} mine={mine} intro={introOpen} onClose={() => { if (introOpen) setIntroSeen(mine.round); setRoleOpen(false); }} />}
    </PhaseBg>
  );
}

function LobbyRoom({ lobby, roles, onExit }) {
  useKeepAwake();
  useBack(() => { if (wardrobe) setWardrobe(false); else if (tab !== 'game') { setTab('game'); setPeer(null); } else leave(); return true; });
  const code = lobby.code;
  const [snap, setSnap] = useState(null);
  const [offline, setOffline] = useState(false);
  const [gone, setGone] = useState(null);           // 'closed' | 'removed'
  const [tab, setTab] = useState('game');            // game | chat | whisper
  const [peer, setPeer] = useState(null);            // uid of the open whisper
  const [chat, setChat] = useState([]);
  const [inbox, setInbox] = useState([]);
  const [seenChat, setSeenChat] = useState('');
  const [seenInbox, setSeenInbox] = useState({});    // peer uid -> last message id that was read
  const [blocked, setBlocked] = useState({});
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [, setClock] = useState(0);
  const [team, setTeam] = useState([]);              // Werewolf: pack chat
  const [grave, setGrave] = useState([]);            // Werewolf: ghost chat
  const [note, setNote] = useState('');              // Werewolf: my notes (my will)
  const [wills, setWills] = useState({});            // uid -> text of players who died
  const [willQ, setWillQ] = useState([]);            // dead players whose will is about to be shown to everybody
  const willCache = useRef({}); const willShown = useRef(null); const willRound = useRef(-1);
  const [seg, setSeg] = useState('players');       // pre-game: players | settings
  const [wardrobe, setWardrobe] = useState(false);  // my character / shop overlay
  const [whisperSound, setWhisperSound] = useState(Sound.whisperOn);
  useEffect(() => { AsyncStorage.getItem('anaxios_whisper_sound').then((v) => { if (v === '0') { Sound.whisperOn = false; setWhisperSound(false); } }).catch(() => {}); }, []);
  const toggleWhisperSound = (v) => { Sound.whisperOn = v; setWhisperSound(v); AsyncStorage.setItem('anaxios_whisper_sound', v ? '1' : '0').catch(() => {}); };
  const [introSeen, setIntroSeen] = useState(0);    // Werewolf: round whose role card was already opened
  const noteTimer = useRef(null);
  const noteLoaded = useRef('');
  const seenWords = useRef(new Set());
  const tabRef = useRef('game');
  const rejoinTries = useRef(0);
  const lastVer = useRef(0);
  const [notesSeg, setNotesSeg] = useState('log');   // Werewolf Notes tab: log | notes
  const scroller = useRef(null);
  tabRef.current = tab;

  useEffect(() => { AsyncStorage.getItem(BLOCK_KEY).then((v) => { if (v) setBlocked(JSON.parse(v)); }).catch(() => {}); }, []);
  useEffect(() => { if (!TEST.active) AsyncStorage.setItem(LAST_LOBBY_KEY, JSON.stringify({ code, name: lobby.name, ts: Date.now() })).catch(() => {}); }, [code]);
  useEffect(() => {
    let stop = false; let timer = null; let n = 0; let fails = 0; let running = false;
    const run = async () => {
      if (stop || running) return;
      running = true;
      try {
        const sn = await lobbyApi.snapshot(code);
        if (stop) return;
        if (!sn.meta) { AsyncStorage.removeItem(LAST_LOBBY_KEY).catch(() => {}); setGone('closed'); return; }
        if (!sn.players.some((p) => p.uid === sn.me)) {
          const kicked = !!(sn.meta.kicked && sn.meta.kicked[sn.me]);
          if (!kicked && rejoinTries.current < 3) {   // my player record vanished (dropped connection, left by mistake): put myself back — the secret card and role are still saved
            rejoinTries.current++;
            try { await lobbyApi.joinLobby(code, lobby.name); } catch (e) {}
            running = false; timer = setTimeout(run, 800); return;
          }
          setGone('removed'); return;
        }
        rejoinTries.current = 0;
        const meRec = sn.players.find((p) => p.uid === sn.me);
        if (meRec && meRec.ver !== UPDATE_NO && !TEST.active && Date.now() - lastVer.current > 10000) { lastVer.current = Date.now(); lobbyApi.setVersion(code, UPDATE_NO).catch(() => {}); }
        setSnap(sn); fails = 0; setOffline(false);
        if (n % 4 === 0) lobbyApi.heartbeat(code).catch(() => {});
        if (n % 2 === 0 || tabRef.current !== 'game' || sn.meta.state === 'playing') {   // while a game runs: every poll, so pings and speech bubbles come fast
          const [c, i] = await Promise.all([lobbyApi.getChat(code), lobbyApi.getInbox(code)]);
          if (!stop) { setChat(c); setInbox(i); }
        }
        if (sn.meta.game === 'werewolf' && sn.meta.state !== 'lobby') {   // Werewolf extras: pack chat, ghost chat, wills
          const myCard = sn.mine && sn.mine.round === sn.meta.round ? sn.mine : null;
          const iAmDead = !!(sn.ww && sn.ww.dead && sn.ww.dead[sn.me]);
          const iAmMed = !!(myCard && myCard.role === 'medium');   // a living Medium reads the ghost chat too
          const tb = tabRef.current;
          if (n % 2 === 0 || tb === 'pack' || tb === 'ghost') {
            const [tm, gv] = await Promise.all([
              myCard && myCard.chatKey ? lobbyApi.getGroup(code, 'teamchat', myCard.chatKey) : Promise.resolve([]),
              iAmDead || iAmMed ? lobbyApi.getGroup(code, 'graveyard') : Promise.resolve([]),
            ]);
            if (!stop) { setTeam(tm); setGrave(gv); }
          }
          if (sn.ww) {   // wills: read the note of every player who died (once), and show it to everybody
            const deadIds = Object.keys(sn.ww.dead || {}).filter((u) => u !== sn.me);
            if (willRound.current !== sn.meta.round) { willRound.current = sn.meta.round; willCache.current = {}; willShown.current = new Set(deadIds); setWills({}); setWillQ([]); }   // a new game (or I just came back): earlier deaths are in the log, no pop-ups
            const need = deadIds.filter((u) => !(u in willCache.current));
            if (need.length) {
              await Promise.all(need.map(async (u) => { const r = await lobbyApi.getNote(code, u).catch(() => null); willCache.current[u] = (r && r.text) || ''; }));
              if (!stop) setWills({ ...willCache.current });
            }
            const fresh = deadIds.filter((u) => !willShown.current.has(u) && u in willCache.current);
            if (fresh.length && !stop) { fresh.forEach((u) => willShown.current.add(u)); setWillQ((q) => [...q, ...fresh]); }
          }
        }
      } catch (e) { fails++; if (fails >= 2) setOffline(true); }
      running = false;
      n++;
      if (!stop) timer = setTimeout(run, 2000);
    };
    run();
    const sub = AppState.addEventListener('change', (st) => { if (st === 'active' && !stop) { clearTimeout(timer); run(); } });
    const tick = setInterval(() => setClock((c) => c + 1), 1000);
    return () => { stop = true; clearTimeout(timer); clearInterval(tick); sub.remove(); };
  }, [code]);
  useEffect(() => {
    if (!gone) return;
    Alert.alert(gone === 'closed' ? 'Lobby closed' : 'Removed', gone === 'closed' ? 'The host closed the lobby.' : 'The host removed you from the lobby.', [{ text: 'OK', onPress: onExit }], { cancelable: false });
  }, [gone]);
  const awarded = useRef('');
  useEffect(() => {   // when a round is revealed, every phone adds its own rating points once
    if (!snap) return;
    const m = snap.meta;
    if (m.state === 'revealed' && m.result && m.result.gains && m.result.gains[snap.me]) {
      const key = `${code}:${m.round}`;
      if (awarded.current === key) return;
      awarded.current = key;
      lobbyApi.award(code, m.round, m.result.gains[snap.me]).catch(() => { awarded.current = ''; });
    }
  }, [snap]);
  useEffect(() => {   // host: publish the chosen roles so the joiners can see the settings too
    if (!snap || snap.meta.game !== 'werewolf' || snap.meta.state !== 'lobby' || snap.meta.hostUid !== snap.me) return;
    const list = roles && roles.length ? roles : DEFAULT_ROLES;
    const cur = snap.meta.settings || {};
    const eff = cur.auto === false ? (cur.counts || suggestCounts(snap.players.length, list)) : suggestCounts(snap.players.length, list);
    const names = {}; list.forEach((r) => { if ((eff[r.id] || 0) > 0) names[r.id] = r.name; });
    if (JSON.stringify(eff) !== JSON.stringify(cur.counts || null) || JSON.stringify(names) !== JSON.stringify(cur.roleNames || null)) {
      lobbyApi.setSettings(code, { ...DEFAULT_WW(), ...cur, counts: eff, roleNames: names }).catch(() => {});
    }
  }, [snap && snap.players && snap.players.length, snap && snap.meta && JSON.stringify(snap.meta.settings), snap && snap.meta && snap.meta.state]);
  useEffect(() => {   // load my own notes once per game
    if (!snap || snap.meta.game !== 'werewolf' || snap.meta.state === 'lobby') return;
    const key = `${code}:${snap.meta.round}`;
    if (noteLoaded.current === key) return;
    noteLoaded.current = key;
    setNote('');
    lobbyApi.getNote(code, snap.me).then((r) => { if (r && r.text) setNote(r.text); }).catch(() => {});
  }, [snap && snap.meta && snap.meta.round, snap && snap.meta && snap.meta.state, snap && snap.meta && snap.meta.game]);
  // sounds: a soft ping for a new public / team / ghost message from somebody else, a different one for a whisper
  const pingRef = useRef({ ready: false, ids: {}, last: 0 });
  useEffect(() => {
    if (!snap) return;
    const me0 = snap.me;
    const lists = { chat, team, grave };
    const P = pingRef.current;
    let fresh = false; let whisper = false;
    Object.keys(lists).forEach((k) => {
      const l = lists[k];
      const lastNow = l.length ? l[l.length - 1].id : '';
      if (P.ready && lastNow && lastNow > (P.ids[k] || '')) {
        l.filter((m) => m.id > (P.ids[k] || '') && m.uid !== me0 && !blocked[m.uid]).forEach(() => { fresh = true; });
      }
      P.ids[k] = lastNow;
    });
    const lastIn = inbox.length ? inbox[inbox.length - 1].id : '';
    if (P.ready && lastIn && lastIn > (P.ids.inbox || '')) {
      inbox.filter((m) => m.id > (P.ids.inbox || '') && m.from !== me0 && !blocked[m.from]).forEach(() => { whisper = true; });
    }
    P.ids.inbox = lastIn;
    P.ready = true;
    const nowMs = Date.now();
    if ((fresh || whisper) && nowMs - P.last > 900) { P.last = nowMs; Sound.play(whisper ? 'whisper' : 'ping'); }
  }, [chat, team, grave, inbox]);
  useEffect(() => { if (tab === 'chat') setSeenChat(lastId(chat)); }, [tab, chat]);
  useEffect(() => { if (tab === 'whisper' && peer) setSeenInbox((m) => ({ ...m, [peer]: lastId(inbox.filter((x) => x.from === peer || x.to === peer)) })); }, [tab, peer, inbox]);

  if (!snap) return (<View style={{ flex: 1 }}><Header title={`Lobby ${code}`} onBack={onExit} /><View style={s.center}><Text style={s.sub}>{gone ? '' : 'Connecting…'}</Text></View></View>);

  const { meta, players, me } = snap;
  const isHost = meta.hostUid === me;
  const myName = (players.find((p) => p.uid === me) || {}).name || lobby.name;
  const st = meta.state;
  const isWw = meta.game === 'werewolf';
  const settings = isWw ? { ...DEFAULT_WW(), ...(meta.settings || {}) } : { ...DEFAULT_LOBBY(), ...(meta.settings || {}) };
  const mine = snap.mine && snap.mine.round === meta.round ? snap.mine : null;
  const ww = isWw ? snap.ww : null;
  const wwOn = isWw && st !== 'lobby' && !!ww;
  const iAmDead = !!(wwOn && ww.dead && ww.dead[me]);
  const iAmMedium = !!(wwOn && !iAmDead && mine && mine.role === 'medium');   // the Medium can talk with the dead
  const wwDefs = ww && ww.roleDefs ? Object.values(ww.roleDefs).map((d) => WW.defToRole(d, DEFAULT_ROLES)) : [];
  const roleById = (id) => wwDefs.find((r) => r.id === id) || DEFAULT_ROLES.find((r) => r.id === id) || DEFAULT_ROLES[0];
  // who may talk right now (the rules enforce this too)
  const talkBlock = !(wwOn && st === 'playing') ? null
    : iAmDead ? 'You are dead — use the Ghosts tab to talk with the other ghosts.'
    : !ww.chatOpen ? 'The village sleeps — chat and whispers are closed at night.'
    : (ww.silenced && ww.silenced[me]) ? (ww.silenced[me] === 'wendigo' ? 'You were kidnapped — you cannot talk today' : 'The Police silenced you today') : null;
  const nowS = lobbyApi.serverNow();
  const online = (p) => !p.seen || nowS - p.seen < 30000;
  const hostP = players.find((p) => p.uid === meta.hostUid);
  const hostOff = !!(hostP && hostP.seen && nowS - hostP.seen > 45000);
  const wrap = (fn) => async () => { setBusy(true); try { await fn(); } catch (e) { Alert.alert('Something went wrong', String((e && e.message) || e)); } setBusy(false); };

  const updateSettings = (patch) => {
    const next = { ...settings, ...patch };
    setSnap({ ...snap, meta: { ...meta, settings: next } });
    lobbyApi.setSettings(code, next).catch(() => {});
  };
  const startRound = wrap(async () => {
    const deal = dealRound({ players: players.map((p) => ({ uid: p.uid, name: p.name })), settings, categories: IMPOSTOR_CATEGORIES, seen: seenWords.current });
    if (!deal) return Alert.alert('Pick a category', 'Choose at least one category.');
    await lobbyApi.startRound(code, deal, (meta.round || 0) + 1);
  });
  const startWw = wrap(async () => {
    const list = roles && roles.length ? roles : DEFAULT_ROLES;
    const counts = settings.auto !== false ? suggestCounts(players.length, list) : (settings.counts || suggestCounts(players.length, list));
    const err = WW.validateCounts(players.length, counts, list);
    if (err) return Alert.alert('Roles', err);
    const used = list.filter((r) => (counts[r.id] || 0) > 0 || r.id === 'villager');
    const E = wwEngine(used.find((r) => r.id === 'villager'));
    const st0 = WW.newGame({ players: players.map((p) => ({ uid: p.uid, name: p.name })), counts, roles: used, settings: { nightSecs: settings.nightSecs, discussSecs: settings.discussSecs, voteSecs: settings.voteSecs, revealRoles: settings.revealRoles, trial: settings.trial !== false, trialSecs: settings.trialSecs || 20 } });
    const g = WW.enterNight(TEST.active && TEST.myRole ? forceRole(st0, me, TEST.myRole) : st0, lobbyApi.serverNow());
    const roleDefs = {}; used.forEach((r) => { roleDefs[r.id] = WW.roleToDef(r); });
    await lobbyApi.wwBegin(code, (meta.round || 0) + 1, {
      roleDefs, cards: WW.privateCards(g), prompts: WW.nightPrompts(E, g), pub: WW.publicView(g, 0),
      state: JSON.stringify({ s: WW.serialize(g), n: {} }),
    });
  });
  const leave = () => Alert.alert(isHost ? 'Close the lobby?' : 'Leave the lobby?', isHost ? 'Everybody will be disconnected.' : 'You can join again with the code.', [
    { text: 'Stay', style: 'cancel' },
    { text: isHost ? 'Close lobby' : 'Leave', style: 'destructive', onPress: async () => { AsyncStorage.removeItem(LAST_LOBBY_KEY).catch(() => {}); try { await lobbyApi.leave(code, isHost); } catch (e) {} onExit(); } },
  ]);
  const kick = (p) => Alert.alert(`Remove ${p.name}?`, 'They will not be able to rejoin this lobby.', [
    { text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: () => lobbyApi.kick(code, p.uid).catch(() => {}) },
  ]);

  // ----- chat helpers
  const visibleChat = chat.filter((m) => !blocked[m.uid]);
  const unreadChat = tab === 'chat' ? 0 : visibleChat.filter((m) => m.uid !== me && m.id > seenChat).length;
  const threadOf = (uid) => inbox.filter((m) => (m.from === uid || m.to === uid) && !blocked[m.from === me ? m.to : m.from]);
  const unreadFrom = (uid) => threadOf(uid).filter((m) => m.from === uid && m.id > (seenInbox[uid] || '')).length;
  const unreadWhisper = players.filter((p) => p.uid !== me && !blocked[p.uid]).reduce((a, p) => a + (tab === 'whisper' && peer === p.uid ? 0 : unreadFrom(p.uid)), 0);
  const block = (uid, name) => { const m = { ...blocked, [uid]: name }; setBlocked(m); AsyncStorage.setItem(BLOCK_KEY, JSON.stringify(m)).catch(() => {}); };
  const unblock = (uid) => { const m = { ...blocked }; delete m[uid]; setBlocked(m); AsyncStorage.setItem(BLOCK_KEY, JSON.stringify(m)).catch(() => {}); };
  const msgMenu = (uid, name, text) => {
    if (uid === me) return;
    Alert.alert(name, 'What do you want to do?', [
      { text: 'Report message', onPress: () => lobbyApi.report(code, { uid, name }, text, 'message').then(() => Alert.alert('Reported', 'Thank you. The host can also remove this player.')).catch(() => Alert.alert('Could not send the report')) },
      { text: `Block ${name}`, style: 'destructive', onPress: () => block(uid, name) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };
  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    try {
      if (tab === 'chat') { await lobbyApi.sendChat(code, myName, text); setChat(await lobbyApi.getChat(code)); }
      else if (tab === 'pack') { await lobbyApi.sendGroup(code, 'teamchat', mine && mine.chatKey, myName, text); setTeam(await lobbyApi.getGroup(code, 'teamchat', mine && mine.chatKey)); }
      else if (tab === 'ghost') { await lobbyApi.sendGroup(code, 'graveyard', null, iAmMedium ? 'Medium' : myName, text); setGrave(await lobbyApi.getGroup(code, 'graveyard')); }
      else if (peer) { await lobbyApi.sendWhisper(code, peer, myName, text); setInbox(await lobbyApi.getInbox(code)); }
    } catch (e) { setDraft(text); Alert.alert('Could not send', String((e && e.message) || e)); }
  };
  const sendPublic = async (text) => {
    const tx = String(text || '').trim();
    if (!tx) return;
    try { await lobbyApi.sendChat(code, myName, tx); setChat(await lobbyApi.getChat(code)); } catch (e) { Alert.alert('Could not send', String((e && e.message) || e)); }
  };
  const bubbles = (list, whisper) => (
    <ScrollView ref={scroller} style={{ flex: 1 }} contentContainerStyle={{ padding: 12 }} onContentSizeChange={() => scroller.current && scroller.current.scrollToEnd({ animated: false })}>
      {list.length === 0 && <Text style={[s.sub, { textAlign: 'center', marginTop: 30 }]}>{whisper ? 'Only you two can read this. Say something!' : 'No messages yet. Say hi'}</Text>}
      {list.map((m) => {
        const mineMsg = (whisper ? m.from : m.uid) === me;
        return (
          <FadeUp key={m.id} dy={8} duration={220} style={{ alignSelf: mineMsg ? 'flex-end' : 'flex-start', alignItems: 'flex-start', maxWidth: '82%', marginBottom: 8 }}>
            <TouchableOpacity activeOpacity={0.8} onLongPress={() => msgMenu(whisper ? m.from : m.uid, m.name, m.text)}
              style={{ backgroundColor: mineMsg ? '#3a4a9a' : '#25284a', borderRadius: 14, paddingVertical: 8, paddingHorizontal: 12 }}>
              {!mineMsg && <Text style={{ color: '#8ab4ff', fontSize: 12, fontWeight: '700', marginBottom: 2 }}>{m.name}</Text>}
              <Text style={{ color: '#fff', fontSize: 15 }}>{m.text}</Text>
            </TouchableOpacity>
          </FadeUp>
        );
      })}
      <Text style={[s.sub, { textAlign: 'center', fontSize: 11, marginTop: 6 }]}>Long-press another player's message to report or block them.</Text>
    </ScrollView>
  );
  const noteBlock = (b) => <Text style={[s.sub, { textAlign: 'center', padding: 12, borderTopWidth: 1, borderTopColor: '#2d3160' }]}>{b}</Text>;
  const composerFor = (block) => block ? noteBlock(block) : composer;
  const composer = (
    <View style={{ flexDirection: 'row', gap: 8, padding: 10, borderTopWidth: 1, borderTopColor: '#2d3160' }}>
      <TextInput style={[s.input, { flex: 1, marginBottom: 0 }]} placeholder="Message…" placeholderTextColor="#777" maxLength={300} value={draft} onChangeText={setDraft} onSubmitEditing={send} returnKeyType="send" />
      <Btn title="Send" sfx="none" onPress={send} style={{ paddingHorizontal: 18 }} />
    </View>
  );

  const wwLive = isWw && (st === 'playing' || st === 'revealed');
  const roleList = roles && roles.length ? roles : DEFAULT_ROLES;
  const shareInvite = () => shareText(`Join my ${isWw ? 'Werewolf' : 'Impostor'} game in Anaxios! Open the game, choose Lobby mode and enter the code: ${code}`).catch(() => {});
  const startErr = !isHost ? null : isWw ? WW.validateCounts(players.length, wwCountsFor(settings, players.length, roleList), roleList) : (players.length < 3 ? 'You need at least 3 players to start.' : null);
  const impSettings = (
    <>
      <StepRow label="Impostors" value={Math.min(settings.count, Math.max(1, players.length))} min={1} max={Math.max(1, players.length)} onChange={(v) => updateSettings({ count: v })} />
      <StepRow label="Hints per impostor" value={settings.hints} min={0} max={5} onChange={(v) => updateSettings({ hints: v })} />
      <StepRow label="Discussion timer (minutes)" value={settings.mins} min={1} max={15} onChange={(v) => updateSettings({ mins: v })} />
      <SwitchRow title="Impostors see the category" value={settings.seeCat} onChange={(v) => updateSettings({ seeCat: v })} />
      <SwitchRow title="Impostors know each other" value={settings.seeMates} onChange={(v) => updateSettings({ seeMates: v })} />
      <Text style={s.label}>Categories</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
        {IMPOSTOR_CATEGORIES.map((c) => (
          <TouchableOpacity key={c.id} onPress={() => updateSettings({ cats: { ...(settings.cats || {}), [c.id]: !(settings.cats || {})[c.id] } })} style={[s.chip, { flex: 0, paddingVertical: 8, paddingHorizontal: 12 }, (settings.cats || {})[c.id] && s.chipTown]}>
            <Text style={s.btnText}>{c.name}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </>
  );
  // pre-game: slim code row, Players / Settings switch, and a Start button that stays pinned at the bottom
  const preGame = (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 12, gap: 10 }}>
        <CodeBar code={code} onShare={shareInvite} />
        {lobbyApi.configured && <TouchableOpacity activeOpacity={0.85} onPress={() => setWardrobe(true)} style={[s.row, { marginBottom: 0, paddingVertical: 8 }]}><Character av={(players.find((x) => x.uid === me) || {}).av} uid={me} size={40} /><Text style={[s.rowText, { flex: 1, fontSize: 15 }]}>My character &amp; shop</Text><Text style={s.link}>Customize ›</Text></TouchableOpacity>}
        <Segmented value={seg} onChange={setSeg} options={[{ id: 'players', label: `Players ${players.length}/${MAX_PLAYERS}` }, { id: 'settings', label: 'Settings', badge: startErr && isHost ? '!' : '', badgeColor: '#d6932b' }]} />
      </View>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 12 }}>
        {seg === 'players' ? (
          <FadeUp key="pl" dy={10} style={{ alignItems: 'stretch' }}>
            <CardGrid cols={4} pad={24}>
              {players.map((p, i) => (
                <PCard key={p.uid} delay={i * 40} look={{ av: p.av, uid: p.uid }} name={`${p.name}${p.uid === me ? ' (you)' : ''}`} dim={!online(p)} on={p.uid === meta.hostUid}
                  sub={p.uid === meta.hostUid ? 'Host' : !online(p) ? 'offline' : `★ ${p.rating || 0}`} subColor={p.uid === meta.hostUid ? '#ffd66b' : undefined}
                  onPress={isHost && p.uid !== me ? () => kick(p) : undefined}>
                  {!TEST.active && <Text style={{ fontSize: 10, fontWeight: '700', color: p.ver && hostP && p.ver === hostP.ver ? '#7d83b5' : '#ffb15a' }}>{p.ver ? `v${APP_VERSION}.${p.ver}` : 'old app'}</Text>}
                </PCard>
              ))}
              {players.length < MAX_PLAYERS && <InviteCard onPress={shareInvite} />}
            </CardGrid>
            {isHost && players.length > 1 && <Text style={[s.sub, { textAlign: 'center', fontSize: 12 }]}>Tap a player to remove them.</Text>}
            {!TEST.active && players.some((p) => !p.ver || (hostP && p.ver !== hostP.ver)) && <Text style={[s.sub, { textAlign: 'center', fontSize: 12, color: '#ffb15a', marginTop: 6 }]}>⚠️ Some players run a different app version (orange) — they may miss new roles or screens. Ask them to update.</Text>}
          </FadeUp>
        ) : (
          <FadeUp key="se" dy={10} style={{ alignItems: 'stretch' }}>
            {isHost ? (isWw ? <WwSettings players={players} roles={roleList} settings={settings} update={updateSettings} /> : impSettings) : <SettingsView isWw={isWw} settings={settings} />}
          </FadeUp>
        )}
      </ScrollView>
      <View style={{ padding: 12, borderTopWidth: 1, borderTopColor: '#2d3160', backgroundColor: '#14162b' }}>
        {isHost ? (
          <>
            {!!startErr && <Text style={[s.sub, { textAlign: 'center', color: '#ffcf70', marginBottom: 8 }]}>{startErr}</Text>}
            <Btn title={isWw ? 'Start the game' : 'Start the round'} onPress={isWw ? startWw : startRound} disabled={busy || !!startErr} />
          </>
        ) : <Dots text="Waiting for the host to start" />}
      </View>
    </View>
  );
  const gameTab = st === 'lobby' ? preGame : (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      {!isWw && st === 'playing' && (() => {
        const info = meta.info || {};
        const total = ((info.mins || 3) * 60) + (info.extra || 0);
        const left = Math.max(0, Math.round(total - (nowS - (info.startedAt || nowS)) / 1000));
        return (
          <View style={{ alignItems: 'center' }}>
            {mine ? <OnlineCard mine={mine} name={myName} /> : <Text style={[s.sub, { textAlign: 'center', marginVertical: 20 }]}>Getting your card…</Text>}
            <View style={{ height: 22 }} />
            <Text style={[s.title, { fontSize: 22, textAlign: 'center' }]}>{info.first} starts!</Text>
            <Text style={{ fontSize: 50, color: left === 0 ? '#ff6b7a' : '#fff', fontWeight: '800', fontVariant: ['tabular-nums'] }}>{mmss(left)}</Text>
            <Text style={s.sub}>{left === 0 ? "Time's up — vote!" : 'Discussion time'}</Text>
            <Direction clockwise={!!info.clockwise} />
            {isHost && (
              <View style={{ width: '100%', marginTop: 18 }}>
                <Btn title="+1 min" kind="ghost" sfx="none" onPress={() => lobbyApi.addMinute(code, (info.extra || 0) + 60).catch(() => {})} style={{ marginBottom: 10 }} />
                <Text style={[s.sub, { textAlign: 'center', marginBottom: 6 }]}>After the vote, reveal who won (this decides the rating points):</Text>
                <Btn title="Reveal — the impostors were caught" onPress={wrap(() => lobbyApi.reveal(code, 'town'))} disabled={busy} style={{ marginBottom: 10 }} />
                <Btn title="Reveal — the impostors got away" kind="ghost" onPress={wrap(() => lobbyApi.reveal(code, 'impostors'))} disabled={busy} style={{ marginBottom: 10 }} />
                <Btn title="Cancel round" kind="ghost" sfx="deny" onPress={wrap(() => lobbyApi.backToLobby(code))} disabled={busy} />
              </View>
            )}
          </View>
        );
      })()}
      {!isWw && st === 'revealed' && meta.result && (
        <View style={{ alignItems: 'center' }}>
          <Text style={s.sub}>The secret word was</Text>
          <Text style={[s.title, { fontSize: 40, color: '#6ee7a8', marginVertical: 6, textAlign: 'center' }]}>{meta.result.word}</Text>
          <Text style={[s.sub, { marginBottom: 6 }]}>Category: {meta.result.category}</Text>
          {!!meta.result.winner && <Text style={[s.rowText, { marginBottom: 12, color: '#ffd66b' }]}>{meta.result.winner === 'town' ? 'The impostors were caught!' : 'The impostors got away!'}</Text>}
          {players.map((p) => {
            const imp = (meta.result.impostors || []).includes(p.name);
            const g = meta.result.gains && meta.result.gains[p.uid];
            return (
              <View key={p.uid} style={[s.row, { width: '100%' }, imp && { borderColor: '#ff6b7a', backgroundColor: '#3a1820' }]}>
                <Avatar fallback={p.name[0]?.toUpperCase()} />
                <Text style={[s.rowText, { flex: 1 }]}>{p.name}</Text>
                <ImpImg kind={imp ? 'impostor' : 'genuine'} size={36} />
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[s.rowText, { color: imp ? '#ff6b7a' : '#6ee7a8' }]}>{imp ? 'Impostor' : 'Legitimate'}</Text>
                  {!!g && <Text style={[s.sub, { color: g.won ? '#ffd66b' : '#a9acc9' }]}>{g.won ? `+${g.pts}` : '+0'}</Text>}
                </View>
              </View>
            );
          })}
          {isHost ? (
            <View style={{ width: '100%', marginTop: 14 }}>
              <Btn title="Play again (new word)" onPress={startRound} disabled={busy} style={{ marginBottom: 10 }} />
              <Btn title="Back to the lobby" kind="ghost" sfx="deny" onPress={wrap(() => lobbyApi.backToLobby(code))} disabled={busy} />
            </View>
          ) : <Text style={[s.sub, { marginTop: 14 }]}>Waiting for the host…</Text>}
        </View>
      )}
    </ScrollView>
  );

  const others = players.filter((p) => p.uid !== me && !blocked[p.uid] && !(wwOn && ww.dead && ww.dead[p.uid]));
  const peerP = players.find((p) => p.uid === peer);
  const whisperTab = peer && peerP ? (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 10 }}>
        <TouchableOpacity onPress={() => setPeer(null)}><Text style={s.link}>‹ All</Text></TouchableOpacity>
        <Text style={[s.rowText, { flex: 1 }]}>{peerP.name}</Text>
        <TouchableOpacity onPress={() => toggleWhisperSound(!whisperSound)}><Text style={s.link}>Sound {whisperSound ? 'on' : 'off'}</Text></TouchableOpacity>
        <TouchableOpacity onPress={() => Alert.alert(`Block ${peerP.name}?`, 'You will no longer see their messages.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Block', style: 'destructive', onPress: () => { block(peerP.uid, peerP.name); setPeer(null); } }])}><Text style={{ color: '#ff8a8a', fontWeight: '700' }}>Block</Text></TouchableOpacity>
      </View>
      {bubbles(threadOf(peer), true)}
      {composerFor(talkBlock)}
    </KeyboardAvoidingView>
  ) : (
    <ScrollView contentContainerStyle={{ padding: 16 }}>
      <Text style={[s.sub, { textAlign: 'center', marginBottom: 10 }]}>Whisper privately — only you and that player can read it.</Text>
      <View style={[s.row, { paddingVertical: 8 }]}>
        <View style={{ flex: 1 }}><Text style={[s.rowText, { fontSize: 15 }]}>Whisper sound</Text><Text style={s.sub}>{whisperSound ? 'A sound plays when you get a whisper' : 'Silent — nobody near you will hear a whisper'}</Text></View>
        <Switch value={whisperSound} onValueChange={toggleWhisperSound} />
      </View>
      {others.length === 0 && <Text style={[s.sub, { textAlign: 'center' }]}>Nobody else is here yet.</Text>}
      {others.map((p) => (
        <TouchableOpacity key={p.uid} style={s.row} onPress={() => setPeer(p.uid)}>
          <Avatar fallback={p.name[0]?.toUpperCase()} />
          <Text style={[s.rowText, { flex: 1 }]}>{p.name}</Text>
          {unreadFrom(p.uid) > 0 && <View style={s.dot}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{unreadFrom(p.uid)}</Text></View>}
        </TouchableOpacity>
      ))}
      {Object.keys(blocked).length > 0 && (
        <View style={{ marginTop: 16 }}>
          <Text style={s.label}>Blocked players</Text>
          {Object.keys(blocked).map((u) => (
            <View key={u} style={s.row}><Text style={[s.rowText, { flex: 1 }]}>{blocked[u]}</Text><TouchableOpacity onPress={() => unblock(u)}><Text style={s.link}>Unblock</Text></TouchableOpacity></View>
          ))}
        </View>
      )}
    </ScrollView>
  );

  const onNote = (txt) => {
    setNote(txt);
    clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(() => { lobbyApi.saveNote(code, txt).catch(() => {}); }, 900);
  };
  // the game log: what happened in the village (public) and what happened to ME (private, with a 🔒), newest first
  const logSections = (() => {
    if (!wwOn) return [];
    const pub = ww.log ? (Array.isArray(ww.log) ? ww.log : Object.values(ww.log)) : [];
    const priv = mine && mine.notices ? Object.values(mine.notices) : [];
    const by = {};
    const add = (k, n, item) => { const key = `${k}${n}`; (by[key] = by[key] || { k, n, rows: [] }).rows.push(item); };
    pub.forEach((e) => add(e.k, e.n, { t: e.t, priv: false }));
    priv.forEach((t) => { const m = /^Night (\d+): (.*)$/.exec(String(t)); if (m) add('n', Number(m[1]), { t: m[2], priv: true }); });
    return Object.values(by).sort((a, b) => (b.n * 2 + (b.k === 'd' ? 1 : 0)) - (a.n * 2 + (a.k === 'd' ? 1 : 0)));
  })();
  const deadWills = wwOn ? Object.keys(ww.dead || {}).filter((u) => u !== me && (wills[u] || '').length > 0) : [];
  const logView = (
    <View>
      {deadWills.length > 0 && (
        <View style={{ marginBottom: 12 }}>
          <Text style={{ color: '#ffd66b', fontWeight: '800', fontSize: 13, marginBottom: 4 }}>📜 Wills of the fallen</Text>
          {deadWills.map((u) => (
            <TouchableOpacity key={u} activeOpacity={0.85} onPress={() => setWillQ([u])} style={[s.row, { flexDirection: 'column', alignItems: 'flex-start', marginBottom: 4, paddingVertical: 8, backgroundColor: '#3a3320', borderColor: '#9a7a2b' }]}>
              <Text style={[s.rowText, { color: '#ffd66b', fontSize: 14 }]}>{(players.find((p) => p.uid === u) || {}).name || '?'}</Text>
              <Text style={[s.rowText, { fontWeight: '400', fontSize: 13, marginTop: 2 }]} numberOfLines={2}>{wills[u]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      )}
      {logSections.length === 0 && <Text style={[s.sub, { textAlign: 'center', marginTop: 16 }]}>Nothing has happened yet. Deaths, votes and everything that happens to you will be listed here.</Text>}
      {logSections.map((sec) => (
        <View key={`${sec.k}${sec.n}`} style={{ marginBottom: 10 }}>
          <Text style={{ color: sec.k === 'n' ? '#8ab4ff' : '#ffd66b', fontWeight: '800', fontSize: 13, marginBottom: 4 }}>{sec.k === 'n' ? `🌙 Night ${sec.n}` : `☀️ Day ${sec.n}`}</Text>
          {sec.rows.map((r, i) => (
            <View key={i} style={[s.row, { marginBottom: 4, paddingVertical: 8, backgroundColor: r.priv ? '#183a52' : '#262a4d', borderColor: r.priv ? '#3a7aa8' : undefined }]}>
              <Text style={[s.rowText, { flex: 1, fontWeight: '400', fontSize: 14 }]}>{r.priv ? '🔒 ' : ''}{r.t}</Text>
            </View>
          ))}
        </View>
      ))}
      {!!(mine && mine.role) && <Text style={[s.sub, { textAlign: 'center', marginTop: 4, fontSize: 12 }]}>You started as the {roleById(mine.role).name}. 🔒 = only you can see this.</Text>}
    </View>
  );
  const notesTab = (
    <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Segmented value={notesSeg} onChange={setNotesSeg} options={[{ id: 'log', label: 'Game log' }, { id: 'notes', label: 'My notes' }]} />
      <View style={{ height: 12 }} />
      {notesSeg === 'log' ? logView : (<>
      <Text style={[s.rowText, { marginBottom: 4 }]}>My notes</Text>
      <Text style={[s.sub, { lineHeight: 19, marginBottom: 8 }]}>Write your suspicions here. They save automatically. {iAmDead ? 'You are dead, so your notes are now locked and everybody can read them.' : 'Other players can read your notes only after you die — so think of it as your will.'}</Text>
      <TextInput style={[s.input, { minHeight: 140, textAlignVertical: 'top' }]} multiline placeholder="e.g. Sam was very quiet… Alex defended Jo twice…" placeholderTextColor="#777" maxLength={1000} editable={!iAmDead && !(ww && ww.over)} value={note} onChangeText={onNote} />
      <Text style={[s.sub, { textAlign: 'right', fontSize: 12 }]}>{note.length}/1000</Text>
      </>)}
    </ScrollView>
  );
  const tabBtn = (id, label, badge) => (
    <TouchableOpacity key={id} activeOpacity={0.8} onPress={() => { setTab(id); if (id !== 'whisper') setPeer(null); }} style={{ flex: 1, alignItems: 'center', paddingVertical: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: tab === id ? '#2d3160' : 'transparent' }}>
        <Text style={{ color: tab === id ? '#fff' : '#a9acc9', fontWeight: '800', fontSize: 12 }}>{label}</Text>
        {badge > 0 && <PopIn key={badge} from={0.4}><View style={[s.dot, { minWidth: 18, height: 18, borderRadius: 9 }]}><Text style={{ color: '#fff', fontWeight: '800', fontSize: 11 }}>{badge}</Text></View></PopIn>}
      </View>
    </TouchableOpacity>
  );
  return (
    <View style={{ flex: 1 }}>
      {!(wwLive && tab === 'game') && <Header title={`Lobby ${code}`} onBack={leave} />}
      {offline && <Text style={{ backgroundColor: '#5a1b25', color: '#fff', textAlign: 'center', paddingVertical: 4 }}>Connection lost — reconnecting…</Text>}
      {!offline && wwOn && st === 'playing' && !isHost && hostOff && <Text style={{ backgroundColor: '#5a4a14', color: '#fff', textAlign: 'center', paddingVertical: 4, fontSize: 12 }}>The host seems offline — the game continues when they are back</Text>}
      <View style={{ flex: 1 }}>
        {wwLive && (
          <View style={{ flex: 1, display: tab === 'game' ? 'flex' : 'none' }}>
            <WwPlay code={code} snap={snap} roleById={roleById} isHost={isHost} onAgain={startWw} onBack={wrap(() => lobbyApi.backToLobby(code))} onLeave={leave}
              chat={visibleChat} talkBlock={talkBlock} onSend={sendPublic} onWhisper={(uid) => { setPeer(uid); setTab('whisper'); }} goTab={setTab} introSeen={introSeen} setIntroSeen={setIntroSeen} />
          </View>
        )}
        {tab === 'game' && !wwLive && gameTab}
        {tab === 'chat' && (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>{bubbles(visibleChat, false)}{!talkBlock && <QuickChips onPick={sendPublic} />}{composerFor(talkBlock)}</KeyboardAvoidingView>
        )}
        {tab === 'whisper' && whisperTab}
        {tab === 'notes' && notesTab}
        {tab === 'pack' && (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <Text style={[s.sub, { textAlign: 'center', paddingTop: 10 }]}>Private chat with your team — nobody else can read it.</Text>
            {bubbles(team, false)}{composerFor(iAmDead ? 'You are dead — your pack chat is read-only.' : null)}
          </KeyboardAvoidingView>
        )}
        {tab === 'ghost' && (
          <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
            <Text style={[s.sub, { textAlign: 'center', paddingTop: 10 }]}>{iAmMedium ? '🕯️ You are the Medium. The dead can hear you, day and night — they only see the name “Medium”. Ask them what they know, and use it wisely.' : 'Only the dead can read this — and a living Medium, if there is one. Talk about the game!'}</Text>
            {bubbles(grave, false)}{composer}
          </KeyboardAvoidingView>
        )}
      </View>
      {willQ.length > 0 && (() => {
        const u = willQ[0]; const pl = players.find((p) => p.uid === u) || { name: 'A player' };
        const close = () => setWillQ((q) => q.slice(1));
        return (
          <Overlay onClose={close}>
            <View style={{ flex: 1, backgroundColor: 'rgba(6,7,22,0.94)', alignItems: 'center', justifyContent: 'center', padding: 22 }}>
              <PopIn from={0.7} style={{ alignSelf: 'stretch' }}>
                <View style={{ backgroundColor: '#2b2615', borderWidth: 2, borderColor: '#c9a24a', borderRadius: 20, padding: 20, alignItems: 'center', alignSelf: 'stretch' }}>
                  <Character av={pl.av} uid={u} size={84} dead />
                  <Text style={{ color: '#ffd66b', fontSize: 12, fontWeight: '800', letterSpacing: 1, marginTop: 10 }}>📜 THE WILL OF</Text>
                  <Text style={{ color: '#fff', fontSize: 26, fontWeight: '900', marginBottom: 10, textAlign: 'center' }}>{pl.name}</Text>
                  <ScrollView style={{ maxHeight: 260, alignSelf: 'stretch' }}>
                    <Text style={{ color: '#f3e9c8', fontSize: 16, lineHeight: 23, textAlign: 'center' }}>{(wills[u] || '').trim() ? `“${wills[u].trim()}”` : `${pl.name} left no will.`}</Text>
                  </ScrollView>
                  <Btn title={willQ.length > 1 ? `Next will (${willQ.length - 1} more)` : 'Close'} onPress={close} style={{ marginTop: 16, alignSelf: 'stretch' }} />
                </View>
              </PopIn>
            </View>
          </Overlay>
        );
      })()}
      {wardrobe && <View style={{ ...StyleSheet.absoluteFillObject, zIndex: 50, backgroundColor: '#0f1126' }}><CharacterScreen code={code} onBack={() => { setWardrobe(false); }} /></View>}
      {isHost && isWw && st === 'playing' && ww && ww.roleDefs ? <WwHostRunner key={meta.round} code={code} roleDefs={ww.roleDefs} /> : null}
      <View style={{ flexDirection: 'row', backgroundColor: '#1b1e3b' }}>
        {tabBtn('game', 'Game', 0)}{tabBtn('chat', 'Chat', unreadChat)}{tabBtn('whisper', 'Whisper', unreadWhisper)}
        {isWw && st !== 'lobby' && tabBtn('notes', wwOn ? 'Log' : 'Notes', 0)}
        {wwOn && mine && mine.chatKey && tabBtn('pack', 'Pack', 0)}
        {wwOn && (iAmDead || iAmMedium) && tabBtn('ghost', iAmMedium ? 'Spirits' : 'Ghosts', 0)}
      </View>
    </View>
  );
}

/* ---------- REVERSE game: say a word, hear it backwards, imitate the backwards sound, the group guesses the word ---------- */
// How it works: the phone records the speaker (expo-audio). The recording is handed to a tiny hidden web page (WebView) that
// decodes it with the Web Audio API, trims the silence, reverses the samples and plays them. No internet and no upload is used.
const LAB_HTML = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"></head><body><script>
var ctx = null, bufs = {}, revs = {}, cur = null, curGain = null;
function post(o) { try { window.ReactNativeWebView.postMessage(JSON.stringify(o)); } catch (e) {} }
function ensure() {
  if (!ctx) { var C = window.AudioContext || window.webkitAudioContext; ctx = new C(); }
  if (ctx.state === 'suspended') { try { ctx.resume(); } catch (e) {} }
  return ctx;
}
function b64ToBuf(b64) {
  var bin = atob(b64), n = bin.length, u = new Uint8Array(n);
  for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i);
  return u.buffer;
}
function decode(ab) {
  return new Promise(function (res, rej) {
    var p = ctx.decodeAudioData(ab, res, rej);
    if (p && p.catch) p.catch(rej);
  });
}
function trimRange(buf) {
  var n = buf.length, ch = buf.numberOfChannels, peak = 0, c, i, d;
  for (c = 0; c < ch; c++) { d = buf.getChannelData(c); for (i = 0; i < n; i++) { var a = Math.abs(d[i]); if (a > peak) peak = a; } }
  var th = Math.max(0.01, peak * 0.06), s = 0, e = n - 1;
  function loud(k) { for (var cc = 0; cc < ch; cc++) { if (Math.abs(buf.getChannelData(cc)[k]) > th) return true; } return false; }
  while (s < n && !loud(s)) s++;
  while (e > s && !loud(e)) e--;
  var pad = Math.floor(buf.sampleRate * 0.04);
  s = Math.max(0, s - pad); e = Math.min(n - 1, e + pad);
  if (e <= s) { s = 0; e = n - 1; }
  return { s: s, e: e + 1 };
}
function sliceBuf(buf, s, e) {
  var out = ctx.createBuffer(buf.numberOfChannels, e - s, buf.sampleRate);
  for (var c = 0; c < buf.numberOfChannels; c++) out.getChannelData(c).set(buf.getChannelData(c).subarray(s, e));
  return out;
}
function reverseBuf(buf) {
  var out = ctx.createBuffer(buf.numberOfChannels, buf.length, buf.sampleRate);
  for (var c = 0; c < buf.numberOfChannels; c++) {
    var d = buf.getChannelData(c), o = out.getChannelData(c), n = d.length;
    for (var i = 0; i < n; i++) o[i] = d[n - 1 - i];
  }
  return out;
}
function sniff(ab) {
  var u = new Uint8Array(ab, 0, Math.min(16, ab.byteLength)), t = String.fromCharCode.apply(null, u);
  if (t.indexOf('ftyp') === 4) return 'audio/mp4';
  if (t.indexOf('#!AMR') === 0) return 'audio/amr';
  if (t.indexOf('OggS') === 0) return 'audio/ogg';
  if (t.indexOf('RIFF') === 0) return 'audio/wav';
  if (u[0] === 0x1A && u[1] === 0x45 && u[2] === 0xDF) return 'audio/webm';
  if (u[0] === 0xFF && (u[1] & 0xF0) === 0xF0) return 'audio/aac';
  return 'audio/mp4';
}
// Fallback when decodeAudioData refuses the file: let the phone's own player decode it and capture the samples while it plays
function captureViaElement(ab) {
  return new Promise(function (res, rej) {
    var url = URL.createObjectURL(new Blob([ab], { type: sniff(ab) }));
    var el = new Audio(); el.src = url; el.preload = 'auto';
    var chunks = [], done = false, proc, src, mute;
    function finish(err) {
      if (done) return; done = true;
      try { proc.disconnect(); src.disconnect(); mute.disconnect(); } catch (e) {}
      try { el.pause(); URL.revokeObjectURL(url); } catch (e) {}
      if (err) return rej(err);
      var n = 0, i; for (i = 0; i < chunks.length; i++) n += chunks[i][0].length;
      if (n < ctx.sampleRate * 0.05) return rej(new Error('The recording is empty'));
      var out = ctx.createBuffer(1, n, ctx.sampleRate), d = out.getChannelData(0), o = 0;
      for (i = 0; i < chunks.length; i++) { d.set(chunks[i][0], o); o += chunks[i][0].length; }
      res(out);
    }
    try {
      src = ctx.createMediaElementSource(el);
      proc = ctx.createScriptProcessor(4096, 1, 1);
      mute = ctx.createGain(); mute.gain.value = 0;
      proc.onaudioprocess = function (ev) { chunks.push([new Float32Array(ev.inputBuffer.getChannelData(0))]); };
      src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    } catch (e) { return rej(e); }
    el.onended = function () { setTimeout(function () { finish(null); }, 150); };
    el.onerror = function () { finish(new Error('This phone cannot play the recording')); };
    setTimeout(function () { finish(chunks.length ? null : new Error('Timed out while reading the recording')); }, 20000);
    var p = el.play(); if (p && p.catch) p.catch(function (e) { finish(e); });
  });
}
window.LAB = {
  load: function (id, b64) {
    try { ensure(); } catch (e) { post({ type: 'error', id: id, message: 'Audio is not supported here' }); return; }
    var ab = b64ToBuf(b64);
    decode(ab.slice(0)).catch(function () { return captureViaElement(ab); }).then(function (b) {
      var t = trimRange(b), tb = sliceBuf(b, t.s, t.e);
      bufs[id] = tb; revs[id] = reverseBuf(tb);
      post({ type: 'loaded', id: id, duration: tb.duration });
    }).catch(function (e) { post({ type: 'error', id: id, message: String((e && e.message) || e || 'decode failed') }); });
  },
  play: function (id, rev, o) {
    try { ensure(); } catch (e) {}
    this.stop();
    var b = rev ? revs[id] : bufs[id];
    if (!b) { post({ type: 'error', id: id, message: 'Nothing to play yet' }); return; }
    o = o || {};
    var s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = b;
    s.playbackRate.value = o.pitch || 1;
    s.loop = !!o.loop;
    g.gain.value = o.volume == null ? 1 : o.volume;
    s.connect(g); g.connect(ctx.destination);
    s.onended = function () { if (cur === s) { cur = null; curGain = null; post({ type: 'ended', id: id }); } };
    cur = s; curGain = g; s.start(0);
  },
  stop: function () {
    if (cur) { var s = cur; cur = null; try { s.onended = null; s.stop(); } catch (e) {} }
  }
};
window.LAB.live = function (o) {
  o = o || {};
  if (cur) { try { cur.playbackRate.value = o.pitch || 1; cur.loop = !!o.loop; } catch (e) {} }
  if (curGain) { try { curGain.gain.value = o.volume == null ? 1 : o.volume; } catch (e) {} }
};
function wavB64(buf) {
  var nc = Math.min(2, buf.numberOfChannels), n = buf.length, sr = buf.sampleRate, bytes = n * nc * 2;
  var ab = new ArrayBuffer(44 + bytes), v = new DataView(ab), i, c;
  function str(o, t) { for (var k = 0; k < t.length; k++) v.setUint8(o + k, t.charCodeAt(k)); }
  str(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, nc, true); v.setUint32(24, sr, true);
  v.setUint32(28, sr * nc * 2, true); v.setUint16(32, nc * 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, bytes, true);
  var chs = []; for (c = 0; c < nc; c++) chs.push(buf.getChannelData(c));
  var o2 = 44;
  for (i = 0; i < n; i++) for (c = 0; c < nc; c++) { var x = Math.max(-1, Math.min(1, chs[c][i])); v.setInt16(o2, x < 0 ? x * 32768 : x * 32767, true); o2 += 2; }
  var u = new Uint8Array(ab), bin = '';
  for (i = 0; i < u.length; i += 32768) bin += String.fromCharCode.apply(null, u.subarray(i, i + 32768));
  return btoa(bin);
}
window.LAB.exportWav = function (id, rev) {
  var b = rev ? revs[id] : bufs[id];
  if (!b) { post({ type: 'wavfail', id: id, rev: !!rev, message: 'Nothing to save yet' }); return; }
  try { post({ type: 'wav', id: id, rev: !!rev, duration: b.duration, b64: wavB64(b) }); }
  catch (e) { post({ type: 'wavfail', id: id, rev: !!rev, message: String((e && e.message) || e) }); }
};
var rec = null;
function store(id, b) {
  var t = trimRange(b), tb = sliceBuf(b, t.s, t.e);
  bufs[id] = tb; revs[id] = reverseBuf(tb);
  post({ type: 'loaded', id: id, duration: tb.duration });
}
// Records straight from the microphone as raw samples, so there is no compressed file that has to be decoded afterwards.
window.LAB.startRec = function (id) {
  try { ensure(); } catch (e) { post({ type: 'recfail', id: id, message: 'Audio is not supported here' }); return; }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { post({ type: 'recfail', id: id, message: 'No microphone access in this view' }); return; }
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }).then(function (stream) {
    var src = ctx.createMediaStreamSource(stream), proc = ctx.createScriptProcessor(4096, 1, 1), mute = ctx.createGain(), chunks = [];
    mute.gain.value = 0;
    proc.onaudioprocess = function (ev) { chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0))); };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    rec = { id: id, stream: stream, src: src, proc: proc, mute: mute, chunks: chunks };
    post({ type: 'recstarted', id: id });
  }).catch(function (e) { post({ type: 'recfail', id: id, message: String((e && (e.message || e.name)) || e) }); });
};
window.LAB.stopRec = function (id) {
  var r = rec; rec = null;
  if (!r) { post({ type: 'error', id: id, message: 'Nothing was recorded' }); return; }
  try { r.proc.disconnect(); r.src.disconnect(); r.mute.disconnect(); } catch (e) {}
  try { r.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (e) {}
  var n = 0, i; for (i = 0; i < r.chunks.length; i++) n += r.chunks[i].length;
  if (n < ctx.sampleRate * 0.1) { post({ type: 'error', id: id, message: 'The recording is empty — speak a little louder' }); return; }
  var out = ctx.createBuffer(1, n, ctx.sampleRate), d = out.getChannelData(0), o = 0;
  for (i = 0; i < r.chunks.length; i++) { d.set(r.chunks[i], o); o += r.chunks[i].length; }
  store(id, out);
};
post({ type: 'ready' });
</script></body></html>`;

const readBase64 = (uri) => new Promise((resolve, reject) => {
  fetch(uri).then((r) => r.blob()).then((blob) => {
    const fr = new FileReader();
    fr.onloadend = () => resolve(String(fr.result).split(',')[1]);
    fr.onerror = reject;
    fr.readAsDataURL(blob);
  }).catch(reject);
});

// Hidden web page that does the reversing + playing. Methods: load(id, uri) -> Promise, play(id, reverse), stop()
const AudioLab = React.forwardRef(function AudioLab({ onEnded }, ref) {
  const wv = useRef(null);
  const pending = useRef({});
  const starting = useRef({});
  const loaded = useRef({});
  const send = (js) => { if (wv.current) wv.current.injectJavaScript(`${js};true;`); };
  React.useImperativeHandle(ref, () => ({
    load: async (id, uri) => {
      const b64 = await readBase64(uri);
      return new Promise((resolve, reject) => {
        const t = setTimeout(() => { delete pending.current[id]; reject(new Error('Timed out while reading the audio')); }, 20000);
        pending.current[id] = { resolve: (v) => { clearTimeout(t); loaded.current[id] = true; resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
        send(`window.LAB.load(${JSON.stringify(id)}, ${JSON.stringify(b64)})`);
      });
    },
    startRec: (id) => new Promise((resolve, reject) => {
      const t = setTimeout(() => { delete starting.current[id]; reject(new Error('Microphone did not start')); }, 8000);
      starting.current[id] = { resolve: () => { clearTimeout(t); resolve(); }, reject: (e) => { clearTimeout(t); reject(e); } };
      send(`window.LAB.startRec(${JSON.stringify(id)})`);
    }),
    stopRec: (id) => new Promise((resolve, reject) => {
      const t = setTimeout(() => { delete pending.current[id]; reject(new Error('Timed out while processing the recording')); }, 20000);
      pending.current[id] = { resolve: (v) => { clearTimeout(t); loaded.current[id] = true; resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
      send(`window.LAB.stopRec(${JSON.stringify(id)})`);
    }),
    ensure: async function (id, uri) { if (!loaded.current[id]) await this.load(id, uri); },
    exportWav: (id, reverse) => new Promise((resolve, reject) => {
      const key = `wav:${id}:${reverse ? 1 : 0}`;
      const t = setTimeout(() => { delete pending.current[key]; reject(new Error('Timed out while saving the audio')); }, 20000);
      pending.current[key] = { resolve: (v) => { clearTimeout(t); resolve(v); }, reject: (e) => { clearTimeout(t); reject(e); } };
      send(`window.LAB.exportWav(${JSON.stringify(id)}, ${reverse ? 'true' : 'false'})`);
    }),
    play: (id, reverse, o) => send(`window.LAB.play(${JSON.stringify(id)}, ${reverse ? 'true' : 'false'}, ${JSON.stringify({ pitch: (o && o.pitch) || 1, volume: o && o.volume != null ? o.volume : 1, loop: !!(o && o.loop) })})`),
    live: (o) => send(`window.LAB.live(${JSON.stringify({ pitch: (o && o.pitch) || 1, volume: o && o.volume != null ? o.volume : 1, loop: !!(o && o.loop) })})`),
    stop: () => send('window.LAB.stop()'),
  }));
  const onMessage = (e) => {
    let m = null;
    try { m = JSON.parse(e.nativeEvent.data); } catch (err) { return; }
    if (m.type === 'recstarted' && starting.current[m.id]) { starting.current[m.id].resolve(); delete starting.current[m.id]; }
    else if (m.type === 'recfail' && starting.current[m.id]) { starting.current[m.id].reject(new Error(m.message)); delete starting.current[m.id]; }
    else if (m.type === 'wav' && pending.current[`wav:${m.id}:${m.rev ? 1 : 0}`]) { const k = `wav:${m.id}:${m.rev ? 1 : 0}`; pending.current[k].resolve(m); delete pending.current[k]; }
    else if (m.type === 'wavfail' && pending.current[`wav:${m.id}:${m.rev ? 1 : 0}`]) { const k = `wav:${m.id}:${m.rev ? 1 : 0}`; pending.current[k].reject(new Error(m.message)); delete pending.current[k]; }
    else if (m.type === 'loaded' && pending.current[m.id]) { pending.current[m.id].resolve(m); delete pending.current[m.id]; }
    else if (m.type === 'error') {
      if (pending.current[m.id]) { pending.current[m.id].reject(new Error(m.message)); delete pending.current[m.id]; }
      else Alert.alert('Audio problem', m.message);
    } else if (m.type === 'ended' && onEnded) onEnded();
  };
  return (
    <View pointerEvents="none" style={{ position: 'absolute', width: 2, height: 2, opacity: 0.01, overflow: 'hidden' }}>
      <WebView ref={wv} originWhitelist={['*']} source={{ html: LAB_HTML, baseUrl: 'https://localhost' }} mediaCapturePermissionGrantType="grant" javaScriptEnabled domStorageEnabled
        mediaPlaybackRequiresUserAction={false} allowsInlineMediaPlayback onMessage={onMessage} style={{ width: 2, height: 2 }} />
    </View>
  );
});

/* ---------- REVERSE game: settings, recording library, screens ---------- */
const REV_SET_KEY = 'anaxios-rev-settings-v1';
const REV_LIB_KEY = 'anaxios-rev-library-v1';
const REV_DEFAULTS = { pitch: 1, volume: 1, loop: false };

// Hardware / gesture "back" (Android back button or swipe from the screen edge). The newest registered handler runs first; return true when handled.
function useBack(fn, active = true) {
  const r = useRef(fn);
  r.current = fn;
  useEffect(() => {
    if (!active) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => !!r.current());
    return () => sub.remove();
  }, [active]);
}

function useRevSettings() {
  const [set, setSet] = useState(REV_DEFAULTS);
  useEffect(() => {
    AsyncStorage.getItem(REV_SET_KEY).then((v) => { if (v) { try { setSet({ ...REV_DEFAULTS, ...JSON.parse(v) }); } catch (e) {} } }).catch(() => {});
  }, []);
  const change = (patch) => setSet((cur) => {
    const n = { ...cur, ...patch };
    AsyncStorage.setItem(REV_SET_KEY, JSON.stringify(n)).catch(() => {});
    return n;
  });
  return [set, change];
}

// ----- the recording library: WAV files in the app's own folder + a list saved in AsyncStorage
const revFolder = () => {
  const d = new Directory(Paths.document, 'recordings');
  try { d.create({ intermediates: true, idempotent: true }); } catch (e) {}
  return d;
};
const revFileOf = (clip) => new File(revFolder(), clip.file);
const safeName = (t) => (String(t || 'clip').replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-').slice(0, 40) || 'clip');
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const b64ToBytes = (b64) => {
  const clean = String(b64).replace(/[^A-Za-z0-9+/]/g, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const a = B64.indexOf(clean[i]), b = B64.indexOf(clean[i + 1]);
    const c = i + 2 < clean.length ? B64.indexOf(clean[i + 2]) : -1, d = i + 3 < clean.length ? B64.indexOf(clean[i + 3]) : -1;
    out[o++] = (a << 2) | (b >> 4);
    if (c >= 0) out[o++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0) out[o++] = ((c & 3) << 6) | d;
  }
  return out.subarray(0, o);
};
// the file must hold the real audio bytes (writing the base64 text would make an unplayable file)
const writeB64 = async (file, b64) => {
  try { file.create({ overwrite: true }); } catch (e) {}
  await file.write(b64ToBytes(b64));
};
function useRevLib() {
  const [clips, setClips] = useState([]);
  const ref = useRef([]);
  useEffect(() => {
    AsyncStorage.getItem(REV_LIB_KEY).then((v) => {
      if (!v) return;
      try { const list = JSON.parse(v); if (Array.isArray(list)) { ref.current = list; setClips(list); } } catch (e) {}
    }).catch(() => {});
  }, []);
  const commit = (list) => { ref.current = list; setClips(list); AsyncStorage.setItem(REV_LIB_KEY, JSON.stringify(list)).catch(() => {}); };
  const add = async (items) => {            // items: [{ title, kind: 'word'|'copy'|'rec', dur, b64 }]
    const made = [];
    for (const it of items) {
      const id = `c${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
      const file = `${id}.wav`;
      await writeB64(new File(revFolder(), file), it.b64);
      made.push({ id, title: it.title, kind: it.kind, dur: it.dur, at: Date.now(), file });
    }
    commit([...made, ...ref.current]);
    return made;
  };
  const rename = (id, title) => commit(ref.current.map((c) => (c.id === id ? { ...c, title } : c)));
  const remove = (id) => {
    const c = ref.current.find((x) => x.id === id);
    if (c) { try { revFileOf(c).delete(); } catch (e) {} }
    commit(ref.current.filter((x) => x.id !== id));
  };
  return { clips, add, rename, remove };
}
// shares a clip as a .wav file (the reversed version is rendered by the hidden audio page first)
async function shareClip(lab, clip, reverse) {
  if (!(await Sharing.isAvailableAsync())) { Alert.alert('Sharing is not available', 'This phone cannot share files from the app.'); return; }
  const out = new File(Paths.cache, `${safeName(clip.title)}${reverse ? '-reversed' : ''}.wav`);
  let b64;
  if (reverse) {
    await lab.ensure(clip.id, revFileOf(clip).uri);
    b64 = (await lab.exportWav(clip.id, true)).b64;
  } else b64 = await readBase64(revFileOf(clip).uri);
  await writeB64(out, b64);
  await Sharing.shareAsync(out.uri, { mimeType: 'audio/wav', dialogTitle: `Share ${clip.title}` });
}
const fmtDur = (d) => `${Math.max(0.1, d || 0).toFixed(1)}s`;
const fmtAt = (t) => { try { return new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); } catch (e) { return ''; } };

// ----- small animated bits
const Eq = ({ on, color = '#6ee7a8', h = 22 }) => {
  const v = useRef([0, 1, 2, 3, 4].map(() => new Animated.Value(0.3))).current;
  useEffect(() => {
    if (!on) { v.forEach((x) => x.setValue(0.3)); return undefined; }
    const loops = v.map((x, i) => Animated.loop(Animated.sequence([
      Animated.timing(x, { toValue: 1, duration: 260 + i * 70, useNativeDriver: true }),
      Animated.timing(x, { toValue: 0.25, duration: 300 + i * 50, useNativeDriver: true }),
    ])));
    loops.forEach((l) => l.start());
    return () => loops.forEach((l) => l.stop());
  }, [on]);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', height: h, gap: 3 }}>
      {v.map((x, i) => <Animated.View key={i} style={{ width: 4, height: h, borderRadius: 2, backgroundColor: color, transform: [{ scaleY: x }] }} />)}
    </View>
  );
};
const Pulse = ({ on, color, size, children }) => {
  const v = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!on) { v.setValue(0); return undefined; }
    const l = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1100, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    l.start();
    return () => l.stop();
  }, [on]);
  return (
    <View style={{ width: size + 56, height: size + 56, alignItems: 'center', justifyContent: 'center' }}>
      {on && <Animated.View pointerEvents="none" style={{ position: 'absolute', width: size, height: size, borderRadius: size / 2, borderWidth: 3, borderColor: color, opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.8, 0] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] }) }] }} />}
      {children}
    </View>
  );
};

// a draggable slider with − / + buttons
function SliderRow({ icon, title, sub, value, onChange, min, max, step, format }) {
  const wRef = useRef(1);
  const startX = useRef(0);
  const cb = useRef(onChange);
  cb.current = onChange;
  const round = (v) => Number(Math.min(max, Math.max(min, Math.round(v / step) * step)).toFixed(2));
  const fromX = (x) => cb.current(round(min + Math.min(1, Math.max(0, x / wRef.current)) * (max - min)));
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => { startX.current = e.nativeEvent.locationX; fromX(startX.current); },
    onPanResponderMove: (e, g) => fromX(startX.current + g.dx),
  })).current;
  const frac = Math.min(1, Math.max(0, (value - min) / (max - min)));
  const bump = (d) => cb.current(round(value + d * step));
  const roundBtn = (label, d) => (
    <TouchableOpacity onPress={() => bump(d)} activeOpacity={0.7} style={{ width: 38, height: 38, borderRadius: 19, backgroundColor: '#2d3160', alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: 22, fontWeight: '800', marginTop: -2 }}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={[s.row, { flexDirection: 'column', alignItems: 'stretch', gap: 6 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <Text style={{ fontSize: 24 }}>{icon}</Text>
        <View style={{ flex: 1 }}>
          <Text style={s.rowText}>{title}</Text>
          {!!sub && <Text style={s.sub}>{sub}</Text>}
        </View>
        <Text style={{ color: '#ffd66b', fontSize: 20, fontWeight: '900', fontVariant: ['tabular-nums'] }}>{format(value)}</Text>
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        {roundBtn('−', -1)}
        <View style={{ flex: 1, height: 40, justifyContent: 'center' }} onLayout={(e) => { wRef.current = Math.max(1, e.nativeEvent.layout.width); }} {...pan.panHandlers}>
          <View pointerEvents="none" style={{ height: 8, borderRadius: 4, backgroundColor: '#2a2e55', overflow: 'hidden' }}>
            <View style={{ width: `${frac * 100}%`, height: 8, backgroundColor: '#6f78ff' }} />
          </View>
          <View pointerEvents="none" style={{ position: 'absolute', left: `${frac * 100}%`, marginLeft: -12, width: 24, height: 24, borderRadius: 12, backgroundColor: '#fff', borderWidth: 3, borderColor: '#6f78ff' }} />
        </View>
        {roundBtn('+', 1)}
      </View>
    </View>
  );
}
function RevSettingsPanel({ set, onChange }) {
  return (
    <View>
      <SliderRow icon="🎚️" title="Pitch" sub="Higher is squeakier and faster, lower is deeper and slower" value={set.pitch} onChange={(v) => onChange({ pitch: v })} min={0.5} max={2} step={0.1} format={(v) => `${v.toFixed(1)}×`} />
      <SliderRow icon="🔊" title="Volume" sub="Boost it if the recording is quiet" value={set.volume} onChange={(v) => onChange({ volume: v })} min={0} max={1.5} step={0.1} format={(v) => `${Math.round(v * 100)}%`} />
      <SwitchRow title="🔁 Loop playback" sub="Keep playing until you tap Stop" value={set.loop} onChange={(v) => onChange({ loop: v })} />
      <Btn title="Reset to default" kind="ghost" sfx="deny" onPress={() => onChange(REV_DEFAULTS)} style={{ marginTop: 12 }} />
    </View>
  );
}
function RevSettingsScreen({ set, onChange, onBack }) {
  return (
    <View style={{ flex: 1 }}>
      <Header title="Reverse Settings" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <FadeUp dy={16}><Text style={[s.sub, { marginBottom: 10, lineHeight: 20 }]}>These apply every time the Reverse game or your library plays a sound. Changes are saved automatically.</Text></FadeUp>
        <RevSettingsPanel set={set} onChange={onChange} />
      </ScrollView>
    </View>
  );
}
const SettingsModal = ({ visible, onClose, set, onChange }) => (
  <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
    <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.6)' }}>
      <TouchableOpacity style={{ flex: 1 }} activeOpacity={1} onPress={onClose} />
      <View style={{ backgroundColor: '#1a1d38', padding: 16, borderTopLeftRadius: 22, borderTopRightRadius: 22 }}>
        <Text style={[s.title, { textAlign: 'center', marginBottom: 8 }]}>Playback settings</Text>
        <RevSettingsPanel set={set} onChange={onChange} />
        <Btn title="Done" onPress={onClose} style={{ marginTop: 12 }} />
      </View>
    </View>
  </Modal>
);

// records through the hidden audio page (raw samples); falls back to the phone recorder + decoding
function useLabRecorder(lab, onDone) {
  const recorder = ExpoAudio.useAudioRecorder(ExpoAudio.RecordingPresets.HIGH_QUALITY);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const on = useRef(false);
  const which = useRef('orig');
  const mode = useRef('web');
  const timer = useRef(null);
  const done = useRef(onDone);
  done.current = onDone;
  const stop = async () => {
    clearTimeout(timer.current);
    if (!on.current) return;
    on.current = false;
    setRecording(false);
    setBusy(true);
    const id = which.current;
    try {
      if (mode.current === 'web') await lab.current.stopRec(id);
      else {
        await recorder.stop();
        const uri = recorder.uri;
        await ExpoAudio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (!uri) throw new Error('Nothing was recorded');
        await lab.current.load(id, uri);
      }
      if (done.current) await done.current(id);
    } catch (e) {
      Alert.alert('Could not use that recording', `${(e && e.message) || e}\n\nTry again and speak a little louder.`);
    }
    setBusy(false);
  };
  const start = async (id, maxMs = 7000) => {
    if (on.current || busy) return;
    try {
      const perm = await ExpoAudio.AudioModule.requestRecordingPermissionsAsync();
      if (!perm.granted) { Alert.alert('Microphone needed', 'Allow microphone access for this app in your phone settings to record your voice.'); return; }
      if (lab.current) lab.current.stop();
      which.current = id;
      mode.current = 'web';
      try { await lab.current.startRec(id); }
      catch (e) {
        mode.current = 'native';
        await ExpoAudio.setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
        await recorder.prepareToRecordAsync();
        recorder.record();
      }
      on.current = true;
      setRecording(true);
      timer.current = setTimeout(stop, maxMs);
    } catch (e) {
      Alert.alert('Could not start recording', String((e && e.message) || e));
    }
  };
  useEffect(() => () => {
    clearTimeout(timer.current);
    try { ExpoAudio.setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }); } catch (e) {}
  }, []);
  return { recording, busy, start, stop, toggle: (id, ms) => (on.current ? stop() : start(id, ms)) };
}

const MicButton = ({ rec, id, doneText, ms }) => (
  <View style={{ alignItems: 'center', marginVertical: 6 }}>
    <Pulse on={rec.recording} color="#ff6b7a" size={116}>
      <TouchableOpacity activeOpacity={0.8} disabled={rec.busy} onPress={() => rec.toggle(id, ms)}
        style={{ width: 116, height: 116, borderRadius: 58, alignItems: 'center', justifyContent: 'center', backgroundColor: rec.recording ? '#d63a4a' : '#3a3f78', borderWidth: 4, borderColor: rec.recording ? '#ff9aa5' : '#6f78ff', opacity: rec.busy ? 0.5 : 1 }}>
        <Text style={{ fontSize: 44 }}>{rec.recording ? '⏹' : '🎙'}</Text>
      </TouchableOpacity>
    </Pulse>
    <Text style={[s.rowText, { textAlign: 'center' }]}>{rec.busy ? 'Processing…' : rec.recording ? 'Recording… tap to stop' : doneText || 'Tap to record'}</Text>
  </View>
);
const PlayPad = ({ on, label, sub, color = '#2f8f83', onPress }) => (
  <TouchableOpacity activeOpacity={0.85} onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: '#1e2140', borderRadius: 18, padding: 12, marginBottom: 10, borderWidth: 2, borderColor: on ? color : 'transparent' }}>
    <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontSize: 24 }}>{on ? '⏹' : '▶'}</Text>
    </View>
    <View style={{ flex: 1 }}>
      <Text style={s.rowText}>{on ? 'Tap to stop' : label}</Text>
      {!!sub && <Text style={s.sub}>{sub}</Text>}
    </View>
    <Eq on={on} color={color} />
  </TouchableOpacity>
);

const REV_STEPS = [['say', 'Say it'], ['listen', 'Listen'], ['imitate', 'Copy it'], ['guess', 'Guess']];
function StepBar({ stage }) {
  const idx = stage === 'reveal' ? 4 : REV_STEPS.findIndex((x) => x[0] === stage);
  return (
    <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 20, marginTop: 2 }}>
      {REV_STEPS.map((st, i) => (
        <View key={st[0]} style={{ flex: 1, alignItems: 'center' }}>
          <View style={{ height: 6, alignSelf: 'stretch', borderRadius: 3, backgroundColor: i < idx ? '#3ddc97' : i === idx ? '#6f78ff' : '#2a2e55' }} />
          <Text style={{ color: i === idx ? '#fff' : '#7f83a8', fontSize: 11, marginTop: 4, fontWeight: i === idx ? '800' : '500' }}>{i < idx ? '✓ ' : ''}{st[1]}</Text>
        </View>
      ))}
    </View>
  );
}

function ReverseGame({ word, category, settings, onSettings, onSaveClips, onNewWord, onCategory, onLevel, onExit }) {
  const lab = useRef(null);
  const [stage, setStage] = useState('say');          // say -> listen -> imitate -> guess -> reveal
  const [have, setHave] = useState({ orig: false, imit: false });
  const [playing, setPlaying] = useState('');
  const [showWord, setShowWord] = useState(false);
  const [saved, setSaved] = useState('');             // '' | 'saving' | 'saved'
  const [showSet, setShowSet] = useState(false);
  const rec = useLabRecorder(lab, (which) => setHave((h) => ({ ...h, [which]: true })));

  useEffect(() => { setStage('say'); setHave({ orig: false, imit: false }); setShowWord(false); setPlaying(''); setSaved(''); }, [word]);
  useEffect(() => { if (lab.current) lab.current.stop(); setPlaying(''); }, [stage]);
  useEffect(() => { if (rec.recording) setPlaying(''); }, [rec.recording]);
  useEffect(() => { if (lab.current) lab.current.live(settings); }, [settings]);
  useEffect(() => () => { try { if (lab.current) lab.current.stop(); } catch (e) {} }, []);

  const play = (id, reverse) => { setPlaying(`${id}:${reverse ? 1 : 0}`); lab.current.play(id, reverse, settings); };
  const stopPlay = () => { lab.current.stop(); setPlaying(''); };
  const pad = (id, reverse, label, sub, color) => {
    const key = `${id}:${reverse ? 1 : 0}`;
    return <PlayPad on={playing === key} label={label} sub={sub} color={color} onPress={() => (playing === key ? stopPlay() : play(id, reverse))} />;
  };
  const confirmExit = () => Alert.alert('Leave the game?', 'Return to the Reverse menu?', [{ text: 'Cancel', style: 'cancel' }, { text: 'Leave', style: 'destructive', onPress: onExit }]);
  useBack(() => { confirmExit(); return true; });
  const saveAll = async () => {
    if (saved) return;
    setSaved('saving');
    try {
      const items = [];
      const a = await lab.current.exportWav('orig', false);
      items.push({ title: word, kind: 'word', dur: a.duration, b64: a.b64 });
      if (have.imit) { const b = await lab.current.exportWav('imit', false); items.push({ title: `${word} (copy)`, kind: 'copy', dur: b.duration, b64: b.b64 }); }
      await onSaveClips(items);
      setSaved('saved');
    } catch (e) { setSaved(''); Alert.alert('Could not save', String((e && e.message) || e)); }
  };
  const titles = { say: 'Say the word', listen: 'Listen backwards', imitate: 'Copy the backwards sound', guess: 'Guess the word!', reveal: 'The word was…' };

  return (
    <View style={{ flex: 1 }}>
      <Header title="Reverse Game" onBack={confirmExit} right={<TouchableOpacity onPress={() => setShowSet(true)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={{ fontSize: 22 }}>⚙️</Text></TouchableOpacity>} />
      <StepBar stage={stage} />
      <ScrollView contentContainerStyle={{ padding: 20, paddingTop: 12, alignItems: 'stretch' }} keyboardShouldPersistTaps="handled">
        <FadeUp key={stage} dy={14} style={{ alignItems: 'stretch' }}>
          <View style={{ alignSelf: 'center', backgroundColor: '#262a4d', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4, marginBottom: 6 }}>
            <Text style={{ color: '#a9acc9', fontSize: 12, fontWeight: '700' }}>{category}</Text>
          </View>
          <Text style={[s.title, { fontSize: 25, textAlign: 'center', marginBottom: 12 }]}>{titles[stage]}</Text>

          {stage === 'say' && (
            <>
              <Text style={[s.sub, { textAlign: 'center', lineHeight: 21 }]}>Only the speaker looks at the screen. Say the word clearly, then stop recording.</Text>
              <TouchableOpacity activeOpacity={0.85} onPress={() => setShowWord(!showWord)} style={{ alignItems: 'center', justifyContent: 'center', marginVertical: 14, minHeight: 84, borderRadius: 20, backgroundColor: '#1e2140', borderWidth: 2, borderColor: showWord ? '#3ddc97' : '#3a3f78', borderStyle: showWord ? 'solid' : 'dashed', padding: 12 }}>
                <Text style={[s.title, { fontSize: showWord ? 32 : 17, textAlign: 'center', color: showWord ? '#6ee7a8' : '#a9acc9' }]}>{showWord ? word : '👀 Tap to show the word'}</Text>
              </TouchableOpacity>
              <MicButton rec={rec} id="orig" doneText={have.orig ? '✓ Recorded — tap to record again' : 'Tap to record'} />
            </>
          )}
          {stage === 'listen' && (
            <>
              <Text style={[s.sub, { textAlign: 'center', lineHeight: 21, marginBottom: 16 }]}>Listen as many times as you like. Next you will copy these strange sounds — don't say the word, copy the noise!</Text>
              {pad('orig', true, 'Play it backwards', 'Your recording, flipped', '#2f8f83')}
            </>
          )}
          {stage === 'imitate' && (
            <>
              <Text style={[s.sub, { textAlign: 'center', lineHeight: 21, marginBottom: 12 }]}>Say what you just heard, as close as you can. Your copy will be flipped back around for the group.</Text>
              {pad('orig', true, 'Hear the backwards sound again', null, '#2f8f83')}
              <MicButton rec={rec} id="imit" doneText={have.imit ? '✓ Recorded — tap to record again' : 'Tap to record your copy'} />
            </>
          )}
          {stage === 'guess' && (
            <>
              <Text style={[s.sub, { textAlign: 'center', lineHeight: 21, marginBottom: 16 }]}>Everyone listen carefully! The copy is played backwards again — can you hear the original word?</Text>
              {pad('imit', true, 'Play it for the group', 'The copy, flipped back', '#e0952b')}
            </>
          )}
          {stage === 'reveal' && (
            <>
              <PopIn from={0.5}><Text style={[s.title, { fontSize: 42, color: '#6ee7a8', textAlign: 'center', marginVertical: 10 }]}>{word}</Text></PopIn>
              {pad('imit', true, 'The copy, backwards', 'What the group heard', '#e0952b')}
              {pad('orig', false, 'Original recording', null, '#3a6fd8')}
              {pad('orig', true, 'Original, backwards', null, '#2f8f83')}
              <Btn title={saved === 'saved' ? '✓ Saved to your library' : saved === 'saving' ? 'Saving…' : '💾 Save to recording library'} kind="ghost" sfx="none" disabled={!!saved} onPress={saveAll} style={{ marginTop: 4 }} />
            </>
          )}
        </FadeUp>
      </ScrollView>

      <View style={s.footer}>
        {stage === 'say' && <Btn title="Hear it backwards ›" disabled={!have.orig || rec.recording || rec.busy} onPress={() => setStage('listen')} />}
        {stage === 'listen' && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="‹ Re-record" kind="ghost" sfx="deny" onPress={() => setStage('say')} style={{ flex: 1 }} />
            <Btn title="Record my copy ›" onPress={() => setStage('imitate')} style={{ flex: 2 }} />
          </View>
        )}
        {stage === 'imitate' && <Btn title="Let the group guess ›" disabled={!have.imit || rec.recording || rec.busy} onPress={() => setStage('guess')} />}
        {stage === 'guess' && (
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Btn title="‹ Try again" kind="ghost" sfx="deny" onPress={() => { setHave((h) => ({ ...h, imit: false })); setStage('imitate'); }} style={{ flex: 1 }} />
            <Btn title="Reveal the word" onPress={() => setStage('reveal')} style={{ flex: 2 }} />
          </View>
        )}
        {stage === 'reveal' && (
          <>
            <Btn title="New word" onPress={onNewWord} style={{ marginBottom: 10 }} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Btn title="Categories" kind="ghost" sfx="deny" onPress={onCategory} style={{ flex: 1 }} />
              <Btn title="Difficulty" kind="ghost" sfx="deny" onPress={onLevel} style={{ flex: 1 }} />
              <Btn title="Menu" kind="ghost" sfx="deny" onPress={onExit} style={{ flex: 1 }} />
            </View>
          </>
        )}
      </View>
      <SettingsModal visible={showSet} onClose={() => setShowSet(false)} set={settings} onChange={onSettings} />
      <AudioLab ref={lab} onEnded={() => setPlaying('')} />
    </View>
  );
}

// ----- Reverse menu (the entry page)
function RevMenu({ count, onPlay, onLibrary, onSettings, onBack }) {
  const card = (delay, icon, title, sub, color, onPress, badge) => (
    <FadeUp key={title} delay={delay} dy={26} style={{ alignItems: 'stretch' }}>
      <TouchableOpacity activeOpacity={0.88} onPress={() => { Sound.play('proceed'); onPress(); }}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: color, borderRadius: 22, padding: 18, marginBottom: 14 }}>
        <Text style={{ fontSize: 40 }}>{icon}</Text>
        <View style={{ flex: 1 }}>
          <Text style={{ color: '#fff', fontSize: 20, fontWeight: '900' }}>{title}</Text>
          <Text style={{ color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 2 }}>{sub}</Text>
        </View>
        {badge > 0 && <View style={{ backgroundColor: 'rgba(0,0,0,0.3)', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 }}><Text style={{ color: '#fff', fontWeight: '800' }}>{badge}</Text></View>}
        <Text style={{ color: '#fff', fontSize: 30, marginTop: -3 }}>›</Text>
      </TouchableOpacity>
    </FadeUp>
  );
  return (
    <View style={{ flex: 1 }}>
      <Header title="Reverse Game" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 20 }}>
        <View style={{ alignItems: 'center', marginVertical: 14 }}>
          <Bob amount={6} duration={1200}><Text style={{ fontSize: 76 }}>🔁</Text></Bob>
          <FadeUp delay={150} dy={10}><Text style={[s.sub, { textAlign: 'center', marginTop: 8, lineHeight: 21 }]}>Say a word, hear it backwards, copy the sound — and let the group guess!</Text></FadeUp>
        </View>
        {card(100, '🎙', 'Play', 'Pick categories and a difficulty', '#2f8f83', onPlay, 0)}
        {card(200, '📼', 'Recording library', 'Play, reverse and share your clips', '#3a6fd8', onLibrary, count)}
        {card(300, '🎚️', 'Settings', 'Pitch, volume and loop playback', '#6a4fd6', onSettings, 0)}
      </ScrollView>
    </View>
  );
}

// ----- difficulty page
function RevLevel({ cats, level, onLevel, onBack, onStart }) {
  const chosen = REVERSE_CATEGORIES.filter((c) => cats[c.id]);
  const count = (id) => chosen.reduce((a, c) => a + reverseWordsFor(c, id).length, 0);
  const samples = useMemo(() => {
    const o = {};
    REVERSE_LEVELS.forEach((l) => {
      const pool = chosen.flatMap((c) => reverseWordsFor(c, l.id).map((x) => x.w));
      o[l.id] = pool.length ? pool[Math.floor(Math.random() * pool.length)] : '';
    });
    return o;
  }, []);
  const names = chosen.map((c) => c.name);
  return (
    <View style={{ flex: 1 }}>
      <Header title="Choose Difficulty" onBack={onBack} />
      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <Text style={[s.sub, { textAlign: 'center', marginBottom: 12 }]} numberOfLines={2}>{names.slice(0, 3).join(', ')}{names.length > 3 ? ` +${names.length - 3} more` : ''}</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {REVERSE_LEVELS.map((l, i) => {
            const on = level === l.id;
            const n = count(l.id);
            return (
              <PopIn key={l.id} delay={i * 80} from={0.7} style={{ width: '47.5%' }}>
                <Bounce trigger={on} style={{ width: '100%' }}>
                  <TouchableOpacity activeOpacity={0.85} onPress={() => onLevel(l.id)} style={[s.card, { paddingVertical: 18, paddingHorizontal: 10 }, on && s.cardOn]}>
                    <Text style={{ fontSize: 44 }}>{l.emoji}</Text>
                    <Text style={[s.cardName, { fontSize: 18 }]}>{l.label}</Text>
                    <Text style={[s.sub, { fontSize: 12, textAlign: 'center' }]}>{l.note}</Text>
                    <Text style={{ color: '#6ee7a8', fontSize: 12, fontWeight: '700', marginTop: 6 }}>{n} words</Text>
                    {!!samples[l.id] && <Text style={{ color: '#d6d9f5', fontSize: 11, fontStyle: 'italic', marginTop: 2, textAlign: 'center' }} numberOfLines={1}>e.g. {samples[l.id]}</Text>}
                    {on && <PopIn from={0.1} style={s.badge}><Text style={{ color: '#fff', fontWeight: '800' }}>✓</Text></PopIn>}
                  </TouchableOpacity>
                </Bounce>
              </PopIn>
            );
          })}
        </View>
      </ScrollView>
      <View style={s.footer}><Btn title="Start ›" disabled={!count(level)} onPress={onStart} /></View>
    </View>
  );
}

// ----- recording library
function RevLibrary({ clips, settings, onSettings, onAdd, onRename, onRemove, onBack }) {
  const lab = useRef(null);
  const [playing, setPlaying] = useState('');
  const [busyId, setBusyId] = useState('');
  const [rename, setRename] = useState(null);
  const [showSet, setShowSet] = useState(false);
  const recCount = clips.filter((c) => c.kind === 'rec').length;
  const rec = useLabRecorder(lab, async (id) => {
    const w = await lab.current.exportWav(id, false);
    await onAdd([{ title: `Recording ${recCount + 1}`, kind: 'rec', dur: w.duration, b64: w.b64 }]);
  });
  useEffect(() => { if (lab.current) lab.current.live(settings); }, [settings]);
  useEffect(() => { if (rec.recording) setPlaying(''); }, [rec.recording]);
  useEffect(() => () => { try { if (lab.current) lab.current.stop(); } catch (e) {} }, []);
  useBack(() => { onBack(); return true; });

  const play = async (clip, reverse) => {
    const key = `${clip.id}:${reverse ? 1 : 0}`;
    if (playing === key) { lab.current.stop(); setPlaying(''); return; }
    setBusyId(clip.id);
    try {
      await lab.current.ensure(clip.id, revFileOf(clip).uri);
      setPlaying(key);
      lab.current.play(clip.id, reverse, settings);
    } catch (e) { Alert.alert('Could not play it', String((e && e.message) || e)); }
    setBusyId('');
  };
  const share = (clip) => Alert.alert(`Share "${clip.title}"`, 'Which version do you want to send?', [
    { text: 'Original', onPress: () => shareClip(lab.current, clip, false).catch((e) => Alert.alert('Could not share', String((e && e.message) || e))) },
    { text: 'Reversed', onPress: () => shareClip(lab.current, clip, true).catch((e) => Alert.alert('Could not share', String((e && e.message) || e))) },
    { text: 'Cancel', style: 'cancel' },
  ]);
  const del = (clip) => Alert.alert('Delete this clip?', `"${clip.title}" will be removed from this phone.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { if (playing.indexOf(clip.id) === 0) { lab.current.stop(); setPlaying(''); } onRemove(clip.id); } },
  ]);
  const kindLabel = { word: '🎯 Word', copy: '🦜 Copy', rec: '🎙 Recording' };
  const act = (label, color, on, onPress, disabled) => (
    <TouchableOpacity activeOpacity={0.8} disabled={disabled} onPress={onPress} style={{ flex: 1, backgroundColor: on ? color : '#262a4d', borderRadius: 12, paddingVertical: 10, alignItems: 'center', opacity: disabled ? 0.5 : 1, borderWidth: 1, borderColor: color }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{label}</Text>
    </TouchableOpacity>
  );
  return (
    <View style={{ flex: 1 }}>
      <Header title="Recording Library" onBack={onBack} right={<TouchableOpacity onPress={() => setShowSet(true)} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}><Text style={{ fontSize: 22 }}>⚙️</Text></TouchableOpacity>} />
      {clips.length === 0 ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 }}>
          <Bob amount={6}><Text style={{ fontSize: 70 }}>📼</Text></Bob>
          <Text style={[s.title, { marginTop: 12 }]}>No recordings yet</Text>
          <Text style={[s.sub, { textAlign: 'center', marginTop: 6, lineHeight: 21 }]}>Record a clip below, or tap "Save to recording library" at the end of a Reverse round.</Text>
        </View>
      ) : (
        <FlatList data={clips} keyExtractor={(c) => c.id} contentContainerStyle={{ padding: 14, paddingBottom: 8 }}
          renderItem={({ item: c, index }) => {
            const pf = playing === `${c.id}:0`;
            const pr = playing === `${c.id}:1`;
            return (
              <FadeUp delay={Math.min(index, 8) * 50} dy={16} style={{ alignItems: 'stretch' }}>
                <View style={{ backgroundColor: '#1e2140', borderRadius: 18, padding: 12, marginBottom: 10, borderWidth: 2, borderColor: pf || pr ? '#3ddc97' : 'transparent' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.rowText, { fontSize: 17 }]} numberOfLines={1}>{c.title}</Text>
                      <Text style={s.sub}>{kindLabel[c.kind] || '🎙 Recording'} · {fmtDur(c.dur)} · {fmtAt(c.at)}</Text>
                    </View>
                    <Eq on={pf || pr} />
                    <TouchableOpacity onPress={() => setRename({ id: c.id, title: c.title })} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}><Text style={{ fontSize: 19 }}>✏️</Text></TouchableOpacity>
                    <TouchableOpacity onPress={() => del(c)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}><Text style={{ fontSize: 19 }}>🗑️</Text></TouchableOpacity>
                  </View>
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                    {act(pf ? '⏹ Stop' : '▶ Play', '#2f8f83', pf, () => play(c, false), busyId === c.id)}
                    {act(pr ? '⏹ Stop' : '⏪ Reverse', '#e0952b', pr, () => play(c, true), busyId === c.id)}
                    {act('📤 Share', '#3a6fd8', false, () => share(c), false)}
                  </View>
                </View>
              </FadeUp>
            );
          }} />
      )}
      <View style={[s.footer, { alignItems: 'center' }]}>
        <TouchableOpacity activeOpacity={0.85} disabled={rec.busy} onPress={() => rec.toggle('new', 15000)}
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, alignSelf: 'stretch', borderRadius: 16, paddingVertical: 14, backgroundColor: rec.recording ? '#d63a4a' : '#3a3f78', opacity: rec.busy ? 0.5 : 1 }}>
          <Text style={{ fontSize: 22 }}>{rec.recording ? '⏹' : '🎙'}</Text>
          <Text style={s.btnText}>{rec.busy ? 'Saving…' : rec.recording ? 'Recording… tap to stop and save' : 'Record a new clip'}</Text>
        </TouchableOpacity>
      </View>
      <Modal visible={!!rename} transparent animationType="fade" onRequestClose={() => setRename(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 24 }}>
          <View style={{ backgroundColor: '#1a1d38', borderRadius: 18, padding: 16 }}>
            <Text style={[s.title, { marginBottom: 10 }]}>Rename clip</Text>
            <TextInput value={rename ? rename.title : ''} onChangeText={(t) => setRename((r) => ({ ...r, title: t }))} autoFocus maxLength={40}
              style={{ backgroundColor: '#262a4d', color: '#fff', borderRadius: 12, padding: 12, fontSize: 16 }} placeholderTextColor="#7f83a8" placeholder="Clip name" />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
              <Btn title="Cancel" kind="ghost" sfx="deny" onPress={() => setRename(null)} style={{ flex: 1 }} />
              <Btn title="Save" onPress={() => { if (rename && rename.title.trim()) onRename(rename.id, rename.title.trim()); setRename(null); }} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
      <SettingsModal visible={showSet} onClose={() => setShowSet(false)} set={settings} onChange={onSettings} />
      <AudioLab ref={lab} onEnded={() => setPlaying('')} />
    </View>
  );
}

/* ---------- GUIDE: how to play each game ---------- */
// page fields: icon (emoji), title, body, bullets[], say (what the narrator says out loud), tip, roles (shows the live role cheat sheet)
const GUIDES = {
  werewolf: {
    title: 'Werewolf Game', tagline: 'Find the werewolves before they find you.', meta: '4+ players · 20–40 min · 1 narrator holds the phone', color: '#e0952b',
    pages: [
      { icon: '🐺', title: 'The big idea', body: 'Two secret teams share one village. The Townies must find and vote out every villain. The Villains (werewolves, vampires…) quietly eliminate the town at night. A few Neutral roles (Jester, Executioner) play for themselves.',
        bullets: ['Townies win when no villain is left', 'Villains win when they equal or outnumber everyone else (Townies + Neutrals)', 'Neutral roles (Jester, Executioner) are neither Townie nor Villain — they win only by reaching their own goal, alongside whichever team wins'],
        tip: 'Works best with 6 or more players. One person holds the phone and acts as the narrator.' },
      { icon: '👥', title: 'Gather your players', body: 'Add everyone once and they are saved for next time.',
        bullets: ['Open Players Library and add each player (name + photo)', 'Tap Werewolf Game and tick who is playing (minimum 4)', 'Press Next'],
        tip: 'Pictures make the pass-the-phone moments much more fun.' },
      { icon: '🎭', title: 'Choose the roles', body: 'Decide which roles are in the village.',
        bullets: ['The total number of roles must equal the number of players', 'You need at least 1 Townie and 1 Villain', 'Start from the suggested counts, then tweak with + and −', 'Want house rules? Create or edit roles in Available Roles'],
        tip: 'A good start: 1 werewolf for every 3–4 players, plus a Seer and a Doctor.' },
      { icon: '🤫', title: 'Secret role reveal', body: 'The phone goes around the circle, one player at a time.',
        bullets: ['The screen names the player who should take the phone', 'They tap Show my card, read their role, then hide it', 'Executioners also see their secret target'],
        say: 'Look only at your own card. No peeking, no reactions!' },
      { icon: '🌙', title: 'Night falls', body: 'The app tells you which role to wake up and what to ask.',
        bullets: ['Read the prompt, then tap the chosen player (or No one / skip)', 'Seer: the app shows the answer — show it silently', 'Dead or unavailable roles are still called, so nobody can tell who is gone (marked with 👻, nothing happens)', 'After the last role you get a private night summary'],
        say: 'Everybody, close your eyes. Werewolves, wake up…',
        tip: 'Retributionist in play? Remind dead players to keep sleeping.' },
      { icon: '☀️', title: 'Day breaks', body: 'Tap Turn to Day and announce what happened.',
        bullets: ['The discussion timer starts (Pause, +1 min, Reset)', 'A player silenced by the Police cannot talk today', 'If the Avenger died, he takes someone down before anything else'],
        say: 'Everybody, wake up! Last night…' },
      { icon: '⚖️', title: 'The vote', body: 'Voting takes two taps, so nobody is eliminated by accident.',
        bullets: ['Tap a player to select them', 'Press Vote out to confirm (Cancel to change your mind)', 'Select a dead player and press Bring back to fix a mistake', 'Long-press a player to read their role (narrator only)'],
        tip: 'Roles stay hidden unless you tap Show roles. If the Jester is voted out, the game goes on!' },
      { icon: '🏆', title: 'Winning', body: 'When a team wins, a victory screen appears.',
        bullets: ['Townies or Villains win by the rules on page 1', 'A voted-out Jester or an Executioner whose target was voted out wins alongside them', 'Tap Save ratings & play again — points only ever go up'] },
      { icon: '📖', title: 'Role cheat sheet', body: 'Every role in your game, straight from Available Roles.', roles: true },
      { icon: '💡', title: 'Narrator tips', body: 'Small things that make the game feel great.',
        bullets: ['Speak slowly in a calm voice and dim the lights', 'Angle the phone away from the players', 'Keep nights short — nobody likes closing their eyes for ages', 'Use the ghost steps every night so the dead stay secret', 'Invent your own roles for inside jokes'] },
    ],
  },
  impostor: {
    title: 'Impostor Game', tagline: 'Everyone knows the word… except the impostors.', meta: '3+ players · 5–10 min per round', color: '#b3303f',
    pages: [
      { icon: '🕵️', img: 'impostor', title: 'The big idea', body: 'Everyone gets the same secret word — except the impostors, who only get hints. Give clues without saying the word and unmask the fakes.',
        bullets: ['Legitimate players know the word', 'Impostors do not, but they get a few hints', 'Legitimate players want to find the impostors, impostors want to blend in'] },
      { icon: '⚙️', title: 'Set up a round', body: 'Four quick screens.',
        bullets: ['Tick the players (minimum 3)', 'Pick one or more categories — or add your own words with 3 hints each', 'Choose how many impostors (even everyone!)', 'Set hints per impostor (3 by default, random every round), the timer, and whether impostors see the category or know each other'],
        tip: 'The same word is never repeated in one session.' },
      { icon: '🎴', img: 'genuine', title: 'Hand out the cards', body: 'Pass the phone around the circle.',
        bullets: ['Legitimate players see the secret word and its category', 'Impostors see IMPOSTOR and a few random hints', 'Hide your card before passing the phone on'],
        say: 'Look at your own card only — and keep a poker face.' },
      { icon: '🗣️', title: 'Give your clues', body: 'The app picks who starts and the direction: clockwise or counterclockwise.',
        bullets: ['Each player gives ONE clue about the word', 'Never say the word itself', 'Not too obvious (the impostor learns it), not too vague (you look suspicious)', 'The timer counts down — use Pause or +1 min if needed'],
        say: 'My clue is… “furry”.' },
      { icon: '🗳️', title: 'Vote and reveal', body: 'When the time is up, decide together.',
        bullets: ['Everyone points at the player they suspect at the same time', 'Tap Reveal the impostors to see the word and who was who', 'Tap Play again for a new word — same players, new secret'],
        tip: 'House rule: an unmasked impostor who guesses the word steals the win.' },
      { icon: '💡', title: 'Pro tips', body: 'Play it like a detective.',
        bullets: ['Impostor? Echo earlier clues and use your hints', 'Legitimate? Be specific enough to prove you know it', 'Watch who hesitates or copies the previous clue', 'Make everyone an impostor for pure chaos'] },
    ],
  },
  reverse: {
    title: 'Reverse Game', tagline: 'Speak backwards. Guess the word.', meta: '2+ players · needs the microphone', color: '#2f8f83',
    pages: [
      { icon: '🔁', title: 'The big idea', body: 'One player says a secret word. The phone plays it backwards. The player copies the strange sounds, and the phone flips the copy around — can the group guess the original word?',
        bullets: ['One speaker, everyone else guesses', 'Works with 2 players or a whole room'],
        tip: 'The first time, allow microphone access when your phone asks.' },
      { icon: '🏷️', title: 'Pick categories and difficulty', body: 'Tap Reverse Game, then Play. Choose one or more categories (singers, actors, movies, food, games, brands, cartoons and more), then pick a difficulty on the next page: Easy (1–2 syllables), Medium (3–4), Hard (5–8) or Mixed. A random, popular word is chosen for you.' },
      { icon: '🎙️', title: 'Step 1 · Say the word', body: 'Only the speaker looks at the screen.',
        bullets: ['Tap to show the word', 'Tap the microphone, say the word clearly, tap again to stop (it stops by itself after 7 seconds)', 'Not happy? Tap the microphone and record again'],
        tip: 'Everyone else: look away and cover your ears!' },
      { icon: '⏪', title: 'Step 2 · Listen backwards', body: 'The phone plays your recording in reverse.',
        bullets: ['Play it as many times as you like', 'Don’t think about letters — memorise the sounds, the rhythm and the melody'] },
      { icon: '🦜', title: 'Step 3 · Copy it', body: 'Record yourself imitating the backwards sound as closely as you can.',
        bullets: ['You can replay the backwards sound before recording', 'Sound silly on purpose — it works better!'] },
      { icon: '🎧', title: 'Step 4 · Guess!', body: 'Your copy is played backwards again, which should sound like the real word.',
        bullets: ['The group listens (play it again as often as needed)', 'Shout out your guesses', 'Tap Reveal the word, then compare the original and the backwards versions'] },
      { icon: '📼', title: 'Recording library and settings', body: 'Keep your best clips and tune how they sound.',
        bullets: ['At the end of a round tap "Save to recording library"', 'In the library you can play, reverse, rename, delete and share any clip (as a .wav file)', 'Record a brand new clip any time with "Record a new clip"', 'Settings: pitch, volume and loop playback. They also work from the ⚙️ button during a round'],
        tip: 'Share the reversed version in a chat and let your friends guess the word!' },
      { icon: '💡', title: 'Tips & house rules', body: 'Get the best results.',
        bullets: ['Play in a quiet room and hold the phone close to your mouth', 'Turn the volume up for the group', 'Scoring idea: 3 points if guessed after the first play, 2 after the second, 1 after that', 'Take turns being the speaker'] },
    ],
  },
};

function Guide({ roles, onBack }) {
  const { width } = useWindowDimensions();
  const [gameKey, setGameKey] = useState(null);
  const [idx, setIdx] = useState(0);
  const list = useRef(null);
  const g = gameKey ? GUIDES[gameKey] : null;
  const werewolf = (roles || []).find((r) => r.id === 'werewolf') || DEFAULT_ROLES.find((r) => r.id === 'werewolf');

  const goTo = (i) => { setIdx(i); if (list.current) list.current.scrollToIndex({ index: i, animated: true }); };
  const open = (k) => { setIdx(0); setGameKey(k); };

  if (!g) {
    return (
      <View style={{ flex: 1 }}>
        <Header title="Guide" onBack={onBack} />
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <Text style={[s.sub, { textAlign: 'center', marginBottom: 14 }]}>Which game do you want to learn?</Text>
          {Object.keys(GUIDES).map((k, n) => {
            const x = GUIDES[k];
            return (
              <FadeUp key={k} delay={n * 120} dy={24}>
                <TouchableOpacity activeOpacity={0.85} onPress={() => open(k)} style={[s.row, { padding: 14, borderColor: x.color, borderWidth: 2 }]}>
                  <View style={{ width: 68, height: 68, alignItems: 'center', justifyContent: 'center' }}>
                    {k === 'werewolf' && <RoleAvatar role={werewolf} size={64} />}
                    {k === 'impostor' && <ImpImg kind="impostor" size={64} />}
                    {k === 'reverse' && <View style={{ width: 64, height: 64, borderRadius: 14, backgroundColor: x.color, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 34 }}>🔁</Text></View>}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.title, { fontSize: 20 }]}>{x.title}</Text>
                    <Text style={s.sub}>{x.tagline}</Text>
                    <Text style={[s.sub, { color: x.color, marginTop: 2 }]}>{x.meta}</Text>
                  </View>
                  <Text style={{ color: '#fff', fontSize: 26 }}>›</Text>
                </TouchableOpacity>
              </FadeUp>
            );
          })}
        </ScrollView>
      </View>
    );
  }

  const total = g.pages.length;
  const renderPage = ({ item, index }) => (
    <View style={{ width }}>
      <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: 30, alignItems: 'center' }}>
        <View style={{ width: 96, height: 96, alignItems: 'center', justifyContent: 'center', marginBottom: 6 }}>
          <Bob>
            {item.img ? <ImpImg kind={item.img} size={90} />
              : <View style={{ width: 90, height: 90, borderRadius: 45, backgroundColor: g.color, alignItems: 'center', justifyContent: 'center' }}><Text style={{ fontSize: 44 }}>{item.icon}</Text></View>}
          </Bob>
        </View>
        <Text style={[s.sub, { color: g.color, fontWeight: '800', letterSpacing: 1 }]}>{index + 1} / {total}</Text>
        <Text style={[s.title, { fontSize: 26, textAlign: 'center', marginVertical: 6 }]}>{item.title}</Text>
        {!!item.body && <Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', lineHeight: 22, marginBottom: 12 }]}>{item.body}</Text>}
        {!!item.say && (
          <View style={{ alignSelf: 'stretch', backgroundColor: '#2b2250', borderRadius: 16, padding: 14, marginBottom: 12, borderLeftWidth: 4, borderLeftColor: g.color }}>
            <Text style={[s.sub, { marginBottom: 2 }]}>🎙️ Narrator says</Text>
            <Text style={[s.rowText, { fontStyle: 'italic', fontWeight: '400' }]}>“{item.say}”</Text>
          </View>
        )}
        {(item.bullets || []).map((b, i) => (
          <View key={i} style={{ flexDirection: 'row', alignSelf: 'stretch', alignItems: 'flex-start', gap: 10, backgroundColor: 'rgba(255,255,255,0.06)', borderRadius: 14, padding: 12, marginBottom: 8 }}>
            <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: g.color, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '800' }}>{i + 1}</Text>
            </View>
            <Text style={[s.rowText, { flex: 1, fontWeight: '400', lineHeight: 21 }]}>{b}</Text>
          </View>
        ))}
        {!!item.roles && ['Townie', 'Villain', 'Neutral'].map((team) => (
          <View key={team} style={{ alignSelf: 'stretch' }}>
            <Text style={[s.label, { marginTop: 8 }]}>{team === 'Townie' ? 'Townies' : team === 'Villain' ? 'Villains' : 'Neutrals'}</Text>
            {(roles || []).filter((r) => r.team === team).map((r) => (
              <View key={r.id} style={[s.row, { alignItems: 'flex-start' }]}>
                <RoleAvatar role={r} size={44} />
                <View style={{ flex: 1 }}>
                  <Text style={s.rowText}>{r.name}</Text>
                  <Text style={[s.sub, { lineHeight: 18 }]}>{r.desc || 'No description.'}</Text>
                </View>
              </View>
            ))}
          </View>
        ))}
        {!!item.tip && (
          <View style={{ alignSelf: 'stretch', backgroundColor: '#3a3320', borderRadius: 14, padding: 12, marginTop: 4, borderWidth: 1, borderColor: '#ffcf70' }}>
            <Text style={[s.rowText, { fontWeight: '400', color: '#ffe9a8' }]}>💡 {item.tip}</Text>
          </View>
        )}
      </ScrollView>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <Header title={g.title} onBack={() => setGameKey(null)} />
      <FlatList
        ref={list} horizontal pagingEnabled showsHorizontalScrollIndicator={false}
        data={g.pages} keyExtractor={(p, i) => `${gameKey}-${i}`} renderItem={renderPage}
        getItemLayout={(d, i) => ({ length: width, offset: width * i, index: i })}
        onMomentumScrollEnd={(e) => setIdx(Math.round(e.nativeEvent.contentOffset.x / width))}
      />
      <View style={s.footer}>
        <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6, marginBottom: 10 }}>
          {g.pages.map((p, i) => (
            <TouchableOpacity key={i} onPress={() => goTo(i)} hitSlop={{ top: 8, bottom: 8, left: 3, right: 3 }}>
              <View style={{ width: i === idx ? 22 : 8, height: 8, borderRadius: 4, backgroundColor: i === idx ? g.color : 'rgba(255,255,255,0.3)' }} />
            </TouchableOpacity>
          ))}
        </View>
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Btn title="‹ Back" kind="ghost" sfx="deny" disabled={idx === 0} onPress={() => goTo(Math.max(0, idx - 1))} style={{ flex: 1 }} />
          {idx < total - 1
            ? <Btn title="Next ›" onPress={() => goTo(idx + 1)} style={{ flex: 2, backgroundColor: g.color }} />
            : <Btn title="Done" onPress={() => setGameKey(null)} style={{ flex: 2, backgroundColor: g.color }} />}
        </View>
      </View>
    </View>
  );
}

/* ---------- game (moderator) ---------- */
function Game({ game, setGame, roles, snap, registerSnap, onPersist, onExit, onRematch, onAward }) {
  useBack(() => { Alert.alert('End game?', 'Return to the main menu?', [{ text: 'Cancel', style: 'cancel' }, { text: 'End', style: 'destructive', onPress: onExit }]); return true; });
  useKeepAwake();
  const sn = snap || {};   // saved state when the app was restored after the phone slept / the app was closed
  const villagerRole = (roles || []).find((r) => r.id === 'villager') || DEFAULT_ROLES[0];
  const [phase, setPhase] = useState(sn.phase || 'night');
  const [day, setDay] = useState(sn.day || 1);
  const [steps, setSteps] = useState(() => sn.steps || buildNightSteps(game.assignments, 1));
  const [stepIdx, setStepIdx] = useState(sn.stepIdx || 0);
  const [actions, setActions] = useState(sn.actions || {});      // roleId -> [playerId] | ['none'] | ['self']
  const [showHolders, setShowHolders] = useState(false);
  const [lastNight, setLastNight] = useState(sn.lastNight || '');
  const [voteMsg, setVoteMsg] = useState(sn.voteMsg || '');
  const [sel, setSel] = useState(sn.sel || null);            // player selected in the day, waiting for the moderator to confirm the vote
  const [discussMins, setDiscussMins] = useState(sn.discussMins || 5);
  const [left, setLeft] = useState(sn.left || 0);
  const [running, setRunning] = useState(false);
  const [reveal, setReveal] = useState(!!sn.reveal);     // roles hidden by default
  const [info, setInfo] = useState(null);
  const [dismissed, setDismissed] = useState(sn.dismissed || null);
  const [silenced, setSilenced] = useState(() => (Array.isArray(sn.silenced) ? sn.silenced : sn.silenced ? [{ id: sn.silenced, by: 'police' }] : []));   // players silenced (Police) or kidnapped (Wendigo) for the day: [{ id, by }]
  const [revenge, setRevenge] = useState(sn.revenge || []);       // Avengers (player ids) who must pick someone to take down
  const [revSel, setRevSel] = useState(null);
  const { cols, gap, cardW } = useGrid();
  const night = phase === 'night';

  // keep the latest state available for saving (phone sleep / app restart) without re-saving every timer tick
  const latest = { phase, day, steps, stepIdx, actions, lastNight, voteMsg, sel, discussMins, left, reveal, dismissed, silenced, revenge };
  useEffect(() => { registerSnap(() => latest); });
  useEffect(() => () => registerSnap(null), []);
  useEffect(() => { onPersist(); }, [phase, day, steps, stepIdx, actions, lastNight, voteMsg, sel, discussMins, reveal, dismissed, silenced, revenge, game]);

  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => {
      setLeft((l) => {
        if (l <= 1) { setRunning(false); return 0; }
        return l - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [running]);

  // big "Night 2" / "Day 3" banner whenever the phase changes
  const banner = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    banner.setValue(0);
    Animated.sequence([
      Animated.timing(banner, { toValue: 1, duration: 350, useNativeDriver: true }),
      Animated.delay(900),
      Animated.timing(banner, { toValue: 0, duration: 450, useNativeDriver: true }),
    ]).start();
  }, [phase, day]);
  // leaving the game goes back to the main theme
  useEffect(() => () => Sound.setTrack('main'), []);

  const find = (pid) => game.assignments.find((a) => a.player.id === pid);
  const aliveList = game.assignments.filter((a) => a.alive);
  const inSteps = night && stepIdx < steps.length;

  // Everything that happens tonight (computed once per set of choices so random results stay stable)
  const res = useMemo(
    () => (night && stepIdx >= steps.length ? resolveNight(game.assignments, steps, actions, villagerRole) : null),
    [night, stepIdx, steps, actions, game.assignments, villagerRole],
  );

  const needsRevenge = (a) => !!a && a.role.onDeathKill && (a.used || 0) < (a.role.uses || 1);

  const toDay = () => {
    const r = res;
    setGame({ assignments: r.assignments });
    const nm = (ids) => ids.map((id) => find(id).player.name).join(', ');
    let msg = r.deaths.length ? `${nm(r.deaths)} ${r.deaths.length > 1 ? 'were' : 'was'} eliminated during the night.` : 'Nobody died last night.';
    if (r.revived.length) msg += ` ${nm(r.revived)} returned from the dead!`;
    if (r.deaths.length) Sound.play('killed');   // killed.wav only for night kills, never for day votes
    setLastNight(msg);
    setVoteMsg('');
    setSel(null);
    // an Avenger who died tonight picks someone to take down before anything else happens
    setRevenge(r.deaths.map((id) => r.assignments.find((a) => a.player.id === id)).filter(needsRevenge).map((a) => a.player.id));
    setRevSel(null);
    const silList = [];
    [['police', 'police'], ['wendigo', 'wendigo']].forEach(([roleId, by]) => {
      const sStep = steps.find((st) => st.role.id === roleId && !st.ghost);
      const pick = sStep && actions[roleId] ? actions[roleId][0] : null;
      if (pick && pick !== 'none' && r.assignments.some((a) => a.player.id === pick && a.alive) && !silList.some((x) => x.id === pick)) silList.push({ id: pick, by });
    });
    setSilenced(silList);
    setPhase('day');
    setLeft(discussMins * 60);
    setRunning(true);
  };

  const toNight = () => {
    setPhase('night');
    setRunning(false);
    setDay(day + 1);
    setSilenced([]);
    setSel(null);
    setVoteMsg('');
    setSteps(buildNightSteps(game.assignments, day + 1));
    setStepIdx(0);
    setActions({});
    setShowHolders(false);
  };

  // Day: tap a player to SELECT them, then confirm with the button at the bottom (no killed sound for votes)
  const selA = sel ? find(sel) : null;
  const voteOut = () => {
    if (!selA) return;
    const pid = selA.player.id;
    let msg = `${selA.player.name} was voted out.`;
    setGame({
      assignments: game.assignments.map((a) => {
        if (a.player.id === pid) return { ...a, alive: false, votedOut: true };
        if (a.role.winOnTarget && a.alive && a.target === pid) return { ...a, won: true };
        return a;
      }),
    });
    setVoteMsg(msg);
    setSel(null);
    if (needsRevenge(selA)) { setRevenge([pid]); setRevSel(null); }   // voted-out Avenger takes someone down first
  };
  const bringBack = () => {
    if (!selA) return;
    const pid = selA.player.id;
    setGame({
      assignments: game.assignments.map((a) => {
        if (a.player.id === pid) return { ...a, alive: true, votedOut: false, doomed: false };
        if (a.role.winOnTarget && a.target === pid) return { ...a, won: false };
        return a;
      }),
    });
    setVoteMsg(`${selA.player.name} is back in the game.`);
    setSel(null);
  };

  // Avenger's revenge: the dead Avenger picks one player to kill, right away
  const doRevenge = () => {
    const av = find(revenge[0]);
    const A = game.assignments.map((a) => ({ ...a }));
    const byId = (id) => A.find((a) => a.player.id === id);
    const queue = revenge.slice(1);
    const me = byId(av.player.id);
    me.used = (me.used || 0) + 1;
    const t = revSel ? byId(revSel) : null;
    let msg = '';
    if (t && t.alive) {
      t.alive = false; t.votedOut = false;
      msg = `🗡️ ${me.player.name} took ${t.player.name} down with them.`;
      Sound.play('killed');
      A.forEach((a) => { if (a.alive && a.role.winOnTarget && !a.won && a.target === t.player.id) { a.role = villagerRole; msg += ` ⚔️ ${a.player.name} is now a Villager.`; } });
      if (needsRevenge(t)) queue.push(t.player.id);   // an Avenger killed by an Avenger gets a turn too
    }
    setGame({ assignments: A });
    setVoteMsg((v) => (v ? `${v} ${msg}` : msg));
    setRevenge(queue);
    setRevSel(null);
  };

  // Win check: Townies / Villains decide the game. Jester (voted out) and Executioner (target voted out) share the win.
  const villains = aliveList.filter((a) => a.role.team === 'Villain').length;
  const neutralsAlive = aliveList.filter((a) => a.role.team === 'Neutral').length;
  const towns = aliveList.length - villains - neutralsAlive;
  // Neutral players (Jester, Executioner…) belong to neither side: Townies win when no villain is left (and a Townie survives),
  // Villains win when they equal or outnumber everybody else (Townies + Neutrals).
  const baseKind = aliveList.length === 0 ? 'none' : villains === 0 ? (towns > 0 ? 'townie' : 'none') : villains >= towns + neutralsAlive ? 'villain' : null;
  const co = game.assignments.filter((a) => (a.role.winOnVote && a.votedOut && !a.alive) || (a.role.winOnTarget && a.won));
  const coNames = [...new Set(co.map((a) => a.role.name))];
  const winText = !baseKind ? null
    : baseKind === 'none' ? 'Nobody wins 🤝'
    : `${baseKind === 'townie' ? 'Townies win' : 'Villains win'}${coNames.length ? ` with ${coNames.join(' & ')}` : ''}! ${baseKind === 'townie' ? '🎉' : '🐺'}`;
  const winKey = baseKind ? `${baseKind}:${co.map((a) => a.player.id).sort().join(',')}` : null;
  const winner = winText;
  useEffect(() => { if (!winKey) setDismissed(null); }, [winKey]);
  const gameOver = !!winKey && dismissed !== winKey && revenge.length === 0;
  // night music / day music
  useEffect(() => { if (!gameOver) Sound.setTrack(night ? 'night' : 'day'); }, [night, gameOver]);

  const step = inSteps ? steps[stepIdx] : null;
  const rid = step ? step.role.id : null;
  const ghost = !!(step && step.ghost);            // nobody can really use this power (dead / used up / too early): call it anyway
  const selfOnly = !!(step && step.role.selfAction);
  // roles with canTargetSame === false (e.g. werewolf, hunter) cannot pick players holding the same role;
  // "picks a dead player" roles (Retributionist) choose among the dead; a ghost step shows everyone (the choice is ignored)
  const docUsed = !!(step && !ghost && step.role.selfOnce && step.holders.some((h) => (find(h.id) || {}).selfHealed));   // a Doctor who already healed themselves once
  const dousedNow = aliveList.filter((a) => a.doused);
  const targetList = step
    ? (ghost ? game.assignments
      : step.role.targetDead ? game.assignments.filter((a) => !a.alive)
      : aliveList.filter((a) => (step.role.canTargetSame !== false || (step.pack ? !PACK_IDS.includes(a.role.id) : a.role.id !== rid))
        && !(step.role.selfOnce && step.holders.some((h) => h.id === a.player.id && (find(h.id) || {}).selfHealed))   // Doctor: self-heal only once
        && !(step.role.canIgnite && a.doused)))                                                                       // Arsonist: already doused
    : [];
  const perHolder = !!(step && step.role.perHolder && !ghost);      // e.g. 2 active Hunters = 2 targets
  const need = step ? Math.max(1, Math.min(perHolder ? step.holders.length : (step.role.targets || 1), targetList.length)) : 1;
  const picks = step ? (actions[rid] || []) : [];
  const ready = ghost || picks.includes('none') || picks.includes('self') || picks.length === need;
  const toggle = (pid) => {
    let next;
    if (need === 1) next = [pid];
    else {
      const cur = picks.filter((x) => x !== 'none');
      next = cur.includes(pid) ? cur.filter((x) => x !== pid) : [...cur, pid].slice(-need);
    }
    setActions({ ...actions, [rid]: next });
  };
  const firstPick = picks.find((x) => x !== 'none' && x !== 'self');
  const seerTarget = step && !ghost && rid === 'seer' && firstPick ? find(firstPick) : null;
  const hexTarget = step && !ghost && rid === 'hexer' && firstPick ? find(firstPick) : null;
  const usesLeft = step && !ghost && step.role.uses > 0 ? Math.max(0, ...step.holders.map((h) => step.role.uses - ((find(h.id) || {}).used || 0))) : null;
  const goStep = (d) => { setStepIdx(stepIdx + d); setShowHolders(false); };

  const bg = night ? '#0d1030' : '#3a2f12';

  // ---------- Avenger's revenge (comes before everything else, even the game-over screen) ----------
  if (revenge.length > 0 && find(revenge[0])) {
    const av = find(revenge[0]);
    const rlist = game.assignments.filter((a) => a.alive && a.player.id !== av.player.id && (av.role.canTargetSame !== false || a.role.id !== av.role.id));
    return (
      <View style={{ flex: 1, backgroundColor: '#2a0f16' }}>
        <Header title="🗡️ Avenger's revenge" onBack={() => {}} />
        <ScrollView contentContainerStyle={{ padding: 16 }}>
          <View style={{ alignItems: 'center', marginBottom: 12 }}>
            <PopIn from={0.2}><RoleAvatar role={av.role} size={90} /></PopIn>
            <Text style={[s.title, { marginTop: 8, textAlign: 'center' }]}>{av.player.name} is out!</Text>
            <Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', marginTop: 8 }]}>
              Before anything else, the {av.role.name} chooses one player to take down.
            </Text>
          </View>
          {rlist.length === 0 && <Text style={[s.sub, { textAlign: 'center' }]}>Nobody can be chosen.</Text>}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, marginBottom: gap }}>
            {rlist.map((a, idx) => {
              const on = revSel === a.player.id;
              return (
                <PopIn key={a.player.id} delay={idx * 45} from={0.6} style={{ width: cardW }}>
                  <TouchableOpacity activeOpacity={0.85} style={[s.card, { width: '100%' }, on && s.cardOn]} onPress={() => setRevSel(a.player.id)}>
                    <View>
                      <Avatar uri={a.player.photo} fallback={a.player.name[0]?.toUpperCase()} size={Math.min(72, cardW - 40)} />
                      {on && <PopIn from={0.1} style={s.badge}><Text style={{ fontSize: 13 }}>🎯</Text></PopIn>}
                    </View>
                    <Text style={s.cardName} numberOfLines={1}>{a.player.name}</Text>
                  </TouchableOpacity>
                </PopIn>
              );
            })}
          </View>
        </ScrollView>
        <View style={s.footer}>
          {rlist.length === 0
            ? <Btn title="Continue" onPress={doRevenge} />
            : <Btn title={revSel ? `🗡️ Take down ${find(revSel).player.name}` : 'Choose a player'} kind="danger" sfx="none" disabled={!revSel} onPress={doRevenge} />}
        </View>
      </View>
    );
  }

  if (gameOver) {
    return <GameOver winner={winner} winKind={baseKind} assignments={game.assignments} onKeep={() => setDismissed(winKey)} onAward={onAward} onRematch={onRematch} onExit={onExit} />;
  }

  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
      <Header title={night ? `🌙 Night ${day}` : `☀️ Day ${day}`}
        onBack={() => Alert.alert('End game?', 'Return to the main menu?', [{ text: 'Cancel', style: 'cancel' }, { text: 'End', style: 'destructive', onPress: onExit }])} />

      {winner && <Text style={{ color: '#ffd66b', textAlign: 'center', fontSize: 20, fontWeight: '800', marginBottom: 6 }}>{winner}</Text>}

      {/* ---------- NIGHT: one role at a time ---------- */}
      {inSteps && (
        <>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <Text style={s.sub}>Step {stepIdx + 1} of {steps.length}</Text>
              <PopIn key={rid} from={0.2}><RoleAvatar role={step.role} size={84} /></PopIn>
              <Text style={[s.title, { marginTop: 6 }]}>{step.role.name}</Text>
              <Text style={[s.rowText, { fontWeight: '400', textAlign: 'center', marginTop: 8 }]}>
                “{step.role.nightPrompt || `${step.role.name}, wake up. Who do you choose?`}”
              </Text>
              {usesLeft != null && <Text style={[s.sub, { marginTop: 6 }]}>Uses left: {usesLeft}</Text>}
              <TouchableOpacity onPress={() => setShowHolders(!showHolders)} style={{ marginTop: 8 }}>
                <Text style={s.link}>{showHolders ? `Playing: ${step.all.map((p) => (find(p.id).alive ? p.name : `${p.name} (dead)`)).join(', ')}` : 'Show who has this role'}</Text>
              </TouchableOpacity>
            </View>

            {ghost && (
              <View style={[s.row, { backgroundColor: '#3a3320', borderColor: '#ffcf70' }]}>
                <Text style={[s.rowText, { flex: 1, fontWeight: '400' }]}>
                  👻 Nobody can use this power right now (dead, voted out or unavailable). Call it out anyway so nobody can tell — whatever is chosen has no effect.
                </Text>
              </View>
            )}
            {step.role.targetDead && (
              <View style={[s.row, { backgroundColor: '#262a4d' }]}>
                <Text style={[s.rowText, { flex: 1, fontWeight: '400' }]}>{rid === 'medium' ? '🕯️ After the choice, quietly wake that dead player so they can whisper a message to the Medium. The other dead players keep sleeping.' : '🤫 Reminder: dead players should still sleep (eyes closed).'}</Text>
              </View>
            )}
            {docUsed && (
              <View style={[s.row, { backgroundColor: '#262a4d' }]}>
                <Text style={[s.rowText, { flex: 1, fontWeight: '400' }]}>🩺 The Doctor already used their one self-heal, so they can't be chosen again.</Text>
              </View>
            )}
            {step.role.canIgnite && !ghost && (
              <View style={[s.row, { backgroundColor: '#4a2410' }]}>
                <Text style={[s.rowText, { flex: 1, fontWeight: '400' }]}>🛢️ Doused now: {dousedNow.length ? dousedNow.map((a) => a.player.name).join(', ') : 'nobody'}</Text>
              </View>
            )}

            {selfOnly ? (
              <>
                <TouchableOpacity style={[s.row, picks.includes('self') && s.rowOn]} onPress={() => setActions({ ...actions, [rid]: ['self'] })}>
                  <Text style={[s.rowText, { flex: 1 }]}>🛡️ Go on alert tonight</Text>
                  {picks.includes('self') && <Text style={{ fontSize: 22 }}>🎯</Text>}
                </TouchableOpacity>
                <TouchableOpacity style={[s.row, picks.includes('none') && s.rowOn]} onPress={() => setActions({ ...actions, [rid]: ['none'] })}>
                  <Text style={[s.rowText, { flex: 1 }]}>🏠 Stay home (keep the power)</Text>
                  {picks.includes('none') && <Text style={{ fontSize: 22 }}>🎯</Text>}
                </TouchableOpacity>
              </>
            ) : (
              <>
                <Text style={[s.label, { marginLeft: 4 }]}>
                  {step.role.targetDead && !ghost ? 'Choose a dead player' : perHolder && need > 1 ? `Choose ${need} players — one target for each ${step.role.name} (${picks.filter((x) => x !== 'none').length}/${need})`
                    : need > 1 ? `Choose ${need} players (${picks.filter((x) => x !== 'none').length}/${need})` : 'Chosen player'}
                </Text>
                {perHolder && need > 1 && step.holders.map((h, i) => (
                  <Text key={h.id} style={[s.sub, { marginLeft: 4 }]}>{h.name} → {picks[i] && picks[i] !== 'none' ? find(picks[i]).player.name : '…'}</Text>
                ))}
                {step.role.canTargetSame === false && !step.role.targetDead && !ghost && <Text style={[s.sub, { marginLeft: 4, marginBottom: 6 }]}>Players with the same role can't be chosen.</Text>}
                {targetList.length === 0 && <Text style={[s.sub, { marginLeft: 4, marginBottom: 6 }]}>Nobody can be chosen.</Text>}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap, marginBottom: gap }}>
                  {targetList.map((a, idx) => {
                    const on = picks.includes(a.player.id);
                    return (
                      <PopIn key={rid + a.player.id} delay={idx * 45} from={0.6} style={{ width: cardW }}>
                        <TouchableOpacity activeOpacity={0.85} style={[s.card, { width: '100%' }, on && s.cardOn, ghost && !a.alive && { opacity: 0.5 }]} onPress={() => toggle(a.player.id)}>
                          <View>
                            <Avatar uri={a.player.photo} fallback={a.player.name[0]?.toUpperCase()} size={Math.min(72, cardW - 40)} />
                            {on && <PopIn from={0.1} style={s.badge}><Text style={{ fontSize: 13 }}>🎯</Text></PopIn>}
                          </View>
                          <Text style={s.cardName} numberOfLines={1}>{a.player.name}</Text>
                        </TouchableOpacity>
                      </PopIn>
                    );
                  })}
                </View>
                {step.role.canIgnite && !ghost && (
                  <TouchableOpacity style={[s.row, picks.includes('self') && s.rowOn, dousedNow.length === 0 && { opacity: 0.5 }]} disabled={dousedNow.length === 0} onPress={() => setActions({ ...actions, [rid]: ['self'] })}>
                    <Text style={[s.rowText, { flex: 1 }]}>🔥 Ignite — burn everyone doused</Text>
                    {picks.includes('self') && <Text style={{ fontSize: 22 }}>🎯</Text>}
                  </TouchableOpacity>
                )}
                <TouchableOpacity style={[s.row, picks.includes('none') && s.rowOn]} onPress={() => setActions({ ...actions, [rid]: ['none'] })}>
                  <Text style={[s.rowText, { flex: 1 }]}>No one / skip</Text>
                  {picks.includes('none') && <Text style={{ fontSize: 22 }}>🎯</Text>}
                </TouchableOpacity>
              </>
            )}

            {seerTarget && (
              <View style={[s.row, { justifyContent: 'center', backgroundColor: seenTeam(seerTarget.role) === 'Villain' ? '#5a1b25' : seenTeam(seerTarget.role) === 'Neutral' ? '#5a4a14' : '#1b4d38' }]}>
                <Text style={s.rowText}>
                  🔮 {seerTarget.player.name} is a {seenTeam(seerTarget.role) === 'Villain' ? 'VILLAIN 🐺' : seenTeam(seerTarget.role) === 'Neutral' ? 'NEUTRAL ⚖️ (not a villain)' : 'TOWNIE 🏘️'}
                </Text>
              </View>
            )}
            {hexTarget && (
              <View style={[s.row, { justifyContent: 'center', backgroundColor: hexTarget.role.id === 'vampire' ? '#3a1a4a' : '#262a4d' }]}>
                <Text style={s.rowText}>
                  🧪 {hexTarget.player.name} {hexTarget.role.id === 'vampire' ? 'is a Vampire — they become a Villager!' : 'is not a Vampire — nothing happens.'}
                </Text>
              </View>
            )}
          </ScrollView>
          <View style={[s.footer, { flexDirection: 'row', gap: 10 }]}>
            {stepIdx > 0 && <Btn title="‹ Back" kind="ghost" sfx="deny" onPress={() => goStep(-1)} style={{ flex: 1 }} />}
            <Btn title={stepIdx === steps.length - 1 ? 'Finish night' : 'Next role ›'} onPress={() => goStep(1)} disabled={!ready} style={{ flex: 2 }} />
          </View>
        </>
      )}

      {/* ---------- NIGHT: summary ---------- */}
      {night && !inSteps && res && (
        <>
          <ScrollView contentContainerStyle={{ padding: 16 }}>
            <View style={{ alignItems: 'center', marginBottom: 12 }}>
              <Text style={{ fontSize: 48 }}>🌙</Text>
              <Text style={s.title}>Night summary</Text>
              <Text style={s.sub}>Only you (the moderator) should see this.</Text>
            </View>
            {steps.length === 0 && <Text style={[s.sub, { textAlign: 'center' }]}>No roles with a night action are in this game.</Text>}
            {steps.map((st) => {
              const acts = actions[st.role.id] || [];
              const ids = acts.filter((x) => x !== 'none' && x !== 'self');
              const t = ids.length ? find(ids[0]) : null;
              const names = ids.map((id) => find(id).player.name).join(st.role.id === 'transporter' ? ' ↔ ' : ', ');
              const line = st.ghost ? '👻 dead / unavailable — no effect'
                : st.role.selfAction ? (acts.includes('self') ? '→ On alert' : '→ Stayed home')
                : st.role.canIgnite && acts.includes('self') ? '→ 🔥 Ignited the fire'
                : t ? `→ ${names}${st.role.id === 'seer' ? ` (${seenTeam(t.role)})` : ''}${st.role.id === 'police' ? ' (silenced tomorrow)' : ''}${st.role.id === 'wendigo' ? ' (kidnapped — can\'t talk tomorrow)' : ''}` : '→ No one';
              return (
                <View key={st.role.id} style={[s.row, st.ghost && { opacity: 0.6 }]}>
                  <RoleAvatar role={st.role} size={40} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.rowText}>{st.role.name}</Text>
                    <Text style={s.sub}>{line}</Text>
                  </View>
                </View>
              );
            })}
            {res.events.length === 0 && (
              <View style={[s.row, { backgroundColor: '#2b2250' }]}><Text style={[s.rowText, { flex: 1 }]}>Nobody will die tonight.</Text></View>
            )}
            {res.events.map((e, i) => (
              <View key={i} style={[s.row, { backgroundColor: e.kind === 'death' ? '#4a1d28' : '#2b2250' }]}>
                <Text style={[s.rowText, { flex: 1 }]}>{e.text}</Text>
              </View>
            ))}
            {res.events.length > 0 && res.deaths.length === 0 && (
              <View style={[s.row, { backgroundColor: '#2b2250' }]}><Text style={[s.rowText, { flex: 1 }]}>Nobody will die tonight.</Text></View>
            )}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, marginTop: 8 }}>
              <Text style={s.sub}>Discussion timer:</Text>
              <TouchableOpacity style={s.stepper} onPress={() => setDiscussMins(Math.max(1, discussMins - 1))}><Text style={s.stepText}>−</Text></TouchableOpacity>
              <Text style={s.rowText}>{discussMins} min</Text>
              <TouchableOpacity style={s.stepper} onPress={() => setDiscussMins(discussMins + 1)}><Text style={s.stepText}>＋</Text></TouchableOpacity>
            </View>
          </ScrollView>
          <View style={[s.footer, { flexDirection: 'row', gap: 10 }]}>
            {steps.length > 0 && <Btn title="‹ Back" kind="ghost" sfx="deny" onPress={() => goStep(-1)} style={{ flex: 1 }} />}
            <Btn title="☀️ Turn to Day" onPress={toDay} style={{ flex: 2 }} />
          </View>
        </>
      )}

      {/* ---------- DAY ---------- */}
      {!night && (
        <>
          <View style={{ alignItems: 'center', paddingVertical: 8 }}>
            {!!lastNight && <Text style={[s.rowText, { marginBottom: 6, textAlign: 'center', paddingHorizontal: 16 }]}>{lastNight}</Text>}
            {!!voteMsg && <Text style={[s.rowText, { marginBottom: 6, color: '#ffd66b', textAlign: 'center', paddingHorizontal: 16 }]}>{voteMsg}</Text>}
            {silenced.filter((x) => !!find(x.id)).map((x) => <Text key={x.id} style={[s.rowText, { marginBottom: 6, color: '#ffcf70', textAlign: 'center', paddingHorizontal: 16 }]}>🤐 {find(x.id).player.name} {x.by === 'wendigo' ? 'was kidnapped and' : 'is silenced and'} can't talk today.</Text>)}
            <Text style={{ fontSize: 56, color: '#fff', fontWeight: '800', fontVariant: ['tabular-nums'] }}>{mmss(left)}</Text>
            <Text style={s.sub}>{left === 0 ? "Time's up — vote!" : running ? 'Discussion time' : 'Paused'}</Text>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <Btn title={running ? 'Pause' : 'Resume'} kind="ghost" sfx="none" disabled={left === 0} onPress={() => setRunning(!running)} style={s.small} />
              <Btn title="+1 min" kind="ghost" sfx="none" onPress={() => setLeft(left + 60)} style={s.small} />
              <Btn title="Reset" kind="ghost" sfx="none" onPress={() => { setLeft(discussMins * 60); setRunning(false); }} style={s.small} />
            </View>
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 16 }}>
            <Text style={s.sub}>Alive {aliveList.length}</Text>
            <TouchableOpacity onPress={() => setReveal(!reveal)}><Text style={s.link}>{reveal ? 'Hide roles' : 'Show roles'}</Text></TouchableOpacity>
          </View>

          <FlatList
            key={cols} numColumns={cols} columnWrapperStyle={{ gap }}
            data={game.assignments} keyExtractor={(a) => a.player.id} contentContainerStyle={{ padding: 16 }}
            extraData={[reveal, silenced, sel]}
            renderItem={({ item }) => (
              <TouchableOpacity activeOpacity={0.85}
                style={[s.card, { width: cardW, marginBottom: gap }, !item.alive && { opacity: 0.4 }, sel === item.player.id && s.cardOn]}
                onPress={() => setSel(sel === item.player.id ? null : item.player.id)} onLongPress={() => setInfo(item)}>
                <View>
                  <Avatar uri={item.player.photo} fallback={item.player.name[0]?.toUpperCase()} size={Math.min(72, cardW - 40)} />
                  <Text style={s.stateBadge}>{item.alive ? '❤️' : '💀'}</Text>
                  {silenced.some((x) => x.id === item.player.id) && <Text style={[s.stateBadge, { bottom: undefined, top: -6, right: undefined, left: -10 }]}>🤐</Text>}
                  {sel === item.player.id && <PopIn from={0.1} style={s.badge}><Text style={{ fontSize: 13 }}>🎯</Text></PopIn>}
                </View>
                <Text style={[s.cardName, !item.alive && { textDecorationLine: 'line-through' }]} numberOfLines={1}>{item.player.name}</Text>
                {reveal && <Text style={s.sub} numberOfLines={1}>{item.role.name}</Text>}
                {reveal && <View style={{ alignSelf: 'center' }}><Tag team={item.role.team} /></View>}
                {reveal && !!item.target && !!find(item.target) && <Text style={[s.sub, { color: '#ffd66b', fontSize: 12 }]} numberOfLines={1}>🎯 {find(item.target).player.name}</Text>}
              </TouchableOpacity>
            )}
          />
          <Text style={[s.sub, { textAlign: 'center' }]}>Tap a player to select · Long-press = role info (moderator)</Text>
          <View style={[s.footer, { flexDirection: 'row', gap: 10 }]}>
            {selA ? (
              <>
                <Btn title="Cancel" kind="ghost" sfx="deny" onPress={() => setSel(null)} style={{ flex: 1 }} />
                {selA.alive
                  ? <Btn title={`⚖️ Vote out ${selA.player.name}`} kind="danger" sfx="none" onPress={voteOut} style={{ flex: 2 }} />
                  : <Btn title={`↩️ Bring back ${selA.player.name}`} sfx="none" onPress={bringBack} style={{ flex: 2 }} />}
              </>
            ) : <Btn title="🌙 Turn to Night" onPress={toNight} style={{ flex: 1 }} />}
          </View>
        </>
      )}

      <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, {
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: night ? 'rgba(5,6,25,0.88)' : 'rgba(58,40,6,0.88)', opacity: banner,
      }]}>
        <Animated.Text style={{ fontSize: 46, fontWeight: '800', color: '#fff', transform: [{ scale: banner.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1] }) }] }}>
          {night ? `🌙  Night ${day}` : `☀️  Day ${day}`}
        </Animated.Text>
      </Animated.View>

      <Modal visible={!!info} transparent animationType="fade" onRequestClose={() => setInfo(null)}>
        <View style={s.modalWrap}>
          <View style={s.modal}>
            {info && (<>
              <View style={{ alignItems: 'center' }}>
                <RoleAvatar role={info.role} size={90} />
                <Text style={[s.title, { marginTop: 8 }]}>{info.role.name}</Text>
                <View style={{ alignSelf: 'center' }}><Tag team={info.role.team} /></View>
              </View>
              <Text style={[s.rowText, { marginVertical: 14, fontWeight: '400' }]}>{info.role.desc || 'No description.'}</Text>
              {!!info.target && !!find(info.target) && (
                <Text style={[s.rowText, { color: '#ffd66b', marginBottom: 14 }]}>
                  🎯 Target: {find(info.target).player.name}{find(info.target).alive ? '' : ' (dead)'}
                </Text>
              )}
              <Btn title="Close" sfx="deny" onPress={() => setInfo(null)} />
            </>)}
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ---------- game over ---------- */
// Who gains rating: a team win rewards every player on that team (alive or dead). Co-winners — a Jester who was voted out,
// an Executioner whose target was voted out — also win and gain their role's ratingGain. They are not rewarded just for
// being on the winning team. Each player gains the ratingGain of their role.
const computeResult = (assignments, kind) => {
  const gains = {};
  if (kind === 'none' || !kind) return gains;
  assignments.forEach((a) => {
    let won = false;
    if (a.role.winOnVote) won = !!a.votedOut && !a.alive;
    else if (a.role.winOnTarget) won = !!a.won;
    else won = a.role.team !== 'Neutral' && a.role.team === (kind === 'townie' ? 'Townie' : 'Villain');   // Neutral roles only win through their own goal
    if (won) gains[a.player.id] = a.role.ratingGain ?? 10;
  });
  return gains;
};

function GameOver({ winner, winKind, assignments, onKeep, onAward, onRematch, onExit }) {
  const gains = computeResult(assignments, winKind);
  const anyGain = Object.keys(gains).length > 0;
  const bgColor = { townie: '#12351f', villain: '#3a1018', none: '#25262e' }[winKind];
  const icon = { townie: '🎉', villain: '🐺', none: '🤝' }[winKind];
  const burst = { townie: '🎉', villain: '🔥', none: '✨' }[winKind];
  // theme pauses, the win jingle plays (after the "killed" sound if someone just died), theme resumes on close
  useEffect(() => {
    Sound.pauseMusic();
    const which = winKind === 'villain' ? 'villain' : winKind === 'none' ? 'deny' : 'victory';
    const sinceKill = Date.now() - Sound.lastKilled;
    const wait = sinceKill < 6000 ? Math.max(700, 5300 - sinceKill) : 700;
    const t = setTimeout(() => Sound.play(which), wait);
    return () => { clearTimeout(t); Sound.stop('victory'); Sound.stop('villain'); Sound.playMusic(); };
  }, []);
  return (
    <View style={{ flex: 1, backgroundColor: bgColor }}>
      <ScrollView contentContainerStyle={{ padding: 20, alignItems: 'center' }}>
        <View style={{ marginTop: 10, height: 84, alignItems: 'center', justifyContent: 'center' }}>
          <Burst emoji={burst} count={10} radius={120} />
          <PopIn from={0.1}><Text style={{ fontSize: 64 }}>{icon}</Text></PopIn>
        </View>
        <FadeUp delay={300}><Text style={[s.title, { fontSize: 30, marginVertical: 6, textAlign: 'center' }]}>{winner}</Text></FadeUp>
        <Text style={[s.sub, { marginBottom: 16 }]}>Game over — here is who everyone was</Text>
        {assignments.map((a, idx) => (
          <FadeUp key={a.player.id} delay={500 + idx * 70} dy={16} style={{ width: '100%' }}>
            <View style={[s.row, { width: '100%' }, !a.alive && { opacity: 0.65 }, gains[a.player.id] != null && { borderColor: '#ffd66b' }]}>
              <Avatar uri={a.player.photo} fallback={a.player.name[0]?.toUpperCase()} />
              <View style={{ flex: 1 }}>
                <Text style={s.rowText}>{a.player.name}</Text>
                <Text style={s.sub}>{a.role.name}</Text>
                {gains[a.player.id] != null && (
                  <Text style={{ color: '#ffd66b', fontSize: 13, fontWeight: '700' }}>
                    🏆 +{gains[a.player.id]} ⭐  (total {(a.player.rating || 0) + gains[a.player.id]})
                  </Text>
                )}
              </View>
              <RoleAvatar role={a.role} size={36} />
              <Tag team={a.role.team} />
              <Text style={{ fontSize: 20 }}>{a.alive ? '❤️' : '💀'}</Text>
            </View>
          </FadeUp>
        ))}
        <Text style={[s.sub, { textAlign: 'center', marginTop: 6, marginBottom: 12 }]}>
          {anyGain ? 'Ratings are saved when you tap Play again or Main menu.' : 'No rating is awarded for this result.'}
        </Text>
        <Btn title={anyGain ? 'Save ratings & play again' : 'Play again (same players)'} onPress={() => { onAward(gains); onRematch(); }} style={s.wide} />
        <Btn title={anyGain ? 'Save ratings & main menu' : 'Main menu'} kind="ghost" sfx="deny" onPress={() => { onAward(gains); onExit(); }} style={s.wide} />
        <TouchableOpacity onPress={() => { Sound.play('deny'); onKeep(); }}><Text style={[s.link, { marginVertical: 8 }]}>Back to the game (don't save)</Text></TouchableOpacity>
      </ScrollView>
    </View>
  );
}

/* ---------- styles ---------- */
const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#14162b', paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight : 0 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 12 },
  title: { color: '#fff', fontSize: 20, fontWeight: '800' },
  sub: { color: '#a9acc9', fontSize: 14 },
  link: { color: '#8ab4ff', fontSize: 16, fontWeight: '600' },
  label: { color: '#a9acc9', fontSize: 13, marginTop: 8, marginBottom: 4 },
  btn: { backgroundColor: '#5b6cff', paddingVertical: 14, borderRadius: 12, alignItems: 'center', paddingHorizontal: 16 },
  btnGhost: { backgroundColor: '#262a4d' },
  btnDanger: { backgroundColor: '#8a2432' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
  wide: { width: '100%', marginBottom: 12 },
  small: { paddingVertical: 8, paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#1e2140', padding: 12, borderRadius: 14, marginBottom: 10, borderWidth: 2, borderColor: 'transparent' },
  rowOn: { borderColor: '#5b6cff' },
  rowText: { color: '#fff', fontSize: 17, fontWeight: '700' },
  tag: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, marginTop: 3 },
  footer: { padding: 16 },
  stepper: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#2d3160', alignItems: 'center', justifyContent: 'center' },
  stepText: { color: '#fff', fontSize: 20, fontWeight: '700' },
  modalWrap: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  modal: { backgroundColor: '#1a1d38', padding: 20, borderTopLeftRadius: 22, borderTopRightRadius: 22, maxHeight: '90%' },
  dot: { minWidth: 22, height: 22, borderRadius: 11, backgroundColor: '#d63a4a', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  input: { backgroundColor: '#262a4d', color: '#fff', borderRadius: 10, padding: 12, fontSize: 16, marginVertical: 8 },
  chip: { flex: 1, backgroundColor: '#262a4d', padding: 12, borderRadius: 10, alignItems: 'center' },
  chipTown: { backgroundColor: '#1f6b4a' },
  chipVill: { backgroundColor: '#7a1f2b' },
  chipNeut: { backgroundColor: '#8a6a14' },
  card: { backgroundColor: '#1e2140', borderRadius: 16, paddingVertical: 12, paddingHorizontal: 6, alignItems: 'center', borderWidth: 2, borderColor: 'transparent' },
  cardOn: { borderColor: '#5b6cff', backgroundColor: '#262a55' },
  cardName: { color: '#fff', fontWeight: '700', fontSize: 14, marginTop: 8, marginBottom: 2, textAlign: 'center' },
  badge: { position: 'absolute', top: -4, right: -8, width: 24, height: 24, borderRadius: 12, backgroundColor: '#2fbf84', alignItems: 'center', justifyContent: 'center' },
  miniStep: { width: 30, height: 30, borderRadius: 15, backgroundColor: '#2d3160', alignItems: 'center', justifyContent: 'center' },
  modalFooter: { paddingTop: 10, borderTopWidth: 1, borderTopColor: '#2d3160' },
  stateBadge: { position: 'absolute', bottom: -6, right: -10, fontSize: 18 },
  muteBtn: { position: 'absolute', zIndex: 5, right: 16, top: Platform.OS === 'ios' ? 56 : (RNStatusBar.currentHeight || 24) + 12, width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(12,8,24,0.6)', alignItems: 'center', justifyContent: 'center' },
  revealWrap: { alignItems: 'center', padding: 24, paddingTop: 16 },
  menuCard: { backgroundColor: 'rgba(12,8,24,0.72)', borderRadius: 20, padding: 16 },
  menuGhost: { backgroundColor: 'rgba(60,48,96,0.9)' },
});
