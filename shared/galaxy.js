// Procedural spiral galaxy: star systems + hyperlanes.
import { makeRng } from './rng.js';
import { PLANET_TYPES } from './rules.js';
import { surface } from './surface.js';

const SYL_A = ['ka', 've', 'lo', 'ra', 'ze', 'to', 'al', 'mi', 'qua', 'xe', 'ny', 'or', 'sa', 'ri', 'dra', 'ky', 'vo', 'pe', 'li', 'so', 'tha', 'be', 'go', 'ne', 'phi', 'cy', 'ar', 'ul', 'ae', 'zo', 'ix', 'ha'];
const SYL_B = ['n', 'r', 's', 'x', 'th', 'l', 'm', 'k', 'v', 'z', '', '', '', ''];
const SUFFIX = ['', '', '', '', ' Prime', ' II', ' IV', ' Major', ' Minor', ' VII', ' Nova', ' Rho'];

export function makeName(rng, used) {
  for (let tries = 0; tries < 50; tries++) {
    const parts = 2 + (rng() < 0.3 ? 1 : 0);
    let n = '';
    for (let i = 0; i < parts; i++) {
      n += SYL_A[Math.floor(rng() * SYL_A.length)];
      if (i === parts - 1 || rng() < 0.3) n += SYL_B[Math.floor(rng() * SYL_B.length)];
    }
    n = n.charAt(0).toUpperCase() + n.slice(1);
    n += SUFFIX[Math.floor(rng() * SUFFIX.length)];
    if (n.length <= 14 && !used.has(n)) {
      used.add(n);
      return n;
    }
  }
  const n = 'Sector ' + used.size;
  used.add(n);
  return n;
}

function pickWeighted(rng, table) {
  const entries = Object.entries(table);
  const total = entries.reduce((s, [, v]) => s + v.weight, 0);
  let r = rng() * total;
  for (const [k, v] of entries) {
    r -= v.weight;
    if (r <= 0) return k;
  }
  return entries[0][0];
}

function samplePoints(rng, count) {
  const R = Math.sqrt(count) * 105;
  const arms = 2 + Math.floor(rng() * 3);
  const twist = 2.6 + rng() * 1.4;
  let minDist = 125;
  const pts = [];
  let tries = 0;
  while (pts.length < count) {
    tries++;
    if (tries % (count * 300) === 0) minDist *= 0.92;
    let x, y;
    if (rng() < 0.18) {
      const r = Math.sqrt(rng()) * R * 0.3;
      const a = rng() * Math.PI * 2;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
    } else {
      const arm = Math.floor(rng() * arms);
      const t = Math.sqrt(rng());
      const r = R * (0.18 + 0.82 * t);
      const a = arm * ((Math.PI * 2) / arms) + t * twist + (rng() - 0.5) * 0.8;
      x = Math.cos(a) * r + (rng() - 0.5) * 70;
      y = Math.sin(a) * r + (rng() - 0.5) * 70;
    }
    let ok = true;
    for (const p of pts) {
      const dx = p.x - x, dy = p.y - y;
      if (dx * dx + dy * dy < minDist * minDist) { ok = false; break; }
    }
    if (ok) pts.push({ x: Math.round(x), y: Math.round(y) });
  }
  return { pts, minDist };
}

function buildLanes(rng, pts, minDist) {
  const n = pts.length;
  // Gabriel graph: planar, connected, looks like natural hyperlanes.
  const edges = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const mx = (pts[i].x + pts[j].x) / 2, my = (pts[i].y + pts[j].y) / 2;
      const r2 = ((pts[i].x - pts[j].x) ** 2 + (pts[i].y - pts[j].y) ** 2) / 4;
      let ok = true;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j) continue;
        if ((pts[k].x - mx) ** 2 + (pts[k].y - my) ** 2 < r2) { ok = false; break; }
      }
      if (ok) edges.push({ a: i, b: j, d: Math.sqrt(r2) * 2 });
    }
  }
  // Minimum spanning tree edges are always kept so the galaxy stays connected.
  edges.sort((e1, e2) => e1.d - e2.d);
  const parent = pts.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const mst = new Set();
  for (const e of edges) {
    const ra = find(e.a), rb = find(e.b);
    if (ra !== rb) {
      parent[ra] = rb;
      mst.add(e);
    }
  }
  const maxLen = minDist * 2.4;
  return edges
    .filter((e) => mst.has(e) || (e.d <= maxLen && rng() > 0.12))
    .map((e) => [e.a, e.b]);
}

export function generateGalaxy({ seed, count = 48 }) {
  const rng = makeRng(seed);
  const { pts, minDist } = samplePoints(rng, count);
  const lanes = buildLanes(rng, pts, minDist);
  const used = new Set();
  const systems = pts.map((p, id) => {
    const type = pickWeighted(rng, PLANET_TYPES);
    const size = type === 'gas' ? 3 : 1 + Math.floor(rng() * 3);
    const sys = {
      id,
      name: makeName(rng, used),
      x: p.x,
      y: p.y,
      type,
      size,
      seed: Math.floor(rng() * 1e9),
      ring: type === 'gas' ? rng() < 0.7 : rng() < 0.08,
      owner: null,
      buildings: [],
      roads: [],
      rev: 0,
      station: null,
      bq: [],
      uq: [],
      ships: {},
      troops: 6 + size * 5 + Math.floor(rng() * 12),
      stHp: 0,
      defHp: 0,
      lanes: [],
    };
    if (rng() < 0.3) {
      sys.ships.fighter = 2 + Math.floor(rng() * 5);
      if (rng() < 0.5) sys.ships.corvette = 1 + Math.floor(rng() * 3);
    }
    if (rng() < 0.15) {
      const sv = surface(sys);
      sys.buildings[0] = { type: 'defense', level: 1, x: sv.cx + 1, y: sv.cy + 1 };
    }
    return sys;
  });
  for (const [a, b] of lanes) {
    systems[a].lanes.push(b);
    systems[b].lanes.push(a);
  }
  return { systems, lanes };
}
