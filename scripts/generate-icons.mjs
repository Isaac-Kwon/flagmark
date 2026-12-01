// Generates the app icons as PNGs without dependencies (zlib only).
// Usage: node scripts/generate-icons.mjs   (outputs are committed)
import { deflateSync } from "node:zlib";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const outDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/web/public/icons");
mkdirSync(outDir, { recursive: true });

const BG = [0x1f, 0x29, 0x37];
const PAGE = [0xf9, 0xfa, 0xfb];
const LINE = [0x9c, 0xa3, 0xaf];
const MARK = [0xfb, 0xbf, 0x24];

const inRound = (x, y, x0, y0, x1, y1, r) => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

// Returns [r,g,b,a] for a point in unit square. `scale` shrinks the glyph (maskable safe zone).
function sample(x, y, { rounded, scale }) {
  if (rounded && !inRound(x, y, 0, 0, 1, 1, 0.22)) return [0, 0, 0, 0];
  const u = (x - 0.5) / scale + 0.5;
  const v = (y - 0.5) / scale + 0.5;
  // Highlighted line (review mark) sits above the page text lines.
  if (inRound(u, v, 0.34, 0.60, 0.66, 0.67, 0.02)) return [...MARK, 255];
  if (inRound(u, v, 0.34, 0.30, 0.66, 0.36, 0.02)) return [...LINE, 255];
  if (inRound(u, v, 0.34, 0.45, 0.58, 0.51, 0.02)) return [...LINE, 255];
  if (inRound(u, v, 0.26, 0.18, 0.74, 0.86, 0.05)) return [...PAGE, 255];
  return [...BG, 255];
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function png(size, opts) {
  const SS = 3;
  const raw = Buffer.alloc(size * (size * 4 + 1));
  let p = 0;
  for (let py = 0; py < size; py++) {
    raw[p++] = 0;
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++)
        for (let sx = 0; sx < SS; sx++) {
          const s = sample((px + (sx + 0.5) / SS) / size, (py + (sy + 0.5) / SS) / size, opts);
          r += s[0] * s[3]; g += s[1] * s[3]; b += s[2] * s[3]; a += s[3];
        }
      const n = SS * SS;
      raw[p++] = a ? Math.round(r / a) : 0;
      raw[p++] = a ? Math.round(g / a) : 0;
      raw[p++] = a ? Math.round(b / a) : 0;
      raw[p++] = Math.round(a / n);
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const outputs = [
  ["192.png", 192, { rounded: true, scale: 1 }],
  ["512.png", 512, { rounded: true, scale: 1 }],
  ["512-maskable.png", 512, { rounded: false, scale: 0.78 }], // full bleed, glyph inside the 80% safe zone
  ["apple-touch-icon.png", 180, { rounded: false, scale: 0.9 }], // iOS rounds corners itself
  ["favicon-64.png", 64, { rounded: true, scale: 1 }],
];
for (const [name, size, opts] of outputs) writeFileSync(resolve(outDir, name), png(size, opts));
console.log("icons written to", outDir);
