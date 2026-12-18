import type { LayerSpecification, StyleSpecification } from 'maplibre-gl';

export type MapStyleId = 'dark' | 'light' | 'streets' | 'satellite' | 'hybrid' | 'topo' | 'osm';

interface Common {
  label: string;
  dark: boolean;
  /** Small colour chip shown in the picker. */
  swatch: [string, string];
  /** Plain-text credit for the mini-map, which has no attribution control. */
  credit: string;
}

/** A complete vector style served by OpenFreeMap (free, no key, OSM data). */
interface VectorBase extends Common {
  kind: 'vector';
  url: string;
}

/** Raster tiles, optionally with the place and road labels of a vector style on top. */
interface RasterBase extends Common {
  kind: 'raster';
  tiles: string[];
  attribution: string;
  maxzoom: number;
  paint?: Record<string, number>;
  labels?: string;
}

export type BaseStyle = VectorBase | RasterBase;

const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const OFM = 'https://tiles.openfreemap.org/styles';
const ESRI_TILES = ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'];
const ESRI = 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community';

export const MAP_STYLES: Record<MapStyleId, BaseStyle> = {
  dark: {
    kind: 'vector',
    label: 'Dark',
    url: `${OFM}/dark`,
    dark: true,
    swatch: ['#111316', '#2e3238'],
    credit: '© OpenStreetMap · OpenFreeMap',
  },
  light: {
    kind: 'vector',
    label: 'Light',
    url: `${OFM}/positron`,
    dark: false,
    swatch: ['#f4f4f2', '#d4d4d0'],
    credit: '© OpenStreetMap · OpenFreeMap',
  },
  streets: {
    kind: 'vector',
    label: 'Streets',
    url: `${OFM}/liberty`,
    dark: false,
    swatch: ['#f3eee4', '#8cc0dd'],
    credit: '© OpenStreetMap · OpenFreeMap',
  },
  satellite: {
    kind: 'raster',
    label: 'Satellite',
    tiles: ESRI_TILES,
    attribution: ESRI,
    maxzoom: 19,
    dark: true,
    swatch: ['#2d3a26', '#6b6a4f'],
    paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.9 },
    credit: '© Esri, Maxar',
  },
  hybrid: {
    kind: 'raster',
    label: 'Hybrid',
    tiles: ESRI_TILES,
    attribution: ESRI,
    maxzoom: 19,
    dark: true,
    swatch: ['#2d3a26', '#e8e2c8'],
    paint: { 'raster-saturation': -0.1, 'raster-brightness-max': 0.85 },
    labels: `${OFM}/liberty`,
    credit: '© Esri, Maxar · OpenStreetMap',
  },
  topo: {
    kind: 'raster',
    label: 'Topo',
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    attribution: `${OSM}, SRTM | &copy; <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a> (CC-BY-SA)`,
    maxzoom: 17,
    dark: false,
    swatch: ['#e9e4c9', '#9bbf86'],
    credit: '© OpenStreetMap · OpenTopoMap',
  },
  osm: {
    kind: 'raster',
    label: 'OSM',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: OSM,
    maxzoom: 19,
    dark: false,
    swatch: ['#f2efe9', '#aad3df'],
    credit: '© OpenStreetMap',
  },
};

/** Older saved settings may name styles that no longer exist (the CARTO ones). */
export function normalizeStyleId(id: string): MapStyleId {
  if (id in MAP_STYLES) return id as MapStyleId;
  return id === 'voyager' ? 'streets' : 'dark';
}

/** Mapzen/Tilezen terrain tiles on AWS Open Data (Terrarium encoding). */
export const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];

const styleCache = new Map<string, Promise<StyleSpecification>>();

function fetchStyle(url: string): Promise<StyleSpecification> {
  let p = styleCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`Map style ${url} returned ${r.status}`);
      return r.json() as Promise<StyleSpecification>;
    });
    p.catch(() => styleCache.delete(url));
    styleCache.set(url, p);
  }
  return p;
}

/**
 * Builds the base map for a style id as a self-contained style document.
 * Vector styles come straight from OpenFreeMap; raster styles get a
 * background plus one raster layer, and for "hybrid" the labels of a vector
 * style restyled to read on imagery.
 */
export async function loadBaseStyle(id: MapStyleId): Promise<StyleSpecification> {
  const s = MAP_STYLES[id];
  if (s.kind === 'vector') return structuredClone(await fetchStyle(s.url));

  const style: StyleSpecification = {
    version: 8,
    sources: {
      base: { type: 'raster', tiles: s.tiles, tileSize: 256, maxzoom: s.maxzoom, attribution: s.attribution },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': s.dark ? '#0c0d0f' : '#e9e9e5' } },
      { id: 'base', type: 'raster', source: 'base', paint: s.paint ?? {} },
    ],
  };
  if (s.labels) {
    const lab = structuredClone(await fetchStyle(s.labels));
    style.glyphs = lab.glyphs;
    style.sprite = lab.sprite;
    Object.assign(style.sources, lab.sources);
    const keep = /^(label_|highway-name|water_name|waterway_line_label|airport)/;
    for (const l of lab.layers) {
      if (l.type !== 'symbol' || !keep.test(l.id)) continue;
      const layer = l as LayerSpecification & { paint?: Record<string, unknown> };
      layer.paint = {
        ...layer.paint,
        'text-color': '#ffffff',
        'text-halo-color': 'rgba(0,0,0,0.8)',
        'text-halo-width': 1.4,
      };
      style.layers.push(layer);
    }
  }
  return style;
}
