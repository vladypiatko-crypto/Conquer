import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateGalaxy, createWorld, addFaction, applyCommand, step, catchUp, validStarts,
  hopDistances, ownedSystems, buildingLevel, countShips, lanePath, surface, frontierTiles, networks,
  yieldMult, systemIncome, TILE, isBuildable,
} from '../shared/index.js';

function setup(seed = 42, size = 40) {
  const world = createWorld({ seed, size, speed: 1 });
  const me = addFaction(world, { name: 'Me' });
  return { world, me };
}

function run(world, seconds, dt = 1) {
  for (let t = 0; t < seconds; t += dt) step(world, dt);
}

test('galaxy is deterministic and fully connected', () => {
  const a = generateGalaxy({ seed: 7, count: 48 });
  const b = generateGalaxy({ seed: 7, count: 48 });
  assert.equal(a.systems.length, 48);
  assert.deepEqual(a.lanes, b.lanes);
  const world = { systems: a.systems };
  const h = hopDistances(world, [0]);
  assert.ok(h.every((x) => x < Infinity), 'every system reachable');
  assert.equal(new Set(a.systems.map((s) => s.name)).size, 48, 'unique names');
});

test('choosing a homeworld gives a starting empire', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  assert.ok(applyCommand(world, me.id, { type: 'start', sys: start }).ok);
  const sys = world.systems[start];
  assert.equal(sys.owner, me.id);
  assert.equal(me.capital, start);
  assert.ok(buildingLevel(sys, 'shipyard') === 1);
  assert.ok(!applyCommand(world, me.id, { type: 'start', sys: start }).ok, 'cannot start twice');
});

test('building completes after its build time and pays income', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const sys = world.systems[start];
  const spot = frontierTiles(sys)[0];
  const sv = surface(sys);
  const x = spot % sv.w, y = Math.floor(spot / sv.w);
  const c0 = me.credits;
  const r = applyCommand(world, me.id, { type: 'build', sys: start, x, y, building: 'town' });
  assert.ok(r.ok, r.error);
  assert.ok(me.credits < c0);
  const slot = sys.bq[0].slot;
  run(world, 44);
  assert.ok(!sys.buildings[slot], 'not finished yet');
  run(world, 2);
  assert.deepEqual(sys.buildings[slot], { type: 'town', level: 1, x, y });
  assert.ok(!applyCommand(world, me.id, { type: 'build', sys: start, x, y, building: 'factory' }).ok, 'tile is taken');
  const r2 = applyCommand(world, me.id, { type: 'upgrade', sys: start, slot });
  assert.ok(r2.ok, r2.error);
  run(world, 80);
  assert.equal(sys.buildings[slot].level, 2);
});

test('cannot build without resources', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  me.credits = 0;
  const sys = world.systems[start];
  const spot = frontierTiles(sys)[0];
  const w = surface(sys).w;
  assert.equal(applyCommand(world, me.id, { type: 'build', sys: start, x: spot % w, y: Math.floor(spot / w), building: 'town' }).ok, false);
});

test('training delivers units one by one', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const sys = world.systems[start];
  const before = sys.ships.fighter;
  assert.ok(applyCommand(world, me.id, { type: 'train', sys: start, unit: 'fighter', count: 3 }).ok);
  run(world, 13);
  assert.equal(sys.ships.fighter, before + 1);
  run(world, 30);
  assert.equal(sys.ships.fighter, before + 3);
  assert.ok(!applyCommand(world, me.id, { type: 'train', sys: start, unit: 'cruiser', count: 1 }).ok, 'locked by shipyard level');
});

test('fleet with marines conquers a weak neutral system', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const home = world.systems[start];
  const target = world.systems[home.lanes[0]];
  target.ships = {};
  target.troops = 5;
  target.buildings = [];
  target.defHp = 0;
  home.ships = { fighter: 10, transport: 2 };
  home.troops = 30;
  const r = applyCommand(world, me.id, { type: 'send', from: start, to: target.id, ships: { fighter: 10, transport: 2 }, troops: 30 });
  assert.ok(r.ok, r.error);
  assert.equal(world.fleets.length, 1);
  run(world, 400);
  assert.equal(target.owner, me.id);
  const ev = world.events.find((e) => e.type === 'battle');
  assert.equal(ev.result, 'conquered');
  assert.ok(target.troops > 0);
});

test('weak fleet is destroyed by a strong defense', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const home = world.systems[start];
  const target = world.systems[home.lanes[0]];
  target.ships = { cruiser: 10 };
  home.ships = { fighter: 2 };
  applyCommand(world, me.id, { type: 'send', from: start, to: target.id, ships: { fighter: 2 }, troops: 0 });
  run(world, 400);
  assert.equal(target.owner, null);
  const ev = world.events.find((e) => e.type === 'battle');
  assert.equal(ev.result, 'destroyed');
});

test('marines need room in ships', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const home = world.systems[start];
  const r = applyCommand(world, me.id, { type: 'send', from: start, to: home.lanes[0], ships: { fighter: 2 }, troops: 5 });
  assert.equal(r.ok, false);
});

test('fleets route along hyperlanes', () => {
  const { world } = setup();
  const path = lanePath(world, 0, world.systems.length - 1);
  assert.ok(path && path.length >= 2);
  for (let i = 0; i < path.length - 1; i++) assert.ok(world.systems[path[i]].lanes.includes(path[i + 1]));
});

test('CPU empires expand and fight for hours without breaking', () => {
  const world = createWorld({ seed: 99, size: 48, speed: 1 });
  for (let i = 0; i < 6; i++) addFaction(world, { name: 'Bot' + i, isBot: true, difficulty: ['easy', 'normal', 'hard'][i % 3] });
  run(world, 3 * 3600, 2);
  const owned = world.systems.filter((s) => s.owner != null).length;
  assert.ok(owned > 12, `bots should expand (owned ${owned})`);
  for (const f of world.factions) {
    assert.ok(Number.isFinite(f.credits) && Number.isFinite(f.metal));
  }
  const battles = world.events.filter((e) => e.type === 'battle').length + world.factions.reduce((a, f) => a + f.stats.conquered, 0);
  assert.ok(battles > 5, 'there was fighting');
  for (const s of world.systems) {
    for (const v of Object.values(s.ships)) assert.ok(v >= 0);
    assert.ok(s.troops >= 0);
  }
});

test('save, load and catch up while the phone is off', () => {
  const world = createWorld({ seed: 5, size: 30, speed: 1 });
  const me = addFaction(world, { name: 'Me' });
  for (let i = 0; i < 3; i++) addFaction(world, { name: 'Bot' + i, isBot: true });
  applyCommand(world, me.id, { type: 'start', sys: validStarts(world)[0] });
  run(world, 60);
  const loaded = JSON.parse(JSON.stringify(world));
  const credits = loaded.factions[0].credits;
  const t0 = Date.now();
  const events = catchUp(loaded, 8 * 3600);
  assert.ok(Date.now() - t0 < 15000, 'catch-up is fast');
  assert.ok(loaded.time >= world.time + 8 * 3600 - 1);
  assert.ok(Array.isArray(events));
  const meNow = loaded.factions[0];
  assert.ok(meNow.credits > credits || !meNow.alive, 'earned money while away');
});

test('surfaces are deterministic and the landing zone is solid ground', () => {
  const { world } = setup();
  for (const sys of world.systems) {
    const a = surface(sys), b = surface({ ...sys });
    assert.deepEqual([...a.tiles], [...b.tiles]);
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      assert.equal(a.tiles[(a.cy + dy) * a.w + a.cx + dx], TILE.LAND);
    }
  }
});

test('roads connect far buildings and connected towns earn more', () => {
  const { world, me } = setup();
  const start = validStarts(world)[0];
  applyCommand(world, me.id, { type: 'start', sys: start });
  const sys = world.systems[start];
  const sv = surface(sys);
  me.credits = me.metal = 1e6;
  // Find a free buildable tile two steps right of the hub area, with buildable ground between.
  const occupied = new Set([sv.hub, ...sys.buildings.map((b) => b.y * sv.w + b.x)]);
  let far = null;
  for (let i = 0; i < sv.tiles.length && !far; i++) {
    const x = i % sv.w, y = Math.floor(i / sv.w);
    if (!isBuildable(sv.tiles[i]) || occupied.has(i)) continue;
    const nearNet = [...occupied].some((o) => Math.abs((o % sv.w) - x) + Math.abs(Math.floor(o / sv.w) - y) <= 1);
    if (nearNet) continue;
    // Walk a straight road back toward the hub column/row.
    const path = [];
    let cx = x, cy = y, ok = true;
    while (!(Math.abs(cx - sv.cx) + Math.abs(cy - sv.cy) <= 1)) {
      if (cx !== sv.cx) cx += Math.sign(sv.cx - cx); else cy += Math.sign(sv.cy - cy);
      const j = cy * sv.w + cx;
      if (occupied.has(j)) break;
      if (!isBuildable(sv.tiles[j])) { ok = false; break; }
      path.push(j);
    }
    if (ok) far = { x, y, path };
  }
  assert.ok(far, 'found a spot to test');
  assert.ok(applyCommand(world, me.id, { type: 'build', sys: start, x: far.x, y: far.y, building: 'town' }).ok);
  for (let t = 0; t < 50; t++) step(world, 1);
  const slot = sys.buildings.findIndex((b) => b && b.x === far.x && b.y === far.y);
  assert.ok(slot >= 0);
  assert.equal(networks(sys).per[slot].connected, false, 'lonely town starts disconnected');
  const lonely = yieldMult(sys, slot);
  const r = applyCommand(world, me.id, { type: 'road', sys: start, tiles: far.path });
  assert.ok(r.ok, r.error);
  assert.equal(networks(sys).per[slot].connected, true, 'road links it to the hub');
  assert.ok(yieldMult(sys, slot) > lonely, 'connected town earns more');
  const before = systemIncome(world, sys).c;
  assert.ok(applyCommand(world, me.id, { type: 'demolish', sys: start, x: far.path[0] % sv.w, y: Math.floor(far.path[0] / sv.w) }).ok);
  assert.ok(systemIncome(world, sys).c < before, 'cutting the road hurts income');
});
