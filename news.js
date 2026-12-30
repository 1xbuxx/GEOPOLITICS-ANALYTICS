// Signal chain: current headlines from the news wire, each with its source and data state.
(() => {
  'use strict';
  const bridge = window.OSINT_MAP_BRIDGE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');
  const badge = (s) => window.OSINT_STATE_BADGE(s);
  const hhmm = (iso) => (iso ? `${iso.slice(5, 16).replace('T', ' ')}Z` : '—');
  let data = null;
  let focus = null;
  let seenKeys = null;
  const normKey = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 72);
  // One story, one row: identical headlines from several outlets merge into a single
  // signal (newest first) with the other outlets named, instead of repeating down the chain.
  function dedupe(items) {
    const by = new Map();
    for (const i of [...items].sort((a, b) => (b.pub_ts || Date.parse(b.pub_date) || 0) - (a.pub_ts || Date.parse(a.pub_date) || 0))) {
      const k = normKey(i.title);
      if (!k) continue;
      const prev = by.get(k);
      if (prev) { if (i.source_name && i.source_name !== prev.source_name && !prev.also.includes(i.source_name)) prev.also.push(i.source_name); }
      else by.set(k, { ...i, also: [] });
    }
    return [...by.values()];
  }
  const $ = (id) => document.getElementById(id);

  function render() {
    const feed = $('feed');
    if (!data) return;
    const q = $('signal-search').value.trim().toLowerCase();
    const region = $('filter-region').value;
    const src = $('filter-source').value;
    const items = dedupe(data.items).filter((i) => (region === 'all' || i.region === region) && (src === 'all' || i.source_name === src)
      && (!q || `${i.title} ${i.summary}`.toLowerCase().includes(q))
      && (focus !== 'nigeria' || /nigeria|abuja|lagos|borno|boko haram|iswap/i.test(`${i.title} ${i.summary}`)));
    // Items inherit the wire's state: a cached wire never shows live items.
    const stateOf = (i) => (data.data_state === 'live_feed' ? i.data_state : data.data_state);
    feed.innerHTML = (focus ? '<button type="button" class="mini-btn" id="btn-unfocus">Nigeria only ✕</button>' : '') + (items.length
      ? items.slice(0, 120).map((i) => `<div class="ev inf${seenKeys && !seenKeys.has(normKey(i.title)) ? ' bb-new' : ''}"><div class="ev-top"><span class="etag tt">${esc(i.source_name)}</span>${badge(stateOf(i))}${seenKeys && !seenKeys.has(normKey(i.title)) ? '<span class="bb-newtag">NEW</span>' : ''}<span class="ets">${esc(hhmm(i.pub_date))}</span></div>
          <div class="etxt"><a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a></div>${i.also.length ? `<div class="esrc"><span>also ${esc(i.also.join(', '))}</span></div>` : i.via ? `<div class="esrc"><span>via ${esc(i.via)}</span></div>` : ''}</div>`).join('')
      : '<div class="empty-state">No current headlines match.</div>');
    $('cc').textContent = `${items.length} / ${dedupe(data.items).length}`;
    if (seenKeys) items.forEach((i) => seenKeys.add(normKey(i.title))); else seenKeys = new Set(items.map((i) => normKey(i.title)));
    $('sc').textContent = items.length;
  }

  function chrome() {
    const feeds = data.feeds || [];
    const sel = $('filter-source');
    const keep = sel.value;
    sel.innerHTML = '<option value="all">All sources</option>' + feeds.filter((f) => f.count).map((f) => `<option>${esc(f.name)}</option>`).join('');
    sel.value = keep || 'all';
    $('news-sources').innerHTML = feeds.map((f) => `<span title="${esc(f.count)} items in the last 72 h${f.via ? ' via ' + esc(f.via) : ''}${f.error ? ' · ' + esc(f.error) : ''}">${esc(f.id)} ${badge(data.data_state === 'live_feed' ? f.data_state : data.data_state)}</span>`).join(' ');
    const at = data.updated_at || data.fetched_at;
    $('brand-sub').textContent = 'GLOBAL CONFLICT MONITOR';
    $('map-mode-label').innerHTML = `NEWS ${badge(data.data_state)} ${esc(hhmm(at))}`;
    $('box-news').innerHTML = `NEWS ${badge(data.data_state)}`;
    $('box-news').title = `updated ${at}`;
    const ticks = dedupe(data.items).slice(0, 14).map((i) => `<span class="ticker-item">${esc(i.title)} (${esc(i.source_name)}, ${esc(hhmm(i.pub_date))})</span>`).join('');
    $('ticker-track').innerHTML = `<div class="ticker-group">${ticks}</div><div class="ticker-group" aria-hidden="true">${ticks}</div>`;
    $('status-pills').innerHTML = `<div class="si"><span class="sl">SOURCES</span><span class="sv vg">${feeds.filter((f) => f.count).length} / ${feeds.length}</span></div>`;
  }

  async function load() {
    try {
      const r = await fetch('/api/live/news?limit=300');
      const d = await r.json();
      if (!r.ok || !d.items) throw new Error(d.error || `HTTP ${r.status}`);
      data = d;
    } catch {
      if (!data) {
        $('feed').innerHTML = `<div class="empty-state">News wire unavailable ${badge('stale_gap')}. Start node server/index.js.</div>`;
        $('box-news').innerHTML = `NEWS ${badge('stale_gap')}`;
        return;
      }
      data = { ...data, data_state: 'cached_last_known' };
    }
    chrome();
    render();
  }

  async function boxStates() {
    for (const [id, label, url] of [['box-events', 'EVENTS', '/api/live/globe'], ['box-choke', 'CHOKEPOINTS', '/api/layers/chokepoints']]) {
      try {
        const d = await (await fetch(url)).json();
        $(id).innerHTML = `${label} ${badge(d.data_state)}`;
        const at = d.fetched_at || d.updated_at || d.last_observed_at;
        $(id).title = at ? `updated ${at}` : d.note || 'never updated';
      } catch {
        $(id).innerHTML = `${label} ${badge('stale_gap')}`;
      }
    }
    window.dispatchEvent(new Event('hud:boxes'));
  }

  ['signal-search', 'filter-region', 'filter-source'].forEach((id) => $(id).addEventListener('input', render));
  $('btn-reset-filters').addEventListener('click', () => { focus = null; $('filter-source').value = 'all'; setTimeout(render, 0); });
  $('feed').addEventListener('click', (e) => { if (e.target.id === 'btn-unfocus') { focus = null; render(); } });
  document.addEventListener('hud:filters', render);
  document.addEventListener('hud:focus', (e) => { focus = e.detail; document.getElementById('root').classList.remove('left-collapsed'); bridge.getMap()?.resize(); render(); });
  document.addEventListener('hud:meta', () => data && chrome());
  load();
  boxStates();
  setInterval(load, 90000);
  setInterval(boxStates, 5 * 60000);
})();
