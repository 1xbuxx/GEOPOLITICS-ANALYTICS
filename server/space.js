'use strict';

// Satellite and space-domain modules. Elements come from CelesTrak GP and are cached per group on disk.
// Positions are computed in the browser with SGP4; nothing here invents a position or a satellite.

const fs = require('node:fs');
const path = require('node:path');
const { ageState, ageSeconds, worstState } = require('./datastate');

const CACHE_DIR = path.join(__dirname, '..', 'runtime_data', 'space');
const HOUR = 3600000;
const TTL_MS = 3 * HOUR; // CelesTrak asks clients not to re-download more than every 2 h
const LIVE_MS = TTL_MS + 15 * 60000;
const MAX_STALE_MS = 24 * HOUR;
const RETRY_MS = 2 * HOUR;
const DROP_EPOCH_DAYS = 30;
const SOURCE = 'CelesTrak GP';

const RECON_NAME = /^(YAOGAN|USA[ -]\d|NROL|OFEQ|SAR-LUPE|SARAH|CSO-|HELIOS|IGS[ -]|KONDOR)/i;

// Orbit class from mean motion (rev/day) and eccentricity.
function orbitClass(o) {
  const n = Number(o.MEAN_MOTION);
  if (Number(o.ECCENTRICITY) >= 0.25) return 'HEO';
  if (n >= 11.25) return 'LEO';
  if (n >= 0.99 && n <= 1.01) return 'GEO';
  return n > 1.01 ? 'MEO' : 'HIGH';
}

const M = (id, label, category, groups, cap, color, rule, filter) => ({ id, label, category, groups, cap, color, rule, filter });
const MODULES = [
  M('leo', 'LEO objects', 'Orbit class', ['active'], 500, '#38bdf8', 'Active catalogue, mean motion >= 11.25 rev/day', (o) => orbitClass(o) === 'LEO'),
  M('meo', 'MEO objects', 'Orbit class', ['active'], 300, '#a3e635', 'Active catalogue, 1.01 < mean motion < 11.25, eccentricity < 0.25', (o) => orbitClass(o) === 'MEO'),
  M('geo', 'GEO objects', 'Orbit class', ['active'], 400, '#facc15', 'Active catalogue, mean motion 0.99-1.01, eccentricity < 0.25', (o) => orbitClass(o) === 'GEO'),
  M('military', 'Military / recon', 'Defence', ['military', 'active'], 500, '#ff073a', 'CelesTrak "military" group plus names starting YAOGAN, USA n, NROL, OFEQ, SAR-LUPE, SARAH, CSO, HELIOS, IGS, KONDOR. Only satellites with published elements; a name does not prove a mission.', (o, g) => g === 'military' || RECON_NAME.test(o.OBJECT_NAME)),
  M('starlink', 'Starlink', 'Communications', ['starlink'], 600, '#e5e7eb', 'CelesTrak "starlink" group'),
  M('oneweb', 'OneWeb', 'Communications', ['oneweb'], 250, '#c4b5fd', 'CelesTrak "oneweb" group'),
  M('iridium', 'Iridium NEXT', 'Communications', ['iridium-NEXT'], 100, '#f9a8d4', 'CelesTrak "iridium-NEXT" group'),
  M('weather', 'Weather', 'Weather / EO / SAR', ['weather'], 150, '#22d3ee', 'CelesTrak "weather" group'),
  M('eo', 'Earth observation', 'Weather / EO / SAR', ['resource'], 300, '#34d399', 'CelesTrak "resource" group'),
  M('sar', 'SAR radar imaging', 'Weather / EO / SAR', ['sar'], 250, '#fb923c', 'CelesTrak "sar" group (orbits only, no SAR imagery)'),
  M('gnss', 'GNSS constellations', 'GNSS', ['gps-ops', 'galileo', 'glo-ops', 'beidou'], 200, '#fde047', 'CelesTrak GPS, Galileo, GLONASS and BeiDou groups'),
];

const mem = new Map();
const tried = new Map();
const inflight = new Map();
const cacheFile = (g) => path.join(CACHE_DIR, `${g}.json`);

function load(group) {
  if (!mem.has(group)) {
    try { mem.set(group, JSON.parse(fs.readFileSync(cacheFile(group), 'utf8'))); } catch { return null; }
  }
  return mem.get(group);
}

async function refresh(group) {
  tried.set(group, { at: Date.now(), error: null });
  try {
    const r = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${group}&FORMAT=json`, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(45000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const rows = await r.json();
    if (!Array.isArray(rows) || !rows.length) throw new Error('empty element set');
    const entry = { fetched_at: new Date().toISOString(), rows };
    mem.set(group, entry);
    try { fs.mkdirSync(CACHE_DIR, { recursive: true }); fs.writeFileSync(cacheFile(group), JSON.stringify(entry)); } catch { /* memory only */ }
  } catch (err) {
    tried.get(group).error = err.cause?.code || err.message;
  }
}

async function getGroup(group) {
  const have = load(group);
  const due = !have || Date.now() - Date.parse(have.fetched_at) > TTL_MS;
  const last = tried.get(group);
  if (due && (!last || Date.now() - last.at > (have ? RETRY_MS : 60000))) {
    if (!inflight.has(group)) inflight.set(group, refresh(group).finally(() => inflight.delete(group)));
  }
  if (inflight.has(group)) await inflight.get(group);
  const entry = load(group);
  const error = tried.get(group)?.error || null;
  return { group, entry, error, state: ageState(entry?.fetched_at, { liveMs: LIVE_MS, maxStaleMs: MAX_STALE_MS, failed: Boolean(error) }) };
}

// Evenly spaced sample so a capped constellation still covers all its planes.
function sample(list, cap) {
  if (list.length <= cap) return list;
  return Array.from({ length: cap }, (_, i) => list[Math.floor((i * list.length) / cap)]);
}

async function getModule(id) {
  const mod = MODULES.find((m) => m.id === id);
  if (!mod) return null;
  const groups = await Promise.all(mod.groups.map(getGroup));
  const byId = new Map();
  for (const g of groups) {
    for (const o of g.entry?.rows || []) {
      if (mod.filter && !mod.filter(o, g.group)) continue;
      if ((Date.now() - Date.parse(`${o.EPOCH}Z`)) / 86400000 > DROP_EPOCH_DAYS) continue;
      byId.set(o.NORAD_CAT_ID, o);
    }
  }
  const all = [...byId.values()];
  const shown = sample(all, mod.cap);
  const times = groups.map((g) => g.entry?.fetched_at).filter(Boolean).sort();
  const fetchedAt = times[0] || null;
  return {
    ok: all.length > 0,
    id, label: mod.label, rule: mod.rule, color: mod.color,
    source: SOURCE,
    data_state: all.length ? worstState(groups.map((g) => g.state)) : 'stale_gap',
    fetched_at: fetchedAt,
    age_s: ageSeconds(fetchedAt),
    total: all.length,
    shown: shown.length,
    cap: mod.cap,
    errors: groups.filter((g) => g.error).map((g) => `${g.group}: ${g.error}`),
    satellites: shown.map((o) => ({ orbit: orbitClass(o), omm: o })),
  };
}

const listModules = () => MODULES.map(({ id, label, category, cap, color, rule }) => ({ id, label, category, cap, color, rule, source: SOURCE }));

module.exports = { getModule, listModules, orbitClass, sample, MODULES };
