import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { splitPayloads } from '../src/telemetry/gpmf';
import { geoidFromGrid } from '../src/telemetry/geo';
import { buildTelemetry } from '../src/telemetry/process';

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}.raw`, import.meta.url)));
const grid = readFileSync(new URL('../public/egm96-1deg.bin', import.meta.url));
const geoid = geoidFromGrid(grid.buffer.slice(grid.byteOffset, grid.byteOffset + grid.byteLength));

function build(name: string) {
  const payloads = splitPayloads(fixture(name)).map((bytes, i) => ({ time: i, duration: 1, bytes }));
  return buildTelemetry(payloads, { duration: payloads.length, geoid });
}

describe('GPMF telemetry', () => {
  test('HERO5: GPS5 with ellipsoid altitude is geoid-corrected', () => {
    const t = build('hero5');
    expect(t.gps).not.toBeNull();
    expect(t.notes).toContain('GPS5');
    expect(t.notes).toContain('geoid-corrected');
    expect(t.gps!.lat[0]).toBeCloseTo(33.1265, 3);
    expect(t.gps!.lon[0]).toBeCloseTo(-117.3274, 3);
    // Carlsbad, CA beach: ellipsoid height ~-20 m, geoid ~-35 m => ~15 m MSL.
    expect(t.gps!.alt[0]).toBeGreaterThan(5);
    expect(t.gps!.alt[0]).toBeLessThan(25);
    expect(t.summary.startUtc).toBe(Date.UTC(2017, 3, 17, 17, 31, 3));
  });

  test('HERO7: names device, finds GPS and IMU', () => {
    const t = build('hero7');
    expect(t.device).toBe('Hero7 Black');
    expect(t.gps!.t.length).toBeGreaterThan(250);
    expect(t.imu).not.toBeNull();
    expect(t.summary.distance).toBeGreaterThan(5);
    expect(t.summary.bounds).not.toBeNull();
    // Times are monotonic
    for (let i = 1; i < t.gps!.t.length; i++) expect(t.gps!.t[i]).toBeGreaterThan(t.gps!.t[i - 1]);
  });

  test('HERO11: prefers GPS9 with per-sample UTC and MSL altitude', () => {
    const t = build('hero11');
    expect(t.device).toBe('HERO11 Black');
    expect(t.notes[0]).toBe('GPS9');
    expect(t.notes).not.toContain('geoid-corrected');
    expect(t.gps!.alt[0]).toBeCloseTo(34.098, 2);
    expect(new Date(t.summary.startUtc).toISOString()).toBe('2022-09-20T13:29:36.899Z');
    // GRAV-based tilt is near level for this clip.
    const roll = t.imu!.roll.filter(Number.isFinite);
    expect(Math.abs(roll[0])).toBeLessThan(10);
  });

  test('derived series are finite and same length', () => {
    for (const name of ['hero5', 'hero6', 'hero7', 'hero11', 'Fusion', 'karma']) {
      const t = build(name);
      if (!t.gps || !t.derived) continue;
      const n = t.gps.t.length;
      for (const [k, arr] of Object.entries(t.derived)) {
        expect(arr.length, `${name}.${k}`).toBe(n);
        for (const v of arr) expect(Number.isFinite(v), `${name}.${k}`).toBe(true);
      }
      expect(t.derived.pathFrac[n - 1]).toBeCloseTo(1, 5);
    }
  });
});
