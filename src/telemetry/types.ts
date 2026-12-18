/** Time series sampled from the GPS receiver, aligned to video time (seconds). */
export interface GpsSeries {
  /** Seconds from the start of the video. */
  t: Float64Array;
  lat: Float64Array;
  lon: Float64Array;
  /** Metres above mean sea level. */
  alt: Float32Array;
  /** Horizontal speed, m/s. */
  speed: Float32Array;
  /** UTC time in ms since epoch, NaN when unknown. */
  utc: Float64Array;
  /** Fix type: 2 = 2D, 3 = 3D. */
  fix: Uint8Array;
  /** Dilution of precision (unitless). */
  dop: Float32Array;
}

/** Values derived from the GPS series, same length and indexing. */
export interface DerivedSeries {
  /** Cumulative distance travelled, metres. */
  dist: Float64Array;
  /** Cumulative path length in projected units, for drawing progress on the map. */
  pathFrac: Float32Array;
  /** Course over ground, degrees 0..360 (0 = north). */
  heading: Float32Array;
  /** Road grade, percent. */
  grade: Float32Array;
  /** Vertical speed, m/s. */
  vspeed: Float32Array;
  /** Longitudinal acceleration (g), positive = speeding up. */
  gLong: Float32Array;
  /** Lateral acceleration (g), positive = turning right. */
  gLat: Float32Array;
  /** Smoothed altitude, metres. */
  altSmooth: Float32Array;
  /** Smoothed speed, m/s. */
  speedSmooth: Float32Array;
}

export interface ImuSeries {
  /** Fixed-rate time base (seconds from video start). */
  t: Float32Array;
  /** Total acceleration magnitude in g. */
  gTotal: Float32Array;
  /** Camera roll (degrees, positive = clockwise from the camera's view). NaN if unknown. */
  roll: Float32Array;
  /** Camera pitch (degrees, positive = nose up). NaN if unknown. */
  pitch: Float32Array;
}

export interface TelemetrySummary {
  distance: number;
  duration: number;
  movingTime: number;
  maxSpeed: number;
  avgSpeed: number;
  avgMovingSpeed: number;
  elevGain: number;
  elevLoss: number;
  minAlt: number;
  maxAlt: number;
  maxGLat: number;
  maxGLong: number;
  maxGTotal: number;
  startUtc: number;
  endUtc: number;
  bounds: [number, number, number, number] | null;
}

export interface Telemetry {
  device: string;
  firmware: string;
  /** Media duration in seconds (from the container). */
  duration: number;
  video: { codec: string; width: number; height: number; fps: number } | null;
  gps: GpsSeries | null;
  derived: DerivedSeries | null;
  imu: ImuSeries | null;
  /** HiLight tags in seconds. */
  highlights: number[];
  summary: TelemetrySummary;
  /**
   * Wall-clock time of the first frame (UTC ms). `gps` when it comes from the
   * GPS receiver, `camera` when only the camera's own clock was available.
   */
  clock: { start: number; source: 'gps' | 'camera' | 'none' };
  /** How many GPS samples the camera wrote, and how many passed the quality checks. */
  gpsStats: {
    samples: number;
    kept: number;
    /** Position the receiver held while it had no fix; only good for guessing a time zone. */
    lastKnown: [number, number] | null;
  };
  /** Which GPS stream was used (GPS5 / GPS9) and whether altitude was geoid-corrected. */
  notes: string[];
}

export type WorkerRequest = { type: 'extract'; id: string; file: File; geoidUrl: string };

export type WorkerResponse =
  | { type: 'progress'; id: string; phase: string; progress: number }
  | { type: 'done'; id: string; telemetry: Telemetry }
  | { type: 'error'; id: string; message: string };
