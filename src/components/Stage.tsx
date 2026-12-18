import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MAP_STYLES, normalizeStyleId } from '../lib/mapStyles';
import { player, usePlayback } from '../state/playback';
import { useActiveFile, useApp } from '../state/store';
import { Hud, type Rect } from './Hud';
import { Icon } from './Icons';
import { TravelInfo } from './TravelInfo';

const TrackMap = lazy(() => import('./TrackMap'));

function useSize(ref: React.RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    ro.observe(el);
    setSize({ width: el.clientWidth, height: el.clientHeight });
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

function VideoPane() {
  const file = useActiveFile();
  const view = useApp((s) => s.view);
  const set = useApp((s) => s.set);
  const videoStatus = usePlayback((s) => s.videoStatus);
  const pane = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const size = useSize(pane);
  const [dims, setDims] = useState({ w: 16, h: 9 });
  const [noPicture, setNoPicture] = useState(false);
  const tel = file?.telemetry ?? null;
  const pip = view === 'map' || view === 'chase';

  // Attach the element to the shared player.
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    player.attach(v);
    return () => player.detach(v);
  }, []);

  // New file: reset clock.
  useEffect(() => {
    setNoPicture(false);
    player.reset(0);
    if (!file) usePlayback.setState({ videoStatus: 'idle' });
  }, [file?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Telemetry arrives later than the video; use it as a fallback duration and frame rate.
  useEffect(() => {
    if (!tel) return;
    if (tel.video?.fps) player.fps = tel.video.fps;
    if (tel.video?.width) setDims((d) => (d.w === 16 ? { w: tel.video!.width, h: tel.video!.height } : d));
    const s = usePlayback.getState();
    if (!s.duration && tel.duration) usePlayback.setState({ duration: tel.duration });
  }, [tel]);

  const onMeta = () => {
    const v = video.current!;
    if (v.videoWidth) setDims({ w: v.videoWidth, h: v.videoHeight });
    setNoPicture(v.videoWidth === 0);
    usePlayback.setState({ duration: v.duration || tel?.duration || 0, videoStatus: 'ok' });
    player.sync();
    player.ready();
  };

  const onError = () => {
    if (!file) return;
    usePlayback.setState({ videoStatus: 'unsupported', duration: tel?.duration || usePlayback.getState().duration });
    player.ready();
  };

  const scale = Math.min(size.width / dims.w, size.height / dims.h) || 0;
  const rect: Rect = {
    width: dims.w * scale,
    height: dims.h * scale,
    left: (size.width - dims.w * scale) / 2,
    top: (size.height - dims.h * scale) / 2,
  };
  const codec = tel?.video?.codec ?? '';
  const hevc = /hvc1|hev1/.test(codec);

  return (
    <div
      ref={pane}
      className={`pane pane--video${pip ? ' is-pip' : ''}`}
      onClick={(e) => {
        if (pip) set({ view: 'hud' });
        else if (e.target === e.currentTarget || (e.target as HTMLElement).tagName === 'VIDEO') player.toggle();
      }}
      onDoubleClick={(e) => {
        if (!pip && (e.target as HTMLElement).tagName === 'VIDEO') toggleFullscreen();
      }}
      title={pip ? 'Click to make the video the main view' : undefined}
    >
      <video
        ref={video}
        src={file?.url}
        playsInline
        preload="auto"
        onLoadedMetadata={onMeta}
        onError={onError}
        onPlay={() => player.sync()}
        onPause={() => player.sync()}
        onSeeked={() => player.sync()}
        onEnded={() => player.sync()}
        onRateChange={() => player.sync()}
      />
      {(videoStatus === 'unsupported' || noPicture) && file && (
        <div className="video-fallback">
          <Icon name="warn" size={22} />
          <div>
            <strong>{hevc ? 'This browser can’t decode HEVC (H.265) video.' : 'This browser can’t decode this video.'}</strong>
            <p>
              {videoStatus === 'unsupported'
                ? 'Telemetry still plays on its own clock.'
                : 'Audio and telemetry still play.'}{' '}
              {hevc && 'Safari, or Chrome/Edge on hardware with HEVC decoding, can show the picture.'}
            </p>
          </div>
        </div>
      )}
      {!pip && (view === 'hud' || view === 'split') && <Hud rect={rect} exclude={view === 'split' ? ['minimap'] : []} />}
      {view === 'travel' && <Hud rect={rect} only={['stamp']} />}
      {pip && (
        <div className="pip-badge">
          <Icon name="fit" size={14} />
        </div>
      )}
    </div>
  );
}

export function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}

function MapPane() {
  const view = useApp((s) => s.view);
  const pane = useRef<HTMLDivElement>(null);
  const size = useSize(pane);
  const active = view === 'split' || view === 'map' || view === 'chase' || view === 'travel';
  const overlay = view === 'map' || view === 'chase';
  return (
    <div ref={pane} className="pane pane--map">
      <Suspense fallback={<div className="map-loading" />}>
        <TrackMap variant="main" chase={view === 'chase'} active={active} />
      </Suspense>
      {overlay && <Hud rect={{ left: 0, top: 0, width: size.width, height: Math.max(0, size.height - 22) }} exclude={['minimap', 'coords']} />}
    </div>
  );
}

/** Dashcam behaviour: when a clip plays to the end, carry on with the next one. */
function useAutoAdvance() {
  useEffect(() => {
    player.onEnd = () => {
      const st = useApp.getState();
      if (!st.autoNext) return;
      const i = st.files.findIndex((f) => f.id === st.activeId);
      const next = st.files[i + 1];
      if (!next) return;
      usePlayback.setState({ pendingPlay: true, pendingSeek: null });
      st.setActive(next.id);
    };
    return () => {
      player.onEnd = null;
    };
  }, []);
}

export function Stage() {
  const view = useApp((s) => s.view);
  const lightMap = useApp((s) => !MAP_STYLES[normalizeStyleId(s.mapStyle)].dark);
  useAutoAdvance();
  return (
    <main className={`stage stage--${view}${lightMap ? ' stage--light-map' : ''}`}>
      <VideoPane />
      <MapPane />
      {view === 'travel' && <TravelInfo />}
    </main>
  );
}
