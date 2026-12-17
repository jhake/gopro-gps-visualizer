/// <reference lib="webworker" />
import { extractTelemetry } from './extract';
import { geoidFromGrid, type Geoid } from './geo';
import { blobSource } from './mp4';
import type { Telemetry, WorkerRequest, WorkerResponse } from './types';

let geoid: Promise<Geoid | null> | null = null;

function loadGeoid(url: string) {
  geoid ??= fetch(url)
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.statusText))))
    .then(geoidFromGrid)
    .catch(() => null);
  return geoid;
}

function transferables(t: Telemetry): Transferable[] {
  const out: Transferable[] = [];
  for (const group of [t.gps, t.derived, t.imu]) {
    if (!group) continue;
    for (const v of Object.values(group)) if (ArrayBuffer.isView(v)) out.push(v.buffer as ArrayBuffer);
  }
  return out;
}

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const msg = e.data;
  if (msg.type !== 'extract') return;
  const post = (r: WorkerResponse, transfer: Transferable[] = []) => (self as DedicatedWorkerGlobalScope).postMessage(r, transfer);
  try {
    const telemetry = await extractTelemetry(blobSource(msg.file), {
      loadGeoid: () => loadGeoid(msg.geoidUrl),
      onProgress: (phase, progress) => post({ type: 'progress', id: msg.id, phase, progress }),
    });
    post({ type: 'done', id: msg.id, telemetry }, transferables(telemetry));
  } catch (err) {
    post({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) });
  }
};
