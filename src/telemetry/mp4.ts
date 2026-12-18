/**
 * Minimal ISO-BMFF (MP4) reader. Only reads the box headers and the `moov`
 * box, then locates samples by offset — so multi-gigabyte GoPro chapters are
 * never loaded into memory.
 */

export interface ByteSource {
  size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    async read(offset, length) {
      const buf = await blob.slice(offset, offset + length).arrayBuffer();
      return new Uint8Array(buf);
    },
  };
}

export function bufferSource(bytes: Uint8Array): ByteSource {
  return {
    size: bytes.byteLength,
    async read(offset, length) {
      return bytes.subarray(offset, Math.min(bytes.byteLength, offset + length));
    },
  };
}

interface BoxRef {
  type: string;
  /** Offset of the box payload (after the header). */
  start: number;
  /** Payload length. */
  length: number;
}

const fourcc = (v: DataView, o: number) =>
  String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));

const u64 = (v: DataView, o: number) => v.getUint32(o) * 2 ** 32 + v.getUint32(o + 4);

/** Iterates the child boxes of a container held in memory. */
function* children(v: DataView, start: number, end: number): Generator<BoxRef> {
  let o = start;
  while (o + 8 <= end) {
    let size = v.getUint32(o);
    const type = fourcc(v, o + 4);
    let header = 8;
    if (size === 1) {
      if (o + 16 > end) return;
      size = u64(v, o + 8);
      header = 16;
    } else if (size === 0) {
      size = end - o;
    }
    if (size < header || o + size > end) return;
    yield { type, start: o + header, length: size - header };
    o += size;
  }
}

function child(v: DataView, box: BoxRef, type: string): BoxRef | undefined {
  for (const c of children(v, box.start, box.start + box.length)) if (c.type === type) return c;
  return undefined;
}

function path(v: DataView, box: BoxRef, ...types: string[]): BoxRef | undefined {
  let cur: BoxRef | undefined = box;
  for (const t of types) {
    if (!cur) return undefined;
    cur = child(v, cur, t);
  }
  return cur;
}

export interface TrackInfo {
  handler: string;
  format: string;
  timescale: number;
  duration: number;
  width: number;
  height: number;
  /** Per-sample absolute file offset. */
  offsets: number[];
  sizes: number[];
  /** Per-sample start time and duration in seconds. */
  times: number[];
  durations: number[];
}

export interface MovieInfo {
  duration: number;
  tracks: TrackInfo[];
  /** HiLight tags, seconds. */
  highlights: number[];
  firmware: string;
  /** Camera clock at creation (mvhd), ms since epoch, or NaN. */
  created: number;
}

/** Locates top-level boxes by reading only their headers. */
async function topLevel(src: ByteSource): Promise<BoxRef[]> {
  const boxes: BoxRef[] = [];
  let o = 0;
  while (o + 8 <= src.size) {
    const h = await src.read(o, 16);
    const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = v.getUint32(0);
    const type = fourcc(v, 4);
    let header = 8;
    if (size === 1) {
      size = u64(v, 8);
      header = 16;
    } else if (size === 0) {
      size = src.size - o;
    }
    if (size < header) break;
    boxes.push({ type, start: o + header, length: Math.min(size, src.size - o) - header });
    o += size;
    if (boxes.length > 4096) break;
  }
  return boxes;
}

function parseTrack(v: DataView, trak: BoxRef): TrackInfo | null {
  const mdia = child(v, trak, 'mdia');
  if (!mdia) return null;
  const mdhd = child(v, mdia, 'mdhd');
  const hdlr = child(v, mdia, 'hdlr');
  const stbl = path(v, mdia, 'minf', 'stbl');
  if (!mdhd || !hdlr || !stbl) return null;

  const ver = v.getUint8(mdhd.start);
  const timescale = ver === 1 ? v.getUint32(mdhd.start + 20) : v.getUint32(mdhd.start + 12);
  const duration = ver === 1 ? u64(v, mdhd.start + 24) : v.getUint32(mdhd.start + 16);
  const handler = fourcc(v, hdlr.start + 8);

  let format = '';
  let width = 0;
  let height = 0;
  const stsd = child(v, stbl, 'stsd');
  if (stsd && stsd.length >= 16) {
    const e = stsd.start + 8;
    format = fourcc(v, e + 4);
    if (handler === 'vide' && stsd.length >= 8 + 36) {
      width = v.getUint16(e + 32);
      height = v.getUint16(e + 34);
    }
  }

  // Sample sizes
  const sizes: number[] = [];
  const stsz = child(v, stbl, 'stsz');
  if (stsz) {
    const fixed = v.getUint32(stsz.start + 4);
    const count = v.getUint32(stsz.start + 8);
    for (let i = 0; i < count; i++) sizes.push(fixed || v.getUint32(stsz.start + 12 + i * 4));
  }
  const n = sizes.length;

  // Sample times
  const times: number[] = new Array(n);
  const durations: number[] = new Array(n);
  const stts = child(v, stbl, 'stts');
  if (stts && timescale) {
    const count = v.getUint32(stts.start + 4);
    let s = 0;
    let acc = 0;
    for (let i = 0; i < count && s < n; i++) {
      const c = v.getUint32(stts.start + 8 + i * 8);
      const d = v.getUint32(stts.start + 12 + i * 8);
      for (let k = 0; k < c && s < n; k++, s++) {
        times[s] = acc / timescale;
        durations[s] = d / timescale;
        acc += d;
      }
    }
    for (; s < n; s++) {
      times[s] = acc / timescale;
      durations[s] = 0;
    }
  }

  // Chunk offsets
  const chunkOffsets: number[] = [];
  const stco = child(v, stbl, 'stco');
  const co64 = child(v, stbl, 'co64');
  if (stco) {
    const count = v.getUint32(stco.start + 4);
    for (let i = 0; i < count; i++) chunkOffsets.push(v.getUint32(stco.start + 8 + i * 4));
  } else if (co64) {
    const count = v.getUint32(co64.start + 4);
    for (let i = 0; i < count; i++) chunkOffsets.push(u64(v, co64.start + 8 + i * 8));
  }

  // Sample-to-chunk mapping -> per-sample offsets
  const offsets: number[] = new Array(n);
  const stsc = child(v, stbl, 'stsc');
  if (stsc && chunkOffsets.length) {
    const count = v.getUint32(stsc.start + 4);
    const entries: [number, number][] = [];
    for (let i = 0; i < count; i++) {
      entries.push([v.getUint32(stsc.start + 8 + i * 12), v.getUint32(stsc.start + 12 + i * 12)]);
    }
    let s = 0;
    for (let e = 0; e < entries.length && s < n; e++) {
      const firstChunk = entries[e][0] - 1;
      const lastChunk = e + 1 < entries.length ? entries[e + 1][0] - 1 : chunkOffsets.length;
      const perChunk = entries[e][1];
      for (let c = firstChunk; c < lastChunk && s < n; c++) {
        let off = chunkOffsets[c];
        for (let k = 0; k < perChunk && s < n; k++, s++) {
          offsets[s] = off;
          off += sizes[s];
        }
      }
    }
    offsets.length = s;
  } else {
    offsets.length = 0;
  }

  return { handler, format, timescale, duration: timescale ? duration / timescale : 0, width, height, offsets, sizes, times, durations };
}

function parseHighlights(v: DataView, udta: BoxRef): number[] {
  const hmmt = child(v, udta, 'HMMT');
  if (!hmmt || hmmt.length < 4) return [];
  const count = Math.min(v.getUint32(hmmt.start), (hmmt.length - 4) / 4);
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const ms = v.getUint32(hmmt.start + 4 + i * 4);
    if (ms > 0) out.push(ms / 1000);
  }
  return out;
}

function parseFirmware(v: DataView, udta: BoxRef): string {
  const firm = child(v, udta, 'FIRM');
  if (!firm) return '';
  let s = '';
  for (let i = 0; i < Math.min(firm.length, 64); i++) {
    const c = v.getUint8(firm.start + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s.trim();
}

export async function readMovie(src: ByteSource): Promise<MovieInfo> {
  const top = await topLevel(src);
  const moovRef = top.find((b) => b.type === 'moov');
  if (!moovRef) throw new Error('Not an MP4 file, or the file is incomplete (no moov box found).');
  if (moovRef.length > 256 * 1024 * 1024) throw new Error('MP4 index is unexpectedly large.');
  const bytes = await src.read(moovRef.start, moovRef.length);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const moov: BoxRef = { type: 'moov', start: 0, length: bytes.byteLength };

  let duration = 0;
  let created = NaN;
  const mvhd = child(v, moov, 'mvhd');
  if (mvhd) {
    const ver = v.getUint8(mvhd.start);
    // Seconds since 1904-01-01.
    const secs = ver === 1 ? u64(v, mvhd.start + 4) : v.getUint32(mvhd.start + 4);
    if (secs > 0) created = (secs - 2082844800) * 1000;
    const ts = ver === 1 ? v.getUint32(mvhd.start + 20) : v.getUint32(mvhd.start + 12);
    const d = ver === 1 ? u64(v, mvhd.start + 24) : v.getUint32(mvhd.start + 16);
    duration = ts ? d / ts : 0;
  }

  const tracks: TrackInfo[] = [];
  for (const c of children(v, moov.start, moov.length)) {
    if (c.type !== 'trak') continue;
    const t = parseTrack(v, c);
    if (t) tracks.push(t);
  }

  const udta = child(v, moov, 'udta');
  const highlights = udta ? parseHighlights(v, udta) : [];
  const firmware = udta ? parseFirmware(v, udta) : '';

  return { duration, tracks, highlights, firmware, created };
}

/** Reads every sample of a track, a few at a time. */
export async function readSamples(
  src: ByteSource,
  track: TrackInfo,
  onProgress?: (p: number) => void,
): Promise<Uint8Array[]> {
  const n = track.offsets.length;
  const out: Uint8Array[] = new Array(n);
  const batch = 48;
  for (let i = 0; i < n; i += batch) {
    const jobs: Promise<void>[] = [];
    for (let k = i; k < Math.min(n, i + batch); k++) {
      jobs.push(
        src.read(track.offsets[k], track.sizes[k]).then((b) => {
          out[k] = b;
        }),
      );
    }
    await Promise.all(jobs);
    onProgress?.(Math.min(1, (i + batch) / n));
  }
  return out;
}
