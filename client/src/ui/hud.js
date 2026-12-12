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
  diplo, relation, allianceOf, allianceBlocker, peaceBetween, teamOf, systemShare, empirePower,
} from '../../../shared/diplomacy.js';
import { planAttack, FORCES } from '../../../shared/plan.js';
import { teamShareNeeded } from '../../../shared/sim.js';
import {
  surface, networks, yieldMult, maxBuildings, buildingCount, occupancy, TILE, tileBonus, ROAD_COST, cities,
} from '../../../shared/surface.js';
import { iconUrl } from '../render/sprites.js';
import { renderPlanetStrip, FRAMES } from '../render/planets.js';
import { sfx, vibrate, soundEnabled, setSound } from '../audio.js';
import { esc, fmt, fmtTime, morph } from './util.js';
import { HELP_HTML } from './help.js';
import { careerEvent, careerGameEnd, joinedFriends, MEDALS } from '../game/career.js';

const ARMY = ['fighter', 'corvette', 'transport', 'frigate', 'cruiser', 'dreadnought', 'marine'];
const REL = {
  ally: ['ALLY', 'green-t'], peace: ['PEACE', 'blue-t'], war: ['AT WAR', 'red-t'], neutral: ['NEUTRAL', 'muted'], self: ['YOU', 'c'],
};
const QUICK_CHAT = ['Hi!', 'Ally?', 'Help me!', 'Attack them!', 'Peace?', 'Thanks!', 'GG', 'Nooo', '😂', '🫡', '💀', '🔥'];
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
    this.force = FORCES.includes(Number(localStorage.getItem('conquer.force'))) ? Number(localStorage.getItem('conquer.force')) : 0.5;
    this.live = null;
    this.unread = 0;
    const d0 = this.world ? diplo(this.world) : null;
    this.chatSeen = d0 && d0.chat.length ? d0.chat[d0.chat.length - 1].id : 0;
    this.chatCh = 'all';
    this.shownOffers = new Set();
    this.mount();
    renderer.onTap = (id) => this.tap(id);
    renderer.onEnterSurface = (id) => this.enterSurface(id);
    renderer.onExitSurface = () => this.exitSurface();
    renderer.onSurfaceTap = (t) => this.surfaceTap(t);
    renderer.onRoad = (tiles) => this.placeRoad(tiles);
    renderer.canEditSurface = () => this.surfSys()?.owner === this.myId && this.myId != null;
    source.onEvent((ev) => this.onEvent(ev));
    if (source.kind === 'friends') setTimeout(() => this.career(joinedFriends()), 1500);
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
    fx.on('capitulation', (ev) => {
      sfx.conquer();
      if (ev.by === this.myId) {
        vibrate([80, 40, 80, 40, 200]);
        this.banner('CAPITULATION!', `${this.nameOf(ev.owner)} surrenders ${ev.systems.length} world${ev.systems.length > 1 ? 's' : ''}`, this.colorOf(ev.by));
      } else if (ev.owner === this.myId) {
        vibrate([300, 100, 300]);
        this.banner('SURRENDER', `Your empire falls to ${this.nameOf(ev.by)}`, '#ff4d5e');
      }
    });
    fx.on('capflip', () => sfx.tap());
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
        <div class="res cease hidden" id="cease"><img class="icon" src="${iconUrl('shield')}"><b id="r-cease"></b></div>
      </div>
      <div id="sidebtns">
        <button class="btn" data-act="home" aria-label="Home"><img class="icon" src="${iconUrl('home')}"></button>
        <button class="btn" data-act="fit" aria-label="Overview"><img class="icon" src="${iconUrl('fit')}"></button>
        <button class="btn" data-act="diplo" aria-label="Diplomacy"><img class="icon" src="${iconUrl('ally', '#3fa9ff')}"><span class="badge hidden" id="b-diplo"></span></button>
        <button class="btn" data-act="chat" aria-label="Chat"><img class="icon" src="${iconUrl('chat')}"><span class="badge hidden" id="b-chat"></span></button>
        <button class="btn" data-act="ranks" aria-label="Rankings"><img class="icon" src="${iconUrl('crown')}"></button>
      </div>
      <div id="modebar" class="px hidden"></div>
      <div id="leftcol"><div id="offers"></div><div id="ops"></div><div id="toasts"></div></div>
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
      if (e.target.dataset.gift != null) this.giftSlide(e.target);
    };
    this.onKey = (e) => {
      if (e.target.id === 'chat-in' && e.key === 'Enter') { e.preventDefault(); this.act('saytxt', {}); return; }
      if (e.target.tagName === 'INPUT') return;
      // Desktop: Q / E change the attack force, Escape closes things.
      const i = FORCES.indexOf(this.force);
      if (e.key === 'q' || e.key === 'Q') this.setForce(FORCES[Math.max(0, i - 1)]);
      else if (e.key === 'e' || e.key === 'E') this.setForce(FORCES[Math.min(FORCES.length - 1, i + 1)]);
      else if (e.key === 'Escape') this.back();
    };
    window.addEventListener('keydown', this.onKey);
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('input', this.onInput);
    if (this.src.onStatus) {
      this.src.onStatus((s) => {
        const c = this.$('conn');
        if (!c) return;
        c.classList.toggle('hidden', s === 'online' || s === 'host');
        c.textContent = { reconnecting: this.src.kind === 'friends' ? 'HOST LEFT. RECONNECTING...' : 'RECONNECTING...', offline: 'OFFLINE. RETRYING...' }[s] || s;
        if (s === 'host' && this.src.kind === 'friends' && this.wasGuest) this.toast('The host left. Your phone is hosting the galaxy now.', 'warn');
        if (s === 'online') this.wasGuest = true;
      });
    }
  }

  destroy() {
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('input', this.onInput);
    window.removeEventListener('keydown', this.onKey);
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
      case 'custom': {
        const from = this.bestSource(sys.id);
        if (from == null) return this.toast('No ships nearby. Build some at a Shipyard!', 'bad');
        return this.openSend(from, sys.id);
      }
      case 'quick': return this.quickAttack(sys.id);
      case 'force': return this.setForce(Number(d.v));
      case 'diplo': return this.showDiplomacy();
      case 'chat': return this.showChat();
      case 'propose': return this.cmd({ type: 'propose', to: Number(d.to), kind: d.kind }, sfx.select).then((r) => {
        if (r.ok) this.toast(d.kind === 'alliance' ? `Alliance offered to ${this.nameOf(Number(d.to))}` : `Peace offered to ${this.nameOf(Number(d.to))}`, '');
      });
      case 'accept': case 'decline': {
        const offer = diplo(this.world).offers.find((o) => o.id === Number(d.offer));
        return this.cmd({ type: 'respond', offer: Number(d.offer), accept: a === 'accept' }, a === 'accept' ? sfx.done : sfx.select).then((r) => {
          if (r.ok && a === 'decline' && offer) this.toast(`You declined ${this.nameOf(offer.from)}`, '');
        });
      }
      case 'betray': return this.modal(`<h2 class="red-t">LEAVE ALLIANCE?</h2>
        <p>Leaving is a <b class="red-t">betrayal</b>: your former allies will be at war with you, and CPUs will not trust you for a long time.</p>
        <button class="btn wide red" data-act="betray-yes">BETRAY THEM</button><button class="btn wide" data-act="diplo">KEEP THE ALLIANCE</button>`);
      case 'betray-yes': return this.cmd({ type: 'betray' }, sfx.lost).then((r) => { if (r.ok) this.showDiplomacy(); });
      case 'giftdlg': return this.showGift(Number(d.to));
      case 'giftsend': return this.sendGift();
      case 'say': return this.say(d.text);
      case 'saytxt': {
        const inp = this.$('chat-in');
        const text = inp ? inp.value : '';
        if (inp) inp.value = '';
        return this.say(text);
      }
      case 'chch': this.chatCh = this.chatCh === 'all' ? 'team' : 'all'; return this.refreshLive();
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
      case 'back': return this.back();
      case 'invite': return this.showInvite();
      case 'share': return this.share();
      case 'copycode': return this.copy(this.src.code);
      case 'sound': setSound(!soundEnabled()); return this.showMenu();
      case 'help': return this.showHelp();
      case 'quit': this.closeModal(); return this.app.quit();
      case 'newgame': this.closeModal(); return this.app.newGameScreen();
      case 'surface': return this.enterSurface(this.sel);
      case 'exitsurf': return this.exitSurface();
      case 'tool': this.r.surface.tool = d.tool; this.r.surface.armed = null; if (d.tool !== 'select') this.r.surface.selected = null; return;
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

  setForce(f) {
    if (!FORCES.includes(f)) return;
    this.force = f;
    localStorage.setItem('conquer.force', String(f));
    this.sig = '';
  }

  // Android back button / Escape: close the topmost thing. Returns false when nothing was open.
  back() {
    if (this.$('modal').innerHTML) { this.closeModal(); return true; }
    if (this.r.view === 'surface') { this.exitSurface(); return true; }
    if (this.mode === 'target') { this.mode = 'normal'; this.sendFrom = null; return true; }
    if (this.sel != null) { this.select(null); return true; }
    return false;
  }

  async quickAttack(targetId) {
    const w = this.world;
    const plan = planAttack(w, this.myId, targetId, this.force);
    if (!plan) return this.toast('No ships can reach it. Build warships at a Shipyard!', 'bad');
    const r = await this.cmd({ type: 'send', from: plan.from, to: plan.to, ships: plan.ships, troops: plan.troops }, sfx.launch);
    if (!r.ok) return;
    vibrate(40);
    const ally = relation(w, this.myId, w.systems[targetId].owner) === 'ally';
    const n = countShips(plan.ships);
    this.toast(`${ally ? 'Reinforcements' : 'Attack'}: ${n} ship${n > 1 ? 's' : ''}${plan.troops ? ` + ${plan.troops} marines` : ''} from ${this.sysName(plan.from)}`, ally ? 'good' : '', targetId);
  }

  say(text) {
    text = String(text || '').trim();
    if (!text) return;
    this.cmd({ type: 'chat', text, ch: this.chatCh }, sfx.select).then(() => this.refreshLive());
  }

  select(id) {
    if (id !== this.sel) { const p = this.$('panel'); if (p) p.scrollTop = 0; }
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
    morph(bar, this.surfaceBarHtml(sys));
    bar.classList.remove('hidden');
  }

  // ---------- modals ----------
  modal(html) {
    this.live = null;
    this.$('modal').innerHTML = `<div class="modal-wrap"><div class="modal px">${html}</div></div>`;
  }

  // A modal that keeps itself up to date (diplomacy, chat) without losing scroll or typing.
  liveModal(kind, render) {
    this.modal(render());
    this.live = { kind, render };
  }

  refreshLive() {
    if (!this.live) return;
    const box = this.$('modal').querySelector('.modal');
    if (!box) { this.live = null; return; }
    const log = box.querySelector('.chatlog');
    const atBottom = log ? log.scrollTop + log.clientHeight >= log.scrollHeight - 8 : false;
    morph(box, this.live.render());
    if (log && atBottom) log.scrollTop = log.scrollHeight;
  }

  closeModal() { this.live = null; this.$('modal').innerHTML = ''; }

  // ---------- diplomacy ----------
  relBadge(fid) {
    const rel = relation(this.world, this.myId, fid);
    const [label, cls] = REL[rel];
    const p = rel === 'peace' ? peaceBetween(this.world, this.myId, fid) : null;
    return `<span class="rel ${cls}">${label}${p ? ' ' + fmtTime(this.rt(p.until - this.world.time)) : ''}</span>`;
  }

  // Buttons for dealing with another empire: offers, gifts, answering their offers.
  diploButtons(fid) {
    const w = this.world, d = diplo(w), me = this.myId;
    if (!this.me?.alive) return '';
    const rel = relation(w, me, fid);
    let h = '';
    for (const o of d.offers.filter((x) => x.from === fid && x.to === me)) {
      h += `<div class="offer-in"><img class="icon s" src="${iconUrl(o.kind === 'alliance' ? 'ally' : 'peace', this.colorOf(fid))}">
        <span class="grow">Offers ${o.kind === 'alliance' ? 'an <b class="green-t">ALLIANCE</b>' : '<b class="blue-t">PEACE</b>'}</span>
        <button class="btn tiny green" data-act="accept" data-offer="${o.id}">ACCEPT</button><button class="btn tiny" data-act="decline" data-offer="${o.id}">NO</button></div>`;
    }
    const sent = (kind) => d.offers.some((o) => o.from === me && o.to === fid && o.kind === kind);
    h += '<div class="row wrap">';
    if (rel === 'ally') {
      h += `<button class="btn small" data-act="giftdlg" data-to="${fid}"><img class="icon s" src="${iconUrl('gift')}"> GIFT</button>`;
    } else {
      const block = allianceBlocker(w, me, fid);
      h += `<button class="btn small green" data-act="propose" data-kind="alliance" data-to="${fid}" ${block || sent('alliance') ? 'disabled' : ''}>
        <img class="icon s" src="${iconUrl('ally', '#52e36a')}"> ${sent('alliance') ? 'SENT' : 'ALLY'}</button>`;
      h += `<button class="btn small" data-act="propose" data-kind="peace" data-to="${fid}" ${rel === 'peace' || sent('peace') ? 'disabled' : ''}>
        <img class="icon s" src="${iconUrl('peace')}"> ${sent('peace') ? 'SENT' : 'PEACE'}</button>`;
      h += `<button class="btn small" data-act="giftdlg" data-to="${fid}"><img class="icon s" src="${iconUrl('gift')}"> GIFT</button>`;
    }
    return h + '</div>';
  }

  diplomacyHtml() {
    const w = this.world, d = diplo(w), me = this.myId;
    const al = allianceOf(w, me);
    let h = '<h2>DIPLOMACY</h2>';
    if (al) {
      const team = teamOf(w, me);
      const need = teamShareNeeded(w.victory || 0.7, team.length);
      h += `<div class="allybox"><div class="row"><img class="icon" src="${iconUrl('ally', this.me.color)}"><b class="grow green-t h" style="font-size:10px">${esc(al.name)}</b>
        <button class="btn tiny red" data-act="betray"><img class="icon s" src="${iconUrl('betray')}"> LEAVE</button></div>
        <div>${team.map((m) => `<span style="color:${this.colorOf(m)}">${esc(this.nameOf(m))}${m === me ? ' (you)' : ''}</span>`).join(' · ')}</div>
        <div class="muted" style="font-size:17px">Together you hold ${Math.round(systemShare(w, team) * 100)}% · win at ${Math.round(need * 100)}%</div></div>`;
    } else {
      h += `<p class="muted" style="font-size:17px">Allies never fight each other, can send each other ships and gifts, and win together. Peace stops attacks for ${fmtTime(this.rt(3600))}.</p>`;
    }
    const rows = w.factions.filter((f) => f.alive && f.id !== me && !f.retired)
      .map((f) => ({ f, n: ownedSystems(w, f.id).length, p: empirePower(w, f.id) }))
      .sort((a, b) => (d.offers.some((o) => o.from === b.f.id && o.to === me) ? 1 : 0) - (d.offers.some((o) => o.from === a.f.id && o.to === me) ? 1 : 0) || b.n - a.n);
    for (const { f, n } of rows) {
      const fal = allianceOf(w, f.id);
      h += `<div class="dip" data-key="f${f.id}"><div class="row"><span class="swatch" style="background:${f.color}"></span>
        <b class="grow">${esc(f.name)} <span class="muted">${f.isBot ? 'CPU' : 'PLAYER'}</span></b>${this.relBadge(f.id)}</div>
        <div class="muted" style="font-size:16px"><img class="icon s" src="${iconUrl('planets')}"> ${n} world${n === 1 ? '' : 's'}${fal ? ' · ' + esc(fal.name) : ''}</div>
        ${this.diploButtons(f.id)}</div>`;
    }
    if (!rows.length) h += '<p class="muted">Nobody else is left.</p>';
    return h + '<button class="btn wide" data-act="modal-close" style="margin-top:10px">CLOSE</button>';
  }

  showDiplomacy() {
    if (!this.me) return;
    this.liveModal('diplo', () => this.diplomacyHtml());
  }

  showGift(to) {
    const me = this.me;
    if (!me) return;
    this.gift = { to, c: Math.min(Math.floor(me.credits), 200), m: Math.min(Math.floor(me.metal), 100) };
    this.modal(`<h2><img class="icon" src="${iconUrl('gift')}"> GIFT TO <span style="color:${this.colorOf(to)}">${esc(this.nameOf(to))}</span></h2>
      <div class="slider-row"><img class="icon l" src="${iconUrl('credits')}"><input class="grow" type="range" min="0" max="${Math.floor(me.credits)}" step="10" value="${this.gift.c}" data-gift="c"><span class="cnt" id="g-c">${this.gift.c}</span></div>
      <div class="slider-row"><img class="icon l" src="${iconUrl('metal')}"><input class="grow" type="range" min="0" max="${Math.floor(me.metal)}" step="10" value="${this.gift.m}" data-gift="m"><span class="cnt" id="g-m">${this.gift.m}</span></div>
      <p class="muted" style="font-size:17px">CPUs remember generosity: gifts make them more willing to sign peace or an alliance.</p>
      <button class="btn big wide yellow" data-act="giftsend">SEND GIFT</button>
      <button class="btn wide" data-act="diplo">BACK</button>`);
  }

  giftSlide(input) {
    this.gift[input.dataset.gift] = Number(input.value);
    const lbl = this.$('g-' + input.dataset.gift);
    if (lbl) lbl.textContent = fmt(Number(input.value));
  }

  async sendGift() {
    const g = this.gift;
    const r = await this.cmd({ type: 'gift', to: g.to, c: g.c, m: g.m }, sfx.done);
    if (r.ok) { this.toast(`Gift sent to ${this.nameOf(g.to)}`, 'good'); this.showDiplomacy(); }
  }

  // ---------- chat ----------
  chatHtml() {
    const w = this.world, d = diplo(w), me = this.myId;
    const al = allianceOf(w, me);
    if (!al) this.chatCh = 'all';
    const mine = (m) => m.ch !== 'team' || (al && al.members.includes(m.from));
    const msgs = d.chat.filter(mine);
    let h = '<h2>CHAT</h2><div class="chatlog">';
    h += msgs.map((m) => `<div class="msg" data-key="m${m.id}"><b style="color:${this.colorOf(m.from)}">${esc(this.nameOf(m.from))}${m.ch === 'team' ? ' <span class="green-t">[ALLY]</span>' : ''}:</b> ${esc(m.text)}</div>`).join('')
      || '<div class="muted">No messages yet. Say hi!</div>';
    h += `</div><div class="quick">${QUICK_CHAT.map((q) => `<button class="btn tiny" data-act="say" data-text="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <div class="row"><input class="txt grow" id="chat-in" maxlength="80" placeholder="Message..." autocomplete="off">
      <button class="btn small yellow" data-act="saytxt">SEND</button></div>
      ${al ? `<button class="btn small wide ${this.chatCh === 'team' ? 'green' : ''}" data-act="chch">TO: ${this.chatCh === 'team' ? 'ALLIES ONLY' : 'EVERYONE'}</button>` : ''}
      <button class="btn wide" data-act="modal-close">CLOSE</button>`;
    return h;
  }

  showChat() {
    this.unread = 0;
    this.liveModal('chat', () => this.chatHtml());
    const log = this.$('modal').querySelector('.chatlog');
    if (log) log.scrollTop = log.scrollHeight;
  }

  // New chat lines: toast them and count unread while the chat is closed.
  checkChat() {
    const d = diplo(this.world);
    const al = allianceOf(this.world, this.myId);
    for (const m of d.chat) {
      if (m.id <= this.chatSeen) continue;
      this.chatSeen = m.id;
      if (m.from === this.myId) continue;
      if (m.ch === 'team' && !(al && al.members.includes(m.from))) continue;
      if (this.live && this.live.kind === 'chat') continue;
      this.unread++;
      this.toast(`${this.nameOf(m.from)}: ${m.text}`, 'chat');
    }
  }

  showInvite() {
    const code = this.src.code;
    const web = /^https?:$/.test(location.protocol) && !/^(localhost|127\.)/.test(location.hostname);
    const site = web ? location.origin + location.pathname : (import.meta.env.VITE_WEB_URL || '');
    const link = site ? `${site}?join=${code}` : '';
    this.inviteText = `Join my galaxy in Conquer the Universe! Open the game, tap PLAY WITH FRIENDS and enter code ${code}${link ? ' or open ' + link : ''}`;
    this.modal(`<h2><img class="icon" src="${iconUrl('friends')}"> INVITE FRIENDS</h2>
      <p>Your friends enter this code in <b>PLAY WITH FRIENDS</b>:</p>
      <div class="bigcode">${esc(code)}</div>
      <button class="btn big wide yellow" data-act="share"><img class="icon s" src="${iconUrl('share')}"> SHARE INVITE</button>
      <button class="btn wide" data-act="copycode">COPY CODE</button>
      <p class="muted" style="font-size:17px">They need the app (or the web version). Anyone can join while someone in the game has it open. CPUs keep the galaxy busy.</p>
      <button class="btn wide" data-act="modal-close">BACK TO WAR</button>`);
  }

  async share() {
    try {
      if (navigator.share) { await navigator.share({ title: 'Conquer the Universe', text: this.inviteText }); return; }
    } catch { /* cancelled: fall back to copying */ }
    this.copy(this.inviteText);
  }

  async copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      this.toast('Copied!', 'good');
    } catch {
      this.toast(`Code: ${this.src.code}`, 'warn');
    }
  }

  showMenu() {
    const solo = this.src.kind === 'solo';
    const friends = this.src.kind === 'friends';
    this.modal(`<h2>MENU</h2>
      ${friends ? `<div class="allybox" style="border-color:var(--yellow);background:#2a2408"><div class="row"><b class="grow">GAME <span class="h c" style="font-size:11px;letter-spacing:2px">${esc(this.src.code)}</span></b>
        <span class="muted">${this.src.role === 'host' ? 'YOU HOST' : 'CONNECTED'}</span></div>
        <div class="muted" style="font-size:17px">${this.src.online.size} player${this.src.online.size === 1 ? '' : 's'} online</div></div>
        <button class="btn wide yellow" data-act="invite"><img class="icon s" src="${iconUrl('share')}"> INVITE FRIENDS</button>` : ''}
      <div class="menu" style="width:100%">
        <button class="btn wide" data-act="modal-close">RESUME</button>
        <button class="btn wide" data-act="sound">SOUND: ${soundEnabled() ? 'ON' : 'OFF'}</button>
        <button class="btn wide" data-act="help">HOW TO PLAY</button>
        <button class="btn wide" data-act="ranks">RANKINGS</button>
        <button class="btn wide red" data-act="quit">${solo ? 'SAVE & EXIT' : 'LEAVE GALAXY'}</button>
      </div>
      <p class="foot">${solo ? 'Your galaxy keeps going while the app is closed.' : friends ? 'If you host and leave, another player takes over. Time catches up when anyone comes back.' : 'The galaxy keeps running on the server while you are away.'}</p>`);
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
    const share = w.victory || 0.7;
    const team = this.me ? teamOf(w, this.myId) : [];
    const mineShare = systemShare(w, team);
    const need = teamShareNeeded(share, team.length);
    this.modal(`<h2>GALAXY RANKINGS</h2>
      <p class="muted" style="font-size:17px">Hold ${Math.round(share * 100)}% of the galaxy (${Math.ceil(total * share)} of ${total} worlds) to win. Alliances need +10% per extra member.</p>
      ${this.me ? `<div class="vs" title="you"><i style="width:${(mineShare * 100).toFixed(1)}%;background:${this.me.color}"></i><i style="width:${Math.max(0, need - mineShare) * 100}%;background:#2a3155"></i></div>
      <p style="font-size:17px">${team.length > 1 ? 'Your alliance' : 'You'}: <b>${Math.round(mineShare * 100)}%</b> of ${Math.round(need * 100)}%</p>` : ''}
      ${rows.map(({ f, n, ships }, i) => `<div class="rank"><b class="h" style="font-size:9px;width:22px">${i + 1}</b>
        <span class="swatch" style="background:${f.color}"></span>
        <span class="grow" style="${f.alive ? '' : 'text-decoration:line-through;opacity:.5'}">${this.src.online && this.src.online.has(f.id) ? '<span class="green-t" title="online">●</span> ' : ''}${esc(f.name)}${f.id === this.myId ? ' <b class="c">(YOU)</b>' : f.isBot ? ' <span class="muted">CPU</span>' : ''}
          ${f.alive && f.id !== this.myId && this.me ? this.relBadge(f.id) : ''}${allianceOf(w, f.id) ? `<br><span class="muted" style="font-size:15px">${esc(allianceOf(w, f.id).name)}</span>` : ''}</span>
        <span><img class="icon s" src="${iconUrl('planets')}"> ${n}</span>
        <span style="width:64px;text-align:right"><img class="icon s" src="${iconUrl('fighter', f.color)}"> ${fmt(ships)}</span></div>`).join('')}
      <button class="btn wide" data-act="modal-close" style="margin-top:12px">CLOSE</button>`);
  }

  showHelp() {
    this.modal(`<h2>HOW TO PLAY</h2><div class="help">${HELP_HTML}
      </div><button class="btn wide" data-act="modal-close">GOT IT</button>`);
  }

  showAway(a) {
    const me = this.myId;
    const mine = a.events.filter((e) => e.att === me || e.def === me || e.owner === me || e.by === me || e.to === me || e.victims?.includes(me));
    const lines = [];
    let won = 0, lost = 0, defended = 0, built = 0;
    const unlocked = [];
    for (const e of mine) {
      const r = careerEvent(e, me);
      if (r) unlocked.push(...r.medals.filter((m) => MEDALS[m]).map((m) => `<div class="y-t"><img class="icon s" src="${iconUrl('medal')}"> Medal: ${MEDALS[m][0]}</div>`));
      if (r?.rankUp) unlocked.push(`<div class="y-t">Promoted to ${esc(r.rankUp)}!</div>`);
      if (e.type === 'battle') {
        if (e.att === this.myId && e.result === 'conquered') { won++; lines.push(`<div class="green-t">Conquered ${esc(this.sysName(e.sys))}</div>`); }
        else if (e.def === this.myId && e.result === 'conquered') { lost++; lines.push(`<div class="red-t">Lost ${esc(this.sysName(e.sys))} to ${esc(this.nameOf(e.att))}</div>`); }
        else if (e.def === this.myId) { defended++; lines.push(`<div>Defended ${esc(this.sysName(e.sys))} from ${esc(this.nameOf(e.att))}</div>`); }
        else if (e.att === this.myId) lines.push(`<div class="c">Attack on ${esc(this.sysName(e.sys))}: ${e.result.replace('_', ' ')}</div>`);
      } else if (e.type === 'built') built++;
      else if (e.type === 'capitulated') lines.push(e.by === this.myId ? `<div class="green-t">${esc(this.nameOf(e.owner))} surrendered ${e.systems.length} worlds to you</div>` : `<div class="red-t">You surrendered to ${esc(this.nameOf(e.by))}</div>`);
      else if (e.type === 'betrayal' && e.victims?.includes(this.myId)) lines.push(`<div class="red-t">${esc(this.nameOf(e.owner))} betrayed you</div>`);
      else if (e.type === 'gift' && e.to === this.myId) lines.push(`<div class="green-t">Gift from ${esc(this.nameOf(e.from))}</div>`);
      else if (e.type === 'alliance' && (e.from === this.myId || e.to === this.myId)) lines.push(`<div class="green-t">Joined the ${esc(e.name)}</div>`);
    }
    if (!mine.length && !a.credits) return;
    this.modal(`<h2>WHILE YOU WERE AWAY${a.seconds ? ' (' + fmtTime(a.seconds) + ')' : ''}</h2>
      ${a.credits != null ? `<p><img class="icon s" src="${iconUrl('credits')}"> ${a.credits >= 0 ? '+' : ''}${fmt(a.credits)} credits &nbsp; <img class="icon s" src="${iconUrl('metal')}"> ${a.metal >= 0 ? '+' : ''}${fmt(a.metal)} metal</p>` : ''}
      <p>Conquered <b class="green-t">${won}</b> · Lost <b class="red-t">${lost}</b> · Defended <b>${defended}</b> · Built <b>${built}</b></p>
      <div class="evlist">${unlocked.join('')}${lines.slice(-40).reverse().join('') || '<div class="muted">All quiet on the frontier.</div>'}</div>
      <button class="btn wide" data-act="modal-close" style="margin-top:12px">BACK TO WAR</button>`);
  }

  showEnd() {
    const w = this.world;
    const team = w.ended.team || [w.ended.winner];
    const win = team.includes(this.myId);
    if (win) sfx.victory(); else sfx.lost();
    const solo = this.src.kind === 'solo';
    let xp = '';
    if (this.me?.started) {
      const r = careerGameEnd({
        key: `${w.seed}:${Math.round(w.ended.t)}:${this.myId}`,
        win, team: team.length, kind: this.src.kind, quick: this.src.slot === 'quick',
        hard: win && w.factions.some((f) => f.isBot && f.difficulty === 'hard'),
        share: systemShare(w, [this.myId]),
      });
      if (r) {
        xp = `<p style="text-align:center" class="y-t">+${fmt(r.gain)} XP${r.rankUp ? ` · PROMOTED TO ${esc(r.rankUp)}!` : ''}</p>
          ${r.medals.filter((m) => MEDALS[m]).map((m) => `<p style="text-align:center"><img class="icon" src="${iconUrl('medal')}"> <b class="y-t">${MEDALS[m][0]}</b> <span class="muted">${MEDALS[m][1]}</span></p>`).join('')}`;
      }
    }
    this.modal(`<h2 style="font-size:18px;text-align:center;color:${win ? '#ffd23f' : '#ff4d5e'}">${win ? 'VICTORY!' : 'DEFEAT'}</h2>
      <p style="text-align:center">${win ? (team.length > 1 ? `The ${esc(w.ended.name)} rules the galaxy together!` : 'The galaxy bows to you, commander.') : `${esc(w.ended.name)} conquered the galaxy.`}</p>
      ${xp}
      ${this.src.kind === 'online' ? '<p class="muted" style="text-align:center">A new season starts in about 2 minutes.</p>' : ''}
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
    else if (kind === 'chat') d.dataset.act = 'chat';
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

  // XP and medal unlocks from playing.
  career(r) {
    if (!r) return;
    for (const m of r.medals) {
      if (!MEDALS[m]) continue;
      this.toast(`MEDAL: ${MEDALS[m][0]}! ${MEDALS[m][1]}`, 'good');
    }
    if (r.rankUp) {
      clearTimeout(this.promoT);
      this.promoT = setTimeout(() => {
        sfx.done();
        this.banner('PROMOTED!', r.rankUp, '#ffd23f');
      }, 2600);
    }
  }

  onEvent(ev) {
    const me = this.myId;
    const w = this.world;
    if (me != null) this.career(careerEvent(ev, me));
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
        if (ev.owner !== me && this.src.kind !== 'solo') this.toast(`${this.nameOf(ev.owner)} entered the galaxy`, '');
        break;
      case 'offer':
        if (ev.from === me) break;
        if (ev.to !== me) break;
        this.toast(`${this.nameOf(ev.from)} offers ${ev.kind === 'alliance' ? 'an alliance' : 'peace'}`, 'warn');
        break;
      case 'declined':
        if (ev.from === me) { sfx.error(); this.toast(`${this.nameOf(ev.to)} declined your ${ev.kind === 'alliance' ? 'alliance' : 'peace offer'}`, 'bad'); }
        break;
      case 'alliance':
        if (ev.from === me || ev.to === me) {
          sfx.victory();
          vibrate([40, 30, 120]);
          this.banner('ALLIANCE!', `${ev.name}: ${this.nameOf(ev.from === me ? ev.to : ev.from)}`, '#52e36a');
        } else this.toast(`${this.nameOf(ev.from)} and ${this.nameOf(ev.to)} joined the ${ev.name}`, '');
        break;
      case 'peace':
        if (ev.from === me || ev.to === me) {
          sfx.done();
          this.toast(`Peace with ${this.nameOf(ev.from === me ? ev.to : ev.from)} for ${fmtTime(this.rt(ev.until - this.world.time))}`, 'good');
        }
        break;
      case 'betrayal':
        if (ev.victims.includes(me)) {
          sfx.lost();
          vibrate([200, 60, 200]);
          this.banner('BETRAYED!', `${this.nameOf(ev.owner)} left the ${ev.name}`, '#ff4d5e');
        } else if (ev.owner === me) this.toast(`You left the ${ev.name}. They will not forget.`, 'bad');
        else this.toast(`${this.nameOf(ev.owner)} betrayed the ${ev.name}!`, 'warn');
        break;
      case 'gift':
        if (ev.to === me) { sfx.done(); this.toast(`Gift from ${this.nameOf(ev.from)}: +${fmt(ev.c)}c +${fmt(ev.m)}m`, 'good'); }
        break;
      case 'reinforce':
        if (ev.to === me) this.toast(`${this.nameOf(ev.owner)} sent reinforcements to ${this.sysName(ev.sys)}`, 'good', ev.sys);
        else if (ev.owner === me) this.toast(`Reinforcements reached ${this.sysName(ev.sys)}`, 'good', ev.sys);
        break;
      case 'calledoff':
        if (ev.owner === me) this.toast(`Attack on ${this.sysName(ev.sys)} called off: you are not at war`, 'warn', ev.sys);
        break;
      case 'capitulated':
        this.r.fx.playCapitulation(ev, w);
        if (ev.by !== me && ev.owner !== me) this.toast(`${this.nameOf(ev.owner)} surrendered to ${this.nameOf(ev.by)}!`, 'warn', ev.sys);
        break;
      case 'capital_lost':
        if (ev.owner === me) {
          sfx.lost();
          this.banner('CAPITAL LOST', 'Your fleets are in disarray', '#ff4d5e');
        } else if (ev.by === me) this.toast(`${this.nameOf(ev.owner)}'s capital fell. Their army is in chaos!`, 'good', ev.sys);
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
    this.checkChat();
    this.updateSide();
    if (this.r.view === 'surface') {
      this.$('panel').classList.add('hidden');
      this.$('modebar').classList.add('hidden');
      this.updateSurfaceBar();
    } else {
      this.updateModebar();
      this.updatePanel();
    }
    if (this.slowTick > 0.5) {
      this.slowTick = 0;
      this.checkIncoming();
      this.refreshLive();
    }
  }

  // Left column (offers to answer, fleets on the move) and the badges on the side buttons.
  updateSide() {
    const w = this.world, me = this.myId, d = diplo(w);
    const offers = d.offers.filter((o) => o.to === me);
    for (const o of offers) {
      if (this.shownOffers.has(o.id)) continue;
      this.shownOffers.add(o.id);
      sfx.alarm();
      vibrate([40, 40, 40]);
    }
    morph(this.$('offers'), offers.slice(0, 2).map((o) => `<div class="offer px" data-key="o${o.id}">
      <div><img class="icon s" src="${iconUrl(o.kind === 'alliance' ? 'ally' : 'peace', this.colorOf(o.from))}">
      <b style="color:${this.colorOf(o.from)}">${esc(this.nameOf(o.from))}</b> offers ${o.kind === 'alliance' ? '<b class="green-t">ALLIANCE</b>' : '<b class="blue-t">PEACE</b>'}</div>
      <div class="row"><button class="btn tiny green" data-act="accept" data-offer="${o.id}">ACCEPT</button>
      <button class="btn tiny" data-act="decline" data-offer="${o.id}">NO</button></div></div>`).join(''));
    const bd = this.$('b-diplo');
    bd.textContent = offers.length;
    bd.classList.toggle('hidden', !offers.length);
    const bc = this.$('b-chat');
    bc.textContent = this.unread > 9 ? '9+' : this.unread;
    bc.classList.toggle('hidden', !this.unread);
    // Fleets in flight: yours going out, enemies coming in.
    const ops = [];
    for (const fl of w.fleets) {
      const tgt = w.systems[fl.target];
      if (fl.owner === me && fl.mode !== 'return') ops.push({ fl, kind: fl.mode === 'attack' ? 'out' : 'move', eta: fleetEta(w, fl) });
      else if (fl.owner !== me && fl.mode === 'attack' && tgt.owner === me) ops.push({ fl, kind: 'in', eta: fleetEta(w, fl) });
    }
    ops.sort((a, b) => (b.kind === 'in') - (a.kind === 'in') || a.eta - b.eta);
    const shown = ops.slice(0, this.r.view === 'surface' || this.sel != null ? 2 : 5);
    morph(this.$('ops'), shown.map(({ fl, kind, eta }) => `<div class="op ${kind}" data-act="focus" data-sys="${fl.target}" data-key="f${fl.id}">
      <img class="icon s" src="${iconUrl(kind === 'in' ? 'sword' : kind === 'out' ? 'sword' : 'fighter', this.colorOf(fl.owner))}">
      <span class="grow">${kind === 'in' ? '<b class="red-t">!</b> ' : ''}${esc(this.sysName(fl.target))} <span class="muted">${countShips(fl.ships)}</span></span>
      <b>${fmtTime(this.rt(eta))}</b></div>`).join('') + (ops.length > shown.length ? `<div class="op more">+${ops.length - shown.length} more</div>` : ''));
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
    const shield = me.alive && me.shieldUntil > this.world.time ? me.shieldUntil - this.world.time : 0;
    this.$('cease').classList.toggle('hidden', !shield);
    if (shield) this.$('r-cease').textContent = fmtTime(this.rt(shield));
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

  updatePanel() {
    const p = this.$('panel');
    if (this.sel == null) {
      if (!p.classList.contains('hidden')) p.classList.add('hidden');
      return;
    }
    const sys = this.world.systems[this.sel];
    // Re-rendered every tick; morph only touches what changed, so scrolling and taps are never interrupted.
    morph(p, this.panelHtml(sys));
    p.classList.remove('hidden');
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

    if (!mine) return h + this.actionHtml(sys);

    h += `<div class="tabs">${['build', 'army', 'fleet'].map((t) => `<button class="btn ${this.tab === t ? 'on' : ''}" data-act="tab" data-tab="${t}">${t}</button>`).join('')}</div>`;
    if (this.tab === 'build') h += this.buildHtml(sys);
    else if (this.tab === 'army') h += this.armyHtml(sys);
    else h += this.fleetHtml(sys);
    return h;
  }

  // Tapping someone else's world: Conquest-style action menu.
  actionHtml(sys) {
    const w = this.world, me = this.me;
    const owner = getFaction(w, sys.owner);
    const rel = owner ? relation(w, this.myId, owner.id) : 'neutral';
    let h = '';
    if (owner) {
      const al = allianceOf(w, owner.id);
      h += `<div class="row">${this.relBadge(owner.id)}${al ? `<span class="muted grow" style="font-size:17px">${esc(al.name)}</span>` : '<span class="grow"></span>'}</div>`;
    }
    if (me?.alive) {
      h += `<div class="seg force">${FORCES.map((f) => `<button class="btn ${this.force === f ? 'on' : ''}" data-act="force" data-v="${f}">${f * 100}%</button>`).join('')}</div>`;
      const plan = planAttack(w, this.myId, sys.id, this.force);
      const shield = owner && rel !== 'ally' && isShielded(w, owner.id);
      if (!plan) {
        h += '<p class="muted" style="font-size:17px">None of your ships can reach it. Build warships at a Shipyard.</p>';
      } else if (rel === 'ally') {
        h += `<div class="forecast">From <b>${esc(this.sysName(plan.from))}</b>: ${countShips(plan.ships)} ships, ${plan.troops} marines · ETA ${fmtTime(this.rt(plan.eta))}</div>
          <button class="btn big wide green" data-act="quick"><img class="icon s" src="${iconUrl('ally', '#52e36a')}"> REINFORCE</button>`;
      } else {
        const space = { clear: ['NO DEFENDERS', 'green-t'], win: ['LIKELY WIN', 'green-t'], risky: ['RISKY', 'c'], lose: ['LIKELY LOSS', 'red-t'] }[plan.space];
        h += `<div class="forecast">From <b>${esc(this.sysName(plan.from))}</b>: ${countShips(plan.ships)} ships, ${plan.troops} marines · ETA ${fmtTime(this.rt(plan.eta))}
          <div class="vs"><i style="width:${(plan.odds * 100).toFixed(0)}%;background:${me.color}"></i><i style="flex:1;background:${this.colorOf(sys.owner)}"></i></div>
          Space: <b class="${space[1]}">${space[0]}</b> · Ground: ${plan.capture ? '<b class="green-t">CAPTURE</b>' : `<b class="red-t">NEED ${plan.need} MARINES</b>`}</div>`;
        if (rel === 'peace') h += `<button class="btn big wide" disabled><img class="icon s" src="${iconUrl('peace')}"> PEACE TREATY</button>`;
        else if (shield) h += `<button class="btn big wide" disabled><img class="icon s" src="${iconUrl('shield')}"> SHIELDED ${fmtTime(this.rt(owner.shieldUntil - w.time))}</button>`;
        else {
          h += `<div class="row"><button class="btn big red grow" data-act="quick"><img class="icon s" src="${iconUrl('sword')}"> ATTACK ${this.force * 100}%</button>
            <button class="btn small" data-act="custom">CUSTOM</button></div>`;
        }
      }
    }
    if (owner && owner.id !== this.myId) h += this.diploButtons(owner.id);
    h += '<div class="sect">DEFENDERS</div><div class="garrison">';
    for (const t of SHIP_TYPES) if (sys.ships[t]) h += `<div class="chip"><img class="icon" src="${iconUrl(t, this.colorOf(sys.owner))}"> ${fmt(sys.ships[t])}</div>`;
    if (sys.station) h += `<div class="chip"><img class="icon" src="${iconUrl('station')}"> Station L${sys.station.level}</div>`;
    if (defenseLevel(sys)) h += `<div class="chip"><img class="icon" src="${iconUrl('defense')}"> Grid L${defenseLevel(sys)}</div>`;
    h += `<div class="chip"><img class="icon" src="${iconUrl('marine')}"> ${fmt(sys.troops)} ${sys.owner == null ? 'natives' : 'marines'}</div></div>`;
    const blds = sys.buildings.filter(Boolean);
    if (blds.length) h += `<div class="sect">BUILDINGS</div><div class="garrison">${blds.map((b) => `<div class="chip"><img class="icon s" src="${iconUrl(b.type)}"> ${BUILDINGS[b.type].name} L${b.level}</div>`).join('')}</div>`;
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
