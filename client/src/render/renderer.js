// Draws the galaxy on a low-res canvas that's scaled up with crisp pixels.
import { line, circle, drawText, shade, BAYER4 } from './pixel.js';
import { PlanetCache, FRAMES, baseRadius } from './planets.js';
import { shipSprite, stationSprite } from './sprites.js';
import { FX } from './fx.js';
import { SurfaceView } from './surface.js';
import { fleetPosition, getFaction, countShips, isShielded } from '../../../shared/world.js';
import { SHIP_TYPES } from '../../../shared/rules.js';
import { allied } from '../../../shared/diplomacy.js';

const LANE = '#1f2742';
const ZOOM_STEPS = [0.5, 0.75, 1, 1.4, 2, 2.6];

function makeStarLayer(size, count, colors, seed) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rnd() * size), y = Math.floor(rnd() * size);
    ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
    ctx.fillRect(x, y, 1, 1);
    if (rnd() < 0.04) {
      ctx.globalAlpha = 0.5;
      ctx.fillRect(x - 1, y, 3, 1);
      ctx.fillRect(x, y - 1, 1, 3);
      ctx.globalAlpha = 1;
    }
  }
  return c;
}

// Seamless dithered nebula clouds.
function makeNebula(size, seed) {
  const c = document.createElement('canvas');
  c.width = size; c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const P = 8;
  const h = (x, y, o) => {
    x = ((x % P) + P) % P; y = ((y % P) + P) % P;
    let v = (x * 374761393 + y * 668265263 + (seed + o) * 1442695041) | 0;
    v = Math.imul(v ^ (v >>> 13), 1274126177);
    return ((v ^ (v >>> 16)) >>> 0) / 4294967296;
  };
  const noise = (x, y, o) => {
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const sx = xf * xf * (3 - 2 * xf), sy = yf * yf * (3 - 2 * yf);
    const a = h(xi, yi, o), b = h(xi + 1, yi, o), cc = h(xi, yi + 1, o), d = h(xi + 1, yi + 1, o);
    return a + (b - a) * sx + (cc - a) * sy + (a - b - cc + d) * sx * sy;
  };
  const cols = [[40, 16, 70], [18, 30, 80], [70, 14, 60]].map((c2) => c2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x / size) * P, v = (y / size) * P;
      let n = noise(u, v, 0) * 0.6 + noise(u * 2, v * 2, 1) * 0.3 + noise(u * 4, v * 4, 2) * 0.1;
      const hue = noise(u * 0.5 + 3, v * 0.5 + 3, 3);
      const b = BAYER4[(y % 4) * 4 + (x % 4)];
      const lvl = Math.floor((n - 0.45) * 7 + b);
      if (lvl <= 0) continue;
      const base = cols[Math.floor(hue * cols.length) % cols.length];
      const k = Math.min(3, lvl) / 3;
      const i = (y * size + x) * 4;
      img.data[i] = base[0] * k; img.data[i + 1] = base[1] * k; img.data[i + 2] = base[2] * k; img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.world = null;
    this.myId = null;
    this.cam = { x: 0, y: 0, zoom: 0.3 };
    this.camTarget = null;
    this.selected = null;
    this.mode = 'normal';
    this.highlights = new Set();
    this.highlightColor = '#52e36a';
    this.planets = new PlanetCache();
    this.fx = new FX(this);
    this.time = 0;
    this.shakeX = 0;
    this.shakeY = 0;
    this.stars = [
      makeStarLayer(256, 120, ['#3a4466', '#2a3350', '#4b5680'], 1),
      makeStarLayer(256, 60, ['#8a96c8', '#6c7ab0', '#c4cdf0'], 2),
      makeStarLayer(256, 18, ['#ffffff', '#ffe9a8', '#a8d8ff'], 3),
    ];
    this.nebula = makeNebula(256, 7);
    this.terr = document.createElement('canvas');
    this.mask = null;
    this.onTap = () => {};
    this.view = 'galaxy';
    this.surface = new SurfaceView(this);
    this.onEnterSurface = () => {};
    this.onExitSurface = () => {};
    this.onSurfaceTap = () => {};
    this.onRoad = () => {};
    this.canEditSurface = () => false;
    this.resize();
    this.bindInput();
  }

  setWorld(world, myId) {
    this.world = world;
    this.myId = myId;
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.P = Math.max(2, Math.min(4, Math.round(Math.min(w, h) / 230)));
    this.W = Math.ceil(w / this.P);
    this.H = Math.ceil(h / this.P);
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.canvas.style.width = this.W * this.P + 'px';
    this.canvas.style.height = this.H * this.P + 'px';
    this.ctx.imageSmoothingEnabled = false;
    this.terr.width = this.W;
    this.terr.height = this.H;
    this.mask = null;
  }

  // ---- coordinates ----
  toScreen(wx, wy) {
    const c = this.cam;
    return { x: (wx - c.x) * c.zoom + this.W / 2 + this.shakeX, y: (wy - c.y) * c.zoom + this.H / 2 + this.shakeY };
  }

  cssToWorld(cx, cy) {
    const c = this.cam;
    return { x: (cx / this.P - this.W / 2) / c.zoom + c.x, y: (cy / this.P - this.H / 2) / c.zoom + c.y };
  }

  zoomStep() {
    const zf = this.cam.zoom / 0.35;
    let best = ZOOM_STEPS[0];
    for (const z of ZOOM_STEPS) if (Math.abs(z - zf) < Math.abs(best - zf)) best = z;
    return best;
  }

  planetRadius(sys) {
    return Math.max(2, Math.round(baseRadius(sys) * this.zoomStep()));
  }

  bounds() {
    const xs = this.world.systems.map((s) => s.x), ys = this.world.systems.map((s) => s.y);
    return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
  }

  fitAll() {
    const b = this.bounds();
    this.cam.x = (b.minX + b.maxX) / 2;
    this.cam.y = (b.minY + b.maxY) / 2;
    this.cam.zoom = Math.min(this.W / (b.maxX - b.minX + 120), this.H / (b.maxY - b.minY + 160));
  }

  // shiftUp > 0 places the system above center, e.g. when a bottom panel is open.
  focus(sysId, zoom = null, shiftUp = 0) {
    const s = this.world.systems[sysId];
    if (!s) return;
    const z = zoom ?? Math.max(this.cam.zoom, 0.32);
    this.camTarget = { x: s.x, y: s.y + (this.H * shiftUp) / z, zoom: z };
  }

  clampCam() {
    if (!this.world) return;
    const b = this.bounds();
    const c = this.cam;
    c.zoom = Math.max(0.06, Math.min(1.2, c.zoom));
    c.x = Math.max(b.minX - 200, Math.min(b.maxX + 200, c.x));
    c.y = Math.max(b.minY - 200, Math.min(b.maxY + 200, c.y));
  }

  // ---- input: drag to pan, pinch / wheel to zoom, tap to select ----
  // Zooming in past the max on a planet dives down to its surface; pinching out comes back.
  bindInput() {
    const el = this.canvas;
    const pts = new Map();
    let tapStart = null, pinch = null, stroking = false, overZoom = 1, zoomAcc = 1, wheelAcc = 0;
    const MAXZ = 1.2;
    const strokeTo = (t) => {
      const sv = this.surface;
      const last = sv.lastStroke;
      let x0 = last.x, y0 = last.y;
      // Walk tile by tile (no diagonals) so roads always join up.
      while (x0 !== t.x || y0 !== t.y) {
        if (Math.abs(t.x - x0) >= Math.abs(t.y - y0)) x0 += Math.sign(t.x - x0); else y0 += Math.sign(t.y - y0);
        const i = sv.tileIndex(x0, y0);
        if (i >= 0 && !sv.stroke.includes(i)) sv.stroke.push(i);
      }
      sv.lastStroke = t;
    };
    const tryEnter = (cx, cy) => {
      const w = this.cssToWorld(cx, cy);
      let best = null, bd = Infinity;
      for (const s of this.world.systems) {
        const d = Math.hypot(s.x - w.x, s.y - w.y);
        if (d < bd) { bd = d; best = s; }
      }
      if (best && bd * this.cam.zoom < this.planetRadius(best) + 30) {
        wheelAcc = 0;
        zoomAcc = 1;
        this.onEnterSurface(best.id);
      }
    };
    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.camTarget = null;
      if (pts.size === 1) {
        tapStart = { x: e.clientX, y: e.clientY, t: performance.now() };
        overZoom = 1;
        zoomAcc = 1;
        if (this.view === 'surface' && this.surface.tool === 'road' && this.canEditSurface()) {
          const t = this.surface.cssToTile(e.clientX, e.clientY);
          if (t) { stroking = true; this.surface.stroke = [t.i]; this.surface.lastStroke = t; }
        }
      } else {
        tapStart = null;
        pinch = null;
        if (stroking) { stroking = false; this.surface.stroke = []; }
      }
    });
    el.addEventListener('pointermove', (e) => {
      const prev = pts.get(e.pointerId);
      if (!prev) return;
      const cur = { x: e.clientX, y: e.clientY };
      if (pts.size === 1) {
        if (tapStart && Math.hypot(cur.x - tapStart.x, cur.y - tapStart.y) > 10) tapStart = null;
        if (stroking) {
          const t = this.surface.cssToTile(cur.x, cur.y);
          if (t) strokeTo(t);
        } else if (this.view === 'surface') {
          this.surface.pan((cur.x - prev.x) / this.P, (cur.y - prev.y) / this.P);
        } else {
          this.cam.x -= (cur.x - prev.x) / this.P / this.cam.zoom;
          this.cam.y -= (cur.y - prev.y) / this.P / this.cam.zoom;
        }
      } else if (pts.size === 2) {
        pts.set(e.pointerId, cur);
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (pinch) {
          const f = d / pinch.d;
          if (this.view === 'surface') {
            zoomAcc *= f;
            this.surface.pan((mid.x - pinch.mid.x) / this.P, (mid.y - pinch.mid.y) / this.P);
            if (zoomAcc > 1.5) { if (this.surface.scale < 3) this.surface.scale++; zoomAcc = 1; }
            else if (zoomAcc < 0.66) {
              if (this.surface.scale > 1) this.surface.scale--;
              else this.onExitSurface();
              zoomAcc = 1;
            }
          } else {
            if (this.cam.zoom >= MAXZ * 0.999 && f > 1) {
              overZoom *= f;
              if (overZoom > 1.5) { overZoom = 1; tryEnter(mid.x, mid.y); }
            }
            const before = this.cssToWorld(mid.x, mid.y);
            this.cam.zoom *= f;
            this.clampCam();
            const after = this.cssToWorld(mid.x, mid.y);
            this.cam.x += before.x - after.x;
            this.cam.y += before.y - after.y;
            this.cam.x -= (mid.x - pinch.mid.x) / this.P / this.cam.zoom;
            this.cam.y -= (mid.y - pinch.mid.y) / this.P / this.cam.zoom;
          }
        }
        pinch = { d, mid };
      }
      pts.set(e.pointerId, cur);
      if (this.view === 'galaxy') this.clampCam();
    });
    const up = (e) => {
      if (!pts.has(e.pointerId)) return;
      pts.delete(e.pointerId);
      if (pts.size < 2) pinch = null;
      if (stroking && pts.size === 0) {
        stroking = false;
        const tiles = this.surface.stroke.slice();
        this.surface.stroke = [];
        if (tiles.length) this.onRoad(tiles);
        tapStart = null;
        return;
      }
      if (tapStart && pts.size === 0 && performance.now() - tapStart.t < 450) {
        if (this.view === 'surface') this.onSurfaceTap(this.surface.cssToTile(e.clientX, e.clientY));
        else this.handleTap(e.clientX, e.clientY);
      }
      if (pts.size === 0) tapStart = null;
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.camTarget = null;
      if (this.view === 'surface') {
        wheelAcc += e.deltaY;
        if (wheelAcc < -160) { wheelAcc = 0; if (this.surface.scale < 3) this.surface.scale++; }
        else if (wheelAcc > 160) { wheelAcc = 0; if (this.surface.scale > 1) this.surface.scale--; else this.onExitSurface(); }
        return;
      }
      if (this.cam.zoom >= MAXZ * 0.999 && e.deltaY < 0) {
        wheelAcc -= e.deltaY;
        if (wheelAcc > 300) tryEnter(e.clientX, e.clientY);
      } else wheelAcc = 0;
      const before = this.cssToWorld(e.clientX, e.clientY);
      this.cam.zoom *= Math.pow(1.0015, -e.deltaY);
      this.clampCam();
      const after = this.cssToWorld(e.clientX, e.clientY);
      this.cam.x += before.x - after.x;
      this.cam.y += before.y - after.y;
    }, { passive: false });
  }

  enterSurface(sysId) {
    this.view = 'surface';
    this.surface.open(sysId);
  }

  exitSurface() {
    const id = this.surface.sysId;
    this.view = 'galaxy';
    this.surface.sysId = null;
    if (id != null) {
      const s = this.world.systems[id];
      this.cam.x = s.x; this.cam.y = s.y; this.cam.zoom = 1.0;
      this.camTarget = { x: s.x, y: s.y, zoom: 0.45 };
    }
  }

  handleTap(cx, cy) {
    if (!this.world) return;
    const w = this.cssToWorld(cx, cy);
    let best = null, bd = Infinity;
    for (const s of this.world.systems) {
      const d = Math.hypot(s.x - w.x, s.y - w.y);
      if (d < bd) { bd = d; best = s; }
    }
    const reach = Math.max(40, (this.planetRadius(best || { type: 'terran', size: 2 }) + 12) / this.cam.zoom);
    this.onTap(best && bd < reach ? best.id : null);
  }

  // ---- drawing ----
  ownerOf(sys) {
    return this.fx.ownerOverride.has(sys.id) ? this.fx.ownerOverride.get(sys.id) : sys.owner;
  }

  colorOf(owner) {
    const f = getFaction(this.world, owner);
    return f ? f.color : '#6b7390';
  }

  drawBackground(ctx) {
    ctx.fillStyle = '#05060d';
    ctx.fillRect(0, 0, this.W, this.H);
    const layers = [[this.nebula, 0.05], [this.stars[0], 0.08], [this.stars[1], 0.16], [this.stars[2], 0.3]];
    for (const [img, k] of layers) {
      const ox = -Math.floor(((this.cam.x * this.cam.zoom * k) % img.width + img.width) % img.width);
      const oy = -Math.floor(((this.cam.y * this.cam.zoom * k) % img.height + img.height) % img.height);
      for (let x = ox; x < this.W; x += img.width) for (let y = oy; y < this.H; y += img.height) ctx.drawImage(img, x, y);
    }
  }

  drawTerritory(ctx) {
    const t = this.terr.getContext('2d');
    t.clearRect(0, 0, this.W, this.H);
    const rad = 78 * this.cam.zoom;
    for (const s of this.world.systems) {
      const o = this.ownerOf(s);
      if (o == null) continue;
      const p = this.toScreen(s.x, s.y);
      if (p.x < -rad || p.y < -rad || p.x > this.W + rad || p.y > this.H + rad) continue;
      t.fillStyle = this.colorOf(o);
      t.beginPath();
      t.arc(Math.round(p.x), Math.round(p.y), rad, 0, Math.PI * 2);
      t.fill();
    }
    if (!this.mask) {
      const m = document.createElement('canvas');
      m.width = 4; m.height = 4;
      const mc = m.getContext('2d');
      mc.fillStyle = '#fff';
      mc.fillRect(0, 0, 1, 1); mc.fillRect(2, 2, 1, 1);
      this.mask = t.createPattern(m, 'repeat');
    }
    t.globalCompositeOperation = 'destination-in';
    t.fillStyle = this.mask;
    t.fillRect(0, 0, this.W, this.H);
    t.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 0.55;
    ctx.drawImage(this.terr, 0, 0);
    ctx.globalAlpha = 1;
  }

  drawLanes(ctx) {
    const W = this.world;
    for (const [a, b] of W.lanes) {
      const A = W.systems[a], B = W.systems[b];
      const pa = this.toScreen(A.x, A.y), pb = this.toScreen(B.x, B.y);
      if (Math.max(pa.x, pb.x) < 0 || Math.min(pa.x, pb.x) > this.W || Math.max(pa.y, pb.y) < 0 || Math.min(pa.y, pb.y) > this.H) continue;
      const oa = this.ownerOf(A), ob = this.ownerOf(B);
      const col = oa != null && oa === ob ? shade(this.colorOf(oa), 0.45) : LANE;
      line(ctx, pa.x, pa.y, pb.x, pb.y, col, 2);
    }
  }

  drawPlanet(ctx, s) {
    const p = this.toScreen(s.x, s.y);
    const r = this.planetRadius(s);
    if (p.x < -r * 3 || p.y < -r * 3 || p.x > this.W + r * 3 || p.y > this.H + r * 3) return null;
    const owner = this.ownerOf(s);
    const sprite = this.planets.get(s, r);
    const frame = Math.floor(this.time * (0.8 + (s.seed % 7) * 0.12) + s.seed) % FRAMES;
    if (sprite) {
      ctx.drawImage(sprite.canvas, frame * sprite.size, 0, sprite.size, sprite.size,
        Math.round(p.x) - sprite.pad - r, Math.round(p.y) - sprite.pad - r, sprite.size, sprite.size);
    } else {
      ctx.fillStyle = '#4a4652';
      ctx.beginPath(); ctx.arc(Math.round(p.x), Math.round(p.y), r, 0, Math.PI * 2); ctx.fill();
    }
    if (owner != null) {
      const col = this.colorOf(owner);
      circle(ctx, p.x, p.y, r + 2, col);
      const f = getFaction(this.world, owner);
      if (f && f.capital === s.id) {
        // Little pixel crown.
        const cx = Math.round(p.x), cy = Math.round(p.y) - r - 6;
        ctx.fillStyle = '#ffd23f';
        ctx.fillRect(cx - 2, cy + 1, 5, 2);
        ctx.fillRect(cx - 2, cy, 1, 1); ctx.fillRect(cx, cy - 1, 1, 2); ctx.fillRect(cx + 2, cy, 1, 1);
      }
      if (isShielded(this.world, owner)) circle(ctx, p.x, p.y, r + 5, '#7fd3ff', 1 + (Math.floor(this.time * 4) % 2));
      if (this.myId != null && allied(this.world, this.myId, owner)) {
        // Little green plus: a friend's world.
        const ax = Math.round(p.x) - r - 4, ay = Math.round(p.y) - r - 4;
        ctx.fillStyle = '#05060d';
        ctx.fillRect(ax - 2, ay - 1, 5, 3); ctx.fillRect(ax - 1, ay - 2, 3, 5);
        ctx.fillStyle = '#52e36a';
        ctx.fillRect(ax - 1, ay, 3, 1); ctx.fillRect(ax, ay - 1, 1, 3);
      }
      if (s.station) {
        const a = this.time * 0.6 + s.id;
        const st = stationSprite(col);
        ctx.drawImage(st, Math.round(p.x + Math.cos(a) * (r + 6) - 3), Math.round(p.y + Math.sin(a) * (r + 6) * 0.6 - 3));
      }
    } else if (countShips(s.ships) > 0) {
      // Pirates lurking.
      ctx.fillStyle = '#ff4d5e';
      ctx.fillRect(Math.round(p.x) + r + 1, Math.round(p.y) - r - 1, 2, 2);
    }
    return { p, r, owner };
  }

  drawFleet(ctx, fl) {
    const pos = fleetPosition(this.world, fl);
    const p = this.toScreen(pos.x, pos.y);
    if (p.x < -20 || p.y < -20 || p.x > this.W + 20 || p.y > this.H + 20) return;
    const col = this.colorOf(fl.owner);
    let main = 'fighter';
    for (const t of SHIP_TYPES) if (fl.ships[t] > 0) main = t;
    const n = countShips(fl.ships);
    const escorts = Math.min(2, n - 1);
    for (let i = escorts; i >= 1; i--) {
      const off = (i === 1 ? -1 : 1) * 4;
      const bx = p.x - Math.cos(pos.angle) * 5 * i + Math.cos(pos.angle + Math.PI / 2) * off;
      const by = p.y - Math.sin(pos.angle) * 5 * i + Math.sin(pos.angle + Math.PI / 2) * off;
      const es = shipSprite('fighter', col, pos.angle);
      ctx.drawImage(es, Math.round(bx - es.width / 2), Math.round(by - es.height / 2));
    }
    const s = shipSprite(main, col, pos.angle);
    ctx.drawImage(s, Math.round(p.x - s.width / 2), Math.round(p.y - s.height / 2));
    if (Math.random() < 0.5) {
      this.fx.particle(pos.x, pos.y, -Math.cos(pos.angle) * s.width / 2, -Math.sin(pos.angle) * s.width / 2,
        -Math.cos(pos.angle) * 6 + (Math.random() - 0.5) * 3, -Math.sin(pos.angle) * 6 + (Math.random() - 0.5) * 3, 0.4, '#ffb347');
    }
    if (this.cam.zoom > 0.2 || fl.owner === this.myId) drawText(ctx, String(n), p.x + 6, p.y - 9, col, 1);
    if (fl.owner === this.myId) {
      const tgt = this.world.systems[fl.target];
      const tp = this.toScreen(tgt.x, tgt.y);
      let prev = p;
      for (let i = fl.leg + 1; i < fl.path.length; i++) {
        const q = this.world.systems[fl.path[i]];
        const qp = this.toScreen(q.x, q.y);
        line(ctx, prev.x, prev.y, qp.x, qp.y, shade(col, 0.8), 1, Math.floor(this.time * 8));
        prev = qp;
      }
      const tr = this.planetRadius(tgt) + 4;
      const blink = Math.floor(this.time * 3) % 2;
      if (blink) circle(ctx, tp.x, tp.y, tr, fl.mode === 'attack' ? '#ff4d5e' : col, 2);
    }
  }

  drawSelection(ctx, s, color = '#ffffff') {
    const p = this.toScreen(s.x, s.y);
    const r = this.planetRadius(s) + 5 + (Math.floor(this.time * 2.5) % 2);
    ctx.fillStyle = color;
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const cx = Math.round(p.x + sx * r), cy = Math.round(p.y + sy * r);
      ctx.fillRect(cx - (sx > 0 ? 3 : 0), cy, 4, 1);
      ctx.fillRect(cx, cy - (sy > 0 ? 3 : 0), 1, 4);
    }
  }

  draw(dt) {
    if (!this.world) return;
    const ctx = this.ctx;
    this.time += dt;
    if (this.camTarget) {
      const k = 1 - Math.pow(0.002, dt);
      this.cam.x += (this.camTarget.x - this.cam.x) * k;
      this.cam.y += (this.camTarget.y - this.cam.y) * k;
      this.cam.zoom += (this.camTarget.zoom - this.cam.zoom) * k;
      if (Math.abs(this.camTarget.x - this.cam.x) < 0.5 && Math.abs(this.camTarget.zoom - this.cam.zoom) < 0.002) this.camTarget = null;
    }
    this.fx.update(dt);
    const sh = this.fx.shakeAmt;
    this.shakeX = sh > 0.2 ? Math.round((Math.random() - 0.5) * sh * 2) : 0;
    this.shakeY = sh > 0.2 ? Math.round((Math.random() - 0.5) * sh * 2) : 0;
    this.planets.resetBudget(4);

    if (this.view === 'surface' && this.surface.sys) {
      this.drawBackground(ctx);
      this.surface.draw(ctx, dt);
      return;
    }
    this.drawBackground(ctx);
    this.drawTerritory(ctx);
    this.drawLanes(ctx);
    const drawn = [];
    for (const s of this.world.systems) {
      const d = this.drawPlanet(ctx, s);
      if (d) drawn.push([s, d]);
    }
    for (const fl of this.world.fleets) this.drawFleet(ctx, fl);
    this.fx.draw(ctx);
    // Highlights for start / target picking.
    if (this.highlights.size) {
      const pulse = Math.floor(this.time * 3) % 2;
      for (const id of this.highlights) {
        const s = this.world.systems[id];
        const p = this.toScreen(s.x, s.y);
        circle(ctx, p.x, p.y, this.planetRadius(s) + 4 + pulse, this.highlightColor, 2);
      }
    }
    // Labels.
    const showNames = this.cam.zoom > 0.22;
    for (const [s, d] of drawn) {
      if (!showNames && s.id !== this.selected && d.owner !== this.myId) continue;
      if (!showNames && d.owner === this.myId && this.cam.zoom < 0.14) continue;
      const col = d.owner != null ? shade(this.colorOf(d.owner), 1.25) : '#7b84a3';
      drawText(ctx, s.name, d.p.x, d.p.y + d.r + 5, col, 1, 'center');
    }
    if (this.selected != null) this.drawSelection(ctx, this.world.systems[this.selected]);
  }
}

