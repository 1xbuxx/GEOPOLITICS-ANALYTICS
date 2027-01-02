// Polish pass (Dec 2026): current conflicts with zone styling and briefs, trade routes, water levels,
// side-by-side layers panel, collapse controls, theatre news panel, satellite detail card.
(() => {
  'use strict';
  const bridge = window.OSINT_MAP_BRIDGE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');
  const badge = (s) => (window.OSINT_STATE_BADGE ? window.OSINT_STATE_BADGE(s) : esc(s));
  const FILE = location.protocol === 'file:';
  const DAY = 86400000;
  const fmt = (iso) => (iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + 'Z' : '—');
  const empty = { type: 'FeatureCollection', features: [] };
  const $ = (id) => document.getElementById(id);

  // ---------- Bundled data (script tags work under file:// and http) ----------
  const loaded = {};
  function data(key) {
    window.OSINT_POLISH_DATA = window.OSINT_POLISH_DATA || {};
    if (window.OSINT_POLISH_DATA[key]) return Promise.resolve(window.OSINT_POLISH_DATA[key]);
    if (!loaded[key]) {
      loaded[key] = new Promise((resolve) => {
        const s = document.createElement('script');
        s.src = 'runtime_data/polish/' + key + '.js';
        s.onload = () => resolve(window.OSINT_POLISH_DATA[key] || null);
        s.onerror = () => resolve(null);
        document.head.appendChild(s);
      });
    }
    return loaded[key];
  }

  // ======================================================================
  // Layers list changes
  // ======================================================================
  const rowHtml = (attr, id, icon, label) => '<button class="lr" type="button" ' + attr + '="' + id + '"><span class="lc"></span><span class="li">' + icon + '</span><span class="ll">' + label + '</span><span class="lmeta" id="meta-p-' + id + '"></span></button>';

  function editLayersList() {
    // Remove the US Middle East bases entry (the worldwide military bases layer stays).
    document.querySelector('[data-layer="bm"]')?.remove();
    // No separate Nigeria-only spot: remove the Nigeria focus button and the old Nigeria-only zones row.
    // Nigeria's conflicts stay on the map as ordinary zones in Conflicts · current (data is kept).
    const ngBtn = document.getElementById('btn-nigeria');
    const focusHead = ngBtn?.previousElementSibling;
    ngBtn?.remove();
    if (focusHead?.classList.contains('lsec') && focusHead.textContent.trim() === 'Focus' && focusHead.nextElementSibling?.classList.contains('lsec')) focusHead.remove();
    document.querySelector('[data-layer="ng"]')?.remove();
    // The old 11 Dec snapshot "Conflicts" entry becomes the current conflicts layer.
    const old = document.querySelector('[data-layer="ev"]');
    if (old) old.outerHTML = rowHtml('data-polish', 'conflicts', '⚔️', 'Conflicts · current').replace('class="lc"', L.conflicts.on ? 'class="lc on"' : 'class="lc"');
    // Trade routes and water levels replace the disabled "NOT ADDED" rows.
    document.querySelectorAll('.lr[disabled]').forEach((b) => {
      const label = b.querySelector('.ll')?.textContent.trim();
      if (label === 'Trade routes') b.outerHTML = rowHtml('data-polish', 'trade', '🛳️', 'Trade routes (shipping lanes)');
      if (label === 'Water levels') b.outerHTML = rowHtml('data-polish', 'water', '💧', 'Water levels (river & lake gauges)');
    });
    // Warships (public sources). Added next to the Baltic ship-traffic layer, which stays.
    const shipsRow = document.querySelector('[data-geo="ships"]');
    if (shipsRow && !document.querySelector('[data-polish="warships"]')) {
      shipsRow.insertAdjacentHTML('afterend', rowHtml('data-polish', 'warships', '⚓', 'Warships (public sources)') + '<div class="lmeta" id="meta-p-warships" style="display:none"></div>');
    }
  }

  // Two columns side by side inside the layers panel.
  function splitLayersPanel() {
    const body = document.querySelector('#lp .fp-body');
    if (!body || body.querySelector('.lp-cols')) return;
    const kids = [...body.children];
    const sections = [];
    let cur = null;
    for (const k of kids) {
      if (k.classList.contains('lsec') || !cur) { cur = { head: k.classList.contains('lsec') ? k : null, items: k.classList.contains('lsec') ? [] : [k] }; sections.push(cur); }
      else cur.items.push(k);
    }
    const weight = (s) => s.items.reduce((n, el) => n + (el.children.length && el.id ? el.children.length : 1), 0) + 1;
    const total = sections.reduce((n, s) => n + weight(s), 0);
    const cols = [document.createElement('div'), document.createElement('div')];
    cols.forEach((c) => { c.className = 'lp-col'; });
    let acc = 0;
    for (const s of sections) {
      const target = acc < total / 2 ? cols[0] : cols[1];
      if (s.head) target.appendChild(s.head);
      s.items.forEach((el) => target.appendChild(el));
      acc += weight(s);
    }
    // Desktop: the two columns become two side panels, one on the left and one on the right.
    body.appendChild(cols[0]);
    cols[0].classList.add('lp-col-left');
    const lp = $('lp');
    let right = $('lp-right');
    if (!right) {
      right = document.createElement('section');
      right.id = 'lp-right';
      right.className = 'float-panel lp-side';
      right.setAttribute('aria-label', 'Layers, second panel');
      right.innerHTML = '<div class="fp-head"><span class="fp-title">⬡ LAYERS · MORE</span></div><div class="fp-body"></div>';
      lp.parentNode.appendChild(right);
    }
    cols[1].classList.add('lp-col-right');
    const placeCols = () => {
      const phone = window.innerWidth <= 820;
      if (phone) { if (cols[1].parentNode !== body) body.appendChild(cols[1]); }
      else if (cols[1].parentNode !== right.querySelector('.fp-body')) right.querySelector('.fp-body').appendChild(cols[1]);
    };
    placeCols();
    window.addEventListener('resize', placeCols);
    // Layer clicks inside the right panel use the same handlers as the left panel.
  }

  // ======================================================================
  // Collapse / push-aside controls
  // ======================================================================
  function panelControls() {
    const lp = $('lp');
    const head = lp.querySelector('.fp-head');
    const caret = head.querySelector('.fp-caret');
    if (caret) caret.remove();
    const tools = document.createElement('span');
    tools.className = 'fp-tools';
    tools.innerHTML = '<button type="button" class="fp-btn" id="lp-collapse" title="Collapse layers list">▾</button><button type="button" class="fp-btn" id="lp-hide" title="Push layers aside">⟨</button>';
    head.appendChild(tools);
    $('lp-collapse').addEventListener('click', (e) => {
      e.stopPropagation();
      lp.classList.toggle('collapsed');
      $('lp-collapse').textContent = lp.classList.contains('collapsed') ? '▸' : '▾';
    });
    const reopen = document.createElement('button');
    reopen.type = 'button';
    reopen.className = 'tbox lp-reopen';
    reopen.id = 'lp-reopen';
    reopen.textContent = '⟩ ⬡ LAYERS';
    reopen.title = 'Bring the layers panel back';
    reopen.hidden = true;
    $('ctr').appendChild(reopen);
    const setHidden = (hide) => {
      lp.hidden = hide;
      reopen.hidden = !hide;
      $('box-layers')?.classList.toggle('on', !hide);
    };
    $('lp-hide').addEventListener('click', (e) => { e.stopPropagation(); setHidden(true); });
    reopen.addEventListener('click', () => setHidden(false));
    // The top-bar LAYERS button shows/hides the panel; keep the reopen tab in sync.
    $('box-layers')?.addEventListener('click', () => setTimeout(() => { reopen.hidden = !lp.hidden; }, 0));
    setTimeout(() => { reopen.hidden = !lp.hidden; }, 500);

    // Signal chain (left column) gets its own push-aside button.
    const actions = document.querySelector('#left .ph-actions');
    if (actions && !$('left-hide')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'fp-btn';
      b.id = 'left-hide';
      b.title = 'Push the signal chain aside ([)';
      b.textContent = '⟨';
      actions.appendChild(b);
      b.addEventListener('click', () => $('toggle-left').click());
    }
  }

  // ======================================================================
  // Theatre panel: current theatre news (replaces the clock-only list)
  // ======================================================================
  const THEATRES = [
    ['all', 'All theatres', null],
    ['mideast', 'Middle East', 'mideast'],
    ['ukraine', 'Ukraine / Russia', 'ukraine'],
    ['africa', 'Africa', 'africa'],
    ['asia', 'Asia-Pacific', 'asia'],
    ['americas', 'Americas', 'americas'],
  ];
  let theatre = 'all';
  let newsData = null;

  function buildTheatrePanel() {
    const tz = $('tz');
    if (!tz) return;
    tz.setAttribute('aria-label', 'Global theatres');
    tz.querySelector('.fp-title').textContent = '◈ GLOBAL THEATRES';
    // Obvious push-aside control: slides the Global theatres panel off to the right.
    const tzClose = $('tz-close');
    if (tzClose && !$('tz-push')) {
      tzClose.id = 'tz-close-x';
      tzClose.hidden = true;
      const push = document.createElement('button');
      push.type = 'button';
      push.id = 'tz-close';
      push.className = 'tz-push';
      push.title = 'Push Global theatres aside';
      push.setAttribute('aria-label', 'Push Global theatres aside');
      push.innerHTML = 'PUSH ›';
      tzClose.parentNode.appendChild(push);
      push.addEventListener('click', (e) => { e.stopPropagation(); tzClose.click(); });
    }
    const opener = $('tz-open');
    if (opener) {
      opener.textContent = '‹ GLOBAL THEATRES';
      opener.title = 'Bring Global theatres back';
      opener.classList.add('tz-restore');
    }
    const body = $('tz-list');
    body.innerHTML = '<div class="th-tabs">' + THEATRES.map(([id, label]) => '<button type="button" class="th-tab' + (id === theatre ? ' on' : '') + '" data-theatre="' + id + '">' + label + '</button>').join('') + '</div>'
      + '<div class="th-meta"><span id="th-state">Loading…</span><span id="th-count"></span></div><div id="th-list"></div>'
      + '<details class="th-clockwrap"><summary style="font:600 9px var(--mono);letter-spacing:.12em;color:var(--dim);cursor:pointer;margin-top:6px">THEATRE CLOCKS</summary><div class="th-clocks" id="th-clocks"></div></details>';
    // Move the clock rows (rendered by app.js into tz-list before this ran) into the clocks block.
    body.querySelectorAll(':scope > .tzr').forEach((r) => $('th-clocks').appendChild(r));
    body.addEventListener('click', (e) => {
      const t = e.target.closest('[data-theatre]');
      if (!t) return;
      theatre = t.dataset.theatre;
      body.querySelectorAll('.th-tab').forEach((b) => b.classList.toggle('on', b === t));
      renderTheatres();
    });
  }

  function renderTheatres() {
    const list = $('th-list');
    if (!list) return;
    if (!newsData) {
      $('th-state').innerHTML = 'News wire unavailable ' + badge('stale_gap');
      list.innerHTML = '<div class="empty-state">No theatre headlines loaded.</div>';
      return;
    }
    const region = THEATRES.find((t) => t[0] === theatre)?.[2];
    const items = newsData.items.filter((i) => !region || i.region === region).slice(0, 25);
    const at = newsData.updated_at || newsData.fetched_at;
    $('th-state').innerHTML = 'News wire ' + badge(newsData.data_state) + ' · ' + esc(fmt(at));
    $('th-count').textContent = items.length + ' headlines';
    list.innerHTML = items.length ? items.map((i) => '<div class="th-item"><a href="' + esc(safeUrl(i.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(i.title) + '</a>'
      + '<div class="th-src"><span>' + esc(i.source_name) + '</span>' + badge(newsData.data_state === 'live_feed' ? i.data_state : newsData.data_state) + '<span>' + esc(fmt(i.pub_date)) + '</span></div></div>').join('')
      : '<div class="empty-state">No current headlines for this theatre.</div>';
  }

  async function loadTheatres() {
    try {
      const r = await fetch('/api/live/news?limit=300');
      const d = await r.json();
      if (!r.ok || !d.items) throw new Error('bad news response');
      newsData = d;
    } catch {
      if (newsData) newsData = { ...newsData, data_state: 'cached_last_known' };
    }
    renderTheatres();
  }

  // Left "live wire": when GDELT does not answer, show the saved/current news wire for the chosen theatre instead of an empty panel.
  function wireFallback() {
    const status = $('wire-status');
    if (!status || !newsData) return;
    if (!/STALE|INIT|FETCH/.test(status.textContent)) return;
    const region = $('wire-region')?.value || 'all';
    const items = newsData.items.filter((i) => region === 'all' || i.region === region).slice(0, 20);
    if (!items.length) return;
    status.textContent = newsData.data_state === 'live_feed' ? 'NEWS' : 'CACHED';
    status.className = 'ph-b ' + (newsData.data_state === 'live_feed' ? 'live' : 'warn');
    $('nc').textContent = items.length;
    $('wire-source').textContent = 'GDELT not answering · showing news wire';
    $('wire-updated').textContent = fmt(newsData.updated_at || newsData.fetched_at);
    $('wire').innerHTML = items.map((i) => '<div class="ni"><div class="ni-top"><span class="etag tt">' + esc(i.source_name) + '</span>' + badge(newsData.data_state === 'live_feed' ? i.data_state : newsData.data_state) + '<span class="ets">' + esc(fmt(i.pub_date)) + '</span></div><div class="ntxt"><a href="' + esc(safeUrl(i.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(i.title) + '</a></div></div>').join('');
  }

  // ======================================================================
  // Conflicts, trade routes, water levels
  // ======================================================================
  const L = {
    conflicts: { on: true, data: null, state: null },
    trade: { on: false, data: null, state: null },
    warships: { on: false, features: null },
    water: { on: false, data: null, state: null },
  };
  let briefs = null;
  let countries = null;
  let newsEvents = null;

  function setMeta(id, count, state, title) {
    const el = $('meta-p-' + id);
    if (!el) return;
    el.innerHTML = (count != null ? '<b>' + count + '</b> ' : '') + (state ? badge(state) : '');
    const row = el.closest('.lr');
    if (row && title) row.title = title;
  }

  // ---- GDELT daily events: live refresh in the browser (CORS allowed) ----
  async function unzipFirst(buf) {
    const dv = new DataView(buf);
    if (dv.getUint32(0, true) !== 0x04034b50) throw new Error('not a zip');
    const method = dv.getUint16(8, true);
    const size = dv.getUint32(18, true);
    const start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
    const comp = new Uint8Array(buf, start, size);
    if (method === 0) return new TextDecoder().decode(comp);
    const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream).text();
  }
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  async function fetchDay(day) {
    const r = await fetch('https://data.gdeltproject.org/events/' + day + '.export.CSV.zip', { cache: 'no-store', signal: AbortSignal.timeout(60000) });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return unzipFirst(await r.arrayBuffer());
  }

  const THEATRE_CC = new Set('UP,RS,IS,GZ,WE,LE,SY,IZ,IR,YM,SU,OD,NI,ML,UV,NG,CD,CG,BM,AF,PK,SO,LY,ET,HA,MX,CO,MZ,CT,BC,CM,RP,KE,AM,AJ,GG,ER'.split(','));
  const CAMEO = { 180: 'Use unconventional violence', 181: 'Abduct, hijack or take hostage', 182: 'Physically assault', 183: 'Conduct suicide, car or other non-military bombing', 186: 'Assassinate', 190: 'Use conventional military force', 191: 'Impose blockade, restrict movement', 192: 'Occupy territory', 193: 'Fight with small arms and light weapons', 194: 'Fight with artillery and tanks', 195: 'Employ aerial weapons', 196: 'Violate ceasefire', 200: 'Use unconventional mass violence', 201: 'Engage in mass expulsion', 202: 'Engage in mass killings', 203: 'Engage in ethnic cleansing' };
  const clean = (s) => String(s || '').replace(/[\u0080-\u009f]/g, "'").replace(/NariñO/g, 'Nariño');
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
  function inRing(x, y, ring) { let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i]; const [xj, yj] = ring[j]; if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside; } return inside; }
  function countryAt(lon, lat) {
    if (!countries) return null;
    for (const c of countries) for (const poly of c.p) if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return c.n;
    return null;
  }

  function aggregate(texts) {
    const cells = new Map();
    for (const text of texts) for (const l of text.split('\n')) {
      if (!l) continue;
      const r = l.split('\t');
      if (r.length < 58 || !['19', '20'].includes(r[28])) continue;
      if (!THEATRE_CC.has(r[51]) || !r[53] || r[49] === '1' || r[49] === '2') continue;
      if (![r[12], r[22]].some((x) => /MIL|REB|INS|SEP|GOV/.test(x))) continue;
      const lat = +r[53]; const lon = +r[54];
      const k = (Math.round(lat * 2) / 2).toFixed(1) + ',' + (Math.round(lon * 2) / 2).toFixed(1);
      const e = cells.get(k) || { n: 0, arts: 0, src: new Map(), names: {}, actors: {}, codes: {}, lat: 0, lon: 0, days: new Set() };
      e.n++; e.arts += +r[33] || 0; e.lat += lat; e.lon += lon;
      let host = ''; try { host = new URL(r[57]).hostname.replace(/^www\./, ''); } catch { /* no url */ }
      if (host && !e.src.has(host)) e.src.set(host, r[57]);
      e.names[r[50]] = (e.names[r[50]] || 0) + 1;
      for (const a of [r[6], r[16]]) if (a) e.actors[a] = (e.actors[a] || 0) + 1;
      e.codes[r[26]] = (e.codes[r[26]] || 0) + 1;
      e.days.add(r[56]);
      cells.set(k, e);
    }
    const zones = [...cells.values()].filter((e) => e.src.size >= 2).map((e) => ({
      lon: +(e.lon / e.n).toFixed(3), lat: +(e.lat / e.n).toFixed(3), name: clean(top(e.names, 1)[0]), events: e.n, articles: e.arts, sources: e.src.size,
      days: [...e.days].sort(), actors: top(e.actors, 4).map(clean), actions: top(e.codes, 3).map((c) => CAMEO[c] || 'CAMEO ' + c),
      links: [...e.src].slice(0, 3).map(([h, u]) => ({ host: h, url: u })),
    })).sort((a, b) => b.articles - a.articles);
    const sorted = zones.map((z) => z.articles).sort((a, b) => b - a);
    const hi = sorted[Math.floor(sorted.length * 0.15)] || 1;
    const mid = sorted[Math.floor(sorted.length * 0.5)] || 1;
    zones.forEach((z) => { z.intensity = z.articles >= hi ? 'high' : z.articles >= mid ? 'medium' : 'low'; z.country = countryAt(z.lon, z.lat); });
    return zones;
  }

  let liveConflictsDue = false;


  // Accuracy review (23 Dec 2026): zones whose own source links are accidents, political stories, protests,
  // trials, historical pieces or unrelated reports, or that sit on a capital/region only because a
  // country-level report was geocoded there. Reviewed one by one against their linked headlines.
  const FALSE_ZONES = [
    ['Lagos State, Lagos, Nigeria', 'Lagos gas-station explosion (accident), not a conflict'],
    ['Lagos, Lagos, Nigeria', 'Lagos gas-station explosion (accident), not a conflict'],
    ['Abuja, Abuja Federal Capital Territory, Nigeria', 'political and environment stories'],
    ['Federal Capital Territory, Abuja Federal Capital Territory, Nigeria', 'political story (Bloomberg forecast / Tinubu-Atiku)'],
    ['Yobe State, Yobe, Nigeria', 'sources are about Plateau killings, displacement figures and border closure'],
    ['Islamabad, Islamabad, Pakistan', 'capital used for reports about the Kasur border firing'],
    ['Moscow, Moskva, Russia', 'capital used for country-level war reports; fighting not in Moscow'],
    ['Tehran, Tehran, Iran', 'capital used for country-level war analysis; no reported attack in Tehran'],
    ['Beirut, Beyrouth, Lebanon', 'reports of a political rally in support of Hezbollah'],
    ['Tripoli, Tarabulus, Libya', 'arms-sale analysis and political handover, no fighting reported'],
    ['Kabul, Kabol, Afghanistan', 'sources are the Reko Diq attack in Pakistan and forced evictions'],
    ['Volgograd, Volgogradskaya Oblast\', Russia', 'fire at a military hospital, an accident'],
    ['Minab, Sistan va Baluchestan, Iran', 'stories about a US service member\'s suicide and objectors'],
    ['Davao, Davao City, Philippines', 'ICC trial coverage, no current fighting'],
    ['Bahawalpur, Punjab, Pakistan', 'attack happened in Iran\'s Sistan-Baluchistan, not Bahawalpur'],
    ['Bryansk, Bryanskaya Oblast\', Russia', 'reports about drone attacks on ships in the Black Sea'],
    ['Lahore, Punjab, Pakistan', '1971 history article and an education notice'],
    ['Iravan, Yerevan*, Armenia', 'unrelated articles (Mahabharata, Myanmar ruling)'],
    ['Kassala, Kassala, Sudan', 'gold-mine collapse, an accident'],
    ['Galil, Ha?afon, Israel', 'anti-government protest and peacekeeper funeral'],
    ['Hebron, Israel (general), Israel', 'links include a devotional page; no fighting reported'],
    ['Tinubu, Lagos, Nigeria', 'Lagos gas-station explosion (accident); name used by the live refresh for the Lagos zone'],
    ['Yerevan, Yerevan*, Armenia', 'unrelated articles (Mahabharata, Myanmar ruling)'],
    ["Iravan, Yerevan*, Armenia", 'unrelated articles (Mahabharata, Myanmar ruling)'],
    ['Golan Heights, Syria (general), Syria', 'protest in Kathmandu about peacekeepers'],
  ];
  const FALSE_NAMES = new Set(FALSE_ZONES.map(([n]) => n));
  function filterZones(zones) {
    const dropped = (zones || []).filter((z) => FALSE_NAMES.has(z.name));
    window.OSINT_CONFLICT_DROPPED = dropped.map((z) => z.name);
    return (zones || []).filter((z) => !FALSE_NAMES.has(z.name));
  }

  async function loadConflicts() {
    const saved = await data('layer_conflicts');
    briefs = briefs || await data('conflict_briefs');
    // Saved zones already carry their country, so the 1.4 MB country outlines are only needed
    // when a live refresh re-computes zones. Keeps startup lighter, especially on phones.
    let result = null;
    if (saved) {
      const age = Date.now() - Date.parse(saved.dataset_date + 'T23:59:59Z');
      result = { zones: filterZones(saved.zones), state: age > 7 * DAY ? 'stale_gap' : 'cached_last_known', dataset_date: saved.dataset_date, window: saved.window, source: saved.source, fetched_at: saved.fetched_at };
    }
    // Show the saved zones now; the live GDELT refresh runs afterwards and replaces them.
    if (result) {
      L.conflicts.data = result;
      L.conflicts.state = result.state;
      setMeta('conflicts', result.zones.length, result.state, 'GDELT coded conflict events, ' + (result.window || 'no data'));
      drawConflicts();
    }
    if (result && !liveConflictsDue) {
      liveConflictsDue = true;
      await new Promise((resolve) => setTimeout(resolve, 6000));
    }
    try {
      const days = [];
      for (let back = 1; back <= 6 && days.length < 3; back++) {
        const day = ymd(new Date(Date.now() - back * DAY));
        const text = await fetchDay(day);
        if (text) days.push({ day, text });
      }
      if (days.length) {
        countries = countries || await data('countries');
        const zones = aggregate(days.map((d) => d.text));
        if (zones.length) {
          const ds = days.map((d) => d.day).sort();
          const iso = (d) => d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6, 8);
          result = { zones: filterZones(zones), state: 'live_feed', dataset_date: iso(ds[ds.length - 1]), window: iso(ds[0]) + ' to ' + iso(ds[ds.length - 1]), source: 'GDELT daily event files (data.gdeltproject.org)', fetched_at: new Date().toISOString() };
        }
      }
    } catch { /* keep the saved copy */ }
    // Static hosting: GDELT files do not allow browser requests, so use the zones the scheduler built
    // from the GDELT 2.0 event files, when they are newer than the saved copy.
    try {
      const br = await fetch('runtime_data/scheduled/bundle.json', { cache: 'no-store', signal: AbortSignal.timeout(30000) });
      const bundle = br.ok ? await br.json() : null;
      const sc = bundle && bundle.conflicts;
      if (sc && Array.isArray(sc.zones) && sc.zones.length && (!result || !result.dataset_date || sc.dataset_date >= result.dataset_date) && !(result && result.state === 'live_feed' && result.dataset_date > sc.dataset_date)) {
        countries = countries || await data('countries');
        const zones = filterZones(sc.zones).map((z) => (z.country ? z : { ...z, country: countryAt(z.lon, z.lat) }));
        result = { zones, state: sc.data_state || 'cached_last_known', dataset_date: sc.dataset_date, window: sc.window, source: sc.source, fetched_at: sc.fetched_at, scheduled: true, files_pending: sc.files_pending };
      }
    } catch { /* no scheduled copy */ }
    if (!result) result = { zones: [], state: 'stale_gap', source: 'GDELT', dataset_date: null };
    L.conflicts.data = result;
    L.conflicts.state = result.state;
    setMeta('conflicts', result.zones.length, result.state, 'GDELT coded conflict events, ' + (result.window || 'no data') + '\nLatest data day: ' + (result.dataset_date || '—') + '\n' + (result.scheduled ? 'Updated by the scheduled refresh from GDELT at ' + fmt(result.fetched_at) + (result.files_pending ? ' · still collecting older files: ' + result.files_pending : '') : result.state === 'cached_last_known' ? 'Saved copy (live refresh unavailable)' : result.state === 'live_feed' ? 'Refreshed from GDELT' : ''));
    drawConflicts();
  }

  function circlePoly(lon, lat, km, n = 64) {
    const pts = [];
    const dLat = km / 110.574;
    const dLon = km / (111.32 * Math.max(0.15, Math.cos(lat * Math.PI / 180)));
    for (let i = 0; i <= n; i++) { const a = (i / n) * 2 * Math.PI; pts.push([lon + dLon * Math.cos(a), lat + dLat * Math.sin(a)]); }
    return pts;
  }

  const INT_COLOR = ['match', ['get', 'intensity'], 'high', '#ff073a', 'medium', '#ff5a36', '#ff9f43'];

  // Localized conflict area around a reported place: an irregular outline (not a plain circle and
  // not a whole country), sized by intensity. Deterministic from the position so it does not jump.
  function zoneShape(lon, lat, km, seed) {
    const pts = [];
    const n = 36;
    const dLat = km / 110.574;
    const dLon = km / (111.32 * Math.max(0.15, Math.cos(lat * Math.PI / 180)));
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * 2 * Math.PI;
      const k = 0.82 + 0.13 * Math.sin(3 * a + seed) + 0.07 * Math.sin(5 * a + seed * 2.3) + 0.04 * Math.cos(7 * a + seed * 0.7);
      pts.push([+(lon + dLon * k * Math.cos(a)).toFixed(3), +(lat + dLat * k * Math.sin(a)).toFixed(3)]);
    }
    return pts;
  }

  function conflictGeo() {
    const d = L.conflicts.data;
    if (!d) return { zones: empty, areas: empty, cores: empty, labels: empty };
    const areas = [];
    const cores = [];
    const zones = [];
    const labels = [];
    d.zones.forEach((z, i) => {
      const km = z.intensity === 'high' ? 150 : z.intensity === 'medium' ? 105 : 70;
      const props = { idx: i, intensity: z.intensity, name: z.name.split(',')[0], kind: 'zone' };
      const seed = (Math.abs(z.lon) * 1.7 + Math.abs(z.lat) * 2.9) % 6.28;
      areas.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [zoneShape(z.lon, z.lat, km, seed)] } });
      cores.push({ type: 'Feature', properties: props, geometry: { type: 'Polygon', coordinates: [zoneShape(z.lon, z.lat, km * 0.48, seed + 1.3)] } });
      zones.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [z.lon, z.lat] } });
      if (i < 22) labels.push({ type: 'Feature', properties: props, geometry: { type: 'Point', coordinates: [z.lon, z.lat] } });
    });
    const fc = (features) => ({ type: 'FeatureCollection', features });
    return { zones: fc(zones), areas: fc(areas), cores: fc(cores), labels: fc(labels) };
  }

  function upsert(map, id, data, add) {
    if (map.getSource(id)) { map.getSource(id).setData(data); return; }
    map.addSource(id, { type: 'geojson', data });
    add();
  }

  function drawConflicts() {
    const map = bridge.getMap();
    if (!map || !map.isStyleLoaded()) return;
    const g = L.conflicts.on ? conflictGeo() : { zones: empty, areas: empty, cores: empty, labels: empty };
    try {
      // Outer conflict area: light wash, stronger for higher intensity, with a clear outline.
      upsert(map, 'pz-areas', g.areas, () => {
        map.addLayer({ id: 'pz-areas-fill', type: 'fill', source: 'pz-areas', paint: { 'fill-color': INT_COLOR, 'fill-opacity': ['match', ['get', 'intensity'], 'high', 0.2, 'medium', 0.14, 0.09] } });
        map.addLayer({ id: 'pz-areas-glow', type: 'line', source: 'pz-areas', paint: { 'line-color': INT_COLOR, 'line-width': ['match', ['get', 'intensity'], 'high', 6, 'medium', 4.5, 3], 'line-opacity': 0.18, 'line-blur': 3 } });
        map.addLayer({ id: 'pz-areas-line', type: 'line', source: 'pz-areas', paint: { 'line-color': INT_COLOR, 'line-width': ['match', ['get', 'intensity'], 'high', 2, 'medium', 1.5, 1.1], 'line-opacity': 0.95 } });
      });
      // Inner core: deeper colour where the reported fighting is concentrated.
      upsert(map, 'pz-cores', g.cores, () => {
        map.addLayer({ id: 'pz-cores-fill', type: 'fill', source: 'pz-cores', paint: { 'fill-color': INT_COLOR, 'fill-opacity': ['match', ['get', 'intensity'], 'high', 0.32, 'medium', 0.24, 0.16] } });
        map.addLayer({ id: 'pz-cores-line', type: 'line', source: 'pz-cores', paint: { 'line-color': INT_COLOR, 'line-width': 0.8, 'line-opacity': 0.55, 'line-dasharray': [2, 2] } });
      });
      upsert(map, 'pz-zones', g.zones, () => {
        map.addLayer({ id: 'pz-zones-dot', type: 'circle', source: 'pz-zones', paint: { 'circle-radius': ['match', ['get', 'intensity'], 'high', 2.6, 'medium', 2.2, 1.8], 'circle-color': '#fff4f4', 'circle-opacity': 0.9, 'circle-stroke-width': 1, 'circle-stroke-color': INT_COLOR } });
      });
      if (map.getLayer('pz-zones-halo')) map.removeLayer('pz-zones-halo');
      upsert(map, 'pz-labels', g.labels, () => {
        map.addLayer({ id: 'pz-labels', type: 'symbol', source: 'pz-labels', layout: { 'text-field': ['get', 'name'], 'text-size': 10.5, 'text-offset': [0, 1.1], 'text-anchor': 'top', 'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'], 'text-optional': true }, paint: { 'text-color': '#ffe3e6', 'text-halo-color': 'rgba(10,10,11,.9)', 'text-halo-width': 1.4 } });
      });
    } catch { /* style changing */ }
  }

  // ---- Trade routes ----
  async function loadTrade() {
    const saved = await data('layer_trade');
    if (!saved) { setMeta('trade', 0, 'stale_gap', 'Saved shipping-lane data missing'); return; }
    L.trade.data = saved;
    L.trade.state = 'cached_last_known';
    setMeta('trade', saved.features.length, 'cached_last_known', saved.source + '\n' + saved.note + '\nDataset: ' + saved.dataset_date + '\nBundled reference copy');
    drawTrade();
  }
  function drawTrade() {
    const map = bridge.getMap();
    if (!map || !map.isStyleLoaded()) return;
    const fc = L.trade.on && L.trade.data ? { type: 'FeatureCollection', features: L.trade.data.features } : empty;
    try {
      upsert(map, 'pz-trade', fc, () => {
        map.addLayer({ id: 'pz-trade-minor', type: 'line', source: 'pz-trade', filter: ['==', ['get', 'type'], 'Minor'], paint: { 'line-color': '#5eead4', 'line-width': 0.7, 'line-opacity': 0.45 } });
        map.addLayer({ id: 'pz-trade-middle', type: 'line', source: 'pz-trade', filter: ['==', ['get', 'type'], 'Middle'], paint: { 'line-color': '#2dd4bf', 'line-width': 1.1, 'line-opacity': 0.65 } });
        map.addLayer({ id: 'pz-trade', type: 'line', source: 'pz-trade', filter: ['==', ['get', 'type'], 'Major'], paint: { 'line-color': '#14b8a6', 'line-width': 2, 'line-opacity': 0.9 } });
      });
    } catch { /* style changing */ }
  }

  // ---- Water levels ----
  const KIND = { ST: 'River gauge', LK: 'Lake / reservoir gauge', ES: 'Estuary gauge' };
  function waterFeatures(readings, sites) {
    return readings.filter((r) => sites[r[0]]).map((r) => {
      const s = sites[r[0]];
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [r[1], r[2]] }, properties: { id: r[0], name: s[0], kind: KIND[s[1]] || 'Gauge', state: s[2], drainage: s[3], value: r[3], unit: r[5] || 'ft', time: r[4] } };
    });
  }
  function parseCsv(t) {
    const rows = []; let f = ''; let row = []; let q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(f); f = ''; }
      else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    const h = rows.shift();
    return rows.filter((r) => r.length === h.length).map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
  }
  async function loadWater() {
    const [saved, cat] = await Promise.all([data('layer_water'), data('water_sites')]);
    if (!saved || !cat) { setMeta('water', 0, 'stale_gap', 'Saved water-level data missing'); return; }
    let features = waterFeatures(saved.readings, cat.sites);
    let state = Date.now() - Date.parse(saved.dataset_date) > 3 * DAY ? 'stale_gap' : 'cached_last_known';
    let newest = saved.dataset_date;
    let fetched = saved.fetched_at;
    try {
      const r = await fetch('https://api.waterdata.usgs.gov/ogcapi/v0/collections/latest-continuous/items?f=csv&parameter_code=00065&limit=50000', { signal: AbortSignal.timeout(45000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const rows = parseCsv(await r.text());
      const latest = new Map();
      for (const x of rows) {
        if (!x.time || x.value === '' || x.value == null) continue;
        const t = Date.parse(x.time.replace(' ', 'T'));
        if (Date.now() - t > 12 * 3600000) continue;
        const id = x.monitoring_location_id.replace(/^USGS-/, '');
        if (!cat.sites[id]) continue;
        const prev = latest.get(id);
        if (!prev || t > prev.t) latest.set(id, { t, v: +x.value, u: x.unit_of_measure, lon: +(+x.x).toFixed(4), lat: +(+x.y).toFixed(4) });
      }
      if (latest.size > 50) {
        const readings = [...latest].map(([id, x]) => [id, x.lon, x.lat, x.v, new Date(x.t).toISOString().slice(0, 16) + 'Z', x.u]);
        features = waterFeatures(readings, cat.sites);
        newest = readings.map((x) => x[4]).sort().pop();
        state = 'live_feed';
        fetched = new Date().toISOString();
      }
    } catch { /* saved copy stays */ }
    L.water.data = { features, newest, fetched, note: saved.note, source: saved.source };
    L.water.state = state;
    setMeta('water', features.length, state, saved.source + '\n' + saved.note + '\nLatest reading: ' + newest + (state === 'live_feed' ? '\nRefreshed from USGS' : '\nSaved copy from ' + fmt(saved.fetched_at)));
    drawWater();
  }
  function drawWater() {
    const map = bridge.getMap();
    if (!map || !map.isStyleLoaded()) return;
    const fc = L.water.on && L.water.data ? { type: 'FeatureCollection', features: L.water.data.features } : empty;
    try {
      upsert(map, 'pz-water', fc, () => {
        map.addLayer({ id: 'pz-water', type: 'circle', source: 'pz-water', paint: { 'circle-radius': ['match', ['get', 'kind'], 'River gauge', 4.5, 3.8], 'circle-color': ['match', ['get', 'kind'], 'Lake / reservoir gauge', '#38bdf8', 'Estuary gauge', '#818cf8', '#0ea5e9'], 'circle-opacity': 0.85, 'circle-stroke-width': 1.2, 'circle-stroke-color': '#e0f2fe' } });
      });
    } catch { /* style changing */ }
  }

  function redrawAll() { drawConflicts(); drawTrade(); drawWater(); drawWarships(); }

  // ======================================================================
  // Conflict brief, hover tooltip and popups
  // ======================================================================
  let briefPopup = null;
  let hoverPopup = null;
  let pinnedIdx = null;

  function briefFor(z) {
    if (!briefs || !z.country) return null;
    let key = briefs.byCountry[z.country];
    if (z.country === 'Pakistan') {
      if (/balochistan|reko diq|nimr|chagai/i.test(z.name)) key = 'balochistan';
      else if (/khyber|kurram|waziristan|peshawar|bannu/i.test(z.name)) key = 'kpk';
    }
    return key ? briefs.conflicts[key] : null;
  }

  function nearbyHeadlines(z) {
    if (!newsEvents) return [];
    const out = [];
    for (const e of newsEvents.events || []) {
      const d = distKm(z.lon, z.lat, e.coords[0], e.coords[1]);
      if (d < 350) out.push({ e, d });
    }
    return out.sort((a, b) => a.d - b.d).slice(0, 3);
  }
  function distKm(lon1, lat1, lon2, lat2) {
    const R = 6371; const toR = Math.PI / 180;
    const dLat = (lat2 - lat1) * toR; const dLon = (lon2 - lon1) * toR;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * toR) * Math.cos(lat2 * toR) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(a));
  }

  function zoneSummaryHtml(z, compact) {
    const d = L.conflicts.data;
    const b = briefFor(z);
    const place = clean(z.name);
    const rows = [];
    rows.push(['Conflict', b ? esc(b.title) : 'Not confirmed (no verified conflict profile linked to this location)']);
    rows.push(['Started', b ? esc(b.started) : 'Not confirmed']);
    rows.push(['Deaths', b ? esc(b.deaths) : 'Not confirmed']);
    rows.push(['Parties', b ? esc(b.parties) : (z.actors.length ? 'Named in reports: ' + esc(z.actors.join(', ')) : 'Not confirmed')]);
    rows.push(['Background / roots', b && b.background ? esc(b.background) : 'Not confirmed']);
    if (!compact) rows.push(['Reported here', esc(z.events) + ' coded fight / violence events · ' + esc(z.articles) + ' articles · ' + esc(z.sources) + ' outlets<br><span style="color:var(--dim)">' + esc(z.actions.join('; ')) + '</span>']);
    else rows.push(['Reported here', esc(z.events) + ' coded events · ' + esc(z.sources) + ' outlets · ' + esc(z.actions[0] || '')]);
    const news = compact ? [] : nearbyHeadlines(z);
    return '<div class="cz"><div class="cz-kicker">Conflict zone · ' + esc(z.intensity) + ' intensity</div>'
      + '<div class="cz-title">' + esc(place.split(',')[0]) + '</div>'
      + '<div class="cz-sub">' + esc(z.country || 'country not matched') + ' · ' + esc(place) + '</div>'
      + '<dl class="cz-grid">' + rows.map(([k, v]) => '<dt>' + k + '</dt><dd>' + v + '</dd>').join('') + '</dl>'
      + (news.length ? '<div class="cz-foot" style="border:none;padding-top:4px;margin-top:6px">Recent headlines nearby ' + badge(newsEvents.data_state) + '<ul class="cz-recent">' + news.map(({ e }) => '<li>' + e.headlines.slice(0, 1).map((h) => '<a href="' + esc(safeUrl(h.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(h.title) + '</a> <span style="color:var(--dim)">' + esc(h.source) + '</span>').join('') + '</li>').join('') + '</ul></div>' : '')
      + '<div class="cz-foot">Events: GDELT, data days ' + esc(d.window || '—') + ' ' + badge(d.state) + (z.links?.length && !compact ? '<br>Outlets: ' + z.links.map((l) => '<a href="' + esc(safeUrl(l.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(l.host) + '</a>').join(', ') : '')
      + (b && b.page ? '<br>Background: <a href="https://en.wikipedia.org/wiki/' + esc(b.page) + '" target="_blank" rel="noopener noreferrer">Wikipedia: ' + esc(b.title) + '</a> (revision ' + esc(b.rev) + ')' : '')
      + '<br>Automated news coding; location is where reports place the events.</div></div>';
  }

  function conflictAt(point) {
    const map = bridge.getMap();
    if (!L.conflicts.on) return null;
    const ids = ['pz-zones-dot', 'pz-labels', 'pz-cores-fill', 'pz-areas-fill'].filter((id) => map.getLayer(id));
    if (!ids.length) return null;
    const box = [[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]];
    const fs = map.queryRenderedFeatures(box, { layers: ids });
    if (!fs.length) return null;
    const zones = L.conflicts.data.zones;
    const withIdx = fs.find((f) => f.properties.idx != null);
    if (withIdx) return { zone: zones[+withIdx.properties.idx], country: null };
    const country = fs[0].properties.country;
    const inCountry = zones.map((z, i) => ({ z, i })).filter((x) => x.z.country === country).sort((a, b) => b.z.articles - a.z.articles)[0];
    return inCountry ? { zone: inCountry.z, country } : null;
  }

  function openBrief(zone) {
    const map = bridge.getMap();
    hoverPopup?.remove();
    briefPopup?.remove();
    briefPopup = new mapboxgl.Popup({ closeButton: true, maxWidth: '360px', className: 'cz-popup' }).setLngLat([zone.lon, zone.lat]).setHTML(zoneSummaryHtml(zone, false)).addTo(map);
    pinnedIdx = zone;
  }

  function bindMap() {
    const map = bridge.getMap();
    if (!map) return;
    map.on('style.load', () => { redrawAll(); nuclearIcons(); });
    map.on('mousemove', (e) => {
      if (window.OSINT_SPACE?.hoverSat && window.OSINT_SPACE.hoverSat(e.point)) { hoverPopup?.remove(); map.getCanvas().style.cursor = 'pointer'; return; }
      window.OSINT_SPACE?.hoverSatEnd?.();
      const hit = conflictAt(e.point);
      if (!hit) { if (hoverPopup) { hoverPopup.remove(); hoverPopup = null; } return; }
      map.getCanvas().style.cursor = 'pointer';
      if (briefPopup?.isOpen() && pinnedIdx === hit.zone) return;
      if (!hoverPopup) hoverPopup = new mapboxgl.Popup({ closeButton: false, closeOnClick: false, maxWidth: '320px', className: 'cz-tip', offset: 12 });
      hoverPopup.setLngLat(e.lngLat).setHTML(zoneSummaryHtml(hit.zone, true)).addTo(map);
    });
    map.on('mouseout', () => { hoverPopup?.remove(); hoverPopup = null; });
    // Capture phase so a click on a conflict zone opens its brief before the generic "solar time" popup.
    // A drag that ends over a conflict area is not a click, so it must not open a brief.
    let downAt = null;
    let dragged = false;
    map.getCanvas().addEventListener('pointerdown', (ev) => { downAt = { x: ev.clientX, y: ev.clientY }; dragged = false; }, true);
    window.addEventListener('pointerup', () => { downAt = null; }, true);
    map.getCanvas().addEventListener('pointermove', (ev) => { if (downAt && ev.buttons && Math.hypot(ev.clientX - downAt.x, ev.clientY - downAt.y) > 6) dragged = true; }, true);
    map.getCanvas().addEventListener('click', (ev) => {
      if (ev.button !== 0) return;
      if (dragged) { dragged = false; ev.stopPropagation(); ev.preventDefault(); return; }
      const rect = map.getCanvas().getBoundingClientRect();
      const point = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      if (window.OSINT_SPACE?.satAt && window.OSINT_SPACE.satAt(point)) return;
      const hit = conflictAt(point);
      if (!hit) return;
      ev.stopPropagation();
      ev.preventDefault();
      document.querySelectorAll('#map .mapboxgl-popup').forEach((p) => { if (!p.classList.contains('cz-popup')) p.querySelector('.mapboxgl-popup-close-button')?.click(); });
      openBrief(hit.zone);
    }, true);
  }

  // ======================================================================
  // Nuclear trefoil icons
  // ======================================================================
  function nuclearIcons() {
    const map = bridge.getMap();
    if (!map || !map.getLayer('geo-nuclear')) return;
    try {
      if (!map.hasImage('nuclear-trefoil')) {
        const S = 64;
        const c = document.createElement('canvas');
        c.width = S; c.height = S;
        const x = c.getContext('2d');
        x.translate(S / 2, S / 2);
        x.beginPath(); x.arc(0, 0, 29, 0, Math.PI * 2); x.fillStyle = '#facc15'; x.fill();
        x.lineWidth = 3; x.strokeStyle = '#0a0a0b'; x.stroke();
        x.fillStyle = '#0a0a0b';
        for (let i = 0; i < 3; i++) {
          x.save(); x.rotate((i * 120 - 90) * Math.PI / 180 - Math.PI / 6);
          x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, 24, 0, Math.PI / 3); x.closePath(); x.fill();
          x.restore();
        }
        x.beginPath(); x.arc(0, 0, 6.5, 0, Math.PI * 2); x.fill();
        x.beginPath(); x.arc(0, 0, 10, 0, Math.PI * 2); x.lineWidth = 2.5; x.strokeStyle = '#facc15'; x.stroke();
        map.addImage('nuclear-trefoil', x.getImageData(0, 0, S, S), { pixelRatio: 2.6 });
      }
      const layer = map.getLayer('geo-nuclear');
      if (layer.type !== 'symbol') {
        map.removeLayer('geo-nuclear');
        map.addLayer({ id: 'geo-nuclear', type: 'symbol', source: 'geo-nuclear', layout: { 'icon-image': 'nuclear-trefoil', 'icon-allow-overlap': true, 'icon-size': ['interpolate', ['linear'], ['zoom'], 1, 0.8, 5, 1.15] } });
      } else if (layer.type === 'symbol' && map.getLayoutProperty('geo-nuclear', 'icon-image') !== 'nuclear-trefoil') {
        map.setLayoutProperty('geo-nuclear', 'icon-image', 'nuclear-trefoil');
      }
    } catch { /* style changing */ }
  }
  setInterval(nuclearIcons, 1500);

  // ======================================================================
  // Layer toggle wiring
  // ======================================================================
  function wireToggles() {
    document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#lp, #lp-right')) return;
      const b = e.target.closest('[data-polish]');
      if (!b) return;
      const id = b.dataset.polish;
      const l = L[id];
      l.on = !l.on;
      b.querySelector('.lc').classList.toggle('on', l.on);
      if (id === 'conflicts') { if (!l.on) { briefPopup?.remove(); hoverPopup?.remove(); } drawConflicts(); if (l.on && !l.data) loadConflicts(); }
      if (id === 'trade') { drawTrade(); if (l.on && !l.data) loadTrade(); }
      if (id === 'water') { drawWater(); if (l.on && !l.data) loadWater(); }
      if (id === 'warships') { drawWarships(); if (l.on && !l.features) loadWarships(); }
    });
  }

  async function loadNewsEvents() {
    try { newsEvents = await (await fetch('/api/live/globe')).json(); } catch { /* headlines optional */ }
  }



  // ======================================================================
  // Place search (bundled index: countries, cities, military bases, nuclear sites, conflict places)
  // ======================================================================
  const SEARCH_KIND = { country: 'Country', capital: 'Capital', city: 'City', base: 'Military base', nuclear: 'Nuclear site', conflict: 'Conflict place', region: 'Region' };
  const norm = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  let searchIndex = null;
  function buildSearch() {
    if ($('place-search')) return;
    const box = document.createElement('div');
    box.id = 'place-search';
    box.innerHTML = '<div class="ps-row"><span class="ps-ico" aria-hidden="true">⌕</span><input id="ps-input" type="search" autocomplete="off" spellcheck="false" placeholder="Search country, city, region, site…" aria-label="Search for a place"><button type="button" id="ps-clear" title="Clear" hidden>✕</button></div><ul id="ps-results" role="listbox" hidden></ul>';
    (document.getElementById('map')?.parentElement || document.body).appendChild(box);
    const input = $('ps-input');
    const list = $('ps-results');
    const clear = $('ps-clear');
    let hits = [];
    let active = -1;
    const ensure = async () => { if (!searchIndex) { const idx = await data('search_index'); searchIndex = (idx || []).map((r) => { r.k = norm(r[0]); return r; }); } return searchIndex; };
    input.addEventListener('focus', ensure);
    function find(q) {
      const k = norm(q);
      if (!k || !searchIndex) return [];
      const rank = { country: 0, capital: 1, conflict: 2, region: 2.5, city: 3, nuclear: 4, base: 5 };
      const scored = [];
      for (const r of searchIndex) {
        const i = r.k.indexOf(k);
        if (i < 0) continue;
        const wordStart = i === 0 || /[\s\-\/(]/.test(r.k[i - 1]);
        let score = (i === 0 ? 0 : wordStart ? 10 : 20) + rank[r[4]] * 2;
        if (r.k === k) score -= 5;
        if (r[4] === 'city' || r[4] === 'capital') score -= Math.min(3, Math.log10((r[5] || 1) + 1) / 2);
        scored.push([score, r]);
      }
      scored.sort((a, b) => a[0] - b[0] || a[1][0].length - b[1][0].length);
      return scored.slice(0, 8).map((x) => x[1]);
    }
    function render() {
      active = hits.length ? 0 : -1;
      if (!input.value.trim()) { list.hidden = true; list.innerHTML = ''; return; }
      list.hidden = false;
      list.innerHTML = hits.length ? hits.map((r, i) => '<li role="option" data-i="' + i + '" class="' + (i === active ? 'on' : '') + '"><span class="ps-name">' + esc(r[0]) + '</span><span class="ps-kind">' + esc(SEARCH_KIND[r[4]] || r[4]) + (r[4] === 'region' ? (r[5] ? ' · ' + esc(r[5]) : '') : typeof r[3] === 'string' && r[3] ? ' · ' + esc(r[3]) : '') + '</span></li>').join('')
        : '<li class="ps-none">' + (searchIndex ? 'No bundled place matches “' + esc(input.value.trim()) + '”' : 'Loading place index…') + '</li>';
    }
    async function update() {
      clear.hidden = !input.value;
      await ensure();
      hits = find(input.value);
      render();
    }
    let pin = null;
    function showPin(r) {
      const map = bridge.getMap();
      pin?.remove();
      if (r[4] === 'country' || r[4] === 'region') return;
      pin = new mapboxgl.Popup({ closeButton: true, closeOnClick: false, offset: 10, className: 'ps-pin' }).setLngLat([r[1], r[2]])
        .setHTML('<div class="pt">' + esc(r[0]) + '</div><div class="pd">' + esc(SEARCH_KIND[r[4]] || r[4]) + (typeof r[3] === 'string' && r[3] ? ' · ' + esc(r[3]) : '') + '</div>').addTo(map);
    }
    function go(r) {
      const map = bridge.getMap();
      if (!map && r && window.OSINT_FLAT_MAP?.isActive()) {
        const zoom = r[4] === 'country' || r[4] === 'region' ? 2.6 : r[4] === 'city' || r[4] === 'capital' ? 7 : r[4] === 'conflict' ? 5.5 : 8;
        window.OSINT_FLAT_MAP.flyTo([r[1], r[2]], zoom);
        input.value = r[0];
        list.hidden = true;
        clear.hidden = false;
        input.blur();
        return;
      }
      if (!map || !r) return;
      if ((r[4] === 'country' || r[4] === 'region') && Array.isArray(r[3])) {
        const b = r[3];
        if (b[2] - b[0] < 300) map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 80, maxZoom: r[4] === 'region' ? 7 : 6, duration: 1400 });
        else map.flyTo({ center: [r[1], r[2]], zoom: 2.2, duration: 1400 });
      } else {
        const zoom = r[4] === 'city' || r[4] === 'capital' ? 7 : r[4] === 'conflict' ? 5.5 : 8;
        map.flyTo({ center: [r[1], r[2]], zoom, duration: 1400 });
      }
      showPin(r);
      input.value = r[0];
      list.hidden = true;
      clear.hidden = false;
      input.blur();
    }
    input.addEventListener('input', update);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!hits.length) return;
        active = (active + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length;
        [...list.children].forEach((li, i) => li.classList.toggle('on', i === active));
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (hits.length) go(hits[Math.max(0, active)]);
      } else if (e.key === 'Escape') {
        list.hidden = true;
        input.blur();
      }
      e.stopPropagation();
    });
    list.addEventListener('mousedown', (e) => {
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      e.preventDefault();
      go(hits[+li.dataset.i]);
    });
    clear.addEventListener('click', () => { input.value = ''; clear.hidden = true; list.hidden = true; pin?.remove(); input.focus(); });
    window.OSINT_SEARCH = { find: async (q) => { await ensure(); return find(q); }, go: async (q) => { await ensure(); const h = find(q); if (h[0]) go(h[0]); return h[0] || null; } };
  }


  // Desktop bottom band (about 30% of the screen): Global theatres, world news and X news / trending.
  function buildBottomBand() {
    if (document.getElementById('bottom-band')) return;
    const ctr = $('ctr');
    const band = document.createElement('section');
    band.id = 'bottom-band';
    band.setAttribute('aria-label', 'Global theatres and news');
    band.innerHTML = '<div class="bb-col" id="bb-theatres"><div class="bb-head"><span>◈ GLOBAL THEATRES</span><span class="bb-tools"><button type="button" class="tz-push" id="bb-tz-push" title="Push Global theatres aside">PUSH ›</button></span></div><div class="bb-body" id="bb-theatres-body"></div></div>'
      + '<div class="bb-col" id="bb-news"><div class="bb-head"><span>◎ SCOUT · LIVE SIGNALS</span><span class="bb-meta" id="bb-news-meta"></span></div><div class="bb-body" id="bb-news-body"><div class="empty-state">Scouting live signals…</div></div></div>'
      + '<div class="bb-col" id="bb-x"><div class="bb-head"><span>𝕏 X NEWS · LIVE TRENDING</span><span class="bb-meta" id="bb-x-meta"></span></div><div class="bb-body" id="bb-x-body"><div class="empty-state">Connecting to live events…</div></div></div>';
    ctr.appendChild(band);
    const reopen = document.createElement('button');
    reopen.type = 'button';
    reopen.id = 'bb-tz-reopen';
    reopen.className = 'tbox';
    reopen.textContent = '‹ GLOBAL THEATRES';
    reopen.hidden = true;
    band.appendChild(reopen);
    const setTzShown = (show) => { band.classList.toggle('tz-pushed', !show); reopen.hidden = show; };
    $('bb-tz-push').addEventListener('click', () => setTzShown(false));
    reopen.addEventListener('click', () => setTzShown(true));

    // Move the Global theatres content into the band on desktop; the floating panel stays for phones.
    const place = () => {
      const tz = $('tz');
      const body = $('tz-list');
      const host = $('bb-theatres-body');
      if (!tz || !body || !host) return;
      const phone = window.innerWidth <= 820;
      if (!phone && body.parentNode !== host) host.appendChild(body);
      if (phone && body.parentNode !== tz) tz.appendChild(body);
      // LIVE NEWS opener sits in the bottom news strip on desktop, not over the map.
      const xb = $('box-briefing');
      const newsHead = $('bb-news') && $('bb-news').querySelector('.bb-head');
      const ctr = $('ctr');
      if (xb && newsHead && ctr) {
        if (!phone && xb.parentNode !== newsHead) newsHead.appendChild(xb);
        if (phone && xb.parentNode !== ctr) ctr.appendChild(xb);
      }
      document.body.classList.toggle('desk-band', !phone);
    };
    place();
    window.addEventListener('resize', place);

    const link = (u, t) => '<a href="' + esc(safeUrl(u)) + '" target="_blank" rel="noopener noreferrer">' + esc(t) + '</a>';
    const ago = (ts) => { const m = Math.max(0, Math.round((Date.now() - ts) / 60000)); return m < 1 ? 'just now' : m < 60 ? m + 'm ago' : Math.round(m / 60) + 'h ago'; };
    const stateLabel = (d) => d && !d.offline_saved_copy && d.data_state !== 'stale_gap' ? 'LIVE' : 'CACHED';

    // SCOUT: live place signals computed from the current news wire (reporting cadence,
    // media amplification, sentiment shifts). Replaces the old duplicate World News list
    // and the empty SCOUT gap: same scheduled analysis the Analysis tags use, refreshed
    // every minute, newest signal first. No headlines are repeated here.
    let scoutSeen = null;
    async function scoutPanel() {
      const box = $('bb-news-body');
      try {
        const d = await (await fetch('/api/analysis')).json();
        const sigs = (d.place_signals || []).slice().sort((a, b) =>
          (Date.parse(b.headlines?.[0]?.time || 0) || 0) - (Date.parse(a.headlines?.[0]?.time || 0) || 0));
        const keys = sigs.map((x) => x.place + '|' + x.tag);
        const fresh = scoutSeen ? new Set(keys.filter((k) => !scoutSeen.has(k))) : new Set();
        scoutSeen = new Set(keys);
        $('bb-news-meta').textContent = stateLabel(d) + ' · ' + sigs.length + ' signals · ' + fmt(d.fetched_at);
        const top = $('box-scout');
        if (top) { top.innerHTML = 'SCOUT ' + badge(d.offline_saved_copy ? 'cached_last_known' : (d.data_state || 'live_feed')) + ' ' + sigs.length; top.title = 'Live scout signals updated ' + (d.fetched_at || ''); }
        box.innerHTML = sigs.length ? sigs.map((x) => {
          const h = (x.headlines || [])[0] || {};
          return '<div class="bb-item scout-item' + (fresh.has(x.place + '|' + x.tag) ? ' bb-new' : '') + '">'
            + '<span class="scout-place">' + esc(x.place) + '</span> <span class="scout-tag">' + esc(x.tag) + '</span>'
            + (fresh.has(x.place + '|' + x.tag) ? ' <span class="bb-newtag">NEW</span>' : '')
            + '<small>' + esc(x.detail || '') + '</small>'
            + (h.title ? '<small>' + link(h.url, h.title) + ' · ' + esc(h.source || '') + '</small>' : '')
            + '</div>';
        }).join('') : '<div class="empty-state">No scout signals right now. The wire is quiet — this refreshes every minute.</div>';
      } catch {
        if (!box.querySelector('.scout-item')) box.innerHTML = '<div class="empty-state">Scout signals unavailable. Retrying every minute.</div>';
        $('bb-news-meta').textContent = 'OFFLINE · retrying';
      }
    }

    // X NEWS · LIVE TRENDING: connected to real life. The old panel showed a saved
    // 22 Dec X snapshot forever. Now it clusters the live news wire (browser-live
    // verified outlets on static hosting; full wire when the server/scheduler runs) into the stories
    // most outlets are carrying right now, newest first. New clusters pop in marked
    // NEW on each 60-second refresh; nothing is shown from the saved snapshot.
    const STOP = new Set('the a an and or of to in on for with as at by from is are was were be been it its this that after over under amid says say said will would could has have had not but who what when where how new live update updates'.split(' '));
    const tokens = (t) => new Set(String(t || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
    function cluster(items) {
      const clusters = [];
      for (const i of items) {
        const tk = tokens(i.title);
        if (!tk.size) continue;
        let best = null; let bestScore = 0;
        for (const c of clusters) {
          let inter = 0; tk.forEach((w) => { if (c.tk.has(w)) inter++; });
          const score = inter / Math.min(tk.size, c.tk.size);
          if (score > bestScore) { bestScore = score; best = c; }
        }
        if (best && bestScore >= 0.45) {
          best.items.push(i); tk.forEach((w) => best.tk.add(w));
          if ((i.pub_ts || 0) > best.latest) { best.latest = i.pub_ts; best.head = i; }
        } else clusters.push({ tk, items: [i], head: i, latest: i.pub_ts || 0, key: [...tk].sort().slice(0, 6).join('-') });
      }
      return clusters.map((c) => {
        const outlets = [...new Set(c.items.map((i) => i.source_name || i.source || ''))].filter(Boolean);
        const ageH = Math.max(0, (Date.now() - c.latest) / 3600000);
        return { ...c, outlets, score: outlets.length * 12 + c.items.length * 2 - ageH * 3 };
      }).sort((a, b) => b.score - a.score || b.latest - a.latest);
    }
    let trendSeen = null;
    async function xNews() {
      const box = $('bb-x-body');
      try {
        const d = await (await fetch('/api/live/news?limit=300')).json();
        const items = (d.items || []).filter((i) => i.title && i.pub_ts && Date.now() - i.pub_ts < 48 * 3600000);
        if (!items.length) throw new Error('no live items');
        const ranked = cluster(items).slice(0, 18);
        const fresh = trendSeen ? new Set(ranked.filter((c) => !trendSeen.has(c.key)).map((c) => c.key)) : new Set();
        trendSeen = new Set(ranked.map((c) => c.key));
        $('bb-x-meta').textContent = stateLabel(d) + ' · ' + items.length + ' headlines · updated ' + fmt(d.updated_at || d.fetched_at);
        box.innerHTML = ranked.map((c, n) => '<div class="bb-item trend-item' + (fresh.has(c.key) ? ' bb-new' : '') + '">'
          + '<span class="trend-rank">' + (n + 1) + '</span> ' + link(c.head.url, c.head.title)
          + (fresh.has(c.key) ? ' <span class="bb-newtag">NEW</span>' : '')
          + '<small>' + c.outlets.length + (c.outlets.length === 1 ? ' outlet' : ' outlets') + ' · latest ' + ago(c.latest) + ' · ' + esc(c.outlets.slice(0, 4).join(', ')) + '</small></div>').join('');
      } catch {
        if (!box.querySelector('.trend-item')) box.innerHTML = '<div class="empty-state">Live trending unavailable right now. Retrying every minute — no saved snapshot is shown.</div>';
        $('bb-x-meta').textContent = 'OFFLINE · retrying';
      }
    }
    scoutPanel();
    xNews();
    // Refresh every minute; panels keep their content while refreshing (no blanking).
    setInterval(() => { scoutPanel(); xNews(); }, 60000);
  }


  // ======================================================================
  // Warships from public sources only.
  //  1. Fintraffic / Digitraffic open AIS (Baltic Sea area): vessels broadcasting AIS ship type 35
  //     (military operations). Live positions, only ships that broadcast.
  //  2. USNI News Fleet and Marine Tracker, 21 Dec 2026: approximate reported locations of deployed
  //     US Navy ships and groups. Ports are plotted at the port; sea areas are plotted at an area
  //     marker and labelled approximate. Not live positions.
  // Most warships do not broadcast AIS, and no free public source gives worldwide live warship positions.
  // ======================================================================
  const USNI_DATE = '21 Dec 2026';
  const USNI_SRC = 'USNI News Fleet and Marine Tracker, ' + USNI_DATE + ' (approximate positions from Navy and public data)';
  const USNI = [
    { lon: 129.72, lat: 33.16, area: 'Sasebo, Japan (in port)', kind: 'port', ships: ['USS Tripoli (LHA-7)'] },
    { lon: 139.66, lat: 35.29, area: 'Yokosuka, Japan (in port)', kind: 'port', ships: ['USS George Washington (CVN-73)'] },
    { lon: 101.16, lat: 12.66, area: 'Map Ta Phut / Sattahip, Thailand (port visit)', kind: 'port', ships: ['USS Boxer (LHD-4)', 'USS Comstock (LSD-45)', 'USS Portland (LPD-27)'] },
    { lon: -76.33, lat: 36.95, area: 'Norfolk, Virginia', kind: 'port', ships: ['USS Kearsarge (LHD-3), returned to Norfolk', 'USNS Comfort (T-AH-20), departed Norfolk for SOUTHCOM Continuing Promise 2027 (now in the western Atlantic, exact position not given)'] },
    { lon: 18.0, lat: 35.0, area: 'Mediterranean Sea (approximate area)', kind: 'sea', ships: ['USS Bulkeley (DDG-84)', 'USS Oscar Austin (DDG-79)', 'USS Paul Ignatius (DDG-117)'] },
    { lon: 38.5, lat: 20.0, area: 'Red Sea (approximate area)', kind: 'sea', ships: ['USS Jason Dunham (DDG-109)', 'USS Gonzalez (DDG-66)'] },
    { lon: 63.0, lat: 15.0, area: 'Arabian Sea (approximate area)', kind: 'sea', ships: ['USS George H.W. Bush (CVN-77) carrier strike group, with Destroyer Squadron 22', 'USS Theodore Roosevelt (CVN-71) carrier strike group, with USS Chosin (CG-65) and Destroyer Squadron 23', 'USS Paul Hamilton (DDG-60)', 'USS Decatur (DDG-73)', 'Makin Island Amphibious Ready Group: USS Makin Island (LHD-8), USS John P. Murtha (LPD-26), USS Anchorage (LPD-23)', 'USS John Paul Jones (DDG-53)', 'USS Rafael Peralta (DDG-115)', 'USS Carl M. Levin (DDG-120)', 'USS Mason (DDG-87)', 'USS Donald Cook (DDG-75)', 'USS Shoup (DDG-86)', 'USS Ross (DDG-71)', 'USS Wayne E. Meyer (DDG-108)', 'USS Princeton (CG-59)', 'USS Charleston (LCS-18)', 'USS Santa Barbara (LCS-32)'] },
  ];
  let warshipPopup = null;
  function usniFeatures() {
    return USNI.map((g, i) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [g.lon, g.lat] }, properties: { kind: 'usni', idx: i, name: g.ships.length > 1 ? g.ships.length + ' US Navy ships · ' + g.area : g.ships[0] + ' · ' + g.area, area: g.area, sea: g.kind === 'sea' ? 1 : 0 } }));
  }
  async function loadWarships() {
    const feats = usniFeatures();
    let aisNote = 'Fintraffic AIS: not reachable';
    try {
      const [vr, lr] = await Promise.all([
        fetch('https://meri.digitraffic.fi/api/ais/v1/vessels', { headers: { 'Digitraffic-User': 'osint-hud' } }),
        fetch('https://meri.digitraffic.fi/api/ais/v1/locations', { headers: { 'Digitraffic-User': 'osint-hud' } }),
      ]);
      if (!vr.ok || !lr.ok) throw new Error('HTTP');
      const vessels = await vr.json();
      const locs = await lr.json();
      const mil = new Map(vessels.filter((v) => v.shipType === 35).map((v) => [v.mmsi, v]));
      let n = 0;
      for (const f of locs.features || []) {
        const v = mil.get(f.mmsi);
        if (!v) continue;
        n++;
        const t = f.properties.timestampExternal ? new Date(f.properties.timestampExternal).toISOString().slice(0, 16).replace('T', ' ') + 'Z' : '';
        feats.push({ type: 'Feature', geometry: { type: 'Point', coordinates: f.geometry.coordinates }, properties: { kind: 'ais', name: (v.name || ('MMSI ' + f.mmsi)).trim(), detail: 'AIS ship type 35 (military) · ' + (f.properties.sog ?? '—') + ' kn · reported ' + t + ' · MMSI ' + f.mmsi } });
      }
      aisNote = 'Fintraffic open AIS (Baltic area): ' + n + ' vessel(s) broadcasting AIS type 35, checked ' + new Date().toISOString().slice(11, 16) + 'Z';
    } catch { /* keep USNI reports only */ }
    L.warships.features = feats;
    L.warships.aisNote = aisNote;
    drawWarships();
  }
  function drawWarships() {
    const map = bridge.getMap();
    if (!map || !map.isStyleLoaded()) return;
    const data = L.warships.on && L.warships.features ? { type: 'FeatureCollection', features: L.warships.features } : empty;
    try {
      upsert(map, 'pz-warships', data, () => {
        map.addLayer({ id: 'pz-warships-sea', type: 'circle', source: 'pz-warships', filter: ['==', ['get', 'kind'], 'usni'], paint: { 'circle-radius': ['case', ['==', ['get', 'sea'], 1], 16, 9], 'circle-color': '#f59e0b', 'circle-opacity': ['case', ['==', ['get', 'sea'], 1], 0.14, 0.35], 'circle-stroke-width': 1.6, 'circle-stroke-color': '#fbbf24', 'circle-stroke-opacity': 0.9 } });
        map.addLayer({ id: 'pz-warships-ais', type: 'circle', source: 'pz-warships', filter: ['==', ['get', 'kind'], 'ais'], paint: { 'circle-radius': 5, 'circle-color': '#fb7185', 'circle-stroke-width': 1.5, 'circle-stroke-color': '#fff1f2' } });
        map.addLayer({ id: 'pz-warships-label', type: 'symbol', source: 'pz-warships', layout: { 'text-field': ['get', 'name'], 'text-size': 10, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-optional': true }, paint: { 'text-color': '#fde68a', 'text-halo-color': 'rgba(10,10,11,.9)', 'text-halo-width': 1.3 } });
      });
    } catch { /* style changing */ }
  }
  function bindWarshipClicks() {
    const map = bridge.getMap();
    if (!map) return;
    map.getCanvas().addEventListener('click', (ev) => {
      if (!L.warships.on) return;
      const rect = map.getCanvas().getBoundingClientRect();
      const point = { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
      const ids = ['pz-warships-sea', 'pz-warships-ais'].filter((id) => map.getLayer(id));
      if (!ids.length) return;
      const f = map.queryRenderedFeatures([[point.x - 6, point.y - 6], [point.x + 6, point.y + 6]], { layers: ids })[0];
      if (!f) return;
      ev.stopPropagation();
      warshipPopup?.remove();
      let html;
      if (f.properties.kind === 'ais') {
        html = '<div class="cz"><div class="cz-kicker">Warship · public AIS</div><div class="cz-title">' + esc(f.properties.name) + '</div><div class="pd">' + esc(f.properties.detail) + '<br>Source: Fintraffic / Digitraffic open AIS. Only vessels that broadcast AIS are shown.</div></div>';
      } else {
        const g = USNI[+f.properties.idx];
        html = '<div class="cz"><div class="cz-kicker">US Navy · reported location</div><div class="cz-title">' + esc(g.area) + '</div><ul class="cz-recent">' + g.ships.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul><div class="cz-foot">Source: ' + esc(USNI_SRC) + '. ' + (g.kind === 'sea' ? 'Area marker only: the report gives the sea area, not an exact position.' : 'Plotted at the named port.') + '</div></div>';
      }
      warshipPopup = new mapboxgl.Popup({ closeButton: true, maxWidth: '340px', className: 'cz-popup' }).setLngLat(f.geometry.coordinates).setHTML(html).addTo(map);
    });
  }

  function boot() {
    buildSearch();
    editLayersList();
    splitLayersPanel();
    panelControls();
    buildTheatrePanel();
    buildBottomBand();
    wireToggles();
    bindMap();
    bindWarshipClicks();
    // Warm the data so the first toggle is quick, and keep badges truthful before toggling.
    loadConflicts();
    const laterWarm = () => { loadTrade(); loadWater(); };
    if ('requestIdleCallback' in window) requestIdleCallback(laterWarm, { timeout: 4000 });
    else setTimeout(laterWarm, 2500);
    loadTheatres().then(wireFallback);
    loadNewsEvents();
    setInterval(() => loadTheatres().then(wireFallback), 5 * 60000);
    setInterval(wireFallback, 4000);
    setInterval(loadConflicts, 30 * 60000);
    setInterval(loadWater, 30 * 60000);
    setInterval(loadNewsEvents, 5 * 60000);
    $('wire-region')?.addEventListener('change', () => setTimeout(wireFallback, 9500));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
  window.OSINT_POLISH = { layers: L, nuclearIcons };
})();
