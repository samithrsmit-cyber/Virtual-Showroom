// Writes a synthetic 640x640 PNG (orange "pumpkin mug" on a grey table) for manual/browser testing.
// Usage: node scripts/make-test-photo.js out.png
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W = 640, H = 640;
const px = Buffer.alloc((W * 3 + 1) * H);

function crc32(buf) {
  let c, crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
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

for (let y = 0; y < H; y++) {
  px[y * (W * 3 + 1)] = 0;
  for (let x = 0; x < W; x++) {
    let r = 200 - y / 8, g = 195 - y / 8, b = 190 - y / 8; // background gradient
    if (y > 470) { r = 120; g = 95; b = 70; } // table
    const dx = (x - 300) / 170, dy = (y - 340) / 150;
    const inBody = dx * dx + dy * dy < 1;
    const hx = (x - 490) / 55, hy = (y - 340) / 70;
    const ring = hx * hx + hy * hy;
    if (ring < 1 && ring > 0.35 && x > 450) { r = 230; g = 110; b = 20; } // handle
    if (inBody) {
      const shade = 1 - 0.35 * Math.max(0, dx);
      r = 245 * shade; g = 125 * shade; b = 25 * shade;
      const eye = (cx) => (x - cx) ** 2 + (y - 300) ** 2 < 22 ** 2;
      const mouth = y > 370 && y < 400 && Math.abs(x - 300) < 80 && (Math.floor(x / 20) % 2 === 0 || y > 385);
      if (eye(250) || eye(350) || mouth) { r = 30; g = 20; b = 15; }
    }
    if (Math.abs(x - 300) < 14 && y > 170 && y < 200) { r = 60; g = 140; b = 50; } // stem
    const i = y * (W * 3 + 1) + 1 + x * 3;
    px[i] = r; px[i + 1] = g; px[i + 2] = b;
  }
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr), chunk('IDAT', deflateSync(px)), chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(process.argv[2] || 'test-photo.png', png);
