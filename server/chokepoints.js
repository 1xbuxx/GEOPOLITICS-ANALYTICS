'use strict';

// Daily chokepoint transit calls from IMF PortWatch (keyless ArcGIS service, derived from AIS).
// PortWatch publishes in weekly batches, so the newest day is normally several days old. It is not live tracking.

const BASE = 'https://services9.arcgis.com/weJ1QsnbMYJlCHdG/arcgis/rest/services/Daily_Chokepoints_Data/FeatureServer/0/query';
const PORTS = {
  'nv-hormuz': 'Strait of Hormuz',
  'nv-bab': 'Bab el-Mandeb Strait',
  'nv-suez': 'Suez Canal',
  'nv-malacca': 'Malacca Strait',
};
const TTL_MS = 6 * 3600000;
let cache = null;

async function series(name) {
  const q = new URLSearchParams({ where: `portname='${name}'`, outFields: 'date,n_total,n_tanker', orderByFields: 'date DESC', resultRecordCount: '400', f: 'json' });
  const r = await fetch(`${BASE}?${q}`, { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json();
  if (!j.features?.length) throw new Error(j.error?.message || 'no rows');
  return j.features.map((f) => ({ ...f.attributes, date: new Date(f.attributes.date).toISOString().slice(0, 10) }));
}

const avg = (rows, key) => (rows.length ? Math.round((rows.reduce((a, r) => a + r[key], 0) / rows.length) * 10) / 10 : null);

async function fetchChokepoints() {
  if (cache && Date.now() - Date.parse(cache.timestamp) < TTL_MS) return cache;
  const ids = Object.keys(PORTS);
  const results = await Promise.all(ids.map(async (id) => {
    const rows = await series(PORTS[id]);
    const week = rows.slice(0, 7);
    const yearAgo = rows.slice(364, 371);
    return {
      id, name: PORTS[id], data_date: week[0].date,
      transits_7d_avg: avg(week, 'n_total'), tankers_7d_avg: avg(week, 'n_tanker'),
      year_earlier_7d_avg: yearAgo.length === 7 ? avg(yearAgo, 'n_total') : null,
    };
  }));
  cache = { ok: true, source: 'IMF PortWatch', timestamp: new Date().toISOString(), chokepoints: results };
  return cache;
}

module.exports = { fetchChokepoints };
