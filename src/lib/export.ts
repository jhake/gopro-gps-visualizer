import type { Telemetry } from '../telemetry/types';

function download(name: string, mime: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const base = (name: string) => name.replace(/\.[^.]+$/, '');
const iso = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : '');
const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);

export function exportGpx(tel: Telemetry, fileName: string) {
  const g = tel.gps;
  if (!g) return;
  const pts: string[] = [];
  for (let i = 0; i < g.t.length; i++) {
    const time = iso(g.utc[i]);
    pts.push(
      `      <trkpt lat="${g.lat[i].toFixed(7)}" lon="${g.lon[i].toFixed(7)}"><ele>${g.alt[i].toFixed(2)}</ele>${
        time ? `<time>${time}</time>` : ''
      }<extensions><speed>${g.speed[i].toFixed(2)}</speed></extensions></trkpt>`,
    );
  }
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trace" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(fileName)}</name>${tel.summary.startUtc ? `<time>${iso(tel.summary.startUtc)}</time>` : ''}</metadata>
  <trk>
    <name>${esc(fileName)}</name>
    <src>${esc(tel.device)}</src>
    <trkseg>
${pts.join('\n')}
    </trkseg>
  </trk>
</gpx>
`;
  download(`${base(fileName)}.gpx`, 'application/gpx+xml', gpx);
}

export function exportCsv(tel: Telemetry, fileName: string) {
  const g = tel.gps;
  const d = tel.derived;
  if (!g || !d) return;
  const rows = ['video_time_s,utc,lat,lon,alt_m,speed_mps,heading_deg,grade_pct,vspeed_mps,g_lat,g_long,distance_m,dop,fix'];
  for (let i = 0; i < g.t.length; i++) {
    rows.push(
      [
        g.t[i].toFixed(3),
        iso(g.utc[i]),
        g.lat[i].toFixed(7),
        g.lon[i].toFixed(7),
        g.alt[i].toFixed(2),
        g.speed[i].toFixed(3),
        d.heading[i].toFixed(1),
        d.grade[i].toFixed(2),
        d.vspeed[i].toFixed(2),
        d.gLat[i].toFixed(3),
        d.gLong[i].toFixed(3),
        d.dist[i].toFixed(1),
        g.dop[i].toFixed(2),
        g.fix[i],
      ].join(','),
    );
  }
  download(`${base(fileName)}.csv`, 'text/csv', rows.join('\n') + '\n');
}

export function exportGeoJson(tel: Telemetry, fileName: string) {
  const g = tel.gps;
  if (!g) return;
  const coords: number[][] = [];
  const times: string[] = [];
  for (let i = 0; i < g.t.length; i++) {
    coords.push([+g.lon[i].toFixed(7), +g.lat[i].toFixed(7), +g.alt[i].toFixed(2)]);
    times.push(iso(g.utc[i]));
  }
  const fc = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: { name: fileName, device: tel.device, coordTimes: times },
        geometry: { type: 'LineString', coordinates: coords },
      },
    ],
  };
  download(`${base(fileName)}.geojson`, 'application/geo+json', JSON.stringify(fc));
}
