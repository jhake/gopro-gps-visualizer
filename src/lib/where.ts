import { useEffect, useState } from 'react';
import { BRIDGE_GAP, bisect, sampleAt, type Sample } from './sample';
import { usePlayback } from '../state/playback';
import { useApp, useTelemetry, type LoadedFile, type TimeZoneMode } from '../state/store';
import type { Telemetry } from '../telemetry/types';

/**
 * Where the camera is at a moment of a clip, and how sure we are:
 * - `live`: a good GPS fix right now;
 * - `gap`: no fix right now; position from the nearest fix in this clip;
 * - `neighbour`: this clip has no usable GPS; position from the nearest
 *   moment of another loaded clip (a dashcam trip is many clips);
 * - `none`: nothing to go on.
 */
export interface Where {
  kind: 'live' | 'gap' | 'neighbour' | 'none';
  lat: number;
  lon: number;
  /** Seconds between now and the fix the position comes from (signed: negative = fix is later). */
  age: number;
  /** For `neighbour`: the clip it came from. */
  from?: string;
  /** For `gap`: a short gap, position glides between the fixes either side. */
  bridged?: boolean;
  sample: Sample | null;
}

export function clipTime(tel: Telemetry | null, t: number): number {
  return tel && Number.isFinite(tel.clock.start) ? tel.clock.start + t * 1000 : NaN;
}

export function whereAt(tel: Telemetry | null, t: number, files: LoadedFile[], activeId: string | null): Where {
  const none: Where = { kind: 'none', lat: NaN, lon: NaN, age: 0, sample: null };
  if (!tel) return none;
  const s = sampleAt(tel, t);
  const g = tel.gps;
  if (s && g) {
    if (s.live) return { kind: 'live', lat: s.lat, lon: s.lon, age: 0, sample: s };
    const i = bisect(g.t, t);
    if (s.gap <= BRIDGE_GAP) {
      // Short dropout (tunnel, underpass, tall buildings): glide between the fixes.
      const toPrev = t - g.t[Math.max(0, i)];
      const toNext = g.t[Math.min(g.t.length - 1, i + 1)] - t;
      return { kind: 'gap', lat: s.lat, lon: s.lon, age: toPrev <= toNext ? toPrev : -toNext, sample: s, bridged: true };
    }
    // Long gap: nearest real fix; gliding across minutes would be made up.
    const before = i >= 0 ? i : -1;
    const after = Math.min(g.t.length - 1, i + 1);
    const useBefore = before >= 0 && (t - g.t[before] <= g.t[after] - t || after === before);
    const k = useBefore ? before : after;
    return { kind: 'gap', lat: g.lat[k], lon: g.lon[k], age: t - g.t[k], sample: s };
  }
  const now = clipTime(tel, t);
  if (!Number.isFinite(now)) return none;
  let best: Where | null = null;
  for (const f of files) {
    const o = f.telemetry;
    if (f.id === activeId || !o?.gps || o.clock.source !== 'gps') continue;
    const og = o.gps;
    const n = og.t.length;
    const startMs = o.clock.start + og.t[0] * 1000;
    const endMs = o.clock.start + og.t[n - 1] * 1000;
    const k = now <= startMs ? 0 : now >= endMs ? n - 1 : bisect(og.t, (now - o.clock.start) / 1000);
    const age = (now - (o.clock.start + og.t[k] * 1000)) / 1000;
    if (!best || Math.abs(age) < Math.abs(best.age)) best = { kind: 'neighbour', lat: og.lat[k], lon: og.lon[k], age, from: f.file.name, sample: null };
  }
  // A neighbour more than half a day away says little about where this was.
  return best && Math.abs(best.age) < 12 * 3600 ? best : none;
}

// --- Time zones --------------------------------------------------------------

type Lookup = (lat: number, lon: number) => string;
let lookup: Lookup | null = null;
let loading: Promise<void> | null = null;
const zoneListeners = new Set<() => void>();

function loadLookup() {
  loading ??= import('@photostructure/tz-lookup')
    .then((m) => {
      const mod = m as unknown as { default?: Lookup };
      lookup = mod.default ?? (m as unknown as Lookup);
      zoneListeners.forEach((l) => l());
    })
    .catch(() => {});
}

export function zoneAt(lat: number, lon: number): string | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return undefined;
  if (!lookup) {
    loadLookup();
    return undefined;
  }
  try {
    return lookup(lat, lon);
  } catch {
    return undefined;
  }
}

/**
 * IANA zone to show times in. "place" uses the footage's location (falling
 * back to the receiver's last known position, then this device).
 */
export function useZone(mode: TimeZoneMode, where: Where, tel: Telemetry | null): string | undefined {
  const [, bump] = useState(0);
  useEffect(() => {
    const l = () => bump((n) => n + 1);
    zoneListeners.add(l);
    return () => void zoneListeners.delete(l);
  }, []);
  if (mode === 'utc') return 'UTC';
  if (mode === 'device') return undefined;
  if (where.kind !== 'none') return zoneAt(where.lat, where.lon);
  const lk = tel?.gpsStats.lastKnown;
  return lk ? zoneAt(lk[0], lk[1]) : undefined;
}

/** Re-renders the caller once the time-zone table has loaded. */
export function useZoneTable() {
  const [, bump] = useState(0);
  useEffect(() => {
    loadLookup();
    const l = () => bump((n) => n + 1);
    zoneListeners.add(l);
    return () => void zoneListeners.delete(l);
  }, []);
}

/** Zone for a whole clip (its first fix, else the receiver's last known position). */
export function clipZone(tel: Telemetry | null, mode: TimeZoneMode): string | undefined {
  if (mode === 'utc') return 'UTC';
  if (mode === 'device' || !tel) return undefined;
  if (tel.gps) return zoneAt(tel.gps.lat[0], tel.gps.lon[0]);
  const lk = tel.gpsStats.lastKnown;
  return lk ? zoneAt(lk[0], lk[1]) : undefined;
}

export function fmtAge(seconds: number): string {
  const s = Math.abs(seconds);
  const v = s < 90 ? `${Math.round(s)} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`;
  return seconds >= 0 ? `${v} earlier` : `${v} later`;
}

// --- One hook for "where and when is the current frame" -----------------------

export function useWhereNow() {
  const tel = useTelemetry();
  const t = usePlayback((s) => s.t);
  const files = useApp((s) => s.files);
  const activeId = useApp((s) => s.activeId);
  const mode = useApp((s) => s.timeZone);
  const where = whereAt(tel, t, files, activeId);
  const zone = useZone(mode, where, tel);
  return { tel, t, where, zone, ms: clipTime(tel, t) };
}
