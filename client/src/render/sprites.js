// Hand-drawn pixel sprites, tinted per empire color, pre-rotated in 16 directions.
import { shade } from './pixel.js';

// a = empire color, b = dark empire, g = hull gray, d = dark gray, w = window, e = engine glow
export const SHIP_ART = {
  fighter: [
    '.b....',
    'eaab..',
    '.gaaaw',
    'eaab..',
    '.b....',
  ],
  corvette: [
    '.bb....',
    'eaaaab.',
    'egggaaw',
    'eaaaab.',
    '.bb....',
  ],
  transport: [
    '..bbbb..',
    'eggggaa.',
    'egwgwgaw',
    'eggggaa.',
    '..bbbb..',
  ],
  frigate: [
    '..bb.....',
    '.baaab...',
    'eaaggaab.',
    'egggggaaw',
    'eaaggaab.',
    '.baaab...',
    '..bb.....',
  ],
  cruiser: [
    '...bbb......',
    '.baaaaab....',
    'eaggggaaab..',
    'egwgwgggaaaw',
    'eaggggaaab..',
    '.baaaaab....',
    '...bbb......',
  ],
  dreadnought: [
    '....bbbb........',
    '..baaaaaab......',
    '.baggggggaaab...',
    'eaggwgwgwggaaab.',
    'egggggggggggaaaw',
    'eaggwgwgwggaaab.',
    '.baggggggaaab...',
    '..baaaaaab......',
    '....bbbb........',
  ],
};

export const STATION_ART = [
  '...d...',
  '.gaaag.',
  '.a.w.a.',
  'dawewad',
  '.a.w.a.',
  '.gaaag.',
  '...d...',
];

function palette(color) {
  return {
    a: color,
    b: shade(color, 0.55),
    g: '#9aa3b8',
    d: '#565d70',
    w: '#e8f8ff',
    e: '#ffb347',
    y: '#ffd84a',
    Y: '#fff2a8',
    o: '#c98a1c',
    k: '#1a1c28',
    s: '#c9d3e6',
    S: '#7c86a0',
    r: '#ff4d5e',
    R: '#a02434',
    n: '#52e36a',
    t: '#8c5a2b',
    T: '#c88a4a',
    c: '#3fa9ff',
    C: '#a6e0ff',
    p: '#b56bff',
  };
}

function artCanvas(art, color, scale = 1) {
  const pal = palette(color);
  const h = art.length, w = art[0].length;
  const c = document.createElement('canvas');
  c.width = w * scale;
  c.height = h * scale;
  const ctx = c.getContext('2d');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const ch = art[y][x];
      if (ch === '.') continue;
      ctx.fillStyle = pal[ch] || color;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return c;
}

// Nearest-neighbor rotation keeps the chunky pixel look.
function rotated(src, angle) {
  const w = src.width, h = src.height;
  const size = Math.ceil(Math.hypot(w, h)) + 1;
  const sctx = src.getContext('2d');
  const sd = sctx.getImageData(0, 0, w, h).data;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const cos = Math.cos(-angle), sin = Math.sin(-angle);
  const cx = size / 2, cy = size / 2, scx = w / 2, scy = h / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x + 0.5 - cx, dy = y + 0.5 - cy;
      const sx = Math.floor(dx * cos - dy * sin + scx);
      const sy = Math.floor(dx * sin + dy * cos + scy);
      if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
      const si = (sy * w + sx) * 4;
      if (sd[si + 3] === 0) continue;
      const di = (y * size + x) * 4;
      img.data[di] = sd[si]; img.data[di + 1] = sd[si + 1]; img.data[di + 2] = sd[si + 2]; img.data[di + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

const DIRS = 16;
const shipCache = new Map();

export function shipSprite(type, color, angle) {
  const dir = ((Math.round((angle / (Math.PI * 2)) * DIRS) % DIRS) + DIRS) % DIRS;
  const key = type + color + dir;
  let s = shipCache.get(key);
  if (!s) {
    s = rotated(artCanvas(SHIP_ART[type], color), (dir / DIRS) * Math.PI * 2);
    shipCache.set(key, s);
  }
  return s;
}

const stationCache = new Map();
export function stationSprite(color) {
  let s = stationCache.get(color);
  if (!s) {
    s = artCanvas(STATION_ART, color);
    stationCache.set(color, s);
  }
  return s;
}

// ---- UI icons (rendered to data URLs for the DOM) ----
export const ICON_ART = {
  credits: [
    '...yyyy...',
    '..yYYYYy..',
    '.yYyyyyoy.',
    'yYyYYYyyoy',
    'yYyYyyyyoy',
    'yYyYyyyyoy',
    'yYyyyyyyoy',
    '.yyyyyyoy.',
    '..yoooo y.'.replace(' ', '.'),
    '...yyyy...',
  ],
  metal: [
    '..........',
    '..........',
    '...sssss..',
    '..sSSSSSs.',
    '.sssssssSs',
    'sSSSSSSSsS',
    'sSSSSSSSs.',
    'sssssssss.',
    '..........',
    '..........',
  ],
  town: [
    '....r.....',
    '...rRr....',
    '..rRRRr...',
    '.rRRRRRr..',
    '..sssss.rr',
    '..sCssC.RR',
    '..sssss.TT',
    '..ssTss.TT',
    '..ssTss.TT',
    'nnnnnnnnnn',
  ],
  factory: [
    '.......d..',
    '.......d..',
    '......SdS.',
    '......SdS.',
    'S..S..SdS.',
    'SS.SS.SdS.',
    'SSSSSSSSSS',
    'SyySyySddS',
    'SyySyySddS',
    'SSSSSSSSSS',
  ],
  shipyard: [
    'd.........',
    'dddddddd..',
    'd.....d...',
    'd.....d...',
    'd...ccccC.',
    'd..cCCCCCc',
    'd...ccccC.',
    'd.........',
    'd.........',
    'dddddddddd',
  ],
  barracks: [
    '..........',
    '...nnnn...',
    '..nNNNNn..',
    '.nNNNNNNn.',
    '.nnnnnnnn.',
    '..kTTTTk..',
    '..TkTTkT..',
    '..TTTTTT..',
    '...TTTT...',
    '..........',
  ],
  defense: [
    '.......rr.',
    '......rr..',
    '.....SS...',
    '....SSS...',
    '...SSSSS..',
    '..sSSSSSs.',
    '..sSSSSSs.',
    '.ssssssss.',
    '.SSSSSSSS.',
    'dddddddddd',
  ],
  station: [
    '....c.....',
    '..cccccc..',
    '.cC....Cc.',
    'cC..ww..Cc',
    'c..wyyw..c',
    'c..wyyw..c',
    'cC..ww..Cc',
    '.cC....Cc.',
    '..cccccc..',
    '.....c....',
  ],
  marine: [
    '...nnn....',
    '..nNNNn...',
    '..nkkkn...',
    '...TTT....',
    '..nnnnn.d.',
    '.n.nnn.nd.',
    '.T.nnn..d.',
    '...n.n....',
    '...n.n....',
    '..kk.kk...',
  ],
  empty: [
    '..........',
    '..d.d.d.d.',
    '..........',
    '..d.....d.',
    '..........',
    '..d.....d.',
    '..........',
    '..d.d.d.d.',
    '..........',
    '..........',
  ],
  menu: [
    '..........',
    '.wwwwwwww.',
    '.wwwwwwww.',
    '..........',
    '.wwwwwwww.',
    '.wwwwwwww.',
    '..........',
    '.wwwwwwww.',
    '.wwwwwwww.',
    '..........',
  ],
  home: [
    '....yy....',
    '...yYYy...',
    '..yYYYYy..',
    '.yYYYYYYy.',
    'yyyyyyyyyy',
    '.wwwwwwww.',
    '.wwkkwwcw.',
    '.wwkkwwww.',
    '.wwkkwwww.',
    '.wwkkwwww.',
  ],
  fit: [
    'ww......ww',
    'w........w',
    '...cccc...',
    '..c....c..',
    '..c.yy.c..',
    '..c.yy.c..',
    '..c....c..',
    '...cccc...',
    'w........w',
    'ww......ww',
  ],
  crown: [
    '..........',
    'y...y...y.',
    'yy.yYy.yy.',
    'yYyYYYyYy.',
    'yYYYrYYYy.',
    'yYYYYYYYy.',
    'yyyyyyyyy.',
    'oooooooooo',
    '..........',
    '..........',
  ],
  sword: [
    '........ww',
    '.......wsw',
    '......wsw.',
    '.....wsw..',
    '....wsw...',
    '.o.wsw....',
    '..oow.....',
    '..ooo.....',
    '.o..oo....',
    'o.........',
  ],
  shield: [
    '.cccccccc.',
    'cCCCCCCCCc',
    'cCwwCCCCCc',
    'cCwCCCCCCc',
    'cCCCCCCCCc',
    '.cCCCCCCc.',
    '.cCCCCCCc.',
    '..cCCCCc..',
    '...cCCc...',
    '....cc....',
  ],
  road: [
    '...kddk...',
    '...kddk...',
    '...kydk...',
    '...kddk...',
    'kkkkddkkkk',
    'ddydddddyd',
    'kkkkddkkkk',
    '...kydk...',
    '...kddk...',
    '...kddk...',
  ],
  demolish: [
    'rr......rr',
    'rRr....rRr',
    '.rRr..rRr.',
    '..rRrrRr..',
    '...rRRr...',
    '...rRRr...',
    '..rRrrRr..',
    '.rRr..rRr.',
    'rRr....rRr',
    'rr......rr',
  ],
  ally: [
    '..........',
    '..........',
    'bb......bb',
    'aaTT..TTaa',
    'aaTtTTtTaa',
    'aa.TTTT.aa',
    'bb..TT..bb',
    '..........',
    '..........',
    '..........',
  ],
  chat: [
    '.wwwwwwww.',
    'wwwwwwwwww',
    'wSwwSwwSww',
    'wwwwwwwwww',
    '.wwwwwwww.',
    '..ww......',
    '.ww.......',
    'w.........',
    '..........',
    '..........',
  ],
  gift: [
    '..r....r..',
    '...r..r...',
    '....rr....',
    'yyyyrryyyy',
    'oooorroooo',
    '.yyyrryyy.',
    '.yyyrryyy.',
    '.yyyrryyy.',
    '.yyyrryyy.',
    '.oooRRooo.',
  ],
  peace: [
    '.d........',
    '.dwwwwww..',
    '.dwwwwwww.',
    '.dwwwSww..',
    '.dwwwwwww.',
    '.dwwwwww..',
    '.d........',
    '.d........',
    '.d........',
    'ddd.......',
  ],
  betray: [
    '.........r',
    '........rr',
    '.......rr.',
    '......rr..',
    '.....rr...',
    '..o.rr....',
    '...oo.....',
    '...oo.....',
    '..o..o....',
    '.o........',
  ],
  friends: [
    '..........',
    '.yy....nn.',
    '.yy....nn.',
    '..........',
    'yyyy..nnnn',
    'yyyy..nnnn',
    'yyyy..nnnn',
    '.y.y..n.n.',
    '.y.y..n.n.',
    '..........',
  ],
  medal: [
    '.rr..cc...',
    '..rrcc....',
    '...rc.....',
    '...yy.....',
    '..yYYy....',
    '.yYyyYy...',
    '.yYyyYy...',
    '..yYYy....',
    '...yy.....',
    '..........',
  ],
  share: [
    '....w.....',
    '...www....',
    '..w.w.w...',
    '....w.....',
    '....w.....',
    '.ss.w.ss..',
    '.s.....s..',
    '.s.....s..',
    '.sssssss..',
    '..........',
  ],
  planets: [
    '...cccc...',
    '..cCCccn..',
    '.cCCcnnnn.',
    '.cCnnnnnc.',
    '.ccnnncccc',
    '.cccnccccc',
    '.ccccccccc',
    '..cccccc..',
    '...cccc...',
    '..........',
  ],
};

const iconUrls = new Map();
export function iconUrl(name, color = '#3fa9ff') {
  const key = name + color;
  if (iconUrls.has(key)) return iconUrls.get(key);
  let c;
  if (ICON_ART[name]) {
    const pal = palette(color);
    const art = ICON_ART[name];
    c = document.createElement('canvas');
    c.width = 10; c.height = 10;
    const ctx = c.getContext('2d');
    art.forEach((row, y) => [...row].forEach((ch, x) => {
      if (ch === '.' || ch === ' ') return;
      ctx.fillStyle = ch === 'N' ? shade('#52e36a', 0.6) : pal[ch] || color;
      ctx.fillRect(x, y, 1, 1);
    }));
  } else if (SHIP_ART[name]) {
    c = artCanvas(SHIP_ART[name], color);
  } else {
    return '';
  }
  const url = c.toDataURL();
  iconUrls.set(key, url);
  return url;
}
