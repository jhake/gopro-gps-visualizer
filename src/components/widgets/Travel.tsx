import { placeLine, usePlace, type Place } from '../../lib/places';
import { fmtCoord, fmtIsoDate, fmtClock, fmtOffset, compassPoint, type UnitSet } from '../../lib/units';
import { fmtAge, type Where } from '../../lib/where';
import type { Telemetry } from '../../telemetry/types';

export function gpsStatus(where: Where, tel: Telemetry | null): { label: string; tone: 'ok' | 'warn' | 'off' } {
  if (where.kind === 'live') return { label: 'GPS', tone: 'ok' };
  if (where.kind === 'gap' && where.bridged) return { label: 'GPS dropped out briefly · position estimated between fixes', tone: 'warn' };
  if (where.kind === 'gap') return { label: where.age >= 0 ? `No fix · last ${fmtAge(where.age)}` : `No fix yet · first fix ${fmtAge(where.age)}`, tone: 'warn' };
  if (where.kind === 'neighbour') return { label: `No GPS in clip · from ${where.from}, ${fmtAge(where.age)}`, tone: 'warn' };
  if (tel && tel.gpsStats.samples > 0) return { label: 'No GPS fix in this clip', tone: 'off' };
  return { label: 'No GPS', tone: 'off' };
}

/** Place name block for the video overlay. */
export function PlaceCard({ where, enabled }: { where: Where; enabled: boolean }) {
  const has = where.kind !== 'none';
  const { place, loading } = usePlace(has ? where.lat : undefined, has ? where.lon : undefined, enabled);
  if (!has) return null;
  const title = place ? place.landmark || place.area || place.district || place.city : '';
  const sub = place ? placeLine({ ...place, landmark: '', area: title === place.area ? '' : place.area }, 2) : '';
  return (
    <div className={`w-place${where.kind === 'live' ? '' : ' is-approx'}`}>
      {where.kind !== 'live' && <div className="w-place__flag">approx.</div>}
      <div className="w-place__title">{title || (loading && enabled ? '…' : fmtLatLon(where.lat, where.lon))}</div>
      {sub && <div className="w-place__sub">{sub}</div>}
      {place?.road && <div className="w-place__road">{place.road}</div>}
    </div>
  );
}

export function fmtLatLon(lat: number, lon: number): string {
  return `${fmtCoord(lat, 'N', 'S')} ${fmtCoord(lon, 'E', 'W')}`;
}

/**
 * Dashcam-style burned-in line: date, time, zone, position, speed, place.
 * Monospace so it doesn't jitter as digits change.
 */
export function Stamp({ where, ms, zone, u, place }: { where: Where; ms: number; zone?: string; u: UnitSet; place: Place | null }) {
  const s = where.sample;
  const speed = where.kind === 'live' && s ? Math.round(s.speed * u.speed.factor) : null;
  const pos =
    where.kind === 'none'
      ? 'NO GPS'
      : `${where.lat >= 0 ? 'N' : 'S'}${Math.abs(where.lat).toFixed(5)} ${where.lon >= 0 ? 'E' : 'W'}${Math.abs(where.lon).toFixed(5)}${where.kind === 'live' ? '' : ' ~'}`;
  return (
    <div className="w-stamp">
      <span>{fmtIsoDate(ms, zone)}</span>
      <span>{fmtClock(ms, zone)}</span>
      <span className="dim">{zone === 'UTC' ? 'UTC' : fmtOffset(ms, zone)}</span>
      <span className="sep" />
      <span className={where.kind === 'live' ? '' : 'dim'}>{pos}</span>
      {speed !== null && (
        <span>
          {speed} {u.speed.label}
        </span>
      )}
      {where.kind === 'live' && s && s.speed > 1.5 && <span className="dim">{compassPoint(s.heading)}</span>}
      {place && (
        <>
          <span className="sep" />
          <span className="w-stamp__place">{placeLine(place, 2)}</span>
        </>
      )}
    </div>
  );
}
