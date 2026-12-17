/**
 * GPMF (GoPro Metadata Format) decoder.
 *
 * GPMF is a KLV stream: 4-byte FourCC key, 1-byte type, 1-byte struct size,
 * 2-byte repeat count, then `size * repeat` bytes of big-endian data padded to
 * 32 bits. Type 0 means the payload is itself a nested KLV list. Devices
 * (DEVC) contain streams (STRM); inside a stream, metadata such as SCAL and
 * TYPE is "sticky" and applies to the data key that follows it.
 */

export interface StreamSample {
  /** The data FourCC, e.g. GPS5 or ACCL. */
  key: string;
  /** Raw values, one array per sample, already divided by SCAL. */
  rows: number[][];
  /** Sticky metadata collected in the same STRM. */
  meta: Record<string, number[] | string>;
}

export interface Payload {
  device: string;
  streams: StreamSample[];
}

const SIZES: Record<string, number> = {
  b: 1, B: 1, c: 1, s: 2, S: 2, l: 4, L: 4, f: 4, d: 8, j: 8, J: 8, q: 4, Q: 8, F: 4, G: 16, U: 16,
};

/** Keys whose values we keep as metadata rather than treat as the stream's data. */
const META_KEYS = new Set([
  'STMP', 'TSMP', 'STNM', 'SIUN', 'UNIT', 'SCAL', 'TYPE', 'ORIN', 'ORIO', 'MTRX', 'TMPC', 'TICK', 'TOCK',
  'GPSF', 'GPSU', 'GPSP', 'GPSA', 'EMPT', 'RMRK', 'DVID', 'DVNM', 'TIMO', 'QUAN', 'VERS', 'FWVS',
]);

/** Streams we decode into numbers; everything else is skipped cheaply. */
const WANTED = new Set(['GPS5', 'GPS9', 'ACCL', 'GRAV', 'GYRO', 'CORI']);

/** Expands TYPE strings such as "f[3]L" into "fffL". */
export function expandType(t: string): string {
  return t.replace(/(.)\[(\d+)\]/g, (_, c: string, n: string) => c.repeat(Number(n)));
}

function readScalar(v: DataView, o: number, t: string): number {
  switch (t) {
    case 'b': return v.getInt8(o);
    case 'B': return v.getUint8(o);
    case 'c': return v.getUint8(o);
    case 's': return v.getInt16(o);
    case 'S': return v.getUint16(o);
    case 'l': return v.getInt32(o);
    case 'L': return v.getUint32(o);
    case 'f': return v.getFloat32(o);
    case 'd': return v.getFloat64(o);
    case 'j': return Number(v.getBigInt64(o));
    case 'J': return Number(v.getBigUint64(o));
    case 'q': return v.getInt32(o) / 65536;
    case 'Q': return Number(v.getBigInt64(o)) / 2 ** 32;
    default: return NaN;
  }
}

function readString(v: DataView, o: number, len: number): string {
  let s = '';
  for (let i = 0; i < len; i++) {
    const c = v.getUint8(o + i);
    if (c === 0) break;
    s += String.fromCharCode(c);
  }
  return s;
}

function fourcc(v: DataView, o: number): string {
  return String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
}

/** Decodes a numeric KLV payload into rows of numbers. */
function readRows(v: DataView, o: number, type: string, size: number, repeat: number, complex: string): number[][] {
  const rows: number[][] = [];
  if (type === '?') {
    const fields = expandType(complex);
    let bytes = 0;
    for (const f of fields) bytes += SIZES[f] ?? 0;
    if (!bytes || bytes > size) return rows;
    for (let r = 0; r < repeat; r++) {
      const row: number[] = [];
      let p = o + r * size;
      for (const f of fields) {
        row.push(readScalar(v, p, f));
        p += SIZES[f] ?? 0;
      }
      rows.push(row);
    }
    return rows;
  }
  const es = SIZES[type];
  if (!es) return rows;
  const per = Math.max(1, Math.floor(size / es));
  for (let r = 0; r < repeat; r++) {
    const row = new Array<number>(per);
    for (let k = 0; k < per; k++) row[k] = readScalar(v, o + r * size + k * es, type);
    rows.push(row);
  }
  return rows;
}

function applyScale(rows: number[][], scal: number[] | undefined) {
  if (!scal || !scal.length) return;
  for (const row of rows) {
    for (let k = 0; k < row.length; k++) {
      const s = scal.length === 1 ? scal[0] : scal[k];
      if (s) row[k] /= s;
    }
  }
}

function parseStream(v: DataView, start: number, end: number, out: StreamSample[]) {
  const meta: Record<string, number[] | string> = {};
  let o = start;
  while (o + 8 <= end) {
    const key = fourcc(v, o);
    const type = String.fromCharCode(v.getUint8(o + 4));
    const size = v.getUint8(o + 5);
    const repeat = v.getUint16(o + 6);
    const len = size * repeat;
    const data = o + 8;
    const next = data + ((len + 3) & ~3);
    if (data + len > end) break;

    if (key === 'TYPE' || type === 'c' || type === 'F' || type === 'U') {
      if (type === 'F') {
        meta[key] = fourcc(v, data);
      } else {
        meta[key] = readString(v, data, len);
      }
    } else if (META_KEYS.has(key)) {
      const rows = readRows(v, data, type, size, repeat, '');
      meta[key] = rows.flat();
    } else if (WANTED.has(key)) {
      const rows = readRows(v, data, type, size, repeat, (meta.TYPE as string) ?? '');
      applyScale(rows, meta.SCAL as number[] | undefined);
      out.push({ key, rows, meta: { ...meta } });
    }
    o = next;
  }
}

/** Parses one GPMF payload (normally one second of telemetry). */
export function parsePayload(bytes: Uint8Array): Payload[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const result: Payload[] = [];
  let o = 0;
  const end = bytes.byteLength;
  while (o + 8 <= end) {
    const key = fourcc(v, o);
    const size = v.getUint8(o + 5);
    const repeat = v.getUint16(o + 6);
    const len = size * repeat;
    const next = o + 8 + ((len + 3) & ~3);
    if (o + 8 + len > end) break;
    if (key === 'DEVC') {
      const payload: Payload = { device: '', streams: [] };
      let p = o + 8;
      const devEnd = o + 8 + len;
      while (p + 8 <= devEnd) {
        const k = fourcc(v, p);
        const t = String.fromCharCode(v.getUint8(p + 4));
        const s = v.getUint8(p + 5);
        const r = v.getUint16(p + 6);
        const l = s * r;
        if (p + 8 + l > devEnd) break;
        if (k === 'DVNM' && t === 'c') payload.device = readString(v, p + 8, l);
        else if (k === 'STRM') parseStream(v, p + 8, p + 8 + l, payload.streams);
        p += 8 + ((l + 3) & ~3);
      }
      result.push(payload);
    }
    o = next;
  }
  return result;
}

/** Splits a raw concatenated GPMF stream into its top-level DEVC payloads. */
export function splitPayloads(bytes: Uint8Array): Uint8Array[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: Uint8Array[] = [];
  let o = 0;
  while (o + 8 <= bytes.byteLength) {
    const len = v.getUint8(o + 5) * v.getUint16(o + 6);
    const next = o + 8 + ((len + 3) & ~3);
    if (next > bytes.byteLength) break;
    out.push(bytes.subarray(o, next));
    o = next;
  }
  return out;
}

/** GPSU strings look like "220920132938.299" (yymmddhhmmss.sss). */
export function parseGpsu(s: string): number {
  const m = /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2}(?:\.\d+)?)/.exec(s.trim());
  if (!m) return NaN;
  const [, yy, mo, dd, hh, mi, ss] = m;
  const sec = parseFloat(ss);
  return Date.UTC(2000 + Number(yy), Number(mo) - 1, Number(dd), Number(hh), Number(mi), Math.floor(sec), Math.round((sec % 1) * 1000));
}
