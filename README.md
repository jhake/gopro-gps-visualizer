# Trace: GoPro telemetry player

Plays GoPro MP4 files in the browser with a live telemetry overlay and maps.
Everything runs on your machine. Footage is never uploaded: the page reads the
GPMF metadata straight out of the file with a Web Worker, and the video plays
from a local object URL.

## Features

- **Six views**: Travel (video, map, place name and local time), HUD (video
  with gauges), Split (video beside the map), Map (full map with a
  picture-in-picture video), 3D (terrain chase camera) and Clean (video only).
- **Travel / dashcam use**: the Travel view and the dashcam stamp show the
  date, local time, coordinates and place name. Load a whole trip at once and
  the clips play back to back, the other clips' routes are drawn on the map,
  and a clip without a GPS fix borrows the position of the nearest clip in
  time, marked as approximate.
- **Click the map to seek**: point at the route to see when you were there,
  and click to jump to that moment. Clicking another clip's route opens that
  clip at that point.
- **GPS cleanup**: fixes that are 2D, imprecise, below ground or physically
  unreachable from the rest of the track are dropped, so a camera that
  starts recording before it has a lock (or inside a car or building) doesn't
  draw positions hundreds of kilometres away. Short out-and-back glitches are
  removed, the rest is smoothed with a Kalman filter (forward and backward
  pass), and gaps of up to a minute are bridged by moving between the fixes on
  either side.
- **Overlay widgets**: speedometer, altitude, grade and climb rate, G-meter,
  artificial horizon, heading tape, mini-map, elevation profile, clock, distance
  and coordinates. You can turn each one on or off, resize the overlay, pick an
  accent colour, or apply a preset (Drive, Ride, Minimal, Everything).
- **Maps** use OpenStreetMap data and need no API key. Base styles are
  OpenFreeMap dark, light and streets, Esri satellite (with or without
  labels), OpenTopoMap and plain OSM. The track can be coloured by speed,
  elevation or grade. The 3D view uses the AWS Terrain Tiles DEM.
- **Place names** come from OpenStreetMap's Nominatim service: only the
  coordinates, rounded to a grid of about 150 m, are sent, at most once a second, and
  results are cached in the browser. Turn it off in the panel's View tab.
- **Times** are shown in the time zone where the footage was filmed (or this
  device's zone, or UTC), using the GPS clock.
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
