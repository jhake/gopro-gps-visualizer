import { describe, expect, it } from 'vitest';
import { smoothTrack } from '../src/telemetry/smooth';

const LAT0 = 35.15;
const LON0 = 129.12;
const KY = 111195;
const KX = Math.cos((LAT0 * Math.PI) / 180) * KY;

/** Deterministic noise so the test never flakes. */
function rng(seed: number) {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296 - 0.5;
  };
}

/** Builds a 10 Hz track from a truth function (metres east, north) plus noise. */
function track(seconds: number, truth: (t: number) => [number, number, number], noise: number, seed = 1) {
  const r = rng(seed);
  const t: number[] = [];
  const lat: number[] = [];
  const lon: number[] = [];
  const speed: number[] = [];
  const dop: number[] = [];
  const tx: number[] = [];
  const ty: number[] = [];
  // Correlated wander, like multipath: a slow random walk plus white noise.
  let wx = 0;
  let wy = 0;
  for (let i = 0; i <= seconds * 10; i++) {
    const ti = i / 10;
    const [x, y, v] = truth(ti);
    wx = wx * 0.97 + r() * noise * 0.5;
    wy = wy * 0.97 + r() * noise * 0.5;
    t.push(ti);
    tx.push(x);
    ty.push(y);
    lat.push(LAT0 + (y + wy + r() * noise) / KY);
    lon.push(LON0 + (x + wx + r() * noise) / KX);
    speed.push(v);
    dop.push(2);
  }
  return { t, lat, lon, speed, dop, tx, ty };
}

const err = (lat: ArrayLike<number>, lon: ArrayLike<number>, tx: number[], ty: number[]) => {
  let sum = 0;
  for (let i = 0; i < tx.length; i++) sum += Math.hypot((lon[i] - LON0) * KX - tx[i], (lat[i] - LAT0) * KY - ty[i]);
  return sum / tx.length;
};

describe('smoothTrack', () => {
  it('reduces noise on a drive', () => {
    const d = track(120, (t) => [t * 15, Math.sin(t / 10) * 40, 15], 6);
    const s = smoothTrack(d.t, d.lat, d.lon, d.speed, d.dop);
    expect(err(s.lat, s.lon, d.tx, d.ty)).toBeLessThan(err(d.lat, d.lon, d.tx, d.ty) * 0.75);
  });

  it('pins the position while standing still', () => {
    const d = track(60, () => [0, 0, 0], 6, 7);
    const s = smoothTrack(d.t, d.lat, d.lon, d.speed, d.dop);
    let spread = 0;
    for (let i = 0; i < d.t.length; i++) spread = Math.max(spread, Math.hypot((s.lon[i] - s.lon[0]) * KX, (s.lat[i] - s.lat[0]) * KY));
    expect(spread).toBeLessThan(4);
  });

  it('ignores a multipath spike', () => {
    const d = track(30, (t) => [t * 10, 0, 10], 1, 3);
    for (let i = 150; i < 153; i++) d.lat[i] += 80 / KY; // 80 m north for 0.3 s
    const s = smoothTrack(d.t, d.lat, d.lon, d.speed, d.dop);
    expect(s.rejected).toBeGreaterThanOrEqual(3);
    for (let i = 145; i < 160; i++) expect(Math.abs((s.lat[i] - LAT0) * KY)).toBeLessThan(5);
  });

  it('keeps a walking there-and-back instead of turning it into a loop', () => {
    // Walk 30 m east, turn round, walk back.
    const d = track(50, (t) => (t < 25 ? [t * 1.2, 0, 1.2] : [30 - (t - 25) * 1.2, 0, 1.2]), 3, 5);
    const s = smoothTrack(d.t, d.lat, d.lon, d.speed, d.dop);
    let far = 0;
    let wide = 0;
    for (let i = 0; i < d.t.length; i++) {
      far = Math.max(far, (s.lon[i] - LON0) * KX);
      wide = Math.max(wide, Math.abs((s.lat[i] - LAT0) * KY));
    }
    expect(far).toBeGreaterThan(24);
    expect(wide).toBeLessThan(6);
  });

  it('follows a real jump that lasts', () => {
    // Not a spike: the receiver corrects itself by 60 m and stays there.
    const d = track(40, (t) => [t * 10, 0, 10], 1, 9);
    for (let i = 200; i < d.t.length; i++) d.lat[i] += 60 / KY;
    const s = smoothTrack(d.t, d.lat, d.lon, d.speed, d.dop);
    expect((s.lat[d.t.length - 1] - LAT0) * KY).toBeGreaterThan(55);
  });
});
