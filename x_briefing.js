// LIVE NEWS panel: a closable panel on the map with the newest stories by topic, refreshed by itself.
// Sources, in order:
//   1. Local Node server route /api/live/news-panel (public RSS: BBC, Al Jazeera, France 24, DW, Google News).
//   2. Static hosting (no backend): Wikipedia Current events via the Wikipedia API, which browsers may read.
//   3. If neither answers: the saved copy in runtime_data/polish/x_briefing.js, labelled CACHED with its pull time.
// Nothing else on the dashboard is changed.
(() => {
  'use strict';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TOPICS = [
    { key: 'geo', label: 'Geopolitics' },
    { key: 'pol', label: 'Politics & international relations' },
    { key: 'wars', label: 'Wars & conflicts' },
    { key: 'econ', label: 'Economics' },
    { key: 'trade', label: 'Trade' },
    { key: 'tech', label: 'Tech' },
    { key: 'intl', label: 'International news' },
  ];
  const REFRESH_MS = 3 * 60 * 1000;
  const PT = 'America/Los_Angeles';
  const fmtTime = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-US', { timeZone: PT, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' PT'; };
  const fmtClock = (iso) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-US', { timeZone: PT, hour: 'numeric', minute: '2-digit' }) + ' PT'; };

  // ---------- state ----------
  let feed = null;          // { mode: 'live'|'wiki'|'cached', source, fetched_at, topics: [{key,label,stories:[{id,h,s,u,published?,t?,source?}]}] }
  let current = 'all';
  let seenIds = null;       // ids shown after the first successful load; later new ids get a NEW mark
  let newIds = new Set();
  let loading = false;
  let lastError = '';
  let timer = 0;

  // ---------- sources ----------
  async function fetchJson(url, ms) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'no-store', headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }

  async function fromServer() {
    if (location.protocol === 'file:') throw new Error('file mode');
    const d = await fetchJson('/api/live/news-panel', 25000);
    if (!d || !d.ok || !Array.isArray(d.topics)) throw new Error('no data');
    return { mode: 'live', source: d.source || 'Public news feeds', fetched_at: d.fetched_at, topics: d.topics, timeKind: 'published' };
  }

  // Wikipedia Current events: free, CORS-enabled, edited through the day. Items carry the day, not a clock time.
  const WIKI_SECTION = {
    'armed conflicts and attacks': 'wars',
    'business and economy': 'econ',
    'international relations': 'geo',
    'politics and elections': 'pol',
    'science and technology': 'tech',
    'disasters and accidents': 'intl',
    'health and environment': 'intl',
    'law and crime': 'intl',
    'arts and culture': null,
    sports: null,
  };
  const TRADE_RE = /\b(tariffs?|trade|exports?|imports?|export controls?)\b/i;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

  function wikiText(line) {
    const links = [];
    let s = line.replace(/\[\[[^\]|]*\|([^\]]*)\]\]/g, '$1').replace(/\[\[([^\]]*)\]\]/g, '$1');
    s = s.replace(/\[(https?:\/\/[^\s\]]+)\s+([^\]]*)\]/g, (_, u, label) => { links.push({ u, label: label.replace(/''/g, '') }); return ''; });
    s = s.replace(/\{\{small\|([^}]*)\}\}/g, '$1').replace(/\{\{[^}]*\}\}/g, '');
    s = s.replace(/'''?/g, '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return { text: s, links };
  }

  function parseWikiDay(wikitext, dayIso, dayLabel) {
    const out = [];
    let section = null;
    let context = [];
    const lines = String(wikitext || '').split('\n');
    for (const raw of lines) {
      const line = raw.trim();
      const h = line.match(/^'''(.+?)'''$/);
      if (h) { const k = h[1].toLowerCase().trim(); section = k in WIKI_SECTION ? WIKI_SECTION[k] : 'intl'; context = []; continue; }
      const b = line.match(/^(\*+)\s*(.*)$/);
      if (!b || section === null) continue;
      const depth = b[1].length;
      const { text, links } = wikiText(b[2]);
      context = context.slice(0, depth - 1);
      if (!text) continue;
      if (!links.length) { context[depth - 1] = text; continue; } // a heading bullet, used as context
      const ctx = context.filter(Boolean).slice(-1)[0] || '';
      let topic = section;
      if ((topic === 'econ' || topic === 'geo') && TRADE_RE.test(text + ' ' + ctx)) topic = 'trade';
      const src = links[0];
      out.push({
        id: 'w' + hash(text),
        h: text.length > 230 ? text.slice(0, 227).replace(/\s+\S*$/, '') + '…' : text,
        s: ctx && ctx !== text ? ctx : '',
        u: src.u,
        source: src.label || 'Wikipedia',
        t: dayLabel + (links.length > 1 ? ' · ' + links.length + ' sources' : ''),
        day: dayIso,
        topic,
      });
    }
    return out;
  }
  function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }

  async function wikiDay(date) {
    const title = 'Portal:Current_events/' + date.getUTCFullYear() + '_' + MONTHS[date.getUTCMonth()] + '_' + date.getUTCDate();
    const base = 'https://en.wikipedia.org/w/api.php?format=json&origin=*';
    const [p, q] = await Promise.all([
      fetchJson(base + '&action=parse&prop=wikitext&page=' + encodeURIComponent(title), 15000),
      fetchJson(base + '&action=query&prop=revisions&rvprop=timestamp&titles=' + encodeURIComponent(title), 15000),
    ]);
    const wt = p?.parse?.wikitext?.['*'] || '';
    const pages = q?.query?.pages || {};
    const rev = Object.values(pages)[0]?.revisions?.[0]?.timestamp || '';
    const dayLabel = date.toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
    return { items: parseWikiDay(wt, date.toISOString().slice(0, 10), dayLabel), rev };
  }

  async function fromWikipedia() {
    const now = new Date();
    const days = [now, new Date(now.getTime() - 86400000), new Date(now.getTime() - 2 * 86400000)];
    const res = await Promise.allSettled(days.map(wikiDay));
    const items = [];
    let rev = '';
    res.forEach((r) => { if (r.status === 'fulfilled') { items.push(...r.value.items); if (r.value.items.length && r.value.rev > rev) rev = r.value.rev; } });
    if (!items.length) throw new Error('Wikipedia current events unavailable');
    const topics = TOPICS.map((t) => ({ ...t, stories: items.filter((s) => s.topic === t.key).slice(0, 15) }));
    return { mode: 'wiki', source: 'Wikipedia Current events', fetched_at: new Date().toISOString(), page_edited: rev, topics, timeKind: 'day' };
  }

  function fromSaved() {
    const d = window.X_BRIEFING;
    if (!d || !Array.isArray(d.topics)) return null;
    const topics = d.topics.map((t) => ({ ...t, stories: [...t.stories].sort((a, b) => stamp(b) - stamp(a)) }));
    return { mode: 'cached', source: 'Saved X news copy', fetched_at: d.pulled, pulledLabel: d.pulledLabel, topics, timeKind: 'updated' };
  }
  // Saved X copy stores Pacific labels like "Tue, Dec 22, 7:21 PM PT"; turn them into a sortable stamp.
  function stamp(s) {
    if (s.published) return Date.parse(s.published) || 0;
    const m = String(s.t || '').match(/([A-Z][a-z]{2}) (\d+), (\d+):(\d+) (AM|PM)/);
    if (!m) return 0;
    let h = Number(m[3]) % 12; if (m[5] === 'PM') h += 12;
    return Date.UTC(2026, MONTHS.findIndex((x) => x.startsWith(m[1])), Number(m[2]), h, Number(m[4]));
  }

  async function load() {
    if (loading) return;
    loading = true;
    renderStatus();
    let next = null;
    try { next = await fromServer(); } catch (e) { lastError = String(e.message || e); }
    if (!next) { try { next = await fromWikipedia(); } catch (e) { lastError = String(e.message || e); } }
    if (!next && (!feed || feed.mode === 'cached')) next = fromSaved();
    if (next) {
      const ids = new Set(next.topics.flatMap((t) => t.stories.map((s) => s.id)));
      if (seenIds && feed && feed.mode === next.mode) {
        newIds = new Set([...ids].filter((id) => !seenIds.has(id)));
        ids.forEach((id) => seenIds.add(id));
      } else {
        seenIds = ids;
        newIds = new Set();
      }
      feed = next;
    }
    loading = false;
    render();
  }

  // ---------- UI ----------
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tbox';
  btn.id = 'box-briefing';
  btn.title = 'Open live news';
  btn.setAttribute('aria-controls', 'xb-panel');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span class="xb-btn-i" aria-hidden="true">▤</span> LIVE NEWS<span class="xb-btn-n" id="xb-btn-n"></span>';
  (document.getElementById('ctr') || document.body).appendChild(btn);

  const panel = document.createElement('section');
  panel.id = 'xb-panel';
  panel.hidden = true;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Live news');
  panel.innerHTML =
    '<header class="xb-head"><div class="xb-head-main">' +
      '<div class="xb-kicker"><span class="xb-dot" id="xb-dot"></span><span id="xb-kicker">Live news</span></div>' +
      '<h2 class="xb-title">Live news by topic</h2>' +
      '<div class="xb-meta" id="xb-meta">Loading the latest stories…</div>' +
    '</div><button type="button" class="xb-close" id="xb-close" title="Close live news (Esc)" aria-label="Close live news">✕</button></header>' +
    '<nav class="xb-tabs" aria-label="News topics" id="xb-tabs"></nav>' +
    '<div class="xb-body" id="xb-body"></div>' +
    '<footer class="xb-panel-foot"><span id="xb-foot-src"></span><span>Newest first · refreshes every 3 minutes while the page is open</span></footer>';
  (document.getElementById('ctr') || document.body).appendChild(panel);
  const body = panel.querySelector('#xb-body');

  const storyTime = (s) => s.published ? fmtTime(s.published) : (s.t || '');
  const story = (s, showTopic) =>
    '<article class="xb-story' + (newIds.has(s.id) ? ' is-new' : '') + '">' +
      '<h4 class="xb-h"><a href="' + esc(s.u) + '" target="_blank" rel="noopener noreferrer">' + esc(s.h) + '</a></h4>' +
      (s.s ? '<p class="xb-sum">' + esc(s.s) + '</p>' : '') +
      '<div class="xb-foot">' + (newIds.has(s.id) ? '<span class="xb-new">NEW</span>' : '') +
        (showTopic && s.topicLabel ? '<span class="xb-topic">' + esc(s.topicLabel) + '</span>' : '') +
        '<span>' + esc(storyTime(s)) + '</span>' + (s.source ? '<span class="xb-src">' + esc(s.source) + '</span>' : '') +
        (s.s ? '<button type="button" class="xb-more" aria-expanded="false">Read more</button>' : '') +
        '<a class="xb-link" href="' + esc(s.u) + '" target="_blank" rel="noopener noreferrer">Open source ↗</a></div>' +
    '</article>';

  function statusText() {
    if (!feed) return loading ? 'Loading the latest stories…' : 'News could not be loaded.';
    if (feed.mode === 'live') return 'Live from ' + feed.source + ' · updated ' + fmtClock(feed.fetched_at);
    if (feed.mode === 'wiki') return 'Live from ' + feed.source + ' · checked ' + fmtClock(feed.fetched_at) + (feed.page_edited ? ' · page last edited ' + fmtTime(feed.page_edited) : '') + ' · items are listed by day';
    return 'CACHED · saved X news copy pulled ' + (feed.pulledLabel || fmtTime(feed.fetched_at)) + ' · live sources not reachable from this page';
  }

  function renderStatus() {
    const meta = panel.querySelector('#xb-meta');
    if (meta) meta.textContent = statusText() + (loading && feed ? ' · refreshing…' : '');
    const dot = panel.querySelector('#xb-dot');
    if (dot) dot.className = 'xb-dot' + (feed ? ' m-' + feed.mode : '');
    const k = panel.querySelector('#xb-kicker');
    if (k) k.textContent = feed && feed.mode === 'cached' ? 'News · cached copy' : 'Live news';
    const f = panel.querySelector('#xb-foot-src');
    if (f) f.textContent = feed ? (feed.mode === 'cached' ? 'Source: X news stories saved earlier' : 'Source: ' + feed.source) : '';
    const n = document.getElementById('xb-btn-n');
    if (n) n.textContent = newIds.size ? newIds.size + ' new' : '';
  }

  function render() {
    renderStatus();
    if (!feed) { body.innerHTML = '<p class="xb-empty">' + esc(loading ? 'Loading the latest stories…' : 'News could not be loaded. It will try again shortly.') + '</p>'; return; }
    const tabs = [{ key: 'all', label: 'All', n: feed.topics.reduce((a, t) => a + t.stories.length, 0) }].concat(feed.topics.map((t) => ({ key: t.key, label: t.label, n: t.stories.length })));
    panel.querySelector('#xb-tabs').innerHTML = tabs.map((t) =>
      '<button type="button" class="xb-tab' + (t.key === current ? ' on' : '') + '" data-topic="' + esc(t.key) + '">' + esc(t.label) + '<span class="xb-n">' + t.n + '</span></button>').join('');
    const scroll = body.scrollTop;
    if (current === 'all') {
      // One stream across topics, newest first, so whatever just dropped is at the top.
      const all = feed.topics.flatMap((t) => t.stories.map((s) => ({ ...s, topicLabel: t.label, topic: t.key })));
      all.sort((a, b) => order(b) - order(a));
      body.innerHTML = '<section class="xb-sec"><div class="xb-sec-h"><h3 class="xb-sec-t">Latest across all topics</h3><span class="xb-sec-n">' + all.length + ' stories</span></div>' +
        all.map((s) => story(s, true)).join('') + '</section>';
    } else {
      const t = feed.topics.find((x) => x.key === current);
      const list = t ? [...t.stories].sort((a, b) => order(b) - order(a)) : [];
      body.innerHTML = '<section class="xb-sec"><div class="xb-sec-h"><h3 class="xb-sec-t">' + esc(t ? t.label : '') + '</h3><span class="xb-sec-n">' + list.length + (list.length === 1 ? ' story' : ' stories') + '</span></div>' +
        (list.length ? list.map((s) => story(s, false)).join('') : '<p class="xb-empty">No stories in this topic right now.</p>') + '</section>';
    }
    body.scrollTop = scroll;
  }
  function order(s) {
    if (s.published) return Date.parse(s.published) || 0;
    if (s.day) return Date.parse(s.day + 'T12:00:00Z') || 0;
    return stamp(s);
  }

  function setOpen(open) {
    panel.hidden = !open;
    btn.classList.toggle('on', open);
    btn.setAttribute('aria-expanded', String(open));
    if (open) { render(); if (!feed || Date.now() - (Date.parse(feed.fetched_at) || 0) > 60000) load(); }
  }

  btn.addEventListener('click', () => setOpen(panel.hidden));
  panel.querySelector('#xb-close').addEventListener('click', () => setOpen(false));
  panel.querySelector('#xb-tabs').addEventListener('click', (e) => {
    const t = e.target.closest('.xb-tab');
    if (!t) return;
    current = t.dataset.topic;
    body.scrollTop = 0;
    render();
  });
  body.addEventListener('click', (e) => {
    const m = e.target.closest('.xb-more');
    if (!m) return;
    const art = m.closest('.xb-story');
    const open = art.classList.toggle('open');
    m.textContent = open ? 'Show less' : 'Read more';
    m.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !panel.hidden) { e.stopImmediatePropagation(); setOpen(false); }
  }, true);

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(async () => { if (!document.hidden) await load(); schedule(); }, REFRESH_MS);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && feed && Date.now() - (Date.parse(feed.fetched_at) || 0) > REFRESH_MS) load(); });

  window.XB_LIVE_NEWS = { reload: load, state: () => ({ mode: feed?.mode, fetched_at: feed?.fetched_at, newCount: newIds.size, counts: feed ? Object.fromEntries(feed.topics.map((t) => [t.key, t.stories.length])) : null }) };
  render();
  load();
  schedule();
})();
