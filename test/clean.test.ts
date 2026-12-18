import { describe, expect, test } from 'vitest';
import { cleanFixes, type RawFix } from '../src/telemetry/process';

/** A drive north at 15 m/s from Haeundae, 10 Hz, 3D fixes. */
function drive(t0: number, t1: number, extra: Partial<RawFix> = {}): RawFix[] {
  const out: RawFix[] = [];
  for (let t = t0; t <= t1 + 1e-9; t += 0.1) {
    out.push({ t, lat: 35.1587 + (t * 15) / 111_000, lon: 129.1604, alt: 20, speed: 15, utc: t * 1000, fix: 3, dop: 1.5, msl: true, ...extra });
  }
  return out;
}

describe('cleanFixes', () => {
  test('keeps a clean track', () => {
    expect(cleanFixes(drive(0, 60)).length).toBe(601);
  });

  test('a bad first fix does not drag the track away', () => {
    // One sample 500 km away at the start (seen on a HERO13 at cold start).
    const bad: RawFix = { t: 0, lat: 39.86, lon: 129.8, alt: 20, speed: 150, utc: 0, fix: 3, dop: 2.9, msl: true };
    const out = cleanFixes([bad, ...drive(1, 60)]);
    expect(out.length).toBe(591);
    expect(out.every((f) => f.lat < 36)).toBe(true);
  });

  test('drops 2D fixes and no-fix rows', () => {
    const out = cleanFixes([...drive(0, 10), ...drive(10.1, 20, { fix: 2 }), ...drive(20.1, 30, { fix: 0, dop: 99.99 })]);
    expect(out.length).toBe(101);
  });

  test('drops runs with impossible altitude or position after a gap', () => {
    const lost = drive(70, 80).map((f) => ({ ...f, alt: -1040 }));
    const sea = drive(90, 95).map((f) => ({ ...f, lat: f.lat - 0.17, lon: f.lon + 0.03 }));
    const back = drive(100, 160);
    const out = cleanFixes([...drive(0, 60), ...lost, ...sea, ...back]);
    expect(out.some((f) => f.alt < -500)).toBe(false);
    expect(out.some((f) => f.t >= 90 && f.t <= 95)).toBe(false);
    expect(out.some((f) => f.t >= 100)).toBe(true);
  });

  test('bridges a tunnel at road speed', () => {
    const out = cleanFixes([...drive(0, 30), ...drive(90, 120)]);
    expect(out.length).toBe(602);
  });

  test('drops a brief out-and-back glitch while walking (HERO13 at Busan Station)', () => {
    const walk = (t0: number, t1: number): RawFix[] => {
      const out: RawFix[] = [];
      for (let t = t0; t <= t1 + 1e-9; t += 0.1) {
        out.push({ t, lat: 35.1154 + (t % 20) * 0.000004, lon: 129.0405, alt: 10, speed: 0.6, utc: t * 1000, fix: 3, dop: 1.9, msl: true });
      }
      return out;
    };
    // 30 s after losing the signal, 4 s of confident-looking fixes 1.3 km away
    // at "21 m/s", then back at the station, still walking.
    const away = drive(271, 275).map((f) => ({ ...f, lat: 35.1196, lon: 129.0545, speed: 21, dop: 6.3, alt: -55 }));
    const out = cleanFixes([...walk(0, 240), ...away, ...walk(369, 400)]);
    expect(out.some((f) => f.lon > 129.05)).toBe(false);
    expect(out.some((f) => f.t >= 369)).toBe(true);
  });

  test('keeps a real stop on a drive', () => {
    // Drive, pull over for a few seconds after a dropout, drive on: all real.
    const stop = drive(70, 73).map((f) => ({ ...f, lat: 35.1587 + (70 * 15) / 111_000, speed: 0 }));
    const out = cleanFixes([...drive(0, 60), ...stop, ...drive(80, 120)]);
    expect(out.some((f) => f.t >= 70 && f.t <= 73)).toBe(true);
  });
});
