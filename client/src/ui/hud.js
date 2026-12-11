// In-game interface: top bar, planet panel, fleet launcher, toasts, banners, modals.
import {
  BUILDINGS, UNITS, SHIP_TYPES, MAX_LEVEL, PLANET_TYPES, SIZE_NAMES,
  buildingCost, buildingTime, levelCurve, stationStats, defenseStats,
} from '../../../shared/rules.js';
import {
  getFaction, systemIncome, factionIncome, factionUpkeep, ownedSystems, countShips, fleetCapacity,
  fleetPower, systemSpacePower, groundDefense, lanePath, pathLength, fleetSpeed, fleetEta, startOptions,
  isShielded, buildingLevel, defenseLevel, maxStHp, maxDefHp, canAfford, power, shipStrength,
} from '../../../shared/world.js';
import { pendingLevel, pendingType, unitLocked, unitSpeedBonus } from '../../../shared/commands.js';
import {
  surface, networks, yieldMult, maxBuildings, buildingCount, occupancy, TILE, tileBonus, ROAD_COST, cities,
} from '../../../shared/surface.js';
import { iconUrl } from '../render/sprites.js';
import { renderPlanetStrip, FRAMES } from '../render/planets.js';
import { sfx, vibrate, soundEnabled, setSound } from '../audio.js';
import { esc, fmt, fmtTime } from './util.js';

const ARMY = ['fighter', 'corvette', 'transport', 'frigate', 'cruiser', 'dreadnought', 'marine'];
const GROUND = ['town', 'factory', 'shipyard', 'barracks', 'defense'];

export class Hud {
  constructor(app, renderer, source) {
    this.app = app;
    this.r = renderer;
    this.src = source;
    this.root = document.getElementById('ui');
    this.sel = null;
    this.tab = 'build';
    this.slot = null;
    this.mode = 'normal';
    this.sendFrom = null;
    this.sig = '';
    this.tick = 0;
    this.slowTick = 0;
    this.seenFleets = new Set();
    this.endShown = false;
    this.deadShown = false;
    this.adoptShown = false;
    this.planetImgs = new Map();
    this.mount();
    renderer.onTap = (id) => this.tap(id);
    renderer.onEnterSurface = (id) => this.enterSurface(id);
    renderer.onExitSurface = () => this.exitSurface();
    renderer.onSurfaceTap = (t) => this.surfaceTap(t);
    renderer.onRoad = (tiles) => this.placeRoad(tiles);
    renderer.canEditSurface = () => this.surfSys()?.owner === this.myId && this.myId != null;
    this.ssig = '';
    source.onEvent((ev) => this.onEvent(ev));
    if (source.onAway) source.onAway((a) => this.showAway(a));
    const fx = renderer.fx;
    fx.listeners = {};
    fx.on('laser', (side) => sfx.laser(side));
    fx.on('explosion', ({ big }) => sfx.explosion(big));
    fx.on('conquered', ({ ev, mine, lost }) => {
      const name = this.sysName(ev.sys);
      if (mine) {
        sfx.conquer();
        vibrate([60, 40, 140]);
        this.banner('CONQUERED!', name, this.colorOf(ev.att));
      } else if (lost) {
        sfx.lost();
        vibrate([220, 80, 220]);
        this.banner('SYSTEM LOST', name, '#ff4d5e');
      } else {
        sfx.explosion(8);
      }
    });
    fx.on('defended', (ev) => {
      if (ev.def === this.myId) {
        sfx.done();
        this.banner('DEFENDED!', this.sysName(ev.sys), '#52e36a');
      }
    });
  }

  get world() { return this.src.world; }
  get myId() { return this.src.myId; }
  get me() { return getFaction(this.world, this.myId); }
  sysName(id) { return this.world.systems[id]?.name ?? '?'; }
  colorOf(fid) { return getFaction(this.world, fid)?.color ?? '#9aa3b8'; }
  nameOf(fid) { return fid == null ? 'Natives' : getFaction(this.world, fid)?.name ?? 'Unknown'; }
  rt(gameSeconds) { return gameSeconds / this.world.speed; }

  mount() {
    this.root.innerHTML = `
      <div id="topbar">
        <button class="btn" data-act="menu"><img class="icon s" src="${iconUrl('menu')}" alt="menu"></button>
        <div class="res"><img class="icon" src="${iconUrl('credits')}"><div><b id="r-c">0</b><br><small id="r-ci"></small></div></div>
        <div class="res"><img class="icon" src="${iconUrl('metal')}"><div><b id="r-m">0</b><br><small id="r-mi"></small></div></div>
        <div class="res"><img class="icon" src="${iconUrl('planets')}"><b id="r-p">0</b></div>
      </div>
      <div id="sidebtns">
        <button class="btn" data-act="home" aria-label="Home"><img class="icon" src="${iconUrl('home')}"></button>
        <button class="btn" data-act="fit" aria-label="Overview"><img class="icon" src="${iconUrl('fit')}"></button>
        <button class="btn" data-act="ranks" aria-label="Rankings"><img class="icon" src="${iconUrl('crown')}"></button>
      </div>
      <div id="modebar" class="px hidden"></div>
      <div id="toasts"></div>
      <div id="banner"></div>
      <div id="panel" class="px hidden"></div>
      <div id="surfbar" class="px hidden"></div>
      <div id="modal"></div>
      <div id="conn" class="conn px hidden"></div>`;
    this.$ = (id) => document.getElementById(id);
    this.onClick = (e) => {
      const b = e.target.closest('[data-act]');
      if (!b || b.disabled) return;
      this.act(b.dataset.act, b.dataset);
    };
    this.onInput = (e) => {
      if (e.target.dataset.slide != null) this.slide(e.target);
    };
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('input', this.onInput);
    if (this.src.onStatus) {
      this.src.onStatus((s) => {
        const c = this.$('conn');
        if (!c) return;
        c.classList.toggle('hidden', s === 'online');
        c.textContent = s === 'reconnecting' ? 'RECONNECTING...' : s;
      });
    }
  }

  destroy() {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('input', this.onInput);
    this.root.innerHTML = '';
    this.r.onTap = () => {};
    this.r.onEnterSurface = () => {};
    this.r.onExitSurface = () => {};
    this.r.onSurfaceTap = () => {};
    this.r.onRoad = () => {};
    this.r.view = 'galaxy';
    this.r.selected = null;
    this.r.highlights = new Set();
  }

  // ---------- actions ----------
  async cmd(c, okSound = sfx.build) {
    const r = await this.src.command(c);
    if (!r.ok) {
      this.toast(r.error, 'bad');
      sfx.error();
    } else if (okSound) {
      okSound();
    }
    this.sig = '';
    return r;
  }

  act(a, d) {
    if (a !== 'slide') sfx.tap();
    const sys = this.sel != null ? this.world.systems[this.sel] : null;
    switch (a) {
      case 'menu': return this.showMenu();
      case 'home': if (this.me?.capital != null) { this.r.focus(this.me.capital, 0.4, 0.2); this.select(this.me.capital); } return;
      case 'fit': this.select(null); this.r.camTarget = null; return this.r.fitAll();
      case 'ranks': return this.showRanks();
      case 'close': return this.select(null);
      case 'tab': this.tab = d.tab; this.slot = null; this.sig = ''; return;
      case 'slot': this.slot = this.slot === Number(d.i) ? null : Number(d.i); this.sig = ''; return;
      case 'build': return this.cmd({ type: 'build', sys: sys.id, slot: Number(d.slot), building: d.b }).then((r) => { if (r.ok) this.slot = null; });
      case 'upgrade': return this.cmd({ type: 'upgrade', sys: sys.id, slot: Number(d.slot) });
      case 'train': return this.cmd({ type: 'train', sys: sys.id, unit: d.u, count: Number(d.n) });
      case 'cancel': return this.cmd({ type: 'cancel', sys: sys.id, queue: d.q, index: Number(d.i) }, null);
      case 'sendmode': return this.enterTarget(sys.id);
      case 'canceltarget': this.mode = 'normal'; this.sendFrom = null; return;
      case 'attack': {
        const from = this.bestSource(sys.id);
        if (from == null) return this.toast('No ships nearby. Build some at a Shipyard!', 'bad');
        return this.openSend(from, sys.id);
      }
      case 'settle': return this.cmd({ type: 'start', sys: sys.id }, sfx.conquer).then((r) => {
        if (r.ok) {
          this.banner('WELCOME', sys.name, this.me.color);
          this.r.focus(sys.id, 0.42, 0.2);
          this.mode = 'normal';
          this.tab = 'build';
          this.deadShown = false;
        }
      });
      case 'adopt': return this.cmd({ type: 'adopt', faction: Number(d.f) }, sfx.conquer).then((r) => {
        if (r.ok) { this.closeModal(); if (this.me.capital != null) this.r.focus(this.me.capital, 0.4); }
      });
      case 'src-prev': case 'src-next': return this.cycleSource(a === 'src-next' ? 1 : -1);
      case 'send-all': return this.sendAll(true);
      case 'send-none': return this.sendAll(false);
      case 'launch': return this.launch();
      case 'modal-close': return this.closeModal();
      case 'sound': setSound(!soundEnabled()); return this.showMenu();
      case 'help': return this.showHelp();
      case 'quit': this.closeModal(); return this.app.quit();
      case 'newgame': this.closeModal(); return this.app.newGameScreen();
      case 'surface': return this.enterSurface(this.sel);
      case 'exitsurf': return this.exitSurface();
      case 'tool': this.r.surface.tool = d.tool; this.r.surface.armed = null; if (d.tool !== 'select') this.r.surface.selected = null; this.ssig = ''; return;
      case 'sup': return this.cmd({ type: 'upgrade', sys: this.r.surface.sysId, slot: Number(d.slot) });
      case 'sdemolish': {
        const sv = this.r.surface;
        const ss = this.surfSys();
        const w = surface(ss).w;
        return this.cmd({ type: 'demolish', sys: ss.id, x: sv.selected % w, y: Math.floor(sv.selected / w) }, sfx.explosion).then((r) => { if (r.ok) sv.selected = null; });
      }
      case 'focus': this.closeModal(); this.r.focus(Number(d.sys), null, 0.2); return this.select(Number(d.sys));
      default:
    }
  }

  select(id) {
    this.sel = id;
    this.slot = null;
    this.r.selected = id;
    this.sig = '';
    if (id != null) {
      const s = this.world.systems[id];
      if (s.owner !== this.myId) this.tab = 'intel';
      else if (this.tab === 'intel') this.tab = 'build';
    }
  }

  tap(id) {
    if (this.mode === 'target') {
      if (id == null) return;
      if (id === this.sendFrom) { this.mode = 'normal'; this.sendFrom = null; return; }
      const from = this.sendFrom;
      this.mode = 'normal';
      this.sendFrom = null;
      sfx.select();
      return this.openSend(from, id);
    }
    if (id != null) {
      sfx.select();
      // Keep the tapped system visible above the bottom panel.
      const s = this.world.systems[id];
      const p = this.r.toScreen(s.x, s.y);
      if (p.y > this.r.H * 0.38) this.r.focus(id, this.r.cam.zoom, 0.2);
    }
    this.select(id);
  }

  enterTarget(fromId) {
    this.mode = 'target';
    this.sendFrom = fromId;
    this.select(null);
    this.toast('Tap the system you want to send the fleet to', 'warn');
  }

  bestSource(targetId) {
    let best = null, bestScore = Infinity;
    for (const s of ownedSystems(this.world, this.myId)) {
      if (countShips(s.ships) === 0 || s.id === targetId) continue;
      const p = lanePath(this.world, s.id, targetId);
      if (!p) continue;
      const score = pathLength(this.world, p) - fleetPower(s.ships) * 0.5;
      if (score < bestScore) { bestScore = score; best = s.id; }
    }
    return best;
  }

  // ---------- fleet launcher ----------
  openSend(from, to) {
    const src = this.world.systems[from];
    if (!src || src.owner !== this.myId) return;
    if (countShips(src.ships) === 0) return this.toast(`No ships at ${src.name}`, 'bad');
    const ships = { ...src.ships };
    this.send = { from, to, ships, troops: Math.min(src.troops, fleetCapacity(ships)) };
    this.renderSend();
  }

  cycleSource(dir) {
    const opts = ownedSystems(this.world, this.myId).filter((s) => countShips(s.ships) > 0 && s.id !== this.send.to);
    if (!opts.length) return;
    const i = opts.findIndex((s) => s.id === this.send.from);
    const next = opts[(i + dir + opts.length) % opts.length];
    this.openSend(next.id, this.send.to);
  }

  sendAll(all) {
    const src = this.world.systems[this.send.from];
    for (const t of SHIP_TYPES) this.send.ships[t] = all ? src.ships[t] || 0 : 0;
    this.send.troops = all ? Math.min(src.troops, fleetCapacity(this.send.ships)) : 0;
    this.renderSend();
  }

  slide(input) {
    const k = input.dataset.slide;
    const v = Number(input.value);
    if (k === 'troops') this.send.troops = v;
    else this.send.ships[k] = v;
    const cap = fleetCapacity(this.send.ships);
    const src = this.world.systems[this.send.from];
    const tIn = document.querySelector('[data-slide="troops"]');
    if (tIn) {
      tIn.max = Math.min(src.troops, cap);
      if (this.send.troops > tIn.max) { this.send.troops = Number(tIn.max); tIn.value = tIn.max; }
    }
    this.updateSendInfo();
  }

  renderSend() {
    const w = this.world, s = this.send;
    const src = w.systems[s.from], dst = w.systems[s.to];
    const own = dst.owner === this.myId;
    const rows = SHIP_TYPES.filter((t) => (src.ships[t] || 0) > 0).map((t) => `
      <div class="slider-row"><img class="icon l" src="${iconUrl(t, this.me.color)}">
        <div class="grow"><div class="h" style="font-size:8px">${UNITS[t].name}</div>
        <input type="range" min="0" max="${src.ships[t]}" value="${s.ships[t] || 0}" data-slide="${t}"></div>
        <span class="cnt" data-cnt="${t}"></span></div>`).join('');
    const cap = fleetCapacity(s.ships);
    this.modal(`
      <h2>${own ? 'MOVE FLEET' : 'LAUNCH ATTACK'}</h2>
      <div class="row"><button class="btn tiny" data-act="src-prev">&lt;</button>
        <div class="grow" style="text-align:center"><span class="muted">FROM</span> <b>${esc(src.name)}</b></div>
        <button class="btn tiny" data-act="src-next">&gt;</button></div>
      <div style="text-align:center;margin:4px 0 8px"><span class="muted">TO</span> <b style="color:${this.colorOf(dst.owner)}">${esc(dst.name)}</b>
        <span class="muted">(${esc(this.nameOf(dst.owner))})</span></div>
      ${rows}
      <div class="slider-row"><img class="icon l" src="${iconUrl('marine')}">
        <div class="grow"><div class="h" style="font-size:8px">Marines</div>
        <input type="range" min="0" max="${Math.min(src.troops, cap)}" value="${s.troops}" data-slide="troops"></div>
        <span class="cnt" data-cnt="troops"></span></div>
      <div class="compare" id="send-info"></div>
      <div class="row"><button class="btn small" data-act="send-all">ALL</button><button class="btn small" data-act="send-none">NONE</button>
        <div class="grow"></div><button class="btn small" data-act="modal-close">CANCEL</button></div>
      <button class="btn big wide ${own ? 'green' : 'red'}" data-act="launch" id="launch-btn">${own ? 'SEND' : 'ATTACK!'}</button>`);
    this.updateSendInfo();
  }

  updateSendInfo() {
    const w = this.world, s = this.send;
    const src = w.systems[s.from], dst = w.systems[s.to];
    for (const t of SHIP_TYPES) {
      const c = document.querySelector(`[data-cnt="${t}"]`);
      if (c) c.textContent = `${s.ships[t] || 0}/${src.ships[t] || 0}`;
    }
    const cap = fleetCapacity(s.ships);
    const tc = document.querySelector('[data-cnt="troops"]');
    if (tc) tc.textContent = `${s.troops}/${src.troops}`;
    const n = countShips(s.ships);
    const path = lanePath(w, s.from, s.to);
    const info = this.$('send-info');
    const btn = this.$('launch-btn');
    if (!info) return;
    if (!path) { info.innerHTML = '<span class="red-t">No hyperlane route.</span>'; btn.disabled = true; return; }
    const eta = n ? pathLength(w, path) / fleetSpeed(s.ships) : 0;
    let html = `<div>Ships: <b>${n}</b> · Room for marines: <b>${cap}</b> · ETA <b>${fmtTime(this.rt(eta))}</b></div>`;
    if (dst.owner !== this.myId) {
      const mine = fleetPower(s.ships);
      const theirs = systemSpacePower(dst);
      const ratio = mine / Math.max(1, mine + theirs);
      const verdict = theirs === 0 ? ['NO DEFENDERS', 'green-t'] : ratio > 0.62 ? ['LIKELY WIN', 'green-t'] : ratio > 0.45 ? ['RISKY', 'c'] : ['SUICIDE', 'red-t'];
      const gd = groundDefense(dst);
      html += `<div style="margin-top:6px">Space battle: <b class="${verdict[1]}">${verdict[0]}</b></div>
        <div class="vs"><i style="width:${ratio * 100}%;background:${this.me.color}"></i><i style="flex:1;background:${this.colorOf(dst.owner)}"></i></div>
        <div>Invasion: ${s.troops > 0
    ? `${s.troops} marines vs ~${Math.ceil(gd)} defenders → <b class="${s.troops > gd ? 'green-t' : 'red-t'}">${s.troops > gd ? 'CAPTURE' : 'TOO FEW'}</b>`
    : '<span class="c">no marines, raid only</span>'}</div>`;
      if (isShielded(w, dst.owner)) html += '<div class="red-t">Target is under a newcomer shield.</div>';
    }
    info.innerHTML = html;
    btn.disabled = n === 0;
  }

  async launch() {
    const s = this.send;
    const r = await this.cmd({ type: 'send', from: s.from, to: s.to, ships: s.ships, troops: s.troops }, sfx.launch);
    if (r.ok) {
      this.closeModal();
      vibrate(40);
      this.toast(`Fleet launched to ${this.sysName(s.to)}`, 'good', s.to);
      this.select(null);
    }
  }

  // ---------- planet surface (city building) ----------
  surfSys() {
    return this.r.view === 'surface' ? this.r.surface.sys : null;
  }

  enterSurface(id) {
    if (id == null) return;
    this.mode = this.mode === 'target' ? 'normal' : this.mode;
    this.sendFrom = null;
    this.select(null);
    this.r.enterSurface(id);
    this.r.surface.tool = 'select';
    this.ssig = '';
    sfx.launch();
    vibrate(30);
    this.$('sidebtns').classList.add('hidden');
  }

  exitSurface() {
    const id = this.r.surface.sysId;
    this.r.exitSurface();
    this.$('surfbar').classList.add('hidden');
    this.$('sidebtns').classList.remove('hidden');
    sfx.select();
    if (id != null) this.select(id);
  }

  async surfaceTap(t) {
    const sv = this.r.surface;
    const sys = this.surfSys();
    if (!sys) return;
    this.ssig = '';
    if (!t) { sv.selected = null; sv.armed = null; return; }
    const mine = sys.owner === this.myId;
    if (sv.tool === 'select' || !mine) {
      sv.selected = sv.selected === t.i ? null : t.i;
      sfx.tap();
      return;
    }
    if (sv.tool === 'demolish') {
      if (sv.armed === t.i) {
        sv.armed = null;
        const r = await this.cmd({ type: 'demolish', sys: sys.id, x: t.x, y: t.y }, sfx.explosion);
        if (r.ok) sv.pop(t.x, t.y, '#9aa3b8', 18);
      } else {
        sv.armed = t.i;
        sfx.tap();
      }
      return;
    }
    if (BUILDINGS[sv.tool]) {
      const r = await this.cmd({ type: 'build', sys: sys.id, building: sv.tool, x: t.x, y: t.y });
      if (r.ok) {
        sv.pop(t.x, t.y, '#ffd23f');
        vibrate(20);
      }
    }
  }

  async placeRoad(tiles) {
    const sys = this.surfSys();
    if (!sys) return;
    const r = await this.cmd({ type: 'road', sys: sys.id, tiles }, sfx.build);
    if (r.ok) {
      const w = surface(sys).w;
      for (const i of tiles.slice(0, 12)) this.r.surface.pop(i % w, Math.floor(i / w), '#c9d3e6', 4);
    }
  }

  buildingYield(sys, slot) {
    const b = sys.buildings[slot];
    const sp = this.world.speed * 60;
    const pt = PLANET_TYPES[sys.type];
    if (b.type === 'town') return `+${fmt(0.8 * levelCurve(b.level) * yieldMult(sys, slot) * pt.credits * sp)} credits/min`;
    if (b.type === 'factory') return `+${fmt(0.55 * levelCurve(b.level) * yieldMult(sys, slot) * pt.metal * sp)} metal/min`;
    return this.effect(b.type, b.level, sys);
  }

  linkText(sys, slot) {
    const b = sys.buildings[slot];
    const info = networks(sys).per[slot];
    if (!info || (b.type !== 'town' && b.type !== 'factory')) return '';
    const bits = [];
    if (!info.connected) bits.push('<span class="red-t">NOT CONNECTED: build a road to the hub (-40%)</span>');
    else if (b.type === 'town') bits.push(info.towns >= 4 ? `<span class="c">CITY of ${info.towns} towns +${Math.round(Math.min(1, 0.12 * (info.towns - 1)) * 100)}%</span>` : `<span class="green-t">Connected · ${info.towns} town${info.towns > 1 ? 's' : ''} linked (+${Math.round(Math.min(1, 0.12 * (info.towns - 1)) * 100)}%)</span>`);
    else bits.push(`<span class="green-t">Connected · ${info.towns} town${info.towns === 1 ? '' : 's'} supply workers (+${Math.round(Math.min(0.8, 0.1 * info.towns) * 100)}%)</span>`);
    if (b.type === 'town' && info.coastal) bits.push('<span class="blue-t">Coastal +25%</span>');
    if (b.type === 'factory' && info.ore) bits.push('<span class="c">Ore +50%</span>');
    return bits.join(' · ');
  }

  surfaceBarHtml(sys) {
    const sv = this.r.surface;
    const mine = sys.owner === this.myId;
    const owner = getFaction(this.world, sys.owner);
    const isCap = owner && owner.capital === sys.id;
    const count = buildingCount(sys), max = maxBuildings(sys, isCap);
    const inc = systemIncome(this.world, sys);
    const sp = this.world.speed * 60;
    let h = `<div class="row"><div class="grow"><b class="pname" style="color:${owner ? owner.color : '#dfe6ff'}">${esc(sys.name)}</b>
      <div class="psub">${mine ? `Buildings ${count}/${max} · <span class="c">+${fmt(inc.c * sp)}c</span> <span class="m">+${fmt(inc.m * sp)}m</span> /min` : esc(owner ? owner.name : 'Natives')}</div></div>
      <button class="btn small" data-act="exitsurf">SPACE</button></div><div class="sinfo">`;
    if (!mine) {
      h += 'Viewing only. Conquer this planet to build here.';
    } else if (sv.tool === 'select') {
      const sel = sv.selected;
      const svf = surface(sys);
      const occ = sel != null ? occupancy(sys).get(sel) : null;
      if (sel == null) {
        h += 'Tap a building to see it or upgrade it. Pick a tool below to build. Drag to look around, pinch out to return to space.';
      } else if (occ && occ.kind === 'hub') {
        h += `<b>Colony Hub</b> · Everything linked to the hub (by roads or by touching) earns full income. Linked towns become cities.`;
      } else if (occ && occ.kind === 'building') {
        const b = occ.b;
        const L = pendingLevel(sys, occ.slot);
        const next = L + 1;
        h += `<div class="row"><img class="icon l" src="${iconUrl(b.type)}"><div class="grow"><b>${BUILDINGS[b.type].name} L${b.level}</b>
          <div>${this.buildingYield(sys, occ.slot)}</div><div>${this.linkText(sys, occ.slot)}</div></div></div>
          <div class="row" style="margin-top:4px">${next <= MAX_LEVEL
    ? `<button class="btn small yellow" data-act="sup" data-slot="${occ.slot}" ${canAfford(this.me, buildingCost(b.type, next)) ? '' : 'disabled'}>UPGRADE L${next}</button> ${this.costHtml(buildingCost(b.type, next))} <span class="muted">${fmtTime(this.rt(buildingTime(b.type, next)))}</span>`
    : '<span class="c">MAX LEVEL</span>'}<span class="grow"></span><button class="btn tiny red" data-act="sdemolish">DEMOLISH</button></div>`;
      } else if (occ && occ.kind === 'pending') {
        h += `<b>${BUILDINGS[occ.q.building].name}</b> under construction.`;
      } else if (occ && occ.kind === 'road') {
        h += `Road. Links buildings to the hub. <button class="btn tiny red" data-act="sdemolish">REMOVE</button>`;
      } else {
        const t = svf.tiles[sel];
        h += {
          [TILE.LAND]: 'Open ground. Good for anything.',
          [TILE.ORE]: '<span class="c">Ore deposit.</span> Factories on or next to ore make +50% metal.',
          [TILE.WATER]: '<span class="blue-t">Water.</span> Towns next to water get +25% credits.',
          [TILE.ROCK]: 'Mountains. Nothing can be built here.',
          [TILE.HAZARD]: 'Hazard zone. Nothing can be built here.',
        }[t];
      }
    } else if (sv.tool === 'road') {
      h += `<b>ROAD</b> ${this.costHtml(ROAD_COST)} per tile. Drag your finger to draw. Link buildings to the hub for full income; 4+ linked towns make a <span class="c">CITY</span>.`;
    } else if (sv.tool === 'demolish') {
      h += '<b class="red-t">DEMOLISH</b> Tap a road or building, then tap it again to confirm. No refunds.';
    } else {
      const b = sv.tool;
      const tip = b === 'factory' ? ' <span class="c">+ tiles: ore, +50%.</span>' : b === 'town' ? ' <span class="c">+ tiles: coast, +25%.</span>' : '';
      h += `<b>${BUILDINGS[b].name}</b> ${this.costHtml(buildingCost(b, 1))} <span class="muted">${fmtTime(this.rt(buildingTime(b, 1)))}</span><br>${BUILDINGS[b].desc} Tap a green tile.${tip}`;
      if (count >= max) h += '<br><span class="red-t">Planet is full. Upgrade or demolish instead.</span>';
    }
    h += '</div>';
    if (mine) {
      const tools = [['select', 'fit', 'LOOK'], ['road', 'road', 'ROAD'], ['town', 'town', 'TOWN'], ['factory', 'factory', 'FACTORY'],
        ['shipyard', 'shipyard', 'YARD'], ['barracks', 'barracks', 'BARRACKS'], ['defense', 'defense', 'DEFENSE'], ['demolish', 'demolish', 'WRECK']];
      h += `<div class="tools">${tools.map(([t, icon, label]) => `<button class="tool ${sv.tool === t ? 'on' : ''}" data-act="tool" data-tool="${t}">
        <img class="icon" src="${iconUrl(icon)}"><span>${label}</span></button>`).join('')}</div>`;
    }
    return h;
  }

  updateSurfaceBar() {
    const bar = this.$('surfbar');
    const sys = this.surfSys();
    if (!sys) { bar.classList.add('hidden'); return; }
    const sv = this.r.surface;
    const sig = JSON.stringify([sys.id, sys.owner, sv.tool, sv.selected, sv.armed, sys.buildings, (sys.roads || []).length, sys.bq.map((q) => [q.slot, q.level]),
      this.affordSig(sys), Math.floor((this.me?.credits || 0) / 25), Math.floor((this.me?.metal || 0) / 25)]);
    if (sig !== this.ssig) {
      this.ssig = sig;
      bar.innerHTML = this.surfaceBarHtml(sys);
      bar.classList.remove('hidden');
    }
  }

  // ---------- modals ----------
  modal(html) {
    this.$('modal').innerHTML = `<div class="modal-wrap"><div class="modal px">${html}</div></div>`;
  }

  closeModal() { this.$('modal').innerHTML = ''; }

  showMenu() {
    const solo = this.src.kind === 'solo';
    this.modal(`<h2>MENU</h2>
      <div class="menu" style="width:100%">
        <button class="btn wide" data-act="modal-close">RESUME</button>
        <button class="btn wide" data-act="sound">SOUND: ${soundEnabled() ? 'ON' : 'OFF'}</button>
        <button class="btn wide" data-act="help">HOW TO PLAY</button>
        <button class="btn wide" data-act="ranks">RANKINGS</button>
        <button class="btn wide red" data-act="quit">${solo ? 'SAVE & EXIT' : 'LEAVE GALAXY'}</button>
      </div>
      <p class="foot">${solo ? 'Your galaxy keeps going while the app is closed.' : 'The galaxy keeps running on the server while you are away.'}</p>`);
  }

  showRanks() {
    const w = this.world;
    const rows = w.factions.filter((f) => !f.retired).map((f) => {
      const sys = ownedSystems(w, f.id);
      let ships = 0;
      for (const s of sys) ships += countShips(s.ships);
      for (const fl of w.fleets) if (fl.owner === f.id) ships += countShips(fl.ships);
      return { f, n: sys.length, ships };
    }).sort((a, b) => b.n - a.n || b.ships - a.ships);
    const total = w.systems.length;
    this.modal(`<h2>GALAXY RANKINGS</h2>
      <p class="muted">Control ${Math.ceil(total * 0.7)} of ${total} systems to win.</p>
      ${rows.map(({ f, n, ships }, i) => `<div class="rank"><b class="h" style="font-size:9px;width:22px">${i + 1}</b>
        <span class="swatch" style="background:${f.color}"></span>
        <span class="grow" style="${f.alive ? '' : 'text-decoration:line-through;opacity:.5'}">${esc(f.name)}${f.id === this.myId ? ' <b class="c">(YOU)</b>' : f.isBot ? ' <span class="muted">CPU</span>' : ''}</span>
        <span><img class="icon s" src="${iconUrl('planets')}"> ${n}</span>
        <span style="width:64px;text-align:right"><img class="icon s" src="${iconUrl('fighter', f.color)}"> ${fmt(ships)}</span></div>`).join('')}
      <button class="btn wide" data-act="modal-close" style="margin-top:12px">CLOSE</button>`);
  }

  showHelp() {
    this.modal(`<h2>HOW TO PLAY</h2><div class="help">
      <p><b>1. Settle.</b> Pick a homeworld. You start with a Town, Factory, Shipyard and Barracks.</p>
      <p><b>2. Build cities.</b> Pinch-zoom into your planet (or tap OPEN SURFACE) and place buildings on exact tiles. Towns make <span class="c">credits</span>, Factories make <span class="m">metal</span>.</p>
      <p><b>3. Connect.</b> Draw roads with your finger. Buildings linked to your hub earn full income; 4+ linked towns become a <span class="c">CITY</span> (up to +100%). Factories on ore get +50%, towns on the coast +25%. Upgrade up to L${MAX_LEVEL}.</p>
      <p><b>4. Arm up.</b> Shipyards build warships, Barracks train marines. Transports carry 20 marines each.</p>
      <p><b>5. Conquer.</b> Tap one of your planets, open FLEET and send ships to a target, or tap an enemy and hit ATTACK. Win the space battle, then land more marines than they have defenders to take the planet.</p>
      <p><b>6. Defend.</b> Defense Grids and Space Stations shoot invaders. Keep ships and marines on border worlds.</p>
      <p><b>Upkeep:</b> ships and marines cost credits every second, so do not overbuild.</p>
      <p><b>Win</b> by controlling 70% of the galaxy. Time keeps flowing while your phone is off, so check back on your empire!</p>
      </div><button class="btn wide" data-act="modal-close">GOT IT</button>`);
  }

  showAway(a) {
    const mine = a.events.filter((e) => e.att === this.myId || e.def === this.myId || e.owner === this.myId);
    const lines = [];
    let won = 0, lost = 0, defended = 0, built = 0;
    for (const e of mine) {
      if (e.type === 'battle') {
        if (e.att === this.myId && e.result === 'conquered') { won++; lines.push(`<div class="green-t">Conquered ${esc(this.sysName(e.sys))}</div>`); }
        else if (e.def === this.myId && e.result === 'conquered') { lost++; lines.push(`<div class="red-t">Lost ${esc(this.sysName(e.sys))} to ${esc(this.nameOf(e.att))}</div>`); }
        else if (e.def === this.myId) { defended++; lines.push(`<div>Defended ${esc(this.sysName(e.sys))} from ${esc(this.nameOf(e.att))}</div>`); }
        else if (e.att === this.myId) lines.push(`<div class="c">Attack on ${esc(this.sysName(e.sys))}: ${e.result.replace('_', ' ')}</div>`);
      } else if (e.type === 'built') built++;
    }
    if (!mine.length && !a.credits) return;
    this.modal(`<h2>WHILE YOU WERE AWAY${a.seconds ? ' (' + fmtTime(a.seconds) + ')' : ''}</h2>
      ${a.credits != null ? `<p><img class="icon s" src="${iconUrl('credits')}"> ${a.credits >= 0 ? '+' : ''}${fmt(a.credits)} credits &nbsp; <img class="icon s" src="${iconUrl('metal')}"> ${a.metal >= 0 ? '+' : ''}${fmt(a.metal)} metal</p>` : ''}
      <p>Conquered <b class="green-t">${won}</b> · Lost <b class="red-t">${lost}</b> · Defended <b>${defended}</b> · Built <b>${built}</b></p>
      <div class="evlist">${lines.slice(-40).reverse().join('') || '<div class="muted">All quiet on the frontier.</div>'}</div>
      <button class="btn wide" data-act="modal-close" style="margin-top:12px">BACK TO WAR</button>`);
  }

  showEnd() {
    const w = this.world;
    const win = w.ended.winner === this.myId;
    if (win) sfx.victory(); else sfx.lost();
    const solo = this.src.kind === 'solo';
    this.modal(`<h2 style="font-size:18px;text-align:center;color:${win ? '#ffd23f' : '#ff4d5e'}">${win ? 'VICTORY!' : 'DEFEAT'}</h2>
      <p style="text-align:center">${win ? 'The galaxy bows to you, commander.' : `${esc(w.ended.name)} conquered the galaxy.`}</p>
      ${solo ? '' : '<p class="muted" style="text-align:center">A new season starts in about 2 minutes.</p>'}
      ${solo ? '<button class="btn wide yellow" data-act="newgame">NEW GAME</button>' : ''}
      <button class="btn wide" data-act="quit">BACK TO TITLE</button>
      <button class="btn wide" data-act="modal-close">KEEP LOOKING</button>`);
  }

  showDead() {
    const solo = this.src.kind === 'solo';
    sfx.lost();
    this.modal(`<h2 style="color:#ff4d5e">YOUR EMPIRE HAS FALLEN</h2>
      <p>Your last world has been taken.</p>
      ${solo ? '<button class="btn wide yellow" data-act="newgame">NEW GAME</button><button class="btn wide" data-act="modal-close">WATCH</button>'
    : '<p>Pick a new homeworld and rise again.</p><button class="btn wide yellow" data-act="modal-close">RISE AGAIN</button>'}`);
  }

  showAdopt(ids) {
    this.modal(`<h2>GALAXY IS FULL</h2>
      <p>Every system is taken. Take command of a CPU empire instead:</p>
      ${ids.map((id) => {
    const f = getFaction(this.world, id);
    const n = ownedSystems(this.world, id).length;
    return `<button class="btn wide" data-act="adopt" data-f="${id}"><span style="color:${f.color}">■</span> ${esc(f.name)} · ${n} SYSTEMS</button>`;
  }).join('')}`);
  }

  // ---------- feedback ----------
  toast(text, kind = '', sysId = null) {
    const box = this.$('toasts');
    if (!box) return;
    const d = document.createElement('div');
    d.className = 'toast ' + kind;
    d.textContent = text;
    if (sysId != null) { d.dataset.act = 'focus'; d.dataset.sys = sysId; }
    box.appendChild(d);
    while (box.children.length > 4) box.firstChild.remove();
    setTimeout(() => d.remove(), 4200);
  }

  banner(t1, t2, color) {
    const b = this.$('banner');
    if (!b) return;
    b.style.setProperty('--bc', color);
    b.innerHTML = `<div class="b1">${esc(t1)}</div><div class="b2">${esc(t2)}</div>`;
    b.classList.remove('show');
    void b.offsetWidth;
    b.classList.add('show');
  }

  onScreen(sys) {
    const p = this.r.toScreen(sys.x, sys.y);
    return p.x > -30 && p.y > -30 && p.x < this.r.W + 30 && p.y < this.r.H + 30;
  }

  onEvent(ev) {
    const me = this.myId;
    const w = this.world;
    switch (ev.type) {
      case 'battle': {
        const sys = w.systems[ev.sys];
        const mineInvolved = ev.att === me || ev.def === me;
        if (mineInvolved || this.onScreen(sys)) {
          if (this.r.fx.scenes.length < 8) this.r.fx.playBattle(ev, w, me);
        }
        const n = sys.name;
        if (ev.att === me) {
          const msg = {
            destroyed: [`Your fleet was destroyed at ${n}`, 'bad'],
            retreat: [`Your fleet retreated from ${n}`, 'warn'],
            raided: [`Raid on ${n}: defenders wiped out`, 'good'],
            invasion_failed: [`Invasion of ${n} failed: bring more marines`, 'bad'],
          }[ev.result];
          if (msg) this.toast(msg[0], msg[1], ev.sys);
        } else if (ev.def === me) {
          if (ev.result !== 'conquered') this.toast(`${n} held off ${this.nameOf(ev.att)}!`, 'good', ev.sys);
          if (!this.onScreen(sys)) { sfx.alarm(); this.toast(`Battle at ${n}! Tap to watch`, 'warn', ev.sys); }
        }
        break;
      }
      case 'built':
        if (ev.owner === me) {
          sfx.done();
          this.toast(`${BUILDINGS[ev.building].name} L${ev.level} ready at ${this.sysName(ev.sys)}`, 'good', ev.sys);
        }
        break;
      case 'trained':
        if (ev.owner === me) this.toast(`+${ev.count} ${UNITS[ev.unit].name}${ev.count > 1 ? 's' : ''} at ${this.sysName(ev.sys)}`, '', ev.sys);
        break;
      case 'arrive':
        if (ev.owner === me) this.toast(`Fleet arrived at ${this.sysName(ev.sys)}`, '', ev.sys);
        break;
      case 'shielded':
        if (ev.owner === me) this.toast(`${this.sysName(ev.sys)} is shielded. Fleet returning`, 'warn', ev.sys);
        break;
      case 'eliminated':
        if (ev.owner !== me) this.toast(`${ev.name} has been wiped out!`, 'warn');
        break;
      case 'start':
        if (ev.owner !== me && this.src.kind === 'online') this.toast(`${this.nameOf(ev.owner)} entered the galaxy`, '');
        break;
      default:
    }
  }

  // ---------- per-frame ----------
  update(dt) {
    this.tick += dt;
    this.slowTick += dt;
    const w = this.world;
    if (!w) return;
    const me = this.me;
    this.r.myId = this.myId;
    // Mode: choosing a homeworld?
    const choosing = me && !me.alive && !w.ended;
    if (choosing && this.mode !== 'start') {
      this.mode = 'start';
      this.sig = '';
      if (me.started === false && me.stats.lost > 0 && !this.deadShown) { this.deadShown = true; this.showDead(); }
    }
    if (!choosing && this.mode === 'start') { this.mode = 'normal'; this.sig = ''; }
    if (this.mode === 'start') {
      const opts = startOptions(w);
      this.r.highlights = new Set(opts.systems);
      this.r.highlightColor = '#52e36a';
      if (!opts.systems.length && opts.adopt.length && !this.adoptShown) { this.adoptShown = true; this.showAdopt(opts.adopt); }
    } else if (this.mode === 'target') {
      this.r.highlights = new Set(w.systems.filter((s) => s.id !== this.sendFrom).map((s) => s.id));
      this.r.highlightColor = '#ff4d5e';
    } else {
      this.r.highlights = new Set();
    }
    if (this.src.kind === 'solo' && me && !me.alive && me.started && !this.deadShown) { this.deadShown = true; this.showDead(); }
    if (w.ended && !this.endShown) { this.endShown = true; this.showEnd(); }

    if (this.tick < 0.25) return;
    this.tick = 0;
    this.updateTop();
    if (this.r.view === 'surface') {
      this.$('panel').classList.add('hidden');
      this.$('modebar').classList.add('hidden');
      this.updateSurfaceBar();
    } else {
      this.updateModebar();
      this.updatePanel();
    }
    if (this.slowTick > 1) { this.slowTick = 0; this.checkIncoming(); }
  }

  updateTop() {
    const me = this.me;
    if (!me) return;
    const inc = factionIncome(this.world, me.id);
    const up = factionUpkeep(this.world, me.id);
    const sp = this.world.speed * 60;
    const netC = (inc.c - up) * sp, netM = inc.m * sp;
    this.$('r-c').textContent = fmt(me.credits);
    this.$('r-m').textContent = fmt(me.metal);
    const ci = this.$('r-ci');
    ci.textContent = (netC >= 0 ? '+' : '') + fmt(netC) + '/m';
    ci.classList.toggle('neg', netC < 0);
    this.$('r-mi').textContent = '+' + fmt(netM) + '/m';
    this.$('r-p').textContent = ownedSystems(this.world, me.id).length;
  }

  updateModebar() {
    const mb = this.$('modebar');
    if (this.mode === 'start') {
      mb.classList.remove('hidden');
      mb.innerHTML = 'CHOOSE YOUR HOMEWORLD<br><span style="font-size:8px">tap a glowing system</span>';
    } else if (this.mode === 'target') {
      mb.classList.remove('hidden');
      mb.innerHTML = `PICK A TARGET <button class="btn tiny" data-act="canceltarget">CANCEL</button>`;
    } else {
      mb.classList.add('hidden');
    }
  }

  checkIncoming() {
    const w = this.world;
    let shown = 0;
    for (const fl of w.fleets) {
      if (fl.owner === this.myId || this.seenFleets.has(fl.id)) continue;
      const tgt = w.systems[fl.target];
      if (tgt.owner !== this.myId || fl.mode !== 'attack') continue;
      this.seenFleets.add(fl.id);
      if (shown++ < 2) {
        this.toast(`Enemy fleet (${countShips(fl.ships)}) inbound to ${tgt.name}! ETA ${fmtTime(this.rt(fleetEta(w, fl)))}`, 'bad', tgt.id);
        sfx.alarm();
        vibrate(80);
      }
    }
  }

  // ---------- planet panel ----------
  planetCanvas(sys) {
    let s = this.planetImgs.get(sys.id);
    if (!s) { s = renderPlanetStrip(sys, 12); this.planetImgs.set(sys.id, s); }
    return s;
  }

  affordSig(sys) {
    const me = this.me;
    if (!me || sys.owner !== me.id) return '';
    let out = '';
    for (const b of Object.keys(BUILDINGS)) out += canAfford(me, buildingCost(b, 1)) ? 1 : 0;
    for (let i = -1; i < sys.buildings.length; i++) {
      if (i >= 0 && !sys.buildings[i]) continue;
      const t = pendingType(sys, i);
      const L = pendingLevel(sys, i);
      out += t && L > 0 && L < MAX_LEVEL && canAfford(me, buildingCost(t, L + 1)) ? 1 : 0;
    }
    for (const u of ARMY) for (const n of [1, 5, 10]) out += canAfford(me, UNITS[u].cost, n) ? 1 : 0;
    return out;
  }

  updatePanel() {
    const p = this.$('panel');
    if (this.sel == null) {
      if (!p.classList.contains('hidden')) p.classList.add('hidden');
      return;
    }
    const sys = this.world.systems[this.sel];
    const sh = isShielded(this.world, sys.owner) ? Math.ceil((getFaction(this.world, sys.owner).shieldUntil - this.world.time) / 60 / this.world.speed) : 0;
    const sig = JSON.stringify([this.sel, this.tab, this.slot, this.mode, sys.owner, sys.buildings, sys.station, sys.bq.map((q) => [q.building, q.level, q.slot]),
      sys.uq.map((q) => [q.unit, q.count, q.done]), sys.ships, sys.troops, this.affordSig(sys), this.me?.alive, sh,
      Math.round(sys.stHp / 50), Math.round(sys.defHp / 50), this.world.fleets.filter((f) => f.target === sys.id).map((f) => f.id)]);
    if (sig !== this.sig) {
      this.sig = sig;
      const scroll = p.scrollTop;
      p.innerHTML = this.panelHtml(sys);
      p.classList.remove('hidden');
      p.scrollTop = scroll;
    }
    // Animate the planet portrait and progress bars without rebuilding the panel.
    const cv = p.querySelector('canvas.pimg');
    if (cv) {
      const strip = this.planetCanvas(sys);
      const ctx = cv.getContext('2d');
      cv.width = strip.size; cv.height = strip.size;
      ctx.clearRect(0, 0, cv.width, cv.height);
      const f = Math.floor(this.r.time * 4) % FRAMES;
      ctx.drawImage(strip.canvas, f * strip.size, 0, strip.size, strip.size, 0, 0, strip.size, strip.size);
    }
    const bq = sys.bq[0];
    const bBar = p.querySelector('[data-prog="b"]');
    if (bq && bBar) {
      bBar.style.width = (100 * (1 - bq.time / bq.total)).toFixed(1) + '%';
      const l = p.querySelector('[data-left="b"]');
      if (l) l.textContent = fmtTime(this.rt(bq.time));
    }
    const uq = sys.uq[0];
    const uBar = p.querySelector('[data-prog="u"]');
    if (uq && uBar) {
      uBar.style.width = (100 * ((uq.done + uq.t / uq.per) / uq.count)).toFixed(1) + '%';
      const l = p.querySelector('[data-left="u"]');
      if (l) l.textContent = fmtTime(this.rt((uq.count - uq.done) * uq.per - uq.t));
    }
  }

  costHtml(cost, n = 1) {
    const me = this.me;
    const okC = me && me.credits >= cost.c * n, okM = me && me.metal >= cost.m * n;
    return `<span class="cost"><span class="${okC ? 'c' : 'cost no'}">${fmt(cost.c * n)}c</span> <span class="${okM ? 'm' : 'cost no'}">${fmt(cost.m * n)}m</span></span>`;
  }

  effect(type, level, sys) {
    const sp = this.world.speed * 60;
    const pt = PLANET_TYPES[sys.type];
    switch (type) {
      case 'town': return `+${fmt(levelCurve(level) * pt.credits * sp)} credits/min`;
      case 'factory': return `+${fmt(0.7 * levelCurve(level) * pt.metal * sp)} metal/min`;
      case 'shipyard': return `Ships build ${20 * (level - 1)}% faster. ${level >= 4 ? 'All hulls' : level >= 3 ? 'Up to Cruisers' : level >= 2 ? 'Up to Frigates' : 'Fighters, Corvettes, Transports'}`;
      case 'barracks': return `Marines +${25 * (level - 1)}% speed, ground defense +${15 * level}%`;
      case 'defense': { const s = defenseStats(level); return `Cannons: ${s.atk} ATK, ${s.hp} HP`; }
      case 'station': { const s = stationStats(level); return `Fortress: ${s.atk} ATK, ${s.hp} HP, ships +${15 * level}% speed`; }
      default: return '';
    }
  }

  panelHtml(sys) {
    const w = this.world;
    const mine = sys.owner === this.myId;
    const owner = getFaction(w, sys.owner);
    const isCap = owner && owner.capital === sys.id;
    const inc = systemIncome(w, sys);
    const sp = w.speed * 60;
    let h = `<div class="ph"><canvas class="pimg"></canvas>
      <div class="grow"><div class="pname" style="color:${owner ? owner.color : '#dfe6ff'}">${esc(sys.name)} ${isCap ? `<img class="icon s" src="${iconUrl('crown')}">` : ''}</div>
      <div class="psub">${PLANET_TYPES[sys.type].name} · ${SIZE_NAMES[sys.size]} · ${owner ? esc(owner.name) : 'Natives'}${owner && owner.isBot ? ' (CPU)' : ''}</div></div>
      <button class="btn tiny closex" data-act="close">X</button></div>`;
    const chips = [];
    const nShips = countShips(sys.ships);
    chips.push(`<span class="chip"><img class="icon s" src="${iconUrl('fighter', owner ? owner.color : '#ff4d5e')}"> ${fmt(nShips)}</span>`);
    chips.push(`<span class="chip"><img class="icon s" src="${iconUrl('marine')}"> ${fmt(sys.troops)}</span>`);
    if (sys.station) chips.push(`<span class="chip"><img class="icon s" src="${iconUrl('station')}"> ${fmt(sys.stHp)}/${fmt(maxStHp(sys))}</span>`);
    if (defenseLevel(sys)) chips.push(`<span class="chip"><img class="icon s" src="${iconUrl('defense')}"> ${fmt(sys.defHp)}/${fmt(maxDefHp(sys))}</span>`);
    if (owner) chips.push(`<span class="chip"><img class="icon s" src="${iconUrl('credits')}"> +${fmt(inc.c * sp)}/m <img class="icon s" src="${iconUrl('metal')}"> +${fmt(inc.m * sp)}/m</span>`);
    if (isShielded(w, sys.owner)) chips.push(`<span class="chip blue-t"><img class="icon s" src="${iconUrl('shield')}"> ${fmtTime(this.rt(owner.shieldUntil - w.time))}</span>`);
    h += `<div class="chips">${chips.join('')}</div>`;

    const incoming = w.fleets.filter((f) => f.target === sys.id);
    for (const f of incoming) {
      const enemy = f.owner !== this.myId && sys.owner === this.myId;
      if (f.owner === this.myId || enemy) {
        h += `<div class="q" style="border-color:${enemy ? '#ff4d5e' : '#2b3a78'}"><img class="icon s" src="${iconUrl('fighter', this.colorOf(f.owner))}">
          ${enemy ? '<b class="red-t">ENEMY</b>' : 'Your'} fleet of ${countShips(f.ships)} arriving in ${fmtTime(this.rt(fleetEta(w, f)))}</div>`;
      }
    }

    if (this.mode === 'start') {
      const ok = startOptions(w).systems.includes(sys.id);
      return h + (ok
        ? `<p>Make <b>${esc(sys.name)}</b> your capital? You get a Town, Factory, Shipyard, Barracks, 10 ships and 30 marines, plus a short newcomer shield.</p>
           <button class="btn big wide green" data-act="settle">SETTLE HERE</button>`
        : '<p class="muted">You cannot settle here. Pick a glowing system.</p>');
    }

    if (!mine) return h + this.intelHtml(sys);

    h += `<div class="tabs">${['build', 'army', 'fleet'].map((t) => `<button class="btn ${this.tab === t ? 'on' : ''}" data-act="tab" data-tab="${t}">${t}</button>`).join('')}</div>`;
    if (this.tab === 'build') h += this.buildHtml(sys);
    else if (this.tab === 'army') h += this.armyHtml(sys);
    else h += this.fleetHtml(sys);
    return h;
  }

  intelHtml(sys) {
    const w = this.world;
    let h = '<div class="sect">DEFENDERS</div><div class="garrison">';
    for (const t of SHIP_TYPES) if (sys.ships[t]) h += `<div class="chip"><img class="icon" src="${iconUrl(t, this.colorOf(sys.owner))}"> ${fmt(sys.ships[t])}</div>`;
    if (sys.station) h += `<div class="chip"><img class="icon" src="${iconUrl('station')}"> Station L${sys.station.level}</div>`;
    if (defenseLevel(sys)) h += `<div class="chip"><img class="icon" src="${iconUrl('defense')}"> Grid L${defenseLevel(sys)}</div>`;
    h += `<div class="chip"><img class="icon" src="${iconUrl('marine')}"> ${fmt(sys.troops)} ${sys.owner == null ? 'natives' : 'marines'}</div></div>`;
    const blds = sys.buildings.filter(Boolean);
    if (blds.length) h += `<div class="sect">BUILDINGS</div><div class="garrison">${blds.map((b) => `<div class="chip"><img class="icon s" src="${iconUrl(b.type)}"> ${BUILDINGS[b.type].name} L${b.level}</div>`).join('')}</div>`;
    const sp = systemSpacePower(sys), gd = groundDefense(sys);
    h += `<p class="muted" style="font-size:17px">Space strength ~${fmt(sp)} · Ground defense ~${fmt(gd)}. Bring more marines than the ground defense to capture it.</p>`;
    if (this.me?.alive) h += `<button class="btn big wide red" data-act="attack"><img class="icon s" src="${iconUrl('sword')}"> ATTACK</button>`;
    return h;
  }

  buildHtml(sys) {
    const owner = getFaction(this.world, sys.owner);
    const isCap = owner && owner.capital === sys.id;
    let h = `<button class="btn big wide yellow" data-act="surface"><img class="icon s" src="${iconUrl('fit')}"> OPEN SURFACE</button>
      <p class="muted" style="font-size:17px;margin:4px 0">Buildings ${buildingCount(sys)}/${maxBuildings(sys, isCap)}. Place buildings and roads on the surface (or pinch-zoom into the planet).</p>`;
    sys.buildings.forEach((b, i) => {
      if (!b) return;
      const L = pendingLevel(sys, i);
      const next = L + 1;
      const cost = next <= MAX_LEVEL ? buildingCost(b.type, next) : null;
      h += `<div class="opt-row"><img class="icon l" src="${iconUrl(b.type)}"><div class="grow"><div class="nm">${BUILDINGS[b.type].name} L${b.level}${L > b.level ? ' <span class="green-t">&gt; L' + L + '</span>' : ''}</div>
        <div class="ds">${this.buildingYield(sys, i)}</div><div class="ds">${this.linkText(sys, i)}</div></div>
        ${cost ? `<button class="btn tiny yellow" data-act="upgrade" data-slot="${i}" ${canAfford(this.me, cost) ? '' : 'disabled'}>UP L${next}<br><span style="font-size:7px">${fmt(cost.c)}c ${fmt(cost.m)}m</span></button>` : '<span class="c h" style="font-size:7px">MAX</span>'}</div>`;
    });
    const sL = pendingLevel(sys, -1);
    const scost = sL < MAX_LEVEL ? buildingCost('station', sL + 1) : null;
    h += `<div class="opt-row" style="border-color:#2f6f9a"><img class="icon l" src="${iconUrl('station')}" style="${sys.station ? '' : 'opacity:.4'}"><div class="grow">
      <div class="nm">${sys.station ? 'Space Station L' + sys.station.level : 'Orbit: no station'}</div><div class="ds">${this.effect('station', Math.max(1, sL + 1), sys)}</div></div>
      ${scost ? `<button class="btn tiny ${sL ? 'yellow' : 'green'}" data-act="${sL ? 'upgrade' : 'build'}" data-slot="-1" data-b="station" ${canAfford(this.me, scost) ? '' : 'disabled'}>${sL ? 'UP L' + (sL + 1) : 'BUILD'}<br><span style="font-size:7px">${fmt(scost.c)}c ${fmt(scost.m)}m</span></button>` : ''}</div>`;
    if (sys.bq.length) {
      h += '<div class="sect">CONSTRUCTION</div>';
      sys.bq.forEach((q, idx) => {
        h += `<div class="q"><img class="icon" src="${iconUrl(q.building)}"><div class="grow">${BUILDINGS[q.building].name} L${q.level}
          ${idx === 0 ? '<div class="bar"><i data-prog="b"></i></div>' : ''}</div>
          <span class="muted" ${idx === 0 ? 'data-left="b"' : ''}>${fmtTime(this.rt(q.time))}</span>
          <button class="btn tiny" data-act="cancel" data-q="b" data-i="${idx}">X</button></div>`;
      });
    }
    return h;
  }

  armyHtml(sys) {
    let h = '';
    for (const u of ARMY) {
      const d = UNITS[u];
      const lock = unitLocked(sys, u);
      const per = d.time / unitSpeedBonus(sys, u);
      const stats = u === 'marine' ? 'Invades and defends planets' : `ATK ${d.atk} · HP ${d.hp} · SPD ${d.speed}${d.cap ? ' · CAP ' + d.cap : ''}`;
      h += `<div class="opt-row"><img class="icon l" src="${iconUrl(u, this.me.color)}"><div class="grow"><div class="nm">${d.name}</div>
        <div class="ds">${stats}</div>
        ${lock ? `<div class="red-t" style="font-size:17px">${lock}</div>` : `<div>${this.costHtml(d.cost)} <span class="muted">· ${fmtTime(this.rt(per))} each</span></div>`}</div>
        ${lock ? '' : [1, 5, 10].map((n) => `<button class="btn tiny" data-act="train" data-u="${u}" data-n="${n}" ${canAfford(this.me, d.cost, n) ? '' : 'disabled'}>+${n}</button>`).join('')}</div>`;
    }
    if (sys.uq.length) {
      h += '<div class="sect">TRAINING</div>';
      sys.uq.forEach((q, idx) => {
        h += `<div class="q"><img class="icon" src="${iconUrl(q.unit, this.me.color)}"><div class="grow">${UNITS[q.unit].name} ${q.done}/${q.count}
          ${idx === 0 ? '<div class="bar"><i data-prog="u"></i></div>' : ''}</div>
          <span class="muted" ${idx === 0 ? 'data-left="u"' : ''}>${fmtTime(this.rt((q.count - q.done) * q.per - q.t))}</span>
          <button class="btn tiny" data-act="cancel" data-q="u" data-i="${idx}">X</button></div>`;
      });
    }
    return h;
  }

  fleetHtml(sys) {
    const n = countShips(sys.ships);
    let h = '<div class="sect">GARRISON</div><div class="garrison">';
    for (const t of SHIP_TYPES) if (sys.ships[t]) h += `<div class="chip"><img class="icon" src="${iconUrl(t, this.me.color)}"> ${fmt(sys.ships[t])} ${UNITS[t].name}</div>`;
    h += `<div class="chip"><img class="icon" src="${iconUrl('marine')}"> ${fmt(sys.troops)} Marines</div></div>`;
    const s = shipStrength(sys.ships);
    h += `<p class="muted" style="font-size:17px">Fleet power ~${fmt(power(s.atk, s.hp))} · carries ${fleetCapacity(sys.ships)} marines</p>`;
    h += `<button class="btn big wide red" data-act="sendmode" ${n ? '' : 'disabled'}>SEND FLEET</button>`;
    if (!n) h += '<p class="muted" style="font-size:17px">No ships here. Build some in the ARMY tab.</p>';
    return h;
  }
}
