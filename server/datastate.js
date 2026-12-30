'use strict';

// Data-state tagging for live/proxy routes.
//   live_feed         fetched from the primary provider within its refresh window
//   cached_last_known latest refresh failed; serving the last good copy (still inside maxStaleMs)
//   fallback_provider a secondary provider answered
//   stale_gap         no usable data, or the last good copy is older than maxStaleMs

const lastGood = new Map();

async function withState(key, fn, { maxStaleMs, isFallback } = {}) {
  let res;
  try {
    res = await fn();
  } catch (err) {
    res = { ok: false, error: String(err?.message || err) };
  }
  if (res && res.ok) {
    const fetchedAt = res.fetched_at || res.timestamp || res.updated_at || new Date().toISOString();
    lastGood.set(key, { res, fetchedAt });
    return {
      ...res,
      fetched_at: fetchedAt,
      age_s: Math.max(0, Math.round((Date.now() - Date.parse(fetchedAt)) / 1000)),
      data_state: isFallback && isFallback(res) ? 'fallback_provider' : 'live_feed',
    };
  }
  const prev = lastGood.get(key);
  if (prev) {
    const ageMs = Date.now() - Date.parse(prev.fetchedAt);
    return {
      ...prev.res,
      cached: true,
      fetched_at: prev.fetchedAt,
      age_s: Math.round(ageMs / 1000),
      data_state: ageMs <= maxStaleMs ? 'cached_last_known' : 'stale_gap',
      error: res?.error || 'refresh failed',
    };
  }
  return { ...res, ok: false, fetched_at: null, age_s: null, data_state: 'stale_gap' };
}

// State of a stored (SQLite) source, derived from its ingestion history.
function sourceDataState(db, source) {
  if (!source.connector_type) return null; // catalog-only entry, holds no feed
  const last = db.prepare('SELECT * FROM ingestion_runs WHERE source_id = ? ORDER BY id DESC LIMIT 1').get(source.id);
  const good = db.prepare("SELECT * FROM ingestion_runs WHERE source_id = ? AND status = 'success' AND cache_hit = 0 ORDER BY id DESC LIMIT 1").get(source.id);
  const goodAt = good ? good.finished_at : null;
  const ageMs = goodAt ? Date.now() - Date.parse(goodAt) : Infinity;
  const windowMs = Math.max(60, (source.refresh_interval_min || 60) * 2) * 60000;
  let state = 'stale_gap';
  if (last && last.status === 'success' && !last.cache_hit && ageMs <= windowMs) state = 'live_feed';
  else if (ageMs <= Math.max(windowMs, 24 * 3600000)) state = 'cached_last_known';
  return { data_state: state, last_live_fetch: goodAt, last_attempt: last ? last.finished_at : null, last_error: last ? last.error_message : null };
}

const ageSeconds = (at, now = Date.now()) => (at ? Math.max(0, Math.round((now - Date.parse(at)) / 1000)) : null);

// State of a cached copy from its age and whether the latest refresh failed.
function ageState(at, { liveMs, maxStaleMs, failed = false, fallback = false, now = Date.now() } = {}) {
  if (!at) return 'stale_gap';
  const age = now - Date.parse(at);
  if (!Number.isFinite(age) || age > maxStaleMs) return 'stale_gap';
  if (failed || age > liveMs) return 'cached_last_known';
  return fallback ? 'fallback_provider' : 'live_feed';
}

const ORDER = ['stale_gap', 'cached_last_known', 'fallback_provider', 'live_feed'];
const worstState = (states) => ORDER.find((s) => states.includes(s)) || 'stale_gap';

module.exports = { withState, sourceDataState, ageSeconds, ageState, worstState };
