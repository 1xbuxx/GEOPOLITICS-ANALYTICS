// PROJECT OSINT Pages file router (advanced mode).
// Serves scheduled copies from Workers KV:
//   /runtime_data/offline/aircraft_mil.js, /runtime_data/offline/news.js, /runtime_data/offline/analysis.js
//   /runtime_data/scheduled/bundle.json  (GPSJam grid, GDELT conflict zones, CelesTrak orbital elements)
// _routes.json limits this router to those paths, so every other file stays a free static asset.
// If KV has no copy yet, or KV fails, the file deployed with the site is served unchanged.
const KEYS = {
  '/runtime_data/offline/aircraft_mil.js': 'aircraft_mil',
  '/runtime_data/offline/news.js': 'news',
  '/runtime_data/offline/analysis.js': 'analysis',
  '/runtime_data/offline/scout.js': 'scout',
};
const BUNDLE_PATH = '/runtime_data/scheduled/bundle.json';
const FIRMS_PATH = '/api/layers/firms';
// NASA FIRMS active-fire CSVs are public and key-free, but send no CORS headers and are
// ~6 MB / ~80k rows per satellite, so the browser cannot use them directly. This worker
// fetches NOAA-20 + NOAA-21 VIIRS (last 24 h), keeps the strongest heat detections and
// serves small GeoJSON. FIRMS is DELAYED by hours after each satellite overpass: it shows
// fires / heat aftermath, never a missile launch or interception in real time.
const FIRMS_SOURCES = [
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv',
  'https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_24h.csv',
];
const FIRMS_NOTE = 'NASA FIRMS VIIRS thermal anomalies, last 24 h, strongest detections only (FRP >= 10 MW, low-confidence removed, merged on a 0.05 degree grid, max 6000 shown). DELAYED: published hours after each satellite overpass. Heat/fire aftermath only - not missile launch or interception detection.';

function parseFirms(csv, cells) {
  const lines = csv.split('\n');
  const head = lines[0].split(',');
  const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  for (let n = 1; n < lines.length; n++) {
    const c = lines[n].split(',');
    if (c.length < head.length) continue;
    const lat = Number(c[ix.latitude]), lon = Number(c[ix.longitude]), frp = Number(c[ix.frp]);
    const conf = c[ix.confidence];
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(frp >= 10) || conf === 'low') continue;
    const key = `${Math.round(lat / 0.05)},${Math.round(lon / 0.05)}`;
    const prev = cells.get(key);
    if (prev && prev.frp >= frp) continue;
    const time = String(c[ix.acq_time]).padStart(4, '0');
    cells.set(key, { lat, lon, frp, conf, sat: c[ix.satellite], at: `${c[ix.acq_date]} ${time.slice(0, 2)}:${time.slice(2)}Z`, bright: c[ix.bright_ti4] });
  }
}

async function firmsLayer(request) {
  const cache = caches.default;
  const cacheKey = new Request(new URL(FIRMS_PATH + '?v=noaa21', request.url).toString());
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  const cells = new Map();
  let ok = 0, latest = '';
  for (const url of FIRMS_SOURCES) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'OSINT-HUD/2.0' } });
      if (!r.ok) continue;
      parseFirms(await r.text(), cells);
      ok++;
    } catch { /* one satellite down: serve the other */ }
  }
  const rows = [...cells.values()].sort((a, b) => b.frp - a.frp).slice(0, 6000);
  for (const r of rows) if (r.at > latest) latest = r.at;
  const body = JSON.stringify({
    ok: ok > 0, id: 'firms', label: 'Thermal heat - NASA FIRMS (delayed)',
    source: 'NASA FIRMS (VIIRS NOAA-20 + NOAA-21, public key-free CSV)',
    note: FIRMS_NOTE, data_state: ok > 0 ? 'delayed_feed' : 'stale_gap',
    fetched_at: new Date().toISOString(), dataset_date: latest ? latest.slice(0, 10) : null,
    total: rows.length,
    geojson: { type: 'FeatureCollection', features: rows.map((r) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [r.lon, r.lat] }, properties: { name: `Thermal heat ${Math.round(r.frp)} MW`, detail: `Fire radiative power ${r.frp} MW - brightness ${r.bright} K - confidence ${r.conf} - ${r.sat} detected ${r.at} (delayed hours; heat/fire, not a missile launch)` } })) },
  });
  const res = new Response(body, { status: ok > 0 ? 200 : 502, headers: { 'content-type': 'application/json', 'cache-control': 'public, max-age=1800', 'access-control-allow-origin': '*', 'x-osint-copy': 'firms' } });
  if (ok > 0) await cache.put(cacheKey, res.clone());
  return res;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const key = KEYS[url.pathname];
    if (key && (request.method === 'GET' || request.method === 'HEAD') && env.OSINT_DATA) {
      try {
        const body = await env.OSINT_DATA.get(key);
        if (body) {
          return new Response(request.method === 'HEAD' ? null : body, {
            headers: {
              'content-type': 'application/javascript',
              'cache-control': 'public, max-age=0, must-revalidate',
              'access-control-allow-origin': '*',
              'x-osint-copy': 'scheduled',
            },
          });
        }
      } catch { /* fall back to the deployed copy */ }
    }
    if (url.pathname === BUNDLE_PATH && (request.method === 'GET' || request.method === 'HEAD')) {
      let body = null;
      try { body = env.OSINT_DATA ? await env.OSINT_DATA.get('bundle') : null; } catch { body = null; }
      return new Response(request.method === 'HEAD' ? null : (body || '{"ok":false}'), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=0, must-revalidate',
          'x-osint-copy': body ? 'scheduled' : 'none',
        },
      });
    }
    if (url.pathname === FIRMS_PATH && (request.method === 'GET' || request.method === 'HEAD')) return firmsLayer(request);
    return env.ASSETS.fetch(request);
  },
};
