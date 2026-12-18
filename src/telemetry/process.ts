import { parseGpsu, parsePayload, type StreamSample } from './gpmf';
import { angleDiff, enu, haversine, mercatorX, mercatorY, type Geoid } from './geo';
import { smoothTrack } from './smooth';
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
  /** Camera clock at the start of the recording, ms since epoch (NaN when unknown). */
  created?: number;
  /** Smooth positions (default true). */
  smooth?: boolean;
}

const G = 9.80665;
const GPS_EPOCH = Date.UTC(2000, 0, 1);

/**
 * Receiver-reported quality a sample needs before we trust it: a 3D fix with
 * a reasonable DOP. 2D fixes from these cameras are routinely hundreds of
 * kilometres off, so they are never used. DOP alone is not enough (bad 3D
 * fixes often report a good DOP); cleanFixes also checks height and motion.
 */
const MIN_FIX = 3;
const MAX_DOP = 10;
const MAX_ACCEL = 4;

export interface RawFix {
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
  const clock = clockFor(fixes, cleaned, opts.created ?? NaN);
  if (cleaned.length && !cleaned[0].msl && opts.geoid) {
    for (const f of cleaned) f.alt -= opts.geoid.at(f.lat, f.lon);
    notes.push('geoid-corrected');
  }

  const gps = cleaned.length >= 2 ? toSeries(cleaned) : null;
  if (gps && opts.smooth !== false) {
    // Take the sideways wander out of the positions (speed, time and height stay raw).
    const sm = smoothTrack(gps.t, gps.lat, gps.lon, gps.speed, gps.dop);
    gps.lat = sm.lat;
    gps.lon = sm.lon;
    notes.push('smoothed');
  }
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
    clock,
    gpsStats: { samples: fixes.length, kept: gps ? cleaned.length : 0, lastKnown: lastKnown(fixes) },
    notes,
  };
}

/**
 * Works out the wall-clock time of the first video frame. GPS time is the
 * reference; the receiver often knows the time before it has a position, so
 * rows without a fix still count when their date agrees with the camera's
 * own clock. The camera clock (mvhd creation time) is the last resort.
 */
function clockFor(all: RawFix[], kept: RawFix[], created: number): Telemetry['clock'] {
  const median = (xs: number[]) => {
    const s = xs.filter(Number.isFinite).sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : NaN;
  };
  const fromFixes = median(kept.map((f) => f.utc - f.t * 1000));
  if (Number.isFinite(fromFixes)) return { start: fromFixes, source: 'gps' };
  // Cold-start rows carry a placeholder date; only trust them near the camera clock.
  const sane = (ms: number) =>
    Number.isFinite(ms) && ms > Date.UTC(2016, 0, 1) && (!Number.isFinite(created) || Math.abs(ms - created) < 36 * 3600e3);
  const fromRows = median(all.map((f) => f.utc - f.t * 1000).filter(sane));
  if (Number.isFinite(fromRows)) return { start: fromRows, source: 'gps' };
  if (Number.isFinite(created) && created > Date.UTC(2010, 0, 1)) return { start: created, source: 'camera' };
  return { start: NaN, source: 'none' };
}

/**
 * The position a receiver keeps reporting while it has no fix: its last
 * known one. Good enough to guess a time zone, never drawn on the map.
 */
function lastKnown(all: RawFix[]): [number, number] | null {
  for (const f of all) {
    if (Number.isFinite(f.lat) && Number.isFinite(f.lon) && Math.abs(f.lat) <= 90 && Math.abs(f.lon) <= 180 && (Math.abs(f.lat) > 1e-4 || Math.abs(f.lon) > 1e-4)) {
      return [f.lat, f.lon];
    }
  }
  return null;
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

/** Lowest believable altitude: nothing on land is lower except the Dead Sea rift. */
function minAltitude(lat: number, lon: number): number {
  return lat > 29 && lat < 34 && lon > 34.5 && lon < 36.5 ? -450 : -200;
}

/** Two samples less than a few seconds apart: could the camera have moved between them? */
function closeEnough(a: RawFix, b: RawFix): boolean {
  const dt = b.t - a.t;
  const d = haversine(a.lat, a.lon, b.lat, b.lon);
  return d <= (Math.max(a.speed, b.speed) * 1.5 + 5) * dt + 15;
}

/**
 * Two samples either side of a gap (tunnel, lost lock): reachable at ground
 * speed, with a believable change in height?
 */
function reachable(a: RawFix, b: RawFix): boolean {
  const dt = Math.max(0.1, b.t - a.t);
  const d = haversine(a.lat, a.lon, b.lat, b.lon);
  const vmax = Math.max(45, Math.max(a.speed, b.speed) * 1.3);
  // Fastest you could have gone in between: speed up from one end's speed and
  // slow down to the other's at a brisk 4 m/s², no faster than vmax. Walking
  // at both ends of a 10 s gap rules out being half a kilometre away.
  const peak = Math.min(vmax, (a.speed + b.speed + MAX_ACCEL * dt) / 2);
  if (d > peak * dt + 50) return false;
  return Math.abs(b.alt - a.alt) <= 30 + 2 * dt;
}

/**
 * A few imprecise samples on their own, typically just after the receiver
 * regains a signal: often a confident-looking position somewhere else.
 */
function weak(run: RawFix[]): boolean {
  if (run[run.length - 1].t - run[0].t >= 2) return false;
  const dops = run.map((f) => f.dop).sort((x, y) => x - y);
  return dops[dops.length >> 1] > 5;
}

/**
 * Keeps only positions we can trust. GoPro receivers report "fixes" that are
 * kilometres off (or in another country) when the sky view is poor, so:
 *
 * 1. require a 3D fix with good DOP and a believable altitude and speed;
 * 2. split what is left into runs that move plausibly from sample to sample;
 * 3. starting from the longest run, chain on the neighbouring runs that can be
 *    reached from it, discarding the ones that can't.
 *
 * Starting from the longest run (not the first sample) means one bad sample
 * at the start can no longer pull the whole track to the wrong place.
 */
export function cleanFixes(fixes: RawFix[]): RawFix[] {
  const ok = fixes
    .filter(
      (f) =>
        f.fix >= MIN_FIX &&
        f.dop > 0 &&
        f.dop <= MAX_DOP &&
        Number.isFinite(f.lat) &&
        Number.isFinite(f.lon) &&
        Number.isFinite(f.alt) &&
        Math.abs(f.lat) <= 90 &&
        Math.abs(f.lon) <= 180 &&
        !(Math.abs(f.lat) < 1e-4 && Math.abs(f.lon) < 1e-4) &&
        f.alt >= minAltitude(f.lat, f.lon) &&
        f.alt <= 15000 &&
        // Airliner speeds only make sense at altitude.
        !(f.speed > 95 && f.alt < 1500),
    )
    .sort((a, b) => a.t - b.t);

  let runs: RawFix[][] = [];
  for (const f of ok) {
    const run = runs[runs.length - 1];
    const prev = run?.[run.length - 1];
    if (prev && f.t <= prev.t) continue;
    if (prev && f.t - prev.t <= 3 && closeEnough(prev, f)) run.push(f);
    else runs.push([f]);
  }
  if (!runs.length) return [];
  // Drop short imprecise bursts, unless that's all there is.
  if (runs.some((r) => !weak(r))) runs = runs.filter((r) => !weak(r));

  let main = 0;
  for (let i = 1; i < runs.length; i++) if (runs[i].length > runs[main].length) main = i;
  const keep = new Set<number>([main]);
  // Tiny runs may be accepted, but only runs with some substance become the
  // new reference point, so a lucky outlier can't drag the chain away.
  const anchorable = (r: RawFix[]) => r.length >= 10;

  let anchor = runs[main][runs[main].length - 1];
  for (let i = main + 1; i < runs.length; i++) {
    if (!reachable(anchor, runs[i][0])) continue;
    keep.add(i);
    if (anchorable(runs[i])) anchor = runs[i][runs[i].length - 1];
  }
  anchor = runs[main][0];
  for (let i = main - 1; i >= 0; i--) {
    const r = runs[i];
    if (!reachable(r[r.length - 1], anchor)) continue;
    keep.add(i);
    if (anchorable(r)) anchor = r[0];
  }

  dropExcursions(runs, keep);

  const out: RawFix[] = [];
  runs.forEach((r, i) => keep.has(i) && out.push(...r));
  return out;
}

function medianSpeed(r: RawFix[]): number {
  const v = r.map((f) => f.speed).sort((a, b) => a - b);
  return v[v.length >> 1] ?? 0;
}

/**
 * A brief stretch (one or a few short runs) that sits far away from the runs
 * either side of it, when those two agree with each other, is a glitch: going
 * there and back in the time available would need far more speed than you
 * were moving at on either side.
 */
function dropExcursions(runs: RawFix[][], keep: Set<number>) {
  const dist = (a: RawFix, b: RawFix) => haversine(a.lat, a.lon, b.lat, b.lon);
  for (let changed = true; changed; ) {
    changed = false;
    const kept = [...keep].sort((a, b) => a - b);
    search: for (let k1 = 1; k1 < kept.length - 1; k1++) {
      for (let k2 = k1; k2 < Math.min(kept.length - 1, k1 + 4); k2++) {
        const first = runs[kept[k1]];
        const last = runs[kept[k2]];
        if (last[last.length - 1].t - first[0].t >= 15) break;
        const pr = runs[kept[k1 - 1]];
        const nr = runs[kept[k2 + 1]];
        const p = pr[pr.length - 1];
        const n = nr[0];
        const span = n.t - p.t;
        if (span <= 0) continue;
        let detour = dist(p, first[0]);
        for (let k = k1; k <= k2; k++) {
          const r = runs[kept[k]];
          detour += dist(r[0], r[r.length - 1]);
          if (k < k2) detour += dist(r[r.length - 1], runs[kept[k + 1]][0]);
        }
        detour += dist(last[last.length - 1], n);
        const extra = (detour - dist(p, n)) / span;
        // Typical speed either side (single samples at a run's edge are often junk).
        const pace = Math.max(medianSpeed(pr.slice(-50)), medianSpeed(nr.slice(0, 50)));
        if (extra > pace * 2 + 3) {
          for (let k = k1; k <= k2; k++) keep.delete(kept[k]);
          changed = true;
          break search;
        }
      }
    }
  }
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
