import { useEffect, useRef, useState } from 'react';
import { bisect, sampleAt } from '../lib/sample';
import { UNITS, fmtNum, fmtTime } from '../lib/units';
import { RATES, player, usePlayback } from '../state/playback';
import { useApp, useTelemetry, type GraphChannel } from '../state/store';
import type { Telemetry } from '../telemetry/types';
import { Icon } from './Icons';
import { toggleFullscreen } from './Stage';

const CHANNELS: { id: GraphChannel; label: string }[] = [
  { id: 'speed', label: 'SPD' },
  { id: 'elevation', label: 'ELE' },
  { id: 'gforce', label: 'G' },
];

function drawGraph(canvas: HTMLCanvasElement, tel: Telemetry | null, duration: number, channel: GraphChannel, accent: string) {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // Minute grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  if (duration > 0) {
    const step = duration > 1800 ? 300 : duration > 600 ? 60 : duration > 120 ? 30 : 10;
    for (let s = step; s < duration; s += step) {
      const x = Math.round((s / duration) * w) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
  }

  const g = tel?.gps;
  const d = tel?.derived;
  if (!g || !d || duration <= 0) return;
  const n = g.t.length;

  const series: { values: (i: number) => number; color: string; fill: boolean; symmetric?: boolean }[] =
    channel === 'speed'
      ? [{ values: (i) => d.speedSmooth[i], color: accent, fill: true }]
      : channel === 'elevation'
        ? [{ values: (i) => d.altSmooth[i], color: '#3EE6FF', fill: true }]
        : [
            { values: (i) => d.gLat[i], color: accent, fill: false, symmetric: true },
            { values: (i) => d.gLong[i], color: '#3EE6FF', fill: false, symmetric: true },
          ];

  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    for (let i = 0; i < n; i++) {
      const v = s.values(i);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  if (channel === 'speed') lo = 0;
  if (channel === 'gforce') {
    const m = Math.max(0.3, Math.abs(lo), Math.abs(hi));
    lo = -m;
    hi = m;
  }
  if (channel === 'elevation') {
    const pad = Math.max(2, (hi - lo) * 0.1);
    lo -= pad;
    hi += pad;
  }
  const top = 6;
  const bottom = h - 2;
  const y = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);

  if (channel === 'gforce') {
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y(0)) + 0.5);
    ctx.lineTo(w, Math.round(y(0)) + 0.5);
    ctx.stroke();
  }

  for (const s of series) {
    // One point per pixel column (max of the bucket keeps peaks visible).
    const pts: [number, number][] = [];
    let i = 0;
    let lastGapX = -1;
    for (let x = 0; x <= w; x++) {
      const t0 = (x / w) * duration;
      const t1 = ((x + 1) / w) * duration;
      if (t1 < g.t[0] || t0 > g.t[n - 1]) continue;
      while (i < n - 1 && g.t[i] < t0) i++;
      let best = s.values(i);
      let j = i;
      while (j < n && g.t[j] < t1) {
        const v = s.values(j);
        if (Math.abs(v) > Math.abs(best)) best = v;
        j++;
      }
      if (i > 0 && g.t[i] - g.t[i - 1] > 3 && lastGapX !== x) {
        pts.push([NaN, NaN]);
        lastGapX = x;
      }
      pts.push([x, y(best)]);
    }
    if (!pts.length) continue;

    const path = new Path2D();
    let started = false;
    let firstX = 0;
    let lastX = 0;
    for (const [px, py] of pts) {
      if (Number.isNaN(px)) {
        started = false;
        continue;
      }
      if (!started) {
        path.moveTo(px, py);
        started = true;
        firstX = px;
      } else path.lineTo(px, py);
      lastX = px;
    }
    if (s.fill) {
      const area = new Path2D(path);
      area.lineTo(lastX, bottom);
      area.lineTo(firstX, bottom);
      area.closePath();
      const grad = ctx.createLinearGradient(0, top, 0, bottom);
      grad.addColorStop(0, hexA(s.color, 0.32));
      grad.addColorStop(1, hexA(s.color, 0.02));
      ctx.fillStyle = grad;
      ctx.fill(area);
    }
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 1.25;
    ctx.lineJoin = 'round';
    ctx.stroke(path);
  }
}

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function Scrubber() {
  const tel = useTelemetry();
  const duration = usePlayback((s) => s.duration);
  const t = usePlayback((s) => s.t);
  const channel = useApp((s) => s.graph);
  const accent = useApp((s) => s.accent);
  const units = useApp((s) => s.units);
  const canvas = useRef<HTMLCanvasElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const dragging = useRef(false);
  const wasPlaying = useRef(false);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const draw = () => drawGraph(c, tel, duration, channel, accent);
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(c);
    return () => ro.disconnect();
  }, [tel, duration, channel, accent]);

  const timeAt = (clientX: number) => {
    const r = wrap.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration;
  };

  const u = UNITS[units];
  const hs = hover !== null ? sampleAt(tel, hover) : null;
  const hoverValue = hs
    ? channel === 'speed'
      ? `${fmtNum(hs.speed * u.speed.factor)} ${u.speed.label}`
      : channel === 'elevation'
        ? `${fmtNum(hs.alt * u.alt.factor)} ${u.alt.label}`
        : `${Math.hypot(hs.gLat, hs.gLong).toFixed(2)} g`
    : '';
  const frac = duration > 0 ? t / duration : 0;

  return (
    <div
      ref={wrap}
      className="scrubber"
      onPointerDown={(e) => {
        if (!duration) return;
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        dragging.current = true;
        wasPlaying.current = usePlayback.getState().playing;
        if (wasPlaying.current) player.pause();
        player.seek(timeAt(e.clientX));
      }}
      onPointerMove={(e) => {
        const tt = timeAt(e.clientX);
        setHover(tt);
        if (dragging.current) player.seek(tt);
      }}
      onPointerUp={() => {
        dragging.current = false;
        if (wasPlaying.current) player.play();
      }}
      onPointerLeave={() => !dragging.current && setHover(null)}
      role="slider"
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={duration}
      aria-valuenow={t}
    >
      <canvas ref={canvas} className="scrubber__graph" />
      <div className="scrubber__played" style={{ width: `${frac * 100}%` }} />
      {tel?.highlights.map((h, i) => (
        <button
          key={i}
          className="scrubber__tag"
          style={{ left: `${(h / (duration || 1)) * 100}%` }}
          title={`HiLight ${fmtTime(h)}`}
          onPointerDown={(e) => {
            e.stopPropagation();
            player.seek(h);
          }}
        />
      ))}
      <div className="scrubber__head" style={{ left: `${frac * 100}%` }} />
      {hover !== null && duration > 0 && (
        <div className="scrubber__hover" style={{ left: `${(hover / duration) * 100}%` }}>
          <span>{fmtTime(hover)}</span>
          {hoverValue && <span className="accent">{hoverValue}</span>}
        </div>
      )}
      {!tel?.gps && duration > 0 && <div className="scrubber__empty">{tel ? 'No GPS data to graph' : ''}</div>}
    </div>
  );
}

export function Transport() {
  const playing = usePlayback((s) => s.playing);
  const t = usePlayback((s) => s.t);
  const duration = usePlayback((s) => s.duration);
  const rate = usePlayback((s) => s.rate);
  const muted = usePlayback((s) => s.muted);
  const volume = usePlayback((s) => s.volume);
  const channel = useApp((s) => s.graph);
  const set = useApp((s) => s.set);
  const tel = useTelemetry();

  const nextTag = (dir: 1 | -1) => {
    const tags = tel?.highlights ?? [];
    if (!tags.length) return;
    const i = bisect(tags, t + (dir > 0 ? 0.05 : -0.5));
    const target = dir > 0 ? tags[i + 1] : tags[i];
    if (target !== undefined) player.seek(target);
  };

  return (
    <footer className="transport">
      <div className="transport__left">
        <button className="play-btn" onClick={() => player.toggle()} title="Play / pause (Space)" disabled={!duration}>
          <Icon name={playing ? 'pause' : 'play'} size={20} />
        </button>
        <button className="icon-btn" onClick={() => player.frame(-1)} title="Previous frame (,)" disabled={!duration}>
          <Icon name="step-back" />
        </button>
        <button className="icon-btn" onClick={() => player.frame(1)} title="Next frame (.)" disabled={!duration}>
          <Icon name="step-fwd" />
        </button>
        <div className="timecode">
          <span>{fmtTime(t)}</span>
          <span className="dim">/ {fmtTime(duration)}</span>
        </div>
      </div>
      <Scrubber />
      <div className="transport__right">
        <div className="seg seg--sm" role="radiogroup" aria-label="Graph">
          {CHANNELS.map((c) => (
            <button key={c.id} className={channel === c.id ? 'is-on' : ''} onClick={() => set({ graph: c.id })} role="radio" aria-checked={channel === c.id}>
              {c.label}
            </button>
          ))}
        </div>
        {!!tel?.highlights.length && (
          <button className="icon-btn" title="Next HiLight (N)" onClick={() => nextTag(1)}>
            <Icon name="flag" />
          </button>
        )}
        <button
          className="rate-btn"
          title="Playback speed ([ / ])"
          onClick={() => player.setRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])}
          onContextMenu={(e) => {
            e.preventDefault();
            player.setRate(RATES[(RATES.indexOf(rate) - 1 + RATES.length) % RATES.length]);
          }}
        >
          {rate}×
        </button>
        <div className="volume">
          <button className="icon-btn" onClick={() => player.setMuted(!muted)} title="Mute (M)">
            <Icon name={muted || volume === 0 ? 'mute' : 'volume'} />
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => player.setVolume(Number(e.target.value))}
            aria-label="Volume"
          />
        </div>
        <button className="icon-btn" onClick={toggleFullscreen} title="Fullscreen (F)">
          <Icon name="fullscreen" />
        </button>
      </div>
    </footer>
  );
}
