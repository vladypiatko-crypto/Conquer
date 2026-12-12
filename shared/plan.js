// One-tap attacks: pick the best planet to launch from and send a share of its forces.
import { SHIP_TYPES } from './rules.js';
import {
  ownedSystems, countShips, lanePath, pathLength, fleetSpeed, fleetCapacity, fleetPower,
  systemSpacePower, groundDefense,
} from './world.js';

export const FORCES = [0.25, 0.5, 0.75, 1];

export function scaleForce(ships, force) {
  const out = {};
  for (const t of SHIP_TYPES) {
    const n = ships[t] || 0;
    if (n > 0) out[t] = Math.min(n, Math.ceil(n * force));
  }
  return out;
}

// Predicts how sending `force` (0..1) of a system's ships and marines at a target goes.
export function forecast(world, fromId, targetId, force) {
  const src = world.systems[fromId], dst = world.systems[targetId];
  const path = lanePath(world, fromId, targetId);
  if (!path || countShips(src.ships) === 0) return null;
  const ships = scaleForce(src.ships, force);
  const cap = fleetCapacity(ships);
  const troops = Math.min(cap, Math.ceil(src.troops * force));
  const mine = fleetPower(ships), theirs = systemSpacePower(dst);
  const odds = theirs === 0 ? 1 : mine / (mine + theirs);
  const gd = groundDefense(dst);
  return {
    from: fromId,
    to: targetId,
    ships,
    troops,
    cap,
    eta: pathLength(world, path) / fleetSpeed(ships),
    odds,
    space: theirs === 0 ? 'clear' : odds > 0.62 ? 'win' : odds > 0.45 ? 'risky' : 'lose',
    need: Math.floor(gd) + 1,
    capture: troops > gd,
  };
}

// The best launch point for an attack on `targetId` (or a move to it).
export function planAttack(world, fid, targetId, force) {
  let best = null, bestScore = -Infinity;
  for (const s of ownedSystems(world, fid)) {
    if (s.id === targetId || countShips(s.ships) === 0) continue;
    const f = forecast(world, s.id, targetId, force);
    if (!f) continue;
    const spaceScore = { clear: 3, win: 3, risky: 1.5, lose: 0 }[f.space];
    const score = spaceScore + (f.capture ? 2 : 0) - f.eta / 400;
    if (score > bestScore) { bestScore = score; best = f; }
  }
  return best;
}
