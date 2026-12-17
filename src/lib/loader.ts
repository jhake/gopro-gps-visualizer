import { useApp, type LoadedFile } from '../state/store';
import type { WorkerRequest, WorkerResponse } from '../telemetry/types';

let worker: Worker | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('../telemetry/worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (e: MessageEvent<WorkerResponse>) => {
    const m = e.data;
    const { updateFile } = useApp.getState();
    if (m.type === 'progress') updateFile(m.id, { phase: m.phase, progress: m.progress });
    else if (m.type === 'done') updateFile(m.id, { status: 'ready', telemetry: m.telemetry, progress: 1, phase: 'done' });
    else updateFile(m.id, { status: 'error', error: m.message });
  };
  return worker;
}

const VIDEO_EXT = /\.(mp4|lrv|mov|360)$/i;

export function isVideoFile(f: File) {
  return VIDEO_EXT.test(f.name) || f.type.startsWith('video/');
}

let seq = 0;

/** Registers files and starts telemetry extraction. Nothing leaves the browser. */
export function loadFiles(list: FileList | File[]) {
  const files = Array.from(list)
    .filter(isVideoFile)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  if (!files.length) return 0;
  const entries: LoadedFile[] = files.map((file) => ({
    id: `f${Date.now().toString(36)}${(seq++).toString(36)}`,
    file,
    url: URL.createObjectURL(file),
    status: 'reading',
    phase: 'index',
    progress: 0,
    telemetry: null,
  }));
  const { addFiles, setActive } = useApp.getState();
  addFiles(entries);
  setActive(entries[0].id);
  const w = getWorker();
  for (const f of entries) {
    const msg: WorkerRequest = { type: 'extract', id: f.id, file: f.file, geoidUrl: `${import.meta.env.BASE_URL}egm96-1deg.bin` };
    w.postMessage(msg);
  }
  return entries.length;
}
