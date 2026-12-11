// Planet surface view: a pixel tile map where you place buildings on exact tiles
// and draw roads. Connected towns light up as cities; cars drive the roads.
import { surface, TILE, occupancy, networks, cities, isBuildable, tileBonus } from '../../../shared/surface.js';
import { getFaction } from '../../../shared/world.js';
import { BAYER4, shade, drawText } from './pixel.js';

export const TS = 16;

const LAND = {
  terran: ['#1f5a2a', '#2f7d36', '#46a043', '#7cc856'],
  ocean: ['#2a6a2e', '#3b8c3a', '#58a844', '#8fd05a'],
  desert: ['#8f4c1e', '#c4722e', '#d99a4e', '#f4c47c'],
  ice: ['#7d9ec4', '#b9d2ea', '#d3e5f5', '#ffffff'],
  lava: ['#24141a', '#3b2226', '#553235', '#6e4440'],
  gas: ['#4a3a6a', '#6a5a90', '#8f84b8', '#c4bce4'],
  barren: ['#3a3842', '#55525d', '#6f6b78', '#8f8b99'],
  toxic: ['#2b3a0e', '#4c6a16', '#6b8c22', '#9ab83a'],
};
const WATER = ['#14307a', '#1f4fa8', '#3478cf', '#9fd8ff'];
const HAZARD = {
  lava: ['#7a1a08', '#d8401a', '#ff8a24', '#ffe066'],
  toxic: ['#2a4a08', '#5a9018', '#8ed028', '#e0ff70'],
  gas: ['#1e1238', '#3a2468', '#6a44a8', '#c08aff'],
  default: ['#7a1a08', '#d8401a', '#ff8a24', '#ffe066'],
};
const ROCK = ['#1e1d24', '#3a3842', '#5a5763', '#e6ecf5'];

const ART = {
  hub: [
    '.......a........',
    '.......aa.......',
    '.......d........',
    '.....wwwww......',
    '....wCCCCCw.....',
    '...wCCCCCCCw....',
    '..wCCwCCCCCCw...',
    '..wCCCCCCCCCw...',
    '.ddddddddddddd..',
    '.dsssssssssssd..',
    '.dsaasssssaasd..',
    '.ddddddddddddd..',
  ],
  town1: [
    '................',
    '................',
    '................',
    '.....bb.........',
    '....baab........',
    '...baaaab.......',
    '..baaaaaab..bb..',
    '...gggggg..baab.',
    '...gwgwgg.baaaab',
    '...gwgwgg..gggg.',
    '...gggggg..gwgg.',
    '...ggdgdg..ggdg.',
    '...ggdggg..ggdg.',
  ],
  town2: [
    '................',
    '................',
    '........bbbbb...',
    '........aaaaa...',
    '..bbbb..gwgwg...',
    '..aaaa..ggggg...',
    '..gwgg..gwgwg...',
    '..gggg..ggggg...',
    '..gwgg..gwgwg...',
    '..gggg..ggggg...',
    '..gwgg..gwgwg...',
    '..gddg..ggdgg...',
    '..gddg..ggdgg...',
  ],
  town3: [
    '.......s........',
    '.......s........',
    '......bab.......',
    '......gwg.......',
    '..bb..ggg..bbb..',
    '..aa..gwg..aaa..',
    '..gw..ggg..gwg..',
    '..gg..gwg..ggg..',
    '..gw..ggg..gwg..',
    '..gg..gwg..ggg..',
    '..gw..ggg..gwg..',
    '..gg..gwg..ggg..',
    '..gd..gdg..gdg..',
    '..gd..gdg..gdg..',
  ],
  factory: [
    '................',
    '..........kk....',
    '..........dd....',
    '..........dd....',
    '..........dd....',
    '.dd.dd.dd.dd....',
    '.ddsddsddsdd....',
    '.dddddddddddd...',
    '.dssssssssssd...',
    '.dsyysyysyysd...',
    '.dsyysyysyysd...',
    '.dssssssssssd...',
    '.dsaassssssd....',
    '.ddddddddddd....',
  ],
  shipyard: [
    '.ddddddddddd....',
    '.d........d.....',
    '.d........s.....',
    '.d........s.....',
    '.d......aaaas...',
    '.d....baaaaaaw..',
    '.d...bggggggaa..',
    '.d....baaaaaaw..',
    '.d......aaaa....',
    '.d..............',
    '.d..............',
    'ddddddddddddddd.',
    'dssssssssssssss.',
    'ddddddddddddddd.',
  ],
  barracks: [
    '.......a........',
    '.......aa.......',
    '.......d........',
    '....nnnnnnnn....',
    '...nNNNNNNNNn...',
    '..nNNNNNNNNNNn..',
    '..nnnnnnnnnnnn..',
    '..tTTTTkkTTTTt..',
    '..tTTTTkkTTTTt..',
    '..tTTTTkkTTTTt..',
    '..tttttkkttttt..',
  ],
  defense: [
    '................',
    '..........rr....',
    '.........rr.....',
    '........dd......',
    '.......dd.......',
    '.....ssssss.....',
    '....sSSSSSSs....',
    '...sSSaaaaSSs...',
    '...sSSSSSSSSs...',
    '..dddddddddddd..',
    '..dsdsdsdsdsdd..',
    '..dddddddddddd..',
  ],
  scaffold: [
    '................',
    '................',
    '..o..........o..',
    '..oo........oo..',
    '..o.o......o.o..',
    '..o..o....o..o..',
    '..oooooooooooo..',
    '..o...o..o...o..',
    '..o....oo....o..',
    '..o...o..o...o..',
    '..oooooooooooo..',
    '..d..........d..',
    'dddddddddddddddd',
  ],
};

function pal(color) {
  return {
    a: color, b: shade(color, 0.55), w: '#ffe476', W: '#ffffff', C: '#a6e0ff', g: '#9aa3b8', d: '#565d70',
    k: '#1a1c28', s: '#c9d3e6', S: '#7c86a0', y: '#ffd23f', o: '#e0a040', n: '#52e36a', N: '#2f9a48',
    t: '#8c5a2b', T: '#c88a4a', r: '#ff4d5e',
  };
}

const artCache = new Map();
function artSprite(name, color) {
  const key = name + color;
  let c = artCache.get(key);
  if (c) return c;
  const rows = ART[name];
  const p = pal(color);
  c = document.createElement('canvas');
  c.width = TS; c.height = TS;
  const ctx = c.getContext('2d');
  const off = TS - rows.length - 1;
  // Soft shadow so buildings sit on the ground.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(2, TS - 3, 12, 2);
  rows.forEach((row, y) => {
    for (let x = 0; x < TS; x++) {
      const ch = row[x];
      if (!ch || ch === '.') continue;
      ctx.fillStyle = p[ch] || color;
      ctx.fillRect(x, y + off, 1, 1);
    }
  });
  artCache.set(key, c);
  return c;
}

function hash(x, y, s) {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Renders a whole surface (terrain only) to one canvas; liquid gets 4 animation frames.
function renderTerrain(sys, frame) {
  const sv = surface(sys);
  const c = document.createElement('canvas');
  c.width = sv.w * TS; c.height = sv.h * TS;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(c.width, c.height);
  const land = LAND[sys.type];
  const haz = HAZARD[sys.type] || HAZARD.default;
  const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
  const put = (x, y, hex) => {
    const [r, g, b] = rgb(hex);
    const i = (y * c.width + x) * 4;
    img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
  };
  const tileAt = (tx, ty) => (tx < 0 || ty < 0 || tx >= sv.w || ty >= sv.h ? -1 : sv.tiles[ty * sv.w + tx]);
  for (let ty = 0; ty < sv.h; ty++) {
    for (let tx = 0; tx < sv.w; tx++) {
      const t = sv.tiles[ty * sv.w + tx];
      for (let py = 0; py < TS; py++) {
        for (let px = 0; px < TS; px++) {
          const X = tx * TS + px, Y = ty * TS + py;
          const n = hash(X, Y, sys.seed);
          const b = BAYER4[(py % 4) * 4 + (px % 4)];
          let col;
          if (t === TILE.WATER || t === TILE.HAZARD) {
            const ramp = t === TILE.WATER ? WATER : haz;
            const wave = Math.sin((X + frame * 4) * 0.35 + Math.sin(Y * 0.5) * 2) + Math.cos((Y - frame * 3) * 0.4);
            let k = wave > 1.2 ? 3 : wave > 0.2 ? 2 : wave > -0.8 ? 1 : 0;
            if (t === TILE.HAZARD && n > 0.97) k = 3;
            col = ramp[k];
            // Shore foam where liquid meets land.
            const edge = (px === 0 && isBuildable(tileAt(tx - 1, ty))) || (px === TS - 1 && isBuildable(tileAt(tx + 1, ty)))
              || (py === 0 && isBuildable(tileAt(tx, ty - 1))) || (py === TS - 1 && isBuildable(tileAt(tx, ty + 1)));
            if (edge && (px + py + frame) % 3 !== 0) col = t === TILE.WATER ? '#d8f4ff' : ramp[3];
          } else {
            // Calm ground: 2x2 pixel clumps, mostly one tone, a few darker and lighter flecks.
            const c2 = hash(X >> 1, Y >> 1, sys.seed + 3);
            const patch = Math.sin(X * 0.21 + sys.seed) + Math.cos(Y * 0.17 - sys.seed);
            let k = c2 < 0.05 ? 0 : c2 > 0.94 ? 2 : patch > 1.3 && b < 0.5 ? 2 : 1;
            if (n > 0.995) k = 3;
            col = land[k];
          }
          put(X, Y, col);
        }
      }
      if (t === TILE.ROCK) {
        // Two pixel mountains with snowy peaks.
        const peaks = [[5, 3, 6], [11, 5, 5]];
        for (const [mx, top, half] of peaks) {
          for (let y = top; y < TS - 1; y++) {
            const w = Math.floor(((y - top) / (TS - 1 - top)) * half) + 1;
            for (let x = mx - w; x <= mx + w; x++) {
              if (x < 0 || x >= TS) continue;
              const lit = x < mx;
              let col = y - top < 3 ? ROCK[3] : lit ? ROCK[2] : ROCK[1];
              if (sys.type === 'lava' && y - top < 3) col = '#ff8a24';
              if (x === mx - w || x === mx + w) col = ROCK[0];
              put(tx * TS + x, ty * TS + y, col);
            }
          }
        }
      } else if (t === TILE.ORE) {
        const ore = sys.type === 'ice' || sys.type === 'gas' ? ['#33f0e0', '#c8fff8'] : ['#ffd23f', '#fff2a8'];
        for (const [ox, oy] of [[4, 5], [10, 4], [7, 10], [12, 11]]) {
          if (hash(tx, ty, ox) < 0.25) continue;
          put(tx * TS + ox, ty * TS + oy - 1, ore[1]);
          put(tx * TS + ox - 1, ty * TS + oy, ore[0]);
          put(tx * TS + ox, ty * TS + oy, ore[1]);
          put(tx * TS + ox + 1, ty * TS + oy, ore[0]);
          put(tx * TS + ox, ty * TS + oy + 1, ore[0]);
        }
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export class SurfaceView {
  constructor(renderer) {
    this.r = renderer;
    this.sysId = null;
    this.scale = 1;
    this.cam = { x: 0, y: 0 };
    this.tool = 'select';
    this.stroke = [];
    this.selected = null;
    this.armed = null;
    this.cars = [];
    this.smoke = [];
    this.pops = [];
    this.terrain = new Map();
    this.time = 0;
  }

  get sys() { return this.sysId == null ? null : this.r.world.systems[this.sysId]; }

  open(sysId) {
    this.sysId = sysId;
    const sv = surface(this.sys);
    this.cam.x = (sv.w * TS) / 2;
    this.cam.y = (sv.h * TS) / 2 + TS * 1.5;
    this.scale = this.r.W >= sv.w * TS * 2 + 20 ? 2 : 1;
    this.selected = null;
    this.armed = null;
    this.stroke = [];
    this.cars = [];
    this.smoke = [];
    this.pops = [];
    this.fade = 1;
  }

  terrainFrame(sys) {
    const f = Math.floor(this.time * 3) % 4;
    const key = sys.id + ':' + f;
    let c = this.terrain.get(key);
    if (!c) {
      if (this.terrain.size > 16) this.terrain.clear();
      c = renderTerrain(sys, f);
      this.terrain.set(key, c);
    }
    return c;
  }

  origin() {
    const s = this.scale;
    return { x: Math.round(this.r.W / 2 - this.cam.x * s), y: Math.round(this.r.H / 2 - this.cam.y * s) };
  }

  cssToTile(cx, cy) {
    const o = this.origin();
    const px = cx / this.r.P - o.x, py = cy / this.r.P - o.y;
    const tx = Math.floor(px / (TS * this.scale)), ty = Math.floor(py / (TS * this.scale));
    const sv = surface(this.sys);
    if (tx < 0 || ty < 0 || tx >= sv.w || ty >= sv.h) return null;
    return { x: tx, y: ty, i: ty * sv.w + tx };
  }

  tileIndex(x, y) {
    const sv = surface(this.sys);
    return x < 0 || y < 0 || x >= sv.w || y >= sv.h ? -1 : y * sv.w + x;
  }

  pan(dx, dy) {
    const sv = surface(this.sys);
    this.cam.x = Math.max(0, Math.min(sv.w * TS, this.cam.x - dx / this.scale));
    this.cam.y = Math.max(-TS * 2, Math.min(sv.h * TS + TS * 4, this.cam.y - dy / this.scale));
  }

  pop(x, y, color, n = 14) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = 10 + Math.random() * 30;
      this.pops.push({ x: x * TS + 8, y: y * TS + 10, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 15, life: 0.6 + Math.random() * 0.4, color });
    }
  }

  updateCars(sys, dt) {
    const sv = surface(sys);
    const roads = new Set(sys.roads || []);
    const target = Math.min(14, Math.floor(roads.size / 2));
    this.cars = this.cars.filter((c) => roads.has(c.from) && roads.has(c.to));
    const owner = getFaction(this.r.world, sys.owner);
    const colors = ['#ffd23f', '#ff4d5e', '#e8f8ff', '#33f0e0', owner ? owner.color : '#fff'];
    const neighbors = (i) => {
      const x = i % sv.w, y = Math.floor(i / sv.w), out = [];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = y + dy;
        if (nx >= 0 && ny >= 0 && nx < sv.w && ny < sv.h && roads.has(ny * sv.w + nx)) out.push(ny * sv.w + nx);
      }
      return out;
    };
    if (this.cars.length < target && Math.random() < dt * 2) {
      const list = [...roads];
      const from = list[Math.floor(Math.random() * list.length)];
      const nb = neighbors(from);
      if (nb.length) this.cars.push({ from, to: nb[Math.floor(Math.random() * nb.length)], t: 0, color: colors[Math.floor(Math.random() * colors.length)], speed: 1.2 + Math.random() * 1.2 });
    }
    for (const c of this.cars) {
      c.t += dt * c.speed;
      if (c.t >= 1) {
        const nb = neighbors(c.to).filter((n) => n !== c.from);
        const opts = nb.length ? nb : neighbors(c.to);
        if (!opts.length) { c.dead = true; continue; }
        c.from = c.to;
        c.to = opts[Math.floor(Math.random() * opts.length)];
        c.t = 0;
      }
    }
    this.cars = this.cars.filter((c) => !c.dead);
  }

  draw(ctx, dt) {
    const sys = this.sys;
    if (!sys) return;
    this.time += dt;
    const sv = surface(sys);
    const s = this.scale;
    const o = this.origin();
    const W = sv.w * TS * s, H = sv.h * TS * s;
    const owner = getFaction(this.r.world, sys.owner);
    const color = owner ? owner.color : '#9aa3b8';
    const mine = sys.owner === this.r.myId && this.r.myId != null;

    // Frame + terrain.
    ctx.fillStyle = '#05060d';
    ctx.fillRect(o.x - 3, o.y - 3, W + 6, H + 6);
    ctx.fillStyle = shade(color, 0.6);
    ctx.fillRect(o.x - 2, o.y - 2, W + 4, H + 4);
    ctx.drawImage(this.terrainFrame(sys), o.x, o.y, W, H);

    const T = TS * s;
    const occ = occupancy(sys);
    const net = networks(sys);
    const roadSet = new Set(sys.roads || []);
    const linked = (i) => occ.has(i) && occ.get(i).kind !== 'pending';

    // Build hints for the active tool.
    if (mine && this.tool !== 'select' && this.tool !== 'demolish') {
      const blink = Math.floor(this.time * 2) % 2;
      for (let i = 0; i < sv.tiles.length; i++) {
        if (occ.has(i) || !isBuildable(sv.tiles[i])) continue;
        const x = o.x + (i % sv.w) * T, y = o.y + Math.floor(i / sv.w) * T;
        const bonus = this.tool !== 'road' && tileBonus(sys, i, this.tool) > 1;
        ctx.fillStyle = bonus ? '#ffd23f' : '#52e36a';
        for (let py = 0; py < T; py += 2) for (let px = (py / 2 + blink) % 2; px < T; px += 4) ctx.fillRect(x + px, y + py, 1, 1);
        if (bonus) drawText(ctx, '+', x + T - 4, y + 2, '#ffd23f', 1);
      }
    }

    // Roads (auto-joining to neighbours).
    const drawRoad = (i, alpha = 1) => {
      const x = o.x + (i % sv.w) * T, y = o.y + Math.floor(i / sv.w) * T;
      const tx = i % sv.w, ty = Math.floor(i / sv.w);
      ctx.globalAlpha = alpha;
      const c0 = Math.round(T * 0.3), c1 = Math.round(T * 0.7);
      ctx.fillStyle = '#2c2a33';
      ctx.fillRect(x + c0, y + c0, c1 - c0, c1 - c0);
      const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dx, dy] of nb) {
        const ni = (ty + dy) * sv.w + tx + dx;
        if (tx + dx < 0 || ty + dy < 0 || tx + dx >= sv.w || ty + dy >= sv.h) continue;
        if (!(roadSet.has(ni) || linked(ni) || this.stroke.includes(ni))) continue;
        ctx.fillStyle = '#2c2a33';
        if (dx === 1) ctx.fillRect(x + c1, y + c0, T - c1, c1 - c0);
        if (dx === -1) ctx.fillRect(x, y + c0, c0, c1 - c0);
        if (dy === 1) ctx.fillRect(x + c0, y + c1, c1 - c0, T - c1);
        if (dy === -1) ctx.fillRect(x + c0, y, c1 - c0, c0);
        ctx.fillStyle = '#ffd23f';
        const mid = Math.floor(T / 2);
        if (dx) for (let k = 0; k < T / 2; k += 3) ctx.fillRect(x + mid + dx * k, y + mid, 1, 1);
        if (dy) for (let k = 0; k < T / 2; k += 3) ctx.fillRect(x + mid, y + mid + dy * k, 1, 1);
      }
      ctx.fillStyle = '#4a4652';
      ctx.fillRect(x + c0, y + c0, c1 - c0, 1);
      ctx.globalAlpha = 1;
    };
    for (const i of roadSet) drawRoad(i);
    for (const i of this.stroke) if (!roadSet.has(i)) drawRoad(i, 0.6);

    // Cars.
    this.updateCars(sys, dt);
    for (const c of this.cars) {
      const ax = (c.from % sv.w) + 0.5, ay = Math.floor(c.from / sv.w) + 0.5;
      const bx = (c.to % sv.w) + 0.5, by = Math.floor(c.to / sv.w) + 0.5;
      const px = o.x + (ax + (bx - ax) * c.t) * T, py = o.y + (ay + (by - ay) * c.t) * T;
      ctx.fillStyle = c.color;
      ctx.fillRect(Math.round(px) - 1, Math.round(py) - 1, s + 1, s + 1);
    }

    // Hub + buildings, back to front.
    const items = [];
    items.push({ i: sv.hub, kind: 'hub' });
    sys.buildings.forEach((b, slot) => { if (b && b.x != null) items.push({ i: b.y * sv.w + b.x, kind: 'b', b, slot }); });
    for (const q of sys.bq) if (q.level === 1 && q.x != null) items.push({ i: q.y * sv.w + q.x, kind: 'q', q });
    items.sort((a, b) => a.i - b.i);
    const blink = Math.floor(this.time * 3) % 2;
    for (const it of items) {
      const tx = it.i % sv.w, ty = Math.floor(it.i / sv.w);
      const x = o.x + tx * T, y = o.y + ty * T;
      let spr;
      if (it.kind === 'hub') spr = artSprite('hub', color);
      else if (it.kind === 'q') spr = artSprite('scaffold', color);
      else {
        const b = it.b;
        const name = b.type === 'town' ? (b.level >= 6 ? 'town3' : b.level >= 3 ? 'town2' : 'town1') : b.type;
        spr = artSprite(name, color);
      }
      ctx.drawImage(spr, x, y, T, T);
      if (it.kind === 'q') {
        const q = it.q;
        const first = sys.bq[0] === q;
        const k = first ? 1 - q.time / q.total : 0;
        ctx.fillStyle = '#05060d';
        ctx.fillRect(x + 2, y + T - 3, T - 4, 2);
        ctx.fillStyle = '#52e36a';
        ctx.fillRect(x + 2, y + T - 3, Math.round((T - 4) * k), 2);
      }
      if (it.kind === 'b') {
        const b = it.b;
        const info = net.per[it.slot];
        if (b.level > 1) drawText(ctx, String(b.level), x + T - 3, y + T - 6, '#ffd23f', 1);
        if ((b.type === 'town' || b.type === 'factory') && info && !info.connected && blink) {
          drawText(ctx, '!', x + T - 4, y, '#ff4d5e', 1);
        }
        // City lights for towns in a city.
        if (b.type === 'town' && info && info.connected && info.towns >= 4 && Math.random() < 0.06) {
          this.pops.push({ x: tx * TS + 3 + Math.random() * 10, y: ty * TS + 4 + Math.random() * 6, vx: 0, vy: 0, life: 0.3, color: '#ffe476' });
        }
        if (b.type === 'factory' && Math.random() < dt * 4 * Math.min(3, b.level)) {
          this.smoke.push({ x: tx * TS + 10.5, y: ty * TS + 2, vx: 3 + Math.random() * 4, vy: -8 - Math.random() * 6, life: 1.4, max: 1.4 });
        }
      }
    }

    // Smoke and pops (surface coordinates).
    for (const p of this.smoke) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.life -= dt;
      const k = p.life / p.max;
      ctx.fillStyle = k > 0.6 ? '#c9d3e6' : k > 0.3 ? '#8a92a6' : '#565d70';
      const sz = k > 0.5 ? s : s + 1;
      ctx.fillRect(Math.round(o.x + p.x * s), Math.round(o.y + p.y * s), sz, sz);
    }
    this.smoke = this.smoke.filter((p) => p.life > 0);
    for (const p of this.pops) {
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 60 * dt; p.life -= dt;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(o.x + p.x * s), Math.round(o.y + p.y * s), s, s);
    }
    this.pops = this.pops.filter((p) => p.life > 0);
    if (this.smoke.length > 300) this.smoke.splice(0, this.smoke.length - 300);

    // City labels.
    for (const c of cities(sys)) {
      let sx = 0, sy = 0;
      for (const t of c.tiles) { sx += t % sv.w; sy += Math.floor(t / sv.w); }
      sx /= c.tiles.length; sy /= c.tiles.length;
      const bonus = Math.round(Math.min(1, 0.12 * (c.towns - 1)) * 100);
      drawText(ctx, `CITY +${bonus}%`, o.x + (sx + 0.5) * T, o.y + sy * T - 8, '#ffd23f', 1, 'center');
    }

    // Selection / armed demolish markers.
    const mark = (i, col) => {
      const x = o.x + (i % sv.w) * T, y = o.y + Math.floor(i / sv.w) * T;
      ctx.fillStyle = col;
      for (const [cx, cy, w, h] of [[0, 0, 4, 1], [0, 0, 1, 4], [T - 4, 0, 4, 1], [T - 1, 0, 1, 4], [0, T - 1, 4, 1], [0, T - 4, 1, 4], [T - 4, T - 1, 4, 1], [T - 1, T - 4, 1, 4]]) {
        ctx.fillRect(x + cx, y + cy, w, h);
      }
    };
    if (this.selected != null) mark(this.selected, blink ? '#ffffff' : '#ffd23f');
    if (this.armed != null) mark(this.armed, blink ? '#ff4d5e' : '#ffffff');

    drawText(ctx, sys.name, this.r.W / 2, Math.max(4, o.y - 12), shade(color, 1.3), 2, 'center');
    if (this.fade > 0) {
      ctx.globalAlpha = this.fade;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, this.r.W, this.r.H);
      ctx.globalAlpha = 1;
      this.fade = Math.max(0, this.fade - dt * 3);
    }
  }
}

