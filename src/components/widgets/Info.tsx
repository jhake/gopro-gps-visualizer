import type { Sample } from '../../lib/sample';
import { fmtClock, fmtCoord, fmtDate, fmtDistance, fmtOffset, fmtTime, zoneCity, type UnitSet } from '../../lib/units';

/** Wall-clock time of the frame, in the zone the user picked (by default where it was filmed). */
export function Clock({ ms, zone, camera }: { ms: number; zone?: string; camera?: boolean }) {
  if (!Number.isFinite(ms)) return null;
  return (
    <div className="w-clock">
      <div className="w-clock__time">{fmtClock(ms, zone)}</div>
      <div className="w-label">
        {fmtDate(ms, zone)} · {zone === 'UTC' ? 'UTC' : `${zoneCity(zone)} ${fmtOffset(ms, zone)}`}
        {camera && ' · camera clock'}
      </div>
    </div>
  );
}

export function Coords({ s }: { s: Sample | null }) {
  if (!s) return null;
  return (
    <div className={`w-coords${s.live ? '' : ' is-stale'}`}>
      <span>{fmtCoord(s.lat, 'N', 'S')}</span>
      <span>{fmtCoord(s.lon, 'E', 'W')}</span>
      <span className="dim">{s.live ? `DOP ${s.dop.toFixed(1)}` : 'NO FIX'}</span>
    </div>
  );
}

export function Distance({ s, u, t }: { s: Sample | null; u: UnitSet; t: number }) {
  const [v, unit] = fmtDistance(s?.dist ?? 0, u);
  return (
    <div className="w-distance">
      <div className="w-stat">
        <div className="w-label">Distance</div>
        <div className="w-value">
          {v}
          <span className="w-unit">{unit}</span>
        </div>
      </div>
      <div className="w-stat">
        <div className="w-label">Elapsed</div>
        <div className="w-value w-value--mono">{fmtTime(t, false)}</div>
      </div>
    </div>
  );
}
