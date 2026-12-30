'use strict';

// Intelligence engine: local SQLite RAG, cross-domain country context builder,
// immutable forecast registry + Brier calibration, self-evaluation runner,
// and AI Model Intelligence Manager.

function searchKnowledge(dbApi, query, { domain = 'all', limit = 20 } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const terms = q.split(/\s+/).filter((t) => t.length >= 2);
  let rows = domain !== 'all'
    ? dbApi.db.prepare('SELECT * FROM observations WHERE domain = ? ORDER BY id DESC LIMIT 400').all(domain)
    : dbApi.db.prepare('SELECT * FROM observations ORDER BY id DESC LIMIT 400').all();

  if (!terms.length) return rows.slice(0, limit);

  return rows
    .map((r) => {
      const hay = `${r.title} ${r.summary || ''} ${r.country_iso3 || ''} ${r.domain} ${r.indicator_code || ''}`.toLowerCase();
      let hits = 0;
      for (const t of terms) if (hay.includes(t)) hits++;
      return { ...r, relevance: hits / terms.length };
    })
    .filter((r) => r.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.reliability_weight - a.reliability_weight)
    .slice(0, limit);
}

function buildCountryContext(dbApi, iso3) {
  const code = String(iso3 || 'NGA').toUpperCase();
  const obs = dbApi.db
    .prepare('SELECT o.*, s.name AS source_name, s.commercial_allowed FROM observations o JOIN sources s ON s.id = o.source_id WHERE o.country_iso3 = ? ORDER BY o.ingested_at DESC LIMIT 120')
    .all(code);

  const grouped = {
    conflict: [],
    economic: [],
    demographic: [],
    environment: [],
    satellite: [],
    maritime: [],
  };

  for (const r of obs) {
    if (grouped[r.domain]) grouped[r.domain].push(r);
  }

  // Deduplicate conflict reports by syndication_group to count independent clusters
  const uniqueClusters = new Set(grouped.conflict.map((c) => c.syndication_group || `single-${c.id}`));
  const citations = obs.slice(0, 12).map((o) => ({
    ref: `obs:${o.id}`,
    source: o.source_name,
    domain: o.domain,
    epistemic_label: o.epistemic_label,
    date: o.observation_date || o.publication_date || o.ingested_at,
    title: o.title,
  }));

  const forecasts = dbApi.db
    .prepare('SELECT * FROM forecasts WHERE country_iso3 = ? ORDER BY created_at DESC')
    .all(code);

  const gaps = [];
  for (const [domain, items] of Object.entries(grouped)) {
    if (items.length === 0) gaps.push(domain);
  }

  return {
    country_iso3: code,
    generated_at: new Date().toISOString(),
    total_observations: obs.length,
    independent_conflict_clusters: uniqueClusters.size,
    by_domain: {
      conflict: grouped.conflict.slice(0, 10),
      economic: grouped.economic.slice(0, 12),
      demographic: grouped.demographic.slice(0, 8),
      environment: grouped.environment.slice(0, 8),
      satellite: grouped.satellite.slice(0, 8),
      maritime: grouped.maritime.slice(0, 6),
    },
    data_gaps: gaps,
    epistemic_summary: {
      VERIFIED_FACT: obs.filter((o) => o.epistemic_label === 'VERIFIED_FACT').length,
      REPORTED_CLAIM: obs.filter((o) => o.epistemic_label === 'REPORTED_CLAIM').length,
      ESTIMATE: obs.filter((o) => o.epistemic_label === 'ESTIMATE').length,
      FORECAST: obs.filter((o) => o.epistemic_label === 'FORECAST').length,
    },
    forecasts,
    citations,
  };
}

function resolveForecast(dbApi, id, { outcome, resolution_note = '' }) {
  const f = dbApi.db.prepare('SELECT * FROM forecasts WHERE id = ?').get(id);
  if (!f) throw new Error(`Forecast not found: ${id}`);
  if (outcome !== 0 && outcome !== 1) throw new Error('Outcome must be 0 (did not occur) or 1 (occurred).');
  // Preserve original forecast probability and timestamp; append resolution + Brier score
  const brier = Number(Math.pow(f.probability - outcome, 2).toFixed(4));
  const now = new Date().toISOString();
  dbApi.db.prepare(`
    UPDATE forecasts SET outcome = ?, brier_score = ?, resolved_at = ?, resolution_note = ?
    WHERE id = ?
  `).run(outcome, brier, now, resolution_note, id);
  return dbApi.db.prepare('SELECT * FROM forecasts WHERE id = ?').get(id);
}

function getForecastStats(dbApi) {
  const all = dbApi.db.prepare('SELECT * FROM forecasts ORDER BY created_at DESC').all();
  const resolved = all.filter((f) => f.outcome !== null && f.outcome !== undefined);
  const avgBrier = resolved.length
    ? Number((resolved.reduce((s, f) => s + Number(f.brier_score || 0), 0) / resolved.length).toFixed(4))
    : null;
  return { total: all.length, resolved: resolved.length, avg_brier_score: avgBrier, forecasts: all };
}

function runSelfEvaluation(dbApi) {
  const sources = dbApi.db.prepare('SELECT * FROM sources').all();
  const obs = dbApi.db.prepare('SELECT * FROM observations').all();
  const runs = dbApi.db.prepare('SELECT * FROM ingestion_runs ORDER BY id DESC LIMIT 100').all();
  const fcStats = getForecastStats(dbApi);

  const enabled = sources.filter((s) => s.enabled === 1);
  const operational = sources.filter((s) => s.status === 'operational');
  const degraded = sources.filter((s) => s.status === 'degraded');
  const awaiting = sources.filter((s) => s.status === 'awaiting_auth');

  // 1. Source operational rate (among enabled)
  const connectorHealth = enabled.length ? operational.length / enabled.length : 0;

  // 2. Provenance completeness (observations with date + epistemic_label + source_tier)
  const withProvenance = obs.filter((o) => o.observation_date && o.epistemic_label && o.source_tier).length;
  const provenanceScore = obs.length ? withProvenance / obs.length : 0;

  // 3. Geographic precision (observations with lat/lon OR country_iso3)
  const withGeo = obs.filter((o) => (o.lat !== null && o.lon !== null) || o.country_iso3).length;
  const geoScore = obs.length ? withGeo / obs.length : 0;

  // 4. Syndication / independence ratio in conflict domain
  const conflictObs = obs.filter((o) => o.domain === 'conflict');
  const uniqueGroups = new Set(conflictObs.map((o) => o.syndication_group || o.id));
  const independenceScore = conflictObs.length ? uniqueGroups.size / conflictObs.length : 1;

  // 5. Recent ingestion success rate
  const okRuns = runs.filter((r) => r.status === 'success').length;
  const runSuccess = runs.length ? okRuns / runs.length : 0;

  const overall = Number(
    (
      (connectorHealth * 0.25 +
        provenanceScore * 0.25 +
        geoScore * 0.15 +
        independenceScore * 0.15 +
        runSuccess * 0.2) *
      100
    ).toFixed(1)
  );

  const findings = [];
  if (degraded.length > 0) findings.push(`${degraded.length} source(s) degraded: ${degraded.map((s) => s.id).join(', ')}. Consider failover alternatives.`);
  if (awaiting.length > 0) findings.push(`${awaiting.length} free-tier connector(s) awaiting .env credentials (${awaiting.map((s) => s.id).join(', ')}).`);
  if (conflictObs.length > uniqueGroups.size) {
    findings.push(`Syndication alert: ${conflictObs.length} conflict reports cluster into ${uniqueGroups.size} independent group(s).`);
  }
  if (obs.length === 0) findings.push('No ingested observations yet — run Sync All Keyless Sources.');
  if (fcStats.resolved === 0) findings.push('No forecasts resolved yet; Brier calibration pending outcome data.');

  const metrics = {
    overall_score: overall,
    connector_health_pct: Number((connectorHealth * 100).toFixed(1)),
    provenance_completeness_pct: Number((provenanceScore * 100).toFixed(1)),
    geographic_precision_pct: Number((geoScore * 100).toFixed(1)),
    source_independence_pct: Number((independenceScore * 100).toFixed(1)),
    recent_run_success_pct: Number((runSuccess * 100).toFixed(1)),
    total_observations: obs.length,
    operational_sources: operational.length,
    enabled_sources: enabled.length,
    awaiting_auth_sources: awaiting.length,
    degraded_sources: degraded.length,
    avg_brier_score: fcStats.avg_brier_score,
  };

  const now = new Date().toISOString();
  dbApi.db.prepare('INSERT INTO eval_runs (ran_at, overall_score, metrics_json, findings_json) VALUES (?, ?, ?, ?)').run(
    now, overall, JSON.stringify(metrics), JSON.stringify(findings)
  );

  return { ran_at: now, overall_score: overall, metrics, findings };
}

function getModelStatuses(dbApi) {
  const models = dbApi.db.prepare('SELECT * FROM ai_models ORDER BY active_for_role DESC, reasoning_score DESC').all();
  return models.map((m) => {
    const keyConfigured = m.env_key ? Boolean(process.env[m.env_key]) : true;
    return {
      ...m,
      key_configured: keyConfigured,
      effective_status: m.env_key ? (keyConfigured ? 'configured_ready' : 'awaiting_auth') : 'operational',
    };
  });
}

module.exports = {
  searchKnowledge,
  buildCountryContext,
  resolveForecast,
  getForecastStats,
  runSelfEvaluation,
  getModelStatuses,
};
