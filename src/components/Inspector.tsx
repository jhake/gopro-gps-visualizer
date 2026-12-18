import { useState, type ReactNode } from 'react';
import { ELEV_RAMP, GRADE_RAMP, SPEED_RAMP, rampCss } from '../lib/colors';
import { exportCsv, exportGeoJson, exportGpx } from '../lib/export';
import { MAP_STYLES } from '../lib/mapStyles';
import { imuAt, sampleAt } from '../lib/sample';
import { UNITS, compassPoint, fmtBytes, fmtClock, fmtDate, fmtDayMonth, fmtDistance, fmtDuration, fmtNum, fmtOffset, fmtTime, zoneCity } from '../lib/units';
import { clipZone, useWhereNow, useZoneTable } from '../lib/where';
import { player } from '../state/playback';
import { ACCENTS, HUD_PRESETS, useActiveFile, useApp, type MapStyleId, type TrackColor, type WidgetId } from '../state/store';
import { Icon } from './Icons';
import { OpenButton } from './TopBar';

type Tab = 'data' | 'view' | 'files';

function Stat({ label, value, unit, wide }: { label: string; value: ReactNode; unit?: string; wide?: boolean }) {
  return (
    <div className={`stat${wide ? ' stat--wide' : ''}`}>
      <div className="stat__label">{label}</div>
      <div className="stat__value">
        {value}
        {unit && <span className="stat__unit">{unit}</span>}
      </div>
    </div>
  );
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <header className="section__head">
        <h3>{title}</h3>
        {aside}
      </header>
      {children}
    </section>
  );
}

function LiveData() {
  const { tel, t, zone, ms } = useWhereNow();
  const units = useApp((s) => s.units);
  const u = UNITS[units];
  const s = sampleAt(tel, t);
  const imu = imuAt(tel, t);
  if (!tel) return null;
  const [dv, du] = fmtDistance(s?.dist ?? NaN, u);
  return (
    <Section title="Live" aside={<span className={`fix-pill${s?.live ? ' is-ok' : ''}`}>{s?.live ? '3D FIX' : tel.gps ? 'NO FIX' : 'NO GPS'}</span>}>
      <div className="stats">
        <Stat label="Speed" value={fmtNum((s?.speed ?? NaN) * u.speed.factor, 1)} unit={u.speed.label} />
        <Stat label="Altitude" value={fmtNum((s?.alt ?? NaN) * u.alt.factor)} unit={u.alt.label} />
        <Stat label="Grade" value={s ? `${s.grade.toFixed(1)}` : '—'} unit="%" />
        <Stat label="Heading" value={s ? `${Math.round(s.heading)}°` : '—'} unit={s ? compassPoint(s.heading) : ''} />
        <Stat label="Distance" value={dv} unit={du} />
        <Stat label="Vertical" value={fmtNum((s?.vspeed ?? NaN) * u.vspeed.factor, u.vspeed.label === 'm/s' ? 1 : 0)} unit={u.vspeed.label} />
        <Stat label="Lateral g" value={s ? s.gLat.toFixed(2) : '—'} />
        <Stat label="Long. g" value={s ? s.gLong.toFixed(2) : '—'} />
        <Stat label="IMU total" value={imu ? imu.gTotal.toFixed(2) : '—'} unit="g" />
        <Stat label="Tilt" value={imu && Number.isFinite(imu.roll) ? `${imu.roll.toFixed(0)}°` : '—'} />
        <Stat label={zone === 'UTC' ? 'UTC time' : `Time · ${zoneCity(zone)}`} value={fmtClock(ms, zone)} />
        <Stat label="Precision" value={s ? s.dop.toFixed(1) : '—'} unit="DOP" />
        <Stat label="Position" value={s ? `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}` : '—'} wide />
      </div>
    </Section>
  );
}

function Summary() {
  const file = useActiveFile();
  const tel = file?.telemetry;
  const units = useApp((s) => s.units);
  const mode = useApp((s) => s.timeZone);
  useZoneTable();
  if (!file || !tel) return null;
  const zone = clipZone(tel, mode);
  const start = tel.clock.start;
  const end = start + tel.duration * 1000;
  const u = UNITS[units];
  const s = tel.summary;
  const [dv, du] = fmtDistance(s.distance, u);
  return (
    <>
      {tel.gps && (
        <Section title="Summary" aside={<span className="dim mono">{fmtDate(start, zone)}</span>}>
          <div className="stats">
            <Stat label="Distance" value={dv} unit={du} />
            <Stat label="Duration" value={fmtDuration(s.duration)} />
            <Stat label="Moving" value={fmtDuration(s.movingTime)} />
            <Stat label="Avg moving" value={fmtNum(s.avgMovingSpeed * u.speed.factor, 1)} unit={u.speed.label} />
            <Stat label="Max speed" value={fmtNum(s.maxSpeed * u.speed.factor, 1)} unit={u.speed.label} />
            <Stat label="Avg speed" value={fmtNum(s.avgSpeed * u.speed.factor, 1)} unit={u.speed.label} />
            <Stat label="Climb" value={`${s.elevGain >= 0.5 ? '+' : ''}${fmtNum(s.elevGain * u.alt.factor)}`} unit={u.alt.label} />
            <Stat label="Descent" value={`${s.elevLoss >= 0.5 ? '−' : ''}${fmtNum(s.elevLoss * u.alt.factor)}`} unit={u.alt.label} />
            <Stat label="Alt range" value={`${fmtNum(s.minAlt * u.alt.factor)}–${fmtNum(s.maxAlt * u.alt.factor)}`} unit={u.alt.label} />
            <Stat label="Max lat / long g" value={`${s.maxGLat.toFixed(2)} / ${s.maxGLong.toFixed(2)}`} />
            <Stat label="Start" value={fmtClock(start, zone)} />
            <Stat label="End" value={fmtClock(end, zone)} />
          </div>
        </Section>
      )}
      <Section title="Clip">
        <dl className="kv">
          <dt>Camera</dt>
          <dd>{tel.device}</dd>
          {tel.firmware && (
            <>
              <dt>Firmware</dt>
              <dd>{tel.firmware}</dd>
            </>
          )}
          {tel.video && (
            <>
              <dt>Video</dt>
              <dd>
                {tel.video.width}×{tel.video.height} · {tel.video.fps} fps · {tel.video.codec}
              </dd>
            </>
          )}
          <dt>Size</dt>
          <dd>{fmtBytes(file.file.size)}</dd>
          <dt>Recorded</dt>
          <dd>
            {Number.isFinite(start) ? `${fmtDate(start, zone)} ${fmtClock(start, zone)} ${zone === 'UTC' ? 'UTC' : fmtOffset(start, zone)}` : 'unknown'}
            {tel.clock.source === 'camera' ? ' (camera clock)' : ''}
          </dd>
          <dt>GPS</dt>
          <dd>
            {tel.gpsStats.samples
              ? `${tel.notes[0] ?? 'GPS'} · ${tel.gpsStats.kept.toLocaleString()} of ${tel.gpsStats.samples.toLocaleString()} samples usable`
              : 'none recorded'}
            {tel.notes.includes('geoid-corrected') ? ' · MSL-corrected' : ''}
          </dd>
          <dt>HiLights</dt>
          <dd>
            {tel.highlights.length ? (
              <span className="tags">
                {tel.highlights.map((h, i) => (
                  <button key={i} className="tag" onClick={() => player.seek(h)}>
                    {fmtTime(h, false)}
                  </button>
                ))}
              </span>
            ) : (
              'none'
            )}
          </dd>
        </dl>
      </Section>
      {tel.gps && (
        <Section title="Export">
          <div className="btn-row">
            <button className="btn btn--sm" onClick={() => exportGpx(tel, file.file.name)}>
              <Icon name="download" size={14} /> GPX
            </button>
            <button className="btn btn--sm" onClick={() => exportCsv(tel, file.file.name)}>
              <Icon name="download" size={14} /> CSV
            </button>
            <button className="btn btn--sm" onClick={() => exportGeoJson(tel, file.file.name)}>
              <Icon name="download" size={14} /> GeoJSON
            </button>
          </div>
        </Section>
      )}
    </>
  );
}

const WIDGETS: { id: WidgetId; label: string }[] = [
  { id: 'stamp', label: 'Dashcam stamp (time, position, place)' },
  { id: 'place', label: 'Place name' },
  { id: 'clock', label: 'Clock' },
  { id: 'speed', label: 'Speedometer' },
  { id: 'altitude', label: 'Altitude & grade' },
  { id: 'distance', label: 'Distance & elapsed' },
  { id: 'profile', label: 'Elevation profile' },
  { id: 'gmeter', label: 'G-meter' },
  { id: 'horizon', label: 'Horizon / tilt' },
  { id: 'heading', label: 'Heading tape' },
  { id: 'minimap', label: 'Mini map' },
  { id: 'coords', label: 'Coordinates' },
];

const TRACK_COLORS: { id: TrackColor; label: string; ramp?: [number, string][] }[] = [
  { id: 'solid', label: 'Solid' },
  { id: 'speed', label: 'Speed', ramp: SPEED_RAMP },
  { id: 'elevation', label: 'Elevation', ramp: ELEV_RAMP },
  { id: 'grade', label: 'Grade', ramp: GRADE_RAMP },
];

function Toggle({ on, onChange, label }: { on: boolean; onChange: () => void; label: string }) {
  return (
    <button className={`toggle${on ? ' is-on' : ''}`} onClick={onChange} role="switch" aria-checked={on}>
      <span className="toggle__track">
        <span className="toggle__knob" />
      </span>
      {label}
    </button>
  );
}

function ViewSettings() {
  const st = useApp();
  return (
    <>
      <Section title="Overlay">
        <div className="chips">
          {Object.entries(HUD_PRESETS).map(([k, p]) => (
            <button key={k} className="chip" onClick={() => st.applyPreset(k)}>
              {p.label}
            </button>
          ))}
        </div>
        <div className="toggles">
          {WIDGETS.map((w) => (
            <Toggle key={w.id} on={st.widgets[w.id]} onChange={() => st.toggleWidget(w.id)} label={w.label} />
          ))}
        </div>
        <div className="field">
          <label>Overlay size</label>
          <input type="range" min={0.7} max={1.5} step={0.05} value={st.hudScale} onChange={(e) => st.set({ hudScale: Number(e.target.value) })} />
          <span className="mono dim">{Math.round(st.hudScale * 100)}%</span>
        </div>
        <div className="field">
          <label>Accent</label>
          <div className="swatches">
            {ACCENTS.map((c) => (
              <button
                key={c}
                className={`swatch${st.accent === c ? ' is-on' : ''}`}
                style={{ background: c }}
                onClick={() => st.set({ accent: c })}
                aria-label={`Accent ${c}`}
              />
            ))}
          </div>
        </div>
      </Section>
      <Section title="Map">
        <div className="styles">
          {(Object.keys(MAP_STYLES) as MapStyleId[]).map((id) => {
            const m = MAP_STYLES[id];
            return (
              <button key={id} className={`style-card${st.mapStyle === id ? ' is-on' : ''}`} onClick={() => st.set({ mapStyle: id })}>
                <span className="style-card__swatch" style={{ background: `linear-gradient(135deg, ${m.swatch[0]} 50%, ${m.swatch[1]} 50%)` }} />
                {m.label}
              </button>
            );
          })}
        </div>
        <div className="field field--col">
          <label>Track colour</label>
          <div className="seg seg--full">
            {TRACK_COLORS.map((c) => (
              <button key={c.id} className={st.trackColor === c.id ? 'is-on' : ''} onClick={() => st.set({ trackColor: c.id })}>
                {c.label}
              </button>
            ))}
          </div>
          {TRACK_COLORS.find((c) => c.id === st.trackColor)?.ramp && (
            <div className="legend">
              <span>{st.trackColor === 'grade' ? '−15%' : 'low'}</span>
              <span className="legend__bar" style={{ background: rampCss(TRACK_COLORS.find((c) => c.id === st.trackColor)!.ramp!) }} />
              <span>{st.trackColor === 'grade' ? '+15%' : 'high'}</span>
            </div>
          )}
        </div>
        <div className="toggles">
          <Toggle on={st.follow} onChange={() => st.set({ follow: !st.follow })} label="Follow position" />
          <Toggle on={st.headingUp} onChange={() => st.set({ headingUp: !st.headingUp })} label="Heading up (map & mini map)" />
        </div>
        <div className="field">
          <label>3D terrain</label>
          <input type="range" min={0} max={3} step={0.1} value={st.terrain} onChange={(e) => st.set({ terrain: Number(e.target.value) })} />
          <span className="mono dim">×{st.terrain.toFixed(1)}</span>
        </div>
      </Section>
      <Section title="Units & time">
        <div className="seg seg--full">
          <button className={st.units === 'metric' ? 'is-on' : ''} onClick={() => st.set({ units: 'metric' })}>
            Metric
          </button>
          <button className={st.units === 'imperial' ? 'is-on' : ''} onClick={() => st.set({ units: 'imperial' })}>
            Imperial
          </button>
        </div>
        <div className="field field--col">
          <label>Show times in</label>
          <div className="seg seg--full">
            <button className={st.timeZone === 'place' ? 'is-on' : ''} onClick={() => st.set({ timeZone: 'place' })}>
              Where filmed
            </button>
            <button className={st.timeZone === 'device' ? 'is-on' : ''} onClick={() => st.set({ timeZone: 'device' })}>
              This device
            </button>
            <button className={st.timeZone === 'utc' ? 'is-on' : ''} onClick={() => st.set({ timeZone: 'utc' })}>
              UTC
            </button>
          </div>
        </div>
      </Section>
      <Section title="Travel">
        <div className="toggles">
          <Toggle on={st.placeNames} onChange={() => st.set({ placeNames: !st.placeNames })} label="Place names" />
          <Toggle on={st.autoNext} onChange={() => st.set({ autoNext: !st.autoNext })} label="Play the next clip when one ends" />
        </div>
        <p className="note">
          Place names come from OpenStreetMap’s Nominatim service. Only coordinates are sent, rounded to about 150&nbsp;m and at most once a
          second. Video never leaves your device.
        </p>
      </Section>
    </>
  );
}

function Files() {
  const files = useApp((s) => s.files);
  const mode = useApp((s) => s.timeZone);
  useZoneTable();
  const activeId = useApp((s) => s.activeId);
  const setActive = useApp((s) => s.setActive);
  const removeFile = useApp((s) => s.removeFile);
  const units = useApp((s) => s.units);
  const u = UNITS[units];
  // Several days of footage: say which day each clip is from.
  const days = new Set(files.map((f) => (f.telemetry && Number.isFinite(f.telemetry.clock.start) ? fmtDayMonth(f.telemetry.clock.start, clipZone(f.telemetry, mode)) : '')).filter(Boolean));
  const multiDay = days.size > 1;
  return (
    <Section title={`Clips · ${files.length}`} aside={<OpenButton label="Add" />}>
      <ul className="files">
        {files.map((f) => {
          const tel = f.telemetry;
          const [dv, du] = fmtDistance(tel?.summary.distance ?? 0, u);
          return (
            <li key={f.id} className={`file${f.id === activeId ? ' is-on' : ''}`}>
              <button className="file__main" onClick={() => setActive(f.id)}>
                <span className="file__name">{f.file.name}</span>
                <span className="file__meta">
                  {f.status === 'reading' && `Reading… ${Math.round(f.progress * 100)}%`}
                  {f.status === 'error' && <span className="warn">{f.error}</span>}
                  {f.status === 'ready' && tel && (
                    <>
                      {Number.isFinite(tel.clock.start) &&
                        `${multiDay ? `${fmtDayMonth(tel.clock.start, clipZone(tel, mode))} ` : ''}${fmtClock(tel.clock.start, clipZone(tel, mode)).slice(0, 5)} · `}
                      {fmtDuration(tel.duration)} · {tel.gps ? `${dv} ${du}` : tel.gpsStats.samples ? 'no GPS fix' : 'no GPS'} · {fmtBytes(f.file.size)}
                    </>
                  )}
                </span>
                {f.status === 'reading' && (
                  <span className="file__bar">
                    <span style={{ width: `${f.progress * 100}%` }} />
                  </span>
                )}
              </button>
              <button className="icon-btn icon-btn--sm" onClick={() => removeFile(f.id)} title="Remove from list">
                <Icon name="close" size={14} />
              </button>
            </li>
          );
        })}
      </ul>
      <p className="note">Files are read directly from your disk. Nothing is uploaded; closing the tab forgets them.</p>
    </Section>
  );
}

export function Inspector() {
  const [tab, setTab] = useState<Tab>('data');
  return (
    <aside className="inspector">
      <div className="tabs" role="tablist">
        {(['data', 'view', 'files'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'is-on' : ''} onClick={() => setTab(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="inspector__body">
        {tab === 'data' && (
          <>
            <LiveData />
            <Summary />
          </>
        )}
        {tab === 'view' && <ViewSettings />}
        {tab === 'files' && <Files />}
      </div>
    </aside>
  );
}
