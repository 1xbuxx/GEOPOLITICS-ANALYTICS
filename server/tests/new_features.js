'use strict';

// Tests for the data-state, scouting, layer, space and analysis code. No network is used.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ageState, worstState } = require('../datastate');
const { evaluate, independentModalities, validate, createScoutStore } = require('../scout');
const { orbitClass, sample, listModules } = require('../space');
const { classify, parseYuma } = require('../gnss');
const { analyse, LEAD } = require('../analysis');
const { merge, parseOsm, countryOf } = require('../bases');
const { parseShips, osmPoints } = require('../layers');
const { createServer } = require('../index');

module.exports = async function run(test) {
  const now = new Date().toISOString();
  const delta = (id, evidence, extra = {}) => ({ delta_id: id, domain: 'social_x', title: 'Test item', observed_at: now, evidence, ...extra });
  const social = { modality: 'social', source: 'X account A' };

  await test('Data states follow age and refresh failure', () => {
    const opts = { liveMs: 1000, maxStaleMs: 10000, now: 20000 };
    const at = (ms) => new Date(ms).toISOString();
    assert.equal(ageState(at(19500), opts), 'live_feed');
    assert.equal(ageState(at(19500), { ...opts, failed: true }), 'cached_last_known');
    assert.equal(ageState(at(19500), { ...opts, fallback: true }), 'fallback_provider');
    assert.equal(ageState(at(1000), opts), 'stale_gap');
    assert.equal(ageState(null, opts), 'stale_gap');
    assert.equal(worstState(['live_feed', 'stale_gap']), 'stale_gap');
  });

  await test('Single-source social item stays a lead in the psychosphere layer', () => {
    const [x] = evaluate([delta('a', [social], { status: 'confirmed' })]);
    assert.equal(x.status, 'lead');
    assert.equal(x.label, LEAD);
    assert.equal(x.layer, 'psychosphere');
  });

  await test('Confirmation needs two independent modalities', () => {
    const sar = { modality: 'satellite_imagery', source: 'Sentinel-1' };
    assert.equal(independentModalities([social, { modality: 'social', source: 'X account B' }]), 1);
    assert.equal(independentModalities([social, { modality: 'text_media', source: 'x account a' }]), 1);
    assert.equal(independentModalities([social, { modality: 'text_media', source: 'Outlet', derived_from: 'X account A' }]), 1);
    assert.equal(independentModalities([social, sar]), 2);
    const [x] = evaluate([delta('a', [social], { event_key: 'e' }), delta('b', [sar], { event_key: 'e' })]);
    assert.equal(x.status, 'confirmed');
  });

  await test('Scout validation rejects bad input', () => {
    assert.equal(validate(delta('ok', [social])).length, 0);
    assert.ok(validate(delta('bad id!', [social])).length);
    assert.ok(validate(delta('x', [])).length);
    assert.ok(validate(delta('x', [{ modality: 'rumour', source: 's' }])).length);
    assert.equal(createScoutStore({ file: null, inbox: null }).add({}).accepted, 0);
  });

  await test('Orbit classes, constellation cap and module list', () => {
    assert.equal(orbitClass({ MEAN_MOTION: 15.5, ECCENTRICITY: 0.001 }), 'LEO');
    assert.equal(orbitClass({ MEAN_MOTION: 2, ECCENTRICITY: 0.001 }), 'MEO');
    assert.equal(orbitClass({ MEAN_MOTION: 1.0027, ECCENTRICITY: 0.0001 }), 'GEO');
    assert.equal(sample(Array.from({ length: 5000 }, (_, i) => i), 600).length, 600);
    for (const id of ['leo', 'meo', 'geo', 'military', 'starlink', 'weather', 'eo', 'sar', 'gnss']) assert.ok(listModules().some((m) => m.id === id), id);
  });

  await test('GNSS parsers', () => {
    assert.equal(classify(100, 0), null);
    assert.equal(classify(80, 20), 'high');
    assert.deepEqual(parseYuma('**** week ****\nID: 01\nHealth: 000\n**** week ****\nID: 02\nHealth: 063\n').map((p) => p.healthy), [true, false]);
  });

  await test('Base merge, country placement, ships and OSM points use only input rows', () => {
    const a = { name: 'A', lon: 7.5, lat: 9.05 };
    assert.equal(merge([a], [{ name: 'A again', lon: 7.501, lat: 9.051 }, { name: 'B', lon: 8.5, lat: 9.05 }]).length, 2);
    assert.equal(countryOf(7.49, 9.06), 'Nigeria');
    assert.equal(parseOsm([{ type: 'node', id: 1, lat: 1, lon: 1, tags: { military: 'base', name: 'Police barracks' } }]).length, 0);
    assert.equal(osmPoints([], () => '').length, 0);
    const ship = (age) => ({ mmsi: 1, geometry: { coordinates: [20, 60] }, properties: { sog: 10, cog: 0, timestampExternal: Date.now() - age } });
    assert.equal(parseShips({ features: [ship(0), ship(2 * 3600000)] }).length, 1);
  });

  await test('Analysis tags real wording only and marks psychosphere items as leads', () => {
    const t = Date.now();
    const out = analyse({ items: [{ title: 'Iran warns of retaliation after talks', url: 'https://example.org', source_name: 'T', pub_date: new Date(t).toISOString(), pub_ts: t }] }, t);
    assert.equal(out.items[0].status, LEAD);
    assert.ok(out.items[0].tags.some((x) => x.tag === 'deterrence'));
    assert.ok(out.items[0].actors.includes('irn'));
    assert.equal(analyse({ items: [] }, t).items.length, 0);
  });

  await test('Scout HTTP intake requires JSON and computes status server-side', async () => {
    const { server } = createServer({ dbPath: ':memory:' });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const body = JSON.stringify({ deltas: [delta('h1', [social], { status: 'confirmed' })] });
      assert.equal((await fetch(`${base}/api/scout/deltas`, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } })).status, 415);
      assert.equal((await fetch(`${base}/api/scout/deltas`, { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })).status, 200);
      const got = await (await fetch(`${base}/api/scout/deltas`)).json();
      assert.equal(got.items[0].status, 'lead');
      assert.ok(got.items[0].data_state);
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  await test('Page has one globe: no topic tabs, right sidebar, analyst panel or rotation button', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', '..', 'index.html'), 'utf8');
    for (const tab of ['aircraft', 'satellite', 'vessels', 'nigeria', 'bases']) assert.ok(!html.includes(`data-tab="${tab}"`), tab);
    for (const gone of ['id="hp"', 'id="hud-rotate"', 'id="tv-']) assert.equal(html.includes(gone), gone === 'id="tv-', gone);
    assert.ok(html.includes('id="tz-close"'));
  });
};
