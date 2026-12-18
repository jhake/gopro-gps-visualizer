import maplibregl, {
  type ExpressionSpecification,
  type GeoJSONSource,
  type LayerSpecification,
  type LngLatBoundsLike,
  type StyleSpecification,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Feature, FeatureCollection } from 'geojson';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ELEV_RAMP, GRADE_RAMP, SPEED_RAMP, rampColor } from '../lib/colors';
import { DEM_TILES, MAP_STYLES, loadBaseStyle, type MapStyleId } from '../lib/mapStyles';
import { BRIDGE_GAP, bisect, sampleAt } from '../lib/sample';
import { fmtClock, fmtTime } from '../lib/units';
import { clipTime, clipZone, whereAt } from '../lib/where';
import { player, usePlayback } from '../state/playback';
import { useApp, useTelemetry, type TrackColor } from '../state/store';
import { angleDiff } from '../telemetry/geo';
import type { GpsSeries, Telemetry } from '../telemetry/types';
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
  const dim = dark ? 'rgba(10,10,12,0.5)' : 'rgba(255,255,255,0.55)';
  return ['step', ['line-progress'], clear, Math.min(0.999999, Math.max(0.000001, p)), dim];
}

/**
 * Splits a track into separate lines wherever the GPS dropped out for a
 * while, so gaps are not drawn as straight lines across the map.
 */
function trackLines(tel: Telemetry, step = 1): number[][][] {
  const g = tel.gps!;
  const lines: number[][][] = [];
  let cur: number[][] = [];
  for (let i = 0; i < g.t.length; i += step) {
    if (cur.length && g.t[i] - g.t[Math.max(0, i - step)] > 20) {
      if (cur.length > 1) lines.push(cur);
      cur = [];
    }
    cur.push([g.lon[i], g.lat[i]]);
  }
  if (cur.length > 1) lines.push(cur);
  return lines;
}

/** Adds the route layers on top of a base style. */
function withOverlay(base: StyleSpecification, mini: boolean, dark: boolean): StyleSpecification {
  const style = { ...base, sources: { ...base.sources }, layers: [...base.layers] };
  style.sources.trip = { type: 'geojson', data: EMPTY_FC };
  style.sources.track = { type: 'geojson', data: EMPTY_LINE, lineMetrics: true };
  style.sources.points = { type: 'geojson', data: EMPTY_FC };
  const w = (a: number, b: number): ExpressionSpecification | number => (mini ? b * 0.75 : ['interpolate', ['linear'], ['zoom'], 8, a, 16, b]);
  const lines: LayerSpecification[] = [
    {
      id: 'trip-line',
      type: 'line',
      source: 'trip',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: {
        'line-color': dark ? 'rgba(235,235,230,0.38)' : 'rgba(20,20,24,0.38)',
        'line-width': w(1.5, 3.5),
        'line-dasharray': [1.5, 1.5],
      },
    },
    {
      id: 'track-casing',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': dark ? '#000000' : '#ffffff', 'line-opacity': 0.6, 'line-width': w(5, 10) },
    },
    {
      id: 'track',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': w(2.5, 5.5), 'line-gradient': ['interpolate', ['linear'], ['line-progress'], 0, '#D4FF3A', 1, '#D4FF3A'] },
    },
    {
      id: 'track-veil',
      type: 'line',
      source: 'track',
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-width': w(3, 6.5), 'line-gradient': veilFor(0, dark) },
    },
  ];
  // On top of everything in the base map, road names and shields included:
  // the route is what you came to see.
  style.layers.push(...lines);
  if (!mini) {
    // Invisible, wide copies of the lines so they're easy to hover and click.
    style.layers.push(
      { id: 'trip-hit', type: 'line', source: 'trip', layout: { 'line-cap': 'round' }, paint: { 'line-width': 22, 'line-opacity': 0 } },
      { id: 'track-hit', type: 'line', source: 'track', layout: { 'line-cap': 'round' }, paint: { 'line-width': 22, 'line-opacity': 0 } },
    );
  }
  style.layers.push({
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
  return style;
}

/**
 * Index of the fix nearest a map point. Where the route passes the same spot
 * more than once, prefer the pass nearest in time to `now` (when given).
 */
function nearestIndex(g: GpsSeries, lng: number, lat: number, now: number): number {
  const kx = Math.cos((lat * Math.PI) / 180);
  const n = g.t.length;
  const d2 = new Float64Array(n);
  let best = 0;
  for (let i = 0; i < n; i++) {
    const dx = (g.lon[i] - lng) * kx;
    const dy = g.lat[i] - lat;
    d2[i] = dx * dx + dy * dy;
    if (d2[i] < d2[best]) best = i;
  }
  if (!Number.isFinite(now)) return best;
  // Anything within ~10 m of the closest counts as "the same spot".
  const tol = (Math.sqrt(d2[best]) + 10 / 111195) ** 2;
  let pick = best;
  for (let i = 0; i < n; i++) if (d2[i] <= tol && Math.abs(g.t[i] - now) < Math.abs(g.t[pick] - now)) pick = i;
  return pick;
}

function pinLabel(tel: Telemetry, t: number, clip: string | null): string {
  const ms = clipTime(tel, t);
  const when = Number.isFinite(ms) ? fmtClock(ms, clipZone(tel, useApp.getState().timeZone)) : fmtTime(t, false);
  return clip ? `${clip.replace(/\.[^.]+$/, '')} · ${when}` : when;
}

const BARE: StyleSpecification = {
  version: 8,
  sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#0c0d0f' } }],
};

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
  /** Bumped every time a style finishes loading; overlay effects re-run on it. */
  const [epoch, setEpoch] = useState(0);
  const [styleError, setStyleError] = useState(false);
  const tel = useTelemetry();
  const files = useApp((s) => s.files);
  const activeId = useApp((s) => s.activeId);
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
  const ready = epoch > 0;

  // Create the map once.
  useEffect(() => {
    if (!el.current) return;
    const map = new maplibregl.Map({
      container: el.current,
      style: BARE,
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

    map.on('style.load', () => {
      if (map.getSource('track')) setEpoch((e) => e + 1);
    });

    if (!mini) {
      map.on('dragstart', () => useApp.getState().follow && useApp.getState().set({ follow: false }));

      // Point at the route to see when you were there; click to jump to that moment.
      const pinEl = document.createElement('div');
      pinEl.className = 'hover-pin';
      pinEl.innerHTML = '<i></i><span></span>';
      const pin = new maplibregl.Marker({ element: pinEl, anchor: 'center' });
      let pinShown = false;
      const hideHover = () => {
        if (pinShown) pin.remove();
        pinShown = false;
        map.getCanvas().style.cursor = '';
      };
      const hit = (p: maplibregl.Point, lngLat: maplibregl.LngLat) => {
        const layers = ['track-hit', 'trip-hit'].filter((l) => map.getLayer(l));
        if (!layers.length) return null;
        const feats = map.queryRenderedFeatures(
          [
            [p.x - 4, p.y - 4],
            [p.x + 4, p.y + 4],
          ],
          { layers },
        );
        if (!feats.length) return null;
        const st = useApp.getState();
        // The clip on screen wins over the faint lines of the others.
        const own = feats.some((f) => f.layer.id === 'track-hit');
        const id = own ? st.activeId : (feats[0].properties?.id as string | undefined);
        const file = st.files.find((f) => f.id === id);
        const g = file?.telemetry?.gps;
        if (!file || !g) return null;
        const now = own ? usePlayback.getState().t : NaN;
        const i = nearestIndex(g, lngLat.lng, lngLat.lat, now);
        return { file, i, own };
      };
      let raf = 0;
      map.on('mousemove', (e) => {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(() => {
          const h = hit(e.point, e.lngLat);
          if (!h) return hideHover();
          const tel = h.file.telemetry!;
          const g = tel.gps!;
          map.getCanvas().style.cursor = 'pointer';
          pin.setLngLat([g.lon[h.i], g.lat[h.i]]);
          (pinEl.lastChild as HTMLElement).textContent = pinLabel(tel, g.t[h.i], h.own ? null : h.file.file.name);
          if (!pinShown) pin.addTo(map);
          pinShown = true;
        });
      });
      map.getCanvas().addEventListener('mouseleave', hideHover);
      map.on('click', (e) => {
        const h = hit(e.point, e.lngLat);
        if (!h) return;
        const t = h.file.telemetry!.gps!.t[h.i];
        if (h.own) player.seek(t);
        else {
          usePlayback.setState({ pendingSeek: t });
          useApp.getState().setActive(h.file.id);
        }
        hideHover();
      });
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

  // Base style: fetch, add the route layers, swap in. Latest request wins.
  const styleReq = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const req = ++styleReq.current;
    const apply = (base: StyleSpecification) => {
      if (req !== styleReq.current || mapRef.current !== map) return;
      map.setStyle(withOverlay(base, mini, dark), { diff: false });
      // MapLibre opens the compact attribution until the first drag; on a small
      // pane it covers the map, so start it folded (the (i) button opens it).
      map.once('idle', () => {
        map.getContainer().querySelector('.maplibregl-ctrl-attrib.maplibregl-compact')?.classList.remove('maplibregl-compact-show');
      });
    };
    loadBaseStyle(mapStyle as MapStyleId)
      .then((s) => {
        setStyleError(false);
        apply(s);
      })
      .catch(() => {
        setStyleError(true);
        apply(BARE);
      });
  }, [mapStyle, mini, dark]);

  // Track geometry.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const track = map.getSource('track') as GeoJSONSource | undefined;
    const points = map.getSource('points') as GeoJSONSource | undefined;
    if (!track || !points) return;
    const g = tel?.gps;
    if (!tel || !g) {
      track.setData(EMPTY_LINE);
      points.setData(EMPTY_FC);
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
  }, [epoch, ready, tel]);

  // The rest of the trip: every other loaded clip with GPS, faint and clickable.
  const tripKey = files.map((f) => `${f.id}:${f.telemetry?.gps ? 1 : 0}`).join(',');
  const trip = useMemo<FeatureCollection>(() => {
    const feats: Feature[] = [];
    for (const f of files) {
      if (f.id === activeId || !f.telemetry?.gps) continue;
      const step = Math.max(1, Math.floor(f.telemetry.gps.t.length / 1500));
      const lines = trackLines(f.telemetry, step);
      if (lines.length) feats.push({ type: 'Feature', properties: { id: f.id, name: f.file.name }, geometry: { type: 'MultiLineString', coordinates: lines } });
    }
    return { type: 'FeatureCollection', features: feats };
  }, [tripKey, activeId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    (map.getSource('trip') as GeoJSONSource | undefined)?.setData(trip);
  }, [epoch, ready, trip]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tel?.gps || !map.getLayer('track')) return;
    map.setPaintProperty('track', 'line-gradient', gradientFor(tel, trackColor, accent));
  }, [epoch, ready, tel, trackColor, accent]);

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
      // Shade the ground, under roads and labels where the style has them.
      const layers = map.getStyle().layers;
      const before = layers.find((l) => /^(tunnel|road|bridge|building|highway)/.test(l.id))?.id ?? 'trip-line';
      map.addLayer(
        {
          id: 'hillshade',
          type: 'hillshade',
          source: 'dem-hs',
          paint: dark
            ? { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': 'rgba(0,0,0,0.65)', 'hillshade-highlight-color': 'rgba(255,255,255,0.22)', 'hillshade-accent-color': 'rgba(0,0,0,0.3)' }
            : { 'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': 'rgba(40,40,50,0.5)', 'hillshade-highlight-color': 'rgba(255,255,255,0.4)', 'hillshade-accent-color': 'rgba(0,0,0,0.15)' },
        },
        before,
      );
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
  }, [epoch, ready, chase, mini, terrain, dark]);

  // Fit to the track when it first becomes visible.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !active || !tel) return;
    if (fitted.current === tel) return;
    let b = boundsOf(tel);
    if (!b) {
      // No GPS in this clip: zoom to where a neighbouring clip puts it.
      const st = useApp.getState();
      const w = whereAt(tel, 0, st.files, st.activeId);
      if (w.kind === 'neighbour') {
        const near: [number, number] = [w.lon, w.lat];
        const d = 0.004;
        b = [
          [near[0] - d, near[1] - d * 0.8],
          [near[0] + d, near[1] + d * 0.8],
        ];
      }
    }
    if (!b) {
      // Otherwise show the rest of the trip, if any.
      const all = trip.features.flatMap((f) => (f.geometry.type === 'MultiLineString' ? f.geometry.coordinates.flat() : []));
      if (!all.length) return;
      const xs = all.map((c) => c[0]);
      const ys = all.map((c) => c[1]);
      b = [
        [Math.min(...xs), Math.min(...ys)],
        [Math.max(...xs), Math.max(...ys)],
      ];
    }
    const bounds = b;
    const fit = () => {
      if (!map.getContainer().clientWidth) return false;
      map.resize();
      map.fitBounds(bounds, { padding: mini ? 24 : 60, duration: 0, maxZoom: mini ? 15.5 : 16.5 });
      cam.current.zoom = map.getZoom();
      fitted.current = tel;
      return true;
    };
    if (!fit()) {
      const id = setTimeout(fit, 50);
      return () => clearTimeout(id);
    }
  }, [ready, tel, active, mini, trip]);

  // Per-frame updates: marker, progress veil, camera.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !tel) return;
    const marker = markerRef.current!;
    let lastP = -1;
    let shown = false;
    const update = (t: number) => {
      if (!active) return;
      if (!tel.gps) {
        // No fix anywhere in this clip: a hollow marker where a neighbouring clip was.
        const st = useApp.getState();
        const w = whereAt(tel, t, st.files, st.activeId);
        if (w.kind === 'neighbour') {
          marker.setLngLat([w.lon, w.lat]).setRotation(0);
          marker.getElement().classList.add('is-stale', 'is-approx');
          if (!shown) marker.addTo(map);
          shown = true;
          if (!mini && useApp.getState().follow) map.jumpTo({ center: [w.lon, w.lat] });
        } else if (shown) {
          marker.remove();
          shown = false;
        }
        return;
      }
      marker.getElement().classList.remove('is-approx');
      const s = sampleAt(tel, t);
      if (!s) return;
      // Short GPS gaps: glide between the fixes either side. Long ones: wait on
      // the nearest real fix rather than invent minutes of movement.
      let lat = s.lat;
      let lon = s.lon;
      if (!s.live && s.gap > BRIDGE_GAP) {
        const g = tel.gps;
        const i = Math.max(0, bisect(g.t, t));
        const j = Math.min(g.t.length - 1, i + 1);
        const k = t - g.t[i] <= g.t[j] - t ? i : j;
        lat = g.lat[k];
        lon = g.lon[k];
      }
      marker.setLngLat([lon, lat]).setRotation(s.heading);
      marker.getElement().classList.toggle('is-stale', !s.live);
      if (!shown) {
        marker.addTo(map);
        shown = true;
      }
      if (map.getLayer('track-veil') && Math.abs(s.pathFrac - lastP) > 0.0004) {
        lastP = s.pathFrac;
        map.setPaintProperty('track-veil', 'line-gradient', veilFor(s.pathFrac, dark));
      }
      const c = cam.current;
      const jump = c.t < 0 || Math.abs(t - c.t) > 1.5;
      const dt = jump ? 1 : Math.min(0.25, Math.abs(t - c.t));
      c.t = t;
      if (mini) {
        map.jumpTo({ center: [lon, lat], bearing: headingUp ? s.heading : 0, zoom: 15.2 });
      } else if (chase) {
        const kmh = s.speed * 3.6;
        const targetZoom = Math.max(14.6, Math.min(17.2, 17.2 - kmh / 55));
        c.bearing = jump ? s.heading : c.bearing + angleDiff(c.bearing, s.heading) * Math.min(1, dt * 2.5);
        c.zoom = jump ? targetZoom : c.zoom + (targetZoom - c.zoom) * Math.min(1, dt * 1.2);
        const h = map.getContainer().clientHeight;
        map.jumpTo({ center: [lon, lat], bearing: c.bearing, pitch: 64, zoom: c.zoom, padding: { top: h * 0.38, bottom: 0, left: 0, right: 0 } });
      } else if (useApp.getState().follow) {
        const opts: maplibregl.JumpToOptions = { center: [lon, lat], padding: { top: 0, bottom: 0, left: 0, right: 0 } };
        if (useApp.getState().headingUp) {
          c.bearing = jump ? s.heading : c.bearing + angleDiff(c.bearing, s.heading) * Math.min(1, dt * 2.5);
          opts.bearing = c.bearing;
        }
        map.jumpTo(opts);
      }
    };
    update(usePlayback.getState().t);
    const unsub = usePlayback.subscribe((st, prev) => {
      if (st.t !== prev.t) update(st.t);
    });
    return () => {
      unsub();
      marker.remove();
    };
  }, [epoch, ready, tel, chase, mini, headingUp, active, dark, follow]);

  const fitTrack = () => {
    const map = mapRef.current;
    const b = tel && boundsOf(tel);
    if (!map || !b) return;
    set({ follow: false });
    map.fitBounds(b, { padding: 60, duration: 600, bearing: 0, pitch: 0 });
  };

  const noGps = tel && !tel.gps;
  const otherClipsWithGps = trip.features.length > 0;

  return (
    <div className={`trackmap trackmap--${variant}${chase ? ' trackmap--chase' : ''}`}>
      <div ref={el} className="trackmap__canvas" />
      {!mini && !chase && (tel?.gps || otherClipsWithGps) && (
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
          {tel?.gps && (
            <button className="icon-btn" title="Fit whole track" onClick={fitTrack}>
              <Icon name="fit" />
            </button>
          )}
        </div>
      )}
      {!mini && chase && tel?.gps && (
        <div className="map-badge">
          <span className="dot" /> 3D chase · terrain ×{terrain.toFixed(1)}
        </div>
      )}
      {styleError && !mini && <div className="map-note">Couldn’t load the map tiles. Check your connection or pick another map style.</div>}
      {noGps && !mini && !otherClipsWithGps && (
        <div className="map-empty">
          <div className="map-empty__title">{tel.gpsStats.samples ? 'No GPS fix in this clip' : 'No GPS in this clip'}</div>
          <p>
            {tel.gpsStats.samples
              ? 'The camera recorded GPS, but never had a reliable satellite fix, so there is no position to show. This is common right after switching on, or when the camera sits inside a car or bus.'
              : 'The camera didn’t record a position. GPS may have been off, or the model has no GPS receiver (HERO12 Black).'}{' '}
            Load the clips recorded before and after it to see roughly where it was.
          </p>
        </div>
      )}
    </div>
  );
}
