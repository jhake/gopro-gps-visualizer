import { useId, useMemo } from 'react';
import { bisect, type ImuSample, type Sample } from '../../lib/sample';
import { fmtNum, type UnitSet } from '../../lib/units';
import type { Telemetry } from '../../telemetry/types';

const rad = (d: number) => ((d - 90) * Math.PI) / 180;
const pt = (cx: number, cy: number, r: number, a: number) => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];

function arc(cx: number, cy: number, r: number, a0: number, a1: number) {
  const [x0, y0] = pt(cx, cy, r, a0);
  const [x1, y1] = pt(cx, cy, r, a1);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

const NICE = [10, 20, 30, 40, 50, 60, 80, 100, 120, 140, 160, 200, 240, 280, 320, 400];
export const niceMax = (v: number) => NICE.find((n) => n >= v * 1.05) ?? Math.ceil(v / 100) * 100;

const START = -135;
const SWEEP = 270;

export function SpeedGauge({ s, u, max }: { s: Sample | null; u: UnitSet; max: number }) {
  const v = s ? s.speed * u.speed.factor : NaN;
  const top = niceMax(max * u.speed.factor || 1);
  const frac = Number.isFinite(v) ? Math.min(1, v / top) : 0;
  const majors = top <= 60 ? 10 : top <= 160 ? 20 : 40;
  const ticks = useMemo(() => {
    const out: { a: number; major: boolean; label?: number }[] = [];
    const minor = majors / 2;
    for (let x = 0; x <= top + 1e-6; x += minor) {
      const major = Math.abs(x / majors - Math.round(x / majors)) < 1e-6;
      out.push({ a: START + (x / top) * SWEEP, major, label: major ? x : undefined });
    }
    return out;
  }, [top, majors]);

  return (
    <div className={`w-speed${s && !s.live ? ' is-stale' : ''}`}>
      <svg viewBox="0 0 120 120" className="w-speed__dial">
        <path d={arc(60, 60, 52, START, START + SWEEP)} className="dial-track" />
        {frac > 0.002 && <path d={arc(60, 60, 52, START, START + SWEEP * frac)} className="dial-fill" />}
        {ticks.map((t, i) => {
          const [x0, y0] = pt(60, 60, t.major ? 43 : 45.5, t.a);
          const [x1, y1] = pt(60, 60, 48, t.a);
          return <line key={i} x1={x0} y1={y0} x2={x1} y2={y1} className={t.major ? 'tick tick--major' : 'tick'} />;
        })}
        {ticks
          .filter((t) => t.label !== undefined)
          .map((t, i) => {
            const [x, y] = pt(60, 60, 35.5, t.a);
            return (
              <text key={i} x={x} y={y} className="tick-label" textAnchor="middle" dominantBaseline="central">
                {t.label}
              </text>
            );
          })}
        {frac > 0.002 &&
          (() => {
            const [x, y] = pt(60, 60, 52, START + SWEEP * frac);
            return <circle cx={x} cy={y} r={3.2} className="dial-head" />;
          })()}
      </svg>
      <div className="w-speed__readout">
        <div className="w-speed__value">{Number.isFinite(v) ? Math.round(v) : '—'}</div>
        <div className="w-label">{u.speed.label}</div>
      </div>
    </div>
  );
}

export function AltitudeBlock({ s, u }: { s: Sample | null; u: UnitSet }) {
  const alt = s ? s.alt * u.alt.factor : NaN;
  const vs = s ? s.vspeed * u.vspeed.factor : NaN;
  return (
    <div className={`w-alt${s && !s.live ? ' is-stale' : ''}`}>
      <div className="w-stat">
        <div className="w-label">Altitude</div>
        <div className="w-value">
          {fmtNum(alt)}
          <span className="w-unit">{u.alt.label}</span>
        </div>
      </div>
      <div className="w-row">
        <div className="w-stat w-stat--sm">
          <div className="w-label">Grade</div>
          <div className="w-value">
            {s ? `${s.grade >= 0 ? '+' : '−'}${Math.abs(s.grade).toFixed(1)}` : '—'}
            <span className="w-unit">%</span>
          </div>
        </div>
        <div className="w-stat w-stat--sm">
          <div className="w-label">Vert</div>
          <div className="w-value">
            {Number.isFinite(vs) ? `${vs >= 0 ? '↑' : '↓'}${fmtNum(Math.abs(vs), u.vspeed.label === 'm/s' ? 1 : 0)}` : '—'}
            <span className="w-unit">{u.vspeed.label}</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export function GMeter({ s, tel, t }: { s: Sample | null; tel: Telemetry; t: number }) {
  const R = 46;
  const scale = 1.5; // g at the outer ring
  const trail = useMemo(() => {
    const g = tel.gps;
    const d = tel.derived;
    if (!g || !d) return [] as [number, number][];
    const out: [number, number][] = [];
    const i1 = bisect(g.t, t);
    const i0 = bisect(g.t, t - 2);
    if (i1 < 0) return out;
    const step = Math.max(1, Math.round((i1 - Math.max(0, i0)) / 24));
    for (let i = Math.max(0, i0); i <= i1; i += step) out.push([d.gLat[i], d.gLong[i]]);
    return out;
  }, [tel, t]);
  const map = (lat: number, lon: number) => {
    const m = Math.hypot(lat, lon);
    const k = m > scale ? scale / m : 1;
    return [60 + (lat * k * R) / scale, 60 - (lon * k * R) / scale];
  };
  const gl = s?.gLat ?? 0;
  const gn = s?.gLong ?? 0;
  const [x, y] = map(gl, gn);
  const total = Math.hypot(gl, gn);
  return (
    <div className="w-g">
      <svg viewBox="0 0 120 120" className="w-g__dial">
        <circle cx="60" cy="60" r={R} className="ring ring--outer" />
        <circle cx="60" cy="60" r={(R * 1) / scale} className="ring" />
        <circle cx="60" cy="60" r={(R * 0.5) / scale} className="ring" />
        <line x1={60 - R} y1="60" x2={60 + R} y2="60" className="ring" />
        <line x1="60" y1={60 - R} x2="60" y2={60 + R} className="ring" />
        <text x="60" y={60 - (R * 1) / scale - 3} className="ring-label" textAnchor="middle">
          1G
        </text>
        {trail.length > 1 && (
          <polyline
            points={trail.map(([a, b]) => map(a, b).map((v) => v.toFixed(1)).join(',')).join(' ')}
            className="g-trail"
          />
        )}
        <circle cx={x} cy={y} r="5" className="g-dot" />
      </svg>
      <div className="w-g__readout">
        <div className="w-value">
          {total.toFixed(2)}
          <span className="w-unit">g</span>
        </div>
        <div className="w-g__axes">
          <span>LAT {gl >= 0 ? 'R' : 'L'} {Math.abs(gl).toFixed(2)}</span>
          <span>{gn >= 0 ? 'ACC' : 'BRK'} {Math.abs(gn).toFixed(2)}</span>
        </div>
      </div>
    </div>
  );
}

export function Horizon({ imu }: { imu: ImuSample | null }) {
  const roll = imu && Number.isFinite(imu.roll) ? imu.roll : 0;
  const pitch = imu && Number.isFinite(imu.pitch) ? imu.pitch : 0;
  const offset = Math.max(-40, Math.min(40, pitch * 1.2));
  // Unique per instance: a duplicate id resolves to the first one, which may sit in a hidden HUD.
  const clip = `hz-clip${useId().replace(/[^\w-]/g, '')}`;
  return (
    <div className="w-horizon">
      <svg viewBox="0 0 100 100" className="w-horizon__dial">
        <defs>
          <clipPath id={clip}>
            <circle cx="50" cy="50" r="44" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clip})`}>
          <g transform={`rotate(${-roll} 50 50) translate(0 ${offset})`}>
            <rect x="-50" y="-100" width="200" height="150" className="hz-sky" />
            <rect x="-50" y="50" width="200" height="150" className="hz-ground" />
            <line x1="-50" y1="50" x2="150" y2="50" className="hz-line" />
            {[-20, -10, 10, 20].map((p) => (
              <line key={p} x1={p % 20 ? 42 : 36} x2={p % 20 ? 58 : 64} y1={50 - p * 1.2} y2={50 - p * 1.2} className="hz-pitch" />
            ))}
          </g>
        </g>
        <circle cx="50" cy="50" r="44" className="ring ring--outer" />
        <path d="M30 50h12l4 5 4-5 4 5 4-5h12" className="hz-aircraft" />
        {[-60, -30, 0, 30, 60].map((a) => {
          const r0 = 44;
          const r1 = a === 0 ? 37 : 40;
          const ar = ((a - 90) * Math.PI) / 180;
          return (
            <line key={a} x1={50 + r0 * Math.cos(ar)} y1={50 + r0 * Math.sin(ar)} x2={50 + r1 * Math.cos(ar)} y2={50 + r1 * Math.sin(ar)} className="tick tick--major" />
          );
        })}
        <path d={`M50 9l-3 -5h6z`} transform={`rotate(${-roll} 50 50)`} className="hz-pointer" />
      </svg>
      <div className="w-horizon__readout">
        <span className="w-label">Tilt</span>
        <span className="w-mono">
          {Math.abs(roll).toFixed(0)}° {roll > 0.5 ? 'R' : roll < -0.5 ? 'L' : ''}
        </span>
      </div>
    </div>
  );
}
