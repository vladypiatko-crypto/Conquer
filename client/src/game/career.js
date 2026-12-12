// Your commander's career: XP, ranks and medals, kept on this phone across every war.
const KEY = 'conquer.career';

export const RANKS = [
  ['RECRUIT', 0], ['CADET', 150], ['ENSIGN', 400], ['LIEUTENANT', 900], ['CAPTAIN', 1700],
  ['MAJOR', 2800], ['COMMANDER', 4200], ['COMMODORE', 6000], ['ADMIRAL', 8500],
  ['GRAND ADMIRAL', 12000], ['WARLORD', 17000], ['EMPEROR', 25000],
];

export const MEDALS = {
  firstblood: ['FIRST BLOOD', 'Conquer your first world'],
  conqueror: ['CONQUEROR', 'Conquer 50 worlds'],
  devourer: ['WORLD EATER', 'Conquer 300 worlds'],
  wall: ['IRON WALL', 'Hold off 25 attacks'],
  kingslayer: ['KINGSLAYER', 'Make an empire surrender'],
  diplomat: ['DIPLOMAT', 'Form an alliance'],
  dove: ['DOVE', 'Sign a peace treaty'],
  patron: ['PATRON', 'Send a gift'],
  traitor: ['BACKSTABBER', 'Betray an ally'],
  squad: ['SQUAD UP', 'Play with friends'],
  victor: ['VICTOR', 'Win a war'],
  blitz: ['BLITZKRIEG', 'Win a quick match'],
  together: ['BROTHERS IN ARMS', 'Win as an alliance'],
  giant: ['GIANT SLAYER', 'Win against Hard CPUs'],
  veteran: ['VETERAN', 'Finish 10 wars'],
};

function blank() {
  return { xp: 0, wins: 0, games: 0, conquests: 0, defended: 0, medals: {}, ended: [] };
}

export function loadCareer() {
  try {
    return { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return blank();
  }
}

function save(c) {
  try { localStorage.setItem(KEY, JSON.stringify(c)); } catch { /* storage full: career is optional */ }
}

export function rankOf(xp) {
  let i = 0;
  while (i + 1 < RANKS.length && xp >= RANKS[i + 1][1]) i++;
  const [name, at] = RANKS[i];
  const next = RANKS[i + 1];
  return { index: i, name, at, next: next ? next[1] : null, nextName: next ? next[0] : null,
    progress: next ? (xp - at) / (next[1] - at) : 1 };
}

// Applies a change and reports what it unlocked: { rankUp, medals: [...] }.
function apply(fn) {
  const c = loadCareer();
  const before = rankOf(c.xp).index;
  const had = new Set(Object.keys(c.medals));
  fn(c);
  if (c.conquests >= 1) c.medals.firstblood ||= Date.now();
  if (c.conquests >= 50) c.medals.conqueror ||= Date.now();
  if (c.conquests >= 300) c.medals.devourer ||= Date.now();
  if (c.defended >= 25) c.medals.wall ||= Date.now();
  if (c.games >= 10) c.medals.veteran ||= Date.now();
  save(c);
  const after = rankOf(c.xp);
  return {
    rankUp: after.index > before ? after.name : null,
    medals: Object.keys(c.medals).filter((m) => !had.has(m)),
    xp: c.xp,
  };
}

const medal = (c, id) => { c.medals[id] ||= Date.now(); };

// One game event, seen from the player's side. Returns unlocks, or null if it meant nothing.
export function careerEvent(ev, me) {
  let gain = 0;
  let fn = null;
  if (ev.type === 'battle' && ev.result === 'conquered' && ev.att === me) {
    gain = 20; fn = (c) => { c.conquests++; };
  } else if (ev.type === 'battle' && ev.def === me && ev.result !== 'conquered') {
    gain = 6; fn = (c) => { c.defended++; };
  } else if (ev.type === 'capitulated' && ev.by === me) {
    gain = 150; fn = (c) => medal(c, 'kingslayer');
  } else if (ev.type === 'alliance' && (ev.from === me || ev.to === me)) {
    gain = 40; fn = (c) => medal(c, 'diplomat');
  } else if (ev.type === 'peace' && (ev.from === me || ev.to === me)) {
    gain = 15; fn = (c) => medal(c, 'dove');
  } else if (ev.type === 'gift' && ev.from === me) {
    gain = 10; fn = (c) => medal(c, 'patron');
  } else if (ev.type === 'betrayal' && ev.owner === me) {
    gain = 5; fn = (c) => medal(c, 'traitor');
  } else if (ev.type === 'start' && ev.owner === me) {
    gain = 10; fn = () => {};
  }
  if (!fn) return null;
  return apply((c) => { c.xp += gain; fn(c); });
}

// A finished war. `key` keeps the same ending from paying out twice.
export function careerGameEnd({ key, win, team, kind, quick, hard, share }) {
  const c0 = loadCareer();
  if (c0.ended.includes(key)) return null;
  const gain = win ? 600 + (team > 1 ? 0 : 200) + (hard ? 300 : 0) : 120 + Math.round((share || 0) * 300);
  const r = apply((c) => {
    c.ended = [...c.ended, key].slice(-60);
    c.games++;
    c.xp += gain;
    if (kind === 'friends') medal(c, 'squad');
    if (win) {
      c.wins++;
      medal(c, 'victor');
      if (quick) medal(c, 'blitz');
      if (team > 1) medal(c, 'together');
      if (hard) medal(c, 'giant');
    }
  });
  return { ...r, gain };
}

export function joinedFriends() {
  return apply((c) => medal(c, 'squad'));
}
