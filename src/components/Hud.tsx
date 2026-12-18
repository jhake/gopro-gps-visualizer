import { lazy, Suspense, type CSSProperties } from 'react';
import { MAP_STYLES } from '../lib/mapStyles';
import { usePlace } from '../lib/places';
import { imuAt, sampleAt } from '../lib/sample';
import { UNITS } from '../lib/units';
import { useWhereNow } from '../lib/where';
import { useActiveFile, useApp, type WidgetId } from '../state/store';
import { AltitudeBlock, GMeter, Horizon, SpeedGauge } from './widgets/Gauges';
import { HeadingTape } from './widgets/HeadingTape';
import { Clock, Coords, Distance } from './widgets/Info';
import { Profile } from './widgets/Profile';
import { PlaceCard, Stamp } from './widgets/Travel';

const TrackMap = lazy(() => import('./TrackMap'));

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  rect: Rect;
  exclude?: WidgetId[];
  /** Show only these widgets (if enabled). */
  only?: WidgetId[];
}

/** Telemetry overlay drawn over a rectangle (the visible video area, or the map). */
export function Hud({ rect, exclude = [], only }: Props) {
  const file = useActiveFile();
  const { tel, t, where, zone, ms } = useWhereNow();
  const units = useApp((s) => s.units);
  const widgets = useApp((s) => s.widgets);
  const scale = useApp((s) => s.hudScale);
  const headingUp = useApp((s) => s.headingUp);
  const mapStyle = useApp((s) => s.mapStyle);
  const placeNames = useApp((s) => s.placeNames);
  const u = UNITS[units];
  const wantsPlace = widgets.stamp && !exclude.includes('stamp') && (!only || only.includes('stamp'));
  const hasWhere = where.kind !== 'none';
  const { place } = usePlace(hasWhere ? where.lat : undefined, hasWhere ? where.lon : undefined, placeNames && wantsPlace);

  const fontSize = Math.max(8, Math.min(26, Math.min(rect.height * 0.0215, rect.width * 0.0125) * scale));
  // The elevation strip sits between the corner clusters; drop it when they would collide.
  const roomy = rect.width / fontSize > 76;
  const on = (w: WidgetId) => widgets[w] && !exclude.includes(w) && (!only || only.includes(w)) && (w !== 'profile' || roomy);
  const style: CSSProperties = { left: rect.left, top: rect.top, width: rect.width, height: rect.height, fontSize };

  if (!rect.width || !rect.height) return null;

  if (!tel) {
    return (
      <div className="hud" style={style}>
        <div className="hud-tl">
          {file?.status === 'reading' && (
            <div className="hud-chip">
              <span className="spinner" /> Reading telemetry {Math.round((file.progress ?? 0) * 100)}%
            </div>
          )}
          {file?.status === 'error' && <div className="hud-chip hud-chip--warn">Telemetry unreadable: {file.error}</div>}
        </div>
      </div>
    );
  }

  const s = sampleAt(tel, t);
  const imu = imuAt(tel, t);
  const hasGps = !!tel.gps;
  const hasTilt = !!imu && Number.isFinite(imu.roll);

  return (
    <div className={`hud${on('stamp') ? ' has-stamp' : ''}`} style={style}>
      <div className="hud-tl">
        {on('clock') && <Clock ms={ms} zone={zone} camera={tel.clock.source === 'camera'} />}
        {on('place') && <PlaceCard where={where} enabled={placeNames} />}
        {hasGps && on('coords') && <Coords s={s} />}
        {!hasGps && !only && <div className="hud-chip">{tel.gpsStats.samples ? 'No GPS fix in this clip' : 'No GPS in this clip'}</div>}
      </div>
      <div className="hud-tc">{hasGps && on('heading') && s && <HeadingTape heading={s.heading} stale={!s.live} />}</div>
      <div className="hud-tr">
        {hasGps && on('minimap') && (
          <div className="w-minimap">
            <Suspense fallback={null}>
              <TrackMap variant="mini" />
            </Suspense>
            <div className="w-minimap__north" style={{ transform: `rotate(${headingUp && s ? -s.heading : 0}deg)` }}>
              <span>N</span>
            </div>
            <div className="w-minimap__attr">{MAP_STYLES[mapStyle].credit}</div>
          </div>
        )}
      </div>
      <div className="hud-bl">
        {hasGps && on('speed') && <SpeedGauge s={s} u={u} max={tel.summary.maxSpeed} />}
        {hasGps && (on('altitude') || on('distance')) && (
          <div className="hud-stack">
            {on('altitude') && <AltitudeBlock s={s} u={u} />}
            {on('distance') && <Distance s={s} u={u} t={t} />}
          </div>
        )}
      </div>
      <div className="hud-bc">{hasGps && on('profile') && <Profile tel={tel} s={s} u={u} />}</div>
      {on('stamp') && (
        <div className="hud-stamp">
          <Stamp where={where} ms={ms} zone={zone} u={u} place={placeNames ? place : null} />
        </div>
      )}
      <div className="hud-br">
        {hasTilt && on('horizon') && <Horizon imu={imu} />}
        {hasGps && on('gmeter') && <GMeter s={s} tel={tel} t={t} />}
      </div>
    </div>
  );
}
