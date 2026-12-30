'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

function createDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  if (dbPath !== ':memory:' && !fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      website TEXT,
      docs_url TEXT,
      endpoint TEXT,
      access_method TEXT NOT NULL,
      auth_method TEXT NOT NULL,
      env_keys_json TEXT DEFAULT '[]',
      pricing TEXT NOT NULL,
      geographic_coverage TEXT,
      datasets TEXT,
      update_frequency TEXT,
      historical_coverage TEXT,
      rate_limits TEXT,
      commercial_license TEXT NOT NULL,
      commercial_allowed INTEGER DEFAULT 0,
      reliability_score REAL DEFAULT 0.7,
      accuracy_score REAL DEFAULT 0.7,
      coverage_score REAL DEFAULT 0.7,
      freshness_score REAL DEFAULT 0.7,
      history_score REAL DEFAULT 0.7,
      api_access_score REAL DEFAULT 0.7,
      cost_score REAL DEFAULT 0.7,
      data_quality_notes TEXT,
      satellite_meta_json TEXT,
      alternative_ids_json TEXT DEFAULT '[]',
      source_tier TEXT DEFAULT 'primary',
      status TEXT NOT NULL DEFAULT 'metadata_only',
      enabled INTEGER DEFAULT 0,
      approved INTEGER DEFAULT 0,
      connector_type TEXT,
      refresh_interval_min INTEGER DEFAULT 60,
      last_connected_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL,
      domain TEXT NOT NULL,
      external_id TEXT,
      dedup_hash TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      summary TEXT,
      country_iso3 TEXT,
      region TEXT,
      lat REAL,
      lon REAL,
      geometry_json TEXT,
      observation_date TEXT,
      publication_date TEXT,
      ingested_at TEXT NOT NULL,
      epistemic_label TEXT NOT NULL DEFAULT 'REPORTED_CLAIM',
      source_tier TEXT NOT NULL DEFAULT 'primary',
      reliability_weight REAL DEFAULT 0.7,
      value_num REAL,
      value_unit TEXT,
      indicator_code TEXT,
      url TEXT,
      metadata_json TEXT,
      syndication_group TEXT,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_obs_domain ON observations(domain);
    CREATE INDEX IF NOT EXISTS idx_obs_country ON observations(country_iso3);
    CREATE INDEX IF NOT EXISTS idx_obs_source ON observations(source_id);
    CREATE INDEX IF NOT EXISTS idx_obs_ingested ON observations(ingested_at DESC);

    CREATE TABLE IF NOT EXISTS entity_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL,
      entity_key TEXT NOT NULL,
      observation_id INTEGER NOT NULL,
      relation TEXT NOT NULL,
      confidence REAL DEFAULT 0.8,
      created_at TEXT NOT NULL,
      FOREIGN KEY (observation_id) REFERENCES observations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_links_entity ON entity_links(entity_type, entity_key);

    CREATE TABLE IF NOT EXISTS ingestion_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id TEXT NOT NULL,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      status TEXT NOT NULL,
      http_status INTEGER,
      records_fetched INTEGER DEFAULT 0,
      records_inserted INTEGER DEFAULT 0,
      records_deduped INTEGER DEFAULT 0,
      cache_hit INTEGER DEFAULT 0,
      latency_ms INTEGER DEFAULT 0,
      error_message TEXT,
      FOREIGN KEY (source_id) REFERENCES sources(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS cost_usage (
      bucket_date TEXT NOT NULL,
      source_id TEXT NOT NULL,
      category TEXT NOT NULL,
      requests_count INTEGER DEFAULT 0,
      failed_count INTEGER DEFAULT 0,
      cache_hits INTEGER DEFAULT 0,
      bytes_transferred INTEGER DEFAULT 0,
      estimated_cost_usd REAL DEFAULT 0,
      PRIMARY KEY (bucket_date, source_id, category)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS http_cache (
      cache_key TEXT PRIMARY KEY,
      source_id TEXT NOT NULL,
      status_code INTEGER NOT NULL,
      body TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS discovery_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_url TEXT NOT NULL UNIQUE,
      detected_name TEXT,
      detected_category TEXT,
      detected_standards_json TEXT DEFAULT '[]',
      auth_hint TEXT,
      robots_or_access_note TEXT,
      status TEXT NOT NULL DEFAULT 'pending_review',
      score REAL DEFAULT 0,
      raw_probe_json TEXT,
      discovered_at TEXT NOT NULL,
      reviewed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS approval_queue (
      id TEXT PRIMARY KEY,
      action_type TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      source_id TEXT,
      risk_level TEXT NOT NULL,
      estimated_cost TEXT DEFAULT '$0 (free tier)',
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      decided_at TEXT,
      decision_note TEXT
    );

    CREATE TABLE IF NOT EXISTS ai_models (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      model_name TEXT NOT NULL,
      role TEXT NOT NULL,
      context_window TEXT,
      multimodal INTEGER DEFAULT 0,
      tool_use INTEGER DEFAULT 1,
      relative_cost TEXT NOT NULL,
      cost_per_1m_in_usd REAL DEFAULT 0,
      cost_per_1m_out_usd REAL DEFAULT 0,
      env_key TEXT,
      fallback_model_id TEXT,
      reasoning_score REAL DEFAULT 0.7,
      speed_score REAL DEFAULT 0.7,
      eval_notes TEXT,
      status TEXT NOT NULL DEFAULT 'cataloged',
      active_for_role INTEGER DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS forecasts (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      region TEXT,
      country_iso3 TEXT,
      statement TEXT NOT NULL,
      probability REAL NOT NULL,
      epistemic_label TEXT NOT NULL DEFAULT 'FORECAST',
      horizon_date TEXT,
      supporting_obs_json TEXT DEFAULT '[]',
      model_used TEXT,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      outcome INTEGER,
      brier_score REAL,
      resolution_note TEXT
    );

    CREATE TABLE IF NOT EXISTS eval_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ran_at TEXT NOT NULL,
      overall_score REAL NOT NULL,
      metrics_json TEXT NOT NULL,
      findings_json TEXT NOT NULL
    );
  `);

  function sha256(input) {
    return crypto.createHash('sha256').update(String(input)).digest('hex');
  }

  function recordUsage({ sourceId, category = 'api', ok = true, cacheHit = false, bytes = 0, costUsd = 0 }) {
    const day = new Date().toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO cost_usage (bucket_date, source_id, category, requests_count, failed_count, cache_hits, bytes_transferred, estimated_cost_usd)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(bucket_date, source_id, category) DO UPDATE SET
        requests_count = requests_count + excluded.requests_count,
        failed_count = failed_count + excluded.failed_count,
        cache_hits = cache_hits + excluded.cache_hits,
        bytes_transferred = bytes_transferred + excluded.bytes_transferred,
        estimated_cost_usd = estimated_cost_usd + excluded.estimated_cost_usd
    `).run(day, sourceId, category, cacheHit ? 0 : 1, ok ? 0 : 1, cacheHit ? 1 : 0, bytes, costUsd);
  }

  function insertObservation(obs) {
    const dedupHash = obs.dedup_hash || sha256([
      obs.source_id,
      obs.external_id || '',
      obs.indicator_code || '',
      obs.country_iso3 || '',
      obs.observation_date || '',
      obs.title || '',
    ].join('|'));

    const existing = db.prepare('SELECT id FROM observations WHERE dedup_hash = ?').get(dedupHash);
    if (existing) {
      return { inserted: false, id: existing.id };
    }

    const res = db.prepare(`
      INSERT INTO observations (
        source_id, domain, external_id, dedup_hash, title, summary,
        country_iso3, region, lat, lon, geometry_json,
        observation_date, publication_date, ingested_at,
        epistemic_label, source_tier, reliability_weight,
        value_num, value_unit, indicator_code, url, metadata_json, syndication_group
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      obs.source_id,
      obs.domain,
      obs.external_id || null,
      dedupHash,
      obs.title,
      obs.summary || null,
      obs.country_iso3 || null,
      obs.region || null,
      obs.lat ?? null,
      obs.lon ?? null,
      obs.geometry ? JSON.stringify(obs.geometry) : null,
      obs.observation_date || null,
      obs.publication_date || null,
      new Date().toISOString(),
      obs.epistemic_label || 'REPORTED_CLAIM',
      obs.source_tier || 'primary',
      obs.reliability_weight ?? 0.7,
      obs.value_num ?? null,
      obs.value_unit || null,
      obs.indicator_code || null,
      obs.url || null,
      obs.metadata ? JSON.stringify(obs.metadata) : null,
      obs.syndication_group || null
    );

    const obsId = Number(res.lastInsertRowid);
    if (obs.country_iso3) {
      db.prepare(`
        INSERT INTO entity_links (entity_type, entity_key, observation_id, relation, confidence, created_at)
        VALUES ('country', ?, ?, 'about', 0.9, ?)
      `).run(obs.country_iso3, obsId, new Date().toISOString());
    }
    return { inserted: true, id: obsId };
  }

  function getCached(cacheKey) {
    const row = db.prepare('SELECT * FROM http_cache WHERE cache_key = ?').get(cacheKey);
    if (!row) return null;
    if (new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare('DELETE FROM http_cache WHERE cache_key = ?').run(cacheKey);
      return null;
    }
    return row;
  }

  function setCached(cacheKey, sourceId, statusCode, body, ttlMs) {
    const now = new Date();
    const expires = new Date(now.getTime() + ttlMs);
    db.prepare(`
      INSERT INTO http_cache (cache_key, source_id, status_code, body, fetched_at, expires_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(cache_key) DO UPDATE SET
        status_code = excluded.status_code,
        body = excluded.body,
        fetched_at = excluded.fetched_at,
        expires_at = excluded.expires_at
    `).run(cacheKey, sourceId, statusCode, body, now.toISOString(), expires.toISOString());
  }

  function computeCompositeScore(src) {
    // Weighted ranking per architecture: reliability, accuracy, coverage, freshness, history, API access, cost, commercial
    const weights = {
      reliability_score: 0.2,
      accuracy_score: 0.18,
      coverage_score: 0.12,
      freshness_score: 0.12,
      history_score: 0.1,
      api_access_score: 0.12,
      cost_score: 0.1,
      commercial: 0.06,
    };
    const commVal = src.commercial_allowed ? 1 : 0.35;
    const score =
      (src.reliability_score || 0.7) * weights.reliability_score +
      (src.accuracy_score || 0.7) * weights.accuracy_score +
      (src.coverage_score || 0.7) * weights.coverage_score +
      (src.freshness_score || 0.7) * weights.freshness_score +
      (src.history_score || 0.7) * weights.history_score +
      (src.api_access_score || 0.7) * weights.api_access_score +
      (src.cost_score || 0.7) * weights.cost_score +
      commVal * weights.commercial;
    return Number((score * 100).toFixed(1));
  }

  return {
    db,
    sha256,
    recordUsage,
    insertObservation,
    getCached,
    setCached,
    computeCompositeScore,
  };
}

module.exports = { createDatabase };
