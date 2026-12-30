// Alliances view extras (Dec 2026): international organisations (HQ and branches), oil production and oil export
// corridors in the economic view, and the country card (system of government, GDP, development status, poverty, population, debt).
(() => {
  const $ = (id) => document.getElementById(id);
  const map = () => window.OSINT_MAP_BRIDGE?.getMap?.();
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let facts = null;
  let orgs = null;
  let popup = null;
  let orgMode = false;
  let orgFilter = 'all';
  let animTimer = null;
  let animStep = 0;
  const GROUP_COLORS = {
    'Global political and security': '#f8fafc',
    'United Nations system and global institutions': '#38bdf8',
    'Courts and tribunals': '#c084fc',
    'Development banks and finance': '#4ade80',
    'Europe': '#2563eb',
    'Africa': '#f59e0b',
    'Americas': '#ef4444',
    'Asia-Pacific and Eurasia': '#f472b6',
    'Middle East and Islamic world': '#14b8a6',
  };

  function loadData(key) {
    if (window.OSINT_POLISH_DATA?.[key]) return Promise.resolve(window.OSINT_POLISH_DATA[key]);
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'runtime_data/polish/' + key + '.js';
      s.onload = () => resolve(window.OSINT_POLISH_DATA?.[key] || null);
      s.onerror = () => resolve(null);
      document.head.appendChild(s);
    });
  }

  // ---------- country lookup ----------
  function inRing(lon, lat, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }
  function countryAt(lon, lat) {
    const cs = window.OSINT_ALLIANCES?.countries || window.OSINT_POLISH_DATA?.countries || [];
    for (const c of cs) for (const poly of c.p) if (inRing(lon, lat, poly[0]) && !poly.slice(1).some((h) => inRing(lon, lat, h))) return c.n;
    return null;
  }
  function centroid(name) {
    const cs = window.OSINT_ALLIANCES?.countries || [];
    const c = cs.find((x) => x.n === name);
    if (!c) return null;
    let best = null, n = -1;
    for (const poly of c.p) if (poly[0].length > n) { n = poly[0].length; best = poly[0]; }
    const lon = best.reduce((s, p) => s + p[0], 0) / best.length;
    const lat = best.reduce((s, p) => s + p[1], 0) / best.length;
    return [lon, lat];
  }

  // ---------- formatting ----------
  // Partner-country status is separate from full membership; partners are not shaded as members.
  const ECON_PARTNERS = [
    { label: 'BRICS partner country (not a full member)', color: '#f97316', src: 'Wikipedia, "Member states of BRICS", partner countries, read 23 Dec 2026; Brazil Ministry of Foreign Affairs press release, 17 Jan 2025 (Nigeria admitted as partner country).',
      countries: ['Belarus', 'Bolivia', 'Cuba', 'Kazakhstan', 'Malaysia', 'Nigeria', 'Thailand', 'Uganda', 'Uzbekistan', 'Vietnam'] },
  ];

  const fmtMoney = (v) => v >= 1e12 ? '$' + (v / 1e12).toFixed(2) + ' trillion' : v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + ' billion' : '$' + Math.round(v / 1e6).toLocaleString() + ' million';
  const fmtPop = (v) => Number(v).toLocaleString('en-GB');

  function countryCard(name, kind) {
    const f = facts?.countries?.[name] || {};
    const S = facts?.sources || {};
    const rows = [];
    const A = window.OSINT_ALLIANCES;
    if (kind === 'military' || kind === 'economic') {
      const ms = A?.memberships ? A.memberships(name, kind) : [];
      const partners = kind === 'economic' ? ECON_PARTNERS.filter((p) => p.countries.includes(name)) : [];
      const txt = ms.map((a) => '<span style="color:' + a.color + '">●</span> ' + esc(a.name)).concat(partners.map((p) => '<span style="color:' + p.color + '">◐</span> ' + esc(p.label))).join(', ');
      rows.push([kind === 'military' ? 'Military alliances' : 'Economic alliances', txt || 'None in the alliances shown', partners.length ? partners.map((p) => p.src).join(' ') : undefined]);
    }
    rows.push(['System of government', f.gov ? esc(f.gov) : 'Not listed in the source', S.gov]);
    rows.push(['GDP', f.gdp ? fmtMoney(f.gdp.v) + ' (' + esc(f.gdp.y) + ')' : 'No GDP figure in the source', S.gdp]);
    rows.push(['Development status', f.dev ? esc(f.dev) + (f.income ? '<br><small>World Bank income group: ' + esc(f.income) + '</small>' : '') : 'Not classified', S.dev]);
    rows.push(['Poverty rate', f.pov ? esc(f.pov.v) + '% of population (' + esc(f.pov.y) + ')' : 'No poverty figure in the source', S.pov]);
    rows.push(['Population', f.pop ? fmtPop(f.pop.v) + ' (' + esc(f.pop.y) + ')' : 'No population figure in the source', S.pop]);
    rows.push(['Government debt', f.debt ? esc(f.debt.v) + '% of GDP (' + esc(f.debt.y) + ')' : 'No debt figure in the source', S.debt]);
    if (kind === 'economic') rows.push(['Oil production', f.oil != null ? (f.oil < 1 ? 'under 1' : Number(f.oil).toLocaleString('en-GB')) + ' thousand barrels/day' : 'Not listed as a producer in the source', S.oil]);
    const shortSrc = (src) => String(src).split(/,| indicator|;/)[0].replace(/^US Energy Information Administration$/, 'EIA').replace(/^IMF DataMapper$/, 'IMF');
    return '<div class="al-card"><div class="al-card-title">' + esc(name) + '</div><dl>' + rows.map(([k, v, src]) => '<dt>' + esc(k) + '</dt><dd>' + v + (src ? '<br><small class="al-card-src" title="' + esc(src) + '"><span class="src-full">' + esc(src) + '</span><span class="src-short">Source: ' + esc(shortSrc(src)) + '</span></small>' : '') + '</dd>').join('') + '</dl></div>';
  }

  async function ensureFacts() {
    if (!facts) facts = await loadData('country_facts');
    if (window.OSINT_ALLIANCES?.loadCountries) await window.OSINT_ALLIANCES.loadCountries();
  }

  // Cards are shown in a fixed panel so legends and the oil list cannot cover them.
  function showCard(html) {
    let el = document.getElementById('al-card-panel');
    if (!el) {
      el = document.createElement('div');
      el.id = 'al-card-panel';
      document.body.appendChild(el);
      el.addEventListener('click', (ev) => { ev.stopPropagation(); if (ev.target.closest('.al-card-close')) closeCard(); });
    }
    el.innerHTML = '<button type="button" class="al-card-close" aria-label="Close">\u00d7</button><div class="al-card-body">' + html + '</div>';
    el.hidden = false;
    el.querySelector('.al-card-body').scrollTop = 0;
  }
  function closeCard() { const el = document.getElementById('al-card-panel'); if (el) el.hidden = true; popup?.remove(); popup = null; }

  async function countryClick(e, name, kind) {
    await ensureFacts();
    const m = map();
    let lon = e.lngLat.lng;
    if (lon > 180) lon -= 360 * Math.ceil((lon - 180) / 360);
    if (lon < -180) lon += 360 * Math.ceil((-180 - lon) / 360);
    const country = countryAt(lon, e.lngLat.lat) || name;
    popup?.remove();
    if (!country) return;
    showCard(countryCard(country, kind));
  }

  // ---------- oil ----------
  // Major known oil export corridors. These are drawn as schematic corridors, not measured flows.
  const CORRIDORS = [
    { from: 'Saudi Arabia', to: 'China', via: [[56.5, 26.6], [60, 22], [66, 15], [76, 6], [90, 5], [98, 6], [103.8, 1.3], [108, 6], [113, 15], [118, 22]], label: 'Gulf → East Asia via Strait of Hormuz and Strait of Malacca' },
    { from: 'Saudi Arabia', to: 'Japan', via: [[56.5, 26.6], [60, 22], [66, 15], [76, 6], [90, 5], [98, 6], [103.8, 1.3], [110, 8], [118, 18], [125, 26], [133, 32]], label: 'Gulf → Japan via Strait of Hormuz and Strait of Malacca' },
    { from: 'Iraq', to: 'India', via: [[48.8, 29.8], [56.5, 26.6], [60, 22], [66, 17], [71, 19]], label: 'Gulf → India via Strait of Hormuz' },
    { from: 'Saudi Arabia', to: 'Europe', via: [[38, 23], [41, 17], [43.3, 12.7], [38.5, 20], [34, 27], [32.5, 30], [25, 34], [15, 36], [5, 37], [-5.7, 35.9], [-9.5, 38], [-5, 48], [4, 52]], label: 'Gulf → Europe via Red Sea, Suez Canal and Mediterranean' },
    { from: 'Russian Federation', to: 'China', via: [[120, 55], [127, 50], [124, 45], [120, 40]], label: 'Russia → China (pipeline corridor)' },
    { from: 'Russian Federation', to: 'India', via: [[30, 60], [20, 57], [10, 57], [4, 52], [-5, 49], [-9, 43], [-10, 36], [-6, 30], [-15, 20], [-17, 5], [-10, -10], [0, -25], [15, -35], [20.9, -34.9], [30, -30], [42, -15], [50, -5], [60, 8], [70, 15]], label: 'Russia → India, sea route via Baltic, Atlantic and Cape of Good Hope' },
    { from: 'Canada', to: 'United States', via: [[-110, 54], [-104, 49], [-97, 42], [-95, 35]], label: 'Canada → United States (pipeline corridor)' },
    { from: 'Nigeria', to: 'Europe', via: [[5, 4], [0, 0], [-8, 5], [-15, 12], [-17, 21], [-10, 33], [-9.5, 38], [-5, 48], [4, 52]], label: 'West Africa → Europe via Atlantic' },
    { from: 'United States', to: 'Europe', via: [[-94, 28], [-88, 25], [-81, 24], [-75, 28], [-60, 35], [-40, 42], [-20, 47], [-5, 49], [4, 52]], label: 'United States → Europe via Atlantic' },
    { from: 'United States', to: 'Republic of Korea', via: [[-94, 28], [-85, 22], [-79.7, 9.1], [-90, 10], [-110, 15], [-140, 20], [-170, 25], [170, 28], [150, 30], [135, 32], [129.2, 34.1]], label: 'United States → East Asia via Panama Canal' },
    { from: 'Angola', to: 'China', via: [[12, -8], [5, -15], [0, -25], [15, -35], [20.9, -34.9], [40, -30], [60, -20], [80, -5], [95, 3], [103.8, 1.3], [110, 8], [116, 20]], label: 'Angola → China via Cape of Good Hope and Strait of Malacca' },
    { from: 'Brazil', to: 'China', via: [[-43, -23], [-20, -30], [0, -35], [15, -36], [20.9, -34.9], [40, -30], [60, -20], [80, -5], [95, 3], [103.8, 1.3], [110, 8], [116, 20]], label: 'Brazil → China via Cape of Good Hope and Strait of Malacca' },
  ];
  const OIL_SRC = 'Oil production: US Energy Information Administration, crude oil including lease condensate, January 2026, via Wikipedia "List of countries by oil extraction".';
  const CORRIDOR_SRC = 'Corridors are major known oil export corridors drawn schematically between producers and buyers. They are not measured flows and carry no volume.';

  function oilColor(v) {
    if (v >= 10000) return '#7c2d12';
    if (v >= 4000) return '#b45309';
    if (v >= 2000) return '#d97706';
    if (v >= 1000) return '#f59e0b';
    if (v >= 300) return '#fbbf24';
    return '#fde68a';
  }

  function upsert(m, id, data) {
    const s = m.getSource(id);
    if (s) s.setData(data); else m.addSource(id, { type: 'geojson', data });
  }

  async function drawOil(show) {
    const m = map();
    if (!m) return;
    await ensureFacts();
    if (show && facts) {
      const pts = [];
      for (const [name, f] of Object.entries(facts.countries)) {
        if (f.oil == null || f.oil < 100) continue;
        const c = centroid(name);
        if (!c) continue;
        pts.push({ type: 'Feature', properties: { name, oil: f.oil, color: oilColor(f.oil), r: Math.max(4, Math.sqrt(f.oil) * 0.16) }, geometry: { type: 'Point', coordinates: c } });
      }
      upsert(m, 'al-oil', { type: 'FeatureCollection', features: pts });
      if (!m.getLayer('al-oil-circle')) m.addLayer({ id: 'al-oil-circle', type: 'circle', source: 'al-oil', paint: { 'circle-radius': ['get', 'r'], 'circle-color': ['get', 'color'], 'circle-opacity': 0.75, 'circle-stroke-color': '#1c1917', 'circle-stroke-width': 1 } });
      const lines = CORRIDORS.map((c) => {
        const a = centroid(c.from), b = c.to === 'Europe' ? [8, 50] : centroid(c.to);
        if (!a || !b) return null;
        return { type: 'Feature', properties: { label: c.label, from: c.from, to: c.to }, geometry: { type: 'LineString', coordinates: [a, ...c.via, b] } };
      }).filter(Boolean);
      upsert(m, 'al-oilroutes', { type: 'FeatureCollection', features: lines });
      if (!m.getLayer('al-oilroutes-line')) m.addLayer({ id: 'al-oilroutes-line', type: 'line', source: 'al-oilroutes', paint: { 'line-color': '#fb923c', 'line-width': 1.6, 'line-opacity': 0.55 } });
      if (!m.getLayer('al-oilroutes-move')) m.addLayer({ id: 'al-oilroutes-move', type: 'line', source: 'al-oilroutes', paint: { 'line-color': '#fff7ed', 'line-width': 2.4, 'line-opacity': 0.95, 'line-dasharray': [0, 4, 3] } });
      startAnim();
    }
    for (const id of ['al-oil-circle', 'al-oilroutes-line', 'al-oilroutes-move']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none');
    if (!show) stopAnim();
    renderOilPanel(show);
  }

  const DASH = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
  function startAnim() {
    if (animTimer) return;
    animTimer = setInterval(() => {
      const m = map();
      if (!m || !m.getLayer('al-oilroutes-move')) return;
      if (m.getLayoutProperty('al-oilroutes-move', 'visibility') === 'none') return;
      animStep = (animStep + 1) % DASH.length;
      try { m.setPaintProperty('al-oilroutes-move', 'line-dasharray', DASH[animStep]); } catch { /* ignore */ }
    }, 110);
  }
  function stopAnim() { clearInterval(animTimer); animTimer = null; }

  function renderOilPanel(show) {
    const panel = $('al-oil-panel');
    if (!panel) return;
    panel.hidden = !show;
    if (!show || !facts) return;
    const top = Object.entries(facts.countries).filter(([, f]) => f.oil != null).sort((a, b) => b[1].oil - a[1].oil).slice(0, 10);
    panel.innerHTML = '<h3>TOP OIL PRODUCERS</h3><ol>' + top.map(([n, f]) => '<li><span class="al-sw" style="background:' + oilColor(f.oil) + '"></span>' + esc(n) + ' <b>' + Number(f.oil).toLocaleString('en-GB') + '</b></li>').join('') + '</ol>'
      + '<div class="al-src">Thousand barrels/day. ' + esc(OIL_SRC) + '</div>'
      + '<div class="al-row"><span class="al-sw" style="background:#fb923c;height:3px;margin-top:6px"></span><span><b>Oil export corridors</b> (moving lines)<br><small>' + esc(CORRIDOR_SRC) + '</small></span></div>';
  }

  // ---------- international organisations ----------
  async function drawOrgs() {
    const m = map();
    if (!m) return;
    if (!orgs) orgs = await loadData('intl_orgs');
    if (!orgs) return;
    const feats = orgs.items.map((i) => ({ type: 'Feature', properties: { idx: orgs.items.indexOf(i), short: i.kind === 'branch' ? '' : i.short, color: i.kind === 'group' ? '#ef4444' : (GROUP_COLORS[i.group] || '#fff'), branch: i.kind === 'branch' ? 1 : 0, grp: i.kind === 'group' ? 1 : 0 }, geometry: { type: 'Point', coordinates: i.at } }));
    upsert(m, 'al-orgs', { type: 'FeatureCollection', features: feats });
    if (!m.getLayer('al-orgs-hq')) {
      m.addLayer({ id: 'al-orgs-hq', type: 'circle', source: 'al-orgs', filter: ['all', ['==', ['get', 'branch'], 0], ['==', ['get', 'grp'], 0]], paint: { 'circle-radius': 5.5, 'circle-color': ['get', 'color'], 'circle-stroke-color': '#0b0f19', 'circle-stroke-width': 1.5 } });
      m.addLayer({ id: 'al-orgs-branch', type: 'circle', source: 'al-orgs', filter: ['==', ['get', 'branch'], 1], paint: { 'circle-radius': 3.5, 'circle-color': '#0b0f19', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'al-orgs-group', type: 'circle', source: 'al-orgs', filter: ['==', ['get', 'grp'], 1], paint: { 'circle-radius': 6.5, 'circle-color': '#ef4444', 'circle-opacity': 0.85, 'circle-stroke-color': '#fecaca', 'circle-stroke-width': 2 } });
      m.addLayer({ id: 'al-orgs-label', type: 'symbol', source: 'al-orgs', layout: { 'text-field': ['get', 'short'], 'text-size': 10, 'text-offset': [0, 0.9], 'text-anchor': 'top', 'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'], 'text-optional': true }, paint: { 'text-color': '#f8fafc', 'text-halo-color': '#0b0f19', 'text-halo-width': 1.4 } });
    }
    for (const id of ['al-orgs-hq', 'al-orgs-branch', 'al-orgs-group', 'al-orgs-label']) m.setLayoutProperty(id, 'visibility', orgMode ? 'visible' : 'none');
    renderOrgLegend();
  }

  function hideAllianceLayers() {
    const m = map();
    if (!m) return;
    for (const id of ['al-fill', 'al-fill-multi', 'al-line', 'al-label', 'al-trade-line', 'al-oil-circle', 'al-oilroutes-line', 'al-oilroutes-move']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
    stopAnim();
    renderOilPanel(false);
  }

  function renderOrgLegend() {
    const box = $('al-legend');
    if (!box || !orgMode) return;
    const n = (k) => (orgs?.items || []).filter((i) => i.kind === k).length;
    box.innerHTML = '<h3>INTERNATIONAL ORGANISATIONS</h3>'
      + '<div class="al-row"><span class="al-sw" style="border-radius:50%;background:#fff"></span><span>Filled pin = headquarters (' + n('hq') + ')</span></div>'
      + '<div class="al-row"><span class="al-sw" style="border-radius:50%;background:#0b0f19;border:2px solid #fff"></span><span>Hollow pin = branch, regional office or centre (' + n('branch') + ')</span></div>'
      + '<div class="al-row"><span class="al-sw" style="border-radius:50%;background:#ef4444;border:2px solid #fecaca"></span><span>Red pin = armed group, placed in a documented area of activity (' + n('group') + ')</span></div>'
      + '<div class="al-src">The United Nations and its offices, multilateral organisations and armed groups are shown together. Click a pin for details; organisations show their member countries. Pin colours follow region or type.</div>';
  }

  function membersHtml(i) {
    if (i.kind === 'group') {
      return '<div><b>What it is:</b> ' + esc(i.what || '') + '</div><div><b>Where it operates:</b> ' + esc(i.operates || '') + '</div>';
    }
    let h = '';
    if (i.bodies) h += '<div><b>Main bodies:</b> ' + i.bodies.map(esc).join('; ') + '</div>';
    const ml = orgs.memberLists?.[i.qid];
    if (ml && ml.members?.length) {
      h += '<div class="al-members"><b>Member countries (' + ml.members.length + ')' + (ml.partial ? ' — partial list' : '') + ':</b> ' + ml.members.map(esc).join(', ') + '</div>';
      if (ml.partial) h += '<div><small>This list is incomplete in the source used; only confirmed entries are shown.</small></div>';
      if (ml.partners?.length) h += '<div><b>Partner countries:</b> ' + ml.partners.map(esc).join(', ') + '</div>';
      if (ml.note) h += '<div><small>' + esc(ml.note) + '</small></div>';
      h += '<div class="al-card-src"><small>Members: ' + esc(ml.source) + '</small></div>';
    } else {
      h += '<div><small>No member-country list is available from the sources used.</small></div>';
    }
    return h;
  }

  async function orgClick(e) {
    const m = map();
    popup?.remove();
    closeCard();
    const ids = ['al-orgs-hq', 'al-orgs-branch', 'al-orgs-group'].filter((id) => m.getLayer(id));
    const hits = ids.length ? m.queryRenderedFeatures([[e.point.x - 7, e.point.y - 7], [e.point.x + 7, e.point.y + 7]], { layers: ids }) : [];
    if (hits.length) {
      const list = hits.map((h) => orgs.items[h.properties.idx]).filter(Boolean);
      const uniq = [...new Map(list.map((i) => [i.org + '|' + i.place + '|' + i.kind, i])).values()];
      const html = uniq.map((i) => '<div class="al-card"><div class="al-card-title">' + esc(i.org) + (i.short !== i.org && !i.org.includes('(' + i.short + ')') ? ' (' + esc(i.short) + ')' : '') + '</div>'
        + '<div>' + (i.kind === 'hq' ? 'Headquarters' : i.kind === 'group' ? 'Area of activity' : 'Branch / regional office or centre') + ': ' + esc(i.place) + '</div>'
        + membersHtml(i)
        + '<div class="al-card-src"><small>Source: ' + esc(i.src || 'Wikidata (CC0), read 23 Dec 2026') + '</small></div></div>').join('<hr>');
      showCard(html);
      return;
    }
    await countryClick(e, null, 'orgs');
  }

  function setOrgMode(on) {
    orgMode = on;
    const ui = $('al-ui');
    ui?.querySelectorAll('[data-kind]').forEach((b) => { if (b.dataset.kind === 'orgs') b.classList.toggle('on', on); else if (on) b.classList.remove('on'); });
    if (on) {
      window.OSINT_ALLIANCES?.setKind?.(null);
      hideAllianceLayers();
      const hint = $('al-hint'); if (hint) hint.hidden = true;
      drawOrgs();
    } else {
      const m = map();
      for (const id of ['al-orgs-hq', 'al-orgs-branch', 'al-orgs-group', 'al-orgs-label']) if (m?.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
    }
  }

  function attach(ui) {
    if (!ui || ui.querySelector('[data-kind="orgs"]')) return;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'al-btn';
    b.dataset.kind = 'orgs';
    b.textContent = 'INTERNATIONAL ORGANISATIONS';
    const back = ui.querySelector('#al-back');
    back.before(b);
    b.addEventListener('click', () => { closeCard(); setOrgMode(true); });
    ui.querySelectorAll('[data-kind="military"], [data-kind="economic"]').forEach((x) => x.addEventListener('click', () => { closeCard();
      setOrgMode(false);
      setTimeout(() => drawOil(x.dataset.kind === 'economic'), 400);
    }));
    ui.querySelector('#al-back')?.addEventListener('click', () => { setOrgMode(false); drawOil(false); closeCard(); });
    if (!$('al-oil-panel')) {
      const p = document.createElement('div');
      p.id = 'al-oil-panel';
      p.className = 'al-legend al-oil-panel';
      p.hidden = true;
      ui.appendChild(p);
    }
  }

  function boot() {
    const wait = setInterval(() => {
      const ui = $('al-ui');
      if (!ui || !window.OSINT_ALLIANCES) return;
      clearInterval(wait);
      attach(ui);
      loadData('country_facts').then((d) => { facts = d; });
    }, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.OSINT_ALLIANCES_EXTRA = {
    attach, countryClick, orgClick, drawOil,
    get orgMode() { return orgMode; },
  };
})();
