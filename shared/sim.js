// The simulation tick. Runs on the server (online) or in the app (solo).
import { VICTORY_SHARE } from './rules.js';
import {
  getFaction, systemIncome, maxStHp, maxDefHp, pushEvent, dist, factionIncome, factionUpkeep, popGrowth,
} from './world.js';
import { allianceOf, tickDiplomacy } from './diplomacy.js';
import { resolveArrival } from './combat.js';
import { runAI } from './ai.js';

function completeBuild(world, s, q) {
  const f = getFaction(world, s.owner);
  const beforeSt = maxStHp(s), beforeDef = maxDefHp(s);
  if (q.slot === -1) {
    s.station = { level: q.level };
  } else if (q.level === 1) {
    s.buildings[q.slot] = { type: q.building, level: 1, x: q.x, y: q.y };
    s.rev = (s.rev || 0) + 1;
  } else if (!s.buildings[q.slot]) {
    return;
  } else {
    s.buildings[q.slot].level = q.level;
  }
  s.stHp += maxStHp(s) - beforeSt;
  s.defHp += maxDefHp(s) - beforeDef;
  if (f) {
    f.stats.built++;
    if (!f.isBot) pushEvent(world, { type: 'built', sys: s.id, owner: f.id, building: q.building, level: q.level });
  }
}

function processBuild(world, s, dt) {
  let t = dt;
  while (t > 0 && s.bq.length) {
    const q = s.bq[0];
    if (q.time > t) { q.time -= t; break; }
    t -= q.time;
    s.bq.shift();
    completeBuild(world, s, q);
  }
}

function processUnits(world, s, dt) {
  let t = dt;
  while (t > 0 && s.uq.length) {
    const q = s.uq[0];
    const need = q.per - q.t;
    if (need > t) { q.t += t; break; }
    t -= need;
    q.t = 0;
    q.done++;
    if (q.unit === 'marine') s.troops++;
    else s.ships[q.unit] = (s.ships[q.unit] || 0) + 1;
    if (q.done >= q.count) {
      s.uq.shift();
      const f = getFaction(world, s.owner);
      if (f && !f.isBot) pushEvent(world, { type: 'trained', sys: s.id, owner: f.id, unit: q.unit, count: q.count });
    }
  }
}

function moveFleets(world, dt) {
  const arrived = [];
  for (const fl of world.fleets) {
    let move = fl.speed * dt;
    while (move > 0) {
      const a = world.systems[fl.path[fl.leg]];
      const b = world.systems[fl.path[fl.leg + 1]];
      const rem = dist(a, b) - fl.dist;
      if (move < rem) { fl.dist += move; break; }
      move -= rem;
      fl.leg++;
      fl.dist = 0;
      if (fl.leg >= fl.path.length - 1) { arrived.push(fl); break; }
    }
  }
  if (arrived.length) {
    world.fleets = world.fleets.filter((f) => !arrived.includes(f));
    for (const fl of arrived) resolveArrival(world, fl);
  }
}

// Alliances need a bigger slice of the galaxy: +10% for every extra member.
export function teamShareNeeded(share, members) {
  return Math.min(0.95, share + 0.1 * Math.max(0, members - 1));
}

// An empire, or an alliance together, wins by holding enough of the galaxy,
// or by being the last one standing.
function checkVictory(world) {
  if (world.ended) return;
  const teamKey = (fid) => { const al = allianceOf(world, fid); return al ? 'a' + al.id : 'f' + fid; };
  const counts = new Map();
  for (const s of world.systems) {
    if (s.owner == null) continue;
    const k = teamKey(s.owner);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const share = world.victory || VICTORY_SHARE;
  const total = world.systems.length;
  const alive = world.factions.filter((f) => f.alive);
  let key = null;
  for (const [k, n] of counts) if (n >= total * teamShareNeeded(share, alive.filter((f) => teamKey(f.id) === k).length)) key = k;
  const someoneFell = world.factions.some((f) => !f.alive && f.stats.lost > 0);
  if (!key && alive.length && someoneFell && new Set(alive.map((f) => teamKey(f.id))).size === 1) key = teamKey(alive[0].id);
  if (key == null) return;
  const team = alive.filter((f) => teamKey(f.id) === key).map((f) => f.id);
  const n = (fid) => world.systems.filter((s) => s.owner === fid).length;
  const winner = team.slice().sort((a, b) => n(b) - n(a))[0];
  const al = allianceOf(world, winner);
  const name = al && team.length > 1 ? al.name : getFaction(world, winner).name;
  world.ended = { winner, team, name, t: world.time };
  pushEvent(world, { type: 'victory', owner: winner, team, name });
}

export function step(world, realDt) {
  const dt = realDt * world.speed;
  world.time += dt;
  if (world.ended) return;
  for (const s of world.systems) {
    const ms = maxStHp(s);
    if (s.stHp < ms) s.stHp = Math.min(ms, s.stHp + ms * 0.005 * dt);
    const md = maxDefHp(s);
    if (s.defHp < md) s.defHp = Math.min(md, s.defHp + md * 0.005 * dt);
    else if (s.defHp > md) s.defHp = md;
    if (s.owner == null) continue;
    const f = getFaction(world, s.owner);
    const grow = popGrowth(s);
    if (grow > 0) {
      s.popAcc = (s.popAcc || 0) + grow * dt;
      if (s.popAcc >= 1) { const n = Math.floor(s.popAcc); s.troops += n; s.popAcc -= n; }
    }
    const inc = systemIncome(world, s);
    f.credits += inc.c * dt;
    f.metal += inc.m * dt;
    processBuild(world, s, dt);
    processUnits(world, s, dt);
  }
  for (const f of world.factions) {
    if (!f.alive) continue;
    f.credits = Math.max(0, f.credits - factionUpkeep(world, f.id) * dt);
  }
  moveFleets(world, dt);
  tickDiplomacy(world);
  runAI(world);
  checkVictory(world);
}

// Fast-forward real seconds that passed while the app was closed.
// Returns the events that happened, for a "while you were away" report.
export function catchUp(world, realSeconds, { chunk = 5, maxSeconds = 14 * 86400 } = {}) {
  const firstEvent = world.eventSeq;
  let left = Math.min(realSeconds, maxSeconds);
  // Bigger steps for long absences keep it quick; still small enough for battles to make sense.
  const stepSize = Math.max(chunk, Math.min(30 / world.speed, left / 20000));
  while (left > 0) {
    const d = Math.min(stepSize, left);
    step(world, d);
    left -= d;
  }
  return world.events.filter((e) => e.id > firstEvent);
}

// Client-side visual prediction between server updates: moves things smoothly,
// never resolves battles or completes anything (the server is the authority).
export function predict(world, realDt) {
  const dt = realDt * world.speed;
  world.time += dt;
  if (world.ended) return;
  for (const fl of world.fleets) {
    let move = fl.speed * dt;
    while (move > 0 && fl.leg < fl.path.length - 1) {
      const rem = dist(world.systems[fl.path[fl.leg]], world.systems[fl.path[fl.leg + 1]]) - fl.dist;
      if (move < rem) { fl.dist += move; break; }
      if (fl.leg + 1 >= fl.path.length - 1) { fl.dist += rem - 0.01; break; }
      move -= rem;
      fl.leg++;
      fl.dist = 0;
    }
  }
  for (const s of world.systems) {
    if (s.bq.length) s.bq[0].time = Math.max(0, s.bq[0].time - dt);
    if (s.uq.length) s.uq[0].t = Math.min(s.uq[0].per, s.uq[0].t + dt);
  }
  for (const f of world.factions) {
    if (!f.alive) continue;
    const inc = factionIncome(world, f.id);
    f.credits = Math.max(0, f.credits + (inc.c - factionUpkeep(world, f.id)) * dt);
    f.metal += inc.m * dt;
  }
}

