// Alliances view (Dec 2026): a clean rotating globe shaded by military or economic alliance, with day/night.
// Membership lists come from the cited sources (Wikipedia member lists, checked 23 Dec 2026). Suspended members are not shaded.
(() => {
  const $ = (id) => document.getElementById(id);
  const SRC = 'Sources: Wikipedia "Member states of NATO" (32 members), "Collective Security Treaty Organization", "Inter-American Treaty of Reciprocal Assistance" (Rio Treaty; cites OAS), "Member states of BRICS", "Member state of the European Union", "ASEAN", "Gulf Cooperation Council", "Mercosur", "Eurasian Economic Union". Checked 23 Dec 2026.';
  const DATA = {
    military: [
      { id: 'nato', name: 'NATO', color: '#2563eb', at: [10, 51], members: ['Albania','Belgium','Bulgaria','Canada','Croatia','Czech Republic','Denmark','Estonia','Finland','France','Germany','Greece','Hungary','Iceland','Italy','Latvia','Lithuania','Luxembourg','Montenegro','Netherlands','North Macedonia','Norway','Poland','Portugal','Romania','Slovakia','Slovenia','Spain','Sweden','Turkey','United Kingdom','United States'] },
      { id: 'csto', name: 'CSTO', color: '#dc2626', at: [66, 48], members: ['Belarus','Kazakhstan','Kyrgyzstan','Russian Federation','Tajikistan'], note: 'Armenia froze its participation in 2024 and is not shaded.' },
      { id: 'rio', name: 'Rio Treaty', color: '#16a34a', at: [-60, -12], members: ['Argentina','Bahamas','Brazil','Chile','Colombia','Costa Rica','Dominican Republic','El Salvador','Guatemala','Haiti','Honduras','Panama','Paraguay','Peru','Trinidad and Tobago','United States','Uruguay','Venezuela'], note: 'Cuba is suspended; not shaded.' },
    ],
    economic: [
      { id: 'brics', name: 'BRICS', color: '#f97316', at: [80, 22], members: ['Brazil','Russian Federation','India','China','South Africa','Egypt','Ethiopia','Iran','United Arab Emirates','Indonesia'], note: 'Saudi Arabia\'s membership is not confirmed; not shaded.' },
      { id: 'eu', name: 'EU', color: '#1d4ed8', at: [10, 50], members: ['Austria','Belgium','Bulgaria','Croatia','Cyprus','Czech Republic','Denmark','Estonia','Finland','France','Germany','Greece','Hungary','Ireland','Italy','Latvia','Lithuania','Luxembourg','Malta','Netherlands','Poland','Portugal','Romania','Slovakia','Slovenia','Spain','Sweden'] },
      { id: 'asean', name: 'ASEAN', color: '#14b8a6', at: [103, 15], members: ['Brunei Darussalam','Cambodia','Indonesia','Lao PDR','Malaysia','Myanmar','Philippines','Singapore','Thailand','Timor-Leste','Vietnam'] },
      { id: 'gcc', name: 'GCC', color: '#a855f7', at: [45, 24], members: ['Bahrain','Kuwait','Oman','Qatar','Saudi Arabia','United Arab Emirates'] },
      { id: 'mercosur', name: 'Mercosur', color: '#eab308', at: [-58, -20], members: ['Argentina','Bolivia','Brazil','Paraguay','Uruguay'], note: 'Venezuela suspended since 2016; associates not shaded.' },
      { id: 'eaeu', name: 'EAEU', color: '#ec4899', at: [66, 55], members: ['Armenia','Belarus','Kazakhstan','Kyrgyzstan','Russian Federation'] },
    ],
  };
  let countries = null;
  let active = false;
  let kind = null;
  let saved = null;
  let nightTimer = null;
  let popup = null;

  const map = () => window.OSINT_MAP_BRIDGE?.getMap?.();

  function loadCountries() {
    if (countries) return Promise.resolve(countries);
    if (window.OSINT_POLISH_DATA?.countries) { countries = window.OSINT_POLISH_DATA.countries; return Promise.resolve(countries); }
    return new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = 'runtime_data/polish/countries.js';
      s.onload = () => { countries = window.OSINT_POLISH_DATA?.countries || []; resolve(countries); };
      s.onerror = () => resolve([]);
      document.head.appendChild(s);
    });
  }

  let trade = null;
  function loadTrade() {
    if (trade) return Promise.resolve(trade);
    if (window.OSINT_POLISH_DATA?.layer_trade) { trade = window.OSINT_POLISH_DATA.layer_trade; return Promise.resolve(trade); }
    return new Promise((resolve) => {
      const el = document.createElement('script');
      el.src = 'runtime_data/polish/layer_trade.js';
      el.onload = () => { trade = window.OSINT_POLISH_DATA?.layer_trade || null; resolve(trade); };
      el.onerror = () => resolve(null);
      document.head.appendChild(el);
    });
  }

  async function drawTradeLinks(show) {
    const m = map();
    if (!m) return;
    if (show) {
      const d = await loadTrade();
      if (!active || kind !== 'economic') return;
      if (d) upsert(m, 'al-trade', { type: 'FeatureCollection', features: d.features || [] });
      if (d && !m.getLayer('al-trade-line')) {
        const before = m.getLayer('al-night-fill') ? 'al-night-fill' : undefined;
        m.addLayer({ id: 'al-trade-line', type: 'line', source: 'al-trade', paint: { 'line-color': '#5eead4', 'line-width': ['match', ['get', 'type'], 'Major', 1.8, 'Middle', 1.1, 0.7], 'line-opacity': ['match', ['get', 'type'], 'Major', 0.9, 'Middle', 0.65, 0.45] } }, before);
      }
    }
    if (m.getLayer('al-trade-line')) m.setLayoutProperty('al-trade-line', 'visibility', show && m.getSource('al-trade') ? 'visible' : 'none');
  }

  function memberships(name, k) {
    return DATA[k].filter((a) => a.members.includes(name));
  }

  function stripeImage(colors) {
    const size = 16;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d');
    const band = size / colors.length;
    for (let i = -size; i < size * 2; i++) {
      const idx = ((Math.floor(i / band) % colors.length) + colors.length) % colors.length;
      g.strokeStyle = colors[idx];
      g.lineWidth = band + 0.5;
      g.beginPath();
      g.moveTo(i, size + 2);
      g.lineTo(i + size + 2, -2);
      g.stroke();
    }
    return g.getImageData(0, 0, size, size);
  }

  function buildFeatures(k) {
    const feats = [];
    const patterns = new Map();
    for (const c of countries || []) {
      const ms = memberships(c.n, k);
      if (!ms.length) continue;
      let fill = ms[0].color;
      let pattern = '';
      if (ms.length > 1) {
        pattern = 'al-pat-' + ms.map((m) => m.id).join('-');
        if (!patterns.has(pattern)) patterns.set(pattern, ms.map((m) => m.color));
        fill = '#888888';
      }
      const polys = c.p.map((poly) => poly);
      feats.push({ type: 'Feature', properties: { name: c.n, fill, pattern, alliances: ms.map((m) => m.name).join(', '), multi: ms.length > 1 ? 1 : 0 }, geometry: { type: 'MultiPolygon', coordinates: polys } });
    }
    return { fc: { type: 'FeatureCollection', features: feats }, patterns };
  }

  // Night side: solar declination and subsolar longitude (approximate, equation of time ignored).
  function nightPolygon(date) {
    const rad = Math.PI / 180;
    const start = Date.UTC(date.getUTCFullYear(), 0, 0);
    const day = (date - start) / 86400000;
    const decl = -23.44 * Math.cos((2 * Math.PI / 365) * (day + 10));
    const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
    const subLon = ((180 - hours * 15) + 540) % 360 - 180;
    const antiLat = -decl;
    const antiLon = subLon + 180;
    const d = Math.PI / 2; // 90 degrees: the terminator
    const pts = [];
    const la1 = antiLat * rad, lo1 = antiLon * rad;
    for (let b = 0; b <= 360; b += 2) {
      const br = b * rad;
      const la2 = Math.asin(Math.sin(la1) * Math.cos(d) + Math.cos(la1) * Math.sin(d) * Math.cos(br));
      const lo2 = lo1 + Math.atan2(Math.sin(br) * Math.sin(d) * Math.cos(la1), Math.cos(d) - Math.sin(la1) * Math.sin(la2));
      pts.push([lo2 / rad, la2 / rad]);
    }
    // Unwrap longitudes so the ring is continuous, then close it over the pole that is in night.
    for (let i = 1; i < pts.length; i++) {
      while (pts[i][0] - pts[i - 1][0] > 180) pts[i][0] -= 360;
      while (pts[i][0] - pts[i - 1][0] < -180) pts[i][0] += 360;
    }
    return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [pts] } };
  }

  function upsert(m, id, data) {
    const s = m.getSource(id);
    if (s) s.setData(data); else m.addSource(id, { type: 'geojson', data });
  }

  function drawNight() {
    const m = map();
    if (!m || !active) return;
    const now = new Date();
    upsert(m, 'al-night', nightPolygon(now));
    if (!m.getLayer('al-night-fill')) m.addLayer({ id: 'al-night-fill', type: 'fill', source: 'al-night', paint: { 'fill-color': '#000814', 'fill-opacity': 0.48 } });
    const clock = $('al-clock');
    if (clock) clock.textContent = 'UTC ' + now.toISOString().slice(11, 16) + ' · dark side = night now';
  }

  async function drawKind(k) {
    const m = map();
    if (!m) return;
    kind = k;
    await loadCountries();
    if (!active) return;
    const { fc, patterns } = buildFeatures(k);
    for (const [id, colors] of patterns) if (!m.hasImage(id)) m.addImage(id, stripeImage(colors));
    upsert(m, 'al-countries', fc);
    if (!m.getLayer('al-fill')) {
      m.addLayer({ id: 'al-fill', type: 'fill', source: 'al-countries', filter: ['==', ['get', 'multi'], 0], paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': 0.62 } });
      m.addLayer({ id: 'al-fill-multi', type: 'fill', source: 'al-countries', filter: ['==', ['get', 'multi'], 1], paint: { 'fill-pattern': ['get', 'pattern'], 'fill-opacity': 0.8 } });
      m.addLayer({ id: 'al-line', type: 'line', source: 'al-countries', paint: { 'line-color': '#ffffff', 'line-width': 0.6, 'line-opacity': 0.6 } });
    } else {
      m.setLayoutProperty('al-fill', 'visibility', 'visible');
    }
    for (const id of ['al-fill', 'al-fill-multi', 'al-line']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'visible');
    const labels = { type: 'FeatureCollection', features: DATA[k].map((a) => ({ type: 'Feature', properties: { label: a.name, color: a.color }, geometry: { type: 'Point', coordinates: a.at } })) };
    upsert(m, 'al-labels', labels);
    if (!m.getLayer('al-label')) m.addLayer({ id: 'al-label', type: 'symbol', source: 'al-labels', layout: { 'text-field': ['get', 'label'], 'text-size': 15, 'text-font': ['DIN Pro Bold', 'Arial Unicode MS Bold'], 'text-allow-overlap': true }, paint: { 'text-color': '#ffffff', 'text-halo-color': ['get', 'color'], 'text-halo-width': 3 } });
    m.setLayoutProperty('al-label', 'visibility', 'visible');
    drawNight();
    await drawTradeLinks(k === 'economic');
    renderLegend();
    document.querySelectorAll('#al-ui [data-kind]').forEach((b) => b.classList.toggle('on', b.dataset.kind === k));
    $('al-hint').hidden = true;
  }

  function renderLegend() {
    const box = $('al-legend');
    if (!kind) { box.innerHTML = '<h3>ALLIANCES</h3><div>Choose military alliances or economic alliances.</div>'; return; }
    const rows = DATA[kind].map((a) => '<div class="al-row"><span class="al-sw" style="background:' + a.color + '"></span><span><b>' + a.name + '</b> · ' + a.members.length + ' shaded' + (a.note ? '<br><small>' + a.note + '</small>' : '') + '</span></div>').join('');
    box.innerHTML = '<h3>' + (kind === 'military' ? 'MILITARY ALLIANCES' : 'ECONOMIC ALLIANCES') + '</h3>' + rows
      + '<div class="al-row"><span class="al-sw" style="background:repeating-linear-gradient(45deg,#fff 0 3px,#555 3px 6px)"></span><span>Striped = in more than one alliance. Click a country to see which.</span></div>'
      + (kind === 'economic' ? '<div class="al-row"><span class="al-sw" style="background:#5eead4;height:3px;margin-top:6px"></span><span><b>Trade routes</b> · ' + (trade ? (trade.features || []).length + ' shipping lanes' : 'loading') + '<br><small>' + (trade ? (trade.source || '') + '. ' + (trade.note || '') : '') + '</small></span></div>' : '')
      + '<div class="al-src">' + SRC + '</div>';
  }

  function hideMapLayers() {
    const m = map();
    saved = [];
    if (!m) return;
    for (const l of m.getStyle().layers) {
      if (l.id.startsWith('al-')) continue;
      const v = m.getLayoutProperty(l.id, 'visibility') || 'visible';
      saved.push([l.id, v]);
      // Keep only the base map (imagery, borders, place labels). Every data layer, including pz-/hud-/geo- overlays, is hidden.
      const base = /^(background|satellite)|boundary|label/i.test(l.id) && !/^(pz-|hud-|geo-|an-|ly-|layer-)/.test(l.id);
      if (!base) {
        try { m.setLayoutProperty(l.id, 'visibility', 'none'); } catch { /* ignore */ }
      }
    }
  }

  function restoreMapLayers() {
    const m = map();
    if (!m || !saved) return;
    for (const [id, v] of saved) if (m.getLayer(id)) { try { m.setLayoutProperty(id, 'visibility', v); } catch { /* ignore */ } }
    saved = null;
    for (const id of ['al-fill', 'al-fill-multi', 'al-line', 'al-label', 'al-night-fill', 'al-trade-line']) if (m.getLayer(id)) m.setLayoutProperty(id, 'visibility', 'none');
  }

  function enter() {
    if (active) return;
    active = true;
    kind = null;
    document.body.classList.add('alliance-mode');
    hideMapLayers();
    const m = map();
    if (m) { try { m.resize(); } catch { /* ignore */ } if (m.getZoom() > 2) m.easeTo({ zoom: 1.6, duration: 600 }); }
    $('al-hint').hidden = false;
    renderLegend();
    drawNight();
    nightTimer = setInterval(drawNight, 60000);
  }

  function exit() {
    if (!active) return;
    active = false;
    kind = null;
    clearInterval(nightTimer);
    popup?.remove();
    document.body.classList.remove('alliance-mode');
    restoreMapLayers();
    const m = map();
    if (m) { try { m.resize(); } catch { /* ignore */ } }
  }

  function onMapClick(e) {
    if (!active || !kind) return;
    const m = map();
    const ids = ['al-fill', 'al-fill-multi'].filter((id) => m.getLayer(id) && m.getLayoutProperty(id, 'visibility') !== 'none');
    let f = null;
    try { f = ids.length ? m.queryRenderedFeatures(e.point, { layers: ids })[0] : null; } catch { f = null; }
    popup?.remove();
    if (!f && window.OSINT_ALLIANCES_EXTRA) { window.OSINT_ALLIANCES_EXTRA.countryClick(e, null, kind); return; }
    if (!f) return;
    const name = f.properties.name;
    if (window.OSINT_ALLIANCES_EXTRA) { window.OSINT_ALLIANCES_EXTRA.countryClick(e, name, kind); return; }
    const ms = memberships(name, kind);
    const now = new Date();
    const lon = e.lngLat.lng;
    const localMin = ((now.getUTCHours() * 60 + now.getUTCMinutes() + Math.round(lon * 4)) % 1440 + 1440) % 1440;
    const lt = String(Math.floor(localMin / 60)).padStart(2, '0') + ':' + String(localMin % 60).padStart(2, '0');
    popup = new mapboxgl.Popup({ className: 'al-popup', maxWidth: '280px' }).setLngLat(e.lngLat)
      .setHTML('<b>' + name + '</b><br>' + (kind === 'military' ? 'Military' : 'Economic') + ' alliance' + (ms.length > 1 ? 's' : '') + ': ' + ms.map((a) => '<span style="color:' + a.color + '">●</span> ' + a.name).join(', ') + '<br><small>Approx. solar local time ' + lt + '</small>').addTo(m);
  }

  function build() {
    const top = $('topbar');
    if (top && !$('btn-alliances')) {
      const b = document.createElement('button');
      b.type = 'button';
      b.id = 'btn-alliances';
      b.className = 'tbox';
      b.textContent = '🌐 ALLIANCES';
      b.title = 'Show alliances on a clean globe';
      // Place it in the top bar just right of the logo, left of centre, above the layers panel.
      const logo = top.querySelector('.logo-block');
      if (logo) logo.after(b); else top.prepend(b);
      b.addEventListener('click', enter);
    }
    if (!$('al-ui')) {
      const ui = document.createElement('div');
      ui.id = 'al-ui';
      ui.innerHTML = '<div class="al-top"><span class="al-title">ALLIANCES</span><button type="button" class="al-btn" data-kind="military">MILITARY ALLIANCES</button><button type="button" class="al-btn" data-kind="economic">ECONOMIC ALLIANCES</button><button type="button" class="al-btn al-back" id="al-back">✕ BACK TO DASHBOARD</button></div>'
        + '<div class="al-hint" id="al-hint">Choose military alliances or economic alliances.</div>'
        + '<div class="al-legend" id="al-legend"></div><div class="al-clock" id="al-clock"></div>';
      document.body.appendChild(ui);
      ui.querySelectorAll('[data-kind]').forEach((b) => b.addEventListener('click', () => drawKind(b.dataset.kind)));
      window.OSINT_ALLIANCES_EXTRA?.attach?.(ui);
      $('al-back').addEventListener('click', exit);
      // Keep the hint under the buttons. It used to be placed at a fixed height and covered the
      // INTERNATIONAL ORGANISATIONS and BACK TO DASHBOARD buttons once the buttons wrapped.
      const hint = ui.querySelector('#al-hint');
      const topRow = ui.querySelector('.al-top');
      if (hint && topRow && hint.parentNode !== topRow) topRow.appendChild(hint);
    }
    const wait = setInterval(() => {
      const m = map();
      if (!m) return;
      clearInterval(wait);
      m.getCanvas().addEventListener('click', (ev) => {
        if (!active) return;
        ev.stopPropagation();
        const rect = m.getCanvas().getBoundingClientRect();
        if (window.OSINT_ALLIANCES_EXTRA?.orgMode) { window.OSINT_ALLIANCES_EXTRA.orgClick({ point: { x: ev.clientX - rect.left, y: ev.clientY - rect.top }, lngLat: m.unproject([ev.clientX - rect.left, ev.clientY - rect.top]) }); return; }
        if (!kind) return;
        onMapClick({ point: { x: ev.clientX - rect.left, y: ev.clientY - rect.top }, lngLat: m.unproject([ev.clientX - rect.left, ev.clientY - rect.top]) });
      }, true);
      m.on('style.load', () => { if (active) { saved = null; hideMapLayers(); if (kind) drawKind(kind); else drawNight(); } });
    }, 300);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && active) exit(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
  window.OSINT_ALLIANCES = { enter, exit, drawKind, memberships, loadCountries, get countries() { return countries; }, setKind(k) { kind = k; }, renderLegend, get active() { return active; }, get kind() { return kind; } };
})();
