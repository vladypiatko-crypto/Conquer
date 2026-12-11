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
function png(size) {
  const scale = size / 16;
  const raw = Buffer.alloc((size * 3 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const ch = ART[Math.floor(y / scale)][Math.floor(x / scale)];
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
for (const s of [192, 512, 1024]) fs.writeFileSync(`client/public/icon-${s}.png`, png(s));
console.log('icons written');
