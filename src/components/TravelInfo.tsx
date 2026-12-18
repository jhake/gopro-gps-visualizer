import { placeLine, usePlace } from '../lib/places';
import { sampleAt } from '../lib/sample';
import { UNITS, fmtClock, fmtDistance, fmtDuration, fmtLongDate, fmtOffset, zoneCity } from '../lib/units';
import { useWhereNow } from '../lib/where';
import { useApp } from '../state/store';
import { fmtLatLon, gpsStatus } from './widgets/Travel';

/** Location-first side panel for the travel view: where, when, and which part of the trip. */
export function TravelInfo() {
  const { tel, t, where, zone, ms } = useWhereNow();
  const placeNames = useApp((s) => s.placeNames);
  const units = useApp((s) => s.units);
  const files = useApp((s) => s.files);
  const activeId = useApp((s) => s.activeId);
  const set = useApp((s) => s.set);
  const u = UNITS[units];
  const has = where.kind !== 'none';
  const { place, loading } = usePlace(has ? where.lat : undefined, has ? where.lon : undefined, placeNames);
  const status = gpsStatus(where, tel);

  const title = place ? place.landmark || place.area || place.district || place.city || place.region : '';
  const sub = place ? placeLine({ ...place, landmark: '', area: title === place.area ? '' : place.area }, 3) : '';

  const idx = files.findIndex((f) => f.id === activeId);
  const s = tel?.gps ? sampleAt(tel, t) : null;
  const [dist, distUnit] = fmtDistance(s?.dist ?? 0, u);
  const [total, totalUnit] = fmtDistance(tel?.summary.distance ?? 0, u);

  return (
    <aside className="travel-info">
      <section className="tcard tcard--place">
        <header>
          <span className="tcard__label">Location</span>
          <span className={`gps-pill gps-pill--${status.tone}`} title={status.label}>
            <i />
            {where.kind === 'live' ? 'GPS' : where.kind === 'none' ? 'No GPS' : 'Approx.'}
          </span>
        </header>
        {has ? (
          <>
            <div className="tplace__title">{title || (loading ? <span className="dim">Looking up…</span> : fmtLatLon(where.lat, where.lon))}</div>
            {sub && <div className="tplace__sub">{sub}</div>}
            {place?.road && <div className="tplace__road">{place.road}</div>}
            <div className="tplace__coords mono">
              {fmtLatLon(where.lat, where.lon)}
              {where.kind === 'live' && s && ` · ${Math.round(s.alt * u.alt.factor)} ${u.alt.label}`}
            </div>
            {where.kind !== 'live' && <div className="tplace__note">{status.label}</div>}
            {!placeNames && (
              <button className="link-btn" onClick={() => set({ placeNames: true })}>
                Show place names
              </button>
            )}
          </>
        ) : (
          <div className="tplace__none">
            <div className="tplace__title dim">Unknown</div>
            <p>
              {!tel?.gpsStats.samples
                ? 'This clip has no GPS data.'
                : files.some((f) => f.id !== activeId && f.telemetry?.gps)
                  ? 'The GPS never got a reliable fix in this clip, and none of the other loaded clips with GPS were recorded within 12 hours of it.'
                  : 'The GPS never got a reliable fix in this clip. Load the clips recorded before and after it and the panel will use the nearest known position.'}
            </p>
          </div>
        )}
      </section>

      <section className="tcard">
        <header>
          <span className="tcard__label">Local time</span>
          <span className="tcard__aside mono">
            {zone === 'UTC' ? 'UTC' : `${zoneCity(zone)} ${Number.isFinite(ms) ? fmtOffset(ms, zone) : ''}`}
          </span>
        </header>
        <div className="ttime mono">{fmtClock(ms, zone)}</div>
        <div className="tcard__sub">
          {Number.isFinite(ms) ? fmtLongDate(ms, zone) : 'No time recorded'}
          {tel?.clock.source === 'camera' && ' · camera clock'}
        </div>
      </section>

      <section className="tcard">
        <header>
          <span className="tcard__label">Clip</span>
          <span className="tcard__aside mono">
            {idx + 1} / {files.length}
          </span>
        </header>
        <div className="tstats">
          <div>
            <span className="tcard__label">Distance</span>
            <b className="mono">
              {tel?.gps ? `${dist} ` : '—'}
              {tel?.gps && <small>{distUnit}</small>}
            </b>
            {tel?.gps && (
              <span className="dim mono">
                of {total} {totalUnit}
              </span>
            )}
          </div>
          <div>
            <span className="tcard__label">Speed</span>
            <b className="mono">
              {where.kind === 'live' && s ? Math.round(s.speed * u.speed.factor) : '—'} <small>{u.speed.label}</small>
            </b>
          </div>
          <div>
            <span className="tcard__label">Length</span>
            <b className="mono">{fmtDuration(tel?.duration ?? NaN)}</b>
          </div>
        </div>
        {tel && tel.gpsStats.kept > 0 && tel.gpsStats.kept < tel.gpsStats.samples * 0.9 && (
          <div className="tcard__warn">
            GPS was weak: {Math.round((tel.gpsStats.kept / tel.gpsStats.samples) * 100)}% of position samples were reliable enough to use.
          </div>
        )}
      </section>
    </aside>
  );
}
