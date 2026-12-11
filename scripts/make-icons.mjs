import zlib from 'node:zlib';
import fs from 'node:fs';

const ART = [
  '................',
  '..........y.....',
  '.....cccc.......',
  '...cCCCcnnc.....',
  '..cCCcnnnnnc....',
  '..cCnnnnnccc..y.',
  '.cccnnnccccccc..',
  'RRRRRRRRRRRRRRRR',
  '.cccccnnnccccc..',
  '..ccccnnnnccc...',
  '..cccccnncccc...',
  '...cccccccc.....',
  '.....cccc.....y.',
  '..y.............',
  '........aa......',
  '.......aaaa.....',
];
const PAL = { '.': [5, 6, 13], c: [31, 79, 168], C: [88, 180, 232], n: [59, 140, 58], R: [255, 77, 94], y: [255, 210, 63], a: [255, 140, 46] };

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
// pad: fraction of the canvas left as background around the art (adaptive icon safe zone).
function png(size, pad = 0) {
  const inner = Math.round(size * (1 - pad * 2));
  const offset = Math.floor((size - inner) / 2);
  const scale = inner / 16;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const ax = Math.floor((x - offset) / scale), ay = Math.floor((y - offset) / scale);
      const ch = ax < 0 || ay < 0 || ax >= 16 || ay >= 16 ? '.' : ART[ay][ax];
      const [r, g, b] = PAL[ch];
      const i = y * (size * 3 + 1) + 1 + x * 3;
      raw[i] = r; raw[i + 1] = g; raw[i + 2] = b;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const s of [192, 512]) fs.writeFileSync(`client/public/icon-${s}.png`, png(s));

// Native app icons (only if the Capacitor projects exist).
const android = 'android/app/src/main/res';
if (fs.existsSync(android)) {
  const dens = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, px] of Object.entries(dens)) {
    fs.writeFileSync(`${android}/mipmap-${d}/ic_launcher.png`, png(px));
    fs.writeFileSync(`${android}/mipmap-${d}/ic_launcher_round.png`, png(px, 0.12));
    fs.writeFileSync(`${android}/mipmap-${d}/ic_launcher_foreground.png`, png(Math.round(px * 2.25), 0.2));
  }
  fs.writeFileSync(`${android}/values/ic_launcher_background.xml`,
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#05060D</color>\n</resources>\n');
}
const ios = 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png';
if (fs.existsSync(ios)) fs.writeFileSync(ios, png(1024));
console.log('icons written');
