'use strict';

// Orbital elements for NASA satellites. Positions are propagated with SGP4 (satellite.js) in the browser;
// this module only fetches and caches the elements. Nothing here invents a position.
//
// Inclusion rule: spacecraft in Earth orbit flying a NASA mission (role 'nasa': operated by NASA or by a
// NASA-funded mission team), plus missions NASA runs or built jointly with a partner (role 'partner').
// Checked against CelesTrak SATCAT on 2026-12-22.

const fs = require('node:fs');
const path = require('node:path');

const g = (group, role, list, note) => list.map(([id, name]) => ({ id, name, group, role, note: note || '' }));

const NASA_CATALOG = [
  ...g('Earth science', 'nasa', [[27424, 'Aqua'], [28376, 'Aura'], [40376, 'SMAP'], [40059, 'OCO-2'], [43613, 'ICESat-2'], [58928, 'PACE'], [59965, 'PREFIRE-1'], [59881, 'PREFIRE-2'], [64540, 'ARCSTONE']]),
  ...g('Earth science', 'nasa', [[25994, 'Terra']], 'SATCAT marks Terra non-operational; mission is winding down.'),
  ...g('Earth science', 'nasa', [[41887, 'CYGNSS FM01'], [41886, 'CYGNSS FM02'], [41891, 'CYGNSS FM03'], [41885, 'CYGNSS FM04'], [41884, 'CYGNSS FM05'], [41890, 'CYGNSS FM07'], [41888, 'CYGNSS FM08']]),
  ...g('Earth science', 'partner', [[39574, 'GPM Core Observatory']], 'NASA / JAXA'),
  ...g('Earth science', 'partner', [[43476, 'GRACE-FO 1'], [43477, 'GRACE-FO 2']], 'NASA / GFZ'),
  ...g('Earth science', 'partner', [[54754, 'SWOT']], 'NASA / CNES'),
  ...g('Earth science', 'partner', [[65053, 'NISAR']], 'NASA / ISRO'),
  ...g('Earth science', 'partner', [[39084, 'Landsat 8'], [49260, 'Landsat 9']], 'Built with NASA, operated by USGS'),
  ...g('Earth science', 'partner', [[46984, 'Sentinel-6 Michael Freilich'], [66514, 'Sentinel-6B']], 'ESA / EUMETSAT / NASA / NOAA; operated by EUMETSAT'),
  ...g('Astrophysics', 'nasa', [[25867, 'Chandra'], [33053, 'Fermi'], [38358, 'NuSTAR'], [43435, 'TESS'], [49954, 'IXPE'], [63182, 'SPHEREx'], [67395, 'Pandora'], [67386, 'SPARCS']]),
  ...g('Astrophysics', 'partner', [[20580, 'Hubble']], 'NASA / ESA'),
  ...g('Heliophysics', 'nasa', [[26998, 'TIMED'], [33401, 'IBEX'], [36395, 'SDO'], [39197, 'IRIS'], [40482, 'MMS 1'], [40483, 'MMS 2'], [40484, 'MMS 3'], [40485, 'MMS 4'], [30580, 'THEMIS A'], [30797, 'THEMIS D'], [30798, 'THEMIS E'], [63178, 'PUNCH NFI'], [63179, 'PUNCH WFI-1'], [63181, 'PUNCH WFI-2'], [63180, 'PUNCH WFI-3'], [64870, 'TRACERS 1'], [64873, 'TRACERS 2'], [63247, 'EZIE-A'], [63250, 'EZIE-B'], [63249, 'EZIE-C']]),
  ...g('Space comms (TDRS)', 'nasa', [[19548, 'TDRS-3'], [21639, 'TDRS-5'], [22314, 'TDRS-6'], [23613, 'TDRS-7'], [26388, 'TDRS-8'], [39070, 'TDRS-11'], [39504, 'TDRS-12'], [42915, 'TDRS-13']]),
  ...g('Space comms (TDRS)', 'nasa', [[27389, 'TDRS-9'], [27566, 'TDRS-10']], 'SATCAT marks this spacecraft non-operational.'),
  ...g('Technology', 'nasa', [[57388, 'Starling 1'], [57387, 'Starling 2'], [57389, 'Starling 3'], [57386, 'Starling 4'], [60565, 'PTD-4']]),
  ...g('Human spaceflight', 'partner', [[25544, 'International Space Station']], 'NASA with Roscosmos, ESA, JAXA, CSA'),
];

const NOT_PLOTTABLE = [
  'JWST (Sun-Earth L2), IMAP and Carruthers (L1), Parker, STEREO-A, lunar and planetary probes: no Earth-orbit elements',
  'Swift (reentered 2026-11-04), Suomi NPP (reentered 2026-12-12), TROPICS (all reentered)',
];

const PRIMARY = 'CelesTrak GP';
const FALLBACK = 'SatNOGS DB TLE';
const REFRESH_MS = 3 * 3600000; // CelesTrak asks clients not to re-download more than every 2 h
const STALE_EPOCH_DAYS = 7;
const DROP_EPOCH_DAYS = 30;
const CACHE_FILE = path.join(__dirname, '..', 'runtime_data', 'nasa_orbits.json');

let store = null;
let inflight = null;
let lastAttempt = 0;
let lastError = null;

async function getJson(url, timeoutMs) {
  const r = await fetch(url, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

function tleEpoch(line1) {
  const yy = Number(line1.slice(18, 20));
  const day = Number(line1.slice(20, 32));
  return new Date(Date.UTC(yy < 57 ? 2000 + yy : 1900 + yy, 0, 1) + (day - 1) * 86400000).toISOString();
}

async function refresh() {
  lastAttempt = Date.now();
  const wanted = new Set(NASA_CATALOG.map((s) => s.id));
  const got = new Map();
  const errors = [];
  const take = (rows) => {
    for (const o of rows) {
      const id = Number(o.NORAD_CAT_ID);
      if (wanted.has(id)) got.set(id, { omm: o, epoch: `${o.EPOCH}Z`.replace(/ZZ$/, 'Z'), source: PRIMARY, fetched_at: new Date().toISOString() });
    }
  };
  for (const group of ['stations', 'science', 'resource', 'tdrss']) {
    try {
      take(await getJson(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, 20000));
    } catch (err) {
      errors.push(`CelesTrak ${group}: ${err.cause?.code || err.message}`);
    }
  }
  // Anything not in those groups is requested by catalog number.
  const rest = [...wanted].filter((id) => !got.has(id));
  let consecutiveFails = 0;
  for (let i = 0; i < rest.length && consecutiveFails < 2; i += 4) {
    const batch = await Promise.allSettled(
      rest.slice(i, i + 4).map((id) => getJson(`https://celestrak.org/NORAD/elements/gp.php?CATNR=${id}&FORMAT=json`, 12000))
    );
    batch.forEach((r) => r.status === 'fulfilled' && take(r.value));
    consecutiveFails = batch.every((r) => r.status === 'rejected') ? consecutiveFails + 1 : 0;
  }

  if ([...wanted].some((id) => !got.has(id))) {
    try {
      const rows = await getJson('https://db.satnogs.org/api/tle/?format=json', 30000);
      for (const t of rows) {
        const id = Number(t.norad_cat_id);
        if (wanted.has(id) && !got.has(id)) got.set(id, { tle1: t.tle1, tle2: t.tle2, epoch: tleEpoch(t.tle1), source: FALLBACK, fetched_at: new Date().toISOString() });
      }
    } catch (err) {
      errors.push(`SatNOGS: ${err.message}`);
    }
  }

  lastError = errors.join('; ') || null;
  if (!got.size) return;
  const items = { ...(store?.items || {}) };
  for (const [id, v] of got) {
    // Keep the newer element set if the fallback is older than what is cached.
    if (!items[id] || Date.parse(v.epoch) >= Date.parse(items[id].epoch)) items[id] = v;
  }
  store = { refreshed_at: new Date().toISOString(), items };
  try {
    fs.writeFileSync(CACHE_FILE, JSON.stringify(store));
  } catch { /* read-only install: memory cache still works */ }
}

function loadCache() {
  if (store) return;
  try {
    store = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
  } catch { /* no cache yet */ }
}

async function getNasaSatellites() {
  loadCache();
  const due = !store || Date.now() - Date.parse(store.refreshed_at) > REFRESH_MS;
  if (due && Date.now() - lastAttempt > 10 * 60000) {
    inflight = inflight || refresh().finally(() => { inflight = null; });
  }
  if (inflight) await inflight;

  const now = Date.now();
  const satellites = [];
  const missing = [];
  for (const meta of NASA_CATALOG) {
    const el = store?.items?.[meta.id];
    const epochAge = el ? (now - Date.parse(el.epoch)) / 86400000 : null;
    if (!el || epochAge > DROP_EPOCH_DAYS) {
      missing.push({ norad_id: meta.id, name: meta.name, reason: el ? `elements ${Math.round(epochAge)} days old` : 'no public elements returned', data_state: 'stale_gap' });
      continue;
    }
    let state = 'live_feed';
    if (epochAge > STALE_EPOCH_DAYS) state = 'stale_gap';
    else if (now - Date.parse(el.fetched_at) > REFRESH_MS + 15 * 60000) state = 'cached_last_known';
    else if (el.source === FALLBACK) state = 'fallback_provider';
    satellites.push({ norad_id: meta.id, name: meta.name, group: meta.group, role: meta.role, note: meta.note, ...el, data_state: state });
  }

  const counts = {};
  for (const s of satellites) counts[s.data_state] = (counts[s.data_state] || 0) + 1;
  const overall = !satellites.length ? 'stale_gap'
    : ['live_feed', 'fallback_provider', 'cached_last_known', 'stale_gap'].find((k) => counts[k]);

  return {
    ok: satellites.length > 0,
    data_state: overall,
    state_counts: counts,
    source: `${PRIMARY} (fallback: ${FALLBACK})`,
    refreshed_at: store?.refreshed_at || null,
    total: satellites.length,
    nasa_count: satellites.filter((s) => s.role === 'nasa').length,
    partner_count: satellites.filter((s) => s.role === 'partner').length,
    catalog_size: NASA_CATALOG.length,
    satellites,
    missing,
    excluded: NOT_PLOTTABLE,
    error: lastError,
  };
}

module.exports = { NASA_CATALOG, getNasaSatellites };
