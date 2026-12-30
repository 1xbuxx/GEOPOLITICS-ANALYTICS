'use strict';

// Military installations worldwide from two public community datasets:
//  - Wikidata (CC0): "military base" (Q245016) and subclasses with coordinates, without a closure date.
//  - OpenStreetMap (ODbL, via Overpass): named military=base|airfield|naval_base|barracks features.
// Police/gendarmerie and historical sites are left out, and OSM entries within ~2 km of a kept one are merged.
// Coverage differs a lot by country and is not complete; nothing is added by hand.

const fs = require('node:fs');
const path = require('node:path');
const { ageState, ageSeconds } = require('./datastate');
const COUNTRIES = require('./vendor/naturalearth/countries.json');

const CACHE = path.join(__dirname, '..', 'runtime_data', 'military_bases.json');
const HOUR = 3600000;
const TTL_MS = 7 * 24 * HOUR;
const QUERY = `SELECT ?b ?bLabel ?coord ?typeLabel ?countryLabel ?operatorLabel WHERE {
  ?b wdt:P31 ?type . ?type wdt:P279* wd:Q245016 . ?b wdt:P625 ?coord .
  FILTER NOT EXISTS { ?b wdt:P576 ?d1 } FILTER NOT EXISTS { ?b wdt:P582 ?d2 } FILTER NOT EXISTS { ?b wdt:P3999 ?d3 }
  OPTIONAL { ?b wdt:P17 ?country } OPTIONAL { ?b wdt:P137 ?operator }
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
}`;
const OVERPASS = '[out:json][timeout:180];nwr["military"~"^(base|airfield|naval_base|barracks)$"]["name"];out center tags;';
const HISTORIC = /roman|castra|castrum|ancient|historic|former|abandoned|ruin|castle|archaeolog|medieval|hillfort|prisoner|concentration|gendarm|carabinieri|guardia civil|police|xpcc|heliograph|billet|museum|memorial/i;

let store = null;
let inflight = null;
let lastTry = 0;
let lastError = null;

const tidy = (c) => String(c || '').replace(/^People's Republic of China$/, 'China').replace(/^Kingdom of (the )?/, '');

function parse(rows) {
  const byId = new Map();
  for (const r of rows) {
    const id = r.b.value.split('/').pop();
    const m = r.coord.value.match(/^Point\((\S+) (\S+)\)$/);
    const name = r.bLabel?.value;
    if (!m || !name || /^Q\d+$/.test(name)) continue;
    const type = r.typeLabel?.value || '';
    const prev = byId.get(id) || { id, name, lon: Number(m[1]), lat: Number(m[2]), type, country: '', operator: '', dataset: 'Wikidata', historic: false };
    if (HISTORIC.test(type) || HISTORIC.test(name)) prev.historic = true;
    prev.country = prev.country || tidy(r.countryLabel?.value);
    prev.operator = prev.operator || r.operatorLabel?.value || '';
    byId.set(id, prev);
  }
  return [...byId.values()].filter((b) => !b.historic && Math.abs(b.lat) <= 90).map(({ historic, ...b }) => b);
}

function parseOsm(elements) {
  return elements.map((e) => {
    const t = e.tags || {};
    const lat = e.lat ?? e.center?.lat;
    const lon = e.lon ?? e.center?.lon;
    const name = t['name:en'] || t.name;
    if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (HISTORIC.test(name) || t.disused === 'yes' || t.abandoned === 'yes' || t.historic) return null;
    return { id: `osm-${e.type}-${e.id}`, name, lon, lat, type: String(t.military).replace('_', ' '), country: '', operator: t['operator:en'] || t.operator || '', dataset: 'OpenStreetMap' };
  }).filter(Boolean);
}

// Wikidata entries win; an OSM feature within about 2 km of one already kept is treated as the same site.
function merge(primary, extra) {
  const grid = new Map();
  const out = [];
  const cell = (b) => [Math.floor(b.lon / 0.02), Math.floor(b.lat / 0.02)];
  const near = (b) => {
    const [cx, cy] = cell(b);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) if (grid.has(`${cx + dx},${cy + dy}`)) return true;
    return false;
  };
  const keep = (b) => { out.push(b); grid.set(cell(b).join(), true); };
  primary.forEach(keep);
  for (const b of extra) if (!near(b)) keep(b);
  return out;
}

const inRing = (x, y, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const countryOf = (lon, lat) => COUNTRIES.find((c) => c.p.some((poly) => inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))))?.n || '';

async function fetchJson(url, options = {}) {
  const r = await fetch(url, { ...options, headers: { 'User-Agent': 'OSINT-HUD/2.0 (local dashboard)', ...options.headers }, signal: AbortSignal.timeout(200000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function refresh() {
  lastTry = Date.now();
  const results = await Promise.allSettled([
    fetchJson(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(QUERY)}`).then((j) => parse(j.results.bindings)),
    fetchJson('https://overpass-api.de/api/interpreter', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(OVERPASS)}` }).then((j) => parseOsm(j.elements)),
  ]);
  const parts = {};
  const errors = [];
  ['Wikidata', 'OpenStreetMap'].forEach((name, i) => {
    const res = results[i];
    // A failed or truncated source keeps its previous rows.
    if (res.status === 'fulfilled' && res.value.length >= 500) parts[name] = { fetched_at: new Date().toISOString(), rows: res.value };
    else {
      errors.push(`${name}: ${res.reason?.message || 'too few rows'}`);
      if (store?.parts?.[name]) parts[name] = store.parts[name];
    }
  });
  lastError = errors.join('; ') || null;
  if (!Object.keys(parts).length) return;
  const rows = merge(parts.Wikidata?.rows || [], parts.OpenStreetMap?.rows || []).map((b) => ({ ...b, country: b.country || countryOf(b.lon, b.lat) }));
  store = { fetched_at: Object.values(parts).map((p) => p.fetched_at).sort()[0], bases: rows, parts, error: lastError };
  try { fs.mkdirSync(path.dirname(CACHE), { recursive: true }); fs.writeFileSync(CACHE, JSON.stringify(store)); } catch { /* memory only */ }
}

async function getBases() {
  if (!store) {
    try { store = JSON.parse(fs.readFileSync(CACHE, 'utf8')); lastError = store.error; } catch { /* no cache yet */ }
  }
  if ((!store || lastError || Date.now() - Date.parse(store.fetched_at) > TTL_MS) && Date.now() - lastTry > (store ? 6 * HOUR : 60000)) {
    inflight = inflight || refresh().finally(() => { inflight = null; });
  }
  // A cached copy is served at once; the refresh continues in the background.
  if (inflight && !store) await inflight;
  const bases = store?.bases || [];
  const countries = {};
  for (const b of bases) countries[b.country || 'Country not recorded'] = (countries[b.country || 'Country not recorded'] || 0) + 1;
  return {
    ok: bases.length > 0,
    data_state: ageState(store?.fetched_at, { liveMs: TTL_MS, maxStaleMs: 30 * 24 * HOUR, failed: Boolean(lastError) }),
    source: 'Wikidata (CC0) + OpenStreetMap contributors (ODbL)',
    datasets: Object.fromEntries(Object.entries(store?.parts || {}).map(([k, v]) => [k, { fetched_at: v.fetched_at, rows: v.rows.length }])),
    fetched_at: store?.fetched_at || null,
    age_s: ageSeconds(store?.fetched_at),
    refresh: 'weekly',
    coverage: 'Partial. Depends on what Wikidata and OpenStreetMap editors have recorded; some listed sites may be closed and many real sites are absent. Country is where the site is, not who operates it (unrecorded ones are placed by Natural Earth borders).',
    total: bases.length,
    country_count: Object.keys(countries).filter((c) => c !== 'Country not recorded').length,
    countries,
    bases,
    error: lastError,
  };
}

module.exports = { getBases, parse, parseOsm, merge, countryOf };
