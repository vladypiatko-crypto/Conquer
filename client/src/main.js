import '@fontsource/press-start-2p';
import '@fontsource/vt323';
import './style.css';
import { Renderer } from './render/renderer.js';
import { Hud } from './ui/hud.js';
import { LocalSource } from './game/local.js';
import { RemoteSource, defaultServerUrl, normalizeServerUrl, profile } from './game/remote.js';
import { FriendSource, listRooms, forgetRoom, cleanCode } from './game/p2p.js';
import { unlockAudio, sfx } from './audio.js';
import { esc, fmt, fmtTime } from './ui/util.js';
import { iconUrl } from './render/sprites.js';
import { HELP_HTML } from './ui/help.js';
import { loadCareer, rankOf, RANKS, MEDALS } from './game/career.js';
import { App as NativeApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { createWorld, addFaction, step, randomSeed, BOT_NAMES, SPEEDS, DIFFICULTY } from '../../shared/index.js';

const canvas = document.getElementById('game');
const ui = document.getElementById('ui');
const renderer = new Renderer(canvas);

const app = {
  source: null,
  hud: null,
  demo: null,

  // ---------- title screen with a live CPU war in the background ----------
  startDemo() {
    const world = createWorld({ seed: randomSeed(), size: 34, speed: 25, mode: 'demo' });
    const names = BOT_NAMES.slice().sort(() => Math.random() - 0.5);
    for (let i = 0; i < 5; i++) addFaction(world, { name: names[i], isBot: true, difficulty: 'hard' });
    step(world, 0.01);
    for (let i = 0; i < 40; i++) step(world, 1);
    let seq = world.eventSeq;
    this.demo = {
      world,
      tick: (dt) => {
        step(world, Math.min(dt, 0.25));
        for (const e of world.events) {
          if (e.id <= seq) continue;
          if (e.type === 'battle' && renderer.fx.scenes.length < 5) renderer.fx.playBattle(e, world, null);
        }
        seq = world.eventSeq;
        if (world.ended) this.startDemo();
      },
    };
    renderer.fx.listeners = {};
    renderer.setWorld(world, null);
    renderer.planets.map.clear();
    renderer.fitAll();
    renderer.cam.zoom *= 1.35;
    renderer.onTap = () => {};
  },

  // Phone back button / Escape: close whatever is on top, then step back a screen.
  back() {
    if (this.hud) {
      if (!this.hud.back()) this.hud.showMenu();
      return;
    }
    if (this.screen === 'title') {
      if (Capacitor.isNativePlatform()) NativeApp.minimizeApp().catch(() => NativeApp.exitApp());
      return;
    }
    sfx.tap();
    if (this.screen === 'friends-create') return this.friendsScreen();
    return this.showTitle();
  },

  rankHtml() {
    const c = loadCareer();
    const r = rankOf(c.xp);
    const n = Object.keys(c.medals).filter((m) => MEDALS[m]).length;
    return `<button class="rankcard px" data-go="career">
      <img class="icon" src="${iconUrl('medal')}">
      <div class="grow"><div class="rk h">${r.name}</div>
        <div class="xpbar"><i style="width:${Math.round(r.progress * 100)}%"></i></div>
        <div class="muted">${fmt(c.xp)} XP · ${n}/${Object.keys(MEDALS).length} medals</div></div></button>`;
  },

  careerScreen() {
    this.screen = 'career';
    const c = loadCareer();
    const r = rankOf(c.xp);
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2><img class="icon" src="${iconUrl('medal')}"> YOUR CAREER</h2>
      <div class="rankcard big"><div class="grow"><div class="rk h">${r.name}</div>
        <div class="xpbar"><i style="width:${Math.round(r.progress * 100)}%"></i></div>
        <div class="muted">${fmt(c.xp)} XP${r.next ? ` · ${fmt(r.next - c.xp)} to ${r.nextName}` : ' · MAX RANK'}</div></div></div>
      <p>Wars won <b class="y-t">${c.wins}</b> · played <b>${c.games}</b> · worlds taken <b class="green-t">${fmt(c.conquests)}</b> · attacks held <b>${fmt(c.defended)}</b></p>
      <div class="opt"><label>MEDALS</label><div class="medals">${Object.entries(MEDALS).map(([id, [name, how]]) => `
        <div class="medal ${c.medals[id] ? 'got' : ''}"><img class="icon" src="${iconUrl('medal')}"><div><b>${name}</b><br><span class="muted">${how}</span></div></div>`).join('')}</div></div>
      <div class="opt"><label>RANKS</label><div class="ranks">${RANKS.map(([name, at], i) => `
        <div class="${i === r.index ? 'y-t' : i < r.index ? '' : 'muted'}">${i === r.index ? '▶ ' : ''}${name} <span class="muted">${fmt(at)} XP</span></div>`).join('')}</div></div>
      <p class="foot">XP: +20 per world conquered, +150 when an empire surrenders to you, +600 for a win.</p>
      <button class="btn wide" data-back>BACK</button></div></div>`;
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.showTitle(); };
  },

  showTitle() {
    if (this.hud) { this.hud.destroy(); this.hud = null; }
    if (this.source) { this.source.close(); this.source = null; }
    this.screen = 'title';
    this.startDemo();
    const hasSave = LocalSource.hasSave('solo');
    const hasQuick = LocalSource.hasSave('quick');
    ui.innerHTML = `
      <div class="screen">
        <div class="logo"><div class="t1">CONQUER</div><div class="t2">THE UNIVERSE</div></div>
        ${this.rankHtml ? this.rankHtml() : ''}
        <div class="menu">
          ${hasSave ? '<button class="btn big yellow" data-go="continue">CONTINUE WAR</button>' : ''}
          ${hasQuick ? '<button class="btn big yellow" data-go="resume-quick">RESUME MATCH</button>' : ''}
          <button class="btn big ${hasSave || hasQuick ? '' : 'yellow'}" data-go="quick">QUICK MATCH</button>
          <button class="btn big" data-go="friends"><img class="icon" src="${iconUrl('friends')}"> PLAY WITH FRIENDS</button>
          <div class="row" style="gap:0">
            <button class="btn grow" data-go="solo">CUSTOM GAME</button>
            <button class="btn grow" data-go="online">SERVERS</button>
          </div>
          <button class="btn" data-go="help">HOW TO PLAY</button>
        </div>
        <div class="foot">Build cities, raise fleets, make alliances, then betray them.<br>The war keeps going while your phone is off.</div>
      </div>`;
    ui.querySelector('.screen').addEventListener('click', (e) => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      unlockAudio();
      sfx.tap();
      const go = b.dataset.go;
      if (go === 'continue') this.continueSolo('solo');
      else if (go === 'resume-quick') this.continueSolo('quick');
      else if (go === 'quick') this.quickMatch();
      else if (go === 'friends') this.friendsScreen();
      else if (go === 'solo') this.newGameScreen();
      else if (go === 'online') this.onlineScreen();
      else if (go === 'help') this.helpScreen();
      else if (go === 'career') this.careerScreen();
    });
  },

  // One tap into a short, fast war: small galaxy, blitz speed, first to 60%.
  quickMatch() {
    sfx.done();
    const name = localStorage.getItem('conquer.name') || 'Commander';
    this.run(LocalSource.create({ name, size: 30, bots: 4, difficulty: 'normal', speed: 'blitz', victory: 0.6, slot: 'quick' }));
  },

  helpScreen() {
    this.screen = 'help';
    ui.innerHTML = `<div class="screen"><div class="card px help">
      <h2>HOW TO PLAY</h2>${HELP_HTML}
      <button class="btn wide" data-back>BACK</button></div></div>`;
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.showTitle(); };
  },

  newGameScreen() {
    if (this.hud) { this.hud.destroy(); this.hud = null; }
    if (this.source) { this.source.close(); this.source = null; }
    if (!this.demo) this.startDemo();
    this.screen = 'custom';
    const opts = { size: 48, bots: 5, difficulty: 'normal', speed: 'fast', victory: 0.7, name: localStorage.getItem('conquer.name') || '' };
    const seg = (key, values) => `<div class="seg" data-key="${key}">${values.map(([v, label]) =>
      `<button class="btn ${String(opts[key]) === String(v) ? 'on' : ''}" data-v="${v}">${label}</button>`).join('')}</div>`;
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2>CUSTOM GAME</h2>
      <div class="opt"><label>EMPIRE NAME</label><input class="txt" id="ng-name" maxlength="16" placeholder="Commander" value="${esc(opts.name)}"></div>
      <div class="opt"><label>GALAXY SIZE</label>${seg('size', [[30, 'SMALL'], [48, 'MEDIUM'], [72, 'LARGE']])}</div>
      <div class="opt"><label>CPU EMPIRES</label>${seg('bots', [[1, '1'], [2, '2'], [3, '3'], [5, '5'], [7, '7']])}</div>
      <div class="opt"><label>CPU SKILL</label>${seg('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.name.toUpperCase()]))}</div>
      <div class="opt"><label>GAME SPEED</label>${seg('speed', Object.entries(SPEEDS).map(([k, d]) => [k, d.name.toUpperCase()]))}
        <div class="hint" id="ng-speed"></div></div>
      <div class="opt"><label>WIN AT</label>${seg('victory', [[0.5, '50%'], [0.6, '60%'], [0.7, '70%'], [0.75, '75%']])}</div>
      <button class="btn big wide yellow" data-start>LAUNCH</button>
      <button class="btn wide" data-back>BACK</button>
      ${LocalSource.hasSave('solo') ? '<p class="foot">Starting a new game replaces your current saved war.</p>' : ''}
    </div></div>`;
    const hint = () => { ui.querySelector('#ng-speed').textContent = SPEEDS[opts.speed].desc; };
    hint();
    ui.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      sfx.tap();
      const key = s.dataset.key;
      opts[key] = key === 'size' || key === 'bots' || key === 'victory' ? Number(b.dataset.v) : b.dataset.v;
      s.querySelectorAll('.btn').forEach((x) => x.classList.toggle('on', x === b));
      hint();
    }));
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.showTitle(); };
    ui.querySelector('[data-start]').onclick = () => {
      unlockAudio();
      sfx.done();
      const name = ui.querySelector('#ng-name').value.trim().slice(0, 16) || 'Commander';
      localStorage.setItem('conquer.name', name);
      const src = LocalSource.create({ ...opts, name });
      this.run(src);
    };
  },

  // ---------- friends: phone-to-phone games ----------
  friendsScreen(error = '', code = '') {
    if (this.hud) { this.hud.destroy(); this.hud = null; }
    if (this.source) { this.source.close(); this.source = null; }
    if (!this.demo) this.startDemo();
    this.screen = 'friends';
    const rooms = listRooms();
    const name = localStorage.getItem('conquer.name') || '';
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2><img class="icon" src="${iconUrl('friends')}"> PLAY WITH FRIENDS</h2>
      <div class="opt"><label>YOUR NAME</label><input class="txt" id="fr-name" maxlength="16" placeholder="Commander" value="${esc(name)}"></div>
      <button class="btn big wide yellow" data-fr="create">CREATE A GAME</button>
      <div class="opt"><label>JOIN WITH A CODE</label>
        <div class="row"><input class="txt grow code" id="fr-code" maxlength="6" placeholder="ABC123" value="${esc(code)}" autocapitalize="characters" autocomplete="off" spellcheck="false">
        <button class="btn green" data-fr="join">JOIN</button></div></div>
      ${error ? `<p class="red-t">${esc(error)}</p>` : ''}
      <div id="fr-busy" class="c hidden h" style="font-size:9px;text-align:center;margin:8px 0">CONNECTING...</div>
      ${rooms.length ? `<div class="opt"><label>YOUR GAMES</label>${rooms.map((r) => `<div class="worldcard row" data-key="${esc(r.code)}">
        <div class="grow"><b class="h" style="font-size:11px;letter-spacing:2px">${esc(r.code)}</b>
        <div class="muted" style="font-size:17px">${esc(r.title || '')}${r.size ? ' · ' + r.size + ' worlds' : ''}</div></div>
        <button class="btn small green" data-fr="open" data-code="${esc(r.code)}">OPEN</button>
        <button class="btn tiny" data-fr="forget" data-code="${esc(r.code)}">X</button></div>`).join('')}</div>` : ''}
      <button class="btn wide" data-fr="back">BACK</button>
      <p class="foot">No server needed: phones connect directly, a free public matchmaker just introduces them. Whoever opens the game hosts it. If the host leaves, another player takes over.</p>
    </div></div>`;
    const busy = (on) => {
      ui.querySelector('#fr-busy').classList.toggle('hidden', !on);
      ui.querySelectorAll('[data-fr]').forEach((b) => { b.disabled = on; });
    };
    const myName = () => {
      const n = ui.querySelector('#fr-name').value.trim().slice(0, 16) || 'Commander';
      localStorage.setItem('conquer.name', n);
      return n;
    };
    ui.querySelector('.card').addEventListener('click', async (e) => {
      const b = e.target.closest('[data-fr]');
      if (!b || b.disabled) return;
      unlockAudio();
      sfx.tap();
      const what = b.dataset.fr;
      if (what === 'back') return this.showTitle();
      if (what === 'create') return this.friendsCreateScreen(myName());
      if (what === 'forget') {
        if (!confirm(`Forget game ${b.dataset.code}? Your copy of it is deleted from this phone.`)) return;
        forgetRoom(b.dataset.code);
        return this.friendsScreen();
      }
      const c = what === 'open' ? b.dataset.code : cleanCode(ui.querySelector('#fr-code').value);
      if (c.length !== 6) return this.friendsScreen('Codes have 6 letters and numbers.', c);
      const n = myName();
      busy(true);
      try {
        const src = await FriendSource.open(c, n);
        sfx.done();
        this.run(src);
      } catch (err) {
        console.warn(err);
        this.friendsScreen(err.message || 'Could not connect.', c);
      }
    });
  },

  friendsCreateScreen(name) {
    this.screen = 'friends-create';
    const opts = { size: 40, bots: 3, difficulty: 'normal', speed: 'fast', victory: 0.7 };
    const seg = (key, values) => `<div class="seg" data-key="${key}">${values.map(([v, label]) =>
      `<button class="btn ${String(opts[key]) === String(v) ? 'on' : ''}" data-v="${v}">${label}</button>`).join('')}</div>`;
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2>NEW FRIEND GAME</h2>
      <div class="opt"><label>GALAXY SIZE</label>${seg('size', [[30, 'SMALL'], [40, 'MEDIUM'], [60, 'LARGE']])}</div>
      <div class="opt"><label>CPU EMPIRES</label>${seg('bots', [[0, '0'], [2, '2'], [3, '3'], [5, '5']])}</div>
      <div class="opt"><label>CPU SKILL</label>${seg('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.name.toUpperCase()]))}</div>
      <div class="opt"><label>GAME SPEED</label>${seg('speed', Object.entries(SPEEDS).map(([k, d]) => [k, d.name.toUpperCase()]))}</div>
      <div class="opt"><label>WIN AT</label>${seg('victory', [[0.5, '50%'], [0.6, '60%'], [0.7, '70%'], [0.75, '75%']])}</div>
      <div id="fr-busy" class="c hidden h" style="font-size:9px;text-align:center;margin:8px 0">OPENING YOUR GALAXY...</div>
      <p id="fr-err" class="red-t hidden"></p>
      <button class="btn big wide yellow" data-go>CREATE & INVITE</button>
      <button class="btn wide" data-back>BACK</button>
      <p class="foot">The galaxy lives on the phones in the game. Time only moves while someone has it open; it catches up when anyone comes back.</p>
    </div></div>`;
    ui.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      sfx.tap();
      const key = s.dataset.key;
      opts[key] = ['size', 'bots', 'victory'].includes(key) ? Number(b.dataset.v) : b.dataset.v;
      s.querySelectorAll('.btn').forEach((x) => x.classList.toggle('on', x === b));
    }));
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.friendsScreen(); };
    const go = ui.querySelector('[data-go]');
    go.onclick = async () => {
      unlockAudio();
      sfx.tap();
      go.disabled = true;
      ui.querySelector('#fr-busy').classList.remove('hidden');
      try {
        const src = await FriendSource.create({ ...opts, name });
        sfx.done();
        this.run(src);
        this.hud.showInvite();
      } catch (err) {
        console.warn(err);
        go.disabled = false;
        ui.querySelector('#fr-busy').classList.add('hidden');
        const box = ui.querySelector('#fr-err');
        box.textContent = err.message || 'Could not reach the matchmaker. Check your internet.';
        box.classList.remove('hidden');
      }
    };
  },

  continueSolo(slot = 'solo') {
    try {
      const src = LocalSource.load(slot);
      if (src) return this.run(src);
    } catch (e) {
      console.error(e);
      alert('Your save could not be loaded. Starting fresh.');
      LocalSource.clearSave(slot);
    }
    this.newGameScreen();
  },

  onlineScreen(error = '') {
    this.screen = 'online';
    const p = profile();
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2>PLAY ONLINE</h2>
      <div class="opt"><label>YOUR NAME</label><input class="txt" id="on-name" maxlength="16" placeholder="Commander" value="${esc(p.name)}"></div>
      <div class="opt"><label>SERVER</label><input class="txt" id="on-url" value="${esc(defaultServerUrl())}" placeholder="wss://your-server/ws" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      ${error ? `<p class="red-t">${esc(error)}</p>` : ''}
      <button class="btn big wide yellow" data-connect>CONNECT</button>
      <div id="on-worlds"></div>
      <button class="btn wide" data-back>BACK</button>
      <p class="foot">Online galaxies run 24/7 on the server. CPU empires fill empty seats.</p>
    </div></div>`;
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.showTitle(); };
    ui.querySelector('[data-connect]').onclick = async (e) => {
      unlockAudio();
      sfx.tap();
      const name = ui.querySelector('#on-name').value.trim().slice(0, 16) || 'Commander';
      let url = ui.querySelector('#on-url').value.trim();
      if (!url) return this.onlineScreen('Enter the address of a Conquer server (ask whoever hosts it).');
      url = normalizeServerUrl(url);
      localStorage.setItem('conquer.name', name);
      localStorage.setItem('conquer.server', url);
      e.target.disabled = true;
      e.target.textContent = 'CONNECTING...';
      const src = new RemoteSource(url);
      try {
        const welcome = await src.connect(name);
        this.worldPicker(src, welcome.worlds);
      } catch (err) {
        src.close();
        this.onlineScreen(err.message + '. Check the server address.');
      }
    };
  },

  worldPicker(src, worlds) {
    const box = ui.querySelector('#on-worlds');
    ui.querySelector('[data-connect]').classList.add('hidden');
    box.innerHTML = '<div class="opt"><label>PICK A GALAXY</label></div>' + worlds.map((w) => `
      <div class="worldcard"><div class="row"><div class="grow"><b class="h" style="font-size:10px">${esc(w.name)}</b>
        <div class="muted" style="font-size:17px">${esc(w.blurb)}</div>
        <div style="font-size:17px">${w.humans} players · ${w.bots} CPUs · ${w.online} online · day ${Math.floor(w.time / 86400) + 1}${w.ended ? ' · <span class="c">season over</span>' : ''}</div></div>
        <button class="btn green" data-world="${esc(w.key)}">JOIN</button></div></div>`).join('');
    box.onclick = async (e) => {
      const b = e.target.closest('[data-world]');
      if (!b) return;
      sfx.tap();
      b.disabled = true;
      try {
        await src.join(b.dataset.world);
        this.run(src);
      } catch (err) {
        b.disabled = false;
        alert(err.message);
      }
    };
  },

  // ---------- in game ----------
  run(src) {
    this.screen = 'game';
    this.demo = null;
    if (this.hud) this.hud.destroy();
    this.source = src;
    renderer.fx = new (renderer.fx.constructor)(renderer);
    renderer.planets.map.clear();
    renderer.setWorld(src.world, src.myId);
    if (src.onWorld) {
      src.onWorld((w) => {
        renderer.planets.map.clear();
        renderer.setWorld(w, src.myId);
      });
    }
    this.hud = new Hud(this, renderer, src);
    const me = src.world.factions.find((f) => f.id === src.myId);
    if (me && me.alive && me.capital != null) {
      const s = src.world.systems[me.capital];
      renderer.cam.x = s.x; renderer.cam.y = s.y; renderer.cam.zoom = 0.42;
    } else {
      renderer.fitAll();
    }
  },

  quit() {
    if (this.source) this.source.close();
    this.source = null;
    this.showTitle();
  },
};

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  try {
    if (app.source) {
      app.source.tick(dt);
      if (app.hud) app.hud.update(dt);
    } else if (app.demo) {
      app.demo.tick(dt);
      renderer.cam.x += Math.sin(now / 9000) * dt * 6;
    }
    renderer.draw(dt);
  } catch (e) {
    console.error(e);
  }
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => renderer.resize());
document.addEventListener('visibilitychange', () => {
  if (document.hidden && app.source && app.source.save) app.source.save();
});
window.addEventListener('pagehide', () => { if (app.source && app.source.save) app.source.save(); });
if (Capacitor.isNativePlatform()) {
  NativeApp.addListener('backButton', () => app.back());
  NativeApp.addListener('appStateChange', ({ isActive }) => {
    if (!isActive && app.source && app.source.save) app.source.save();
  });
}
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !app.hud) app.back();
});

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

window.__conquer = { app, renderer };
const joinCode = cleanCode(new URLSearchParams(location.search).get('join'));
if (joinCode.length === 6) {
  history.replaceState(null, '', location.pathname);
  app.friendsScreen('', joinCode);
} else {
  app.showTitle();
}
requestAnimationFrame(frame);
