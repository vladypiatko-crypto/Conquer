// Play with friends, no server needed. Phones talk to each other directly over WebRTC;
// a free public matchmaker (the PeerJS broker) only introduces them.
//
// Whoever opens a game first hosts it: their phone runs the galaxy and the others send
// commands and get the state every second. Everyone keeps a copy of the galaxy, so when
// the host leaves, the next player to notice takes over and the war just carries on.
import { Peer } from 'peerjs';
import {
  createWorld, addFaction, step, catchUp, applyCommand, dynamicState, applyDynamic, predict,
  randomSeed, hashString, BOT_NAMES, SPEEDS, getFaction,
} from '../../../shared/index.js';
import { profile } from './remote.js';

const ROOM_PREFIX = 'cq-conquer-universe-';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CHUNK = 15000;
const MAX_MSG = 4 * 1024 * 1024;
const STEP = 0.25;
const ROOMS_KEY = 'conquer.rooms';
const HOST_SILENCE = 7000; // ms without word from the host before we assume it is gone
const GUEST_SILENCE = 15000;

export function newCode() {
  let c = '';
  for (let i = 0; i < 6; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
  return c;
}

export function cleanCode(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

// Your identity in friend games. Derived from your device token, which never leaves the phone.
export function playerId() {
  return 'p2p:' + hashString(profile().token + ':friends').toString(36);
}

function peerOptions() {
  // Tests (or anyone self-hosting a broker) can point at another PeerJS server.
  let o = null;
  try { o = JSON.parse(localStorage.getItem('conquer.peer') || 'null'); } catch { /* default broker */ }
  return { debug: 0, ...(o || {}) };
}

// ---------- the list of friend games on this phone ----------
export function listRooms() {
  try { return JSON.parse(localStorage.getItem(ROOMS_KEY) || '[]'); } catch { return []; }
}

function rememberRoom(code, patch) {
  const rooms = listRooms().filter((r) => r.code !== code);
  const old = listRooms().find((r) => r.code === code) || { code };
  rooms.unshift({ ...old, ...patch, code, last: Date.now() });
  localStorage.setItem(ROOMS_KEY, JSON.stringify(rooms.slice(0, 12)));
}

export function forgetRoom(code) {
  localStorage.setItem(ROOMS_KEY, JSON.stringify(listRooms().filter((r) => r.code !== code)));
  localStorage.removeItem('conquer.room.' + code);
}

function loadSnapshot(code) {
  try { return JSON.parse(localStorage.getItem('conquer.room.' + code) || 'null'); } catch { return null; }
}

// ---------- a message pipe over a PeerJS data connection, with chunking ----------
class Link {
  constructor(conn) {
    this.conn = conn;
    this.parts = new Map();
    this.seq = 0;
    this.onmessage = () => {};
    this.onclose = () => {};
    conn.on('data', (d) => this.receive(d));
    conn.on('close', () => this.onclose());
    conn.on('error', () => this.onclose());
  }

  send(obj) {
    if (!this.conn.open) return;
    const s = JSON.stringify(obj);
    if (s.length <= CHUNK) { this.conn.send(s); return; }
    const id = ++this.seq, n = Math.ceil(s.length / CHUNK);
    for (let i = 0; i < n; i++) this.conn.send(`\u0001${id}|${i}|${n}|${s.slice(i * CHUNK, (i + 1) * CHUNK)}`);
  }

  receive(d) {
    if (typeof d !== 'string') return;
    let text = d;
    if (d.charCodeAt(0) === 1) {
      // Chunk: \u0001<id>|<index>|<count>|<body>
      const a = d.indexOf('|'), b = d.indexOf('|', a + 1), c = d.indexOf('|', b + 1);
      if (a < 0 || b < 0 || c < 0) return;
      const id = Number(d.slice(1, a)), i = Number(d.slice(a + 1, b)), n = Number(d.slice(b + 1, c));
      const body = d.slice(c + 1);
      if (!(Number.isInteger(n) && n > 0 && n * CHUNK <= MAX_MSG && Number.isInteger(i) && i >= 0 && i < n)) return;
      let p = this.parts.get(id);
      if (!p) { p = { n, got: 0, arr: new Array(n) }; this.parts.set(id, p); }
      if (p.arr[i] == null) { p.arr[i] = body; p.got++; }
      if (p.got < p.n) return;
      this.parts.delete(id);
      text = p.arr.join('');
    }
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (msg && typeof msg === 'object') this.onmessage(msg);
  }

  close() { try { this.conn.close(); } catch { /* already gone */ } }
}

function waitPeer(peer, ms = 15000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { cleanup(); reject(Object.assign(new Error('Could not reach the matchmaker. Check your internet.'), { type: 'timeout' })); }, ms);
    const onOpen = () => { cleanup(); resolve(); };
    const onErr = (e) => { cleanup(); reject(e); };
    const cleanup = () => { clearTimeout(t); peer.off('open', onOpen); peer.off('error', onErr); };
    peer.on('open', onOpen);
    peer.on('error', onErr);
  });
}

export class FriendSource {
  constructor(code, name) {
    this.kind = 'friends';
    this.code = code;
    this.name = name;
    this.pid = playerId();
    this.role = null; // 'host' | 'guest'
    this.world = null;
    this.myId = null;
    this.online = new Set();
    this.listeners = [];
    this.statusListeners = [];
    this.worldListeners = [];
    this.awayListeners = [];
    this.pendingAway = null;
    this.peer = null;
    this.hostLink = null;
    this.guests = new Map();
    this.pending = new Map();
    this.reqId = 0;
    this.lastSeq = 0;
    this.closed = false;
    this.acc = 0;
    this.sendT = 0;
    this.saveT = 0;
    this.lastReal = Date.now();
  }

  onEvent(fn) { this.listeners.push(fn); }
  onStatus(fn) { this.statusListeners.push(fn); }
  onWorld(fn) { this.worldListeners.push(fn); }
  onAway(fn) {
    this.awayListeners.push(fn);
    if (this.pendingAway) fn(this.pendingAway);
  }

  status(s) { this.statusNow = s; for (const fn of this.statusListeners) fn(s); }

  // ---------- starting ----------
  static async create({ name, size = 40, bots = 3, difficulty = 'normal', speed = 'fast', victory = 0.7 }) {
    const code = newCode();
    const world = createWorld({ name: 'Galaxy ' + code, seed: randomSeed(), size, speed: SPEEDS[speed].mult, mode: 'friends', victory });
    world.settings = { size, bots, difficulty, speed, victory };
    world.room = code;
    const src = new FriendSource(code, name);
    addFaction(world, { name, isBot: false, userId: src.pid });
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    for (let i = 0; i < bots; i++) addFaction(world, { name: names[i], isBot: true, difficulty });
    step(world, 0.01);
    await src.becomeHost(world, Date.now());
    return src;
  }

  // Open a friend game: join whoever is hosting, or host it ourselves from our copy.
  static async open(code, name) {
    const src = new FriendSource(code, name);
    await src.connectOrHost(true);
    return src;
  }

  async connectOrHost(first = false) {
    try {
      await this.joinAsGuest();
      return;
    } catch (e) {
      if (e.type !== 'peer-unavailable') throw e;
    }
    const snap = loadSnapshot(this.code);
    if (!snap) {
      throw new Error(first
        ? `Nobody is hosting ${this.code} right now. Ask your friend to open the game, then try again.`
        : 'The host left and this phone has no copy of the galaxy yet.');
    }
    try {
      await this.becomeHost(snap.world, snap.savedAt);
    } catch (e) {
      // Someone else grabbed the host seat a moment before us: join them.
      if (e.type === 'unavailable-id') return this.joinAsGuest();
      throw e;
    }
  }

  dropPeer() {
    if (this.hostLink) { this.hostLink.onclose = () => {}; this.hostLink.close(); this.hostLink = null; }
    for (const g of this.guests.values()) { g.link.onclose = () => {}; g.link.close(); }
    this.guests.clear();
    if (this.peer) { try { this.peer.destroy(); } catch { /* fine */ } this.peer = null; }
  }

  setWorld(world) {
    this.world = world;
    for (const fn of this.worldListeners) fn(world);
  }

  // ---------- host ----------
  async becomeHost(world, savedAt) {
    this.dropPeer();
    const peer = new Peer(ROOM_PREFIX + this.code, peerOptions());
    this.peer = peer;
    await waitPeer(peer);
    this.role = 'host';
    let me = world.factions.find((f) => f.userId === this.pid && !f.retired);
    if (!me) me = addFaction(world, { name: this.name, isBot: false, userId: this.pid });
    me.name = this.name;
    this.myId = me.id;
    this.lastSeq = world.eventSeq;
    const away = (Date.now() - savedAt) / 1000;
    this.setWorld(world);
    if (away > 3) this.fastForward(away);
    this.lastReal = Date.now();
    this.online = new Set([this.myId]);
    peer.on('connection', (conn) => this.acceptGuest(conn));
    peer.on('disconnected', () => {
      // Lost the matchmaker (not the friends already connected). Get our seat back.
      if (!this.closed && this.peer === peer) setTimeout(() => { if (!peer.destroyed) peer.reconnect(); }, 1500);
    });
    peer.on('error', (e) => {
      if (e.type === 'unavailable-id' && this.peer === peer && !this.closed) {
        // While we were away someone else became host: join them instead.
        this.status('reconnecting');
        this.connectOrHost().then(() => this.status(this.role === 'host' ? 'host' : 'online')).catch(() => this.status('offline'));
      }
    });
    this.save();
    this.status('host');
  }

  acceptGuest(conn) {
    conn.on('open', () => {
      const link = new Link(conn);
      const g = { link, factionId: null, budget: 20, seen: Date.now() };
      this.guests.set(conn.peer, g);
      link.onclose = () => {
        this.guests.delete(conn.peer);
        if (g.factionId != null) this.online.delete(g.factionId);
      };
      link.onmessage = (msg) => this.fromGuest(g, msg);
    });
  }

  fromGuest(g, msg) {
    const w = this.world;
    g.seen = Date.now();
    if (msg.t === 'ping') return;
    if (msg.t === 'hello') {
      const pid = String(msg.pid || '').slice(0, 40);
      const name = String(msg.name || '').replace(/[^\p{L}\p{N} _.\-!?']/gu, '').trim().slice(0, 16) || 'Commander';
      if (!pid.startsWith('p2p:')) return g.link.send({ t: 'error', error: 'Bad hello' });
      let f = w.factions.find((x) => x.userId === pid && !x.retired);
      if (!f) f = addFaction(w, { name, isBot: false, userId: pid });
      f.name = name;
      g.factionId = f.id;
      this.online.add(f.id);
      g.link.send({ t: 'joined', world: w, you: f.id, worldKey: 'p2p:' + this.code + ':' + w.seed, online: [...this.online] });
      return;
    }
    if (msg.t === 'cmd') {
      if (g.factionId == null) return g.link.send({ t: 'ack', id: msg.id, r: { ok: false, error: 'Say hello first' } });
      if (g.budget-- <= 0) return g.link.send({ t: 'ack', id: msg.id, r: { ok: false, error: 'Slow down, commander' } });
      let r;
      try { r = applyCommand(w, g.factionId, msg.cmd); } catch (e) { console.error(e); r = { ok: false, error: 'Host error' }; }
      g.link.send({ t: 'ack', id: msg.id, r });
      if (r.ok) { this.dispatch(); g.link.send(this.stateMsg(g.factionId)); }
    }
  }

  stateMsg(you) {
    return { t: 'state', s: dynamicState(this.world), you, online: [...this.online] };
  }

  broadcast() {
    const now = Date.now();
    for (const [key, g] of this.guests) {
      if (now - g.seen > GUEST_SILENCE) {
        // Their phone went quiet: let them go (they can rejoin any time).
        this.guests.delete(key);
        if (g.factionId != null) this.online.delete(g.factionId);
        g.link.onclose = () => {};
        g.link.close();
        continue;
      }
      g.budget = 20;
      if (g.factionId != null) g.link.send(this.stateMsg(g.factionId));
    }
  }

  fastForward(seconds) {
    const me = getFaction(this.world, this.myId);
    const snap = me ? { credits: me.credits, metal: me.metal } : null;
    const events = catchUp(this.world, seconds);
    this.lastSeq = this.world.eventSeq;
    if (me) {
      this.pendingAway = { seconds, events, credits: me.credits - snap.credits, metal: me.metal - snap.metal };
      for (const fn of this.awayListeners) fn(this.pendingAway);
    }
  }

  // ---------- guest ----------
  async joinAsGuest() {
    this.dropPeer();
    const peer = new Peer(undefined, peerOptions());
    this.peer = peer;
    await waitPeer(peer);
    const conn = peer.connect(ROOM_PREFIX + this.code, { reliable: true, serialization: 'raw' });
    const link = await new Promise((resolve, reject) => {
      const t = setTimeout(() => { cleanup(); reject(Object.assign(new Error('Could not connect to the host. Try again.'), { type: 'timeout' })); }, 20000);
      const onErr = (e) => { cleanup(); reject(e); };
      const onOpen = () => { cleanup(); resolve(new Link(conn)); };
      const cleanup = () => { clearTimeout(t); peer.off('error', onErr); conn.off('open', onOpen); };
      peer.on('error', onErr);
      conn.on('open', onOpen);
    });
    this.hostLink = link;
    this.role = 'guest';
    const joined = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('The host did not answer.')), 20000);
      link.onmessage = (msg) => {
        if (msg.t === 'joined') { clearTimeout(t); resolve(); }
        if (msg.t === 'error') { clearTimeout(t); reject(new Error(msg.error)); }
        this.fromHost(msg);
      };
    });
    link.onclose = () => this.hostLost(link);
    this.lastHostMsg = Date.now();
    const handle = link.onmessage;
    link.onmessage = (msg) => { this.lastHostMsg = Date.now(); handle(msg); };
    link.send({ t: 'hello', pid: this.pid, name: this.name });
    await joined;
    this.status('online');
  }

  fromHost(msg) {
    if (msg.t === 'joined') {
      this.myId = msg.you;
      this.online = new Set(msg.online || []);
      const seenKey = 'conquer.seen.' + msg.worldKey;
      const seen = Number(localStorage.getItem(seenKey) || 0);
      const me = this.myId;
      const mine = msg.world.events.filter((e) => e.id > seen && (e.att === me || e.def === me || e.owner === me || e.by === me || e.to === me));
      this.seenKey = seenKey;
      this.lastSeq = msg.world.eventSeq;
      localStorage.setItem(seenKey, String(this.lastSeq));
      this.setWorld(msg.world);
      if (seen && mine.length) {
        this.pendingAway = { seconds: null, events: mine };
        for (const fn of this.awayListeners) fn(this.pendingAway);
      }
      this.save();
    } else if (msg.t === 'state' && this.world) {
      applyDynamic(this.world, msg.s);
      if (msg.you != null) this.myId = msg.you;
      if (msg.online) this.online = new Set(msg.online);
      this.dispatch();
      if (this.seenKey) localStorage.setItem(this.seenKey, String(this.lastSeq));
    } else if (msg.t === 'ack') {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); p(msg.r); }
    }
  }

  // The host went away: find the new host, or become it.
  async hostLost(link) {
    if (this.closed || this.hostLink !== link) return;
    this.hostLink = null;
    this.save();
    this.status('reconnecting');
    for (let attempt = 0; !this.closed; attempt++) {
      await new Promise((r) => setTimeout(r, 800 + Math.random() * 2200));
      if (this.closed) return;
      try {
        await this.connectOrHost();
        this.status(this.role === 'host' ? 'host' : 'online');
        return;
      } catch (e) {
        console.warn('reconnect failed', e);
        if (attempt > 6) { this.status('offline'); await new Promise((r) => setTimeout(r, 10000)); }
      }
    }
  }

  // ---------- shared ----------
  dispatch() {
    const evs = this.world.events.filter((e) => e.id > this.lastSeq);
    this.lastSeq = this.world.eventSeq;
    for (const e of evs) for (const fn of this.listeners) fn(e);
  }

  save() {
    if (!this.world) return;
    try {
      localStorage.setItem('conquer.room.' + this.code, JSON.stringify({ world: this.world, savedAt: Date.now() }));
      const humans = this.world.factions.filter((f) => !f.isBot && !f.retired).map((f) => f.name);
      rememberRoom(this.code, { title: humans.join(', '), size: this.world.systems.length });
    } catch (e) {
      console.warn('save failed', e);
    }
  }

  tick(dt) {
    if (!this.world) return;
    const now = Date.now();
    const el = (now - this.lastReal) / 1000;
    this.lastReal = now;
    if (this.role !== 'host') {
      predict(this.world, Math.min(dt, 1));
      this.saveT += el;
      if (this.saveT > 10) { this.saveT = 0; this.save(); }
      if (this.hostLink) {
        if (el > 4) this.lastHostMsg = now; // we were asleep, not the host
        this.pingT = (this.pingT || 0) + el;
        if (this.pingT > 2) { this.pingT = 0; this.hostLink.send({ t: 'ping' }); }
        if (now - this.lastHostMsg > HOST_SILENCE) {
          const link = this.hostLink;
          link.onclose = () => {};
          link.close();
          this.hostLost(link);
        }
      }
      return;
    }
    if (el > 4) {
      // We were in the background: catch the galaxy up.
      this.dispatch();
      this.fastForward(el);
      this.broadcast();
      return;
    }
    this.acc += el;
    while (this.acc >= STEP) {
      step(this.world, STEP);
      this.acc -= STEP;
    }
    this.dispatch();
    this.sendT += el;
    if (this.sendT >= 1) { this.sendT = 0; this.broadcast(); }
    this.saveT += el;
    if (this.saveT > 5) { this.saveT = 0; this.save(); }
  }

  command(cmd) {
    if (this.role === 'host') {
      const r = applyCommand(this.world, this.myId, cmd);
      this.dispatch();
      if (r.ok) this.broadcast();
      return Promise.resolve(r);
    }
    if (!this.hostLink) return Promise.resolve({ ok: false, error: 'Not connected to the host' });
    return new Promise((resolve) => {
      const id = ++this.reqId;
      this.pending.set(id, resolve);
      this.hostLink.send({ t: 'cmd', id, cmd });
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); resolve({ ok: false, error: 'No answer from the host' }); }
      }, 8000);
    });
  }

  close() {
    this.save();
    this.closed = true;
    this.dropPeer();
  }
}
