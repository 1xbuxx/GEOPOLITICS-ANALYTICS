// The single layer drawer: every topic is a toggle that draws on the one globe.
(() => {
  'use strict';
  const bridge = window.OSINT_MAP_BRIDGE;
  const space = window.OSINT_SPACE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const badge = (s) => window.OSINT_STATE_BADGE(s);
  const empty = { type: 'FeatureCollection', features: [] };
  const age = (at) => {
    if (!at) return 'never updated';
    const s = Math.max(0, (Date.now() - Date.parse(at)) / 1000);
    return s < 90 ? `${Math.round(s)} s old` : s < 5400 ? `${Math.round(s / 60)} min old` : s < 172800 ? `${Math.round(s / 3600)} h old` : `${Math.round(s / 86400)} d old`;
  };

  // [id, label, icon, colour, default on, style]
  const CORE = [
    ['bases', 'Military bases (all countries)', '📍', '#ef4444', false, 'pin'],
    ['nuclear', 'Nuclear sites / plants', '☢️', '#facc15', false, 'pin'],
    ['minerals', 'Critical minerals', '⛏️', '#d97706', false, 'dot'],
    ['economic', 'Economic centres', '🏙️', '#2dd4bf', false, 'dot'],
    ['chokepoints', 'Chokepoints', '⚓', '#a855f7', true, 'pin'],
    ['ships', 'Ship traffic (Baltic AIS only)', '🚢', '#22d3ee', false, 'dot'],
  ];
  const MORE = [
    ['spaceports', 'Spaceports', '🚀', '#f472b6', false, 'pin'],
    ['cables', 'Undersea cables', '🔌', '#60a5fa', false, 'line'],
    ['datacenters', 'Data centres', '🖥️', '#818cf8', false, 'dot'],
    ['flows', 'Displacement flows (annual)', '🧭', '#38bdf8', true, 'arc'],
    ['natural', 'Natural / climate events', '🌪️', '#fb923c', false, 'dot'],
    ['alerts', 'Weather / disaster alerts', '⚠️', '#f97316', false, 'dot'],
    ['internet', 'Internet disruption', '📡', '#e879f9', false, 'pin'],
    ['firms', 'Thermal heat · NASA FIRMS (delayed hours)', '🌡️', '#ff6b35', false, 'dot'],
  ];
  const ORBIT = [
    ['nasa', 'NASA + partners', '#e879f9', true], ['military', 'Military / recon', '#ff073a', true], ['starlink', 'Starlink', '#e5e7eb', true],
    ['gnss', 'GNSS (GPS/Galileo/GLONASS/BeiDou)', '#fde047', true], ['weather', 'Weather', '#22d3ee', true], ['eo', 'Earth observation', '#34d399', false],
    ['sar', 'SAR radar imaging', '#fb923c', false], ['oneweb', 'OneWeb', '#c4b5fd', false], ['iridium', 'Iridium NEXT', '#f9a8d4', false],
    ['leo', 'All LEO (sample)', '#38bdf8', false], ['meo', 'MEO', '#a3e635', false], ['geo', 'GEO', '#facc15', false],
  ];
  const layers = new Map([...CORE, ...MORE].map(([id, label, icon, color, on, style]) => [id, { id, label, icon, color, on, style, data: null }]));
  let gnss = null;
  let gnssOn = false;
  let nearOn = false;
  let near = null;
  let popup = null;

  const row = (attr, id, on, icon, label) => `<button class="lr" type="button" ${attr}="${id}"><span class="lc${on ? ' on' : ''}"></span><span class="li">${icon}</span><span class="ll">${label}</span><span class="lmeta" id="meta-${id}"></span></button>`;
  document.getElementById('orbit-rows').innerHTML = ORBIT.map(([id, label, color, on]) => row('data-orbit', id, on, `<i class="swatch" style="background:${color}"></i>`, label)).join('');
  document.getElementById('core-rows').innerHTML = CORE.map(([id, label, icon, , on]) => row('data-geo', id, on, icon, label)).join('');
  document.getElementById('more-rows').innerHTML = MORE.map(([id, label, icon, , on]) => row('data-geo', id, on, icon, label)).join('');
  ORBIT.forEach(([id, label, color, on]) => space.register(id, label, color, on));

  const meta = (id, data, count, extra) => {
    const el = document.getElementById(`meta-${id}`);
    if (!el) return;
    el.innerHTML = data?.data_state ? `<b>${count ?? ''}</b> ${badge(data.data_state)}` : '';
    el.closest('.lr').title = data?.data_state ? [data.source, data.fetched_at ? `updated ${data.fetched_at.slice(0, 16)}Z (${age(data.fetched_at)})` : 'never updated', data.dataset_date && `dataset ${data.dataset_date}`, extra, data.error && `last error: ${data.error}`].filter(Boolean).join('\n') : '';
  };

  function pinImage(map, color, name) {
    if (map.hasImage(name)) return;
    const c = document.createElement('canvas');
    c.width = 28; c.height = 40;
    const x = c.getContext('2d');
    x.fillStyle = color; x.strokeStyle = '#05070b'; x.lineWidth = 2;
    x.beginPath(); x.moveTo(14, 38); x.bezierCurveTo(2, 22, 2, 18, 2, 14); x.arc(14, 14, 12, Math.PI, 0); x.bezierCurveTo(26, 18, 26, 22, 14, 38); x.fill(); x.stroke();
    x.fillStyle = '#ffffff'; x.beginPath(); x.arc(14, 14, 4.5, 0, 7); x.fill();
    map.addImage(name, x.getImageData(0, 0, 28, 40), { pixelRatio: 2 });
  }

  function draw(l) {
    const map = bridge.getMap();
    if (!map || !map.getStyle()) return;
    if (l.style === 'arc') { space.setArcs(l.on && l.data ? l.data.geojson.features : []); return; }
    const src = `geo-${l.id}`;
    const data = l.on && l.data ? l.data.geojson : empty;
    try {
      if (map.getSource(src)) { map.getSource(src).setData(data); return; }
      if (!l.on) return;
      const cluster = ['bases', 'datacenters', 'minerals', 'firms'].includes(l.id);
      map.addSource(src, { type: 'geojson', data, ...(cluster ? { cluster: true, clusterRadius: 34, clusterMaxZoom: 4 } : {}) });
      if (l.style === 'line') {
        map.addLayer({ id: src, type: 'line', source: src, paint: { 'line-color': l.color, 'line-width': 1.1, 'line-opacity': 0.75, 'line-dasharray': [0, 4, 3] } });
        return;
      }
      if (cluster) {
        map.addLayer({ id: `${src}-cluster`, type: 'circle', source: src, filter: ['has', 'point_count'], paint: { 'circle-color': l.color, 'circle-opacity': 0.78, 'circle-radius': ['step', ['get', 'point_count'], 8, 25, 11, 100, 15, 500, 19], 'circle-stroke-width': 1, 'circle-stroke-color': '#ffffff' } });
        map.addLayer({ id: `${src}-count`, type: 'symbol', source: src, filter: ['has', 'point_count'], layout: { 'text-field': ['get', 'point_count_abbreviated'], 'text-size': 10, 'text-allow-overlap': true }, paint: { 'text-color': '#05070b' } });
      }
      const single = ['!', ['has', 'point_count']];
      if (l.style === 'pin') {
        pinImage(map, l.color, `pin-${l.id}`);
        map.addLayer({ id: src, type: 'symbol', source: src, filter: single, layout: { 'icon-image': `pin-${l.id}`, 'icon-anchor': 'bottom', 'icon-allow-overlap': true } });
      } else {
        map.addLayer({ id: src, type: 'circle', source: src, filter: single, paint: { 'circle-radius': l.id === 'ships' ? 3 : 4, 'circle-color': l.color, 'circle-stroke-width': 1, 'circle-stroke-color': '#05070b' } });
      }
    } catch { /* style still loading: redrawn on style.load */ }
  }

  async function load(l) {
    try {
      const r = await fetch(`/api/layers/${l.id}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      l.data = await r.json();
    } catch (err) {
      l.data = l.data ? { ...l.data, data_state: 'cached_last_known', error: err.message } : { data_state: 'stale_gap', error: err.message, geojson: empty, source: '', total: 0 };
    }
    draw(l);
    meta(l.id, l.data, l.data.total, l.data.note);
  }

  // ---------- Navigation interference and nearby aircraft ----------
  function drawExtra(id, data, on, defs) {
    const map = bridge.getMap();
    if (!map || !map.getStyle()) return;
    try {
      const fc = on && data ? data : empty;
      if (map.getSource(id)) { map.getSource(id).setData(fc); return; }
      if (!on) return;
      map.addSource(id, { type: 'geojson', data: fc });
      map.addLayer({ id, source: id, ...defs });
    } catch { /* style still loading */ }
  }
  const drawGnss = () => drawExtra('geo-navint', gnss?.interference.geojson, gnssOn, { type: 'fill', paint: { 'fill-color': ['match', ['get', 'level'], 'high', '#ef4444', '#f59e0b'], 'fill-opacity': 0.45 } });
  const drawNear = () => drawExtra('geo-acnear', near?.geojson, nearOn, { type: 'circle', paint: { 'circle-radius': 3.5, 'circle-color': '#fbbf24', 'circle-stroke-width': 1, 'circle-stroke-color': '#05070b' } });

  async function loadGnss() {
    try {
      gnss = await (await fetch('/api/space/gnss')).json();
    } catch {
      if (gnss) gnss.interference.data_state = 'cached_last_known';
      else return meta('navint', { data_state: 'stale_gap', source: 'GPSJam' }, 0);
    }
    drawGnss();
    const i = gnss.interference;
    meta('navint', i, i.high + i.medium, `${i.note} GPS satellites: ${gnss.gps_health.total} in almanac, unhealthy PRN: ${gnss.gps_health.unhealthy_prns.join(', ') || 'none'} (${gnss.gps_health.data_state}). Spoofing: no public source.`);
  }

  async function loadNear() {
    const map = bridge.getMap();
    if (!nearOn || !map) return;
    const c = map.getCenter();
    try {
      const d = await (await fetch(`/api/live/aircraft?mode=point&lat=${c.lat.toFixed(2)}&lon=${c.lng.toFixed(2)}&dist=250`)).json();
      near = { geojson: { type: 'FeatureCollection', features: (d.aircraft || []).map((a) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [a.lon, a.lat] }, properties: { name: a.callsign, detail: `${a.type || 'type unknown'} · ${a.alt_ft ?? '—'} ft · ${a.speed_kt ?? '—'} kt` } })) } };
      drawNear();
      meta('acnear', { data_state: d.data_state, source: d.source, fetched_at: d.fetched_at }, d.total, '250 nm around the map centre at the time of loading');
    } catch {
      meta('acnear', { data_state: near ? 'cached_last_known' : 'stale_gap', source: 'adsb.lol' }, 0);
    }
  }

  function redraw() {
    layers.forEach(draw);
    drawGnss();
    drawNear();
  }

  function pick(e) {
    const map = bridge.getMap();
    const ids = [...layers.keys()].map((k) => `geo-${k}`).concat('geo-acnear', 'geo-navint').filter((id) => map.getLayer(id));
    const clusters = ['bases', 'datacenters', 'minerals', 'firms'].map((k) => `geo-${k}-cluster`).filter((id) => map.getLayer(id));
    if (!ids.length && !clusters.length) return false;
    const f = map.queryRenderedFeatures(e.point, { layers: ids.concat(clusters) })[0];
    if (!f) return false;
    if (f.properties.cluster) {
      map.easeTo({ center: f.geometry.coordinates, zoom: Math.min(6, map.getZoom() + 2) });
      return true;
    }
    const id = f.layer.id.replace('geo-', '');
    const l = layers.get(id);
    const state = l?.data || (id === 'navint' ? gnss?.interference : { data_state: 'live_feed', source: 'adsb.lol' });
    const title = id === 'navint' ? `Navigation interference: ${f.properties.level}` : f.properties.name;
    const detail = id === 'navint' ? `${f.properties.bad} of ${f.properties.good + f.properties.bad} aircraft reported low accuracy on ${gnss.interference.dataset_date}. Not confirmed spoofing.` : f.properties.detail;
    popup?.remove();
    popup = new maplibregl.Popup({ maxWidth: '300px' }).setLngLat(f.geometry.type === 'Point' ? f.geometry.coordinates : e.lngLat)
      .setHTML(`<div class="pt">${esc(title)} ${badge(state.data_state)}</div><div class="pd">${esc(detail)}<br><small>${esc(state.source)}${state.fetched_at ? ' · ' + esc(age(state.fetched_at)) : ''}</small></div>`).addTo(map);
    return true;
  }

  // ---------- Events ----------
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#lp, #lp-right')) return;
    const orbit = e.target.closest('[data-orbit]');
    if (orbit) orbit.querySelector('.lc').classList.toggle('on', space.toggle(orbit.dataset.orbit));
    const geo = e.target.closest('[data-geo]');
    if (geo) {
      const l = layers.get(geo.dataset.geo);
      l.on = !l.on;
      geo.querySelector('.lc').classList.toggle('on', l.on);
      if (l.on) load(l);
      else draw(l);
    }
    if (e.target.closest('[data-extra="navint"]')) {
      gnssOn = !gnssOn;
      e.target.closest('[data-extra]').querySelector('.lc').classList.toggle('on', gnssOn);
      drawGnss();
    }
    if (e.target.closest('[data-extra="acnear"]')) {
      nearOn = !nearOn;
      e.target.closest('[data-extra]').querySelector('.lc').classList.toggle('on', nearOn);
      if (nearOn) loadNear();
      else drawNear();
    }
    if (e.target.closest('#btn-nigeria')) {
      bridge.getMap()?.flyTo({ center: [8, 9.5], zoom: 5 });
      document.dispatchEvent(new CustomEvent('hud:focus', { detail: 'nigeria' }));
    }
  });

  function syncStatus() {
    for (const [id, m] of space.modules) {
      meta(id, m.on ? { ...m.meta, data_state: m.meta.data_state } : null, m.meta.total > m.meta.shown ? `${m.meta.shown}/${m.meta.total}` : m.meta.shown, m.meta.rule);
    }
    for (const [key, id] of [['ev', 'live-ev'], ['eq', 'live-eq'], ['ac', 'live-ac']]) {
      const f = window.OSINT_FEEDS?.[key];
      if (f?.state) meta(id, { data_state: f.state, source: f.source, fetched_at: f.at }, f.count);
    }
  }
  document.addEventListener('hud:space', syncStatus);
  setInterval(syncStatus, 2000);

  const map = bridge.getMap();
  if (map) {
    map.on('style.load', redraw);
    // Animated "wire" dashes on the cable layer.
    const steps = [[0, 4, 3], [1, 4, 2], [2, 4, 1], [3, 4, 0], [0, 1, 3, 3], [0, 2, 3, 2], [0, 3, 3, 1]];
    let n = 0;
    setInterval(() => { if (layers.get('cables').on && map.getLayer('geo-cables')) map.setPaintProperty('geo-cables', 'line-dasharray', steps[n = (n + 1) % steps.length]); }, 120);
  }
  layers.forEach((l) => { if (l.on) load(l); });
  loadGnss();
  setInterval(() => layers.forEach((l) => { if (l.on) load(l); }), 60000);
  setInterval(loadGnss, 30 * 60000);
  setInterval(loadNear, 20000);
  window.OSINT_LAYERS = { pick, redraw, layers };
})();
