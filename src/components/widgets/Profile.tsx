import { useId, useMemo } from 'react';
import type { Sample } from '../../lib/sample';
import { fmtDistance, fmtNum, type UnitSet } from '../../lib/units';
import type { Telemetry } from '../../telemetry/types';

const W = 400;
const H = 64;

/** Elevation-vs-distance strip with the played portion highlighted. */
export function Profile({ tel, s, u }: { tel: Telemetry; s: Sample | null; u: UnitSet }) {
  // Ids must be unique per instance: several HUDs can be mounted, some hidden.
  const uid = useId().replace(/[^\w-]/g, '');
  const geom = useMemo(() => {
    const g = tel.gps;
    const d = tel.derived;
    if (!g || !d) return null;
    const n = g.t.length;
    const total = d.dist[n - 1] || 1;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < n; i++) {
      lo = Math.min(lo, d.altSmooth[i]);
      hi = Math.max(hi, d.altSmooth[i]);
    }
    const pad = Math.max(5, (hi - lo) * 0.15);
    lo -= pad;
    hi += pad;
    const pts: string[] = [];
    const steps = 240;
    let i = 0;
    for (let k = 0; k <= steps; k++) {
      const target = (k / steps) * total;
      while (i < n - 1 && d.dist[i] < target) i++;
      const x = (k / steps) * W;
      const y = H - ((d.altSmooth[i] - lo) / (hi - lo)) * H;
      pts.push(`${x.toFixed(1)},${y.toFixed(1)}`);
    }
    return { line: `M${pts.join('L')}`, area: `M0,${H}L${pts.join('L')}L${W},${H}Z`, lo, hi, total };
  }, [tel]);

  if (!geom) return null;
  const frac = s ? Math.min(1, Math.max(0, s.dist / geom.total)) : 0;
  const x = frac * W;
  const y = s ? H - ((s.alt - geom.lo) / (geom.hi - geom.lo)) * H : H;
  const [dv, du] = fmtDistance(s?.dist ?? 0, u);
  const [tv, tu] = fmtDistance(geom.total, u);

  return (
    <div className="w-profile">
      <div className="w-profile__head">
        <span className="w-label">Elevation</span>
        <span className="w-mono">
          {dv} {du} <span className="dim">/ {tv} {tu}</span>
        </span>
        <span className="w-mono dim">
          {fmtNum(geom.lo * u.alt.factor)}–{fmtNum(geom.hi * u.alt.factor)} {u.alt.label}
        </span>
      </div>
      <div className="w-profile__plot">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="w-profile__svg">
        <defs>
          <clipPath id={`pf-played${uid}`}>
            <rect x="0" y="0" width={x} height={H} />
          </clipPath>
          <linearGradient id={`pf-fill${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--accent)" stopOpacity="0.55" />
            <stop offset="1" stopColor="var(--accent)" stopOpacity="0.05" />
          </linearGradient>
        </defs>
        <path d={geom.area} className="pf-area" />
        <path d={geom.line} className="pf-line" vectorEffect="non-scaling-stroke" />
        <g clipPath={`url(#pf-played${uid})`}>
          <path d={geom.area} fill={`url(#pf-fill${uid})`} />
          <path d={geom.line} className="pf-line pf-line--played" vectorEffect="non-scaling-stroke" />
        </g>
        <line x1={x} x2={x} y1={0} y2={H} className="pf-cursor" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="pf-dot" style={{ left: `${frac * 100}%`, top: `${(y / H) * 100}%` }} />
      </div>
    </div>
  );
}
