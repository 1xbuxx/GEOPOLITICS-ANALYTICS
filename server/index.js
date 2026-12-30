'use strict';

const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { createDatabase } = require('./db');
const { seedDatabase } = require('./seed');
const { runConnector, searchStacProvider, hasEnvKeys } = require('./connectors');
const { probeCandidateUrl, recommendSources } = require('./discovery');
const {
  fetchLiveAircraft,
  fetchLiveNews,
  fetchLiveSatellites,
  fetchLiveEarthquakes,
} = require('./live');
const { getLiveNewsPanel } = require('./xnews');
const {
  searchKnowledge,
  buildCountryContext,
  resolveForecast,
  getForecastStats,
  runSelfEvaluation,
  getModelStatuses,
} = require('./intelligence');

const ROOT_DIR = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT_DIR, 'runtime_data');
const DB_PATH = path.join(DATA_DIR, 'osint.db');

// Load .env cleanly without exposing secrets anywhere
function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnv(path.join(ROOT_DIR, '.env'));

const ENV_KEY_NAMES = [
  'NASA_FIRMS_MAP_KEY',
  'ACLED_EMAIL',
  'ACLED_PASSWORD',
  'UCDP_TOKEN',
  'FRED_API_KEY',
  'EIA_API_KEY',
  'UN_COMTRADE_KEY',
  'GLOBAL_FISHING_WATCH_TOKEN',
  'CDSE_CLIENT_ID',
  'CDSE_CLIENT_SECRET',
  'RELIEFWEB_APPNAME',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

const ALLOWED_STATIC = new Set([
  'index.html',
  'styles.css',
  'config.js',
  'data.js',
  'app.js',
  'gdi.css',
  'gdi.js',
  'live_radar.js',
  'sat_view.js',
]);

const { getNasaSatellites } = require('./orbits');
const { fetchGlobeEvents } = require('./globe');
const { fetchChokepoints } = require('./chokepoints');
const { sourceDataState, withState, ageSeconds } = require('./datastate');
const space = require('./space');
const { getLayer } = require('./layers');
const { getGnss } = require('./gnss');
const { getAnalysis } = require('./analysis');
const { createScoutStore } = require('./scout');
const SCOUT_SCHEMA = require('./scout_schema.json');
const SCOUT_CONFIG = require('./scout_config.json');

['topbar.js', 'space_hud.js', 'analysis_hud.js', 'layers.css', 'news.js', 'layers_hud.js'].forEach((f) => ALLOWED_STATIC.add(f));

ALLOWED_STATIC.add('hud_live.js');
ALLOWED_STATIC.add('file_mode.js'); // inactive under http, answers /api from saved copies only under file://
ALLOWED_STATIC.add('hud_live.css');
ALLOWED_STATIC.add('vendor/satellite.min.js');
['fallback_map.js', 'fallback_world.js', 'phone_layout.js', 'phone_layout.css'].forEach((f) => ALLOWED_STATIC.add(f)); // flat-map fallback + phone layout
['runtime_data/offline/aircraft_mil.js', 'runtime_data/offline/analysis.js', 'runtime_data/offline/data_states.js', 'runtime_data/offline/earthquakes.js', 'runtime_data/offline/globe.js', 'runtime_data/offline/gnss_status.js', 'runtime_data/offline/layer_alerts.js', 'runtime_data/offline/layer_bases.js', 'runtime_data/offline/layer_cables.js', 'runtime_data/offline/layer_chokepoints.js', 'runtime_data/offline/layer_datacenters.js', 'runtime_data/offline/layer_economic.js', 'runtime_data/offline/layer_flows.js', 'runtime_data/offline/layer_internet.js', 'runtime_data/offline/layer_minerals.js', 'runtime_data/offline/layer_natural.js', 'runtime_data/offline/layer_nuclear.js', 'runtime_data/offline/layer_ships.js', 'runtime_data/offline/layer_spaceports.js', 'runtime_data/offline/nasa.js', 'runtime_data/offline/news.js', 'runtime_data/offline/places.js', 'runtime_data/offline/scout.js', 'runtime_data/offline/space_eo.js', 'runtime_data/offline/space_geo.js', 'runtime_data/offline/space_gnss.js', 'runtime_data/offline/space_iridium.js', 'runtime_data/offline/space_leo.js', 'runtime_data/offline/space_meo.js', 'runtime_data/offline/space_military.js', 'runtime_data/offline/space_oneweb.js', 'runtime_data/offline/space_sar.js', 'runtime_data/offline/space_starlink.js', 'runtime_data/offline/space_weather.js'].forEach((f) => ALLOWED_STATIC.add(f));

['x_briefing.js', 'x_briefing.css', 'runtime_data/polish/x_briefing.js'].forEach((f) => ALLOWED_STATIC.add(f)); // X live news panel
['polish.js', 'polish.css', 'runtime_data/polish/conflict_briefs.js', 'runtime_data/polish/countries.js', 'runtime_data/polish/layer_conflicts.js', 'runtime_data/polish/layer_trade.js', 'runtime_data/polish/layer_water.js', 'runtime_data/polish/water_sites.js', 'runtime_data/polish/satcat.js', 'runtime_data/polish/search_index.js'].forEach((f) => ALLOWED_STATIC.add(f));

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function serializeSource(dbApi, s) {
  return {
    ...s,
    ...(sourceDataState(dbApi.db, s) || { data_state: null }),
    env_keys: JSON.parse(s.env_keys_json || '[]'),
    env_ready: hasEnvKeys(s),
    satellite_meta: s.satellite_meta_json ? JSON.parse(s.satellite_meta_json) : null,
    alternative_ids: JSON.parse(s.alternative_ids_json || '[]'),
    enabled: Boolean(s.enabled),
    approved: Boolean(s.approved),
    commercial_allowed: Boolean(s.commercial_allowed),
    composite_score: dbApi.computeCompositeScore(s),
  };
}

function createServer(options = {}) {
  const dbApi = createDatabase(options.dbPath || DB_PATH);
  // In-memory test servers must not read or write the real scout store.
  const scout = createScoutStore(options.dbPath === ':memory:' ? { file: null, inbox: null } : {});
  seedDatabase(dbApi);

  async function handleApi(req, res, urlObj) {
    const p = urlObj.pathname;
    const m = req.method;

    // Health check
    if (p === '/api/health' && m === 'GET') {
      const counts = {
        sources: dbApi.db.prepare('SELECT COUNT(*) AS c FROM sources').get().c,
        operational: dbApi.db.prepare("SELECT COUNT(*) AS c FROM sources WHERE status = 'operational'").get().c,
        observations: dbApi.db.prepare('SELECT COUNT(*) AS c FROM observations').get().c,
        pending_approvals: dbApi.db.prepare("SELECT COUNT(*) AS c FROM approval_queue WHERE status = 'pending'").get().c,
      };
      return sendJson(res, 200, { ok: true, service: 'osint-hud-gdi', counts, timestamp: new Date().toISOString() });
    }

    // Sources directory
    if (p === '/api/sources' && m === 'GET') {
      const cat = urlObj.searchParams.get('category') || 'all';
      const status = urlObj.searchParams.get('status') || 'all';
      const pricing = urlObj.searchParams.get('pricing') || 'all';
      const q = (urlObj.searchParams.get('q') || '').trim().toLowerCase();

      let rows = dbApi.db.prepare('SELECT * FROM sources ORDER BY category, name').all();
      if (cat !== 'all') rows = rows.filter((r) => r.category === cat);
      if (status !== 'all') rows = rows.filter((r) => r.status === status);
      if (pricing !== 'all') rows = rows.filter((r) => r.pricing === pricing);
      if (q) {
        rows = rows.filter((r) =>
          `${r.name} ${r.id} ${r.category} ${r.datasets || ''} ${r.geographic_coverage || ''} ${r.data_quality_notes || ''}`
            .toLowerCase()
            .includes(q)
        );
      }
      return sendJson(res, 200, { sources: rows.map((s) => serializeSource(dbApi, s)) });
    }

    // Update source enable/approve/refresh interval
    const srcMatch = p.match(/^\/api\/sources\/([a-z0-9_-]+)$/i);
    if (srcMatch && m === 'PATCH') {
      const id = srcMatch[1];
      const existing = dbApi.db.prepare('SELECT * FROM sources WHERE id = ?').get(id);
      if (!existing) return sendJson(res, 404, { error: 'Source not found' });
      const body = await readBody(req);
      const enabled = body.enabled !== undefined ? (body.enabled ? 1 : 0) : existing.enabled;
      const approved = body.approved !== undefined ? (body.approved ? 1 : 0) : existing.approved;
      const interval = body.refresh_interval_min !== undefined
        ? Math.max(5, Math.min(10080, Number(body.refresh_interval_min) || existing.refresh_interval_min))
        : existing.refresh_interval_min;
      dbApi.db.prepare('UPDATE sources SET enabled = ?, approved = ?, refresh_interval_min = ?, updated_at = ? WHERE id = ?')
        .run(enabled, approved, interval, new Date().toISOString(), id);
      const updated = dbApi.db.prepare('SELECT * FROM sources WHERE id = ?').get(id);
      return sendJson(res, 200, { source: serializeSource(dbApi, updated) });
    }

    // Trigger sync for single source
    const syncMatch = p.match(/^\/api\/sources\/([a-z0-9_-]+)\/sync$/i);
    if (syncMatch && m === 'POST') {
      const id = syncMatch[1];
      const body = await readBody(req);
      const result = await runConnector(dbApi, id, body || {});
      return sendJson(res, result.ok || result.awaitingAuth ? 200 : 502, result);
    }

    // Sync all enabled keyless/configured connectors
    if (p === '/api/sync-all' && m === 'POST') {
      const body = await readBody(req);
      const sources = dbApi.db
        .prepare("SELECT * FROM sources WHERE enabled = 1 AND connector_type IS NOT NULL")
        .all();
      const results = [];
      for (const s of sources) {
        results.push(await runConnector(dbApi, s.id, { force: Boolean(body.force) }));
      }
      return sendJson(res, 200, { results });
    }

    // Satellite STAC discovery (CDSE + USGS LandsatLook)
    if (p === '/api/satellite/search' && m === 'POST') {
      const body = await readBody(req);
      const provider = body.provider || 'both';
      const bbox = Array.isArray(body.bbox) && body.bbox.length === 4
        ? body.bbox.map(Number)
        : [5.5, 9.0, 7.5, 11.0];
      const end = new Date();
      const start = new Date(end.getTime() - 45 * 86400000);
      const datetime = body.datetime || `${start.toISOString().slice(0, 10)}T00:00:00Z/${end.toISOString().slice(0, 10)}T23:59:59Z`;
      const maxCloud = body.maxCloud !== undefined ? Number(body.maxCloud) : 45;
      const limit = Math.max(1, Math.min(20, Number(body.limit) || 8));

      const results = [];
      const scenes = [];
      if (provider === 'cdse_stac' || provider === 'both') {
        const cdse = await runConnector(dbApi, 'cdse_stac', {
          bbox, datetime, maxCloud, limit,
          collections: body.cdseCollections || ['sentinel-2-l2a'],
          force: true,
        });
        results.push({ source_id: 'cdse_stac', ok: cdse.ok, status: cdse.status, count: cdse.fetched || 0, error: cdse.error });
        if (Array.isArray(cdse.scenes)) scenes.push(...cdse.scenes);
      }
      if (provider === 'usgs_landsat_stac' || provider === 'both') {
        const usgs = await runConnector(dbApi, 'usgs_landsat_stac', {
          bbox, datetime, maxCloud, limit, force: true,
        });
        results.push({ source_id: 'usgs_landsat_stac', ok: usgs.ok, status: usgs.status, count: usgs.fetched || 0, error: usgs.error });
        if (Array.isArray(usgs.scenes)) scenes.push(...usgs.scenes);
      }
      return sendJson(res, 200, {
        note: 'STAC metadata only — satellite scenes are archived acquisitions, NOT live real-time imagery.',
        bbox,
        datetime,
        results,
        scenes,
      });
    }

    // Observations query
    if (p === '/api/observations' && m === 'GET') {
      const domain = urlObj.searchParams.get('domain') || 'all';
      const country = urlObj.searchParams.get('country') || 'all';
      const sourceId = urlObj.searchParams.get('source_id') || 'all';
      const limit = Math.max(1, Math.min(200, Number(urlObj.searchParams.get('limit')) || 80));

      const where = [];
      const params = [];
      if (domain !== 'all') { where.push('o.domain = ?'); params.push(domain); }
      if (country !== 'all') { where.push('o.country_iso3 = ?'); params.push(country.toUpperCase()); }
      if (sourceId !== 'all') { where.push('o.source_id = ?'); params.push(sourceId); }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const rows = dbApi.db.prepare(
        `SELECT o.*, s.name AS source_name FROM observations o JOIN sources s ON s.id = o.source_id ${clause} ORDER BY o.id DESC LIMIT ?`
      ).all(...params, limit);
      const states = new Map(dbApi.db.prepare('SELECT * FROM sources').all()
        .map((s) => [s.id, sourceDataState(dbApi.db, s)?.data_state]));
      return sendJson(res, 200, {
        observations: rows.map((r) => ({
          ...r,
          data_state: states.get(r.source_id) || 'stale_gap',
          geometry: r.geometry_json ? JSON.parse(r.geometry_json) : null,
          metadata: r.metadata_json ? JSON.parse(r.metadata_json) : null,
        })),
      });
    }

    // Discovery probe & queue
    if (p === '/api/discover' && m === 'GET') {
      const rows = dbApi.db.prepare('SELECT * FROM discovery_queue ORDER BY discovered_at DESC LIMIT 50').all();
      return sendJson(res, 200, {
        queue: rows.map((r) => ({
          ...r,
          detected_standards: JSON.parse(r.detected_standards_json || '[]'),
          raw_probe: r.raw_probe_json ? JSON.parse(r.raw_probe_json) : null,
        })),
      });
    }
    if (p === '/api/discover' && m === 'POST') {
      const body = await readBody(req);
      if (!body.url) return sendJson(res, 400, { error: 'Missing url field' });
      try {
        const entry = await probeCandidateUrl(dbApi, body.url);
        return sendJson(res, 200, {
          entry: {
            ...entry,
            detected_standards: JSON.parse(entry.detected_standards_json || '[]'),
            raw_probe: entry.raw_probe_json ? JSON.parse(entry.raw_probe_json) : null,
          },
        });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // Source Recommendation engine
    if (p === '/api/recommendations' && m === 'GET') {
      const recs = recommendSources(dbApi, {
        category: urlObj.searchParams.get('category') || 'all',
        requireCommercial: urlObj.searchParams.get('commercial') === '1',
        maxPricing: urlObj.searchParams.get('pricing') || 'all',
        excludeId: urlObj.searchParams.get('exclude') || null,
        reason: urlObj.searchParams.get('reason') || 'general',
      });
      return sendJson(res, 200, { recommendations: recs });
    }

    // Pipeline runs
    if (p === '/api/pipeline/runs' && m === 'GET') {
      const runs = dbApi.db.prepare(
        'SELECT r.*, s.name AS source_name FROM ingestion_runs r JOIN sources s ON s.id = r.source_id ORDER BY r.id DESC LIMIT 80'
      ).all();
      return sendJson(res, 200, { runs });
    }

    // Cost & Usage dashboard
    if (p === '/api/costs' && m === 'GET') {
      const bySource = dbApi.db.prepare(`
        SELECT source_id,
          SUM(requests_count) AS requests,
          SUM(failed_count) AS failed,
          SUM(cache_hits) AS cache_hits,
          SUM(bytes_transferred) AS bytes,
          SUM(estimated_cost_usd) AS estimated_cost_usd
        FROM cost_usage GROUP BY source_id ORDER BY requests DESC
      `).all();
      const totals = bySource.reduce(
        (acc, r) => ({
          requests: acc.requests + (r.requests || 0),
          failed: acc.failed + (r.failed || 0),
          cache_hits: acc.cache_hits + (r.cache_hits || 0),
          bytes: acc.bytes + (r.bytes || 0),
          estimated_cost_usd: acc.estimated_cost_usd + (r.estimated_cost_usd || 0),
        }),
        { requests: 0, failed: 0, cache_hits: 0, bytes: 0, estimated_cost_usd: 0 }
      );
      let dbSizeBytes = 0;
      try {
        if (options.dbPath !== ':memory:' && fs.existsSync(options.dbPath || DB_PATH)) {
          dbSizeBytes = fs.statSync(options.dbPath || DB_PATH).size;
        }
      } catch { /* ignore */ }
      return sendJson(res, 200, { totals, by_source: bySource, db_size_bytes: dbSizeBytes });
    }

    // Cross-domain country context (Intelligence engine)
    const ctxMatch = p.match(/^\/api\/context\/([A-Za-z]{3})$/);
    if (ctxMatch && m === 'GET') {
      return sendJson(res, 200, buildCountryContext(dbApi, ctxMatch[1]));
    }

    // Local RAG search
    if (p === '/api/rag/search' && m === 'GET') {
      const q = urlObj.searchParams.get('q') || '';
      const domain = urlObj.searchParams.get('domain') || 'all';
      return sendJson(res, 200, { results: searchKnowledge(dbApi, q, { domain, limit: 25 }) });
    }

    // Self-evaluation
    if (p === '/api/quality/eval' && m === 'GET') {
      const latest = dbApi.db.prepare('SELECT * FROM eval_runs ORDER BY id DESC LIMIT 1').get();
      if (!latest) return sendJson(res, 200, { evaluation: null });
      return sendJson(res, 200, {
        evaluation: {
          ran_at: latest.ran_at,
          overall_score: latest.overall_score,
          metrics: JSON.parse(latest.metrics_json),
          findings: JSON.parse(latest.findings_json),
        },
      });
    }
    if (p === '/api/quality/eval' && m === 'POST') {
      return sendJson(res, 200, { evaluation: runSelfEvaluation(dbApi) });
    }

    // AI Model Intelligence Manager
    if (p === '/api/models' && m === 'GET') {
      return sendJson(res, 200, { models: getModelStatuses(dbApi) });
    }

    // Immutable Forecast Registry & Brier Calibration
    if (p === '/api/forecasts' && m === 'GET') {
      return sendJson(res, 200, getForecastStats(dbApi));
    }
    if (p === '/api/forecasts' && m === 'POST') {
      const body = await readBody(req);
      if (!body.title || !body.statement || typeof body.probability !== 'number') {
        return sendJson(res, 400, { error: 'title, statement, and numeric probability (0-1) required.' });
      }
      const id = `fc-${Date.now()}`;
      const prob = Math.max(0, Math.min(1, body.probability));
      dbApi.db.prepare(`
        INSERT INTO forecasts (id, title, region, country_iso3, statement, probability, epistemic_label, horizon_date, supporting_obs_json, model_used, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'FORECAST', ?, ?, ?, ?)
      `).run(
        id, body.title, body.region || 'global', body.country_iso3 || null,
        body.statement, prob, body.horizon_date || null,
        JSON.stringify(body.supporting_obs || []), body.model_used || 'analyst', new Date().toISOString()
      );
      return sendJson(res, 201, { forecast: dbApi.db.prepare('SELECT * FROM forecasts WHERE id = ?').get(id) });
    }
    const fcResMatch = p.match(/^\/api\/forecasts\/([a-z0-9_-]+)\/resolve$/i);
    if (fcResMatch && m === 'POST') {
      const body = await readBody(req);
      try {
        const updated = resolveForecast(dbApi, fcResMatch[1], body);
        return sendJson(res, 200, { forecast: updated });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    // Human Oversight Approval Queue
    if (p === '/api/approvals' && m === 'GET') {
      const rows = dbApi.db.prepare('SELECT * FROM approval_queue ORDER BY CASE status WHEN \'pending\' THEN 0 ELSE 1 END, risk_level DESC').all();
      return sendJson(res, 200, { approvals: rows });
    }
    const aprMatch = p.match(/^\/api\/approvals\/([a-z0-9_-]+)$/i);
    if (aprMatch && m === 'POST') {
      const body = await readBody(req);
      const decision = body.status === 'approved' ? 'approved' : body.status === 'rejected' ? 'rejected' : null;
      if (!decision) return sendJson(res, 400, { error: 'status must be approved or rejected' });
      const row = dbApi.db.prepare('SELECT * FROM approval_queue WHERE id = ?').get(aprMatch[1]);
      if (!row) return sendJson(res, 404, { error: 'Approval item not found' });
      dbApi.db.prepare('UPDATE approval_queue SET status = ?, decided_at = ?, decision_note = ? WHERE id = ?')
        .run(decision, new Date().toISOString(), body.note || '', aprMatch[1]);
      return sendJson(res, 200, { approval: dbApi.db.prepare('SELECT * FROM approval_queue WHERE id = ?').get(aprMatch[1]) });
    }

    // Space-domain modules
    if (p === '/api/space/modules' && m === 'GET') {
      return sendJson(res, 200, { modules: space.listModules() });
    }
    if (p === '/api/space' && m === 'GET') {
      const data = await space.getModule(urlObj.searchParams.get('module'));
      return data ? sendJson(res, 200, data) : sendJson(res, 404, { error: 'Unknown space module' });
    }
    if (p === '/api/space/gnss' && m === 'GET') {
      return sendJson(res, 200, await getGnss());
    }
    const layerMatch = p.match(/^\/api\/layers\/([a-z]+)$/);
    if (layerMatch && m === 'GET') {
      const data = await getLayer(layerMatch[1]);
      return data ? sendJson(res, 200, data) : sendJson(res, 404, { error: 'Unknown layer' });
    }
    // Analytical tagging
    if (p === '/api/analysis' && m === 'GET') {
      return sendJson(res, 200, await getAnalysis());
    }
    // Cloud scouting intake
    if (p === '/api/scout/schema' && m === 'GET') {
      return sendJson(res, 200, { schema: SCOUT_SCHEMA, config: SCOUT_CONFIG });
    }
    if (p === '/api/scout/deltas' && m === 'GET') {
      return sendJson(res, 200, scout.list());
    }
    if (p === '/api/scout/deltas' && m === 'POST') {
      // The JSON content type forces a CORS preflight, and the Host check blocks DNS rebinding.
      if (!/^application\/json/i.test(req.headers['content-type'] || '')) return sendJson(res, 415, { error: 'Content-Type must be application/json' });
      const token = process.env.SCOUT_TOKEN;
      if (token && req.headers['x-scout-token'] !== token) return sendJson(res, 401, { error: 'Missing or wrong X-Scout-Token' });
      if (!token && !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return sendJson(res, 403, { error: 'Set SCOUT_TOKEN to accept remote deltas' });
      let body;
      try { body = await readBody(req); } catch (err) { return sendJson(res, 400, { error: err.message }); }
      const out = scout.add(body);
      return sendJson(res, out.accepted ? 200 : 400, out);
    }

    // Real-time Live Proxy Endpoints (ADS-B, Multi-RSS News, ISS/CelesTrak, USGS Quakes)
    if (p === '/api/live/nasa-satellites' && m === 'GET') {
      const nasa = await getNasaSatellites();
      return sendJson(res, 200, { ...nasa, fetched_at: nasa.refreshed_at, age_s: ageSeconds(nasa.refreshed_at) });
    }
    if (p === '/api/live/globe' && m === 'GET') {
      return sendJson(res, 200, await withState('globe', () => fetchGlobeEvents(), { maxStaleMs: 3600000 }));
    }
    if (p === '/api/live/chokepoints' && m === 'GET') {
      // PortWatch publishes weekly; data older than 14 days is a gap, however recently it was fetched.
      const out = await withState('chokepoints', fetchChokepoints, { maxStaleMs: 24 * 3600000 });
      if (out.chokepoints?.some((c) => Date.now() - Date.parse(c.data_date) > 14 * 86400000)) out.data_state = 'stale_gap';
      return sendJson(res, 200, out);
    }
    if (p === '/api/data-states' && m === 'GET') {
      const sources = dbApi.db.prepare('SELECT * FROM sources ORDER BY name').all()
        .map((s) => {
          const st = sourceDataState(dbApi.db, s) || {};
          return { id: s.id, name: s.name, ...st, age_s: ageSeconds(st.last_live_fetch) };
        })
        .filter((s) => s.data_state);
      return sendJson(res, 200, { sources });
    }
    if (p === '/api/live/aircraft' && m === 'GET') {
      const data = await fetchLiveAircraft({
        mode: urlObj.searchParams.get('mode') || 'mil',
        lat: urlObj.searchParams.get('lat') || 26.5,
        lon: urlObj.searchParams.get('lon') || 56.3,
        dist: urlObj.searchParams.get('dist') || 250,
      });
      return sendJson(res, data.ok ? 200 : 502, data);
    }
    if (p === '/api/live/news' && m === 'GET') {
      const data = await fetchLiveNews({
        region: urlObj.searchParams.get('region') || 'all',
        limit: urlObj.searchParams.get('limit') || 40,
      });
      return sendJson(res, data.ok ? 200 : 502, data);
    }
    // LIVE NEWS panel: fresh public RSS grouped by topic, newest first.
    if (p === '/api/live/news-panel' && m === 'GET') {
      const data = await getLiveNewsPanel();
      return sendJson(res, data.ok ? 200 : 502, data);
    }
    if (p === '/api/live/satellites' && m === 'GET') {
      const data = await fetchLiveSatellites();
      return sendJson(res, data.ok ? 200 : 502, data);
    }
    if (p === '/api/live/earthquakes' && m === 'GET') {
      const data = await fetchLiveEarthquakes();
      return sendJson(res, data.ok ? 200 : 502, data);
    }

    // Safe .env status (boolean configured flags ONLY — NEVER returns values!)
    if (p === '/api/env-status' && m === 'GET') {
      return sendJson(res, 200, {
        keys: ENV_KEY_NAMES.map((name) => ({
          name,
          configured: Boolean(process.env[name] && String(process.env[name]).trim()),
        })),
      });
    }

    return sendJson(res, 404, { error: `Unknown API route: ${p}` });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
      if (urlObj.pathname.startsWith('/api/')) {
        return await handleApi(req, res, urlObj);
      }

      // Static allowlisted files only (blocks .env, runtime_data, server/*)
      let rel = urlObj.pathname === '/' ? 'index.html' : urlObj.pathname.replace(/^\/+/, '');
      if (!ALLOWED_STATIC.has(rel)) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('Not found');
        return;
      }
      const fullPath = path.join(ROOT_DIR, rel);
      const ext = path.extname(fullPath);
      const data = fs.readFileSync(fullPath);
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(data);
    } catch (err) {
      sendJson(res, 500, { error: String(err?.message || err) });
    }
  });

  return { server, dbApi };
}

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  const { server, dbApi } = createServer();
  server.listen(port, '127.0.0.1', () => {
    console.log(`OSINT HUD + Global Data Intelligence server running at http://127.0.0.1:${port}`);
    // Keep the globe feeds warm so the page has current data on first load.
    if (String(process.env.ENABLE_SCHEDULER || 'true') === 'true') {
      const warm = () => Promise.allSettled([fetchGlobeEvents(), fetchLiveEarthquakes(), getNasaSatellites(), fetchChokepoints()]);
      warm();
      setInterval(warm, 5 * 60 * 1000);
    }
    // Run initial gentle self-eval on startup
    try {
      runSelfEvaluation(dbApi);
    } catch { /* ignore */ }
  });

  if (String(process.env.ENABLE_SCHEDULER || 'true') === 'true') {
    // Periodic check every 5 minutes for due enabled connectors
    setInterval(async () => {
      const now = Date.now();
      const due = dbApi.db
        .prepare("SELECT * FROM sources WHERE enabled = 1 AND connector_type IS NOT NULL")
        .all()
        .filter((s) => {
          if (!s.last_connected_at) return true;
          const elapsedMin = (now - new Date(s.last_connected_at).getTime()) / 60000;
          return elapsedMin >= (s.refresh_interval_min || 60);
        });
      for (const s of due) {
        if (!hasEnvKeys(s)) continue;
        try {
          await runConnector(dbApi, s.id);
        } catch { /* logged inside runConnector */ }
      }
    }, 5 * 60 * 1000);
  }
}

module.exports = { createServer };
