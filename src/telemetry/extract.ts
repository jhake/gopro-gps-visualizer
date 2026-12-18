import { readMovie, readSamples, type ByteSource } from './mp4';
import { buildTelemetry, type TimedPayload } from './process';
import type { Geoid } from './geo';
import type { Telemetry } from './types';

export interface ExtractOptions {
  /** Lazily loads the geoid model; only called for cameras that record ellipsoid heights. */
  loadGeoid?: () => Promise<Geoid | null>;
  onProgress?: (phase: string, progress: number) => void;
}

export async function extractTelemetry(src: ByteSource, opts: ExtractOptions = {}): Promise<Telemetry> {
  opts.onProgress?.('index', 0);
  const movie = await readMovie(src);
  const meta = movie.tracks.find((t) => t.format === 'gpmd') ?? movie.tracks.find((t) => t.handler === 'meta' && t.offsets.length);
  const vtrack = movie.tracks.find((t) => t.handler === 'vide');
  const duration = movie.duration || vtrack?.duration || 0;

  const video = vtrack
    ? {
        codec: vtrack.format,
        width: vtrack.width,
        height: vtrack.height,
        fps: vtrack.duration > 0 ? Math.round((vtrack.sizes.length / vtrack.duration) * 100) / 100 : 0,
      }
    : null;

  let payloads: TimedPayload[] = [];
  if (meta) {
    const samples = await readSamples(src, meta, (p) => opts.onProgress?.('telemetry', p));
    payloads = samples.map((bytes, i) => ({ time: meta.times[i], duration: meta.durations[i] || 1, bytes }));
  }

  opts.onProgress?.('processing', 1);
  // Only cameras that store ellipsoid heights need the geoid; peek at GPSA cheaply.
  const needsGeoid = payloads.length > 0 && !hasMslAltitude(payloads);
  const geoid = needsGeoid && opts.loadGeoid ? await opts.loadGeoid().catch(() => null) : null;

  return buildTelemetry(payloads, {
    duration,
    video,
    highlights: movie.highlights,
    firmware: movie.firmware,
    created: movie.created,
    geoid,
  });
}

function hasMslAltitude(payloads: TimedPayload[]): boolean {
  // "GPSA" followed by type 'F', size 4, repeat 1, then "MSLV".
  const needle = [0x47, 0x50, 0x53, 0x41];
  for (const p of payloads.slice(0, 5)) {
    const b = p.bytes;
    for (let i = 0; i + 12 <= b.length; i += 4) {
      if (b[i] === needle[0] && b[i + 1] === needle[1] && b[i + 2] === needle[2] && b[i + 3] === needle[3]) {
        return String.fromCharCode(b[i + 8], b[i + 9], b[i + 10], b[i + 11]) === 'MSLV';
      }
    }
  }
  return false;
}
