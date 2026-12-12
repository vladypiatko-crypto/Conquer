import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { careerEvent, careerGameEnd, loadCareer, rankOf } = await import('../client/src/game/career.js');

test('conquests give XP, medals and promotions', () => {
  store.clear();
  const first = careerEvent({ type: 'battle', result: 'conquered', att: 1, def: 2 }, 1);
  assert.deepEqual(first.medals, ['firstblood']);
  assert.equal(careerEvent({ type: 'battle', result: 'conquered', att: 2, def: 3 }, 1), null, 'other people\'s wars do not count');
  for (let i = 0; i < 8; i++) careerEvent({ type: 'battle', result: 'conquered', att: 1, def: 2 }, 1);
  const c = loadCareer();
  assert.equal(c.conquests, 9);
  assert.equal(rankOf(c.xp).name, 'CADET');
  const sur = careerEvent({ type: 'capitulated', by: 1, owner: 2 }, 1);
  assert.ok(sur.medals.includes('kingslayer'));
});

test('a war pays out once', () => {
  store.clear();
  const a = careerGameEnd({ key: 'x', win: true, team: 2, kind: 'friends', quick: false, hard: true, share: 0.5 });
  assert.equal(a.gain, 900);
  for (const m of ['victor', 'together', 'giant', 'squad']) assert.ok(a.medals.includes(m), m);
  assert.equal(careerGameEnd({ key: 'x', win: true, team: 2, kind: 'friends' }), null);
  assert.equal(loadCareer().wins, 1);
});
