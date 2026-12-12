// CPU empires. They use the exact same commands players do.
import { worldRand } from './rng.js';
import { DIFFICULTY, UNITS, SHIP_TYPES, MAX_LEVEL } from './rules.js';
import {
  ownedSystems, hopDistances, buildingLevel, defenseLevel, countShips,
  fleetPower, systemSpacePower, groundDefense, fleetCapacity, getFaction, isShielded, startOptions,
} from './world.js';
import { applyCommand, pendingLevel, unitLocked } from './commands.js';
import { surface, frontierTiles, occupancy, isBuildable, tileBonus, buildingCount, maxBuildings } from './surface.js';
import { canAttack, hostileSince, botDiplomacy, systemShare } from './diplomacy.js';

function botStart(world, f) {
  const opts = startOptions(world).systems;
  if (!opts.length) return;
  // Prefer big systems far from the core of other empires.
  let best = null, bestScore = -Infinity;
  for (const id of opts) {
    const s = world.systems[id];
    const score = s.size * 2 + s.lanes.length + worldRand(world) * 4;
    if (score > bestScore) { bestScore = score; best = id; }
  }
  applyCommand(world, f.id, { type: 'start', sys: best });
}

function isFrontier(world, s, fid) {
  return s.lanes.some((v) => world.systems[v].owner !== fid);
}

// Best free tile for a building: touching the network (so it connects) with terrain bonuses.
function bestSpot(world, s, type) {
  const sv = surface(s);
  let cands = frontierTiles(s);
  if (!cands.length) {
    const occ = occupancy(s);
    cands = [];
    for (let i = 0; i < sv.tiles.length; i++) if (isBuildable(sv.tiles[i]) && !occ.has(i)) cands.push(i);
  }
  let best = null, bestScore = -Infinity;
  for (const i of cands) {
    const score = tileBonus(s, i, type) + worldRand(world) * 0.2;
    if (score > bestScore) { bestScore = score; best = i; }
  }
  return best == null ? null : { x: best % sv.w, y: Math.floor(best / sv.w) };
}

function econ(world, f, s, ctx) {
  if (s.bq.length > (f.credits > 3000 ? 1 : 0)) return false;
  const types = s.buildings.filter(Boolean).map((b) => b.type);
  const towns = types.filter((t) => t === 'town').length;
  const factories = types.filter((t) => t === 'factory').length;
  const tryCmd = (cmd) => applyCommand(world, f.id, cmd).ok;

  if (s.id === f.capital && !s.station && pendingLevel(s, -1) === 0 && f.credits > 1100 && f.metal > 700) {
    if (tryCmd({ type: 'build', sys: s.id, building: 'station' })) return true;
  }
  if (buildingCount(s) < maxBuildings(s, s.id === f.capital)) {
    let pick;
    if (ctx.frontier.has(s.id) && defenseLevel(s) === 0 && ctx.mine.length >= 3 && s.size >= 2) pick = 'defense';
    else if (s.size >= 2 && ctx.shipyards < Math.ceil(ctx.mine.length / 4)) pick = 'shipyard';
    else if (ctx.barracks < Math.ceil(ctx.mine.length / 5)) pick = 'barracks';
    else pick = towns <= factories ? 'town' : 'factory';
    const spot = bestSpot(world, s, pick);
    if (spot && tryCmd({ type: 'build', sys: s.id, building: pick, x: spot.x, y: spot.y })) {
      if (pick === 'shipyard') ctx.shipyards++;
      if (pick === 'barracks') ctx.barracks++;
      return true;
    }
    if (spot) return false;
  }
  // Upgrade the lowest building, economy first.
  const order = { town: 0, factory: 0, shipyard: 1, barracks: 2, defense: 1 };
  let bestSlot = -2, bestKey = Infinity;
  s.buildings.forEach((b, i) => {
    if (!b || b.level >= MAX_LEVEL || s.bq.some((q) => q.slot === i)) return;
    const key = b.level * 3 + (order[b.type] ?? 2);
    if (key < bestKey) { bestKey = key; bestSlot = i; }
  });
  if (s.station && s.station.level < MAX_LEVEL && worldRand(world) < 0.2) bestSlot = -1;
  if (bestSlot !== -2) return tryCmd({ type: 'upgrade', sys: s.id, slot: bestSlot });
  return false;
}

function military(world, f, s, ctx) {
  if (s.uq.length >= 4) return;
  const yard = buildingLevel(s, 'shipyard');
  const bar = buildingLevel(s, 'barracks');
  // Marines first: without them nothing ever gets conquered.
  if (bar > 0 && s.troops < ctx.troopTarget && !s.uq.some((q) => q.unit === 'marine')) {
    const afford = Math.floor(Math.min(f.credits / 15, f.metal / 5) * 0.5);
    const n = Math.min(60, Math.max(0, Math.min(afford, ctx.troopTarget - s.troops + 10)));
    if (n > 0) applyCommand(world, f.id, { type: 'train', sys: s.id, unit: 'marine', count: n });
  }
  if (yard > 0 && s.uq.filter((q) => q.unit !== 'marine').length < 2) {
    const cap = fleetCapacity(s.ships);
    let unit;
    if (cap < Math.min(s.troops, 80) && worldRand(world) < 0.7) unit = 'transport';
    else {
      const opts = SHIP_TYPES.filter((t) => t !== 'transport' && !unitLocked(s, t));
      const weights = { fighter: 3, corvette: 3, frigate: 3, cruiser: 2, dreadnought: 1 };
      let total = opts.reduce((a, t) => a + weights[t], 0);
      let r = worldRand(world) * total;
      unit = opts[0];
      for (const t of opts) { r -= weights[t]; if (r <= 0) { unit = t; break; } }
    }
    const c = UNITS[unit].cost;
    const afford = Math.floor(Math.min(f.credits / c.c, f.metal / c.m) * 0.5);
    const n = Math.max(0, Math.min(30, afford));
    if (n > 0) applyCommand(world, f.id, { type: 'train', sys: s.id, unit, count: n });
  }
}

function scaleShips(ships, frac) {
  const out = {};
  for (const t of SHIP_TYPES) {
    const n = Math.floor((ships[t] || 0) * frac);
    if (n > 0) out[t] = n;
  }
  return out;
}

function pickTroops(ships, available, need) {
  return Math.max(0, Math.min(fleetCapacity(ships), available, need));
}

function attack(world, f, d, ctx) {
  let launches = 0;
  const sources = ctx.mine.filter((s) => countShips(s.ships) >= 3).sort((a, b) => fleetPower(b.ships) - fleetPower(a.ships));
  const targeted = new Set(world.fleets.filter((fl) => fl.owner === f.id).map((fl) => fl.target));
  for (const src of sources) {
    if (launches >= 2) break;
    const hops = hopDistances(world, [src.id]);
    const frac = src.id === f.capital ? 0.75 : 1;
    const send = scaleShips(src.ships, frac);
    const myPow = fleetPower(send);
    let best = null, bestScore = -Infinity;
    for (const t of world.systems) {
      if (t.owner === f.id || hops[t.id] > 2 || hops[t.id] === 0 || targeted.has(t.id)) continue;
      if (isShielded(world, t.owner) || !canAttack(world, f.id, t.owner)) continue;
      const sp = systemSpacePower(t);
      const gd = groundDefense(t);
      if (myPow < sp * d.margin + 4) continue;
      const needTroops = Math.ceil(gd * 1.3) + 2;
      const troops = pickTroops(send, src.troops - 4, needTroops);
      if (troops < needTroops) continue;
      const owner = getFaction(world, t.owner);
      let value = t.size + t.buildings.filter(Boolean).length * 0.7 + (t.station ? 2 : 0);
      if (owner && owner.capital === t.id) value += 3;
      if (!owner) value += 1.5; // easy expansion
      if (owner && hostileSince(world, f.id, owner.id) != null) value *= 1.3; // finish what they started
      if (owner && ctx.leader === owner.id) value *= 1.4; // gang up on whoever is winning
      const score = value / (1 + sp * 0.05 + gd * 0.05) / hops[t.id];
      if (score > bestScore) { bestScore = score; best = { t, troops }; }
    }
    if (best) {
      const r = applyCommand(world, f.id, { type: 'send', from: src.id, to: best.t.id, ships: send, troops: best.troops });
      if (r.ok) { launches++; targeted.add(best.t.id); }
    }
  }
  return launches;
}

function consolidate(world, f, ctx) {
  // Move idle forces from safe interior systems to the strongest frontier system.
  const staging = ctx.mine
    .filter((s) => ctx.frontier.has(s.id))
    .sort((a, b) => fleetPower(b.ships) + b.troops - (fleetPower(a.ships) + a.troops))[0];
  if (!staging) return;
  for (const s of ctx.mine) {
    if (s.id === staging.id || ctx.frontier.has(s.id)) continue;
    if (countShips(s.ships) < 3) continue;
    const ships = { ...s.ships };
    const troops = pickTroops(ships, s.troops - 3, s.troops);
    applyCommand(world, f.id, { type: 'send', from: s.id, to: staging.id, ships, troops });
  }
}

function think(world, f, d) {
  const mine = ownedSystems(world, f.id);
  if (!mine.length) return;
  const ctx = {
    mine,
    frontier: new Set(mine.filter((s) => isFrontier(world, s, f.id)).map((s) => s.id)),
    shipyards: mine.filter((s) => buildingLevel(s, 'shipyard') > 0).length,
    barracks: mine.filter((s) => buildingLevel(s, 'barracks') > 0).length,
    troopTarget: 25 + 8 * mine.length,
    leader: null,
  };
  let best = 0.2;
  for (const o of world.factions) {
    if (!o.alive || o.id === f.id) continue;
    const sh = systemShare(world, [o.id]);
    if (sh > best) { best = sh; ctx.leader = o.id; }
  }
  botDiplomacy(world, f);
  // Shuffle so no system is always first in line.
  const order = mine.slice().sort(() => worldRand(world) - 0.5);
  const econFirst = worldRand(world) < d.econ;
  let econActions = 0;
  const maxEcon = 1 + Math.floor(mine.length / 3) + Math.floor(f.credits / 4000);
  const doEcon = () => {
    for (const s of order) {
      if (econActions >= maxEcon) break;
      if (econ(world, f, s, ctx)) econActions++;
      if (econActions < maxEcon && f.credits > 3000 && econ(world, f, s, ctx)) econActions++;
    }
  };
  if (econFirst) doEcon();
  for (const s of order) military(world, f, s, ctx);
  if (!econFirst) doEcon();
  const launched = attack(world, f, d, ctx);
  if (!launched && worldRand(world) < 0.5) consolidate(world, f, ctx);
}

export function runAI(world) {
  for (const f of world.factions) {
    if (!f.isBot || world.time < f.aiNext) continue;
    const d = DIFFICULTY[f.difficulty] || DIFFICULTY.normal;
    f.aiNext = world.time + d.think * (0.7 + worldRand(world) * 0.6);
    if (!f.alive) {
      if (!f.started) botStart(world, f);
      continue;
    }
    think(world, f, d);
  }
}
