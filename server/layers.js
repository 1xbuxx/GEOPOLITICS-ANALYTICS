'use strict';

// Globe data layers from public sources. Each layer is fetched, parsed to GeoJSON and cached on disk.
// A failed refresh keeps the last good copy and marks it; nothing is invented when a source has no data.

const fs = require('node:fs');
const path = require('node:path');
const { ageState, ageSeconds } = require('./datastate');
const { getBases } = require('./bases');

const DIR = path.join(__dirname, '..', 'runtime_data', 'layers');
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const pt = (lon, lat, name, detail, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] }, properties: { name, detail, ...extra } });

async function get(url, { text, timeout = 60000, ...options } = {}) {
  const r = await fetch(url, { ...options, headers: { 'User-Agent': 'OSINT-HUD/2.0', ...options.headers }, signal: AbortSignal.timeout(timeout) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return text ? r.text() : r.json();
}

const overpass = (q) => get('https://overpass-api.de/api/interpreter', { method: 'POST', timeout: 120000, headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(`[out:json][timeout:90];${q}out center tags;`)}` }).then((j) => j.elements);

function osmPoints(elements, detail, mergeDeg = 0) {
  const seen = new Set();
  const out = [];
  for (const e of elements) {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || t.disused === 'yes' || t.abandoned === 'yes') continue;
    const name = t['name:en'] || t.name || t.operator || 'Unnamed';
    const cell = mergeDeg ? `${Math.round(lat / mergeDeg)},${Math.round(lon / mergeDeg)}` : `${e.type}${e.id}`;
    if (seen.has(cell)) continue;
    seen.add(cell);
    out.push(pt(lon, lat, name, detail(t)));
  }
  return out;
}

// Capital (or largest listed city) per country from Natural Earth, used to place country-level figures.
let places = null;
async function countryPoints() {
  if (places) return places;
  const file = path.join(__dirname, 'vendor', 'naturalearth', 'places.json');
  let rows;
  try {
    rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    const g = await get('https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_populated_places_simple.geojson');
    rows = g.features.map((f) => f.properties).map((p) => ({ n: p.name, c: p.adm0name, a3: p.adm0_a3, a2: p.iso_a2, cap: p.adm0cap, world: p.worldcity, mega: p.megacity, pop: p.pop_max, lon: p.longitude, lat: p.latitude }));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(rows));
  }
  const a3 = new Map();
  const a2 = new Map();
  for (const r of [...rows].sort((x, y) => y.cap - x.cap || y.pop - x.pop)) {
    if (!a3.has(r.a3)) a3.set(r.a3, r);
    if (!a2.has(r.a2)) a2.set(r.a2, r);
  }
  places = { rows, a3, a2 };
  return places;
}

function parseShips(j, now = Date.now()) {
  return j.features
    .filter((f) => now - f.properties.timestampExternal < HOUR && f.properties.sog > 0.5 && f.properties.sog < 60)
    .map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], `MMSI ${f.mmsi}`, `${f.properties.sog} kn, course ${f.properties.cog}°, reported ${new Date(f.properties.timestampExternal).toISOString().slice(11, 16)}Z`));
}

async function parseFlows(rows) {
  const { a3 } = await countryPoints();
  const n = (v) => Number(v) || 0;
  return rows
    .map((r) => ({ from: a3.get(r.coo_iso), to: a3.get(r.coa_iso), v: n(r.refugees) + n(r.asylum_seekers), r }))
    .filter((x) => x.from && x.to && x.from !== x.to && x.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, 50)
    .map((x) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[x.from.lon, x.from.lat], [x.to.lon, x.to.lat]] }, properties: { name: `${x.r.coo_name} → ${x.r.coa_name}`, detail: `${x.v.toLocaleString('en-US')} refugees and asylum seekers (${x.r.year})`, value: x.v } }));
}

async function chokepoints() {
  const base = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services';
  const since = new Date(Date.now() - 45 * DAY).toISOString().slice(0, 10);
  const [list, daily] = await Promise.all([
    get(`${base}/PortWatch_chokepoints_database/FeatureServer/0/query?${new URLSearchParams({ where: '1=1', outFields: 'portid,portname,lat,lon', f: 'json' })}`),
    get(`${base}/Daily_Chokepoints_Data/FeatureServer/0/query?${new URLSearchParams({ where: `date >= DATE '${since}'`, outFields: 'date,portid,n_total,n_tanker', orderByFields: 'date DESC', resultRecordCount: '2000', f: 'json' })}`),
  ]);
  const by = new Map();
  for (const { attributes: a } of daily.features || []) by.set(a.portid, [...(by.get(a.portid) || []), a]);
  let latest = 0;
  const features = list.features.map(({ attributes: a }) => {
    const week = (by.get(a.portid) || []).slice(0, 7);
    const avg = (k) => Math.round(week.reduce((s, r) => s + r[k], 0) / week.length);
    if (week.length) latest = Math.max(latest, new Date(week[0].date).getTime());
    return pt(a.lon, a.lat, a.portname, week.length ? `${avg('n_total')} transits/day (${avg('n_tanker')} tankers), 7 days to ${new Date(week[0].date).toISOString().slice(0, 10)}` : 'No recent transit figures');
  });
  return { features, datasetDate: latest ? new Date(latest).toISOString().slice(0, 10) : null, forceState: latest && Date.now() - latest < 14 * DAY ? null : 'stale_gap' };
}


// NASA FIRMS thermal heat (VIIRS): public key-free CSVs, delayed hours after overpass.
// Strongest detections only; heat/fire aftermath, not missile launch/interception.
function parseFirms(csv, cells = new Map()) {
  const lines = csv.split('\n');
  const head = lines[0].split(',');
  const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  for (let n = 1; n < lines.length; n++) {
    const c = lines[n].split(',');
    if (c.length < head.length) continue;
    const lat = Number(c[ix.latitude]), lon = Number(c[ix.longitude]), frp = Number(c[ix.frp]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(frp >= 10) || c[ix.confidence] === 'low') continue;
    const key = `${Math.round(lat / 0.05)},${Math.round(lon / 0.05)}`;
    const prev = cells.get(key);
    if (prev && prev.frp >= frp) continue;
    const time = String(c[ix.acq_time]).padStart(4, '0');
    cells.set(key, { lat, lon, frp, conf: c[ix.confidence], sat: c[ix.satellite], at: `${c[ix.acq_date]} ${time.slice(0, 2)}:${time.slice(2)}Z`, bright: c[ix.bright_ti4] });
  }
  return cells;
}
function firmsFeatures(cells) {
  return [...cells.values()].sort((a, b) => b.frp - a.frp).slice(0, 6000)
    .map((r) => pt(r.lon, r.lat, `Thermal heat ${Math.round(r.frp)} MW`, `Fire radiative power ${r.frp} MW - brightness ${r.bright} K - confidence ${r.conf} - ${r.sat} detected ${r.at} (delayed hours; heat/fire, not a missile launch)`));
}

const D = (id, label, source, ttl, maxStale, note, load) => ({ id, label, source, ttl, maxStale, note, load });
const DEFS = [
  D('nuclear', 'Nuclear sites / plants', 'OpenStreetMap contributors (ODbL) via Overpass', 7 * DAY, 30 * DAY, 'Features tagged plant:source=nuclear. Power plants and some related sites; not every nuclear facility. Weapons sites are not covered.', async () => ({ features: osmPoints(await overpass('nwr["plant:source"="nuclear"];'), (t) => ['Nuclear plant', t.operator, t['plant:output:electricity']].filter(Boolean).join(' · '), 0.03) })),
  D('minerals', 'Critical minerals', 'OpenStreetMap contributors (ODbL) via Overpass', 7 * DAY, 30 * DAY, 'Named sites tagged with a critical-mineral resource. Partial coverage; not a USGS deposit inventory.', async () => ({ features: osmPoints(await overpass('nwr["resource"~"(^|;)(lithium|cobalt|nickel|graphite|manganese|copper|uranium|rare_earth|rare_earths|platinum|tungsten|vanadium|antimony|gallium|germanium|tantalum|coltan)($|;)"]["name"];'), (t) => `Resource: ${String(t.resource).replace(/;/g, ', ')}`, 0.02) })),
  D('datacenters', 'Data centres', 'OpenStreetMap contributors (ODbL) via Overpass', 7 * DAY, 30 * DAY, 'Features tagged telecom=data_center. Partial coverage.', async () => ({ features: osmPoints(await overpass('nwr["telecom"="data_center"];'), (t) => ['Data centre', t.operator].filter(Boolean).join(' · ')) })),
  D('spaceports', 'Spaceports', 'Launch Library 2 (The Space Devs)', DAY, 14 * DAY, 'Sites with launch pads.', async () => {
    const pads = (await get('https://ll.thespacedevs.com/2.2.0/pad/?limit=400&format=json')).results;
    const by = new Map();
    for (const p of pads) if (Number.isFinite(Number(p.latitude)) && p.location && !by.has(p.location.id)) by.set(p.location.id, pt(p.longitude, p.latitude, p.location.name, `${p.location.total_launch_count} launches recorded`));
    return { features: [...by.values()] };
  }),
  D('economic', 'Economic centres', 'Natural Earth populated places (public domain)', 30 * DAY, 90 * DAY, 'Static reference: cities Natural Earth flags as world cities or megacities. Not an economic measurement.', async () => ({ features: (await countryPoints()).rows.filter((r) => r.world || r.mega).map((r) => pt(r.lon, r.lat, r.n, `${r.c} · metro population about ${Math.round(r.pop / 1e5) / 10} million (reference)`)), forceState: 'cached_last_known' })),
  D('cables', 'Undersea cables', 'TeleGeography Submarine Cable Map (CC BY-NC-SA, non-commercial)', 7 * DAY, 60 * DAY, 'Schematic routes, not surveyed positions.', async () => {
    const g = await get('https://www.submarinecablemap.com/api/v3/cable/cable-geo.json');
    return { features: g.features.map((f) => ({ type: 'Feature', geometry: f.geometry, properties: { name: f.properties.name, detail: 'Submarine cable (schematic route)' } })) };
  }),
  D('ships', 'Ship traffic (AIS)', 'Fintraffic / Digitraffic AIS (CC BY 4.0)', MIN, 15 * MIN, 'Real AIS positions under way, from Finnish receivers: Baltic Sea region only. No worldwide AIS without a paid or keyed provider.', async () => {
    const all = parseShips(await get('https://meri.digitraffic.fi/api/ais/v1/locations', { headers: { 'Digitraffic-User': 'osint-hud' } }));
    return { features: all };
  }),
  D('chokepoints', 'Chokepoints', 'IMF PortWatch (weekly publication)', 6 * HOUR, 3 * DAY, 'Transit calls derived from AIS, published weekly; not live tracking.', chokepoints),
  D('flows', 'Displacement flows', 'UNHCR Refugee Data Finder', DAY, 30 * DAY, 'Annual stock figures for the largest 50 origin-to-asylum pairs. Arcs join capitals; they are not travel routes.', async () => {
    const year = new Date().getUTCFullYear() - 1;
    const j = await get(`https://api.unhcr.org/population/v1/population/?limit=20000&yearFrom=${year}&yearTo=${year}&coo_all=true&coa_all=true`);
    return { features: await parseFlows(j.items), datasetDate: String(year), forceState: 'cached_last_known' };
  }),
  D('natural', 'Natural / climate events', 'NASA EONET', 30 * MIN, DAY, 'Open events tracked by EONET. Events, not climate anomaly measurements.', async () => ({ features: (await get('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=500')).events.map((e) => { const g = e.geometry[e.geometry.length - 1]; return g?.type === 'Point' ? pt(g.coordinates[0], g.coordinates[1], e.title, `${e.categories[0]?.title || ''} · last position ${String(g.date).slice(0, 10)}`) : null; }).filter(Boolean) })),
  D('alerts', 'Weather / disaster alerts', 'GDACS (UN / European Commission)', 10 * MIN, 6 * HOUR, 'Current GDACS alerts.', async () => ({ features: (await get('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP')).features.filter((f) => f.geometry?.type === 'Point').map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.name, `${f.properties.alertlevel} alert · ${String(f.properties.fromdate || '').slice(0, 10)}`, { level: f.properties.alertlevel })) })),
  D('firms', 'Thermal heat - NASA FIRMS (delayed)', 'NASA FIRMS (VIIRS NOAA-20 + Suomi NPP, public key-free CSV)', 30 * MIN, DAY, 'Thermal anomalies last 24 h, strongest only (FRP >= 10 MW, low-confidence removed, 0.05 degree grid, max 6000). DELAYED hours after satellite overpass: heat/fire aftermath only, not missile launch or interception detection.', async () => {
    const cells = new Map();
    for (const url of ['https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_24h.csv', 'https://firms.modaps.eosdis.nasa.gov/data/active_fire/suomi-npp-viirs-c2/csv/SUOMI_VIIRS_C2_Global_24h.csv']) {
      try { parseFirms(await get(url, { text: true, timeout: 90000 }), cells); } catch { /* serve the other satellite */ }
    }
    const features = firmsFeatures(cells);
    return { features, forceState: 'delayed_feed' };
  }),
  D('internet', 'Internet disruption', 'IODA (Georgia Tech)', 15 * MIN, 3 * HOUR, 'Countries whose latest signal in the past 24 h is flagged warning or critical. Automated detection, not a confirmed shutdown.', async () => {
    const now = Math.floor(Date.now() / 1000);
    const j = await get(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from=${now - 86400}&until=${now}&entityType=country&limit=2000`);
    const last = new Map();
    for (const a of [...j.data].sort((x, y) => x.time - y.time)) last.set(`${a.entity.code}:${a.datasource}`, a);
    const { a2 } = await countryPoints();
    const by = new Map();
    for (const a of last.values()) if (a.level !== 'normal' && a2.has(a.entity.code)) by.set(a.entity.code, [...(by.get(a.entity.code) || []), a]);
    return { features: [...by].map(([code, list]) => pt(a2.get(code).lon, a2.get(code).lat, list[0].entity.name, list.map((a) => `${a.datasource}: ${a.level}`).join(', '), { level: list.some((a) => a.level === 'critical') ? 'critical' : 'warning' })) };
  }),
];

const mem = new Map();
const tried = new Map();
const inflight = new Map();
const file = (id) => path.join(DIR, `${id}.json`);

function cached(id) {
  if (!mem.has(id)) {
    try { mem.set(id, JSON.parse(fs.readFileSync(file(id), 'utf8'))); } catch { return null; }
  }
  return mem.get(id);
}

function save(id, entry) {
  mem.set(id, entry);
  try { fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(file(id), JSON.stringify(entry)); } catch { /* memory only */ }
}

async function refresh(def) {
  tried.set(def.id, { at: Date.now(), error: null });
  try {
    const out = await def.load();
    if (!out.features.length && !['internet', 'alerts'].includes(def.id)) throw new Error('source returned no rows');
    save(def.id, { fetched_at: new Date().toISOString(), ...out });
  } catch (err) {
    tried.get(def.id).error = err.cause?.code || err.message;
  }
}

async function basesLayer() {
  const d = await getBases();
  return {
    ok: d.ok, id: 'bases', label: 'Military bases (all countries)', source: d.source, note: `${d.coverage} ${d.country_count} countries represented.`,
    data_state: d.data_state, fetched_at: d.fetched_at, age_s: d.age_s, error: d.error, datasets: d.datasets, total: d.total, countries: d.countries,
    geojson: { type: 'FeatureCollection', features: d.bases.map((b) => pt(b.lon, b.lat, b.name, [b.type, b.country || 'country not recorded', b.operator && `operator: ${b.operator}`, b.dataset].filter(Boolean).join(' · '))) },
  };
}

async function getLayer(id) {
  if (id === 'bases') return basesLayer();
  const def = DEFS.find((d) => d.id === id);
  if (!def) return null;
  const have = cached(id);
  const last = tried.get(id);
  const due = !have || Date.now() - Date.parse(have.fetched_at) > def.ttl;
  if (due && (!last || Date.now() - last.at > Math.min(def.ttl, 5 * MIN))) {
    if (!inflight.has(id)) inflight.set(id, refresh(def).finally(() => inflight.delete(id)));
  }
  if (inflight.has(id)) await inflight.get(id);
  const entry = cached(id);
  const error = tried.get(id)?.error || null;
  let state = ageState(entry?.fetched_at, { liveMs: def.ttl * 1.5, maxStaleMs: def.maxStale, failed: Boolean(error) });
  if (entry?.forceState && state !== 'stale_gap') state = entry.forceState;
  return {
    ok: Boolean(entry), id, label: def.label, source: def.source, note: def.note,
    data_state: state, fetched_at: entry?.fetched_at || null, age_s: ageSeconds(entry?.fetched_at), dataset_date: entry?.datasetDate || null, error,
    total: entry?.features.length || 0,
    geojson: { type: 'FeatureCollection', features: entry?.features || [] },
  };
}

module.exports = { getLayer, save, DEFS, parseShips, osmPoints, parseFirms, firmsFeatures };
