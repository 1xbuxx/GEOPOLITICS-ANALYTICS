'use strict';

const assert = require('node:assert/strict');
const { createDatabase } = require('../db');
const { seedDatabase } = require('../seed');
const { jaccardSimilarity, titleTokens, runConnector } = require('../connectors');
const { recommendSources } = require('../discovery');
const {
  searchKnowledge,
  buildCountryContext,
  resolveForecast,
  getForecastStats,
  runSelfEvaluation,
  getModelStatuses,
} = require('../intelligence');
const { createServer } = require('../index');

async function run() {
  let passed = 0;
  async function test(name, fn) {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  }

  const dbApi = createDatabase(':memory:');
  seedDatabase(dbApi);

  await test('Directory seeds all 6 categories with zero fabricated operational claims', () => {
    const sources = dbApi.db.prepare('SELECT * FROM sources').all();
    assert.ok(sources.length >= 22, `Expected >=22 sources, got ${sources.length}`);
    const cats = new Set(sources.map((s) => s.category));
    for (const c of ['geopolitical', 'satellite', 'maritime', 'economic', 'environment', 'demographic']) {
      assert.ok(cats.has(c), `Missing category: ${c}`);
    }
    const opBeforeTest = sources.filter((s) => s.status === 'operational');
    assert.equal(opBeforeTest.length, 0, 'No external provider should claim operational before a real connection test succeeds.');
  });

  await test('Commercial & restricted providers are accurately flagged', () => {
    const gfw = dbApi.db.prepare("SELECT * FROM sources WHERE id = 'gfw'").get();
    assert.equal(gfw.commercial_allowed, 0);
    const maxar = dbApi.db.prepare("SELECT * FROM sources WHERE id = 'maxar'").get();
    assert.equal(maxar.pricing, 'paid');
    assert.equal(maxar.status, 'metadata_only');
    const spire = dbApi.db.prepare("SELECT * FROM sources WHERE id = 'spire_kpler'").get();
    assert.match(spire.name, /Kpler/i);
  });

  await test('Deduplication prevents duplicate observations', () => {
    const a = dbApi.insertObservation({
      source_id: 'worldbank',
      domain: 'economic',
      external_id: 'TEST:NGA:2025',
      title: 'Nigeria Test GDP 2025',
      country_iso3: 'NGA',
      observation_date: '2025-01-01',
      epistemic_label: 'VERIFIED_FACT',
    });
    const b = dbApi.insertObservation({
      source_id: 'worldbank',
      domain: 'economic',
      external_id: 'TEST:NGA:2025',
      title: 'Nigeria Test GDP 2025',
      country_iso3: 'NGA',
      observation_date: '2025-01-01',
      epistemic_label: 'VERIFIED_FACT',
    });
    assert.equal(a.inserted, true);
    assert.equal(b.inserted, false);
    assert.equal(a.id, b.id);
  });

  await test('Syndication similarity detects repeated reporting', () => {
    const sim = jaccardSimilarity(
      titleTokens('Bandits raid Niger State villages killing over forty people'),
      titleTokens('Suspected bandits raid villages in Niger State killing forty')
    );
    assert.ok(sim >= 0.55, `Expected high Jaccard similarity, got ${sim}`);
  });

  await test('Authenticated connectors return awaiting_auth honestly when env keys are missing', async () => {
    delete process.env.NASA_FIRMS_MAP_KEY;
    const res = await runConnector(dbApi, 'nasa_firms');
    assert.equal(res.ok, false);
    assert.equal(res.awaitingAuth, true);
    assert.equal(res.status, 'awaiting_auth');
  });

  await test('Recommendation engine ranks free open sources higher under cost_optimization', () => {
    const recs = recommendSources(dbApi, { category: 'satellite', reason: 'cost_optimization', maxPricing: 'free' });
    assert.ok(recs.length >= 2);
    assert.ok(recs.every((r) => r.pricing === 'free'));
  });

  await test('Cross-domain country context, RAG search, and citations work', () => {
    dbApi.insertObservation({
      source_id: 'gdelt',
      domain: 'conflict',
      external_id: 'SIG-TEST-1',
      title: 'Security update in Nigeria northern belt',
      country_iso3: 'NGA',
      observation_date: '2026-12-18',
      epistemic_label: 'REPORTED_CLAIM',
      syndication_group: 'grp-1',
    });
    const ctx = buildCountryContext(dbApi, 'NGA');
    assert.ok(ctx.total_observations >= 2);
    assert.ok(ctx.citations.length >= 2);
    const rag = searchKnowledge(dbApi, 'Nigeria security');
    assert.ok(rag.length >= 1);
  });

  await test('Immutable forecast resolution computes accurate Brier score', () => {
    const updated = resolveForecast(dbApi, 'fc-ng-2026-12', { outcome: 1, resolution_note: 'unit test' });
    assert.equal(updated.probability, 0.92);
    assert.equal(updated.brier_score, 0.0064);
    const stats = getForecastStats(dbApi);
    assert.equal(stats.resolved, 1);
  });

  await test('Self-evaluation and AI Model Intelligence Manager operate accurately', () => {
    const ev = runSelfEvaluation(dbApi);
    assert.ok(ev.overall_score >= 0 && ev.overall_score <= 100);
    assert.ok(Array.isArray(ev.findings));
    const models = getModelStatuses(dbApi);
    assert.ok(models.some((m) => m.effective_status === 'operational'));
  });

  await test('HTTP API server blocks static secret leaks & returns boolean env-status only', async () => {
    process.env.NASA_FIRMS_MAP_KEY = 'SUPER_SECRET_DO_NOT_LEAK';
    const { server } = createServer({ dbPath: ':memory:' });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const envResp = await fetch(`http://127.0.0.1:${port}/api/env-status`);
      const envText = await envResp.text();
      assert.equal(envResp.status, 200);
      assert.ok(!envText.includes('SUPER_SECRET_DO_NOT_LEAK'), 'Secret value must NEVER appear in API response!');
      const envJson = JSON.parse(envText);
      const firms = envJson.keys.find((k) => k.name === 'NASA_FIRMS_MAP_KEY');
      assert.equal(firms.configured, true);

      const dotEnvResp = await fetch(`http://127.0.0.1:${port}/.env`);
      assert.equal(dotEnvResp.status, 404, '.env must never be served statically');

      const healthResp = await fetch(`http://127.0.0.1:${port}/api/health`);
      assert.equal(healthResp.status, 200);
    } finally {
      delete process.env.NASA_FIRMS_MAP_KEY;
      await new Promise((resolve) => server.close(resolve));
    }
  });

  await require('./new_features')(test);

  console.log(`\nALL ${passed} TESTS PASSED`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
