// Visual effects: particles, lasers, explosions, shockwaves, and full battle scenes.
import { line, circle, fillCircle, drawText, shade } from './pixel.js';
import { shipSprite } from './sprites.js';
import { SHIP_TYPES } from '../../../shared/rules.js';

const EXPLO = ['#ffffff', '#fff3a0', '#ffc23d', '#ff7a24', '#c4361c', '#5a1a14'];

export class FX {
  constructor(renderer) {
    this.r = renderer;
    this.particles = [];
    this.lasers = [];
    this.rings = [];
    this.explosions = [];
    this.texts = [];
    this.flashes = [];
    this.scenes = [];
    this.beams = [];
    this.shakeAmt = 0;
    this.ownerOverride = new Map();
    this.listeners = {};
  }

  on(name, fn) { (this.listeners[name] ||= []).push(fn); }
  emit(name, data) { for (const fn of this.listeners[name] || []) fn(data); }

  shake(a) { this.shakeAmt = Math.max(this.shakeAmt, a); }

  particle(wx, wy, ox, oy, vx, vy, life, color, size = 1, drag = 0.92) {
    if (this.particles.length > 1800) this.particles.shift();
    this.particles.push({ wx, wy, ox, oy, vx, vy, life, max: life, color, size, drag });
  }

  burst(wx, wy, color, n = 20, speed = 40, ox = 0, oy = 0) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = speed * (0.3 + Math.random() * 0.9);
      const c = Array.isArray(color) ? color[Math.floor(Math.random() * color.length)] : color;
      this.particle(wx, wy, ox, oy, Math.cos(a) * s, Math.sin(a) * s, 0.5 + Math.random() * 0.8, c, Math.random() < 0.25 ? 2 : 1);
    }
  }

  explosion(wx, wy, ox, oy, size = 4) {
    this.explosions.push({ wx, wy, ox, oy, t: 0, size });
    this.burst(wx, wy, EXPLO.slice(0, 4), 6 + size * 2, 18 + size * 6, ox, oy);
  }

  laser(wx, wy, x1, y1, x2, y2, color) {
    this.lasers.push({ wx, wy, x1, y1, x2, y2, color, life: 0.12 + Math.random() * 0.08 });
  }

  ring(wx, wy, color, maxR, speed = 60, width = 1) {
    this.rings.push({ wx, wy, r: 2, maxR, speed, color, width });
  }

  text(wx, wy, text, color, scale = 1, life = 1.6, oy = -12) {
    this.texts.push({ wx, wy, oy, text, color, scale, life, max: life });
  }

  flash(wx, wy, radius) {
    this.flashes.push({ wx, wy, radius, life: 0.25, max: 0.25 });
  }

  beam(ax, ay, bx, by, color, life = 0.45) {
    this.beams.push({ ax, ay, bx, by, color, life, max: life });
  }

  // An empire surrenders: its worlds flip one after another, rippling out from the fallen capital.
  playCapitulation(ev, world) {
    if (this.scenes.some((s) => s.ev.id === ev.id)) return;
    this.scenes.push(new CapitulationScene(this, ev, world));
  }

  playBattle(ev, world, myId) {
    if (this.scenes.some((s) => s.ev.id === ev.id)) return;
    const scene = new BattleScene(this, ev, world, myId);
    this.scenes.push(scene);
    if (ev.result === 'conquered') this.ownerOverride.set(ev.sys, ev.def ?? null);
  }

  update(dt) {
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 12);
    for (const p of this.particles) {
      p.ox += p.vx * dt;
      p.oy += p.vy * dt;
      const d = Math.pow(p.drag, dt * 60);
      p.vx *= d;
      p.vy *= d;
      p.life -= dt;
    }
    this.particles = this.particles.filter((p) => p.life > 0);
    for (const l of this.lasers) l.life -= dt;
    this.lasers = this.lasers.filter((l) => l.life > 0);
    for (const r of this.rings) r.r += r.speed * dt;
    this.rings = this.rings.filter((r) => r.r < r.maxR);
    for (const e of this.explosions) e.t += dt;
    this.explosions = this.explosions.filter((e) => e.t < 0.55);
    for (const t of this.texts) { t.life -= dt; t.oy -= dt * 8; }
    this.texts = this.texts.filter((t) => t.life > 0);
    for (const f of this.flashes) f.life -= dt;
    this.flashes = this.flashes.filter((f) => f.life > 0);
    for (const b of this.beams) b.life -= dt;
    this.beams = this.beams.filter((b) => b.life > 0);
    for (const s of this.scenes) s.update(dt);
    this.scenes = this.scenes.filter((s) => !s.done);
  }

  draw(ctx) {
    const r = this.r;
    for (const s of this.scenes) s.draw(ctx);
    for (const b of this.beams) {
      const a = r.toScreen(b.ax, b.ay), c = r.toScreen(b.bx, b.by);
      const k = b.life / b.max;
      line(ctx, a.x, a.y, c.x, c.y, k > 0.5 ? '#ffffff' : b.color, k > 0.4 ? 2 : 1);
    }
    for (const l of this.lasers) {
      const p = r.toScreen(l.wx, l.wy);
      line(ctx, p.x + l.x1, p.y + l.y1, p.x + l.x2, p.y + l.y2, l.color);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(Math.round(p.x + l.x2) - 1, Math.round(p.y + l.y2) - 1, 2, 2);
    }
    for (const e of this.explosions) {
      const p = r.toScreen(e.wx, e.wy);
      const k = e.t / 0.55;
      const col = EXPLO[Math.min(EXPLO.length - 1, Math.floor(k * EXPLO.length))];
      const rad = e.size * (0.4 + k * 1.1);
      if (k < 0.5) fillCircle(ctx, p.x + e.ox, p.y + e.oy, rad, col);
      else circle(ctx, p.x + e.ox, p.y + e.oy, rad, col);
    }
    for (const p of this.particles) {
      const s = r.toScreen(p.wx, p.wy);
      ctx.fillStyle = p.life / p.max < 0.3 ? shade(p.color, 0.5) : p.color;
      ctx.fillRect(Math.round(s.x + p.ox), Math.round(s.y + p.oy), p.size, p.size);
    }
    for (const g of this.rings) {
      const p = r.toScreen(g.wx, g.wy);
      const fade = g.r / g.maxR;
      const col = fade > 0.7 ? shade(g.color, 0.5) : g.color;
      circle(ctx, p.x, p.y, g.r, col, fade > 0.5 ? 2 : 0);
      if (g.width > 1) circle(ctx, p.x, p.y, g.r - 1, col, fade > 0.5 ? 2 : 0);
    }
    for (const f of this.flashes) {
      const p = r.toScreen(f.wx, f.wy);
      fillCircle(ctx, p.x, p.y, f.radius * (1 + (1 - f.life / f.max) * 0.6), f.life / f.max > 0.5 ? '#ffffff' : '#fff3a0');
    }
    for (const t of this.texts) {
      const p = r.toScreen(t.wx, t.wy);
      if (t.life / t.max < 0.25 && Math.floor(t.life * 20) % 2) continue;
      drawText(ctx, t.text, p.x, p.y + t.oy, t.color, t.scale, 'center');
    }
  }
}

class CapitulationScene {
  constructor(fx, ev, world) {
    this.fx = fx;
    this.ev = ev;
    this.t = 0;
    this.done = false;
    const cap = world.systems[ev.sys];
    this.cap = cap;
    this.color = fx.r.colorOf(ev.by);
    // Wait for the capital's own battle to finish before the dominoes fall.
    const battle = fx.scenes.find((s) => s.ev && s.ev.type === 'battle' && s.ev.sys === ev.sys && !s.flipped);
    const start = battle ? 3.6 : 0.4;
    this.items = ev.systems.map((id) => {
      const s = world.systems[id];
      return { id, wx: s.x, wy: s.y, at: start + Math.hypot(s.x - cap.x, s.y - cap.y) / 240, done: false };
    }).sort((a, b) => a.at - b.at);
    this.started = false;
    this.startAt = start - 0.2;
    for (const it of this.items) fx.ownerOverride.set(it.id, ev.owner);
  }

  update(dt) {
    const fx = this.fx;
    this.t += dt;
    if (!this.started && this.t >= this.startAt) {
      this.started = true;
      fx.ring(this.cap.x, this.cap.y, this.color, 160, 120, 2);
      fx.ring(this.cap.x, this.cap.y, '#ffffff', 110, 90, 1);
      fx.shake(7);
      fx.emit('capitulation', this.ev);
    }
    for (const it of this.items) {
      if (it.done || this.t < it.at) continue;
      it.done = true;
      fx.ownerOverride.delete(it.id);
      fx.beam(this.cap.x, this.cap.y, it.wx, it.wy, this.color);
      fx.flash(it.wx, it.wy, 7);
      fx.ring(it.wx, it.wy, this.color, 34, 60, 2);
      fx.burst(it.wx, it.wy, [this.color, '#ffffff', '#ffd23f'], 26, 45);
      fx.text(it.wx, it.wy, 'SURRENDERED', this.color, 1, 1.6, -16);
      fx.shake(2.5);
      fx.emit('capflip', it.id);
    }
    if (this.items.every((i) => i.done)) this.done = true;
  }

  draw() {}
}

// Picks up to `cap` sprites that stand in for a big fleet.
function representatives(force, cap) {
  const types = SHIP_TYPES.filter((t) => force[t] > 0);
  const total = types.reduce((a, t) => a + force[t], 0);
  const out = [];
  for (const t of types) {
    const n = Math.max(1, Math.round((force[t] / Math.max(1, total)) * cap));
    for (let i = 0; i < Math.min(n, force[t]); i++) out.push({ type: t, alive: true, real: force[t] });
  }
  return out.slice(0, cap + 2);
}

class BattleScene {
  constructor(fx, ev, world, myId) {
    this.fx = fx;
    this.ev = ev;
    this.myId = myId;
    this.sys = world.systems[ev.sys];
    this.t = 0;
    this.done = false;
    this.flipped = false;
    const attF = world.factions.find((f) => f.id === ev.att);
    const defF = world.factions.find((f) => f.id === ev.def);
    this.attColor = attF ? attF.color : '#ff4d5e';
    this.defColor = defF ? defF.color : '#9aa3b8';
    const from = ev.from != null ? world.systems[ev.from] : null;
    this.ang = from ? Math.atan2(from.y - this.sys.y, from.x - this.sys.x) : Math.random() * Math.PI * 2;
    this.R = fx.r.planetRadius(this.sys) + 4;
    this.att = representatives(ev.attForce, 10);
    this.def = representatives(ev.defForce, 8);
    this.att.forEach((u, i) => {
      const spread = (i / Math.max(1, this.att.length - 1) - 0.5) * 1.6;
      const a = this.ang + spread;
      const d = this.R + 12 + (i % 3) * 5;
      u.tx = Math.cos(a) * d; u.ty = Math.sin(a) * d;
      u.sx = Math.cos(this.ang) * (this.R + 70) + (Math.random() - 0.5) * 20;
      u.sy = Math.sin(this.ang) * (this.R + 70) + (Math.random() - 0.5) * 20;
      u.x = u.sx; u.y = u.sy;
      u.delay = Math.random() * 0.3;
    });
    this.def.forEach((u, i) => {
      const a = this.ang + Math.PI + (i / Math.max(1, this.def.length) - 0.5) * 2.2;
      const d = this.R + 4 + (i % 2) * 4;
      u.x = Math.cos(a) * d; u.y = Math.sin(a) * d;
      u.tx = Math.cos(this.ang) * (this.R + 4) + Math.cos(a) * 3;
      u.ty = Math.sin(this.ang) * (this.R + 4) + Math.sin(a) * 3;
    });
    this.hasStructures = !!(ev.defForce.station || ev.defForce.defense);
    this.arrive = 1.1;
    this.roundLen = 0.5;
    this.fightEnd = this.arrive + Math.max(1, ev.rounds.length) * this.roundLen;
    this.end = this.fightEnd + (ev.result === 'conquered' ? 2.6 : 1.6);
    this.killQueue = this.buildKills();
    this.nextShot = 0;
    const p = { wx: this.sys.x, wy: this.sys.y };
    this.w = p;
    fx.emit('battleStart', ev);
  }

  buildKills() {
    // Spread representative deaths across rounds in proportion to real losses.
    const kills = [];
    const plan = (units, force, side) => {
      const lost = {};
      this.ev.rounds.forEach((r, ri) => {
        for (const [k, v] of Object.entries(r[side])) {
          if (!force[k] || typeof force[k] !== 'number' || k === 'station' || k === 'defense') continue;
          lost[k] = (lost[k] || 0) + v;
          const reps = units.filter((u) => u.type === k);
          const shouldDead = Math.round((lost[k] / force[k]) * reps.length);
          const already = kills.filter((x) => x.side === side && x.u.type === k).length;
          for (let i = already; i < Math.min(shouldDead, reps.length); i++) {
            kills.push({ side, u: reps[i], at: this.arrive + ri * this.roundLen + Math.random() * this.roundLen });
          }
        }
      });
    };
    plan(this.att, this.ev.attForce, 'a');
    plan(this.def, this.ev.defForce, 'd');
    if (this.ev.result === 'destroyed') {
      for (const u of this.att) if (!kills.some((k) => k.u === u)) kills.push({ side: 'a', u, at: this.fightEnd - Math.random() * 0.4 });
    }
    if (this.ev.result === 'conquered' || this.ev.result === 'raided' || this.ev.result === 'invasion_failed') {
      for (const u of this.def) if (!kills.some((k) => k.u === u)) kills.push({ side: 'd', u, at: this.fightEnd - Math.random() * 0.4 });
    }
    return kills.sort((a, b) => a.at - b.at);
  }

  update(dt) {
    const fx = this.fx;
    this.t += dt;
    const t = this.t;
    // Fly in.
    for (const u of this.att) {
      if (!u.alive) continue;
      const k = Math.min(1, Math.max(0, (t - u.delay) / (this.arrive - 0.2)));
      const e = 1 - Math.pow(1 - k, 3);
      if (!u.leaving) {
        u.x = u.sx + (u.tx - u.sx) * e;
        u.y = u.sy + (u.ty - u.sy) * e;
        if (k < 1 && Math.random() < 0.5) {
          fx.particle(this.w.wx, this.w.wy, u.x - Math.cos(this.ang + Math.PI) * 3, u.y - Math.sin(this.ang + Math.PI) * 3,
            Math.cos(this.ang) * 10, Math.sin(this.ang) * 10, 0.3, '#ffb347');
        }
      }
    }
    // Shooting.
    if (t > this.arrive && t < this.fightEnd) {
      this.nextShot -= dt;
      while (this.nextShot <= 0) {
        this.nextShot += 0.06;
        this.shoot();
      }
    }
    while (this.killQueue.length && this.killQueue[0].at <= t) {
      const k = this.killQueue.shift();
      if (!k.u.alive) continue;
      k.u.alive = false;
      const big = { fighter: 3, corvette: 4, transport: 4, frigate: 5, cruiser: 7, dreadnought: 10 }[k.u.type] || 4;
      fx.explosion(this.w.wx, this.w.wy, k.u.x, k.u.y, big);
      fx.emit('explosion', { big });
      if (big >= 7) fx.shake(2);
    }
    // Aftermath.
    if (t > this.fightEnd) {
      const res = this.ev.result;
      if (res === 'retreat' || res === 'raided' || res === 'invasion_failed') {
        for (const u of this.att) {
          if (!u.alive) continue;
          u.leaving = true;
          u.x += Math.cos(this.ang) * 50 * dt;
          u.y += Math.sin(this.ang) * 50 * dt;
        }
        if (!this.labelled) {
          this.labelled = true;
          const txt = res === 'raided' ? 'RAIDED' : res === 'invasion_failed' ? 'INVASION FAILED' : 'RETREAT';
          fx.text(this.w.wx, this.w.wy, txt, '#ffd23f', 1, 1.8, -this.R - 8);
        }
      }
      if (res === 'destroyed' && !this.labelled) {
        this.labelled = true;
        fx.text(this.w.wx, this.w.wy, 'DEFENDED', this.defColor, 1, 1.8, -this.R - 8);
        fx.emit('defended', this.ev);
      }
      if (res === 'conquered') {
        const tt = t - this.fightEnd;
        // Drop pods rain onto the planet.
        if (tt < 0.9 && Math.random() < 0.7) {
          const src = this.att.filter((u) => u.alive)[Math.floor(Math.random() * this.att.length)] || { x: Math.cos(this.ang) * (this.R + 10), y: Math.sin(this.ang) * (this.R + 10) };
          const dx = -src.x, dy = -src.y, d = Math.hypot(dx, dy) || 1;
          fx.particle(this.w.wx, this.w.wy, src.x, src.y, (dx / d) * 45, (dy / d) * 45, d / 45, this.attColor, 1, 1);
        }
        if (tt > 0.95 && !this.flipped) this.flip();
      }
    }
    if (t > this.end) this.done = true;
  }

  shoot() {
    const fx = this.fx;
    const atts = this.att.filter((u) => u.alive);
    const defs = this.def.filter((u) => u.alive);
    const planetTarget = { x: Math.cos(this.ang) * (this.R - 4), y: Math.sin(this.ang) * (this.R - 4) };
    if (atts.length && Math.random() < 0.55) {
      const a = atts[Math.floor(Math.random() * atts.length)];
      const tgt = defs.length && Math.random() < 0.75 ? defs[Math.floor(Math.random() * defs.length)] : planetTarget;
      fx.laser(this.w.wx, this.w.wy, a.x, a.y, tgt.x + (Math.random() - 0.5) * 3, tgt.y + (Math.random() - 0.5) * 3, shade(this.attColor, 1.35));
      fx.emit('laser', 'a');
    } else if (atts.length) {
      let src;
      if (defs.length && (!this.hasStructures || Math.random() < 0.6)) src = defs[Math.floor(Math.random() * defs.length)];
      else if (this.hasStructures) {
        const a = this.ang + (Math.random() - 0.5) * 1.4;
        src = { x: Math.cos(a) * (this.R - 3), y: Math.sin(a) * (this.R - 3) };
      }
      if (src) {
        const tgt = atts[Math.floor(Math.random() * atts.length)];
        fx.laser(this.w.wx, this.w.wy, src.x, src.y, tgt.x + (Math.random() - 0.5) * 3, tgt.y + (Math.random() - 0.5) * 3, shade(this.defColor, 1.35));
        fx.emit('laser', 'd');
      }
    }
  }

  flip() {
    const fx = this.fx;
    this.flipped = true;
    fx.ownerOverride.delete(this.ev.sys);
    const { wx, wy } = this.w;
    fx.flash(wx, wy, this.R);
    fx.ring(wx, wy, '#ffffff', this.R + 30, 90, 1);
    fx.ring(wx, wy, this.attColor, this.R + 60, 55, 2);
    setTimeout(() => fx.ring(wx, wy, this.attColor, this.R + 90, 70, 1), 180);
    fx.burst(wx, wy, [this.attColor, shade(this.attColor, 1.5), '#ffffff', '#ffd23f'], 70, 70);
    fx.shake(5);
    const mine = this.ev.att === this.myId;
    const lost = this.ev.def === this.myId && this.myId != null;
    fx.text(wx, wy, lost ? 'LOST!' : 'CONQUERED!', lost ? '#ff4d5e' : this.attColor, 2, 2.2, -this.R - 10);
    fx.emit('conquered', { ev: this.ev, mine, lost });
  }

  draw(ctx) {
    const p = this.fx.r.toScreen(this.w.wx, this.w.wy);
    const drawUnit = (u, color, ang) => {
      if (!u.alive) return;
      const s = shipSprite(u.type, color, ang);
      ctx.drawImage(s, Math.round(p.x + u.x - s.width / 2), Math.round(p.y + u.y - s.height / 2));
    };
    for (const u of this.def) drawUnit(u, this.defColor, Math.atan2(u.ty - u.y, u.tx - u.x));
    for (const u of this.att) drawUnit(u, this.attColor, u.leaving ? this.ang : this.ang + Math.PI);
  }
}
