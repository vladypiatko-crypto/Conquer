// Fleet arrival: space battle, then ground invasion, then conquest.
import { worldRand } from './rng.js';
import { UNITS, SHIP_TYPES, MAX_ROUNDS, stationStats, defenseStats } from './rules.js';
import {
  getFaction, defenseLevel, groundDefense, maxStHp, maxDefHp, pushEvent, lanePath,
  fleetSpeed, countShips, ownedSystems, hopDistances, isShielded,
} from './world.js';
import { allied, canAttack, markHostile } from './diplomacy.js';

function shipGroups(ships) {
  const out = [];
  for (const t of SHIP_TYPES) {
    const n = ships[t] || 0;
    if (n > 0) out.push({ key: t, count: n, atk: UNITS[t].atk, unitHp: UNITS[t].hp });
  }
  return out;
}

function alive(groups) {
  return groups.some((g) => (g.structure ? g.hp > 0 : g.count > 0));
}

function totalAtk(groups) {
  let a = 0;
  for (const g of groups) a += g.structure ? (g.hp > 0 ? g.atk : 0) : g.count * g.atk;
  return a;
}

// Spread damage across groups by their share of total HP. Returns losses per group.
function applyDamage(world, groups, dmg) {
  const losses = {};
  let total = 0;
  for (const g of groups) total += g.structure ? Math.max(0, g.hp) : g.count * g.unitHp;
  if (total <= 0) return losses;
  for (const g of groups) {
    const gHp = g.structure ? Math.max(0, g.hp) : g.count * g.unitHp;
    if (gHp <= 0) continue;
    const share = dmg * (gHp / total);
    if (g.structure) {
      const before = g.hp;
      g.hp = Math.max(0, g.hp - share);
      losses[g.key] = Math.round(before - g.hp);
    } else {
      let kills = share / g.unitHp;
      let whole = Math.floor(kills);
      if (worldRand(world) < kills - whole) whole++;
      whole = Math.min(whole, g.count);
      if (whole > 0) {
        g.count -= whole;
        losses[g.key] = whole;
      }
    }
  }
  return losses;
}

function groupsToShips(groups) {
  const ships = {};
  for (const g of groups) if (!g.structure && g.count > 0) ships[g.key] = g.count;
  return ships;
}

function sumLosses(rounds, side) {
  let n = 0;
  for (const r of rounds) for (const [k, v] of Object.entries(r[side])) if (UNITS[k]) n += v;
  return n;
}

export function fightSpace(world, attShips, sys) {
  const att = shipGroups(attShips);
  const def = shipGroups(sys.ships);
  const stLevel = sys.station ? sys.station.level : 0;
  const dl = defenseLevel(sys);
  if (stLevel > 0 && sys.stHp > 0) def.push({ key: 'station', structure: true, atk: stationStats(stLevel).atk, hp: sys.stHp });
  if (dl > 0 && sys.defHp > 0) def.push({ key: 'defense', structure: true, atk: defenseStats(dl).atk, hp: sys.defHp });

  const rounds = [];
  for (let r = 0; r < MAX_ROUNDS; r++) {
    if (!alive(att) || !alive(def)) break;
    const aAtk = totalAtk(att), dAtk = totalAtk(def);
    if (aAtk === 0 && dAtk === 0) break;
    const aDmg = aAtk * (0.85 + worldRand(world) * 0.3);
    const dDmg = dAtk * (0.85 + worldRand(world) * 0.3);
    const dLoss = applyDamage(world, def, aDmg);
    const aLoss = applyDamage(world, att, dDmg);
    rounds.push({ a: aLoss, d: dLoss });
  }

  sys.ships = groupsToShips(def);
  for (const g of def) {
    if (g.key === 'station') sys.stHp = g.hp;
    if (g.key === 'defense') sys.defHp = g.hp;
  }
  return {
    rounds,
    attShips: groupsToShips(att),
    attAlive: alive(att),
    defAlive: alive(def),
  };
}

// Nearest system the faction owns (by hops), or null.
export function nearestOwned(world, fid, fromId) {
  const mine = ownedSystems(world, fid);
  if (!mine.length) return null;
  const h = hopDistances(world, [fromId]);
  let best = null;
  for (const s of mine) if (!best || h[s.id] < h[best.id]) best = s;
  return best && h[best.id] < Infinity ? best : null;
}

export function launchFleet(world, owner, fromId, toId, ships, troops, mode) {
  const path = lanePath(world, fromId, toId);
  if (!path || path.length < 2) return null;
  const fleet = {
    id: world.nextId++,
    owner,
    ships,
    troops,
    path,
    leg: 0,
    dist: 0,
    speed: fleetSpeed(ships),
    origin: fromId,
    target: toId,
    mode,
    launched: world.time,
  };
  world.fleets.push(fleet);
  return fleet;
}

function sendHome(world, fleet, fromId) {
  if (countShips(fleet.ships) === 0) return;
  const home = nearestOwned(world, fleet.owner, fromId);
  if (!home || home.id === fromId) return;
  launchFleet(world, fleet.owner, fromId, home.id, fleet.ships, fleet.troops, 'return');
}

export function checkElimination(world, fid) {
  const f = getFaction(world, fid);
  if (!f || !f.alive) return;
  const hasSys = world.systems.some((s) => s.owner === fid);
  const hasFleet = world.fleets.some((fl) => fl.owner === fid);
  if (!hasSys && !hasFleet) {
    f.alive = false;
    f.capital = null;
    if (!f.isBot) f.started = false; // humans may pick a new homeworld
    pushEvent(world, { type: 'eliminated', owner: fid, name: f.name });
  } else if (!hasSys) {
    f.capital = null;
  }
}

function addShips(into, ships, frac = 1) {
  for (const [k, v] of Object.entries(ships)) {
    const n = Math.floor(v * frac);
    if (n > 0) into[k] = (into[k] || 0) + n;
  }
}

// Taking an empire's capital throws it into chaos. If it has already lost most of
// its worlds, it gives up and everything it has left goes to the conqueror.
function capitalFell(world, sys, oldId, newOwner) {
  const of = getFaction(world, oldId);
  const rest = ownedSystems(world, oldId);
  if (!rest.length) return null;
  const limit = Math.max(1, Math.floor((of.peak || 1) * 0.34));
  if (rest.length <= limit) {
    for (const s of rest) {
      s.owner = newOwner;
      s.troops = Math.ceil(s.troops * 0.5);
      const kept = {};
      addShips(kept, s.ships, 0.5);
      s.ships = kept;
      s.bq = [];
      s.uq = [];
    }
    world.fleets = world.fleets.filter((fl) => fl.owner !== oldId);
    of.capital = null;
    return { type: 'capitulated', owner: oldId, by: newOwner, sys: sys.id, systems: rest.map((s) => s.id) };
  }
  for (const s of rest) {
    for (const k of Object.keys(s.ships)) {
      s.ships[k] -= Math.floor(s.ships[k] / 3);
      if (s.ships[k] <= 0) delete s.ships[k];
    }
    s.troops -= Math.floor(s.troops / 3);
  }
  return { type: 'capital_lost', owner: oldId, by: newOwner, sys: sys.id };
}

function conquer(world, sys, newOwner, troops, ships) {
  const old = sys.owner;
  const nf = getFaction(world, newOwner);
  sys.owner = newOwner;
  sys.troops = troops;
  for (const [k, v] of Object.entries(ships)) sys.ships[k] = (sys.ships[k] || 0) + v;
  sys.bq = [];
  sys.uq = [];
  // War damage: some buildings lose a level.
  for (const b of sys.buildings) {
    if (b && b.level > 1 && worldRand(world) < 0.3) b.level--;
  }
  sys.stHp = maxStHp(sys) * 0.25;
  sys.defHp = maxDefHp(sys) * 0.25;
  if (nf) {
    nf.stats.conquered++;
    if (nf.capital == null) nf.capital = sys.id;
    nf.alive = true;
  }
  let fall = null;
  if (old != null) {
    const of = getFaction(world, old);
    if (of) {
      of.stats.lost++;
      if (of.capital === sys.id) {
        fall = capitalFell(world, sys, old, newOwner);
        const rest = ownedSystems(world, old);
        rest.sort((a, b) => b.buildings.filter(Boolean).length - a.buildings.filter(Boolean).length);
        of.capital = rest.length ? rest[0].id : null;
      }
    }
  }
  if (nf) nf.peak = Math.max(nf.peak || 0, ownedSystems(world, newOwner).length);
  return fall;
}

// A fleet has reached its final system.
export function resolveArrival(world, fleet) {
  const sys = world.systems[fleet.target];
  const owner = fleet.owner;
  if (sys.owner === owner) {
    addShips(sys.ships, fleet.ships);
    sys.troops += fleet.troops;
    pushEvent(world, { type: 'arrive', sys: sys.id, owner, ships: fleet.ships, troops: fleet.troops });
    return;
  }
  if (fleet.mode === 'return') {
    // Home fell while we were away: try the next one, or fight for it.
    const home = nearestOwned(world, owner, sys.id);
    if (home && home.id !== sys.id) {
      launchFleet(world, owner, sys.id, home.id, fleet.ships, fleet.troops, 'return');
      return;
    }
  }
  if (fleet.mode === 'reinforce' && allied(world, owner, sys.owner)) {
    // Ships and marines sent to an ally join its garrison.
    addShips(sys.ships, fleet.ships);
    sys.troops += fleet.troops;
    pushEvent(world, { type: 'reinforce', sys: sys.id, owner, to: sys.owner, ships: fleet.ships, troops: fleet.troops });
    return;
  }
  if (fleet.mode === 'reinforce' || !canAttack(world, owner, sys.owner)) {
    // An alliance or treaty was signed (or broken) while the fleet was underway.
    pushEvent(world, { type: 'calledoff', sys: sys.id, owner, def: sys.owner });
    sendHome(world, fleet, sys.id);
    return;
  }

  if (isShielded(world, sys.owner)) {
    pushEvent(world, { type: 'shielded', sys: sys.id, owner, def: sys.owner });
    sendHome(world, fleet, sys.id);
    return;
  }

  const defender = sys.owner;
  const attForce = { ...fleet.ships };
  const defForce = { ...sys.ships };
  if (sys.station && sys.stHp > 0) defForce.station = sys.station.level;
  const dl = defenseLevel(sys);
  if (dl > 0 && sys.defHp > 0) defForce.defense = dl;
  const defTroops = sys.troops;

  markHostile(world, owner, defender);
  const sp = fightSpace(world, fleet.ships, sys);
  const att = getFaction(world, owner);
  const def = getFaction(world, defender);
  const aLost = sumLosses(sp.rounds, 'a');
  const dLost = sumLosses(sp.rounds, 'd');
  if (att) { att.stats.shipsLost += aLost; att.stats.shipsKilled += dLost; }
  if (def) { def.stats.shipsLost += dLost; def.stats.shipsKilled += aLost; }

  const ev = {
    type: 'battle',
    sys: sys.id,
    from: fleet.path[fleet.path.length - 2],
    att: owner,
    def: defender,
    attForce,
    defForce,
    attTroops: fleet.troops,
    defTroops,
    rounds: sp.rounds,
    result: 'repelled',
    survivors: sp.attShips,
  };

  if (!sp.attAlive) {
    ev.result = 'destroyed';
    if (def) def.stats.battlesWon++;
  } else if (sp.defAlive) {
    ev.result = 'retreat';
    fleet.ships = sp.attShips;
    sendHome(world, fleet, sys.id);
  } else {
    // Space is ours. Invade if we brought marines.
    fleet.ships = sp.attShips;
    const capacity = Object.entries(fleet.ships).reduce((c, [k, v]) => c + v * UNITS[k].cap, 0);
    const troops = Math.min(fleet.troops, capacity);
    if (troops <= 0) {
      ev.result = 'raided';
      sendHome(world, fleet, sys.id);
    } else {
      const gd = groundDefense(sys);
      if (troops > gd) {
        const remaining = Math.max(1, Math.round(troops - gd));
        const fall = conquer(world, sys, owner, remaining, fleet.ships);
        ev.result = 'conquered';
        ev.troopsLeft = remaining;
        if (att) att.stats.battlesWon++;
        if (fall) {
          pushEvent(world, ev);
          pushEvent(world, fall);
          if (defender != null) checkElimination(world, defender);
          return ev;
        }
      } else {
        const mult = gd / Math.max(1, sys.troops);
        sys.troops = Math.max(0, Math.round(sys.troops - troops / mult));
        ev.result = 'invasion_failed';
        fleet.troops = 0;
        sendHome(world, fleet, sys.id);
        if (def) def.stats.battlesWon++;
      }
    }
  }
  pushEvent(world, ev);
  if (defender != null) checkElimination(world, defender);
  checkElimination(world, owner);
  return ev;
}
