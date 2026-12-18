import { create } from 'zustand';

/**
 * Playback state lives in its own store because `t` changes every frame.
 * Components that only need occasional updates should select coarse values.
 */
interface PlaybackState {
  t: number;
  duration: number;
  playing: boolean;
  rate: number;
  muted: boolean;
  volume: number;
  /** 'ok' when the <video> decodes; 'unsupported' falls back to a virtual clock. */
  videoStatus: 'idle' | 'loading' | 'ok' | 'unsupported';
  /** Where to jump once the next clip has loaded (set when switching clips from the map). */
  pendingSeek: number | null;
  /** Start playing as soon as the next clip has loaded (auto-advance). */
  pendingPlay: boolean;
}

export const usePlayback = create<PlaybackState>(() => ({
  t: 0,
  duration: 0,
  playing: false,
  rate: 1,
  muted: false,
  volume: 1,
  videoStatus: 'idle',
  pendingSeek: null,
  pendingPlay: false,
}));

export const RATES = [0.25, 0.5, 1, 2, 4, 8, 16];

class Player {
  private video: HTMLVideoElement | null = null;
  private raf = 0;
  private last = 0;
  fps = 30;
  /** Called once when playback reaches the end of a clip. */
  onEnd: (() => void) | null = null;
  private endedFired = false;

  private ended() {
    if (this.endedFired) return;
    this.endedFired = true;
    this.onEnd?.();
  }

  /** The clip has loaded (or failed to decode): apply any pending seek / autoplay. */
  ready() {
    const { pendingSeek, pendingPlay } = usePlayback.getState();
    usePlayback.setState({ pendingSeek: null, pendingPlay: false });
    if (pendingSeek !== null) this.seek(pendingSeek);
    if (pendingPlay) this.play();
  }

  attach(v: HTMLVideoElement) {
    this.video = v;
    const s = usePlayback.getState();
    v.playbackRate = s.rate;
    v.muted = s.muted;
    v.volume = s.volume;
  }

  detach(v: HTMLVideoElement) {
    if (this.video === v) this.video = null;
  }

  private get usable() {
    return this.video && usePlayback.getState().videoStatus === 'ok' ? this.video : null;
  }

  reset(duration: number) {
    this.pause();
    this.endedFired = false;
    usePlayback.setState({ t: 0, duration, playing: false, videoStatus: 'loading' });
  }

  play() {
    this.endedFired = false;
    const s = usePlayback.getState();
    if (s.duration && s.t >= s.duration - 0.05) this.seek(0);
    const v = this.usable;
    if (v) {
      void v.play().catch(() => usePlayback.setState({ playing: false }));
    }
    usePlayback.setState({ playing: true });
    this.loop();
  }

  pause() {
    this.usable?.pause();
    usePlayback.setState({ playing: false });
  }

  toggle() {
    if (usePlayback.getState().playing) this.pause();
    else this.play();
  }

  seek(t: number) {
    const { duration } = usePlayback.getState();
    const clamped = Math.max(0, Math.min(duration || t, t));
    const v = this.usable;
    if (v) {
      if ('fastSeek' in v && Math.abs(v.currentTime - clamped) > 30 && usePlayback.getState().playing) v.fastSeek(clamped);
      else v.currentTime = clamped;
    }
    usePlayback.setState({ t: clamped });
    if (clamped < (duration || Infinity) - 0.1) this.endedFired = false;
  }

  step(dt: number) {
    this.seek(usePlayback.getState().t + dt);
  }

  frame(dir: 1 | -1) {
    this.pause();
    this.step(dir / (this.fps || 30));
  }

  setRate(rate: number) {
    usePlayback.setState({ rate });
    if (this.video) this.video.playbackRate = rate;
  }

  setMuted(muted: boolean) {
    usePlayback.setState({ muted });
    if (this.video) this.video.muted = muted;
  }

  setVolume(volume: number) {
    usePlayback.setState({ volume, muted: volume === 0 });
    if (this.video) {
      this.video.volume = volume;
      this.video.muted = volume === 0;
    }
  }

  /** One rAF loop drives `t` from the video, or advances a virtual clock. */
  private loop() {
    if (this.raf) return;
    this.last = performance.now();
    const tick = (now: number) => {
      const s = usePlayback.getState();
      const dt = (now - this.last) / 1000;
      this.last = now;
      const v = this.usable;
      if (v) {
        if (v.currentTime !== s.t) usePlayback.setState({ t: v.currentTime });
        if (v.paused && !v.seeking && s.playing && v.ended) {
          usePlayback.setState({ playing: false });
          this.ended();
        }
      } else if (s.playing) {
        const t = s.t + dt * s.rate;
        if (s.duration && t >= s.duration) {
          usePlayback.setState({ t: s.duration, playing: false });
          this.ended();
        } else usePlayback.setState({ t });
      }
      if (usePlayback.getState().playing || (v && !v.paused)) this.raf = requestAnimationFrame(tick);
      else this.raf = 0;
    };
    this.raf = requestAnimationFrame(tick);
  }

  /** Called from video events so `t` stays exact while paused or seeking. */
  sync() {
    const v = this.usable;
    const wasPlaying = usePlayback.getState().playing;
    if (v) usePlayback.setState({ t: v.currentTime, playing: !v.paused && !v.ended });
    // Only a clip that played to its end counts, not a seek to the last frame.
    if (v?.ended && wasPlaying) this.ended();
    if (v && !v.paused) this.loop();
  }
}

export const player = new Player();
