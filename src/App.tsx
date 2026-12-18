import { useEffect, useState, type CSSProperties } from 'react';
import { EmptyState } from './components/EmptyState';
import { Inspector } from './components/Inspector';
import { Stage, toggleFullscreen } from './components/Stage';
import { TopBar, VIEWS } from './components/TopBar';
import { Transport } from './components/Transport';
import { isVideoFile, loadFiles } from './lib/loader';
import { bisect } from './lib/sample';
import { RATES, player, usePlayback } from './state/playback';
import { useApp } from './state/store';

const SHORTCUTS: [string, string][] = [
  ['Space / K', 'Play / pause'],
  ['← / →', 'Back / forward 5 s'],
  ['J / L', 'Back / forward 15 s'],
  [', / .', 'Previous / next frame'],
  ['[ / ]', 'Slower / faster'],
  ['N', 'Next HiLight tag'],
  ['1 – 6', 'Travel · HUD · Split · Map · 3D · Clean'],
  ['H', 'Show / hide overlay widgets'],
  ['I', 'Toggle side panel'],
  ['M', 'Mute'],
  ['F', 'Fullscreen'],
  ['U', 'Metric / imperial'],
];

function useShortcuts(setHelp: (fn: (v: boolean) => boolean) => void) {
  useEffect(() => {
    let savedWidgets: ReturnType<typeof useApp.getState>['widgets'] | null = null;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
      const app = useApp.getState();
      const pb = usePlayback.getState();
      const hasFile = !!app.activeId;
      const k = e.key;
      if (k === '?') return setHelp((v) => !v);
      if (k === 'Escape') return setHelp(() => false);
      if (!hasFile) return;
      const tags = app.files.find((f) => f.id === app.activeId)?.telemetry?.highlights ?? [];
      switch (k) {
        case ' ':
        case 'k':
          if (target.tagName === 'BUTTON') (target as HTMLButtonElement).blur();
          player.toggle();
          break;
        case 'ArrowLeft':
          player.step(e.shiftKey ? -1 : -5);
          break;
        case 'ArrowRight':
          player.step(e.shiftKey ? 1 : 5);
          break;
        case 'j':
          player.step(-15);
          break;
        case 'l':
          player.step(15);
          break;
        case ',':
          player.frame(-1);
          break;
        case '.':
          player.frame(1);
          break;
        case '[':
          player.setRate(RATES[Math.max(0, RATES.indexOf(pb.rate) - 1)]);
          break;
        case ']':
          player.setRate(RATES[Math.min(RATES.length - 1, RATES.indexOf(pb.rate) + 1)]);
          break;
        case 'n': {
          const next = tags[bisect(tags, pb.t + 0.05) + 1];
          if (next !== undefined) player.seek(next);
          break;
        }
        case 'm':
          player.setMuted(!pb.muted);
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'i':
          app.set({ inspector: !app.inspector });
          break;
        case 'u':
          app.set({ units: app.units === 'metric' ? 'imperial' : 'metric' });
          break;
        case 'h': {
          const anyOn = Object.values(app.widgets).some(Boolean);
          if (anyOn) {
            savedWidgets = app.widgets;
            app.set({ widgets: Object.fromEntries(Object.keys(app.widgets).map((w) => [w, false])) as typeof app.widgets });
          } else if (savedWidgets) app.set({ widgets: savedWidgets });
          break;
        }
        case 'Home':
          player.seek(0);
          break;
        case 'End':
          player.seek(pb.duration);
          break;
        default: {
          const n = Number(k);
          if (n >= 1 && n <= VIEWS.length) app.set({ view: VIEWS[n - 1].id });
          else return;
        }
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [setHelp]);
}

function useDropZone() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []).filter(isVideoFile);
      if (files.length) loadFiles(files);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, []);
  return over;
}

export default function App() {
  const hasFiles = useApp((s) => s.files.length > 0);
  const inspector = useApp((s) => s.inspector);
  const accent = useApp((s) => s.accent);
  const [help, setHelp] = useState(false);
  const dragging = useDropZone();
  useShortcuts(setHelp);
  // On a phone the side panel covers the video: start with it closed.
  useEffect(() => {
    if (window.matchMedia('(max-width: 860px)').matches) useApp.getState().set({ inspector: false });
  }, []);

  return (
    <div className={`app${hasFiles ? ' has-files' : ''}${inspector && hasFiles ? ' with-inspector' : ''}`} style={{ '--accent': accent } as CSSProperties}>
      <TopBar onHelp={() => setHelp((v) => !v)} />
      {hasFiles ? (
        <>
          <Stage />
          {inspector && <Inspector />}
          <Transport />
        </>
      ) : (
        <EmptyState />
      )}
      {dragging && (
        <div className="drop-overlay">
          <div className="drop-overlay__box">
            <div className="drop-overlay__title">Release to open</div>
            <div className="drop-overlay__sub">MP4 / LRV · read locally, never uploaded</div>
          </div>
        </div>
      )}
      {help && (
        <div className="modal" onClick={() => setHelp(false)}>
          <div className="modal__box" onClick={(e) => e.stopPropagation()}>
            <div className="modal__head">
              <h2>Keyboard</h2>
              <button className="icon-btn" onClick={() => setHelp(false)} aria-label="Close">
                ✕
              </button>
            </div>
            <dl className="keys">
              {SHORTCUTS.map(([k, v]) => (
                <div key={k}>
                  <dt>
                    {k.split(' / ').map((part, i) => (
                      <span key={i}>
                        {i > 0 && <span className="dim"> / </span>}
                        <kbd>{part}</kbd>
                      </span>
                    ))}
                  </dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      )}
    </div>
  );
}
