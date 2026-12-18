import { useRef } from 'react';
import { loadFiles } from '../lib/loader';
import { useActiveFile, useApp, type ViewMode } from '../state/store';
import { Icon, Logo } from './Icons';

export const VIEWS: { id: ViewMode; label: string; hint: string }[] = [
  { id: 'travel', label: 'Travel', hint: 'Video with map, place and local time' },
  { id: 'hud', label: 'HUD', hint: 'Video with telemetry overlay' },
  { id: 'split', label: 'Split', hint: 'Video beside the map' },
  { id: 'map', label: 'Map', hint: 'Map with picture-in-picture video' },
  { id: 'chase', label: '3D', hint: '3D chase camera over terrain' },
  { id: 'clean', label: 'Clean', hint: 'Video only' },
];

export function OpenButton({ label = 'Open', primary = false }: { label?: string; primary?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className={primary ? 'btn btn--primary' : 'btn'} onClick={() => input.current?.click()}>
        <Icon name="upload" size={16} />
        <span className="btn__label">{label}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept="video/mp4,.mp4,.MP4,.lrv,.LRV,.mov,.MOV"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) loadFiles(e.target.files);
          e.target.value = '';
        }}
      />
    </>
  );
}

export function TopBar({ onHelp }: { onHelp: () => void }) {
  const file = useActiveFile();
  const view = useApp((s) => s.view);
  const units = useApp((s) => s.units);
  const inspector = useApp((s) => s.inspector);
  const set = useApp((s) => s.set);
  const tel = file?.telemetry;
  const v = tel?.video;

  return (
    <header className="topbar">
      <div className="topbar__left">
      <div className="topbar__brand">
        <Logo />
        <span className="wordmark">Trace</span>
      </div>

      {file && (
        <div className="file-chip" title={file.file.name}>
          <span className="file-chip__name">{file.file.name}</span>
          {tel && <span className="file-chip__meta">{tel.device}</span>}
          {v && v.height > 0 && (
            <span className="file-chip__meta">
              {v.height}p{Math.round(v.fps)}
              {/hvc1|hev1/.test(v.codec) ? ' · HEVC' : /avc1|avc3/.test(v.codec) ? ' · H.264' : ''}
            </span>
          )}
          {file.status === 'reading' && <span className="file-chip__meta"><span className="spinner" /> {Math.round(file.progress * 100)}%</span>}
        </div>
      )}
      </div>

      <nav className="seg views" aria-label="View">
        {VIEWS.map((m, i) => (
          <button
            key={m.id}
            className={view === m.id ? 'is-on' : ''}
            onClick={() => set({ view: m.id })}
            title={`${m.hint} (${i + 1})`}
            disabled={!file}
          >
            {m.label}
          </button>
        ))}
      </nav>

      <div className="topbar__right">
        <div className="seg seg--sm" aria-label="Units">
          <button className={units === 'metric' ? 'is-on' : ''} onClick={() => set({ units: 'metric' })}>
            KM
          </button>
          <button className={units === 'imperial' ? 'is-on' : ''} onClick={() => set({ units: 'imperial' })}>
            MI
          </button>
        </div>
        <button className="icon-btn topbar__keys" onClick={onHelp} title="Keyboard shortcuts (?)">
          <Icon name="keyboard" />
        </button>
        <OpenButton />
        <button className={`icon-btn${inspector ? ' is-on' : ''}`} onClick={() => set({ inspector: !inspector })} title="Toggle panel (I)">
          <Icon name="panel" />
        </button>
      </div>
    </header>
  );
}
