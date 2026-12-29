// Character catalog: every player has a FACE (head), an OUTFIT and optional HEADGEAR (three layers drawn on top of each other:
// outfit first, then the face, then the headgear on top).
// - Your own artwork lives in assets/characters/heads and assets/characters/outfits (see assets/characters/README.md).
//   Faces live in assets/characters/faces, headgear in assets/characters/headgear.
//   Run `node scripts/build-characters.js` after adding or removing images; it rewrites characterAssets.js.
// - While no artwork has been added, the simple colour placeholders below are used, so the game works out of the box.
import { HEAD_ART, OUTFIT_ART, GEAR_ART } from './characterAssets';

// price 0 = everybody owns it from the start
const PLACE_HEADS = [
  { id: 'skin1', name: 'Light', price: 0, skin: '#f5d0b0', hair: '#5a3b22' },
  { id: 'skin2', name: 'Tan', price: 0, skin: '#e0a878', hair: '#2d1b10' },
  { id: 'skin3', name: 'Brown', price: 0, skin: '#a8683e', hair: '#1c120b' },
  { id: 'skin4', name: 'Deep', price: 0, skin: '#6e4228', hair: '#0f0a06' },
  { id: 'zombie', name: 'Zombie', price: 60, skin: '#8fc08a', hair: null },
  { id: 'robot', name: 'Robot', price: 120, skin: '#b9c2cf', hair: '#6b7280' },
  { id: 'alien', name: 'Alien', price: 150, skin: '#b79af0', hair: null },
  { id: 'gold', name: 'Golden', price: 300, skin: '#f4cf5a', hair: '#b3862a' },
];
const PLACE_OUTFITS = [
  { id: 'tee_blue', name: 'Blue tee', price: 0, color: '#3a6fd8', trim: '#8ab4ff' },
  { id: 'tee_red', name: 'Red tee', price: 0, color: '#c4414e', trim: '#ff9aa6' },
  { id: 'tee_green', name: 'Green tee', price: 0, color: '#2f9e6a', trim: '#8ee8bd' },
  { id: 'hoodie', name: 'Hoodie', price: 40, color: '#4b4f6b', trim: '#9aa0c8' },
  { id: 'suit', name: 'Suit', price: 80, color: '#23262f', trim: '#ffffff' },
  { id: 'dress', name: 'Dress', price: 80, color: '#b0489a', trim: '#f0a8e0' },
  { id: 'cloak', name: 'Dark cloak', price: 120, color: '#3b1f4f', trim: '#a56bd6' },
  { id: 'armor', name: 'Armor', price: 200, color: '#8a93a3', trim: '#e6ebf2' },
  { id: 'royal', name: 'Royal robe', price: 300, color: '#b3262e', trim: '#ffd66b' },
];

const NONE_GEAR = { id: 'none', name: 'None', price: 0 };
const PLACE_GEAR = [
  { id: 'cap', name: 'Cap', price: 20, kind: 'cap', color: '#c4414e' },
  { id: 'beanie', name: 'Beanie', price: 30, kind: 'cap', color: '#3a6fd8' },
  { id: 'crown', name: 'Crown', price: 200, kind: 'crown', color: '#f4cf5a' },
];
export const HEADS = HEAD_ART.length ? HEAD_ART : PLACE_HEADS;
export const OUTFITS = OUTFIT_ART.length ? OUTFIT_ART : PLACE_OUTFITS;
export const GEARS = [NONE_GEAR, ...(GEAR_ART.length ? GEAR_ART : (HEAD_ART.length || OUTFIT_ART.length ? [] : PLACE_GEAR))];
export const usingArt = HEAD_ART.length > 0 || OUTFIT_ART.length > 0 || GEAR_ART.length > 0;

const hash = (str) => { let h = 7; const s = String(str || ''); for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
const free = (list) => { const f = list.filter((x) => !x.price); return f.length ? f : list; };
export const findHead = (id) => HEADS.find((x) => x.id === id) || null;
export const findGear = (id) => GEARS.find((x) => x.id === id) || null;
export const findOutfit = (id) => OUTFITS.find((x) => x.id === id) || null;
// the look of a player: what they chose, or a free default picked from their id so nobody looks empty
export const lookOf = (av, uid) => {
  const h = hash(uid);
  const fh = free(HEADS); const fo = free(OUTFITS);
  const head = (av && findHead(av.h)) || fh[h % fh.length];
  const outfit = (av && findOutfit(av.o)) || fo[(h >>> 3) % fo.length];
  const gear = (av && findGear(av.g)) || NONE_GEAR;
  return { head, outfit, gear };
};
export const isOwned = (item, owned) => !item.price || !!(owned && owned[item.id]);
