import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWorld, addFaction, applyCommand, step, validStarts, ownedSystems, getFaction,
  allied, relation, peaceBetween, allianceOf, popCap, SHIELD_TIME, settleStart, randomSeed,
} from '../shared/index.js';

// Two empires next to each other with no shields, ready to fight or make friends.
function duo(seed = 42) {
  const world = createWorld({ seed, size: 40, speed: 1 });
  const a = addFaction(world, { name: 'A' });
  const b = addFaction(world, { name: 'B' });
  const sa = validStarts(world)[0];
  settleStart(world, a, sa);
  // B settles two lanes away so fleets have a short trip.
  const near = world.systems[sa].lanes.flatMap((n) => world.systems[n].lanes).find((id) => id !== sa && world.systems[id].owner == null);
  settleStart(world, b, near);
  a.shieldUntil = b.shieldUntil = 0;
  return { world, a, b, sa, sb: near };
}

function run(world, seconds, dt = 1) {
  for (let t = 0; t < seconds; t += dt) step(world, dt);
}

const send = (world, f, from, to, extra = {}) => applyCommand(world, f.id, {
  type: 'send', from, to, ships: { fighter: 2 }, troops: 0, ...extra,
});

test('alliance: propose, accept, reinforce, no friendly fire', () => {
  const { world, a, b, sa, sb } = duo();
  let r = applyCommand(world, a.id, { type: 'propose', to: b.id, kind: 'alliance' });
  assert.ok(r.ok, r.error);
  assert.ok(!applyCommand(world, a.id, { type: 'propose', to: b.id, kind: 'alliance' }).ok, 'no duplicate offers');
  r = applyCommand(world, b.id, { type: 'respond', offer: world.diplo.offers[0].id, accept: true });
  assert.ok(r.ok, r.error);
  assert.ok(allied(world, a.id, b.id));
  assert.equal(relation(world, b.id, a.id), 'ally');
  assert.equal(world.events.at(-1).type, 'alliance');
  // Sending to an ally reinforces instead of attacking.
  const before = world.systems[sb].ships.fighter || 0;
  r = send(world, a, sa, sb, { ships: { fighter: 3 } });
  assert.ok(r.ok, r.error);
  assert.equal(world.fleets.at(-1).mode, 'reinforce');
  run(world, 400);
  assert.equal(world.fleets.length, 0);
  assert.equal(world.systems[sb].owner, b.id);
  assert.equal(world.systems[sb].ships.fighter, before + 3, 'ships joined the ally');
  assert.ok(world.events.some((e) => e.type === 'reinforce'));
  assert.ok(!world.events.some((e) => e.type === 'battle'));
});

test('peace treaty blocks attacks and calls off fleets already underway', () => {
  const { world, a, b, sa, sb } = duo(7);
  assert.ok(send(world, a, sa, sb).ok);
  assert.equal(relation(world, a.id, b.id), 'war', 'launching an attack starts a war');
  assert.ok(applyCommand(world, b.id, { type: 'propose', to: a.id, kind: 'peace' }).ok);
  // A proposing the same thing back accepts it.
  assert.ok(applyCommand(world, a.id, { type: 'propose', to: b.id, kind: 'peace' }).ok);
  assert.ok(peaceBetween(world, a.id, b.id));
  const r = send(world, a, sa, sb);
  assert.ok(!r.ok);
  assert.match(r.error, /peace/);
  run(world, 400);
  assert.ok(world.events.some((e) => e.type === 'calledoff'), 'fleet in flight turned back');
  assert.ok(!world.events.some((e) => e.type === 'battle'));
  run(world, 3700);
  assert.ok(!peaceBetween(world, a.id, b.id), 'peace expires');
});

test('betrayal makes the former allies hostile', () => {
  const { world, a, b } = duo(9);
  applyCommand(world, a.id, { type: 'propose', to: b.id, kind: 'alliance' });
  applyCommand(world, b.id, { type: 'respond', offer: world.diplo.offers[0].id, accept: true });
  assert.ok(applyCommand(world, b.id, { type: 'betray' }).ok);
  assert.ok(!allied(world, a.id, b.id));
  assert.equal(allianceOf(world, a.id), null, 'an alliance of one dissolves');
  assert.equal(relation(world, a.id, b.id), 'war');
  assert.ok(b.betrayedAt != null);
  assert.equal(world.events.at(-1).type, 'betrayal');
});

test('gifts move resources and chat is cleaned and capped', () => {
  const { world, a, b } = duo(11);
  const c0 = b.credits;
  assert.ok(applyCommand(world, a.id, { type: 'gift', to: b.id, c: 100, m: 50 }).ok);
  assert.equal(b.credits, c0 + 100);
  assert.ok(!applyCommand(world, a.id, { type: 'gift', to: b.id, c: 1e9, m: 0 }).ok, 'cannot gift more than you have');
  assert.ok(!applyCommand(world, a.id, { type: 'gift', to: b.id, c: -5, m: 0 }).ok);
  assert.ok(applyCommand(world, a.id, { type: 'chat', text: '  hi\u0007 there   ' + 'x'.repeat(200) }).ok);
  const msg = world.diplo.chat.at(-1);
  assert.equal(msg.from, a.id);
  assert.ok(msg.text.startsWith('hi there xx'));
  assert.ok(msg.text.length <= 80);
  assert.ok(!applyCommand(world, a.id, { type: 'chat', text: '   ' }).ok);
  world.ended = { winner: a.id, team: [a.id], name: 'A' };
  assert.ok(applyCommand(world, b.id, { type: 'chat', text: 'gg' }).ok, 'chat still works after the war');
});

test('allies win together', () => {
  const { world, a, b } = duo(13);
  applyCommand(world, a.id, { type: 'propose', to: b.id, kind: 'alliance' });
  applyCommand(world, b.id, { type: 'respond', offer: world.diplo.offers[0].id, accept: true });
  world.victory = 0.5;
  const free = world.systems.filter((s) => s.owner == null);
  // A duo needs 60% when a lone empire needs 50%.
  const need = Math.ceil(world.systems.length * 0.6) - 2;
  free.slice(0, need - 1).forEach((s, i) => { s.owner = i % 2 ? a.id : b.id; });
  step(world, 0.1);
  assert.ok(!world.ended, 'not quite enough together');
  free[need - 1].owner = a.id;
  step(world, 0.1);
  assert.ok(world.ended, 'war is over');
  assert.deepEqual(world.ended.team.slice().sort(), [a.id, b.id].sort());
  assert.equal(world.ended.name, allianceOf(world, a.id).name);
});

test('taking the capital of a broken empire makes it capitulate', () => {
  const { world, a, b, sa, sb } = duo(17);
  // B once ruled 6 worlds and is down to its capital plus one.
  b.peak = 6;
  const extra = world.systems[sb].lanes.find((id) => world.systems[id].owner == null && id !== sa);
  world.systems[extra].owner = b.id;
  world.systems[extra].ships = { cruiser: 6 };
  world.systems[sb].ships = {};
  world.systems[sb].troops = 1;
  world.systems[sa].ships = { frigate: 20, transport: 4 };
  world.systems[sa].troops = 60;
  const r = applyCommand(world, a.id, { type: 'send', from: sa, to: sb, ships: { frigate: 20, transport: 4 }, troops: 60 });
  assert.ok(r.ok, r.error);
  run(world, 600);
  const cap = world.events.find((e) => e.type === 'capitulated');
  assert.ok(cap, 'B capitulated');
  assert.equal(world.systems[extra].owner, a.id, 'remaining worlds go to the conqueror');
  assert.equal(world.systems[extra].ships.cruiser, 3, 'half the fleet surrenders');
  assert.ok(!getFaction(world, b.id).alive);
});

test('losing the capital while still big costs a third of the army', () => {
  const { world, a, b, sa, sb } = duo(19);
  b.peak = 3;
  const others = world.systems.filter((s) => s.owner == null && s.id !== sa).slice(0, 4);
  for (const s of others) { s.owner = b.id; s.ships = { fighter: 9 }; s.troops = 9; }
  world.systems[sb].ships = {};
  world.systems[sb].troops = 1;
  world.systems[sa].ships = { frigate: 20, transport: 4 };
  world.systems[sa].troops = 60;
  assert.ok(applyCommand(world, a.id, { type: 'send', from: sa, to: sb, ships: { frigate: 20, transport: 4 }, troops: 60 }).ok);
  for (let t = 0; t < 600 && world.systems[sb].owner !== a.id; t++) step(world, 1);
  assert.ok(world.events.some((e) => e.type === 'capital_lost'));
  for (const s of others) {
    if (s.owner !== b.id) continue;
    assert.equal(s.ships.fighter, 6, 'a third of the ships desert');
  }
  assert.ok(getFaction(world, b.id).alive);
  assert.notEqual(b.capital, sb, 'capital moved');
});

test('marines grow on their own up to a cap that towns raise', () => {
  const { world, sa } = duo(23);
  const sys = world.systems[sa];
  sys.troops = 0;
  const cap = popCap(sys);
  assert.ok(cap > 12);
  run(world, 60);
  assert.ok(sys.troops > 0 && sys.troops < cap, `grew to ${sys.troops}`);
  run(world, 20000, 10);
  assert.ok(sys.troops <= cap + 1, 'stops at the cap');
  sys.buildings.push({ type: 'town', level: 5, x: 0, y: 0 });
  assert.ok(popCap(sys) > cap, 'towns raise the cap');
});

test('CPUs answer offers, honor alliances and never hit their allies', () => {
  const world = createWorld({ seed: 5150, size: 48, speed: 1 });
  const me = addFaction(world, { name: 'Me' });
  for (let i = 0; i < 5; i++) addFaction(world, { name: 'CPU' + i, isBot: true, difficulty: 'hard' });
  step(world, 0.01);
  applyCommand(world, me.id, { type: 'start', sys: validStarts(world)[0] });
  const bots = world.factions.filter((f) => f.isBot);
  applyCommand(world, me.id, { type: 'propose', to: bots[0].id, kind: 'alliance' });
  applyCommand(world, me.id, { type: 'propose', to: bots[1].id, kind: 'peace' });
  run(world, 10);
  assert.equal(world.diplo.offers.filter((o) => o.from === me.id).length, 0, 'CPUs answered');
  assert.ok(world.events.some((e) => e.type === 'alliance' || e.type === 'declined'));
  let friendlyFire = 0;
  let seq = world.eventSeq;
  for (let t = 0; t < 4 * 3600; t += 2) {
    step(world, 2);
    for (const e of world.events) {
      if (e.id <= seq || e.type !== 'battle' || e.def == null) continue;
      if (allied(world, e.att, e.def) || peaceBetween(world, e.att, e.def)) friendlyFire++;
    }
    seq = world.eventSeq;
    if (world.ended) break;
  }
  assert.equal(friendlyFire, 0);
  const kinds = new Set(world.events.map((e) => e.type));
  console.log('diplomacy events seen:', [...kinds].join(', '), '| alliances:', world.diplo.alliances.map((a) => a.name + '(' + a.members.length + ')').join(', '));
});

test('taking over a CPU empire works when the galaxy is full', () => {
  const world = createWorld({ seed: randomSeed(), size: 30, speed: 1 });
  const bot = addFaction(world, { name: 'Bot', isBot: true });
  step(world, 0.01);
  for (const s of world.systems) if (s.owner == null) s.owner = bot.id;
  const me = addFaction(world, { name: 'Me' });
  const r = applyCommand(world, me.id, { type: 'adopt', faction: bot.id });
  assert.ok(r.ok, r.error);
  assert.ok(me.alive && me.shieldUntil > world.time && me.shieldUntil <= world.time + SHIELD_TIME);
  assert.equal(ownedSystems(world, me.id).length, 30);
});

test('one-tap attack planning picks a launch point and predicts the outcome', async () => {
  const { planAttack, forecast, scaleForce } = await import('../shared/index.js');
  const { world, a, sa, sb } = duo(29);
  world.systems[sa].ships = { fighter: 10, transport: 2 };
  world.systems[sa].troops = 40;
  world.systems[sb].ships = {};
  world.systems[sb].troops = 5;
  assert.deepEqual(scaleForce({ fighter: 10, transport: 3 }, 0.25), { fighter: 3, transport: 1 });
  const p = planAttack(world, a.id, sb, 0.5);
  assert.equal(p.from, sa);
  assert.equal(p.space, 'clear');
  assert.equal(p.troops, 20);
  assert.ok(p.capture && p.need <= 20);
  const weak = forecast(world, sa, sb, 0.25);
  assert.equal(weak.troops, 10);
  const r = applyCommand(world, a.id, { type: 'send', from: p.from, to: p.to, ships: p.ships, troops: p.troops });
  assert.ok(r.ok, r.error);
  run(world, 600);
  assert.equal(world.systems[sb].owner, a.id);
});
