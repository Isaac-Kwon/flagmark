#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Minjae Isaac Kwon
//
// Builds the distribution archive of reviewable.sty (no dependencies):
//
//   node latex/reviewable/build-zip.mjs [--out <dir>]
//
// writes <out>/reviewable-<version>.zip and <out>/latest.zip (default out:
// latex/reviewable/dist).  Both contain a `reviewable/' folder with
// reviewable.sty, README.md and LICENSE.  The version comes from the
// \ProvidesPackage line.  The archive is reproducible: entries are stored in
// a fixed order with the package date as their time stamp.  A CI step
// publishes the files to GitHub Pages under /pdf-reviewer/latex/.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const argv = process.argv.slice(2);
const outIdx = argv.indexOf("--out");
const OUT = outIdx >= 0 ? path.resolve(argv[outIdx + 1]) : path.join(HERE, "dist");

const sty = fs.readFileSync(path.join(HERE, "reviewable.sty"), "utf8");
const m = sty.match(/\\ProvidesPackage\{reviewable\}\[(\d{4})\/(\d{2})\/(\d{2}) v(\d+\.\d+\.\d+)/);
if (!m) {
  console.error("cannot find the version in \\ProvidesPackage");
  process.exit(1);
}
const [, yy, mo, dd, version] = m;

const files = [
  ["reviewable/reviewable.sty", path.join(HERE, "reviewable.sty")],
  ["reviewable/README.md", path.join(HERE, "README.md")],
  ["reviewable/LICENSE", path.join(ROOT, "LICENSE")],
];

// --- minimal ZIP writer (deflate, no extra fields) -------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const dosTime = 0; // 00:00:00
const dosDate = ((Number(yy) - 1980) << 9) | (Number(mo) << 5) | Number(dd);

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const nameBuf = Buffer.from(name, "utf8");
    const comp = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4); // made by: Unix, 2.0
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comment
    central.writeUInt16LE(0, 34); // disk
    central.writeUInt16LE(0, 36); // internal attrs
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38); // external attrs: -rw-r--r--
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + comp.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, end]);
}

const entries = files.map(([name, file]) => {
  if (!fs.existsSync(file)) {
    console.error(`missing ${file}`);
    process.exit(1);
  }
  // normalise line endings so that the archive does not depend on checkout settings
  const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  return [name, Buffer.from(text, "utf8")];
});
const archive = zip(entries);
fs.mkdirSync(OUT, { recursive: true });
const named = path.join(OUT, `reviewable-${version}.zip`);
fs.writeFileSync(named, archive);
fs.writeFileSync(path.join(OUT, "latest.zip"), archive);
console.log(`wrote ${path.relative(process.cwd(), named)} and latest.zip (${archive.length} bytes, v${version})`);
