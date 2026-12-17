# Trace: GoPro telemetry player

Plays GoPro MP4 files in the browser with a live telemetry overlay and maps.
Everything runs on your machine. Footage is never uploaded: the page reads the
GPMF metadata straight out of the file with a Web Worker, and the video plays
from a local object URL.

## Features

- **Five views**: HUD (video with gauges), Split (video beside the map), Map
  (full map with a picture-in-picture video), 3D (terrain chase camera) and
  Clean (video only).
- **Overlay widgets**: speedometer, altitude, grade and climb rate, G-meter,
  artificial horizon, heading tape, mini-map, elevation profile, clock, distance
  and coordinates. You can turn each one on or off, resize the overlay, pick an
  accent colour, or apply a preset (Drive, Ride, Minimal, Everything).
- **Maps** use OpenStreetMap data. Base styles are CARTO dark, light and
  voyager, Esri satellite, OpenTopoMap and plain OSM. The track can be
  coloured by speed, elevation or grade. The 3D view uses the AWS Terrain
  Tiles DEM.
- **Scrubber** with a speed, elevation or G graph and HiLight markers. Press
  `N` to jump to the next HiLight.
- **Export** the GPS track as GPX, CSV or GeoJSON.
- Supports HERO5 to HERO13 (GPS5 and GPS9), Karma and Fusion. Altitude is
  corrected to sea level with a bundled EGM96 geoid grid on cameras that report
  height above the ellipsoid.
- If the browser can't decode the video (some HEVC files), the telemetry
  still plays on a virtual clock.

Press `?` in the app for the keyboard shortcuts.

## Development

```bash
npm install
```

```bash
npm run dev
```

```bash
npm test
```

`node scripts/make-fixture.mjs` builds `test-fixtures/drive.mp4`: a
synthetic 90-second clip with GPMF telemetry, for trying the player without
real footage. It needs ffmpeg.

## Deploy

The project is a static Vite build (`npm run build` writes `dist/`), and
`vercel.json` configures it for Vercel.
