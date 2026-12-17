const R = 6371008.8;
const toRad = Math.PI / 180;

export function haversine(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Local east/north offset in metres from point 1 to point 2 (small distances). */
export function enu(lat1: number, lon1: number, lat2: number, lon2: number): [number, number] {
  const x = (lon2 - lon1) * toRad * R * Math.cos(((lat1 + lat2) / 2) * toRad);
  const y = (lat2 - lat1) * toRad * R;
  return [x, y];
}

export function mercatorY(lat: number): number {
  const s = Math.sin(lat * toRad);
  return 0.5 - (0.25 * Math.log((1 + s) / (1 - s))) / Math.PI;
}

export function mercatorX(lon: number): number {
  return (lon + 180) / 360;
}

/** Shortest signed difference b - a in degrees, in (-180, 180]. */
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

export interface Geoid {
  /** Geoid height above the WGS84 ellipsoid, metres. */
  at(lat: number, lon: number): number;
}

/** 1° EGM96 grid: Int16 centimetres, rows lat 90..-90, cols lon -180..180. */
export function geoidFromGrid(buf: ArrayBuffer): Geoid {
  const g = new Int16Array(buf);
  const rows = 181;
  const cols = 361;
  if (g.length !== rows * cols) throw new Error('Unexpected geoid grid size');
  return {
    at(lat, lon) {
      const fr = Math.min(180, Math.max(0, 90 - lat));
      let ln = lon;
      while (ln < -180) ln += 360;
      while (ln > 180) ln -= 360;
      const fc = ln + 180;
      const r0 = Math.floor(fr);
      const c0 = Math.floor(fc);
      const r1 = Math.min(r0 + 1, rows - 1);
      const c1 = Math.min(c0 + 1, cols - 1);
      const dr = fr - r0;
      const dc = fc - c0;
      const v = (r: number, c: number) => g[r * cols + c] / 100;
      return (
        v(r0, c0) * (1 - dr) * (1 - dc) + v(r0, c1) * (1 - dr) * dc + v(r1, c0) * dr * (1 - dc) + v(r1, c1) * dr * dc
      );
    },
  };
}
