// Planet surfaces: a tile map per system where buildings sit on exact tiles,
// roads link them up, and connected towns grow into cities that earn more.
import { makeRng } from './rng.js';

export const GRID = [0, 9, 11, 13];
export const TILE = { LAND: 0, WATER: 1, ROCK: 2, ORE: 3, HAZARD: 4 };
export const ROAD_COST = { c: 10, m: 4 };
export const MAX_BUILDINGS = [0, 6, 9, 12];
export const CAPITAL_BONUS_BUILDINGS = 3;

// How each planet type shapes its terrain. w = water/liquid below, r = rock above, ore = ore chance.
const TERRAIN = {
  terran: { w: 0.36, r: 0.7, ore: 0.05, liquid: TILE.WATER },
  ocean: { w: 0.52, r: 0.82, ore: 0.04, liquid: TILE.WATER },
  desert: { w: 0.16, r: 0.66, ore: 0.07, liquid: TILE.WATER },
  ice: { w: 0.28, r: 0.74, ore: 0.06, liquid: TILE.WATER },
  lava: { w: 0.3, r: 0.7, ore: 0.1, liquid: TILE.HAZARD },
  gas: { w: 0.3, r: 2, ore: 0.03, liquid: TILE.HAZARD },
  barren: { w: -1, r: 0.6, ore: 0.11, liquid: TILE.WATER },
  toxic: { w: 0.34, r: 0.76, ore: 0.07, liquid: TILE.HAZARD },
};

const surfCache = new Map();

function valueNoise(rng, w, h, cell) {
  const gw = Math.ceil(w / cell) + 2, gh = Math.ceil(h / cell) + 2;
  const g = [];
  for (let i = 0; i < gw * gh; i++) g.push(rng());
  return (x, y) => {
    const fx = x / cell, fy = y / cell;
    const x0 = Math.floor(fx), y0 = Math.floor(fy);
    const tx = fx - x0, ty = fy - y0;
    const sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const a = g[y0 * gw + x0], b = g[y0 * gw + x0 + 1], c = g[(y0 + 1) * gw + x0], d = g[(y0 + 1) * gw + x0 + 1];
    return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
  };
}

// Deterministic from the system's seed, so server and phones agree without sending it.
export function surface(sys) {
  const key = sys.seed + ':' + sys.type + ':' + sys.size;
  let sv = surfCache.get(key);
  if (sv) return sv;
  const n = GRID[sys.size];
  const rng = makeRng(sys.seed ^ 0x5bd1e995);
  const big = valueNoise(rng, n, n, 4);
  const small = valueNoise(rng, n, n, 2);
  const t = TERRAIN[sys.type];
  const tiles = new Uint8Array(n * n);
  const cx = Math.floor(n / 2), cy = Math.floor(n / 2);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const e = big(x, y) * 0.7 + small(x, y) * 0.3;
      let tile = TILE.LAND;
      if (e < t.w) tile = t.liquid;
      else if (e > t.r) tile = TILE.ROCK;
      else if (rng() < t.ore) tile = TILE.ORE;
      tiles[y * n + x] = tile;
    }
  }
  // Ore clusters next to mountains.
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      if (tiles[i] !== TILE.LAND) continue;
      const nearRock = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => tiles[(y + dy) * n + x + dx] === TILE.ROCK && x + dx >= 0 && x + dx < n);
      if (nearRock && rng() < 0.22) tiles[i] = TILE.ORE;
    }
  }
  // The landing zone around the hub is always solid ground.
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) tiles[(cy + dy) * n + cx + dx] = TILE.LAND;
  sv = { w: n, h: n, tiles, cx, cy, hub: cy * n + cx };
  surfCache.set(key, sv);
  return sv;
}

export function tileIndex(sys, x, y) {
  const sv = surface(sys);
  if (x < 0 || y < 0 || x >= sv.w || y >= sv.h) return -1;
  return y * sv.w + x;
}

export function isBuildable(t) {
  return t === TILE.LAND || t === TILE.ORE;
}

export function maxBuildings(sys, isCapital) {
  return MAX_BUILDINGS[sys.size] + (isCapital ? CAPITAL_BONUS_BUILDINGS : 0);
}

export function buildingCount(sys) {
  let n = 0;
  for (const b of sys.buildings) if (b) n++;
  for (const q of sys.bq) if (q.level === 1 && q.slot !== -1) n++;
  return n;
}

// What is standing on each tile right now (including things being built).
export function occupancy(sys) {
  const sv = surface(sys);
  const occ = new Map();
  occ.set(sv.hub, { kind: 'hub' });
  for (const r of sys.roads || []) occ.set(r, { kind: 'road' });
  sys.buildings.forEach((b, i) => {
    if (b && b.x != null) occ.set(b.y * sv.w + b.x, { kind: 'building', slot: i, b });
  });
  for (const q of sys.bq) {
    if (q.level === 1 && q.x != null && q.slot !== -1) occ.set(q.y * sv.w + q.x, { kind: 'pending', slot: q.slot, q });
  }
  return occ;
}

export function canPlace(sys, x, y) {
  const sv = surface(sys);
  const i = tileIndex(sys, x, y);
  if (i < 0) return 'Off the map';
  if (!isBuildable(sv.tiles[i])) return sv.tiles[i] === TILE.ROCK ? 'Mountains are in the way' : 'Cannot build on liquid';
  if (occupancy(sys).has(i)) return 'Something is already there';
  return null;
}

export function freeSlot(sys) {
  for (let i = 0; ; i++) {
    if (!sys.buildings[i] && !sys.bq.some((q) => q.slot === i)) return i;
  }
}

const NEIGH = [[1, 0], [-1, 0], [0, 1], [0, -1]];

// Connected networks of hub + roads + buildings (4-neighbour adjacency).
// Cached per layout revision because income asks for it every tick.
const netCache = new WeakMap();

export function networks(sys) {
  const rev = sys.rev || 0;
  const hit = netCache.get(sys);
  if (hit && hit.rev === rev && hit.buildings === sys.buildings && hit.roads === sys.roads) return hit.data;
  const sv = surface(sys);
  const node = new Map();
  node.set(sv.hub, -2);
  for (const r of sys.roads || []) node.set(r, -1);
  sys.buildings.forEach((b, i) => { if (b && b.x != null) node.set(b.y * sv.w + b.x, i); });
  const netOf = new Map();
  const nets = [];
  for (const start of node.keys()) {
    if (netOf.has(start)) continue;
    const id = nets.length;
    const net = { id, tiles: [], towns: 0, factories: 0, hub: false, slots: [] };
    nets.push(net);
    const stack = [start];
    netOf.set(start, id);
    while (stack.length) {
      const cur = stack.pop();
      net.tiles.push(cur);
      const v = node.get(cur);
      if (v === -2) net.hub = true;
      if (v >= 0) {
        net.slots.push(v);
        const t = sys.buildings[v].type;
        if (t === 'town') net.towns++;
        if (t === 'factory') net.factories++;
      }
      const x = cur % sv.w, y = Math.floor(cur / sv.w);
      for (const [dx, dy] of NEIGH) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= sv.w || ny >= sv.h) continue;
        const ni = ny * sv.w + nx;
        if (node.has(ni) && !netOf.has(ni)) { netOf.set(ni, id); stack.push(ni); }
      }
    }
  }
  const per = [];
  sys.buildings.forEach((b, i) => {
    if (!b || b.x == null) return;
    const ti = b.y * sv.w + b.x;
    const net = nets[netOf.get(ti)];
    let coastal = false, ore = sv.tiles[ti] === TILE.ORE;
    for (const [dx, dy] of NEIGH) {
      const nx = b.x + dx, ny = b.y + dy;
      if (nx < 0 || ny < 0 || nx >= sv.w || ny >= sv.h) continue;
      const t = sv.tiles[ny * sv.w + nx];
      if (t === TILE.WATER) coastal = true;
      if (t === TILE.ORE) ore = true;
    }
    per[i] = { net: net.id, connected: net.hub, towns: net.towns, coastal, ore };
  });
  const data = { nets, per, netOf };
  netCache.set(sys, { rev, buildings: sys.buildings, roads: sys.roads, data });
  return data;
}

// Output multiplier for one building from where it sits and what it is linked to.
export function yieldMult(sys, slot) {
  const b = sys.buildings[slot];
  if (!b) return 0;
  const info = networks(sys).per[slot];
  if (!info) return 1;
  if (b.type === 'town') {
    const city = info.connected ? 1 + Math.min(1, 0.12 * (info.towns - 1)) : 0.6;
    return city * (info.coastal ? 1.25 : 1);
  }
  if (b.type === 'factory') {
    const workers = info.connected ? 1 + Math.min(0.8, 0.1 * info.towns) : 0.6;
    return workers * (info.ore ? 1.5 : 1);
  }
  return 1;
}

// A network with 4+ towns linked to the hub is a city.
export function cities(sys) {
  return networks(sys).nets.filter((n) => n.hub && n.towns >= 4);
}

// Free buildable tiles touching the existing network: where bots (and hints) place things.
export function frontierTiles(sys) {
  const sv = surface(sys);
  const occ = occupancy(sys);
  const out = [];
  for (const i of occ.keys()) {
    const x = i % sv.w, y = Math.floor(i / sv.w);
    for (const [dx, dy] of NEIGH) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= sv.w || ny >= sv.h) continue;
      const ni = ny * sv.w + nx;
      if (!occ.has(ni) && isBuildable(sv.tiles[ni]) && !out.includes(ni)) out.push(ni);
    }
  }
  return out;
}

export function tileBonus(sys, i, type) {
  const sv = surface(sys);
  const x = i % sv.w, y = Math.floor(i / sv.w);
  let coastal = false, ore = sv.tiles[i] === TILE.ORE;
  for (const [dx, dy] of NEIGH) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= sv.w || ny >= sv.h) continue;
    const t = sv.tiles[ny * sv.w + nx];
    if (t === TILE.WATER) coastal = true;
    if (t === TILE.ORE) ore = true;
  }
  if (type === 'town') return coastal ? 1.25 : 1;
  if (type === 'factory') return ore ? 1.5 : 1;
  return 1;
}
