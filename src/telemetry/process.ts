import { parseGpsu, parsePayload, type StreamSample } from './gpmf';
import { angleDiff, enu, haversine, mercatorX, mercatorY, type Geoid } from './geo';
import type { DerivedSeries, GpsSeries, ImuSeries, Telemetry, TelemetrySummary } from './types';

export interface TimedPayload {
  /** Start time in seconds from the video start. */
  time: number;
  /** Payload duration in seconds. */
  duration: number;
  bytes: Uint8Array;
}

export interface BuildOptions {
  duration: number;
  video?: Telemetry['video'];
  highlights?: number[];
  firmware?: string;
  geoid?: Geoid | null;
}

const G = 9.80665;
const GPS_EPOCH = Date.UTC(2000, 0, 1);
const MAX_DOP = 15;

interface RawFix {
  t: number;
  lat: number;
  lon: number;
  alt: number;
  speed: number;
  utc: number;
  fix: number;
  dop: number;
  msl: boolean;
}

interface Timed<T> {
  t: number;
  dur: number;
  s: T;
}

export function buildTelemetry(payloads: TimedPayload[], opts: BuildOptions): Telemetry {
  const gps5: Timed<StreamSample>[] = [];
  const gps9: Timed<StreamSample>[] = [];
  const accl: Timed<StreamSample>[] = [];
  const grav: Timed<StreamSample>[] = [];
  const deviceNames: string[] = [];

  for (const p of payloads) {
    for (const dev of parsePayload(p.bytes)) {
      if (dev.device && !deviceNames.includes(dev.device)) deviceNames.push(dev.device);
      for (const s of dev.streams) {
        const item = { t: p.time, dur: p.duration, s };
        if (s.key === 'GPS5') gps5.push(item);
        else if (s.key === 'GPS9') gps9.push(item);
        else if (s.key === 'ACCL') accl.push(item);
        else if (s.key === 'GRAV') grav.push(item);
      }
    }
  }

  const notes: string[] = [];
  let fixes = gps9.length ? fixesFromGps9(gps9) : [];
  if (fixes.length) notes.push('GPS9');
  else if (gps5.length) {
    fixes = fixesFromGps5(gps5);
    if (fixes.length) notes.push('GPS5');
  }

  const cleaned = cleanFixes(fixes);
  if (cleaned.length && !cleaned[0].msl && opts.geoid) {
    for (const f of cleaned) f.alt -= opts.geoid.at(f.lat, f.lon);
    notes.push('geoid-corrected');
  }

  const gps = cleaned.length >= 2 ? toSeries(cleaned) : null;
  const derived = gps ? derive(gps) : null;
  const imu = buildImu(accl, grav);
  const duration = opts.duration || (payloads.length ? payloads[payloads.length - 1].time + payloads[payloads.length - 1].duration : 0);

  const device = deviceNames.find((d) => /hero|max|fusion|karma/i.test(d)) ?? deviceNames[0] ?? 'GoPro';

  return {
    device: device === 'Camera' ? cameraFromFirmware(opts.firmware ?? '') : device,
    firmware: opts.firmware ?? '',
    duration,
    video: opts.video ?? null,
    gps,
    derived,
    imu,
    highlights: opts.highlights ?? [],
    summary: summarize(gps, derived, imu, duration),
    notes,
  };
}

/** Older cameras report "Camera" as the device name; the firmware string tells the model. */
function cameraFromFirmware(fw: string): string {
  const m = /^H[DX](\d+)/.exec(fw);
  if (!m) return 'GoPro';
  const n = Number(m[1]);
  return n >= 5 ? `HERO${n}` : 'GoPro';
}

function fixesFromGps9(items: Timed<StreamSample>[]): RawFix[] {
  const out: RawFix[] = [];
  for (const { t, dur, s } of items) {
    const msl = s.meta.GPSA === 'MSLV';
    const n = s.rows.length;
    for (let j = 0; j < n; j++) {
      const r = s.rows[j];
      if (r.length < 9) continue;
      out.push({
        t: t + (j * dur) / n,
        lat: r[0],
        lon: r[1],
        alt: r[2],
        speed: r[3],
        utc: GPS_EPOCH + r[5] * 86400000 + r[6] * 1000,
        dop: r[7],
        fix: r[8],
        msl,
      });
    }
  }
  return out;
}

function fixesFromGps5(items: Timed<StreamSample>[]): RawFix[] {
  const out: RawFix[] = [];
  for (const { t, dur, s } of items) {
    const fix = Array.isArray(s.meta.GPSF) ? s.meta.GPSF[0] : 3;
    const dop = Array.isArray(s.meta.GPSP) ? s.meta.GPSP[0] / 100 : 1;
    const base = typeof s.meta.GPSU === 'string' ? parseGpsu(s.meta.GPSU) : NaN;
    const msl = s.meta.GPSA === 'MSLV';
    const n = s.rows.length;
    for (let j = 0; j < n; j++) {
      const r = s.rows[j];
      if (r.length < 4) continue;
      out.push({
        t: t + (j * dur) / n,
        lat: r[0],
        lon: r[1],
        alt: r[2],
        speed: r[3],
        utc: base + ((j * dur) / n) * 1000,
        fix,
        dop,
        msl,
      });
    }
  }
  return out;
}

/** Drops samples without a fix, with poor precision, or that jump implausibly. */
function cleanFixes(fixes: RawFix[]): RawFix[] {
  const ok = fixes.filter(
    (f) =>
      f.fix >= 2 &&
      f.dop <= MAX_DOP &&
      Number.isFinite(f.lat) &&
      Number.isFinite(f.lon) &&
      Math.abs(f.lat) <= 90 &&
      Math.abs(f.lon) <= 180 &&
      !(Math.abs(f.lat) < 1e-6 && Math.abs(f.lon) < 1e-6),
  );
  ok.sort((a, b) => a.t - b.t);
  const out: RawFix[] = [];
  for (const f of ok) {
    const prev = out[out.length - 1];
    if (prev) {
      const dt = f.t - prev.t;
      if (dt <= 0) continue;
      const d = haversine(prev.lat, prev.lon, f.lat, f.lon);
      const plausible = Math.max(prev.speed, f.speed) * dt * 3 + 30 + 10 * dt;
      if (d / dt > 90 && d > plausible) continue;
    }
    out.push(f);
  }
  return out;
}

function toSeries(f: RawFix[]): GpsSeries {
  const n = f.length;
  const s: GpsSeries = {
    t: new Float64Array(n),
    lat: new Float64Array(n),
    lon: new Float64Array(n),
    alt: new Float32Array(n),
    speed: new Float32Array(n),
    utc: new Float64Array(n),
    fix: new Uint8Array(n),
    dop: new Float32Array(n),
  };
  for (let i = 0; i < n; i++) {
    s.t[i] = f[i].t;
    s.lat[i] = f[i].lat;
    s.lon[i] = f[i].lon;
    s.alt[i] = f[i].alt;
    s.speed[i] = Math.max(0, f[i].speed);
    s.utc[i] = f[i].utc;
    s.fix[i] = f[i].fix;
    s.dop[i] = f[i].dop;
  }
  return s;
}

/** Centered moving average over a time window of ±w seconds. */
export function smoothTime(t: ArrayLike<number>, v: ArrayLike<number>, w: number): Float32Array {
  const n = t.length;
  const out = new Float32Array(n);
  let lo = 0;
  let hi = 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    while (hi < n && t[hi] <= t[i] + w) sum += v[hi++];
    while (t[lo] < t[i] - w) sum -= v[lo++];
    out[i] = sum / (hi - lo);
  }
  return out;
}

/** Central derivative dv/dt over ±w seconds. */
function derivTime(t: ArrayLike<number>, v: ArrayLike<number>, w: number): Float32Array {
  const n = t.length;
  const out = new Float32Array(n);
  let lo = 0;
  let hi = 0;
  for (let i = 0; i < n; i++) {
    while (lo < i && t[lo] < t[i] - w) lo++;
    if (hi < i) hi = i;
    while (hi + 1 < n && t[hi + 1] <= t[i] + w) hi++;
    const dt = t[hi] - t[lo];
    out[i] = dt > 0 ? (v[hi] - v[lo]) / dt : 0;
  }
  return out;
}

export function derive(g: GpsSeries): DerivedSeries {
  const n = g.t.length;
  const { t, lat, lon } = g;

  const speedSmooth = smoothTime(t, g.speed, 0.3);
  const altSmooth = smoothTime(t, g.alt, 1.5);

  // Distance: integrate Doppler speed (robust to positional jitter while
  // stationary); fall back to straight-line distance across gaps.
  const dist = new Float64Array(n);
  const pathFrac = new Float32Array(n);
  let path = 0;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = mercatorX(lon[i]);
    py[i] = mercatorY(lat[i]);
  }
  for (let i = 1; i < n; i++) {
    const dt = t[i] - t[i - 1];
    const hv = haversine(lat[i - 1], lon[i - 1], lat[i], lon[i]);
    let d: number;
    if (dt > 2) d = hv;
    else {
      const v = (speedSmooth[i] + speedSmooth[i - 1]) / 2;
      d = v < 0.4 ? 0 : Math.min(v * dt, hv * 1.5 + 0.5);
    }
    dist[i] = dist[i - 1] + d;
    path += Math.hypot(px[i] - px[i - 1], py[i] - py[i - 1]);
    pathFrac[i] = path;
  }
  if (path > 0) for (let i = 0; i < n; i++) pathFrac[i] /= path;

  // Heading from displacement over a ±0.75 s window; held while stationary.
  const heading = new Float32Array(n).fill(NaN);
  {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      while (lo < i && t[lo] < t[i] - 0.75) lo++;
      if (hi < i) hi = i;
      while (hi + 1 < n && t[hi + 1] <= t[i] + 0.75) hi++;
      const [dx, dy] = enu(lat[lo], lon[lo], lat[hi], lon[hi]);
      if (Math.hypot(dx, dy) > 2 && speedSmooth[i] > 0.7) {
        heading[i] = (Math.atan2(dx, dy) * 180) / Math.PI;
        if (heading[i] < 0) heading[i] += 360;
      }
    }
    fillNaN(heading, 0);
  }

  // Unwrapped heading for turn-rate.
  const unwrapped = new Float32Array(n);
  for (let i = 0; i < n; i++) unwrapped[i] = i ? unwrapped[i - 1] + angleDiff(heading[i - 1], heading[i]) : heading[0];
  const turnRate = derivTime(t, unwrapped, 0.5);

  const gLatRaw = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = speedSmooth[i];
    gLatRaw[i] = v < 2 ? 0 : clamp((v * turnRate[i] * Math.PI) / 180 / G, -3, 3);
  }
  const gLat = smoothTime(t, gLatRaw, 0.35);
  const gLongRaw = derivTime(t, speedSmooth, 0.5);
  for (let i = 0; i < n; i++) gLongRaw[i] = clamp(gLongRaw[i] / G, -3, 3);
  const gLong = smoothTime(t, gLongRaw, 0.25);

  const vspeed = derivTime(t, altSmooth, 1.5);

  // Grade over a ±12 m distance window.
  const gradeRaw = new Float32Array(n).fill(NaN);
  {
    let lo = 0;
    let hi = 0;
    for (let i = 0; i < n; i++) {
      while (lo < i && dist[i] - dist[lo + 1] >= 12) lo++;
      if (hi < i) hi = i;
      while (hi < n - 1 && dist[hi] - dist[i] < 12) hi++;
      const dd = dist[hi] - dist[lo];
      if (dd >= 12) gradeRaw[i] = clamp(((altSmooth[hi] - altSmooth[lo]) / dd) * 100, -60, 60);
    }
    fillNaN(gradeRaw, 0);
  }
  const grade = smoothTime(t, gradeRaw, 1);

  return { dist, pathFrac, heading, grade, vspeed, gLong, gLat, altSmooth, speedSmooth };
}

function fillNaN(a: Float32Array, fallback: number) {
  let first = -1;
  for (let i = 0; i < a.length; i++) {
    if (!Number.isNaN(a[i])) {
      first = i;
      break;
    }
  }
  if (first < 0) {
    a.fill(fallback);
    return;
  }
  for (let i = 0; i < first; i++) a[i] = a[first];
  for (let i = first + 1; i < a.length; i++) if (Number.isNaN(a[i])) a[i] = a[i - 1];
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Maps stored IMU axes to camera (right, forward, up) using ORIN, e.g. "ZXY" or "YxZ". */
function axisMap(orin: string | undefined): { idx: [number, number, number]; sign: [number, number, number] } {
  const o = orin && /^[xyzXYZ]{3}$/.test(orin) ? orin : 'ZXY';
  const idx: [number, number, number] = [0, 1, 2];
  const sign: [number, number, number] = [1, 1, 1];
  const target = { X: 0, Y: 1, Z: 2 } as const; // X = right, Y = forward, Z = up
  for (let k = 0; k < 3; k++) {
    const c = o[k];
    const axis = target[c.toUpperCase() as 'X' | 'Y' | 'Z'];
    idx[axis] = k;
    sign[axis] = c === c.toUpperCase() ? 1 : -1;
  }
  return { idx, sign };
}

const IMU_RATE = 25;

function buildImu(accl: Timed<StreamSample>[], grav: Timed<StreamSample>[]): ImuSeries | null {
  if (!accl.length) return null;
  let end = 0;
  for (const a of accl) end = Math.max(end, a.t + a.dur);
  const bins = Math.max(1, Math.ceil(end * IMU_RATE));
  const ax = new Float64Array(bins);
  const ay = new Float64Array(bins);
  const az = new Float64Array(bins);
  const mag = new Float64Array(bins);
  const cnt = new Uint32Array(bins);

  for (const { t, dur, s } of accl) {
    const { idx, sign } = axisMap(s.meta.ORIN as string | undefined);
    const n = s.rows.length;
    for (let j = 0; j < n; j++) {
      const r = s.rows[j];
      if (r.length < 3) continue;
      const b = Math.min(bins - 1, Math.floor((t + (j * dur) / n) * IMU_RATE));
      const x = r[idx[0]] * sign[0];
      const y = r[idx[1]] * sign[1];
      const z = r[idx[2]] * sign[2];
      ax[b] += x;
      ay[b] += y;
      az[b] += z;
      mag[b] += Math.hypot(x, y, z);
      cnt[b]++;
    }
  }

  // Gravity vector: the camera's own fused estimate when present (HERO9+),
  // otherwise a low-passed accelerometer.
  const gx = new Float64Array(bins);
  const gy = new Float64Array(bins);
  const gz = new Float64Array(bins);
  const gcnt = new Uint32Array(bins);
  for (const { t, dur, s } of grav) {
    const n = s.rows.length;
    for (let j = 0; j < n; j++) {
      const r = s.rows[j];
      if (r.length < 3) continue;
      const b = Math.min(bins - 1, Math.floor((t + (j * dur) / n) * IMU_RATE));
      // GRAV is stored as (X, Z, Y) relative to the accelerometer axes.
      gx[b] += r[0];
      gy[b] += r[2];
      gz[b] += r[1];
      gcnt[b]++;
    }
  }
  const hasGrav = grav.length > 0;

  const tOut = new Float32Array(bins);
  const gTotal = new Float32Array(bins);
  const roll = new Float32Array(bins);
  const pitch = new Float32Array(bins);
  let lx = NaN;
  let ly = NaN;
  let lz = NaN;
  const alpha = 1 - Math.exp(-1 / (IMU_RATE * 0.5));
  const ups: number[] = [];

  for (let b = 0; b < bins; b++) {
    tOut[b] = (b + 0.5) / IMU_RATE;
    let x: number;
    let y: number;
    let z: number;
    if (cnt[b]) {
      gTotal[b] = mag[b] / cnt[b] / G;
    } else {
      gTotal[b] = b ? gTotal[b - 1] : 1;
    }
    if (hasGrav && gcnt[b]) {
      x = gx[b] / gcnt[b];
      y = gy[b] / gcnt[b];
      z = gz[b] / gcnt[b];
      lx = x;
      ly = y;
      lz = z;
    } else if (!hasGrav && cnt[b]) {
      x = ax[b] / cnt[b];
      y = ay[b] / cnt[b];
      z = az[b] / cnt[b];
      if (Number.isNaN(lx)) {
        lx = x;
        ly = y;
        lz = z;
      } else {
        lx += (x - lx) * alpha;
        ly += (y - ly) * alpha;
        lz += (z - lz) * alpha;
      }
    }
    if (Number.isNaN(lx)) {
      roll[b] = NaN;
      pitch[b] = NaN;
      continue;
    }
    // Accelerometers read +1 g "up" at rest; camera rolled right => negative right component.
    roll[b] = (Math.atan2(-lx, lz) * 180) / Math.PI;
    pitch[b] = (Math.atan2(ly, Math.hypot(lx, lz)) * 180) / Math.PI;
    if (b % 5 === 0) ups.push(lz);
  }

  // Mounted upside down (camera auto-rotates the footage): flip the reference.
  ups.sort((a, b) => a - b);
  if (ups.length && ups[ups.length >> 1] < 0) {
    for (let b = 0; b < bins; b++) {
      if (Number.isNaN(roll[b])) continue;
      roll[b] = roll[b] > 0 ? roll[b] - 180 : roll[b] + 180;
    }
  }

  return { t: tOut, gTotal, roll, pitch };
}

function summarize(gps: GpsSeries | null, d: DerivedSeries | null, imu: ImuSeries | null, duration: number): TelemetrySummary {
  const s: TelemetrySummary = {
    distance: 0,
    duration,
    movingTime: 0,
    maxSpeed: 0,
    avgSpeed: 0,
    avgMovingSpeed: 0,
    elevGain: 0,
    elevLoss: 0,
    minAlt: NaN,
    maxAlt: NaN,
    maxGLat: 0,
    maxGLong: 0,
    maxGTotal: 0,
    startUtc: NaN,
    endUtc: NaN,
    bounds: null,
  };
  if (imu) for (const g of imu.gTotal) s.maxGTotal = Math.max(s.maxGTotal, g);
  if (!gps || !d) return s;
  const n = gps.t.length;
  s.distance = d.dist[n - 1];
  let minLat = 90;
  let maxLat = -90;
  let minLon = 180;
  let maxLon = -180;
  s.minAlt = Infinity;
  s.maxAlt = -Infinity;
  let ref = d.altSmooth[0];
  for (let i = 0; i < n; i++) {
    minLat = Math.min(minLat, gps.lat[i]);
    maxLat = Math.max(maxLat, gps.lat[i]);
    minLon = Math.min(minLon, gps.lon[i]);
    maxLon = Math.max(maxLon, gps.lon[i]);
    s.maxSpeed = Math.max(s.maxSpeed, d.speedSmooth[i]);
    s.minAlt = Math.min(s.minAlt, d.altSmooth[i]);
    s.maxAlt = Math.max(s.maxAlt, d.altSmooth[i]);
    s.maxGLat = Math.max(s.maxGLat, Math.abs(d.gLat[i]));
    s.maxGLong = Math.max(s.maxGLong, Math.abs(d.gLong[i]));
    const a = d.altSmooth[i];
    if (a - ref >= 3) {
      s.elevGain += a - ref;
      ref = a;
    } else if (ref - a >= 3) {
      s.elevLoss += ref - a;
      ref = a;
    }
    if (i) {
      const dt = gps.t[i] - gps.t[i - 1];
      if (dt < 2 && d.speedSmooth[i] > 1) s.movingTime += dt;
    }
  }
  s.bounds = [minLon, minLat, maxLon, maxLat];
  const span = gps.t[n - 1] - gps.t[0];
  s.avgSpeed = span > 0 ? s.distance / span : 0;
  s.avgMovingSpeed = s.movingTime > 0 ? s.distance / s.movingTime : 0;
  const utcs = Array.from(gps.utc).filter(Number.isFinite);
  if (utcs.length) {
    s.startUtc = utcs[0];
    s.endUtc = utcs[utcs.length - 1];
  }
  return s;
}
