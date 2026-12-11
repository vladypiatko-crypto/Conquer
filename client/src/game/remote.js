// Online game: the server runs the galaxy 24/7. We mirror its state and
// animate smoothly between updates.
import { applyDynamic, predict } from '../../../shared/index.js';

export function profile() {
  let token = localStorage.getItem('conquer.token');
  if (!token) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem('conquer.token', token);
  }
  return { token, name: localStorage.getItem('conquer.name') || '' };
}

export function defaultServerUrl() {
  const saved = localStorage.getItem('conquer.server');
  if (saved) return saved;
  // A server address baked in at build time (VITE_SERVER_URL=wss://host/ws npm run build).
  const baked = import.meta.env && import.meta.env.VITE_SERVER_URL;
  if (baked) return baked;
  // Inside the phone app the page lives at https://localhost, so its own host is no server.
  const native = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
  if (native) return '';
  const { protocol, host } = window.location;
  if ((protocol === 'http:' || protocol === 'https:') && host && !host.startsWith('localhost:5173')) {
    return (protocol === 'https:' ? 'wss://' : 'ws://') + host + '/ws';
  }
  return 'ws://localhost:8787/ws';
}

/** Turns what a player types ("myhost.com", "http://192.168.1.5:8787") into a WebSocket URL. */
export function normalizeServerUrl(input) {
  const url = input.trim();
  if (/^wss?:\/\//i.test(url)) return url;
  const bare = url.replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  let secure;
  if (/^https:/i.test(url)) secure = true;
  else if (/^http:/i.test(url)) secure = false;
  else secure = !/^(localhost|\d{1,3}(\.\d{1,3}){3})(:|\/|$)/.test(bare); // LAN addresses are plain ws
  return (secure ? 'wss://' : 'ws://') + bare + (/\/ws$/.test(bare) ? '' : '/ws');
}

export class RemoteSource {
  constructor(url) {
    this.kind = 'online';
    this.url = url;
    this.world = null;
    this.myId = null;
    this.worldId = null;
    this.listeners = [];
    this.statusListeners = [];
    this.worldListeners = [];
    this.awayListeners = [];
    this.pending = new Map();
    this.reqId = 0;
    this.lastSeq = 0;
    this.closed = false;
    this.retry = 0;
  }

  onEvent(fn) { this.listeners.push(fn); }
  onStatus(fn) { this.statusListeners.push(fn); }
  onWorld(fn) { this.worldListeners.push(fn); }
  onAway(fn) { this.awayListeners.push(fn); }
  status(s) { for (const fn of this.statusListeners) fn(s); }

  connect(name) {
    this.name = name;
    return new Promise((resolve, reject) => {
      let settled = false;
      const ws = new WebSocket(this.url);
      this.ws = ws;
      const timer = setTimeout(() => { if (!settled) { settled = true; reject(new Error('Server did not answer')); ws.close(); } }, 8000);
      ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'hello', token: profile().token, name }));
      };
      ws.onerror = () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Could not reach server')); }
      };
      ws.onclose = () => {
        if (!settled) { settled = true; clearTimeout(timer); reject(new Error('Connection closed')); return; }
        if (!this.closed) this.reconnect();
      };
      ws.onmessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.t === 'welcome' && !settled) {
          settled = true;
          clearTimeout(timer);
          this.retry = 0;
          resolve(msg);
        }
        this.handle(msg);
      };
    });
  }

  reconnect() {
    this.status('reconnecting');
    const delay = Math.min(15000, 1000 * 2 ** this.retry++);
    setTimeout(async () => {
      if (this.closed) return;
      try {
        await this.connect(this.name);
        if (this.worldId) await this.join(this.worldId);
        this.status('online');
      } catch {
        this.reconnect();
      }
    }, delay);
  }

  send(msg) {
    if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  join(worldId) {
    this.worldId = worldId;
    return new Promise((resolve, reject) => {
      this.joinWaiter = { resolve, reject };
      this.send({ t: 'join', world: worldId });
    });
  }

  handle(msg) {
    if (msg.t === 'joined') {
      const first = !this.world;
      if (first) this.world = msg.world;
      else Object.assign(this.world, msg.world);
      this.myId = msg.you;
      const key = 'conquer.seen.' + msg.worldKey;
      const seen = Number(localStorage.getItem(key) || 0);
      const mine = this.world.events.filter((e) => e.id > seen && (e.att === this.myId || e.def === this.myId || e.owner === this.myId));
      this.seenKey = key;
      this.lastSeq = this.world.eventSeq;
      localStorage.setItem(key, String(this.lastSeq));
      if (seen && mine.length) for (const fn of this.awayListeners) fn({ seconds: null, events: mine });
      for (const fn of this.worldListeners) fn(this.world);
      if (this.joinWaiter) { this.joinWaiter.resolve(msg); this.joinWaiter = null; }
    } else if (msg.t === 'state' && this.world) {
      applyDynamic(this.world, msg.s);
      if (msg.you !== undefined) this.myId = msg.you;
      const evs = this.world.events.filter((e) => e.id > this.lastSeq);
      this.lastSeq = this.world.eventSeq;
      if (this.seenKey) localStorage.setItem(this.seenKey, String(this.lastSeq));
      for (const e of evs) for (const fn of this.listeners) fn(e);
    } else if (msg.t === 'ack') {
      const p = this.pending.get(msg.id);
      if (p) { this.pending.delete(msg.id); p(msg.r); }
    } else if (msg.t === 'error') {
      if (this.joinWaiter) { this.joinWaiter.reject(new Error(msg.error)); this.joinWaiter = null; }
    }
  }

  tick(dt) {
    if (this.world) predict(this.world, Math.min(dt, 1));
  }

  command(cmd) {
    return new Promise((resolve) => {
      const id = ++this.reqId;
      this.pending.set(id, resolve);
      this.send({ t: 'cmd', id, cmd });
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); resolve({ ok: false, error: 'No answer from server' }); }
      }, 8000);
    });
  }

  close() {
    this.closed = true;
    if (this.ws) this.ws.close();
  }
}
