import { useMemo } from 'react';
import { OpenButton } from './TopBar';

function contours() {
  const peaks = [
    { x: 330, y: 170, n: 7, base: 22, step: 24, seed: 1.3 },
    { x: 140, y: 330, n: 5, base: 18, step: 26, seed: 4.1 },
  ];
  const paths: string[] = [];
  for (const p of peaks) {
    for (let k = 0; k < p.n; k++) {
      const r0 = p.base + k * p.step;
      const pts: string[] = [];
      for (let i = 0; i <= 72; i++) {
        const a = (i / 72) * Math.PI * 2;
        const r =
          r0 *
          (1 +
            0.13 * Math.sin(3 * a + p.seed + k * 0.25) +
            0.08 * Math.sin(5 * a + p.seed * 2 - k * 0.2) +
            0.05 * Math.cos(2 * a + k * 0.4));
        pts.push(`${(p.x + r * Math.cos(a) * 1.25).toFixed(1)},${(p.y + r * Math.sin(a)).toFixed(1)}`);
      }
      paths.push(`M${pts.join('L')}Z`);
    }
  }
  return paths;
}

const ROUTE =
  'M40 440 C 90 420, 110 380, 150 372 S 230 390, 250 340 S 230 260, 280 240 S 380 262, 400 214 S 380 130, 430 96 S 500 70, 520 40';

export function EmptyState() {
  const lines = useMemo(contours, []);
  return (
    <div className="empty">
      <div className="empty__copy">
        <div className="eyebrow">
          <span className="dot" /> GoPro telemetry player
        </div>
        <h1>
          Drop your footage.
          <br />
          <span className="muted">See where it went.</span>
        </h1>
        <p className="lede">
          Plays GoPro MP4s with the GPS data they carry: where you were, the local time there and the route on a live
          map. Drop a whole trip at once and the clips play back to back, like a dashcam.
        </p>
        <div className="empty__cta">
          <OpenButton label="Choose video files" primary />
          <span className="hint">or drag them anywhere onto this page</span>
        </div>
        <ul className="facts">
          <li>
            <strong>Local only</strong>
            <span>Files are read in this tab. No upload, no account.</span>
          </li>
          <li>
            <strong>HERO5 – HERO13, MAX</strong>
            <span>GPS5 and GPS9 streams, HiLight tags, IMU tilt.</span>
          </li>
          <li>
            <strong>Big files are fine</strong>
            <span>Only the metadata is read; 4&nbsp;GB chapters open in seconds.</span>
          </li>
          <li>
            <strong>Weak GPS handled</strong>
            <span>Bad fixes from inside cars and buildings are dropped, not drawn.</span>
          </li>
        </ul>
      </div>
      <div className="empty__art" aria-hidden>
        <svg viewBox="0 0 560 480">
          <defs>
            <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M40 0H0V40" fill="none" stroke="rgba(255,255,255,0.045)" />
            </pattern>
            <linearGradient id="fade" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0" stopColor="#fff" stopOpacity="0" />
              <stop offset="0.25" stopColor="#fff" stopOpacity="1" />
              <stop offset="0.85" stopColor="#fff" stopOpacity="1" />
              <stop offset="1" stopColor="#fff" stopOpacity="0" />
            </linearGradient>
            <mask id="m">
              <rect width="560" height="480" fill="url(#fade)" />
            </mask>
          </defs>
          <g mask="url(#m)">
            <rect width="560" height="480" fill="url(#grid)" />
            {lines.map((d, i) => (
              <path key={i} d={d} className="contour" />
            ))}
          </g>
          <path d={ROUTE} className="route route--ghost" />
          <path d={ROUTE} className="route" pathLength={1} />
          <g className="route-marker">
            <circle r="13" className="route-marker__halo" />
            <circle r="5.5" className="route-marker__dot" />
            <animateMotion dur="9s" repeatCount="indefinite" path={ROUTE} keyPoints="0;1" keyTimes="0;1" calcMode="linear" />
          </g>
          <g className="art-readout" transform="translate(372 330)">
            <text className="art-readout__label">SPD</text>
            <text className="art-readout__value" y="40">
              <tspan className="ticker">47</tspan>
              <tspan className="art-readout__unit" dx="6">km/h</tspan>
            </text>
            <text className="art-readout__label" y="76">ALT</text>
            <text className="art-readout__small" y="100">1 482 m</text>
            <text className="art-readout__label" x="110" y="76">GRADE</text>
            <text className="art-readout__small" x="110" y="100">+6.4%</text>
          </g>
          <g className="art-coords" transform="translate(28 34)">
            <text>46.55031°N 8.56121°E</text>
            <text y="16">GPS9 · 10 Hz · DOP 1.2</text>
          </g>
        </svg>
      </div>
    </div>
  );
}
