import maplibregl, { type ExpressionSpecification, type GeoJSONSource, type LngLatBoundsLike } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { useEffect, useRef, useState } from 'react';
import { ELEV_RAMP, GRADE_RAMP, SPEED_RAMP, rampColor } from '../lib/colors';
import { DEM_TILES, MAP_STYLES } from '../lib/mapStyles';
import { sampleAt } from '../lib/sample';
import { usePlayback } from '../state/playback';
import { useApp, useTelemetry, type MapStyleId, type TrackColor } from '../state/store';
import { angleDiff } from '../telemetry/geo';
import type { Telemetry } from '../telemetry/types';
import { Icon } from './Icons';

interface Props {
  variant: 'main' | 'mini';
  /** Main map only: 3D chase camera. */
  chase?: boolean;
  /** Main map only: whether the pane is on screen. */
  active?: boolean;
}

const EMPTY_LINE: Feature = { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } };
const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] };

function gradientFor(tel: Telemetry, mode: TrackColor, accent: string): ExpressionSpecification {
  const g = tel.gps!;
  const d = tel.derived!;
  const n = g.t.length;
  if (mode === 'solid' || n < 2) return ['interpolate', ['linear'], ['line-progress'], 0, accent, 1, accent];
  let lo = Infinity;
  let hi = -Infinity;
  const value = (i: number) => (mode === 'speed' ? d.speedSmooth[i] : mode === 'elevation' ? d.altSmooth[i] : d.grade[i]);
  if (mode === 'grade') {
    lo = -15;
    hi = 15;
  } else {
    for (let i = 0; i < n; i++) {
      const v = value(i);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
    if (mode === 'speed') lo = 0;
  }
  const ramp = mode === 'speed' ? SPEED_RAMP : mode === 'elevation' ? ELEV_RAMP : GRADE_RAMP;
  const stops: (number | string)[] = [];
  const count = Math.min(n, 400);
  let last = -1;
  for (let k = 0; k < count; k++) {
    const i = Math.round((k / (count - 1)) * (n - 1));
    const p = d.pathFrac[i];
    if (p <= last + 1e-6) continue;
    last = p;
    stops.push(p, rampColor(ramp, (value(i) - lo) / (hi - lo || 1)));
  }
  if (stops.length < 4 || stops[0] !== 0) stops.unshift(0, stops[1] ?? accent);
  if (stops.length < 4) stops.push(1, stops[1]);
  return ['interpolate', ['linear'], ['line-progress'], ...stops] as ExpressionSpecification;
}

function veilFor(p: number, dark: boolean): ExpressionSpecification {
  const clear = 'rgba(0,0,0,0)';
  const dim = dark ? 'rgba(10,10,12,0.62)' : 'rgba(255,255,255,0.62)';
  return ['step', ['line-progress'], clear, Math.min(0.999999, Math.max(0.000001, p)), dim];
}

function setBase(map: maplibregl.Map, id: MapStyleId) {
  const s = MAP_STYLES[id];
  if (map.getLayer('base')) map.removeLayer('base');
  if (map.getSource('base')) map.removeSource('base');
  map.addSource('base', { type: 'raster', tiles: s.tiles, tileSize: 256, maxzoom: s.maxzoom, attribution: s.attribution });
  map.addLayer({ id: 'base', type: 'raster', source: 'base', paint: s.paint ?? {} }, map.getLayer('hillshade') ? 'hillshade' : 'track-casing');
  map.setPaintProperty('bg', 'background-color', s.dark ? '#0c0d0f' : '#e9e9e5');
  map.setPaintProperty('track-casing', 'line-color', s.dark ? '#000000' : '#ffffff');
}

function boundsOf(tel: Telemetry): LngLatBoundsLike | null {
  const b = tel.summary.bounds;
  if (!b) return null;
  return [
    [b[0], b[1]],
    [b[2], b[3]],
  ];
}

export default function TrackMap({ variant, chase = false, active = true }: Props) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markerRef = useRef<maplibregl.Marker | null>(null);
  const [ready, setReady] = useState(false);
  const tel = useTelemetry();
  const mapStyle = useApp((s) => s.mapStyle);
  const trackColor = useApp((s) => s.trackColor);
  const accent = useApp((s) => s.accent);
  const follow = useApp((s) => s.follow);
  const headingUp = useApp((s) => s.headingUp);
  const terrain = useApp((s) => s.terrain);
  const set = useApp((s) => s.set);
  const fitted = useRef<Telemetry | null>(null);
  const cam = useRef({ bearing: 0, zoom: 16, t: -1 });
  const mini = variant === 'mini';
  const dark = MAP_STYLES[mapStyle].dark;

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: {
        version: 8,
        sources: {},
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0c0d0f' } }],
      },
      center: [0, 20],
      zoom: 1.5,
      attributionControl: mini ? false : { compact: true },
      interactive: !mini,
      fadeDuration: 0,
      maxPitch: 80,
      dragRotate: !mini,
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;

    const markerEl = document.createElement('div');
    markerEl.className = `pos-marker${mini ? ' pos-marker--mini' : ''}`;
    markerEl.innerHTML = '<div class="pos-marker__cone"></div><div class="pos-marker__dot"></div>';
    markerRef.current = new maplibregl.Marker({ element: markerEl, rotationAlignment: 'map', pitchAlignment: 'map' });

    map.on('load', () => {
      map.addSource('track', { type: 'geojson', data: EMPTY_LINE, lineMetrics: true });
      map.addSource('points', { type: 'geojson', data: EMPTY_FC });
      map.addLayer({
        id: 'track-casing',
        type: 'line',
        source: 'track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#000', 'line-opacity': 0.55, 'line-width': mini ? 6 : ['interpolate', ['linear'], ['zoom'], 8, 5, 16, 10] },
      });
      map.addLayer({
        id: 'track',
        type: 'line',
        source: 'track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-width': mini ? 3.5 : ['interpolate', ['linear'], ['zoom'], 8, 2.5, 16, 5.5], 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, '#D4FF3A', 1, '#D4FF3A'] },
      });
      map.addLayer({
        id: 'track-veil',
        type: 'line',
        source: 'track',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-width': mini ? 4 : ['interpolate', ['linear'], ['zoom'], 8, 3, 16, 6.5], 'line-gradient': veilFor(0, true) },
      });
      map.addLayer({
        id: 'points',
        type: 'circle',
        source: 'points',
        paint: {
          'circle-radius': ['match', ['get', 'kind'], 'start', 5, 'end', 5, 4],
          'circle-color': ['match', ['get', 'kind'], 'start', '#ffffff', 'end', '#0c0d0f', '#ffffff'],
          'circle-stroke-width': 2,
          'circle-stroke-color': ['match', ['get', 'kind'], 'end', '#ffffff', 'hl', '#0c0d0f', '#0c0d0f'],
        },
      });
      setBase(map, useApp.getState().mapStyle);
      setReady(true);
    });

    if (!mini) {
      map.on('dragstart', () => useApp.getState().follow && useApp.getState().set({ follow: false }));
    }

    const ro = new ResizeObserver(() => map.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      markerRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
  }, [mini]);

  // Base layer.
  useEffect(() => {
    const map = mapRef.current;
    if (ready && map) setBase(map, mapStyle);
  }, [ready, mapStyle]);

  // Track geometry and colouring.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const track = map.getSource('track') as GeoJSONSource;
    const points = map.getSource('points') as GeoJSONSource;
    const g = tel?.gps;
    if (!tel || !g) {
      track.setData(EMPTY_LINE);
      points.setData(EMPTY_FC);
      markerRef.current?.remove();
      return;
    }
    const coords: [number, number][] = [];
    for (let i = 0; i < g.t.length; i++) coords.push([g.lon[i], g.lat[i]]);
    track.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
    const feats: Feature[] = [
      { type: 'Feature', properties: { kind: 'start' }, geometry: { type: 'Point', coordinates: coords[0] } },
      { type: 'Feature', properties: { kind: 'end' }, geometry: { type: 'Point', coordinates: coords[coords.length - 1] } },
    ];
    for (const h of tel.highlights) {
      const s = sampleAt(tel, h);
      if (s) feats.push({ type: 'Feature', properties: { kind: 'hl' }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } });
    }
    points.setData({ type: 'FeatureCollection', features: feats });
    markerRef.current?.setLngLat(coords[0]).addTo(map);
  }, [ready, tel]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tel?.gps) return;
    map.setPaintProperty('track', 'line-gradient', gradientFor(tel, trackColor, accent));
  }, [ready, tel, trackColor, accent]);

  useEffect(() => {
    markerRef.current?.getElement().style.setProperty('--marker', accent);
  }, [accent]);

  // Terrain + interaction for the chase camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || mini) return;
    if (chase) {
      if (!map.getSource('dem')) {
        map.addSource('dem', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
        map.addSource('dem-hs', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 15 });
      }
      if (map.getLayer('hillshade')) map.removeLayer('hillshade');
      {
        map.addLayer(
          {
            id: 'hillshade',
            type: 'hillshade',
            source: 'dem-hs',
            paint: dark
              ? { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': 'rgba(0,0,0,0.65)', 'hillshade-highlight-color': 'rgba(255,255,255,0.22)', 'hillshade-accent-color': 'rgba(0,0,0,0.3)' }
              : { 'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': 'rgba(40,40,50,0.5)', 'hillshade-highlight-color': 'rgba(255,255,255,0.4)', 'hillshade-accent-color': 'rgba(0,0,0,0.15)' },
          },
          'track-casing',
        );
      }
      map.setTerrain({ source: 'dem', exaggeration: terrain });
      map.setSky({
        'sky-color': dark ? '#0b0c10' : '#cfd8e3',
        'horizon-color': dark ? '#1a1d24' : '#eef2f6',
        'fog-color': dark ? '#0b0c10' : '#e6eaef',
        'fog-ground-blend': 0.6,
        'horizon-fog-blend': 0.6,
        'sky-horizon-blend': 0.6,
        'atmosphere-blend': 0,
      });
      map.dragPan.disable();
      map.scrollZoom.disable();
      map.dragRotate.disable();
      map.touchZoomRotate.disable();
      map.doubleClickZoom.disable();
      cam.current.t = -1;
    } else {
      map.setTerrain(null);
      if (map.getLayer('hillshade')) map.removeLayer('hillshade');
      map.dragPan.enable();
      map.scrollZoom.enable();
      map.dragRotate.enable();
      map.touchZoomRotate.enable();
      map.doubleClickZoom.enable();
      if (map.getPitch() > 0) map.easeTo({ pitch: 0, bearing: headingUp ? map.getBearing() : 0, duration: 500 });
    }
    // headingUp intentionally not a dependency: only affects the exit animation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, chase, mini, terrain, dark]);

  // Fit to the track when it first becomes visible.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tel?.gps || !active) return;
    if (fitted.current === tel) return;
    const b = boundsOf(tel);
    if (!b) return;
    const fit = () => {
      if (!map.getContainer().clientWidth) return false;
      map.resize();
      map.fitBounds(b, { padding: mini ? 24 : 60, duration: 0, maxZoom: mini ? 15.5 : 16.5 });
      cam.current.zoom = map.getZoom();
      fitted.current = tel;
      return true;
    };
    if (!fit()) {
      const id = setTimeout(fit, 50);
      return () => clearTimeout(id);
    }
  }, [ready, tel, active, mini]);

  // Per-frame updates: marker, progress veil, camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tel?.gps) return;
    let lastP = -1;
    const update = (t: number) => {
      if (!active) return;
      const s = sampleAt(tel, t);
      if (!s) return;
      markerRef.current?.setLngLat([s.lon, s.lat]).setRotation(s.heading);
      markerRef.current?.getElement().classList.toggle('is-stale', !s.live);
      if (Math.abs(s.pathFrac - lastP) > 0.0004) {
        lastP = s.pathFrac;
        map.setPaintProperty('track-veil', 'line-gradient', veilFor(s.pathFrac, dark));
      }
      const c = cam.current;
      const jump = c.t < 0 || Math.abs(t - c.t) > 1.5;
      const dt = jump ? 1 : Math.min(0.25, Math.abs(t - c.t));
      c.t = t;
      if (mini) {
        map.jumpTo({ center: [s.lon, s.lat], bearing: headingUp ? s.heading : 0, zoom: 15.2 });
      } else if (chase) {
        const kmh = s.speed * 3.6;
        const targetZoom = Math.max(14.6, Math.min(17.2, 17.2 - kmh / 55));
        c.bearing = jump ? s.heading : c.bearing + angleDiff(c.bearing, s.heading) * Math.min(1, dt * 2.5);
        c.zoom = jump ? targetZoom : c.zoom + (targetZoom - c.zoom) * Math.min(1, dt * 1.2);
        const h = map.getContainer().clientHeight;
        map.jumpTo({ center: [s.lon, s.lat], bearing: c.bearing, pitch: 64, zoom: c.zoom, padding: { top: h * 0.38, bottom: 0, left: 0, right: 0 } });
      } else if (useApp.getState().follow) {
        const opts: maplibregl.JumpToOptions = { center: [s.lon, s.lat], padding: { top: 0, bottom: 0, left: 0, right: 0 } };
        if (useApp.getState().headingUp) {
          c.bearing = jump ? s.heading : c.bearing + angleDiff(c.bearing, s.heading) * Math.min(1, dt * 2.5);
          opts.bearing = c.bearing;
        }
        map.jumpTo(opts);
      }
    };
    update(usePlayback.getState().t);
    return usePlayback.subscribe((st, prev) => {
      if (st.t !== prev.t) update(st.t);
    });
  }, [ready, tel, chase, mini, headingUp, active, dark, follow]);

  const fitTrack = () => {
    const map = mapRef.current;
    const b = tel && boundsOf(tel);
    if (!map || !b) return;
    set({ follow: false });
    map.fitBounds(b, { padding: 60, duration: 600, bearing: 0, pitch: 0 });
  };

  const noGps = tel && !tel.gps;

  return (
    <div className={`trackmap trackmap--${variant}${chase ? ' trackmap--chase' : ''}`}>
      <div ref={el} className="trackmap__canvas" />
      {!mini && !chase && tel?.gps && (
        <div className="map-tools">
          <button className="icon-btn" title="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
            <Icon name="plus" />
          </button>
          <button className="icon-btn" title="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
            <Icon name="minus" />
          </button>
          <span className="map-tools__sep" />
          <button className={`icon-btn${follow ? ' is-on' : ''}`} title="Follow position" onClick={() => set({ follow: !follow })}>
            <Icon name="crosshair" />
          </button>
          <button
            className={`icon-btn${headingUp ? ' is-on' : ''}`}
            title="Heading up"
            onClick={() => {
              set({ headingUp: !headingUp });
              if (headingUp) mapRef.current?.easeTo({ bearing: 0, duration: 400 });
            }}
          >
            <Icon name="compass" />
          </button>
          <button className="icon-btn" title="Fit whole track" onClick={fitTrack}>
            <Icon name="fit" />
          </button>
        </div>
      )}
      {!mini && chase && tel?.gps && (
        <div className="map-badge">
          <span className="dot" /> 3D chase · terrain ×{terrain.toFixed(1)}
        </div>
      )}
      {noGps && !mini && (
        <div className="map-empty">
          <div className="map-empty__title">No GPS in this clip</div>
          <p>
            The camera didn’t record a position. GPS may have been off, had no satellite lock, or the model has no GPS
            receiver (HERO12 Black). Motion data still plays.
          </p>
        </div>
      )}
    </div>
  );
}
