import { useEffect, useRef, useState } from 'react';

/**
 * Reverse geocoding with OpenStreetMap's Nominatim. Only coordinates are sent,
 * never footage. Its usage policy allows at most one request per second and
 * asks clients to cache, so requests are queued, spaced out, de-duplicated on
 * a ~150 m grid and remembered in localStorage. Only the grid cell's centre is
 * sent, not the exact position.
 */

export interface Place {
  /** Most specific named area: neighbourhood, suburb, village… */
  area: string;
  /** District or borough, when it adds something ("Haeundae-gu"). */
  district: string;
  /** City or town. */
  city: string;
  region: string;
  country: string;
  /** ISO 3166-1 alpha-2, upper case. */
  countryCode: string;
  road: string;
  /** A named landmark at the spot (beach, park, station…), if any. */
  landmark: string;
}

const ENDPOINT = 'https://nominatim.openstreetmap.org/reverse';
const STORE_KEY = 'trace-places-v1';
const GRID = 0.0015;
const MAX_ENTRIES = 800;
const SPACING_MS = 1100;

type Entry = { p: Place | null; at: number };

const lang = (typeof navigator !== 'undefined' ? [...(navigator.languages ?? [navigator.language])] : [])
  .concat('en')
  .filter((l, i, a) => l && a.indexOf(l) === i)
  .join(',');

const cache = new Map<string, Entry>();
try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) for (const [k, v] of JSON.parse(raw) as [string, Entry][]) cache.set(k, v);
} catch {
  /* storage unavailable or corrupt: start empty */
}

let saveTimer = 0;
function persist() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    try {
      const entries = [...cache.entries()].filter(([, v]) => v.p).slice(-MAX_ENTRIES);
      localStorage.setItem(STORE_KEY, JSON.stringify(entries));
    } catch {
      /* quota: not important */
    }
  }, 1000);
}

export const cellKey = (lat: number, lon: number) => `${Math.round(lat / GRID)}:${Math.round(lon / GRID)}|${lang}`;

let busy = false;
let lastAt = 0;
let backoffUntil = 0;
/** Only the most recent request waits; older ones are dropped when playback moves on. */
let waiting: { key: string; lat: number; lon: number } | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const l of listeners) l();
}

async function pump() {
  if (busy || !waiting) return;
  const wait = Math.max(lastAt + SPACING_MS, backoffUntil) - Date.now();
  if (wait > 0) {
    setTimeout(pump, wait);
    return;
  }
  const job = waiting;
  waiting = null;
  if (cache.has(job.key)) return pump();
  busy = true;
  lastAt = Date.now();
  try {
    const url = `${ENDPOINT}?format=jsonv2&addressdetails=1&zoom=17&lat=${job.lat.toFixed(5)}&lon=${job.lon.toFixed(5)}&accept-language=${encodeURIComponent(lang)}`;
    const r = await fetch(url, { headers: { Accept: 'application/json' } });
    if (r.status === 429 || r.status >= 500) {
      backoffUntil = Date.now() + 30_000;
    } else {
      const j = r.ok ? await r.json() : null;
      cache.set(job.key, { p: j && !j.error ? toPlace(j) : null, at: Date.now() });
      persist();
    }
  } catch {
    backoffUntil = Date.now() + 10_000;
  } finally {
    busy = false;
    emit();
    void pump();
  }
}

interface NominatimResult {
  name?: string;
  category?: string;
  type?: string;
  address?: Record<string, string>;
}

const LANDMARK_CATEGORIES = new Set(['tourism', 'leisure', 'natural', 'historic', 'railway', 'aeroway', 'amenity', 'place']);

function toPlace(j: NominatimResult): Place {
  const a = j.address ?? {};
  const city = a.city ?? a.town ?? a.village ?? a.municipality ?? a.county ?? '';
  const district = a.city_district ?? a.borough ?? a.district ?? '';
  const area = a.neighbourhood ?? a.quarter ?? a.suburb ?? a.hamlet ?? (district || a.village || a.town || '');
  const road = a.road ?? a.pedestrian ?? a.footway ?? a.path ?? '';
  const landmark = j.name && j.category && LANDMARK_CATEGORIES.has(j.category) && j.name !== road ? j.name : '';
  return {
    area: area === city ? '' : area,
    district: district === area || district === city ? '' : district,
    city,
    region: a.state ?? a.province ?? a.region ?? '',
    country: a.country ?? '',
    countryCode: (a.country_code ?? '').toUpperCase(),
    road,
    landmark,
  };
}

/** Cached place for a coordinate, or undefined when it has not been looked up yet. */
export function cachedPlace(lat: number, lon: number): Place | null | undefined {
  return cache.get(cellKey(lat, lon))?.p;
}

export function requestPlace(lat: number, lon: number) {
  const key = cellKey(lat, lon);
  if (cache.has(key) || waiting?.key === key) return;
  waiting = { key, lat: Math.round(lat / GRID) * GRID, lon: Math.round(lon / GRID) * GRID };
  void pump();
}

/**
 * Place name for a position. Waits for the position to settle for a moment
 * before asking, so scrubbing doesn't fire a request per frame.
 */
export function usePlace(lat: number | undefined, lon: number | undefined, enabled: boolean) {
  const valid = enabled && lat !== undefined && lon !== undefined && Number.isFinite(lat) && Number.isFinite(lon);
  const key = valid ? cellKey(lat, lon) : '';
  const [, bump] = useState(0);

  useEffect(() => {
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    return () => void listeners.delete(l);
  }, []);

  useEffect(() => {
    if (!key || cache.has(key)) return;
    const id = setTimeout(() => requestPlace(lat!, lon!), 350);
    return () => clearTimeout(id);
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // While the next cell is being looked up, keep showing the last name if it
  // was found nearby, so the label doesn't blink as you move along.
  const last = useRef<{ p: Place; lat: number; lon: number } | null>(null);
  if (!key) return { place: null, loading: false };
  const hit = cache.get(key);
  if (hit?.p) last.current = { p: hit.p, lat: lat!, lon: lon! };
  if (hit) return { place: hit.p, loading: false };
  const l = last.current;
  const near = l && Math.abs(l.lat - lat!) < 0.015 && Math.abs(l.lon - lon!) < 0.015;
  return { place: near ? l.p : null, loading: true };
}

/** "Haeundae-gu, Busan" style one-liner, most specific first. */
export function placeLine(p: Place | null, parts = 2): string {
  if (!p) return '';
  const seq = [p.landmark, p.area, p.district, p.city, p.region, p.country].filter(Boolean);
  return [...new Set(seq)].slice(0, parts).join(', ');
}
