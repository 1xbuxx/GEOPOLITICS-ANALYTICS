'use strict';

// Analytical tagging of real wire headlines with visible keyword and counting rules (server/analysis_config.json).
// Tags are descriptive metadata about wording. They are not findings, and they add no events.

const { fetchLiveNews } = require('./live');
const { PLACES } = require('./globe');
const { ageSeconds } = require('./datastate');
const CONFIG = require('./analysis_config.json');

const LEAD = 'uncorroborated lead/signal';
const compile = (p) => new RegExp(`\\b(?:${p})\\b`, 'i');
const LENSES = CONFIG.lenses.map((l) => ({ ...l, rules: l.rules.map((r) => ({ ...r, re: compile(r.pattern) })) }));
const ACTORS = CONFIG.actors.map((a) => ({ ...a, re: new RegExp(`\\b(?:${a.pattern})(?![A-Za-z])`, a.case_sensitive ? '' : 'i') }));
const NEGATIVE = compile(CONFIG.sentiment.negative);
const HOUR = 3600000;

const placeOf = (title) => PLACES.filter((p) => p.re.test(title)).sort((a, b) => b.rank - a.rank)[0] || null;

function tagHeadline(title) {
  const tags = [];
  for (const lens of LENSES) {
    for (const r of lens.rules) {
      const m = title.match(r.re);
      if (m) tags.push({ lens: lens.id, tag: r.tag, matched: m[0] });
    }
  }
  return tags;
}

// Counting rules over headlines grouped by named place.
function placeSignals(items, now = Date.now()) {
  const by = new Map();
  for (const i of items) if (i.place) by.set(i.place, [...(by.get(i.place) || []), i]);
  const out = [];
  for (const [place, list] of by) {
    const age = (i) => now - Date.parse(i.time);
    const recent = list.filter((i) => age(i) <= 12 * HOUR);
    const prior = list.filter((i) => age(i) > 12 * HOUR && age(i) <= 48 * HOUR);
    const outlets = new Set(recent.map((i) => i.source));
    const share = (l) => (l.length ? l.filter((i) => NEGATIVE.test(i.title)).length / l.length : 0);
    const base = { place, coords: list[0].coords, headlines: recent.slice(0, 3) };
    if (recent.length >= 3 && recent.length >= 2 * (prior.length / 3)) {
      out.push({ ...base, lens: 'behavioralist', tag: 'reporting cadence', detail: `${recent.length} headlines in 12 h vs ${prior.length} in the prior 36 h` });
    }
    if (outlets.size >= 3 && recent.length >= 4) {
      out.push({ ...base, lens: 'psychosphere', tag: 'media amplification', detail: `${recent.length} headlines from ${outlets.size} outlets in 12 h` });
    }
    if (recent.length >= 3 && prior.length >= 3 && share(recent) - share(prior) >= 0.34) {
      out.push({ ...base, lens: 'psychosphere', tag: 'sentiment anomaly', detail: `negative-wording share ${Math.round(share(prior) * 100)}% -> ${Math.round(share(recent) * 100)}%` });
    }
  }
  return out;
}

function analyse(news, now = Date.now()) {
  const headlines = (news.items || []).filter((i) => i.pub_ts && now - i.pub_ts <= 48 * HOUR);
  const items = headlines.map((h) => {
    const p = placeOf(h.title);
    return {
      title: h.title, url: h.url, source: h.source_name, time: h.pub_date,
      place: p?.label || null, coords: p ? [p.lon, p.lat] : null,
      tags: tagHeadline(h.title),
      actors: ACTORS.filter((a) => a.re.test(h.title)).map((a) => a.id),
    };
  });
  const signals = placeSignals(items, now);
  const psy = (x) => ({ ...x, status: LEAD, modalities: ['text_media'] });
  return {
    items: items.filter((i) => i.tags.length || i.actors.length).map((i) => (i.tags.some((t) => t.lens === 'psychosphere') ? psy(i) : i)),
    place_signals: signals.map((s) => (s.lens === 'psychosphere' ? psy(s) : s)),
    headlines_scanned: headlines.length,
  };
}

async function getAnalysis() {
  const news = await fetchLiveNews({ region: 'all', limit: 300 });
  const failed = (news.feeds || []).filter((f) => !f.ok).map((f) => f.name);
  return {
    ok: Boolean(news.ok),
    data_state: news.data_state || 'stale_gap',
    fetched_at: news.fetched_at || news.updated_at || null,
    age_s: ageSeconds(news.fetched_at || news.updated_at),
    source: `News wire (${(news.feeds || []).filter((f) => f.ok).map((f) => f.name).join(', ')})`,
    feeds_failed: failed,
    lenses: CONFIG.lenses,
    sentiment_rule: CONFIG.sentiment,
    actors: CONFIG.actors,
    actors_reviewed_at: CONFIG.actors_reviewed_at,
    actors_note: CONFIG.actors_note,
    ...analyse(news),
  };
}

module.exports = { getAnalysis, analyse, tagHeadline, LEAD };
