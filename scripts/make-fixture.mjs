#!/usr/bin/env node
/**
 * Builds a GoPro-like MP4 for local testing: a synthetic H.264 video plus a
 * GPMF ("gpmd") metadata track carrying GPS9, ACCL and GRAV streams for a
 * made-up mountain-road drive, and a few HiLight tags.
 *
 *   node scripts/make-fixture.mjs [seconds] [out.mp4]
 *
 * Requires ffmpeg on PATH.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const seconds = Number(process.argv[2] ?? 90);
const out = process.argv[3] ?? 'test-fixtures/drive.mp4';
mkdirSync(dirname(out), { recursive: true });

// ---------------------------------------------------------------- video
const tmp = join(tmpdir(), `fixture-${process.pid}.mp4`);
execFileSync('ffmpeg', [
  '-y', '-loglevel', 'error',
  '-f', 'lavfi', '-i', `gradients=size=1280x720:rate=30:duration=${seconds}:c0=0xa9c2d8:c1=0x56664a:c2=0x2b3326:nb_colors=3:x0=640:y0=0:x1=640:y1=720:speed=0.00001`,
  '-f', 'lavfi', '-i', `sine=frequency=220:duration=${seconds}`,
  '-vf', "noise=alls=10:allf=t,drawtext=text='TEST CLIP %{pts\\:hms}':x=(w-tw)/2:y=h*0.42:fontsize=28:fontcolor=white@0.5",
  '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '64k', '-shortest',
  tmp,
]);
const base = readFileSync(tmp);
rmSync(tmp);

// ---------------------------------------------------------------- route
// A winding climb: heading oscillates, speed varies with curvature.
const lat0 = 46.5503, lon0 = 8.5612; // somewhere in the Alps
const rate = 10; // GPS9 Hz
const n = seconds * rate;
const R = 6371008.8;
let lat = lat0, lon = lon0, alt = 1400, heading = 40, speed = 0;
const gps = [];
const start = Date.UTC(2026, 6, 14, 9, 12, 5);
for (let i = 0; i < n; i++) {
  const t = i / rate;
  const curve = 34 * Math.sin(t / 6.5) + 18 * Math.sin(t / 2.3 + 1);
  const target = Math.min(26, 4 + t * 1.2) * (1 - Math.min(0.55, Math.abs(curve) / 90)) * (t > seconds - 8 ? Math.max(0, (seconds - t) / 8) : 1);
  speed += (target - speed) * 0.08;
  heading += (curve * speed) / 800;
  const d = speed / rate;
  const h = (heading * Math.PI) / 180;
  lat += ((d * Math.cos(h)) / R) * (180 / Math.PI);
  lon += ((d * Math.sin(h)) / (R * Math.cos((lat * Math.PI) / 180))) * (180 / Math.PI);
  alt += d * (0.06 + 0.05 * Math.sin(t / 9));
  const noise = () => (Math.random() - 0.5) * 2e-6;
  gps.push({ t, lat: lat + noise(), lon: lon + noise(), alt: alt + (Math.random() - 0.5) * 0.6, speed, utc: start + t * 1000 });
}

// ---------------------------------------------------------------- GPMF encoder
function klv(key, type, size, repeat, data) {
  const len = size * repeat;
  const padded = (len + 3) & ~3;
  const b = Buffer.alloc(8 + padded);
  b.write(key, 0, 'latin1');
  b.writeUInt8(type ? type.charCodeAt(0) : 0, 4);
  b.writeUInt8(size, 5);
  b.writeUInt16BE(repeat, 6);
  data.copy(b, 8, 0, len);
  return b;
}
const nest = (key, kids) => {
  const body = Buffer.concat(kids);
  // Nested containers use size 1 * repeat when large; GPMF allows size=4 repeat=len/4.
  return klv(key, '', 4, body.length / 4, body);
};
const str = (key, s) => klv(key, 'c', 1, s.length, Buffer.from(s, 'latin1'));
const fcc = (key, s) => klv(key, 'F', 4, 1, Buffer.from(s, 'latin1'));
function ints(key, type, values, perRow) {
  const es = { l: 4, L: 4, s: 2, S: 2 }[type];
  const b = Buffer.alloc(values.length * es);
  values.forEach((v, i) => {
    if (type === 'l') b.writeInt32BE(Math.round(v), i * es);
    else if (type === 'L') b.writeUInt32BE(Math.round(v), i * es);
    else if (type === 's') b.writeInt16BE(Math.max(-32768, Math.min(32767, Math.round(v))), i * es);
    else b.writeUInt16BE(Math.round(v), i * es);
  });
  return klv(key, type, es * perRow, values.length / perRow, b);
}

const GPS_EPOCH = Date.UTC(2000, 0, 1);
const payloads = [];
for (let s = 0; s < seconds; s++) {
  const rows = gps.slice(s * rate, (s + 1) * rate);
  const gps9 = Buffer.alloc(rows.length * 32);
  rows.forEach((g, i) => {
    const o = i * 32;
    const days = Math.floor((g.utc - GPS_EPOCH) / 86400000);
    const secs = (g.utc - GPS_EPOCH - days * 86400000) / 1000;
    gps9.writeInt32BE(Math.round(g.lat * 1e7), o);
    gps9.writeInt32BE(Math.round(g.lon * 1e7), o + 4);
    gps9.writeInt32BE(Math.round(g.alt * 1000), o + 8);
    gps9.writeInt32BE(Math.round(g.speed * 1000), o + 12);
    gps9.writeInt32BE(Math.round(g.speed * 100), o + 16);
    gps9.writeInt32BE(days, o + 20);
    gps9.writeInt32BE(Math.round(secs * 1000), o + 24);
    gps9.writeUInt16BE(120, o + 28);
    gps9.writeUInt16BE(3, o + 30);
  });
  // 200 Hz accelerometer: gravity on Z (stored first, ORIN ZXY) plus bumps.
  const acc = [];
  const grav = [];
  for (let k = 0; k < 200; k++) {
    const t = s + k / 200;
    const lean = 12 * Math.sin(t / 6.5) * Math.PI / 180;
    const bump = 0.6 * Math.sin(t * 37) * Math.sin(t * 3.1);
    acc.push((9.81 * Math.cos(lean) + bump) * 418, -9.81 * Math.sin(lean) * 418, (0.8 * Math.sin(t / 3)) * 418);
    if (k % 5 === 0) grav.push(-Math.sin(lean) * 32767, Math.cos(lean) * 32767, 0.02 * 32767);
  }
  payloads.push(
    nest('DEVC', [
      ints('DVID', 'L', [1], 1),
      str('DVNM', 'HERO11 Black'),
      nest('STRM', [
        str('STNM', 'Accelerometer'),
        str('ORIN', 'ZXY'),
        ints('SCAL', 's', [418], 1),
        ints('ACCL', 's', acc, 3),
      ]),
      nest('STRM', [
        str('STNM', 'Gravity Vector'),
        ints('SCAL', 's', [32767], 1),
        ints('GRAV', 's', grav, 3),
      ]),
      nest('STRM', [
        str('STNM', 'GPS (Lat., Long., Alt., 2D, 3D, days, secs, DOP, fix)'),
        fcc('GPSA', 'MSLV'),
        ints('SCAL', 'l', [10000000, 10000000, 1000, 1000, 100, 1, 1000, 100, 1], 9),
        str('TYPE', 'lllllllSS'),
        klv('GPS9', '?', 32, rows.length, gps9),
      ]),
    ]),
  );
}

// ---------------------------------------------------------------- MP4 surgery
const box = (type, ...parts) => {
  const body = Buffer.concat(parts);
  const b = Buffer.alloc(8);
  b.writeUInt32BE(8 + body.length, 0);
  b.write(type, 4, 'latin1');
  return Buffer.concat([b, body]);
};
const u32 = (...v) => {
  const b = Buffer.alloc(4 * v.length);
  v.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4));
  return b;
};
const u16 = (...v) => {
  const b = Buffer.alloc(2 * v.length);
  v.forEach((x, i) => b.writeUInt16BE(x, i * 2));
  return b;
};

// Split the base file into top-level boxes.
const top = [];
for (let o = 0; o < base.length; ) {
  const size = base.readUInt32BE(o);
  top.push({ type: base.toString('latin1', o + 4, o + 8), buf: base.subarray(o, o + size) });
  o += size;
}
const moov = top.find((b) => b.type === 'moov');
if (!moov) throw new Error('no moov');
const before = Buffer.concat(top.filter((b) => b.type !== 'moov').map((b) => b.buf));

// New mdat with GPMF payloads, placed after the existing media.
const mdatHeader = 8;
let off = before.length + mdatHeader;
const offsets = payloads.map((p) => {
  const o = off;
  off += p.length;
  return o;
});
const mdat2 = box('mdat', ...payloads);

const TS = 1000;
const dur = seconds * TS;
const matrix = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);
const trak = box(
  'trak',
  box('tkhd', u32(0x7, 0, 0, 9, 0, dur, 0, 0), u16(0, 0, 0, 0), matrix, u32(0, 0)),
  box(
    'mdia',
    box('mdhd', u32(0, 0, 0, TS, dur), u16(0x55c4, 0)),
    box('hdlr', u32(0, 0), Buffer.from('meta', 'latin1'), u32(0, 0, 0), Buffer.from('GoPro MET\0', 'latin1')),
    box(
      'minf',
      box('nmhd', u32(0)),
      box('dinf', box('dref', u32(0, 1), box('url ', u32(1)))),
      box(
        'stbl',
        box('stsd', u32(0, 1), box('gpmd', Buffer.alloc(6), u16(1), u32(0))),
        box('stts', u32(0, 1, payloads.length, TS)),
        box('stsc', u32(0, 1, 1, 1, 1)),
        box('stsz', u32(0, 0, payloads.length), u32(...payloads.map((p) => p.length))),
        box('stco', u32(0, payloads.length), u32(...offsets)),
      ),
    ),
  ),
);

// HiLight tags at 20 s, 47.5 s and 70 s.
const tags = [20000, 47500, 70000].filter((ms) => ms < dur);
const udta = box('udta', box('FIRM', Buffer.from('H22.01.01.10.00\0', 'latin1')), box('HMMT', u32(tags.length, ...tags)));

// Rebuild moov: keep its children, bump next_track_ID, append the new trak + udta.
const kids = [];
for (let o = 8; o < moov.buf.length; ) {
  const size = moov.buf.readUInt32BE(o);
  const type = moov.buf.toString('latin1', o + 4, o + 8);
  let b = Buffer.from(moov.buf.subarray(o, o + size));
  if (type === 'mvhd') b.writeUInt32BE(10, b.length - 4);
  if (type !== 'udta') kids.push(b);
  o += size;
}
const newMoov = box('moov', ...kids, trak, udta);
writeFileSync(out, Buffer.concat([before, mdat2, newMoov]));
console.log(`wrote ${out} (${seconds}s, ${payloads.length} GPMF payloads)`);
