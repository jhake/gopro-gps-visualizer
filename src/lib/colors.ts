/** Colour ramps for track colouring. Stops are [position 0..1, colour]. */
export const SPEED_RAMP: [number, string][] = [
  [0, '#3D5AFE'],
  [0.25, '#22C7F0'],
  [0.5, '#D4FF3A'],
  [0.75, '#FFC21A'],
  [1, '#FF3B3B'],
];

export const ELEV_RAMP: [number, string][] = [
  [0, '#4B2BB8'],
  [0.35, '#2A8FBF'],
  [0.65, '#3CCB7F'],
  [1, '#F4F06B'],
];

export const GRADE_RAMP: [number, string][] = [
  [0, '#3D5AFE'],
  [0.4, '#8FA3B8'],
  [0.5, '#C8CDD2'],
  [0.6, '#FFC21A'],
  [1, '#FF3B3B'],
];

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rampColor(ramp: [number, string][], x: number): string {
  const v = Math.max(0, Math.min(1, x));
  for (let i = 1; i < ramp.length; i++) {
    if (v <= ramp[i][0]) {
      const [p0, c0] = ramp[i - 1];
      const [p1, c1] = ramp[i];
      const f = (v - p0) / (p1 - p0 || 1);
      const a = hexToRgb(c0);
      const b = hexToRgb(c1);
      const c = a.map((x, k) => Math.round(x + (b[k] - x) * f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return ramp[ramp.length - 1][1];
}

export function rampCss(ramp: [number, string][]): string {
  return `linear-gradient(90deg, ${ramp.map(([p, c]) => `${c} ${p * 100}%`).join(', ')})`;
}
