// World model helpers shared by server, client and bots.
import { generateGalaxy } from './galaxy.js';
import { surface, yieldMult } from './surface.js';
import {
  PLANET_TYPES, UNITS, SHIP_TYPES, START, FACTION_COLORS, DIFFICULTY, VICTORY_SHARE,
  levelCurve, stationStats, defenseStats,
} from './rules.js';

export const WORLD_VERSION = 1;

export function createWorld({ name = 'Galaxy', seed = 1, size = 48, speed = 1, mode = 'solo', victory = VICTORY_SHARE } = {}) {
  const g = generateGalaxy({ seed, count: size });
  const world = {
    v: WORLD_VERSION,
    name,
    seed,
    speed,
    mode,
    time: 0,
    rng: seed >>> 0,
    nextId: 1,
    systems: g.systems,
    lanes: g.lanes,
    factions: [],
    fleets: [],
    events: [],
    eventSeq: 0,
    ended: null,
    victory,
    diplo: { alliances: [], peace: [], offers: [], hostile: {}, chat: [], seq: 0 },
  };
  for (const s of world.systems) {
    s.defHp = maxDefHp(s);
    s.stHp = maxStHp(s);
  }
  return world;
}

export function addFaction(world, { name, isBot = false, userId = null, difficulty = 'normal', color = null }) {
  const used = new Set(world.factions.filter((f) => f.alive || !f.started).map((f) => f.color));
  const pick = color && !used.has(color) ? color : FACTION_COLORS.find((c) => !used.has(c)) || FACTION_COLORS[world.factions.length % FACTION_COLORS.length];
  const f = {
    id: world.nextId++,
    name,
    color: pick,
    isBot,
    userId,
    difficulty,
    credits: 0,
    metal: 0,
    capital: null,
    started: false,
    alive: false,
    aiNext: 0,
    stats: { conquered: 0, lost: 0, built: 0, battlesWon: 0, shipsLost: 0, shipsKilled: 0 },
  };
  world.factions.push(f);
  return f;
}

export function getFaction(world, id) {
  if (id == null) return null;
  for (const f of world.factions) if (f.id === id) return f;
  return null;
}

export function buildingLevel(sys, type) {
  if (type === 'station') return sys.station ? sys.station.level : 0;
  let best = 0;
  for (const b of sys.buildings) if (b && b.type === type && b.level > best) best = b.level;
  return best;
}

export function defenseLevel(sys) {
  let sum = 0;
  for (const b of sys.buildings) if (b && b.type === 'defense') sum += b.level;
  return sum;
}

export function maxStHp(sys) {
  return sys.station ? stationStats(sys.station.level).hp : 0;
}

export function maxDefHp(sys) {
  const l = defenseLevel(sys);
  return l > 0 ? defenseStats(l).hp : 0;
}

export function systemIncome(world, sys) {
  if (sys.owner == null) return { c: 0, m: 0 };
  const pt = PLANET_TYPES[sys.type];
  let c = 0.25, m = 0.1;
  sys.buildings.forEach((b, i) => {
    if (!b) return;
    if (b.type === 'town') c += 0.8 * levelCurve(b.level) * yieldMult(sys, i);
    else if (b.type === 'factory') m += 0.55 * levelCurve(b.level) * yieldMult(sys, i);
  });
  const f = getFaction(world, sys.owner);
  if (f && f.capital === sys.id) { c += 0.6; m += 0.4; }
  const diff = f && f.isBot ? DIFFICULTY[f.difficulty]?.income ?? 1 : 1;
  return { c: c * pt.credits * diff, m: m * pt.metal * diff };
}

export function factionIncome(world, fid) {
  let c = 0, m = 0;
  for (const s of world.systems) {
    if (s.owner !== fid) continue;
    const i = systemIncome(world, s);
    c += i.c;
    m += i.m;
  }
  return { c, m };
}

// Credits per game-second spent keeping ships and marines fed and fueled.
export function factionUpkeep(world, fid) {
  let u = 0;
  const add = (ships, troops) => {
    for (const t of SHIP_TYPES) if (ships[t]) u += ships[t] * UNITS[t].upkeep;
    u += troops * UNITS.marine.upkeep;
  };
  for (const s of world.systems) if (s.owner === fid) add(s.ships, s.troops);
  for (const fl of world.fleets) if (fl.owner === fid) add(fl.ships, fl.troops);
  return u;
}

export function ownedSystems(world, fid) {
  return world.systems.filter((s) => s.owner === fid);
}

export function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Dijkstra along hyperlanes.
export function lanePath(world, from, to) {
  if (from === to) return [from];
  const n = world.systems.length;
  const d = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  d[from] = 0;
  for (;;) {
    let u = -1, best = Infinity;
    for (let i = 0; i < n; i++) if (!done[i] && d[i] < best) { best = d[i]; u = i; }
    if (u === -1) return null;
    if (u === to) break;
    done[u] = 1;
    const su = world.systems[u];
    for (const v of su.lanes) {
      const nd = d[u] + dist(su, world.systems[v]);
      if (nd < d[v]) { d[v] = nd; prev[v] = u; }
    }
  }
  const path = [];
  for (let c = to; c !== -1; c = prev[c]) path.push(c);
  path.reverse();
  return path[0] === from ? path : null;
}

// Hop distance from a set of sources to every system.
export function hopDistances(world, sources) {
  const n = world.systems.length;
  const h = new Array(n).fill(Infinity);
  const q = [];
  for (const s of sources) { h[s] = 0; q.push(s); }
  for (let i = 0; i < q.length; i++) {
    const u = q[i];
    for (const v of world.systems[u].lanes) {
      if (h[v] === Infinity) { h[v] = h[u] + 1; q.push(v); }
    }
  }
  return h;
}

export function pathLength(world, path) {
  let L = 0;
  for (let i = 0; i < path.length - 1; i++) L += dist(world.systems[path[i]], world.systems[path[i + 1]]);
  return L;
}

export function countShips(ships) {
  let n = 0;
  for (const t of SHIP_TYPES) n += ships[t] || 0;
  return n;
}

export function fleetSpeed(ships) {
  let s = Infinity;
  for (const t of SHIP_TYPES) if (ships[t] > 0) s = Math.min(s, UNITS[t].speed);
  return s === Infinity ? 1 : s;
}

export function fleetCapacity(ships) {
  let c = 0;
  for (const t of SHIP_TYPES) c += (ships[t] || 0) * UNITS[t].cap;
  return c;
}

export function shipStrength(ships) {
  let atk = 0, hp = 0;
  for (const t of SHIP_TYPES) {
    const n = ships[t] || 0;
    atk += n * UNITS[t].atk;
    hp += n * UNITS[t].hp;
  }
  return { atk, hp };
}

// Single number for "how scary is this": Lanchester-ish sqrt(atk*hp).
export function power(atk, hp) {
  return Math.sqrt(Math.max(0, atk) * Math.max(0, hp));
}

export function fleetPower(ships) {
  const s = shipStrength(ships);
  return power(s.atk, s.hp);
}

export function systemSpacePower(sys) {
  const s = shipStrength(sys.ships);
  let atk = s.atk, hp = s.hp;
  if (sys.station && sys.stHp > 0) { atk += stationStats(sys.station.level).atk; hp += sys.stHp; }
  const dl = defenseLevel(sys);
  if (dl > 0 && sys.defHp > 0) { atk += defenseStats(dl).atk; hp += sys.defHp; }
  return power(atk, hp);
}

// Marines grow on their own (like a population) up to a cap that towns raise.
export function popCap(sys) {
  let cap = 12;
  for (const b of sys.buildings) {
    if (!b) continue;
    if (b.type === 'town') cap += 6 * levelCurve(b.level);
    else if (b.type === 'barracks') cap += 10 * b.level;
  }
  return Math.round(cap * (0.8 + 0.2 * sys.size));
}

// Marines per game-second, fastest when far below the cap.
export function popGrowth(sys) {
  const cap = popCap(sys);
  if (sys.troops >= cap) return 0;
  const bl = buildingLevel(sys, 'barracks');
  return (0.02 + 0.025 * bl) * (0.5 + (1 - sys.troops / cap));
}

export function groundDefense(sys) {
  const bl = buildingLevel(sys, 'barracks');
  return sys.troops * (1 + 0.15 * bl) * PLANET_TYPES[sys.type].ground;
}

export function pushEvent(world, ev) {
  ev.id = ++world.eventSeq;
  ev.t = world.time;
  world.events.push(ev);
  if (world.events.length > 160) world.events.splice(0, world.events.length - 160);
  return ev;
}

// Where a new empire may settle. Rules relax as the galaxy fills up; when no free
// system is left at all, a newcomer takes command of the weakest CPU empire instead.
export function startOptions(world) {
  const owned = world.systems.filter((s) => s.owner != null).map((s) => s.id);
  const h = owned.length ? hopDistances(world, owned) : null;
  const free = world.systems.filter((s) => s.owner == null);
  const tiers = [
    (s) => s.size >= 2 && (!h || h[s.id] >= 3),
    (s) => s.size >= 2 && (!h || h[s.id] >= 2),
    (s) => !h || h[s.id] >= 2,
    () => true,
  ];
  for (const ok of tiers) {
    const systems = free.filter(ok).map((s) => s.id);
    if (systems.length) return { systems, adopt: [] };
  }
  const bots = world.factions
    .filter((f) => f.isBot && f.alive)
    .map((f) => ({ id: f.id, n: world.systems.filter((s) => s.owner === f.id).length }))
    .filter((b) => b.n > 0)
    .sort((a, b) => a.n - b.n);
  return { systems: [], adopt: bots.slice(0, 3).map((b) => b.id) };
}

export function validStart(world, sysId) {
  return startOptions(world).systems.includes(sysId);
}

export function validStarts(world) {
  return startOptions(world).systems;
}

export const SHIELD_TIME = 1800;

export function isShielded(world, fid) {
  const f = getFaction(world, fid);
  return !!(f && f.alive && f.shieldUntil && world.time < f.shieldUntil);
}

export function settleStart(world, faction, sysId) {
  const sys = world.systems[sysId];
  sys.owner = faction.id;
  sys.ships = { ...START.ships };
  sys.troops = START.troops;
  sys.bq = [];
  sys.uq = [];
  const sv = surface(sys);
  const spots = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  sys.buildings = START.buildings.map((t, i) => ({ type: t, level: 1, x: sv.cx + spots[i][0], y: sv.cy + spots[i][1] }));
  sys.roads = [];
  sys.rev = (sys.rev || 0) + 1;
  sys.station = null;
  sys.stHp = 0;
  sys.defHp = 0;
  faction.capital = sysId;
  faction.started = true;
  faction.alive = true;
  faction.peak = Math.max(faction.peak || 0, 1);
  faction.credits = START.credits;
  faction.metal = START.metal;
  faction.shieldUntil = world.time + SHIELD_TIME;
  pushEvent(world, { type: 'start', sys: sysId, owner: faction.id });
}

// Where a fleet is right now, for rendering.
export function fleetPosition(world, fleet) {
  const a = world.systems[fleet.path[fleet.leg]];
  const b = world.systems[fleet.path[Math.min(fleet.leg + 1, fleet.path.length - 1)]];
  const L = dist(a, b) || 1;
  const t = Math.min(1, fleet.dist / L);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

export function fleetEta(world, fleet) {
  let remain = -fleet.dist;
  for (let i = fleet.leg; i < fleet.path.length - 1; i++) remain += dist(world.systems[fleet.path[i]], world.systems[fleet.path[i + 1]]);
  return Math.max(0, remain / fleet.speed);
}

export function canAfford(f, cost, count = 1) {
  return f.credits >= cost.c * count && f.metal >= cost.m * count;
}
