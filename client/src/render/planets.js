// Procedural rotating pixel planets. Each system gets a unique, seeded look.
import { BAYER4, hexToRgb } from './pixel.js';

export const FRAMES = 32;

function hash3(x, y, z, seed) {
  let h = (x * 374761393 + y * 668265263 + z * 2147483647 + seed * 974634971) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function smooth(t) { return t * t * (3 - 2 * t); }

function noise3(x, y, z, seed) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const xf = smooth(x - xi), yf = smooth(y - yi), zf = smooth(z - zi);
  let v = 0;
  for (let dz = 0; dz < 2; dz++) for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
    const w = (dx ? xf : 1 - xf) * (dy ? yf : 1 - yf) * (dz ? zf : 1 - zf);
    v += w * hash3(xi + dx, yi + dy, zi + dz, seed);
  }
  return v;
}

function fbm(x, y, z, seed, oct = 4) {
  let v = 0, a = 0.5, f = 1, n = 0;
  for (let i = 0; i < oct; i++) {
    v += a * noise3(x * f, y * f, z * f, seed + i * 31);
    n += a;
    a *= 0.5;
    f *= 2.03;
  }
  return v / n;
}

// Each ramp is dark -> light.
const R = {
  deep: ['#0d1b4a', '#14307a', '#1f4fa8', '#3478cf'],
  shallow: ['#123a75', '#1d5ea6', '#2f86cc', '#58b4e8'],
  sand: ['#6b5130', '#a07c45', '#cfab66', '#efd596'],
  grass: ['#173d22', '#24622f', '#3b8c3a', '#69b84a'],
  forest: ['#0f2a1a', '#1a4527', '#2a6a33', '#46913f'],
  rock: ['#2c2a33', '#4a4652', '#6d6878', '#958fa0'],
  snow: ['#8fa3c0', '#b9cbe0', '#dbe8f5', '#ffffff'],
  cloud: ['#8a9ab5', '#bccbe0', '#e4eef8', '#ffffff'],
  dune: ['#5c2f14', '#8f4c1e', '#c4722e', '#e89c4a'],
  dune2: ['#6e4221', '#a8692f', '#d99a4e', '#f4c47c'],
  ice: ['#3d5a80', '#6f94bd', '#a6c8e6', '#dff1ff'],
  lavaRock: ['#130a0c', '#24141a', '#3b2226', '#553235'],
  magma: ['#ff5a1f', '#ff8a24', '#ffc23d', '#fff07a'],
  gasA: ['#5a3a22', '#8d5f37', '#c18e56', '#e8c38a'],
  gasB: ['#6e2f1f', '#a8492c', '#d9733f', '#f4a463'],
  gasC: ['#7a6a55', '#aa9878', '#d6c7a4', '#f6ecd2'],
  gasBlueA: ['#1c2c5a', '#2d4a8a', '#4a73b8', '#7aa6de'],
  gasBlueB: ['#2a2457', '#463a8a', '#6a5cb8', '#9a8fe0'],
  gray: ['#1e1d24', '#3a3842', '#5a5763', '#827f8c'],
  crater: ['#141318', '#26242c', '#3a3842', '#55525d'],
  toxicA: ['#2b3a0e', '#4c6a16', '#79a024', '#b4d63d'],
  toxicB: ['#2d1240', '#4d1f69', '#7a3299', '#a95cc4'],
};

const RIM = { terran: '#7fd3ff', ocean: '#8fe0ff', toxic: '#c8ff6a', ice: '#d8f4ff', gas: null, lava: '#ff7a3a' };

function surface(type, n, lat, x, y, z, seed, variant) {
  switch (type) {
    case 'terran': {
      if (Math.abs(lat) > 0.82 + n * 0.1) return R.snow;
      if (n < 0.47) return R.deep;
      if (n < 0.5) return R.shallow;
      if (n < 0.53) return R.sand;
      if (n < 0.62) return R.grass;
      if (n < 0.7) return R.forest;
      return R.rock;
    }
    case 'ocean': {
      if (Math.abs(lat) > 0.88) return R.snow;
      if (n < 0.56) return R.deep;
      if (n < 0.62) return R.shallow;
      if (n < 0.64) return R.sand;
      return R.grass;
    }
    case 'desert': {
      const b = n + Math.sin(lat * 9 + n * 6) * 0.06;
      if (b < 0.42) return R.dune;
      if (b < 0.62) return R.dune2;
      return R.sand;
    }
    case 'ice': {
      if (n > 0.49 && n < 0.51) return R.deep;
      return n < 0.5 ? R.ice : R.snow;
    }
    case 'lava': {
      if (Math.abs(n - 0.5) < 0.025) return R.magma;
      return R.lavaRock;
    }
    case 'gas': {
      const band = lat * 3.4 + (n - 0.5) * 1.6;
      const ramps = variant ? [R.gasBlueA, R.gasBlueB, R.cloud, R.gasBlueA] : [R.gasA, R.gasB, R.gasC, R.gasA];
      return ramps[((Math.floor(band * 2) % 4) + 4) % 4];
    }
    case 'barren': {
      const c = fbm(x * 3.2, y * 3.2, z * 3.2, seed + 99, 2);
      if (c > 0.62) return R.crater;
      return R.gray;
    }
    case 'toxic': {
      return n < 0.52 ? R.toxicA : R.toxicB;
    }
    default:
      return R.rock;
  }
}

const EMISSIVE = new Set([R.magma]);

// Renders all rotation frames of one planet into a horizontal strip canvas.
export function renderPlanetStrip(sys, radius) {
  const ringed = sys.ring;
  const pad = ringed ? Math.ceil(radius * 1.05) : 2;
  const size = radius * 2 + 1 + pad * 2;
  const canvas = document.createElement('canvas');
  canvas.width = size * FRAMES;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(canvas.width, canvas.height);
  const data = img.data;
  const seed = sys.seed % 100000;
  const variant = sys.seed % 3 === 0;
  const freq = sys.type === 'gas' ? 1.6 : 2.2;
  const tilt = ((sys.seed % 40) - 20) / 100;
  const L = [-0.55, -0.45, 0.7];
  const ll = Math.hypot(...L);
  L[0] /= ll; L[1] /= ll; L[2] /= ll;
  const rim = RIM[sys.type];
  const rimRgb = rim ? hexToRgb(rim) : null;
  const cloudy = sys.type === 'terran' || sys.type === 'ocean';
  const ringCol = variant ? ['#9fb4d8', '#d8e4f4'] : ['#a8865a', '#e8cf9a'];
  const put = (px, py, rgb, a = 255) => {
    if (px < 0 || py < 0 || px >= canvas.width || py >= size) return;
    const i = (py * canvas.width + px) * 4;
    data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = a;
  };
  const cache = new Map();
  const rgb = (hex) => { let v = cache.get(hex); if (!v) { v = hexToRgb(hex); cache.set(hex, v); } return v; };

  const drawRing = (f, front) => {
    const ox = f * size + pad + radius, oy = pad + radius;
    const rx = radius * 1.95, ry = radius * 0.42;
    for (let px = -Math.ceil(rx); px <= rx; px++) {
      for (let py = -Math.ceil(ry) - 1; py <= ry + 1; py++) {
        const yy = py - px * tilt;
        const e = (px * px) / (rx * rx) + (yy * yy) / (ry * ry);
        if (e < 0.72 || e > 1.0) continue;
        const isFront = yy > 0;
        if (isFront !== front) continue;
        if (!front && px * px + py * py <= radius * radius) continue;
        const col = e > 0.86 ? ringCol[1] : ringCol[0];
        if (e > 0.8 && e < 0.84) continue; // ring gap
        put(ox + px, oy + py, rgb(col));
      }
    }
  };

  for (let f = 0; f < FRAMES; f++) {
    const ang = (f / FRAMES) * Math.PI * 2;
    const cang = ang * 1.4;
    const ca = Math.cos(ang), sa = Math.sin(ang);
    const cc = Math.cos(cang), sc = Math.sin(cang);
    if (ringed) drawRing(f, false);
    const ox = f * size + pad, oy = pad;
    for (let py = 0; py <= radius * 2; py++) {
      for (let px = 0; px <= radius * 2; px++) {
        const nx = (px - radius) / (radius + 0.5), ny = (py - radius) / (radius + 0.5);
        const d2 = nx * nx + ny * ny;
        if (d2 > 1) continue;
        const nz = Math.sqrt(1 - d2);
        // Rotate around the vertical axis so the surface spins.
        const x = nx * ca + nz * sa, z = -nx * sa + nz * ca, y = ny;
        const n = fbm(x * freq + 10, y * freq + 10, z * freq + 10, seed);
        const lat = y;
        let ramp = surface(sys.type, n, lat, x, y, z, seed, variant);
        let light = nx * L[0] + ny * L[1] + nz * L[2];
        if (cloudy) {
          const cx = nx * cc + nz * sc, cz = -nx * sc + nz * cc;
          const cn = fbm(cx * 2.6 + 40, y * 5 + 40, cz * 2.6 + 40, seed + 7, 3);
          if (cn > 0.6) ramp = R.cloud;
        }
        const b = BAYER4[(py % 4) * 4 + (px % 4)];
        let tone;
        if (EMISSIVE.has(ramp)) tone = 2 + (n > 0.5 ? 1 : 0);
        else tone = Math.max(0, Math.min(3, Math.floor((light * 0.5 + 0.5) * 3.6 + b - 0.35)));
        let col = rgb(ramp[tone]);
        // Night side gets an extra dark step.
        if (!EMISSIVE.has(ramp) && light < -0.35 && b > 0.4) col = col.map((v) => v * 0.55);
        if (rimRgb && d2 > 0.82 && light > -0.2 && b < 0.6) col = col.map((v, i) => v * 0.45 + rimRgb[i] * 0.55);
        put(ox + px, oy + py, col);
      }
    }
    if (ringed) drawRing(f, true);
  }
  ctx.putImageData(img, 0, 0);
  return { canvas, size, radius, pad };
}

export function baseRadius(sys) {
  if (sys.type === 'gas') return 10;
  return [0, 5, 7, 9][sys.size];
}

export class PlanetCache {
  constructor() {
    this.map = new Map();
    this.budget = 0;
  }
  // Generating is expensive, so only a few new sprites are made per frame.
  get(sys, radius) {
    const key = sys.id * 100 + radius;
    let s = this.map.get(key);
    if (s) return s;
    if (this.budget <= 0) return null;
    this.budget--;
    s = renderPlanetStrip(sys, radius);
    this.map.set(key, s);
    return s;
  }
  resetBudget(n = 3) { this.budget = n; }
}
