import '@fontsource/press-start-2p';
import '@fontsource/vt323';
import './style.css';
import { Renderer } from './render/renderer.js';
import { Hud } from './ui/hud.js';
import { LocalSource } from './game/local.js';
import { RemoteSource, defaultServerUrl, normalizeServerUrl, profile } from './game/remote.js';
import { unlockAudio, sfx } from './audio.js';
import { esc, fmtTime } from './ui/util.js';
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

  showTitle() {
    if (this.hud) { this.hud.destroy(); this.hud = null; }
    if (this.source) { this.source.close(); this.source = null; }
    this.startDemo();
    const hasSave = LocalSource.hasSave();
    ui.innerHTML = `
      <div class="screen">
        <div class="logo"><div class="t1">CONQUER</div><div class="t2">THE UNIVERSE</div></div>
        <div class="menu">
          ${hasSave ? '<button class="btn big yellow" data-go="continue">CONTINUE</button>' : ''}
          <button class="btn big ${hasSave ? '' : 'yellow'}" data-go="solo">NEW SOLO GAME</button>
          <button class="btn big" data-go="online">PLAY ONLINE</button>
          <button class="btn" data-go="help">HOW TO PLAY</button>
        </div>
        <div class="foot">Build towns, factories and fleets. Crush the CPUs or your friends.<br>The war keeps going while your phone is off.</div>
      </div>`;
    ui.querySelector('.screen').addEventListener('click', (e) => {
      const b = e.target.closest('[data-go]');
      if (!b) return;
      unlockAudio();
      sfx.tap();
      const go = b.dataset.go;
      if (go === 'continue') this.continueSolo();
      else if (go === 'solo') this.newGameScreen();
      else if (go === 'online') this.onlineScreen();
      else if (go === 'help') this.helpScreen();
    });
  },

  helpScreen() {
    ui.innerHTML = `<div class="screen"><div class="card px help">
      <h2>HOW TO PLAY</h2>
      <p><b>Settle</b> a homeworld. It comes with a Town, Factory, Shipyard and Barracks.</p>
      <p><b>Build cities</b>: pinch-zoom into your planet to reach its surface and place buildings on exact tiles. Towns make credits, Factories make metal.</p>
      <p><b>Connect</b>: drag to draw roads. Buildings linked to your hub earn full income, 4+ linked towns make a CITY, ore boosts factories, coasts boost towns.</p>
      <p><b>Arm up</b>: Shipyards build warships, Barracks train marines, Transports carry them.</p>
      <p><b>Conquer</b>: send a fleet with marines at a system. Win in orbit, then land more marines than they have defenders.</p>
      <p><b>Defend</b> with Defense Grids and Space Stations. Ships and marines cost upkeep.</p>
      <p><b>Win</b> by holding 70% of all systems.</p>
      <p><b>Controls</b>: drag to move, pinch to zoom, tap a system to open it. Zoom all the way into a planet to land on it.</p>
      <button class="btn wide" data-back>BACK</button></div></div>`;
    ui.querySelector('[data-back]').onclick = () => { sfx.tap(); this.showTitle(); };
  },

  newGameScreen() {
    if (this.hud) { this.hud.destroy(); this.hud = null; }
    if (this.source) { this.source.close(); this.source = null; }
    if (!this.demo) this.startDemo();
    const opts = { size: 48, bots: 5, difficulty: 'normal', speed: 'fast', name: localStorage.getItem('conquer.name') || '' };
    const seg = (key, values) => `<div class="seg" data-key="${key}">${values.map(([v, label]) =>
      `<button class="btn ${String(opts[key]) === String(v) ? 'on' : ''}" data-v="${v}">${label}</button>`).join('')}</div>`;
    ui.innerHTML = `<div class="screen"><div class="card px">
      <h2>NEW SOLO GAME</h2>
      <div class="opt"><label>EMPIRE NAME</label><input class="txt" id="ng-name" maxlength="16" placeholder="Commander" value="${esc(opts.name)}"></div>
      <div class="opt"><label>GALAXY SIZE</label>${seg('size', [[30, 'SMALL'], [48, 'MEDIUM'], [72, 'LARGE']])}</div>
      <div class="opt"><label>CPU EMPIRES</label>${seg('bots', [[1, '1'], [2, '2'], [3, '3'], [5, '5'], [7, '7']])}</div>
      <div class="opt"><label>CPU SKILL</label>${seg('difficulty', Object.entries(DIFFICULTY).map(([k, d]) => [k, d.name.toUpperCase()]))}</div>
      <div class="opt"><label>GAME SPEED</label>${seg('speed', Object.entries(SPEEDS).map(([k, d]) => [k, d.name.toUpperCase()]))}
        <div class="hint" id="ng-speed"></div></div>
      <button class="btn big wide yellow" data-start>LAUNCH</button>
      <button class="btn wide" data-back>BACK</button>
      ${LocalSource.hasSave() ? '<p class="foot">Starting a new game replaces your current solo save.</p>' : ''}
    </div></div>`;
    const hint = () => { ui.querySelector('#ng-speed').textContent = SPEEDS[opts.speed].desc; };
    hint();
    ui.querySelectorAll('.seg').forEach((s) => s.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      sfx.tap();
      const key = s.dataset.key;
      opts[key] = key === 'size' || key === 'bots' ? Number(b.dataset.v) : b.dataset.v;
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

  continueSolo() {
    try {
      const src = LocalSource.load();
      if (src) return this.run(src);
    } catch (e) {
      console.error(e);
      alert('Your save could not be loaded. Starting fresh.');
      LocalSource.clearSave();
    }
    this.newGameScreen();
  },

  onlineScreen(error = '') {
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
  if (document.hidden && app.source && app.source.kind === 'solo') app.source.save();
});
window.addEventListener('pagehide', () => { if (app.source && app.source.kind === 'solo') app.source.save(); });

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

window.__conquer = { app, renderer };
app.showTitle();
requestAnimationFrame(frame);
