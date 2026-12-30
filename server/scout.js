'use strict';

// Intake for structured deltas from cloud scouting. Status is always computed here; see scout_config.json.

const fs = require('node:fs');
const path = require('node:path');
const { ageState, ageSeconds } = require('./datastate');
const SCHEMA = require('./scout_schema.json');
const CONFIG = require('./scout_config.json');
const { LEAD } = require('./analysis');

const ITEM = SCHEMA.properties.deltas.items;
const MODALITIES = ITEM.properties.evidence.items.properties.modality.enum;
const HOUR = 3600000;
const RUNTIME = path.join(__dirname, '..', 'runtime_data');

function validate(d, now = Date.now()) {
  const errors = [];
  if (!d || typeof d !== 'object') return ['delta must be an object'];
  for (const k of ITEM.required) if (d[k] === undefined || d[k] === '') errors.push(`missing ${k}`);
  if (d.delta_id !== undefined && !new RegExp(ITEM.properties.delta_id.pattern).test(d.delta_id)) errors.push('bad delta_id');
  if (d.domain !== undefined && !ITEM.properties.domain.enum.includes(d.domain)) errors.push('unknown domain');
  if (d.title !== undefined && (typeof d.title !== 'string' || d.title.length > 300)) errors.push('title must be a string up to 300 characters');
  const t = Date.parse(d.observed_at);
  if (d.observed_at !== undefined && (!Number.isFinite(t) || t > now + 10 * 60000)) errors.push('observed_at must be a past ISO date-time');
  if (d.lat !== undefined && !(typeof d.lat === 'number' && Math.abs(d.lat) <= 90)) errors.push('lat out of range');
  if (d.lon !== undefined && !(typeof d.lon === 'number' && Math.abs(d.lon) <= 180)) errors.push('lon out of range');
  if (d.psychosphere_signal !== undefined && !ITEM.properties.psychosphere_signal.enum.includes(d.psychosphere_signal)) errors.push('unknown psychosphere_signal');
  if (!Array.isArray(d.evidence) || !d.evidence.length || d.evidence.length > 20) errors.push('evidence must be a list of 1-20 items');
  else {
    for (const e of d.evidence) {
      if (!e || !MODALITIES.includes(e.modality) || typeof e.source !== 'string' || !e.source.trim()) errors.push('each evidence item needs a known modality and a source');
      else if (e.url !== undefined && !/^https?:\/\//i.test(e.url)) errors.push('evidence url must be http(s)');
    }
  }
  return errors;
}

// Number of modalities that can each be paired with a different source (maximum matching).
function independentModalities(evidence) {
  const byModality = new Map();
  for (const e of evidence) {
    if (e.derived_from) continue;
    if (!byModality.has(e.modality)) byModality.set(e.modality, new Set());
    byModality.get(e.modality).add(e.source.trim().toLowerCase());
  }
  const owner = new Map();
  const assign = (m, seen) => {
    for (const s of byModality.get(m)) {
      if (seen.has(s)) continue;
      seen.add(s);
      if (!owner.has(s) || assign(owner.get(s), seen)) { owner.set(s, m); return true; }
    }
    return false;
  };
  return [...byModality.keys()].filter((m) => assign(m, new Set())).length;
}

function evaluate(deltas, now = Date.now()) {
  const groups = new Map();
  for (const d of deltas) {
    const key = d.event_key || d.delta_id;
    groups.set(key, [...(groups.get(key) || []), d]);
  }
  return [...groups.entries()].map(([key, list]) => {
    list.sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at));
    const head = list[0];
    const evidence = list.flatMap((d) => d.evidence);
    const count = independentModalities(evidence);
    const confirmed = count >= CONFIG.corroboration.min_independent_modalities;
    const social = list.some((d) => d.domain === 'social_x') || evidence.some((e) => e.modality === 'social');
    const { status, data_state, ...rest } = head;
    return {
      ...rest,
      event_key: key,
      evidence,
      modalities: [...new Set(evidence.map((e) => e.modality))],
      independent_modalities: count,
      status: confirmed ? 'confirmed' : 'lead',
      label: confirmed ? 'corroborated (2+ independent modalities)' : LEAD,
      layer: !confirmed && social ? 'psychosphere' : head.domain,
      data_state: ageState(head.observed_at, { liveMs: CONFIG.freshness_hours.live_feed * HOUR, maxStaleMs: CONFIG.freshness_hours.cached_last_known * HOUR, now }),
      age_s: ageSeconds(head.observed_at, now),
    };
  }).sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at));
}

function createScoutStore({ file = path.join(RUNTIME, 'scout_deltas.json'), inbox = path.join(RUNTIME, 'scout_inbox') } = {}) {
  let rows = [];
  if (file) try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none yet */ }
  const seenFiles = new Map();
  let inboxErrors = [];

  function add(batch) {
    const list = Array.isArray(batch?.deltas) ? batch.deltas : null;
    if (!list || !list.length || list.length > 200) return { accepted: 0, rejected: [{ delta_id: null, errors: ['body must be {"deltas":[...]} with 1-200 items'] }] };
    const rejected = [];
    let accepted = 0;
    for (const d of list) {
      const errors = validate(d);
      if (errors.length) { rejected.push({ delta_id: d?.delta_id || null, errors }); continue; }
      const { status, data_state, received_at, ...clean } = d;
      rows = rows.filter((r) => r.delta_id !== d.delta_id);
      rows.push({ ...clean, received_at: new Date().toISOString() });
      accepted++;
    }
    rows = rows.slice(-2000);
    if (accepted && file) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(rows)); }
    return { accepted, rejected };
  }

  function readInbox() {
    if (!inbox || !fs.existsSync(inbox)) return;
    for (const name of fs.readdirSync(inbox).filter((n) => n.endsWith('.json'))) {
      const full = path.join(inbox, name);
      try {
        const m = fs.statSync(full).mtimeMs;
        if (seenFiles.get(name) === m) continue;
        const res = add(JSON.parse(fs.readFileSync(full, 'utf8')));
        seenFiles.set(name, m);
        inboxErrors = inboxErrors.filter((e) => e.file !== name).concat(res.rejected.map((r) => ({ file: name, ...r })));
      } catch (err) {
        inboxErrors = inboxErrors.filter((e) => e.file !== name).concat({ file: name, errors: [err.message] });
      }
    }
  }

  function list() {
    readInbox();
    const items = evaluate(rows);
    const newest = items[0];
    return {
      ok: true,
      data_state: newest ? newest.data_state : 'stale_gap',
      last_observed_at: newest?.observed_at || null,
      age_s: newest ? newest.age_s : null,
      note: items.length ? null : 'No scout deltas received. No scouting schedule is configured.',
      inbox_errors: inboxErrors,
      items,
    };
  }

  return { add, list };
}

module.exports = { createScoutStore, validate, evaluate, independentModalities };
