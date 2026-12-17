import type { MapStyleId } from '../state/store';

export interface BaseStyle {
  label: string;
  tiles: string[];
  attribution: string;
  maxzoom: number;
  dark: boolean;
  /** Small colour chip shown in the picker. */
  swatch: [string, string];
  paint?: Record<string, number>;
}

const OSM = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const CARTO = `${OSM} &copy; <a href="https://carto.com/attributions" target="_blank" rel="noreferrer">CARTO</a>`;
const carto = (path: string) => ['a', 'b', 'c', 'd'].map((s) => `https://${s}.basemaps.cartocdn.com/${path}/{z}/{x}/{y}@2x.png`);

export const MAP_STYLES: Record<MapStyleId, BaseStyle> = {
  dark: {
    label: 'Dark',
    tiles: carto('dark_all'),
    attribution: CARTO,
    maxzoom: 20,
    dark: true,
    swatch: ['#0e0f12', '#2a2c31'],
  },
  light: {
    label: 'Light',
    tiles: carto('light_all'),
    attribution: CARTO,
    maxzoom: 20,
    dark: false,
    swatch: ['#f2f2ef', '#d6d6d2'],
  },
  voyager: {
    label: 'Voyager',
    tiles: carto('rastertiles/voyager'),
    attribution: CARTO,
    maxzoom: 20,
    dark: false,
    swatch: ['#f6efe4', '#9cc3d5'],
  },
  satellite: {
    label: 'Satellite',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    maxzoom: 19,
    dark: true,
    swatch: ['#2d3a26', '#6b6a4f'],
    paint: { 'raster-saturation': -0.15, 'raster-brightness-max': 0.9 },
  },
  topo: {
    label: 'Topo',
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    attribution: `${OSM}, SRTM | &copy; <a href="https://opentopomap.org" target="_blank" rel="noreferrer">OpenTopoMap</a> (CC-BY-SA)`,
    maxzoom: 17,
    dark: false,
    swatch: ['#e9e4c9', '#9bbf86'],
  },
  osm: {
    label: 'OSM',
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: OSM,
    maxzoom: 19,
    dark: false,
    swatch: ['#f2efe9', '#aad3df'],
  },
};

/** Mapzen/Tilezen terrain tiles on AWS Open Data (Terrarium encoding). */
export const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
