import { angleDiff } from '../telemetry/geo';
import type { Telemetry } from '../telemetry/types';

/** GPS gaps up to this long are bridged by gliding between the fixes on either side. */
export const BRIDGE_GAP = 60;

export interface Sample {
  /** False before the first or after the last fix, or across a gap. */
  live: boolean;
  /** Length of the GPS gap we're in, seconds (0 when live; Infinity before the first / after the last fix). */
  gap: number;
  idx: number;
  lat: number;
  lon: number;
  alt: number;
  speed: number;
  heading: number;
  grade: number;
  vspeed: number;
  gLat: number;
  gLong: number;
  dist: number;
  pathFrac: number;
  utc: number;
  dop: number;
}

export interface ImuSample {
  gTotal: number;
  roll: number;
  pitch: number;
}

const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** Index of the last element <= x (or -1). */
export function bisect(arr: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  if (hi < 0 || x < arr[0]) return -1;
  if (x >= arr[hi]) return hi;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (arr[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function sampleAt(tel: Telemetry | null, t: number): Sample | null {
  const g = tel?.gps;
  const d = tel?.derived;
  if (!g || !d) return null;
  const n = g.t.length;
  let i = bisect(g.t, t);
  let f = 0;
  let live = true;
  let gap = 0;
  if (i < 0) {
    i = 0;
    live = t > g.t[0] - 1.5;
    if (!live) gap = Infinity;
  } else if (i >= n - 1) {
    i = n - 1;
    live = t < g.t[n - 1] + 1.5;
    if (!live) gap = Infinity;
  } else {
    const span = g.t[i + 1] - g.t[i];
    f = span > 0 ? (t - g.t[i]) / span : 0;
    if (span > 3) {
      live = false;
      gap = span;
    }
  }
  const j = Math.min(n - 1, i + 1);
  const L = (a: ArrayLike<number>) => lerp(a[i], a[j], f);
  return {
    live,
    gap,
    idx: i,
    lat: L(g.lat),
    lon: L(g.lon),
    alt: L(d.altSmooth),
    speed: L(d.speedSmooth),
    heading: (d.heading[i] + angleDiff(d.heading[i], d.heading[j]) * f + 360) % 360,
    grade: L(d.grade),
    vspeed: L(d.vspeed),
    gLat: L(d.gLat),
    gLong: L(d.gLong),
    dist: L(d.dist),
    pathFrac: L(d.pathFrac),
    utc: Number.isFinite(g.utc[i]) ? L(g.utc) + (f === 0 ? (t - g.t[i]) * 1000 : 0) : NaN,
    dop: g.dop[i],
  };
}

export function imuAt(tel: Telemetry | null, t: number): ImuSample | null {
  const m = tel?.imu;
  if (!m || !m.t.length) return null;
  const b = Math.max(0, Math.min(m.t.length - 1, Math.round(t * 25 - 0.5)));
  return { gTotal: m.gTotal[b], roll: m.roll[b], pitch: m.pitch[b] };
}
