'use strict';

// GNSS status and interference indicators from public sources:
//  - GPSJam daily H3 grid (aircraft reporting low navigation accuracy). This indicates interference; it does not prove spoofing.
//  - GPS satellite health from the US Coast Guard NAVCEN YUMA almanac (fallback: CelesTrak copy).

const h3 = require('./vendor/h3/h3-js.js');
const { ageState, ageSeconds } = require('./datastate');

const HOUR = 3600000;
let jam = null;
let health = null;
let jamTried = 0;
let healthTried = 0;
let jamError = null;
let healthError = null;

async function text(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

// GPSJam's published method: pct = (bad - 1) / (good + bad); over 10% high, over 2% medium.
function classify(good, bad) {
  const pct = (bad - 1) / (good + bad);
  return pct > 0.1 ? 'high' : pct > 0.02 ? 'medium' : null;
}

function ring(hex) {
  const b = h3.cellToBoundary(hex, true);
  const wraps = Math.max(...b.map((p) => p[0])) - Math.min(...b.map((p) => p[0])) > 180;
  return wraps ? b.map(([lon, lat]) => [lon < 0 ? lon + 360 : lon, lat]) : b;
}

function parseJam(csv) {
  const features = [];
  for (const line of csv.trim().split(/\r?\n/).slice(1)) {
    const [hex, good, bad] = line.split(',');
    const level = classify(Number(good), Number(bad));
    if (level) features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring(hex)] }, properties: { level, good: Number(good), bad: Number(bad) } });
  }
  return features;
}

async function loadJam() {
  if (Date.now() - jamTried < (jam && !jamError ? 3 * HOUR : 5 * 60000)) return;
  jamTried = Date.now();
  try {
    const last = (await text('https://gpsjam.org/data/manifest.csv')).trim().split(/\r?\n/).pop().split(',');
    const date = last[0];
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('unexpected manifest');
    const features = parseJam(await text(`https://gpsjam.org/data/${date}-h3_4.csv`));
    jam = { date, suspect: last[1] === 'true', features, fetched_at: new Date().toISOString() };
    jamError = null;
  } catch (err) {
    jamError = err.message;
  }
}

function parseYuma(txt) {
  const out = [];
  for (const block of txt.split(/\*{4,}[^\n]*\*{4,}/)) {
    const id = block.match(/^ID:\s+(\d+)/m);
    const h = block.match(/^Health:\s+(\d+)/m);
    if (id && h) out.push({ prn: Number(id[1]), healthy: Number(h[1]) === 0, code: h[1] });
  }
  return out;
}

async function loadHealth() {
  if (Date.now() - healthTried < (health && !healthError ? 6 * HOUR : 5 * 60000)) return;
  healthTried = Date.now();
  const providers = [
    ['USCG NAVCEN YUMA almanac', 'https://www.navcen.uscg.gov/sites/default/files/gps/almanac/current_yuma.alm', false],
    ['CelesTrak YUMA almanac', 'https://celestrak.org/GPS/almanac/Yuma/almanac.yuma.txt', true],
  ];
  const errors = [];
  for (const [source, url, fallback] of providers) {
    try {
      const prns = parseYuma(await text(url));
      if (!prns.length) throw new Error('no PRN records');
      health = { source, fallback, prns, fetched_at: new Date().toISOString() };
      healthError = null;
      return;
    } catch (err) {
      errors.push(`${source}: ${err.message}`);
    }
  }
  healthError = errors.join('; ');
}

async function getGnss() {
  await Promise.all([loadJam(), loadHealth()]);
  // GPSJam is a daily product: a dataset dated more than two days ago is a gap however recently it was fetched.
  let jamState = ageState(jam?.fetched_at, { liveMs: 4 * HOUR, maxStaleMs: 24 * HOUR, failed: Boolean(jamError) });
  if (jam && Date.now() - Date.parse(`${jam.date}T23:59:59Z`) > 48 * HOUR) jamState = 'stale_gap';
  const healthState = ageState(health?.fetched_at, { liveMs: 7 * HOUR, maxStaleMs: 48 * HOUR, failed: Boolean(healthError), fallback: health?.fallback });
  return {
    interference: {
      data_state: jamState,
      source: 'GPSJam.org daily grid (derived from ADS-B navigation accuracy)',
      dataset_date: jam?.date || null,
      marked_suspect: jam?.suspect || false,
      fetched_at: jam?.fetched_at || null,
      age_s: ageSeconds(jam?.fetched_at),
      error: jamError,
      note: 'Low navigation accuracy reports by area for one UTC day. Indicates possible jamming or interference, not confirmed spoofing.',
      high: jam?.features.filter((f) => f.properties.level === 'high').length || 0,
      medium: jam?.features.filter((f) => f.properties.level === 'medium').length || 0,
      geojson: { type: 'FeatureCollection', features: jam?.features || [] },
    },
    gps_health: {
      data_state: healthState,
      source: health?.source || null,
      fetched_at: health?.fetched_at || null,
      age_s: ageSeconds(health?.fetched_at),
      error: healthError,
      total: health?.prns.length || 0,
      unhealthy_prns: health?.prns.filter((p) => !p.healthy).map((p) => p.prn) || [],
    },
    spoofing: { data_state: 'stale_gap', status: 'no_source', note: 'No public spoofing-specific feed is connected.' },
  };
}

module.exports = { getGnss, classify, parseYuma };
