/**
 * Smooths a GPS track the way a navigation unit would: a constant-velocity
 * Kalman filter run forwards, then a Rauch–Tung–Striebel pass backwards, in
 * local metres.
 *
 * - Position noise grows with the reported DOP.
 * - The receiver's Doppler speed (much steadier than its positions) is fed in
 *   as a measurement of speed once you're moving faster than walking, and
 *   standing still pins the position. (At walking pace Doppler lags behind
 *   U-turns, and trusting it there turns a there-and-back into a loop.)
 * - A position more than ~4σ from where the filter expects it is ignored
 *   (multipath spikes). If the disagreement lasts, it's taken as real and the
 *   filter restarts there.
 * - Nothing is smoothed across a gap longer than `maxGap` seconds.
 */

const R_EARTH = 6371008.8;
const DEG = Math.PI / 180;

export interface SmoothOptions {
  /** Acceleration noise, m²/s³. Higher follows sharp turns more closely. */
  q?: number;
  /** Seconds without a fix that end a segment. */
  maxGap?: number;
  /** Trust in the Doppler speed, m/s (1σ). */
  speedSigma?: number;
  /** Only use Doppler speed above this, m/s. */
  speedFrom?: number;
  /** Position noise per unit of DOP, m. */
  dopScale?: number;
}

export interface SmoothResult {
  lat: Float64Array;
  lon: Float64Array;
  /** Positions ignored as outliers (their output is the filter's estimate). */
  rejected: number;
}

const GATE = 16; // squared Mahalanobis distance, 2 dof (~4σ)
const RESTART_AFTER = 3; // seconds of continuous rejection
const STILL_SPEED = 0.3; // m/s: below this, treat as stationary
const STILL_SIGMA = 0.15; // m/s

function posSigma(dop: number, scale: number): number {
  const d = Number.isFinite(dop) && dop > 0 ? dop : 3;
  return Math.min(30, Math.max(3, d * scale));
}

type M4 = Float64Array; // 4x4 row-major

function predictCov(P: M4, dt: number, q: number, out: M4) {
  // out = F P F^T + Q, F = [[1,0,dt,0],[0,1,0,dt],[0,0,1,0],[0,0,0,1]]
  const a = new Float64Array(16);
  // a = F P
  for (let c = 0; c < 4; c++) {
    a[0 * 4 + c] = P[0 * 4 + c] + dt * P[2 * 4 + c];
    a[1 * 4 + c] = P[1 * 4 + c] + dt * P[3 * 4 + c];
    a[2 * 4 + c] = P[2 * 4 + c];
    a[3 * 4 + c] = P[3 * 4 + c];
  }
  // out = a F^T
  for (let r = 0; r < 4; r++) {
    out[r * 4 + 0] = a[r * 4 + 0] + dt * a[r * 4 + 2];
    out[r * 4 + 1] = a[r * 4 + 1] + dt * a[r * 4 + 3];
    out[r * 4 + 2] = a[r * 4 + 2];
    out[r * 4 + 3] = a[r * 4 + 3];
  }
  const q11 = (q * dt * dt * dt) / 3;
  const q12 = (q * dt * dt) / 2;
  const q22 = q * dt;
  out[0] += q11;
  out[2] += q12;
  out[8] += q12;
  out[10] += q22;
  out[5] += q11;
  out[7] += q12;
  out[13] += q12;
  out[15] += q22;
}

/** Scalar measurement z = h·x with variance r. Updates x and P in place. */
function scalarUpdate(x: Float64Array, P: M4, h: ArrayLike<number>, z: number, r: number) {
  const ph = [0, 0, 0, 0]; // P h^T
  for (let i = 0; i < 4; i++) ph[i] = P[i * 4] * h[0] + P[i * 4 + 1] * h[1] + P[i * 4 + 2] * h[2] + P[i * 4 + 3] * h[3];
  const s = h[0] * ph[0] + h[1] * ph[1] + h[2] * ph[2] + h[3] * ph[3] + r;
  if (!(s > 0)) return;
  const y = z - (h[0] * x[0] + h[1] * x[1] + h[2] * x[2] + h[3] * x[3]);
  for (let i = 0; i < 4; i++) x[i] += (ph[i] / s) * y;
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) P[i * 4 + j] -= (ph[i] * ph[j]) / s;
}

function invert4(m: M4): M4 | null {
  const a = Array.from(m);
  const inv = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  for (let c = 0; c < 4; c++) {
    let p = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r * 4 + c]) > Math.abs(a[p * 4 + c])) p = r;
    const pv = a[p * 4 + c];
    if (Math.abs(pv) < 1e-12) return null;
    if (p !== c)
      for (let k = 0; k < 4; k++) {
        [a[c * 4 + k], a[p * 4 + k]] = [a[p * 4 + k], a[c * 4 + k]];
        [inv[c * 4 + k], inv[p * 4 + k]] = [inv[p * 4 + k], inv[c * 4 + k]];
      }
    for (let k = 0; k < 4; k++) {
      a[c * 4 + k] /= pv;
      inv[c * 4 + k] /= pv;
    }
    for (let r = 0; r < 4; r++) {
      if (r === c) continue;
      const f = a[r * 4 + c];
      if (!f) continue;
      for (let k = 0; k < 4; k++) {
        a[r * 4 + k] -= f * a[c * 4 + k];
        inv[r * 4 + k] -= f * inv[c * 4 + k];
      }
    }
  }
  return Float64Array.from(inv);
}

/**
 * Filters and smooths one segment [a, b). Returns the index where it had to
 * stop because measurements disagreed for too long (b if it didn't).
 */
function segment(
  t: ArrayLike<number>,
  px: Float64Array,
  py: Float64Array,
  speed: ArrayLike<number>,
  dop: ArrayLike<number>,
  a: number,
  b: number,
  o: Required<SmoothOptions>,
  outX: Float64Array,
  outY: Float64Array,
): { end: number; rejected: number } {
  const n = b - a;
  const xf = new Float64Array(n * 4);
  const Pf = new Float64Array(n * 16);
  const xp = new Float64Array(n * 4);
  const Pp = new Float64Array(n * 16);
  const x = new Float64Array(4);
  const P = new Float64Array(16);
  const Ptmp = new Float64Array(16);

  const s0 = posSigma(dop[a], o.dopScale);
  const q = o.q;
  x[0] = px[a];
  x[1] = py[a];
  P[0] = P[5] = s0 * s0;
  P[10] = P[15] = 4;

  let rejected = 0;
  let streak = -1; // first index of a run of rejections
  let end = b;
  let k = 0;
  for (let i = a; i < b; i++, k++) {
    if (i > a) {
      const dt = t[i] - t[i - 1];
      x[0] += x[2] * dt;
      x[1] += x[3] * dt;
      predictCov(P, dt, q, Ptmp);
      P.set(Ptmp);
    }
    xp.set(x, k * 4);
    Pp.set(P, k * 16);

    // Speed first: it shapes the velocity before positions are checked.
    const v = speed[i];
    if (Number.isFinite(v)) {
      if (v < STILL_SPEED) {
        scalarUpdate(x, P, [0, 0, 1, 0], 0, STILL_SIGMA * STILL_SIGMA);
        scalarUpdate(x, P, [0, 0, 0, 1], 0, STILL_SIGMA * STILL_SIGMA);
      } else {
        const m = Math.hypot(x[2], x[3]);
        // |v| linearised about the current velocity: h = v̂·v, so z is the speed itself.
        if (m > 0.5 && v >= o.speedFrom) scalarUpdate(x, P, [0, 0, x[2] / m, x[3] / m], v, o.speedSigma * o.speedSigma);
      }
    }

    const sig = posSigma(dop[i], o.dopScale);
    const r = sig * sig;
    const ix = px[i] - x[0];
    const iy = py[i] - x[1];
    const d2 = (ix * ix) / (P[0] + r) + (iy * iy) / (P[5] + r);
    if (i === a || d2 <= GATE) {
      scalarUpdate(x, P, [1, 0, 0, 0], px[i], r);
      scalarUpdate(x, P, [0, 1, 0, 0], py[i], r);
      streak = -1;
    } else {
      rejected++;
      if (streak < 0) streak = i;
      else if (t[i] - t[streak] >= RESTART_AFTER) {
        // Not a spike: the filter is the one that's wrong. Restart at the
        // first disagreeing fix.
        end = streak;
        rejected -= i - streak + 1;
        break;
      }
    }
    // keep P symmetric
    for (let r1 = 0; r1 < 4; r1++)
      for (let c1 = r1 + 1; c1 < 4; c1++) {
        const m = (P[r1 * 4 + c1] + P[c1 * 4 + r1]) / 2;
        P[r1 * 4 + c1] = P[c1 * 4 + r1] = m;
      }
    xf.set(x, k * 4);
    Pf.set(P, k * 16);
  }

  // Backward pass over [a, end).
  const m = end - a;
  const xs = new Float64Array(4);
  xs.set(xf.subarray((m - 1) * 4, m * 4));
  outX[end - 1] = xs[0];
  outY[end - 1] = xs[1];
  for (let j = m - 2; j >= 0; j--) {
    const dt = t[a + j + 1] - t[a + j];
    const inv = invert4(Pp.subarray((j + 1) * 16, (j + 2) * 16));
    const xfj = xf.subarray(j * 4, j * 4 + 4);
    if (!inv) {
      xs.set(xfj);
    } else {
      // C = Pf_j F^T inv(Pp_{j+1})
      const Pfj = Pf.subarray(j * 16, j * 16 + 16);
      const pft = new Float64Array(16); // Pf F^T
      for (let r = 0; r < 4; r++) {
        pft[r * 4 + 0] = Pfj[r * 4 + 0] + dt * Pfj[r * 4 + 2];
        pft[r * 4 + 1] = Pfj[r * 4 + 1] + dt * Pfj[r * 4 + 3];
        pft[r * 4 + 2] = Pfj[r * 4 + 2];
        pft[r * 4 + 3] = Pfj[r * 4 + 3];
      }
      const dx = [0, 1, 2, 3].map((i) => xs[i] - xp[(j + 1) * 4 + i]);
      const w = [0, 0, 0, 0]; // inv * dx
      for (let r = 0; r < 4; r++) w[r] = inv[r * 4] * dx[0] + inv[r * 4 + 1] * dx[1] + inv[r * 4 + 2] * dx[2] + inv[r * 4 + 3] * dx[3];
      for (let r = 0; r < 4; r++) xs[r] = xfj[r] + pft[r * 4] * w[0] + pft[r * 4 + 1] * w[1] + pft[r * 4 + 2] * w[2] + pft[r * 4 + 3] * w[3];
    }
    outX[a + j] = xs[0];
    outY[a + j] = xs[1];
  }
  return { end, rejected };
}

export function smoothTrack(
  t: ArrayLike<number>,
  lat: ArrayLike<number>,
  lon: ArrayLike<number>,
  speed: ArrayLike<number>,
  dop: ArrayLike<number>,
  opts: SmoothOptions = {},
): SmoothResult {
  const n = t.length;
  const o: Required<SmoothOptions> = { q: 2, maxGap: 5, speedSigma: 0.4, speedFrom: 3, dopScale: 2, ...opts };
  const maxGap = o.maxGap;
  const outLat = Float64Array.from(lat);
  const outLon = Float64Array.from(lon);
  if (n < 3) return { lat: outLat, lon: outLon, rejected: 0 };

  // Local metres around the first point (per segment would be marginally
  // better; tracks are short enough that it doesn't matter).
  const lat0 = lat[0];
  const lon0 = lon[0];
  const kx = Math.cos(lat0 * DEG) * R_EARTH * DEG;
  const ky = R_EARTH * DEG;
  const px = new Float64Array(n);
  const py = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    px[i] = (lon[i] - lon0) * kx;
    py[i] = (lat[i] - lat0) * ky;
  }
  const sx = Float64Array.from(px);
  const sy = Float64Array.from(py);

  let rejected = 0;
  let a = 0;
  while (a < n) {
    let b = a + 1;
    while (b < n && t[b] - t[b - 1] <= maxGap) b++;
    if (b - a >= 3) {
      const r = segment(t, px, py, speed, dop, a, b, o, sx, sy);
      rejected += r.rejected;
      b = Math.max(a + 1, r.end);
    }
    a = b;
  }

  for (let i = 0; i < n; i++) {
    outLat[i] = lat0 + sy[i] / ky;
    outLon[i] = lon0 + sx[i] / kx;
  }
  return { lat: outLat, lon: outLon, rejected };
}
