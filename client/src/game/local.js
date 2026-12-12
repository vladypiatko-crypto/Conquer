// Solo game: the whole galaxy simulates on the phone, saves itself,
// and fast-forwards whatever happened while the app was closed.
import {
  createWorld, addFaction, step, catchUp, applyCommand, randomSeed, BOT_NAMES, SPEEDS,
} from '../../../shared/index.js';

const KEYS = { solo: 'conquer.solo.v2', quick: 'conquer.quick.v1' };
const STEP = 0.25;

export class LocalSource {
  constructor(world, myId, slot = 'solo') {
    this.kind = 'solo';
    this.slot = slot;
    this.key = KEYS[slot] || KEYS.solo;
    this.world = world;
    this.myId = myId;
    this.listeners = [];
    this.awayListeners = [];
    this.lastSeq = world.eventSeq;
    this.acc = 0;
    this.saveT = 0;
    this.lastReal = Date.now();
    this.pendingAway = null;
  }

  static create({ name = 'You', size = 48, bots = 5, difficulty = 'normal', speed = 'fast', victory = 0.7, slot = 'solo' }) {
    const world = createWorld({ name: 'Solo', seed: randomSeed(), size, speed: SPEEDS[speed].mult, mode: 'solo', victory });
    world.settings = { size, bots, difficulty, speed, victory, slot };
    const me = addFaction(world, { name, isBot: false, color: '#3fa9ff' });
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    for (let i = 0; i < bots; i++) addFaction(world, { name: names[i], isBot: true, difficulty });
    // Let the CPUs pick homeworlds first so the player sees the board.
    step(world, 0.01);
    const src = new LocalSource(world, me.id, slot);
    src.save();
    return src;
  }

  static hasSave(slot = 'solo') {
    try { return !!localStorage.getItem(KEYS[slot]); } catch { return false; }
  }

  static clearSave(slot = 'solo') { localStorage.removeItem(KEYS[slot]); }

  static load(slot = 'solo') {
    const raw = localStorage.getItem(KEYS[slot]);
    if (!raw) return null;
    const data = JSON.parse(raw);
    const src = new LocalSource(data.world, data.myId, slot);
    const away = (Date.now() - data.savedAt) / 1000;
    if (away > 2) src.fastForward(away);
    return src;
  }

  save() {
    try {
      localStorage.setItem(this.key, JSON.stringify({ world: this.world, myId: this.myId, savedAt: Date.now() }));
    } catch (e) {
      console.warn('save failed', e);
    }
  }

  fastForward(seconds) {
    const before = this.world.factions.find((f) => f.id === this.myId);
    const snap = { credits: before.credits, metal: before.metal };
    const events = catchUp(this.world, seconds);
    this.lastSeq = this.world.eventSeq;
    const after = this.world.factions.find((f) => f.id === this.myId);
    this.pendingAway = { seconds, events, credits: after.credits - snap.credits, metal: after.metal - snap.metal };
    for (const fn of this.awayListeners) fn(this.pendingAway);
    this.save();
  }

  onEvent(fn) { this.listeners.push(fn); }
  onAway(fn) {
    this.awayListeners.push(fn);
    if (this.pendingAway) fn(this.pendingAway);
  }

  dispatch() {
    const evs = this.world.events.filter((e) => e.id > this.lastSeq);
    this.lastSeq = this.world.eventSeq;
    for (const e of evs) for (const fn of this.listeners) fn(e);
  }

  tick() {
    const now = Date.now();
    const el = (now - this.lastReal) / 1000;
    this.lastReal = now;
    if (el > 4) {
      // The app was in the background: catch up instead of stepping.
      this.dispatch();
      this.fastForward(el);
      return;
    }
    this.acc += el;
    while (this.acc >= STEP) {
      step(this.world, STEP);
      this.acc -= STEP;
    }
    this.dispatch();
    this.saveT += el;
    if (this.saveT > 5) { this.saveT = 0; this.save(); }
  }

  command(cmd) {
    const r = applyCommand(this.world, this.myId, cmd);
    this.dispatch();
    if (r.ok) this.save();
    return Promise.resolve(r);
  }

  close() { this.save(); }
}
