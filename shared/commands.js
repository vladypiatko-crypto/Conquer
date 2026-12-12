// Player/bot actions. Same validation runs on the server, offline, and for bots.
import { BUILDINGS, UNITS, SHIP_TYPES, MAX_LEVEL, MAX_QUEUE, START, buildingCost, buildingTime } from './rules.js';
import {
  getFaction, buildingLevel, canAfford, validStart, settleStart, fleetCapacity, countShips, lanePath,
  startOptions, isShielded, SHIELD_TIME,
} from './world.js';
import { launchFleet } from './combat.js';
import {
  allied, peaceBetween, markHostile, propose, respond, betray, gift, chat, cleanChat, allianceOf,
} from './diplomacy.js';
import {
  surface, canPlace, freeSlot, buildingCount, maxBuildings, occupancy, isBuildable, tileIndex, ROAD_COST,
} from './surface.js';

const fail = (error) => ({ ok: false, error });
const ok = (extra = {}) => ({ ok: true, ...extra });

function ownSys(world, f, id) {
  const sys = world.systems[id];
  if (!sys) return null;
  return sys.owner === f.id ? sys : null;
}

function pay(f, cost, count = 1) {
  f.credits -= cost.c * count;
  f.metal -= cost.m * count;
}

function refund(f, cost, frac) {
  f.credits += cost.c * frac;
  f.metal += cost.m * frac;
}

// Level the slot will have after everything already queued finishes.
export function pendingLevel(sys, slot) {
  let lvl = slot === -1 ? (sys.station ? sys.station.level : 0) : sys.buildings[slot] ? sys.buildings[slot].level : 0;
  for (const q of sys.bq) if (q.slot === slot) lvl = Math.max(lvl, q.level);
  return lvl;
}

export function pendingType(sys, slot) {
  if (slot === -1) return 'station';
  if (sys.buildings[slot]) return sys.buildings[slot].type;
  const q = sys.bq.find((q) => q.slot === slot);
  return q ? q.building : null;
}

export function unitSpeedBonus(sys, unit) {
  if (unit === 'marine') return 1 + 0.25 * (buildingLevel(sys, 'barracks') - 1);
  return 1 + 0.2 * (buildingLevel(sys, 'shipyard') - 1) + 0.15 * buildingLevel(sys, 'station');
}

export function unitLocked(sys, unit) {
  const req = UNITS[unit].req;
  for (const [b, lvl] of Object.entries(req)) {
    if (buildingLevel(sys, b) < lvl) return `Needs ${BUILDINGS[b].name} L${lvl}`;
  }
  return null;
}

export function applyCommand(world, fid, cmd) {
  const f = getFaction(world, fid);
  if (!f) return fail('Unknown empire');
  if (!cmd || typeof cmd.type !== 'string') return fail('Bad command');
  if (cmd.type === 'chat') {
    const text = cleanChat(cmd.text);
    if (!text) return fail('Say something');
    const team = cmd.ch === 'team' && allianceOf(world, f.id);
    chat(world, f.id, text, team ? 'team' : 'all');
    return ok();
  }
  if (world.ended) return fail('This war is over');

  if (cmd.type === 'start') {
    if (f.alive) return fail('You already have a homeworld');
    if (!validStart(world, cmd.sys)) return fail('Too close to another empire');
    settleStart(world, f, cmd.sys);
    return ok();
  }
  if (cmd.type === 'adopt') {
    // Take command of a CPU empire (only offered when the galaxy is full).
    if (f.alive) return fail('You already have an empire');
    if (!startOptions(world).adopt.includes(cmd.faction)) return fail('Cannot take that empire');
    const bot = getFaction(world, cmd.faction);
    for (const s of world.systems) if (s.owner === bot.id) s.owner = f.id;
    for (const fl of world.fleets) if (fl.owner === bot.id) fl.owner = f.id;
    f.credits = Math.max(START.credits, bot.credits);
    f.metal = Math.max(START.metal, bot.metal);
    f.capital = bot.capital;
    f.started = true;
    f.alive = true;
    f.shieldUntil = world.time + SHIELD_TIME;
    bot.alive = false;
    bot.started = true;
    bot.retired = true;
    // The new commander inherits the CPU's alliance seat.
    const al = allianceOf(world, bot.id);
    if (al) al.members = al.members.map((m) => (m === bot.id ? f.id : m));
    const d = world.diplo;
    if (d) d.offers = d.offers.filter((o) => o.from !== bot.id && o.to !== bot.id);
    return ok();
  }
  if (!f.alive) return fail('Your empire has fallen');

  switch (cmd.type) {
    case 'build': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      const def = BUILDINGS[cmd.building];
      if (!def) return fail('Unknown building');
      let slot = -1;
      if (def.orbital) {
        if (pendingLevel(sys, -1) > 0) return fail('Already has a station');
      } else {
        if (!Number.isInteger(cmd.x) || !Number.isInteger(cmd.y)) return fail('Pick a spot on the surface');
        const err = canPlace(sys, cmd.x, cmd.y);
        if (err) return fail(err);
        if (buildingCount(sys) >= maxBuildings(sys, f.capital === sys.id)) return fail('No room left on this planet');
        slot = freeSlot(sys);
      }
      if (sys.bq.length >= MAX_QUEUE) return fail('Build queue full');
      const cost = buildingCost(cmd.building, 1);
      if (!canAfford(f, cost)) return fail('Not enough resources');
      pay(f, cost);
      const t = buildingTime(cmd.building, 1);
      const item = { building: cmd.building, slot, level: 1, time: t, total: t, cost };
      if (!def.orbital) { item.x = cmd.x; item.y = cmd.y; }
      sys.bq.push(item);
      return ok();
    }
    case 'upgrade': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      const slot = cmd.slot;
      if (!Number.isInteger(slot) || slot < -1) return fail('Bad slot');
      const type = pendingType(sys, slot);
      if (!type || (slot === -1 && pendingLevel(sys, -1) === 0)) return fail('Nothing to upgrade');
      const next = pendingLevel(sys, slot) + 1;
      if (next > MAX_LEVEL) return fail('Max level');
      if (sys.bq.length >= MAX_QUEUE) return fail('Build queue full');
      const cost = buildingCost(type, next);
      if (!canAfford(f, cost)) return fail('Not enough resources');
      pay(f, cost);
      const t = buildingTime(type, next);
      sys.bq.push({ building: type, slot, level: next, time: t, total: t, cost });
      return ok();
    }
    case 'train': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      const u = UNITS[cmd.unit];
      if (!u) return fail('Unknown unit');
      const count = Math.floor(cmd.count);
      if (!(count >= 1 && count <= 100)) return fail('Bad amount');
      const lock = unitLocked(sys, cmd.unit);
      if (lock) return fail(lock);
      if (sys.uq.length >= MAX_QUEUE) return fail('Training queue full');
      if (!canAfford(f, u.cost, count)) return fail('Not enough resources');
      pay(f, u.cost, count);
      const per = u.time / unitSpeedBonus(sys, cmd.unit);
      sys.uq.push({ unit: cmd.unit, count, done: 0, per, t: 0 });
      return ok();
    }
    case 'send': {
      const from = ownSys(world, f, cmd.from);
      if (!from) return fail('Not your system');
      const to = world.systems[cmd.to];
      if (!to || to.id === from.id) return fail('Bad target');
      const ships = {};
      for (const t of SHIP_TYPES) {
        const n = Math.floor((cmd.ships && cmd.ships[t]) || 0);
        if (n < 0 || n > (from.ships[t] || 0)) return fail('Not enough ships');
        if (n > 0) ships[t] = n;
      }
      if (countShips(ships) === 0) return fail('Pick some ships');
      const troops = Math.floor(cmd.troops || 0);
      if (troops < 0 || troops > from.troops) return fail('Not enough marines');
      if (troops > fleetCapacity(ships)) return fail('Not enough room for marines');
      if (!lanePath(world, from.id, to.id)) return fail('No route');
      const friend = allied(world, f.id, to.owner);
      if (to.owner !== f.id && !friend) {
        if (peaceBetween(world, f.id, to.owner)) return fail(`You have a peace treaty with ${getFaction(world, to.owner).name}`);
        if (isShielded(world, to.owner)) return fail('That empire is under a newcomer shield');
      }
      for (const [t, n] of Object.entries(ships)) {
        from.ships[t] -= n;
        if (from.ships[t] <= 0) delete from.ships[t];
      }
      from.troops -= troops;
      const mode = to.owner === f.id ? 'move' : friend ? 'reinforce' : 'attack';
      if (mode === 'attack') markHostile(world, f.id, to.owner);
      const fleet = launchFleet(world, f.id, from.id, to.id, ships, troops, mode);
      return ok({ fleet: fleet.id });
    }
    case 'road': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      if (!Array.isArray(cmd.tiles) || cmd.tiles.length === 0 || cmd.tiles.length > 80) return fail('Bad road');
      const sv = surface(sys);
      const occ = occupancy(sys);
      const place = [...new Set(cmd.tiles)].filter((i) => Number.isInteger(i) && i >= 0 && i < sv.w * sv.h && isBuildable(sv.tiles[i]) && !occ.has(i));
      if (!place.length) return fail('No free ground for a road there');
      if (!canAfford(f, ROAD_COST, place.length)) return fail('Not enough resources');
      pay(f, ROAD_COST, place.length);
      sys.roads = [...(sys.roads || []), ...place];
      sys.rev = (sys.rev || 0) + 1;
      return ok({ placed: place.length });
    }
    case 'demolish': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      const i = tileIndex(sys, cmd.x, cmd.y);
      const what = i >= 0 ? occupancy(sys).get(i) : null;
      if (!what || what.kind === 'hub') return fail('Nothing to demolish there');
      if (what.kind === 'road') {
        sys.roads = sys.roads.filter((r) => r !== i);
      } else if (what.kind === 'pending') {
        const drop = sys.bq.filter((q) => q.slot === what.slot);
        for (const q of drop) refund(f, q.cost, 0.75);
        sys.bq = sys.bq.filter((q) => !drop.includes(q));
      } else {
        if (sys.bq.some((q) => q.slot === what.slot)) return fail('Cancel its upgrade first');
        sys.buildings[what.slot] = null;
      }
      sys.rev = (sys.rev || 0) + 1;
      return ok();
    }
    case 'cancel': {
      const sys = ownSys(world, f, cmd.sys);
      if (!sys) return fail('Not your system');
      if (cmd.queue === 'b') {
        const item = sys.bq[cmd.index];
        if (!item) return fail('Nothing there');
        // Cancel this item and any later items that depend on the same slot.
        const drop = sys.bq.filter((q, i) => i >= cmd.index && q.slot === item.slot);
        for (const q of drop) refund(f, q.cost, 0.75);
        sys.bq = sys.bq.filter((q) => !drop.includes(q));
        return ok();
      }
      if (cmd.queue === 'u') {
        const item = sys.uq[cmd.index];
        if (!item) return fail('Nothing there');
        refund(f, UNITS[item.unit].cost, 0.75 * (item.count - item.done));
        sys.uq.splice(cmd.index, 1);
        return ok();
      }
      return fail('Bad queue');
    }
    case 'propose':
      if (cmd.kind !== 'alliance' && cmd.kind !== 'peace') return fail('Unknown offer');
      return propose(world, f.id, cmd.to, cmd.kind);
    case 'respond':
      return respond(world, f.id, cmd.offer, !!cmd.accept);
    case 'betray':
      if (!allianceOf(world, f.id)) return fail('You are not in an alliance');
      return betray(world, f.id);
    case 'gift':
      return gift(world, f.id, cmd.to, cmd.c, cmd.m);
    default:
      return fail('Unknown command');
  }
}
