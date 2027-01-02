// Double-click (file://) mode.
// Without the local server the /api/... routes do not exist, so every layer used to fail and show STALE / GAP.
// Here those same requests are answered inside the page:
//   1. from the saved copies in runtime_data/offline/*.js (loaded with <script> tags, which file:// allows), marked CACHED;
//   2. refreshed live straight from public sources that allow browser requests (CORS), then marked LIVE.
// Under http(s) with the backend running (node server/index.js) this file does nothing and the server is used as before.
// On a static http(s) host (e.g. Cloudflare Pages) there is no backend, so the same offline fallback is used:
// the page probes /api/health once; if it is missing, fails, or is not JSON, the fallback answers /api requests.
(() => {
  'use strict';
  const isFile = location.protocol === 'file:';
  const isHttp = location.protocol === 'http:' || location.protocol === 'https:';
  if (!isFile && !isHttp) return;

  const nativeFetch = window.fetch.bind(window);

  // Resolves true when the offline fallback should answer /api requests.
  const offlineActive = isFile ? Promise.resolve(true) : (async () => {
    try {
      const r = await nativeFetch('/api/health', { cache: 'no-store', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return true;
      try { JSON.parse(await r.text()); } catch { return true; }
      return false;
    } catch {
      return true;
    }
  })();
  offlineActive.then((on) => { window.OSINT_OFFLINE_MODE = on ? (isFile ? 'file' : 'static') : false; });
  const store = {};
  const waiting = {};
  window.OSINT_OFFLINE_PUT = (key, data) => {
    store[key] = data;
    (waiting[key] || []).forEach((fn) => fn(data));
    delete waiting[key];
  };
  const loading = {};
  function saved(key) {
    if (store[key]) return Promise.resolve(store[key]);
    if (!loading[key]) {
      loading[key] = new Promise((resolve) => {
        (waiting[key] = waiting[key] || []).push(resolve);
        const s = document.createElement('script');
        s.src = `runtime_data/offline/${key}.js`;
        s.onerror = () => resolve(null);
        document.head.appendChild(s);
      });
    }
    return loading[key];
  }

  const MIN = 60000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;
  const nowIso = () => new Date().toISOString();
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const pt = (lon, lat, name, detail, extra = {}) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [Number(lon), Number(lat)] }, properties: { name, detail, ...extra } });

  async function remote(url, { text = false, timeout = 30000 } = {}) {
    const r = await nativeFetch(url, { signal: AbortSignal.timeout(timeout), cache: 'no-store' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return text ? r.text() : r.json();
  }

  // A saved copy is CACHED and keeps its saved date. Only a copy past the source's own staleness limit is a gap.
  function cachedCopy(data, maxStaleMs, at) {
    const d = clone(data);
    const savedAt = at || d.fetched_at || d.updated_at || null;
    const tooOld = maxStaleMs && savedAt && Date.now() - Date.parse(savedAt) > maxStaleMs;
    d.data_state = tooOld ? 'stale_gap' : 'cached_last_known';
    d.offline_saved_copy = true;
    return d;
  }


  // Scheduled bundle written by the Cloudflare cron worker (GPSJam grid, GDELT conflict zones, CelesTrak elements).
  let bundlePromise = null;
  function scheduledBundle() {
    if (!bundlePromise) {
      bundlePromise = nativeFetch('runtime_data/scheduled/bundle.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) })
        .then((r) => (r.ok ? r.json() : null))
        .then((b) => (b && b.v ? b : null))
        .catch(() => null);
    }
    return bundlePromise;
  }

  // A copy refreshed by the scheduler is current when it was fetched recently, even though it is served from storage.
  function scheduledFresh(d, maxAgeMs) {
    const at = d && (d.fetched_at || d.updated_at || d.timestamp);
    return Boolean(d && d.scheduler && at && Date.now() - Date.parse(at) <= maxAgeMs);
  }

  // ---------- CelesTrak orbital elements ----------
  // CelesTrak answers HTTP 403 "GP data has not updated since your last download" when the same
  // visitor asks again within about 2 hours. Keep the last successful download in the browser and
  // reuse it in that case; if the browser has none, use the copy the scheduler downloaded.
  const gpMem = new Map();
  function idb() {
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open('osint-gp-cache', 1);
        req.onupgradeneeded = () => { req.result.createObjectStore('groups'); };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  async function idbGet(group) {
    const db = await idb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('groups', 'readonly').objectStore('groups').get(group);
        tx.onsuccess = () => resolve(tx.result || null);
        tx.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }
  async function idbPut(group, value) {
    const db = await idb();
    if (!db) return;
    try { db.transaction('groups', 'readwrite').objectStore('groups').put(value, group); } catch { /* cache optional */ }
  }
  async function gpGroup(group) {
    if (gpMem.has(group)) return gpMem.get(group);
    const p = (async () => {
      const stored = await idbGet(group);
      // Reuse a download from the last 2 hours instead of asking CelesTrak again.
      if (stored && Array.isArray(stored.rows) && stored.rows.length && Date.now() - stored.at < 2 * HOUR) return stored.rows;
      try {
        const r = await nativeFetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, { signal: AbortSignal.timeout(60000), cache: 'no-store' });
        if (r.ok) {
          const rows = await r.json();
          if (Array.isArray(rows) && rows.length) {
            idbPut(group, { at: Date.now(), rows });
            return rows;
          }
        }
      } catch { /* fall through to stored copies */ }
      if (stored && Array.isArray(stored.rows) && stored.rows.length && Date.now() - stored.at < 3 * DAY) return stored.rows;
      const b = await scheduledBundle();
      const text = b && b.gp && b.gp.groups && b.gp.groups[group];
      if (text) {
        try {
          const rows = JSON.parse(text);
          const at = Date.parse(b.gp.fetched?.[group] || b.gp.updated_at || 0);
          if (Array.isArray(rows) && rows.length && Date.now() - at < 3 * DAY) {
            idbPut(group, { at: at || Date.now(), rows });
            return rows;
          }
        } catch { /* ignore bad copy */ }
      }
      return null;
    })();
    gpMem.set(group, p);
    return p;
  }

  let h3Promise = null;
  function loadH3() {
    if (window.h3?.cellToBoundary) return Promise.resolve(window.h3);
    if (!h3Promise) {
      h3Promise = new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = 'vendor/h3_browser.js';
        s.onload = () => resolve(window.h3 || null);
        s.onerror = () => resolve(null);
        document.head.appendChild(s);
      });
    }
    return h3Promise;
  }

  // ---------- Live refresh of globe layers ----------
  const overpass = (q) => nativeFetch('https://overpass-api.de/api/interpreter', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(120000),
    body: `data=${encodeURIComponent(`[out:json][timeout:90];${q}out center tags;`)}`,
  }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }).then((j) => j.elements);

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

  let placesIdx = null;
  async function countryPoints() {
    if (placesIdx) return placesIdx;
    const rows = (await saved('places')) || [];
    const a3 = new Map();
    const a2 = new Map();
    for (const r of [...rows].sort((x, y) => y.cap - x.cap || y.pop - x.pop)) {
      if (!a3.has(r.a3)) a3.set(r.a3, r);
      if (!a2.has(r.a2)) a2.set(r.a2, r);
    }
    placesIdx = { rows, a3, a2 };
    return placesIdx;
  }

  async function chokepoints() {
    const base = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services';
    const since = new Date(Date.now() - 45 * DAY).toISOString().slice(0, 10);
    const [list, daily] = await Promise.all([
      remote(`${base}/PortWatch_chokepoints_database/FeatureServer/0/query?${new URLSearchParams({ where: '1=1', outFields: 'portid,portname,lat,lon', f: 'json' })}`),
      remote(`${base}/Daily_Chokepoints_Data/FeatureServer/0/query?${new URLSearchParams({ where: `date >= DATE '${since}'`, outFields: 'date,portid,n_total,n_tanker', orderByFields: 'date DESC', resultRecordCount: '2000', f: 'json' })}`),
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
    return { features, datasetDate: latest ? new Date(latest).toISOString().slice(0, 10) : null, old: !(latest && Date.now() - latest < 14 * DAY) };
  }

  const LAYERS = {
    bases: { maxStale: 30*DAY, live: async()=>({features: osmPoints(await overpass('nwr["military"~"^(base|airfield|naval_base|barracks)$"]["name"];'),t=>['Military site',t.operator].filter(Boolean).join(' · '),0.02)}) },
    cables: { maxStale: 60*DAY, live: async()=>({features: osmPoints(await overpass('nwr["telecom"="cable"]["name"];'),t=>'Telecom cable (OSM)',0.05)}) },
    economic: { maxStale: 90*DAY, live: async()=>{ const j=await remote('https://api.worldbank.org/v2/country/all/indicator/FP.CPI.TOTL.ZG?format=json&per_page=20000&date=2023:2026'); const {a2}=await countryPoints(); const seen=new Set(),features=[]; for(const r of (j[1]||[])){ if(r.value==null||seen.has(r.country.id)||!a2.has(r.country.id))continue; seen.add(r.country.id); const c=a2.get(r.country.id); features.push(pt(c.lon,c.lat,r.country.value,`Inflation ${Number(r.value).toFixed(1)}% (${r.date}, World Bank)`)); } return {features,state:'live_feed'}; } },
    nuclear: { maxStale: 30 * DAY, live: async () => ({ features: osmPoints(await overpass('nwr["plant:source"="nuclear"];'), (t) => ['Nuclear plant', t.operator, t['plant:output:electricity']].filter(Boolean).join(' · '), 0.03) }) },
    minerals: { maxStale: 30 * DAY, live: async () => ({ features: osmPoints(await overpass('nwr["resource"~"(^|;)(lithium|cobalt|nickel|graphite|manganese|copper|uranium|rare_earth|rare_earths|platinum|tungsten|vanadium|antimony|gallium|germanium|tantalum|coltan)($|;)"]["name"];'), (t) => `Resource: ${String(t.resource).replace(/;/g, ', ')}`, 0.02) }) },
    datacenters: { maxStale: 30 * DAY, live: async () => ({ features: osmPoints(await overpass('nwr["telecom"="data_center"];'), (t) => ['Data centre', t.operator].filter(Boolean).join(' · ')) }) },
    spaceports: { maxStale: 14 * DAY, live: async () => {
      const pads = (await remote('https://ll.thespacedevs.com/2.2.0/pad/?limit=400&format=json')).results;
      const by = new Map();
      for (const p of pads) if (Number.isFinite(Number(p.latitude)) && p.location && !by.has(p.location.id)) by.set(p.location.id, pt(p.longitude, p.latitude, p.location.name, `${p.location.total_launch_count} launches recorded`));
      return { features: [...by.values()] };
    } },
    ships: { maxStale: 15 * MIN, live: async () => {
      const j = await remote('https://meri.digitraffic.fi/api/ais/v1/locations');
      const now = Date.now();
      return { features: j.features
        .filter((f) => now - f.properties.timestampExternal < HOUR && f.properties.sog > 0.5 && f.properties.sog < 60)
        .map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], `MMSI ${f.mmsi}`, `${f.properties.sog} kn, course ${f.properties.cog}°, reported ${new Date(f.properties.timestampExternal).toISOString().slice(11, 16)}Z`)) };
    } },
    chokepoints: { maxStale: 3 * DAY, live: async () => { const c = await chokepoints(); return { features: c.features, datasetDate: c.datasetDate, state: c.old ? 'stale_gap' : 'live_feed' }; } },
    flows: { maxStale: 30 * DAY, live: async () => {
      const year = new Date().getUTCFullYear() - 1;
      const j = await remote(`https://api.unhcr.org/population/v1/population/?limit=20000&yearFrom=${year}&yearTo=${year}&coo_all=true&coa_all=true`);
      const { a3 } = await countryPoints();
      const n = (v) => Number(v) || 0;
      const features = j.items
        .map((r) => ({ from: a3.get(r.coo_iso), to: a3.get(r.coa_iso), v: n(r.refugees) + n(r.asylum_seekers), r }))
        .filter((x) => x.from && x.to && x.from !== x.to && x.v > 0)
        .sort((a, b) => b.v - a.v)
        .slice(0, 50)
        .map((x) => ({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[x.from.lon, x.from.lat], [x.to.lon, x.to.lat]] }, properties: { name: `${x.r.coo_name} → ${x.r.coa_name}`, detail: `${x.v.toLocaleString('en-US')} refugees and asylum seekers (${x.r.year})`, value: x.v } }));
      return { features, datasetDate: String(year), state: 'cached_last_known' };
    } },
    natural: { maxStale: DAY, live: async () => ({ features: (await remote('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&limit=500')).events.map((e) => { const g = e.geometry[e.geometry.length - 1]; return g?.type === 'Point' ? pt(g.coordinates[0], g.coordinates[1], e.title, `${e.categories[0]?.title || ''} · last position ${String(g.date).slice(0, 10)}`) : null; }).filter(Boolean) }) },
    alerts: { maxStale: 6 * HOUR, live: async () => ({ features: (await remote('https://www.gdacs.org/gdacsapi/api/events/geteventlist/EVENTS4APP')).features.filter((f) => f.geometry?.type === 'Point').map((f) => pt(f.geometry.coordinates[0], f.geometry.coordinates[1], f.properties.name, `${f.properties.alertlevel} alert · ${String(f.properties.fromdate || '').slice(0, 10)}`, { level: f.properties.alertlevel })) }) },
    internet: { maxStale: 3 * HOUR, live: async () => {
      const now = Math.floor(Date.now() / 1000);
      const j = await remote(`https://api.ioda.inetintel.cc.gatech.edu/v2/outages/alerts?from=${now - 86400}&until=${now}&entityType=country&limit=2000`);
      const last = new Map();
      for (const a of [...j.data].sort((x, y) => x.time - y.time)) last.set(`${a.entity.code}:${a.datasource}`, a);
      const { a2 } = await countryPoints();
      const by = new Map();
      for (const a of last.values()) if (a.level !== 'normal' && a2.has(a.entity.code)) by.set(a.entity.code, [...(by.get(a.entity.code) || []), a]);
      return { features: [...by].map(([code, list]) => pt(a2.get(code).lon, a2.get(code).lat, list[0].entity.name, list.map((a) => `${a.datasource}: ${a.level}`).join(', '), { level: list.some((a) => a.level === 'critical') ? 'critical' : 'warning' })) };
    } },
    // NASA FIRMS thermal heat: the public CSVs are key-free but send no CORS headers, so the
    // Cloudflare worker proxies + filters them. DELAYED hours after overpass; heat/fire
    // aftermath only, never missile launch/interception detection.
    firms: { maxStale: DAY, live: async () => {
      let j = null;
      for (const url of ['/api/layers/firms', 'https://project-osint.pages.dev/api/layers/firms']) {
        try { j = await remote(url, { timeout: 60000 }); if (j && j.geojson) break; } catch { j = null; }
      }
      if (!j || !j.geojson) throw new Error('FIRMS proxy unreachable');
      return { features: j.geojson.features, state: j.data_state || 'delayed_feed', source: j.source, note: j.note, datasetDate: j.dataset_date };
    } },
  };

  // Live results are kept for a while so the page's own refresh timers do not re-download.
  const liveCache = new Map();
  const inflight = new Map();
  function refreshed(key, ttl, fn) {
    const hit = liveCache.get(key);
    if (hit && Date.now() - hit.at < (hit.ok ? ttl : 2 * MIN)) return Promise.resolve(hit.value);
    // Share one download when several callers ask for the same source at the same moment.
    if (inflight.has(key)) return inflight.get(key);
    const p = refreshedNow(key, fn).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  }
  async function refreshedNow(key, fn) {
    try {
      const value = await fn();
      liveCache.set(key, { at: Date.now(), ok: true, value });
      return value;
    } catch (err) {
      liveCache.set(key, { at: Date.now(), ok: false, value: null, error: err.message });
      return null;
    }
  }

  async function layer(id) {
    const def = LAYERS[id];
    const snap = await saved(`layer_${id}`);
    if (!def || (!snap && !def.live)) return null;
    const base = snap ? cachedCopy(snap, def.maxStale) : { data_state: 'stale_gap', offline_saved_copy: false, source: '', note: '', total: 0, geojson: { type: 'FeatureCollection', features: [] } };
    if (id === 'economic' && base.data_state !== 'stale_gap') base.data_state = 'cached_last_known';
    if (id === 'chokepoints' && base.dataset_date && Date.now() - Date.parse(base.dataset_date) > 14 * DAY) base.data_state = 'stale_gap';
    if (!def.live) return base;
    const out = await refreshed(`layer_${id}`, id === 'ships' ? MIN : 10 * MIN, def.live);
    if (!out || (!out.features.length && !['internet', 'alerts'].includes(id))) return base;
    return {
      ...base, offline_saved_copy: false, data_state: out.state || 'live_feed', fetched_at: nowIso(), age_s: 0, error: null,
      dataset_date: out.datasetDate ?? base.dataset_date ?? null, total: out.features.length,
      source: out.source ?? base.source, note: out.note ?? base.note,
      geojson: { type: 'FeatureCollection', features: out.features },
    };
  }

  // ---------- Satellites ----------
  const RECON_NAME = /^(YAOGAN|USA[ -]\d|NROL|OFEQ|SAR-LUPE|SARAH|CSO-|HELIOS|IGS[ -]|KONDOR)/i;
  function orbitClass(o) {
    const n = Number(o.MEAN_MOTION);
    if (Number(o.ECCENTRICITY) >= 0.25) return 'HEO';
    if (n >= 11.25) return 'LEO';
    if (n >= 0.99 && n <= 1.01) return 'GEO';
    return n > 1.01 ? 'MEO' : 'HIGH';
  }
  const SPACE = {
    leo: [['active'], (o) => orbitClass(o) === 'LEO', 500],
    meo: [['active'], (o) => orbitClass(o) === 'MEO', 300],
    geo: [['active'], (o) => orbitClass(o) === 'GEO', 400],
    military: [['military', 'active'], (o, g) => g === 'military' || RECON_NAME.test(o.OBJECT_NAME), 500],
    starlink: [['starlink'], null, 600], oneweb: [['oneweb'], null, 250], iridium: [['iridium-NEXT'], null, 100],
    weather: [['weather'], null, 150], eo: [['resource'], null, 300], sar: [['sar'], null, 250],
    gnss: [['gps-ops', 'galileo', 'glo-ops', 'beidou'], null, 200],
  };
  const sample = (list, cap) => (list.length <= cap ? list : Array.from({ length: cap }, (_, i) => list[Math.floor((i * list.length) / cap)]));

  // Startup: answer with the saved copy straight away and fetch the live elements in the background.
  // Once a live result is ready, the satellite overlay is told to reload that module.
  const liveSpace = new Map();
  const bgSpace = new Set();
  function background(fn) {
    const run = () => setTimeout(fn, 1500);
    if (document.readyState === 'complete') run();
    else window.addEventListener('load', run, { once: true });
  }
  function spaceLater(key, compute) {
    if (bgSpace.has(key)) return;
    bgSpace.add(key);
    background(async () => {
      try {
        const d = await compute();
        if (d && !d.offline_saved_copy) {
          liveSpace.set(key, d);
          document.dispatchEvent(new CustomEvent('osint:space-live', { detail: { key } }));
        }
      } catch { /* keep the saved copy */ }
      bgSpace.delete(key);
    });
  }

  async function spaceModule(id) {
    const snap = await saved(`space_${id}`);
    if (!snap) return null;
    if (liveSpace.has(`space_${id}`)) return liveSpace.get(`space_${id}`);
    const mod = SPACE[id];
    if (mod) spaceLater(`space_${id}`, () => spaceModuleLive(id));
    return cachedCopy(snap, 24 * HOUR);
  }

  async function spaceModuleLive(id) {
    const snap = await saved(`space_${id}`);
    if (!snap) return null;
    const mod = SPACE[id];
    if (mod) {
      const groups = await Promise.all(mod[0].map((g) => refreshed(`gp_${g}`, 3 * HOUR, () => gpGroup(g).then((rows) => { if (!rows) throw new Error('no elements'); return rows; }))));
      // Military / recon combines the military group with recon names from the full catalogue.
      // If the full catalogue is unavailable, still show the current military group.
      const usable = groups.filter((g) => Array.isArray(g) && g.length);
      if (usable.length && (groups.every((g) => Array.isArray(g) && g.length) || (id === 'military' && Array.isArray(groups[0]) && groups[0].length))) {
        const byId = new Map();
        groups.forEach((rows, i) => {
          if (!Array.isArray(rows)) return;
          for (const o of rows) {
            if (mod[1] && !mod[1](o, mod[0][i])) continue;
            if ((Date.now() - Date.parse(`${o.EPOCH}Z`)) / DAY > 30) continue;
            byId.set(o.NORAD_CAT_ID, o);
          }
        });
        const all = [...byId.values()];
        if (all.length) {
          const shown = sample(all, mod[2]);
          return { ...clone(snap), offline_saved_copy: false, ok: true, data_state: 'live_feed', fetched_at: nowIso(), age_s: 0, total: all.length, shown: shown.length, errors: [], satellites: shown.map((o) => ({ orbit: orbitClass(o), omm: o })) };
        }
      }
    }
    return cachedCopy(snap, 24 * HOUR);
  }

  async function nasa() {
    const snap = await saved('nasa');
    if (!snap) return null;
    if (liveSpace.has('nasa')) return liveSpace.get('nasa');
    spaceLater('nasa', () => nasaLive());
    return cachedCopy(snap, 30 * DAY, snap.refreshed_at);
  }

  async function nasaLive() {
    const snap = await saved('nasa');
    if (!snap) return null;
    const rows = await refreshed('gp_active', 3 * HOUR, () => gpGroup('active').then((rows) => { if (!rows) throw new Error('no elements'); return rows; }));
    if (Array.isArray(rows) && rows.length) {
      const byId = new Map(rows.map((o) => [Number(o.NORAD_CAT_ID), o]));
      const at = nowIso();
      const satellites = [];
      const missing = [];
      for (const s of snap.satellites.concat(snap.missing || [])) {
        const o = byId.get(Number(s.norad_id));
        const epochAge = o ? (Date.now() - Date.parse(`${o.EPOCH}Z`)) / DAY : null;
        if (!o || epochAge > 30) { missing.push({ norad_id: s.norad_id, name: s.name, reason: o ? `elements ${Math.round(epochAge)} days old` : 'no public elements returned', data_state: 'stale_gap' }); continue; }
        satellites.push({ norad_id: s.norad_id, name: s.name, group: s.group, role: s.role, note: s.note, omm: o, epoch: `${o.EPOCH}Z`, source: 'CelesTrak GP', fetched_at: at, data_state: epochAge > 7 ? 'stale_gap' : 'live_feed' });
      }
      if (satellites.length) {
        const counts = {};
        for (const s of satellites) counts[s.data_state] = (counts[s.data_state] || 0) + 1;
        const overall = ['live_feed', 'fallback_provider', 'cached_last_known', 'stale_gap'].find((k) => counts[k]);
        return { ...clone(snap), offline_saved_copy: false, ok: true, data_state: overall, state_counts: counts, refreshed_at: at, fetched_at: at, age_s: 0, total: satellites.length, nasa_count: satellites.filter((s) => s.role === 'nasa').length, partner_count: satellites.filter((s) => s.role === 'partner').length, satellites, missing, error: null };
      }
    }
    const d = cachedCopy(snap, 30 * DAY, snap.refreshed_at);
    d.satellites = d.satellites.map((s) => ({ ...s, data_state: d.data_state }));
    return d;
  }

  // ---------- News, events ----------
  const REGION_KEYWORDS = {
    mideast: /\b(iran|israel|gaza|lebanon|hezbollah|houthi|yemen|syria|iraq|hormuz|qatar|saudi|uae|gulf|palestin|tehran|middle east|red sea)\b/i,
    ukraine: /\b(ukraine|russia|kyiv|moscow|putin|zelensky|donetsk|crimea|kremlin|nato)\b/i,
    africa: /\b(nigeria|sahel|sudan|mali|niger|burkina|boko haram|iswap|congo|drc|ethiopia|somalia|kenya|africa|kordofan|darfur|lagos|abuja|borno)\b/i,
    asia: /\b(china|taiwan|korea|japan|myanmar|india|pakistan|philippines|south china sea|beijing|asia|indo-pacific)\b/i,
    americas: /\b(venezuela|mexico|cuba|brazil|haiti|colombia|canada|trump|us |united states|washington|pentagon|cartel)\b/i,
  };
  const classifyRegion = (text) => Object.keys(REGION_KEYWORDS).find((k) => REGION_KEYWORDS[k].test(text)) || 'global';
  // Browser-live wires: only outlets verified (2026-12-30) to send
  // Access-Control-Allow-Origin: * and to carry today's headlines, so a static
  // host (GitHub Pages, no server/KV/scheduler) still shows real current news.
  // Outlets without CORS (BBC, Al Jazeera, Guardian, France 24, UN, CBS, Google
  // News) are NOT faked here; they only appear via the server/scheduler copy,
  // clearly labelled CACHED with its date, and are dropped once older than 72 h.
  const BROWSER_FEEDS = [
    { id: 'DW', name: 'DW World', url: 'https://rss.dw.com/rdf/rss-en-world', badge: 'tt' },
    { id: 'ABC', name: 'ABC News International', url: 'https://abcnews.com/abcnews/internationalheadlines', badge: 'tg' },
    { id: 'NYT', name: 'NYT World', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', badge: 'tt' },
    { id: 'CNA', name: 'CNA World', url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=10416', badge: 'tg' },
    { id: 'DAWN', name: 'Dawn', url: 'https://www.dawn.com/feeds/home', badge: 'tt' },
    { id: 'VANGUARD', name: 'Vanguard Nigeria', url: 'https://www.vanguardngr.com/feed/', badge: 'tg' },
    { id: 'DAILYTRUST', name: 'Daily Trust', url: 'https://dailytrust.com/feed/', badge: 'tt' },
  ];
  function parseRss(xml, f) {
    const doc = new DOMParser().parseFromString(xml, 'text/xml');
    const txt = (el, sel) => (el.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
    return [...doc.querySelectorAll('item, entry')].slice(0, 30).map((it) => {
      const title = txt(it, 'title');
      const link = txt(it, 'link') || it.querySelector('link')?.getAttribute('href') || '';
      const pubRaw = txt(it, 'pubDate') || txt(it, 'date') || txt(it, 'published') || txt(it, 'updated');
      const t = pubRaw ? Date.parse(pubRaw) : NaN;
      const desc = (txt(it, 'description') || txt(it, 'summary')).replace(/<[^>]*>/g, ' ').slice(0, 220);
      return { source_id: f.id, source_name: f.name, via: null, data_state: 'live_feed', badge: f.badge, title, summary: desc, url: /^https?:\/\//i.test(link) ? link : '#', pub_date: Number.isFinite(t) ? new Date(t).toISOString() : null, pub_ts: Number.isFinite(t) ? t : 0, region: classifyRegion(`${title} ${desc}`) };
    }).filter((i) => i.title);
  }

  let newsState = null;
  async function news(params) {
    const snap = await saved('news');
    if (!snap) return null;
    if (!newsState) {
      // Saved copy is a fallback only: past 48 h it is a stale gap, and items
      // older than 72 h are never shown as current headlines.
      const d = cachedCopy(snap, 48 * HOUR, snap.updated_at);
      d.feeds = d.feeds.map((f) => ({ ...f, data_state: d.data_state }));
      d.items = d.items.filter((i) => i.pub_ts && Date.now() - i.pub_ts < 72 * HOUR)
        .map((i) => ({ ...i, data_state: d.data_state }));
      newsState = d;
    }
    const live = await refreshed('news', 50 * 1000, async () => {
      const res = await Promise.allSettled(BROWSER_FEEDS.map(async (f) => parseRss(await remote(f.url, { text: true, timeout: 12000 }), f)));
      const got = res.map((r, i) => ({ feed: BROWSER_FEEDS[i], items: r.status === 'fulfilled' ? r.value.filter((x) => x.pub_ts && Date.now() - x.pub_ts < 72 * HOUR).sort((a, b) => b.pub_ts - a.pub_ts).slice(0, 25) : [] }));
      if (!got.some((g) => g.items.length)) throw new Error('no browser-readable news feed answered');
      return got;
    });
    let d = newsState;
    if (live) {
      const ids = new Set(live.filter((g) => g.items.length).map((g) => g.feed.id));
      const items = [];
      const seen = new Set();
      const fresh = live.flatMap((g) => g.items);
      const kept = snap.items.filter((i) => !ids.has(i.source_id) && i.pub_ts && Date.now() - i.pub_ts < 72 * HOUR)
        .map((i) => ({ ...i, data_state: 'cached_last_known' }));
      for (const item of [...fresh, ...kept].sort((a, b) => b.pub_ts - a.pub_ts)) {
        const norm = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
        if (!seen.has(norm)) { seen.add(norm); items.push(item); }
      }
      const feeds = snap.feeds.map((f) => {
        const g = live.find((x) => x.feed.id === f.id);
        if (g && g.items.length) return { ...f, ok: true, count: g.items.length, data_state: 'live_feed' };
        const keptCount = kept.filter((i) => i.source_id === f.id).length;
        return { ...f, ok: keptCount > 0, count: keptCount, data_state: keptCount ? 'cached_last_known' : 'stale_gap' };
      });
      for (const g of live) {
        if (g.items.length && !feeds.some((f) => f.id === g.feed.id)) {
          feeds.push({ id: g.feed.id, name: g.feed.name, via: null, ok: true, count: g.items.length, data_state: 'live_feed' });
        }
      }
      d = { ...clone(snap), offline_saved_copy: false, ok: true, items, feeds, total: items.length, updated_at: nowIso(), fetched_at: nowIso(), data_state: 'live_feed', live_sources: [...ids] };
      newsState = d;
    }
    const region = params.get('region') || 'all';
    const limit = Math.max(1, Math.min(300, Number(params.get('limit')) || 40));
    const filtered = region !== 'all' ? d.items.filter((i) => i.region === region) : d.items;
    return { ...d, region, total: filtered.length, items: filtered.slice(0, limit) };
  }

  // Same place list and rules as server/globe.js.
  const P = (re, label, lon, lat, rank = 1) => ({ re: new RegExp(`\\b(${re})\\b`, 'i'), label, lon, lat, rank });
  const PLACES = [
    P('strait of hormuz|hormuz', 'Strait of Hormuz', 56.4, 26.6, 3), P('red sea', 'Red Sea', 39.5, 19.0, 2), P('gaza', 'Gaza', 34.4, 31.45, 3),
    P('west bank|ramallah|jenin', 'West Bank', 35.25, 31.95, 3), P('jerusalem', 'Jerusalem', 35.21, 31.77, 3), P('beirut', 'Beirut', 35.5, 33.89, 3),
    P('damascus', 'Damascus', 36.29, 33.51, 3), P('tehran', 'Tehran', 51.39, 35.69, 3), P('baghdad', 'Baghdad', 44.37, 33.31, 3), P('sanaa', 'Sanaa', 44.2, 15.35, 3),
    P('kyiv|kiev', 'Kyiv', 30.52, 50.45, 3), P('kharkiv', 'Kharkiv', 36.23, 49.99, 3), P('odesa|odessa', 'Odesa', 30.72, 46.48, 3), P('donetsk|donbas', 'Donetsk', 37.8, 48.0, 3),
    P('zaporizhzhia', 'Zaporizhzhia', 35.14, 47.84, 3), P('crimea', 'Crimea', 34.1, 45.3, 2), P('moscow', 'Moscow', 37.62, 55.75, 3),
    P('borno|maiduguri', 'Borno, Nigeria', 13.15, 11.85, 3), P('niger state', 'Niger State, Nigeria', 5.6, 9.9, 3), P('abuja', 'Abuja', 7.49, 9.06, 3), P('lagos', 'Lagos', 3.38, 6.52, 3),
    P('khartoum', 'Khartoum', 32.56, 15.5, 3), P('darfur|el[- ]fasher', 'Darfur', 25.35, 13.63, 3), P('kordofan|el[- ]obeid', 'Kordofan', 30.22, 13.18, 3),
    P('goma', 'Goma', 29.23, -1.68, 3), P('mogadishu', 'Mogadishu', 45.34, 2.04, 3), P('kabul', 'Kabul', 69.17, 34.53, 3), P('taiwan', 'Taiwan', 121.0, 23.7, 2),
    P('south china sea', 'South China Sea', 114.0, 14.0, 2), P('kashmir', 'Kashmir', 75.0, 34.1, 2),
    P('israel|israeli', 'Israel', 34.9, 31.4), P('lebanon|hezbollah', 'Lebanon', 35.8, 33.9), P('syria|syrian', 'Syria', 38.5, 35.0), P('iran|iranian', 'Iran', 53.7, 32.4),
    P('iraq|iraqi', 'Iraq', 43.7, 33.2), P('yemen|houthi|houthis', 'Yemen', 47.6, 15.6), P('saudi', 'Saudi Arabia', 45.1, 23.9), P('turkey|turkish', 'Turkey', 35.2, 39.0),
    P('ukraine|ukrainian', 'Ukraine', 31.2, 48.4), P('russia|russian', 'Russia', 45.0, 56.0), P('nigeria|nigerian', 'Nigeria', 8.7, 9.1), P('sudan|sudanese', 'Sudan', 30.2, 15.6),
    P('south sudan', 'South Sudan', 30.3, 7.3, 2), P('somalia|somali', 'Somalia', 46.2, 5.2), P('ethiopia|ethiopian', 'Ethiopia', 39.6, 8.6), P('congo|drc', 'DR Congo', 23.6, -2.9),
    P('mali', 'Mali', -3.5, 17.0), P('burkina', 'Burkina Faso', -1.6, 12.3), P('niger', 'Niger', 9.4, 17.0), P('chad', 'Chad', 18.7, 15.4), P('cameroon', 'Cameroon', 12.4, 6.0),
    P('libya|libyan', 'Libya', 17.2, 27.0), P('egypt|egyptian', 'Egypt', 30.8, 26.8), P('mozambique', 'Mozambique', 37.0, -13.5), P('myanmar', 'Myanmar', 96.0, 21.0),
    P('china|chinese|beijing', 'China', 104.0, 35.9), P('north korea|pyongyang', 'North Korea', 127.0, 40.0, 2), P('south korea|seoul', 'South Korea', 127.8, 36.4, 2),
    P('japan|japanese', 'Japan', 138.3, 36.2), P('philippines|philippine', 'Philippines', 122.9, 12.9), P('india|indian', 'India', 79.0, 22.0), P('pakistan|pakistani', 'Pakistan', 69.3, 30.4),
    P('afghanistan|afghan', 'Afghanistan', 66.0, 33.9), P('thailand|thai', 'Thailand', 101.0, 15.9), P('cambodia|cambodian', 'Cambodia', 104.9, 12.6),
    P('venezuela|venezuelan', 'Venezuela', -66.6, 7.1), P('colombia|colombian', 'Colombia', -74.3, 4.6), P('mexico|mexican', 'Mexico', -102.5, 23.6), P('haiti|haitian', 'Haiti', -72.3, 19.0),
    P('cuba|cuban', 'Cuba', -79.0, 21.8), P('armenia', 'Armenia', 45.0, 40.1), P('azerbaijan', 'Azerbaijan', 47.6, 40.3), P('serbia|kosovo', 'Serbia / Kosovo', 21.0, 43.0),
    P('poland|polish', 'Poland', 19.1, 52.0),
  ];
  
  const CONFLICT = /\b(war|strikes?|airstrikes?|attack(s|ed)?|kill(s|ed|ing)?|dead|bomb(s|ed|ing)?|missiles?|drones?|troops?|military|army|militants?|gunmen|bandits?|clash(es)?|ceasefire|offensive|shell(ed|ing)|hostages?|raid(s|ed)?|invasion|sanctions?|embargo|blockade|navy|nuclear|protest(s|ers)?|coup)\b/i;
  const HARD = /\b(kill(s|ed|ing)?|dead|airstrikes?|strikes?|bomb(s|ed|ing)?|missiles?|attack(s|ed)?|massacre|offensive)\b/i;

  function globeEvents(n) {
    const cutoff = Date.now() - 48 * HOUR;
    const buckets = new Map();
    for (const item of n.items || []) {
      if (!item.pub_ts || item.pub_ts < cutoff) continue;
      if (!CONFLICT.test(item.title)) continue;
      const hits = PLACES.filter((p) => p.re.test(item.title)).sort((a, b) => b.rank - a.rank);
      if (!hits.length) continue;
      const place = hits[0];
      if (!buckets.has(place.label)) buckets.set(place.label, { place, items: [] });
      buckets.get(place.label).items.push(item);
    }
    return [...buckets.values()].map(({ place, items }) => {
      items.sort((a, b) => b.pub_ts - a.pub_ts);
      const outlets = [...new Set(items.map((i) => i.source_name))];
      return {
        place: place.label, coords: [place.lon, place.lat], region: items[0].region,
        severity: items.some((i) => HARD.test(i.title)) ? 'HIGH' : 'INFO',
        latest: items[0].pub_date, count: items.length, outlets,
        corroboration: outlets.length >= 2 ? '2+ outlets mention this place' : 'single outlet',
        headlines: items.slice(0, 5).map((i) => ({ title: i.title, url: i.url, source: i.source_name, time: i.pub_date })),
      };
    }).sort((a, b) => Date.parse(b.latest) - Date.parse(a.latest));
  }

  async function globe() {
    const snap = await saved('globe');
    if (!snap) return null;
    const n = await news(new URLSearchParams('limit=300'));
    if (n && !n.offline_saved_copy) {
      const events = globeEvents(n);
      return { ...clone(snap), offline_saved_copy: false, ok: true, events, total: events.length, feeds: n.feeds, updated_at: n.updated_at, fetched_at: n.updated_at, data_state: 'live_feed' };
    }
    return cachedCopy(snap, 7 * DAY, snap.updated_at);
  }

  async function earthquakes() {
    const live = await refreshed('quakes', 3 * MIN, () => remote('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson'));
    if (live && Array.isArray(live.features)) {
      const at = nowIso();
      return { ok: true, source: 'USGS M4.5+ (7 days)', timestamp: at, geojson: live, total: live.features.length, fetched_at: at, age_s: 0, data_state: 'live_feed' };
    }
    const snap = await saved('earthquakes');
    return snap ? cachedCopy(snap, 7 * DAY) : null;
  }

  const nm = (a, b, c, d) => {
    const R = 3440.065;
    const p1 = a * Math.PI / 180, p2 = c * Math.PI / 180;
    const dp = p2 - p1, dl = (d - b) * Math.PI / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  async function aircraft(params) {
    // adsb.lol does not allow browser requests, so file mode shows the saved military aircraft copy.
    const snap = await saved('aircraft_mil');
    if (!snap) return null;
    const d = cachedCopy(snap, 7 * DAY);
    // The scheduler refreshes this copy every 15 minutes. If that refresh is recent, it is current data.
    if (scheduledFresh(snap, 45 * MIN)) {
      d.data_state = 'live_feed';
      d.offline_saved_copy = false;
      d.scheduled_refresh = true;
    } else if (snap.scheduler && snap.fetched_at && Date.now() - Date.parse(snap.fetched_at) > 6 * HOUR) {
      d.data_state = 'stale_gap';
    }
    if ((params.get('mode') || 'mil') === 'point') {
      const lat = Number(params.get('lat') || 26.5), lon = Number(params.get('lon') || 56.3), dist = Number(params.get('dist') || 250);
      d.aircraft = d.aircraft.filter((a) => nm(lat, lon, a.lat, a.lon) <= dist);
      d.total = d.aircraft.length;
      d.mode = 'point';
      d.source = `${d.source} (saved copy, military aircraft only)`;
    }
    return d;
  }

  async function gnss() {
    const snap = await saved('gnss_status');
    if (!snap) return null;
    const d = clone(snap);
    const i = d.interference;
    i.data_state = i.dataset_date && Date.now() - Date.parse(`${i.dataset_date}T23:59:59Z`) <= 48 * HOUR ? 'cached_last_known' : 'stale_gap';
    try {
      const b = await scheduledBundle();
      const jam = b && b.gnss_jam;
      if (jam && jam.csv && jam.date && (!i.dataset_date || jam.date >= i.dataset_date)) {
        const h3 = await loadH3();
        if (h3) {
          const features = [];
          for (const line of jam.csv.trim().split(/\r?\n/).slice(1)) {
            const [hex, good, bad] = line.split(',');
            const g = Number(good), bd = Number(bad);
            if (!hex || !(g + bd > 0)) continue;
            const pct = (bd - 1) / (g + bd);
            const level = pct > 0.1 ? 'high' : pct > 0.02 ? 'medium' : null;
            if (!level) continue;
            const bnd = h3.cellToBoundary(hex, true);
            const wraps = Math.max(...bnd.map((q) => q[0])) - Math.min(...bnd.map((q) => q[0])) > 180;
            const ring = wraps ? bnd.map(([lon, lat]) => [lon < 0 ? lon + 360 : lon, lat]) : bnd;
            features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: { level, good: g, bad: bd } });
          }
          if (features.length) {
            const fresh = Date.now() - Date.parse(`${jam.date}T23:59:59Z`) <= 48 * HOUR;
            d.interference = {
              ...i,
              data_state: fresh ? 'live_feed' : 'stale_gap',
              source: jam.source || i.source,
              dataset_date: jam.date,
              marked_suspect: Boolean(jam.suspect),
              fetched_at: jam.fetched_at || b.updated_at || null,
              high: features.filter((f) => f.properties.level === 'high').length,
              medium: features.filter((f) => f.properties.level === 'medium').length,
              geojson: { type: 'FeatureCollection', features },
              scheduled_refresh: true,
              error: null,
            };
          }
        }
      }
    } catch { /* keep the saved grid */ }
    const txt = await refreshed('yuma', 6 * HOUR, () => remote('https://celestrak.org/GPS/almanac/Yuma/almanac.yuma.txt', { text: true }));
    if (txt) {
      const prns = [];
      for (const block of txt.split(/\*{4,}[^\n]*\*{4,}/)) {
        const id = block.match(/^ID:\s+(\d+)/m);
        const h = block.match(/^Health:\s+(\d+)/m);
        if (id && h) prns.push({ prn: Number(id[1]), healthy: Number(h[1]) === 0 });
      }
      if (prns.length) d.gps_health = { ...d.gps_health, data_state: 'fallback_provider', source: 'CelesTrak YUMA almanac', fetched_at: nowIso(), total: prns.length, unhealthy_prns: prns.filter((p) => !p.healthy).map((p) => p.prn), error: null };
    } else d.gps_health = { ...d.gps_health, data_state: 'cached_last_known' };
    return d;
  }

  // Scout place signals counted in the browser from the live wire, so static
  // hosting (no scheduler/KV) still gets current signals instead of a frozen copy.
  // Counting rules only: headlines per place, outlets, cadence. No invented events.
  const NEGATIVE = /\b(kill|killed|dead|death|attack|strike|bomb|war|clash|crisis|threat|sanction|hostage|missile|drone|offensive|violence|protest|coup)\w*\b/i;
  function scoutSignals(items) {
    const now = Date.now();
    const by = new Map();
    for (const i of items || []) {
      if (!i.pub_ts || now - i.pub_ts > 48 * HOUR) continue;
      const place = PLACES.filter((p) => p.re.test(i.title)).sort((a, b) => b.rank - a.rank)[0];
      if (!place) continue;
      if (!by.has(place.label)) by.set(place.label, { place, list: [] });
      by.get(place.label).list.push(i);
    }
    const out = [];
    for (const { place, list } of by.values()) {
      const recent = list.filter((i) => now - i.pub_ts <= 12 * HOUR).sort((a, b) => b.pub_ts - a.pub_ts);
      const prior = list.filter((i) => now - i.pub_ts > 12 * HOUR);
      if (!recent.length) continue;
      const outlets = new Set(recent.map((i) => i.source_name));
      const headlines = recent.slice(0, 3).map((i) => ({ title: i.title, url: i.url, source: i.source_name, time: i.pub_date }));
      const base = { place: place.label, coords: [place.lon, place.lat], headlines };
      if (outlets.size >= 3 && recent.length >= 4) {
        out.push({ ...base, lens: 'psychosphere', tag: 'media amplification', status: 'uncorroborated lead/signal', modalities: ['text_media'], detail: `${recent.length} headlines from ${outlets.size} outlets in 12 h` });
      } else if (recent.length >= 3 && recent.length >= 2 * (prior.length / 3)) {
        out.push({ ...base, lens: 'behavioralist', tag: 'reporting cadence', detail: `${recent.length} headlines in 12 h vs ${prior.length} in the prior 36 h` });
      } else if (recent.length >= 2 && outlets.size >= 2) {
        out.push({ ...base, lens: 'behavioralist', tag: 'multi-outlet reporting', detail: `${recent.length} headlines from ${outlets.size} outlets in 12 h` });
      }
      const share = (l) => (l.length ? l.filter((i) => NEGATIVE.test(i.title)).length / l.length : 0);
      if (recent.length >= 3 && prior.length >= 3 && share(recent) - share(prior) >= 0.34) {
        out.push({ ...base, lens: 'psychosphere', tag: 'sentiment anomaly', status: 'uncorroborated lead/signal', modalities: ['text_media'], detail: `negative-wording share ${Math.round(share(prior) * 100)}% -> ${Math.round(share(recent) * 100)}%` });
      }
    }
    return out.sort((a, b) => Date.parse(b.headlines[0]?.time || 0) - Date.parse(a.headlines[0]?.time || 0));
  }

  async function analysis() {
    const snap = await saved('analysis');
    if (!snap) return null;
    const n = await news(new URLSearchParams('limit=300'));
    if (n && !n.offline_saved_copy && n.data_state === 'live_feed') {
      const d = clone(snap);
      d.place_signals = scoutSignals(n.items);
      d.items = (d.items || []).filter((i) => i.time && Date.now() - Date.parse(i.time) <= 48 * HOUR);
      d.headlines_scanned = n.items.length;
      d.data_state = 'live_feed';
      d.offline_saved_copy = false;
      d.fetched_at = n.updated_at || nowIso();
      d.updated_at = d.fetched_at;
      return d;
    }
    const d = cachedCopy(snap, 48 * HOUR);
    if (scheduledFresh(snap, 45 * MIN)) {
      // Keep the scheduler's own label (live_feed, or fallback_provider when some wires failed).
      d.data_state = snap.data_state === 'live_feed' ? 'live_feed' : (snap.data_state || 'fallback_provider');
      d.offline_saved_copy = false;
      d.scheduled_refresh = true;
    }
    return d;
  }

  async function route(u) {
    const p = u.pathname.slice(u.pathname.indexOf('/api/'));
    const q = u.searchParams;
    let m;
    if ((m = p.match(/^\/api\/layers\/([a-z]+)$/))) return layer(m[1]);
    if (p === '/api/space' && q.get('module')) return spaceModule(q.get('module'));
    if (p === '/api/live/nasa-satellites') return nasa();
    if (p === '/api/space/gnss') return gnss();
    if (p === '/api/live/aircraft') return aircraft(q);
    if (p === '/api/live/news') return news(q);
    if (p === '/api/live/globe') return globe();
    if (p === '/api/live/earthquakes') return earthquakes();
    if (p === '/api/analysis') return analysis();
    if (p === '/api/scout/deltas') return saved('scout');
    if (p === '/api/data-states') {
      const snap = await saved('data_states');
      if (!snap) return null;
      return { sources: snap.sources.map((s) => (s.last_live_fetch && s.data_state !== 'stale_gap' ? { ...s, data_state: 'cached_last_known' } : s)) };
    }
    return undefined;
  }

  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    let u = null;
    try { u = new URL(url, location.href); } catch { /* not a URL */ }
    const method = (init?.method || input?.method || 'GET').toUpperCase();
    const local = u && (isFile ? u.protocol === 'file:' : u.origin === location.origin);
    if (local && u.pathname.includes('/api/') && method === 'GET' && (await offlineActive)) {
      const data = await route(u);
      if (data) return new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (data === null) return new Response(JSON.stringify({ ok: false, error: 'saved copy missing' }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    }
    return nativeFetch(input, init);
  };
  if (isFile) window.OSINT_FILE_MODE = true;
})();
