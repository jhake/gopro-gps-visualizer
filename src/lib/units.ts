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

const fmtCache = new Map<string, Intl.DateTimeFormat>();
function formatter(key: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  let f = fmtCache.get(key);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-GB', opts);
    } catch {
      // Unknown zone name: fall back to this device's zone.
      f = new Intl.DateTimeFormat('en-GB', { ...opts, timeZone: undefined });
    }
    fmtCache.set(key, f);
  }
  return f;
}

/** `zone` is an IANA name, "UTC", or undefined for this device's zone. */
export function fmtClock(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '--:--:--';
  return formatter(`c|${zone}`, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZone: zone }).format(ms);
}

export function fmtDate(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '';
  return formatter(`d|${zone}`, { day: '2-digit', month: 'short', year: 'numeric', timeZone: zone }).format(ms);
}

/** "14 Dec" */
export function fmtDayMonth(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '';
  return formatter(`m|${zone}`, { day: 'numeric', month: 'short', timeZone: zone }).format(ms);
}

/** "Sat 14 Dec 2026" */
export function fmtLongDate(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '';
  return formatter(`l|${zone}`, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: zone }).format(ms);
}

/** "2026-12-14" for the dashcam stamp. */
export function fmtIsoDate(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '----------';
  const parts = formatter(`i|${zone}`, { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: zone }).formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** UTC offset of a zone at an instant, e.g. "UTC+9" or "UTC−3:30". */
export function fmtOffset(ms: number, zone?: string): string {
  if (!Number.isFinite(ms)) return '';
  const name =
    formatter(`o|${zone}`, { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(ms)
      .find((p) => p.type === 'timeZoneName')?.value ?? '';
  const m = /GMT([+-−])(\d{2}):(\d{2})/.exec(name);
  if (!m) return 'UTC';
  const h = Number(m[2]);
  const min = m[3] === '00' ? '' : `:${m[3]}`;
  return `UTC${m[1] === '+' ? '+' : '−'}${h}${min}`;
}

/** Short city label for an IANA zone: "Asia/Seoul" → "Seoul". */
export function zoneCity(zone?: string): string {
  if (!zone) return 'This device';
  if (zone === 'UTC') return 'UTC';
  return zone.split('/').pop()!.replace(/_/g, ' ');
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
