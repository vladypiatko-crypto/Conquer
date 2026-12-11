// Conquer multiplayer server: persistent galaxies that keep running while
// everyone's phone is off. Serves the web build too, so one URL is enough.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import {
  createWorld, addFaction, step, catchUp, applyCommand, dynamicState, randomSeed, BOT_NAMES,
  startOptions,
} from '../shared/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 8787);
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const DIST = path.join(ROOT, 'dist');
const TICK_MS = 1000;
const SAVE_MS = 30000;

const WORLD_CONFIGS = [
  { key: 'andromeda', name: 'Andromeda', blurb: 'Real time. Wars last days.', size: 64, speed: 1, minFactions: 6, difficulty: 'normal' },
  { key: 'blitz', name: 'Blitz Arena', blurb: '10x speed. Quick and brutal.', size: 40, speed: 10, minFactions: 5, difficulty: 'normal' },
];

fs.mkdirSync(DATA, { recursive: true });

const log = (...a) => console.log(new Date().toISOString(), ...a);
const userIdFor = (token) => crypto.createHash('sha256').update(String(token)).digest('hex').slice(0, 16);
const cleanName = (n) => String(n || '').replace(/[^\p{L}\p{N} _.\-!?']/gu, '').trim().slice(0, 16) || 'Commander';

const worlds = new Map();

function newWorld(cfg) {
  const world = createWorld({ name: cfg.name, seed: randomSeed(), size: cfg.size, speed: cfg.speed, mode: 'online' });
  const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
  for (let i = 0; i < cfg.minFactions; i++) addFaction(world, { name: names[i], isBot: true, difficulty: cfg.difficulty });
  step(world, 0.01);
  log(`new galaxy ${cfg.key} seed=${world.seed}`);
  return world;
}

function loadWorld(cfg) {
  const file = path.join(DATA, cfg.key + '.json');
  try {
    const { world, savedAt } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const away = (Date.now() - savedAt) / 1000;
    if (away > 1) catchUp(world, away);
    log(`loaded ${cfg.key}, caught up ${Math.round(away)}s`);
    return world;
  } catch {
    return newWorld(cfg);
  }
}

function saveWorld(entry) {
  const file = path.join(DATA, entry.cfg.key + '.json');
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ world: entry.world, savedAt: Date.now() }));
  fs.renameSync(tmp, file);
}

function recordWinner(entry) {
  const file = path.join(DATA, 'hall-of-fame.json');
  let hall = [];
  try { hall = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first winner */ }
  hall.unshift({ world: entry.cfg.name, winner: entry.world.ended.name, at: new Date().toISOString() });
  fs.writeFileSync(file, JSON.stringify(hall.slice(0, 50), null, 2));
}

for (const cfg of WORLD_CONFIGS) {
  worlds.set(cfg.key, { cfg, world: loadWorld(cfg), clients: new Set(), endedAt: null });
}

function worldKey(entry) {
  return entry.cfg.key + ':' + entry.world.seed;
}

function topUpBots(entry) {
  const { world, cfg } = entry;
  const active = world.factions.filter((f) => !f.retired && (f.alive || !f.started)).length;
  if (active >= cfg.minFactions) return;
  if (!startOptions(world).systems.length) return;
  const used = new Set(world.factions.map((f) => f.name));
  const name = BOT_NAMES.find((n) => !used.has(n)) || 'Rogue AI ' + world.factions.length;
  addFaction(world, { name, isBot: true, difficulty: cfg.difficulty });
  log(`${cfg.key}: CPU ${name} joins`);
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function sendState(entry, ws) {
  send(ws, { t: 'state', s: dynamicState(entry.world), you: ws.factionId ?? null });
}

function worldList() {
  return [...worlds.values()].map(({ cfg, world, clients }) => ({
    key: cfg.key,
    name: cfg.name,
    blurb: cfg.blurb,
    speed: world.speed,
    size: world.systems.length,
    online: clients.size,
    humans: world.factions.filter((f) => !f.isBot && f.alive).length,
    bots: world.factions.filter((f) => f.isBot && f.alive).length,
    time: world.time,
    ended: world.ended,
  }));
}

// ---- tick loop ----
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(10, (now - lastTick) / 1000);
  lastTick = now;
  for (const entry of worlds.values()) {
    try {
      step(entry.world, dt);
      if (entry.world.ended) {
        if (!entry.endedAt) {
          entry.endedAt = now;
          recordWinner(entry);
          log(`${entry.cfg.key}: ${entry.world.ended.name} conquered the galaxy`);
        } else if (now - entry.endedAt > 120000) {
          // New season.
          entry.world = newWorld(entry.cfg);
          entry.endedAt = null;
          for (const ws of entry.clients) {
            ws.factionId = null;
            joinWorld(ws, entry.cfg.key);
          }
        }
      }
      for (const ws of entry.clients) sendState(entry, ws);
    } catch (e) {
      log('tick error', entry.cfg.key, e);
    }
  }
}, TICK_MS);

setInterval(() => {
  for (const entry of worlds.values()) topUpBots(entry);
}, 30000);

setInterval(() => {
  for (const entry of worlds.values()) saveWorld(entry);
}, SAVE_MS);

function shutdown() {
  log('saving before exit');
  for (const entry of worlds.values()) saveWorld(entry);
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ---- connections ----
function joinWorld(ws, key) {
  const entry = worlds.get(key);
  if (!entry) return send(ws, { t: 'error', error: 'No such galaxy' });
  for (const e of worlds.values()) e.clients.delete(ws);
  entry.clients.add(ws);
  ws.worldKey = key;
  const w = entry.world;
  let f = w.factions.find((x) => x.userId === ws.userId && !x.retired);
  if (!f) f = addFaction(w, { name: ws.name, isBot: false, userId: ws.userId });
  f.name = ws.name;
  ws.factionId = f.id;
  send(ws, { t: 'joined', world: w, you: f.id, worldKey: worldKey(entry) });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json',
  '.ico': 'image/x-icon',
};

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, worlds: worldList() }));
  }
  let file = path.normalize(path.join(DIST, decodeURIComponent(url.pathname)));
  if (!file.startsWith(DIST)) { res.writeHead(403); return res.end(); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    return res.end('Conquer server is running. Build the client with `npm run build` to serve the game here.');
  }
  const ext = path.extname(file);
  res.writeHead(200, {
    'content-type': MIME[ext] || 'application/octet-stream',
    'cache-control': ext === '.html' ? 'no-cache' : 'public, max-age=86400',
  });
  fs.createReadStream(file).pipe(res);
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  ws.cmdBudget = 20;
  const refill = setInterval(() => { ws.cmdBudget = 20; }, 1000);
  ws.on('close', () => {
    clearInterval(refill);
    for (const e of worlds.values()) e.clients.delete(ws);
  });
  ws.on('message', (data) => {
    let msg;
    try { msg = JSON.parse(data); } catch { return; }
    if (msg.t === 'hello') {
      ws.userId = userIdFor(msg.token || crypto.randomUUID());
      ws.name = cleanName(msg.name);
      send(ws, { t: 'welcome', worlds: worldList() });
      return;
    }
    if (!ws.userId) return send(ws, { t: 'error', error: 'Say hello first' });
    if (msg.t === 'list') return send(ws, { t: 'welcome', worlds: worldList() });
    if (msg.t === 'join') return joinWorld(ws, msg.world);
    if (msg.t === 'cmd') {
      const entry = worlds.get(ws.worldKey);
      if (!entry || ws.factionId == null) return send(ws, { t: 'ack', id: msg.id, r: { ok: false, error: 'Not in a galaxy' } });
      if (ws.cmdBudget-- <= 0) return send(ws, { t: 'ack', id: msg.id, r: { ok: false, error: 'Slow down, commander' } });
      let r;
      try { r = applyCommand(entry.world, ws.factionId, msg.cmd); } catch (e) { r = { ok: false, error: 'Server error' }; log('cmd error', e); }
      send(ws, { t: 'ack', id: msg.id, r });
      if (r.ok) sendState(entry, ws);
    }
  });
});

server.listen(PORT, () => log(`Conquer server on http://localhost:${PORT} (ws path /ws)`));
