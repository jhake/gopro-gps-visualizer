import type { ReactElement } from 'react';
import { compassPoint } from '../../lib/units';

const LABELS: Record<number, string> = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const SPAN = 70; // degrees either side of centre
const W = 300;
const PX = W / (SPAN * 2);

export function HeadingTape({ heading, stale }: { heading: number; stale: boolean }) {
  const h = ((heading % 360) + 360) % 360;
  const ticks: ReactElement[] = [];
  const first = Math.ceil((h - SPAN) / 5) * 5;
  for (let d = first; d <= h + SPAN; d += 5) {
    const x = W / 2 + (d - h) * PX;
    const norm = ((d % 360) + 360) % 360;
    const major = norm % 15 === 0;
    const label = LABELS[norm] ?? (norm % 30 === 0 ? String(norm) : undefined);
    const edge = 1 - Math.abs(d - h) / SPAN;
    ticks.push(
      <g key={d} opacity={Math.max(0, Math.min(1, edge * 1.8))}>
        <line x1={x} x2={x} y1={label ? 22 : major ? 25 : 28} y2={34} className={label ? 'tick tick--major' : 'tick'} />
        {label && (
          <text x={x} y={14} textAnchor="middle" className={`tape-label${LABELS[norm] ? ' tape-label--card' : ''}`}>
            {label}
          </text>
        )}
      </g>,
    );
  }
  return (
    <div className={`w-heading${stale ? ' is-stale' : ''}`}>
      <svg viewBox={`0 0 ${W} 40`} className="w-heading__tape" preserveAspectRatio="xMidYMid meet">
        {ticks}
        <path d={`M${W / 2} 36l-5 6h10z`} className="tape-pointer" />
      </svg>
      <div className="w-heading__value">
        <span>{Math.round(h).toString().padStart(3, '0')}°</span>
        <span className="w-heading__card">{compassPoint(h)}</span>
      </div>
    </div>
  );
}
