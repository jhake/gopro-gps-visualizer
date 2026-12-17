export type UnitSystem = 'metric' | 'imperial';

export interface UnitSet {
  speed: { label: string; factor: number };
  alt: { label: string; factor: number };
  dist: { label: string; factor: number; small: string; smallFactor: number; threshold: number };
  vspeed: { label: string; factor: number };
}

export const UNITS: Record<UnitSystem, UnitSet> = {
  metric: {
    speed: { label: 'km/h', factor: 3.6 },
    alt: { label: 'm', factor: 1 },
    dist: { label: 'km', factor: 0.001, small: 'm', smallFactor: 1, threshold: 1000 },
    vspeed: { label: 'm/s', factor: 1 },
  },
  imperial: {
    speed: { label: 'mph', factor: 2.236936 },
    alt: { label: 'ft', factor: 3.28084 },
    dist: { label: 'mi', factor: 0.000621371, small: 'ft', smallFactor: 3.28084, threshold: 1609.344 * 0.2 },
    vspeed: { label: 'ft/min', factor: 196.8504 },
  },
};

export function fmtDistance(m: number, u: UnitSet): [string, string] {
  if (!Number.isFinite(m)) return ['—', u.dist.label];
  if (m < u.dist.threshold) return [Math.round(m * u.dist.smallFactor).toString(), u.dist.small];
  const v = m * u.dist.factor;
  return [v.toFixed(v < 10 ? 2 : v < 100 ? 1 : 0), u.dist.label];
}

export function fmtNum(v: number, digits = 0): string {
  if (!Number.isFinite(v)) return '—';
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 83.25 -> "01:23.2" (or "1:01:23" when long). */
export function fmtTime(s: number, frac = true): string {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = frac ? sec.toFixed(1).padStart(4, '0') : Math.floor(sec).toString().padStart(2, '0');
  const mm = m.toString().padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export function fmtDuration(s: number): string {
  if (!Number.isFinite(s)) return '—';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = Math.floor(s % 60);
  if (h) return `${h}h ${m.toString().padStart(2, '0')}m`;
  if (m) return `${m}m ${sec.toString().padStart(2, '0')}s`;
  return `${sec}s`;
}

export function fmtClock(ms: number, utc: boolean): string {
  if (!Number.isFinite(ms)) return '--:--:--';
  const d = new Date(ms);
  const p = (n: number) => n.toString().padStart(2, '0');
  return utc
    ? `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
    : `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

export function fmtDate(ms: number, utc: boolean): string {
  if (!Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: utc ? 'UTC' : undefined,
  });
}

export function fmtCoord(v: number, pos: string, neg: string): string {
  if (!Number.isFinite(v)) return '—';
  return `${Math.abs(v).toFixed(5)}°${v >= 0 ? pos : neg}`;
}

const DIRS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compassPoint = (deg: number) => DIRS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];

export function fmtBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}
