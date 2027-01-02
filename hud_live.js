(() => {
  'use strict';

  const bridge = window.OSINT_MAP_BRIDGE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');
  const fmt = (iso) => (iso ? new Date(iso).toISOString().replace('T', ' ').slice(0, 16) + 'Z' : '—');
  const day = (d) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).toUpperCase().replace(',', '');
  const STATE_LABEL = { live_feed: 'LIVE', cached_last_known: 'CACHED', fallback_provider: 'FALLBACK', stale_gap: 'STALE / GAP', delayed_feed: 'DELAYED' };
  const badge = (s) => `<span class="dstate ds-${esc(s || 'stale_gap')}" title="${esc(s)}">${STATE_LABEL[s] || 'STALE / GAP'}</span>`;
  window.OSINT_STATE_BADGE = badge;

  const on = { ev: true, eq: false, ac: true };
  const feeds = {
    ev: { label: 'Current events', state: null, count: 0, at: null, source: 'BBC, Al Jazeera, Guardian, NPR' },
    eq: { label: 'Earthquakes M4.5+', state: null, count: 0, at: null, source: 'USGS' },
    ac: { label: 'Military aircraft', state: null, count: 0, at: null, source: 'adsb.lol' },
  };
  window.OSINT_FEEDS = feeds;
  const empty = () => ({ type: 'FeatureCollection', features: [] });
  const gj = { ev: empty(), eq: empty(), ac: empty() };
  const layerIds = { ev: ['hud-ev-ring', 'hud-ev-dot'], eq: ['hud-eq-dot'], ac: ['hud-ac-dot'] };
  const clickable = ['hud-ac-dot', 'hud-ev-dot', 'hud-eq-dot'];
  let popup = null;
  let liveHeadlines = [];
  let choke = null;

  const point = (lon, lat, props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: props });

  async function getJson(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }

  // A failed poll must never leave the old markers looking live.
  function failed(key) {
    feeds[key].state = feeds[key].at ? 'cached_last_known' : 'stale_gap';
    renderStatus();
  }

  // ---------- Map layers (re-added after every style change) ----------
  function addLayers() {
    const map = bridge.getMap();
    if (!map) return;
    for (const k of Object.keys(gj)) {
      if (!map.getSource(`hud-${k}`)) map.addSource(`hud-${k}`, { type: 'geojson', data: gj[k] });
    }
    const add = (def) => { if (!map.getLayer(def.id)) map.addLayer(def); };
    add({ id: 'hud-eq-dot', type: 'circle', source: 'hud-eq', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'mag'], 4.5, 4, 7, 12], 'circle-color': '#8b5cf6', 'circle-opacity': 0.55, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#ffffff' } });
    add({ id: 'hud-ev-ring', type: 'circle', source: 'hud-ev', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'count'], 1, 11, 10, 22], 'circle-color': ['match', ['get', 'severity'], 'HIGH', '#ff073a', '#ffb800'], 'circle-opacity': 0.22 } });
    add({ id: 'hud-ev-dot', type: 'circle', source: 'hud-ev', paint: { 'circle-radius': 5.5, 'circle-color': ['match', ['get', 'severity'], 'HIGH', '#ff073a', '#ffb800'], 'circle-stroke-width': 2, 'circle-stroke-color': '#ffffff' } });
    add({ id: 'hud-ac-dot', type: 'circle', source: 'hud-ac', paint: { 'circle-radius': 3.5, 'circle-color': ['case', ['get', 'emergency'], '#ff073a', '#0284c7'], 'circle-stroke-width': 1, 'circle-stroke-color': '#ffffff' } });
    for (const k of Object.keys(on)) setVisible(k);
  }

  function setVisible(k) {
    const map = bridge.getMap();
    if (!map) return;
    for (const id of layerIds[k]) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on[k] ? 'visible' : 'none');
  }

  const push = (k) => bridge.getMap()?.getSource(`hud-${k}`)?.setData(gj[k]);

  // ---------- Current events / quakes / aircraft ----------
  async function loadEvents() {
    try {
      const d = await getJson('/api/live/globe');
      Object.assign(feeds.ev, { state: d.data_state, at: d.updated_at || d.fetched_at, count: (d.events || []).length });
      gj.ev = { type: 'FeatureCollection', features: (d.events || []).map((e) => point(e.coords[0], e.coords[1], { severity: e.severity, count: e.count, data: JSON.stringify(e) })) };
      push('ev');
      renderStatus();
      return true;
    } catch {
      failed('ev');
      return false;
    }
  }

  async function loadQuakes() {
    try {
      const d = await getJson('/api/live/earthquakes');
      const list = (d.geojson?.features || []).map((f) => point(f.geometry.coordinates[0], f.geometry.coordinates[1], { mag: f.properties.mag, place: f.properties.place, time: f.properties.time, depth: f.geometry.coordinates[2] }));
      Object.assign(feeds.eq, { state: d.data_state, at: d.fetched_at, count: list.length });
      gj.eq = { type: 'FeatureCollection', features: list };
      push('eq');
      renderStatus();
      return true;
    } catch {
      failed('eq');
      return false;
    }
  }

  async function loadAircraft() {
    if (!on.ac) return;
    try {
      const d = await getJson('/api/live/aircraft?mode=mil');
      const list = (d.aircraft || []).map((a) => point(a.lon, a.lat, { callsign: a.callsign, type: a.type, alt: a.alt_ft, kt: a.speed_kt, emergency: Boolean(a.emergency), hex: a.hex }));
      Object.assign(feeds.ac, { state: d.data_state, at: d.fetched_at, count: list.length, source: d.source || 'adsb.lol' });
      gj.ac = { type: 'FeatureCollection', features: list };
      push('ac');
      renderStatus();
    } catch {
      failed('ac');
    }
  }

  // ---------- Slow globe auto-rotation ----------
  const DEG_PER_SEC = 2; // one turn in three minutes
  // A press that moves less than this is a rest or a tap, not a drag.
  const DRAG_SLOP_PX = 6;
  const MAX_ROTATE_ZOOM = 4; // no drifting once the user is looking at a region

  function startRotation(map) {
    let pressed = false;
    let dragging = false;
    let startX = 0;
    let startY = 0;
    let last = performance.now();
    const el = map.getCanvasContainer();
    // Resting a finger, mouse or pointer on the globe does not stop it. It pauses only while the
    // user is actively dragging it, and spins again as soon as the drag ends or the pointer lifts.
    el.addEventListener('pointerdown', (e) => { pressed = true; dragging = false; startX = lastX = e.clientX; startY = lastY = e.clientY; lastMoveAt = performance.now(); }, { passive: true });
    let lastX = 0;
    let lastY = 0;
    let lastMoveAt = 0;
    window.addEventListener('pointermove', (e) => {
      if (!pressed) return;
      if (!dragging && Math.hypot(e.clientX - startX, e.clientY - startY) > DRAG_SLOP_PX) dragging = true;
      if (Math.hypot(e.clientX - lastX, e.clientY - lastY) > 1) { lastMoveAt = performance.now(); }
      lastX = e.clientX;
      lastY = e.clientY;
    }, { passive: true });
    const release = () => { pressed = false; dragging = false; moved = false; };
    let moved = false;
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    map.on('dragstart', (e) => { if (e.originalEvent) { dragging = true; mapDrag = true; lastMoveAt = performance.now(); } });
    // If the pointer rested on the globe first, Mapbox does not start its own drag when the pointer
    // then moves. In that case move the globe by hand while the pointer is held and moving.
    let mapDrag = false;
    let manual = null;
    el.addEventListener('pointerdown', (e) => { mapDrag = false; manual = { x: e.clientX, y: e.clientY, c: map.getCenter(), active: false }; }, { passive: true });
    window.addEventListener('pointermove', (e) => {
      if (!pressed || !manual || mapDrag) return;
      if (!manual.active && Math.hypot(e.clientX - manual.x, e.clientY - manual.y) <= DRAG_SLOP_PX) return;
      manual.active = true;
      dragging = true;
      lastMoveAt = performance.now();
      const a = map.unproject([manual.x - el.getBoundingClientRect().left, manual.y - el.getBoundingClientRect().top]);
      const b = map.unproject([e.clientX - el.getBoundingClientRect().left, e.clientY - el.getBoundingClientRect().top]);
      map.setCenter([manual.c.lng + (a.lng - b.lng), Math.max(-85, Math.min(85, manual.c.lat + (a.lat - b.lat)))]);
    }, { passive: true });
    map.on('dragend', () => { dragging = false; mapDrag = false; });
    const step = (now) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      // Still holding, but no longer moving: treat as resting and keep spinning.
      if (dragging && pressed && performance.now() - lastMoveAt > 350) dragging = false;
      const idle = !dragging && !map.isEasing() && map.getZoom() < MAX_ROTATE_ZOOM
        && !document.querySelector('#map .maplibregl-popup:not(.sat-tip):not(.cz-tip)') && !document.querySelector('.tv.show:not(#tv-map)');
      if (idle) {
        if (pressed && performance.now() - lastMoveAt < 700) { requestAnimationFrame(step); return; }
        const c = map.getCenter();
        map.setCenter([((c.lng + DEG_PER_SEC * dt + 540) % 360) - 180, c.lat]);
      }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ---------- Popups ----------
  function openPopup(lngLat, html) {
    popup?.remove();
    popup = new maplibregl.Popup({ closeButton: true, maxWidth: '320px' }).setLngLat(lngLat).setHTML(html).addTo(bridge.getMap());
  }

  function handleClick(e) {
    const map = bridge.getMap();
    // Satellites (in space) and toggle layers get first claim on a click.
    if (window.OSINT_SPACE?.pick(e.point) || window.OSINT_LAYERS?.pick(e)) { popup?.remove(); return true; }
    const layers = clickable.filter((l) => map.getLayer(l));
    const f = map.queryRenderedFeatures(e.point, { layers })[0];
    if (!f) { popup?.remove(); return false; }
    const p = f.properties;
    const at = f.geometry.coordinates.slice(0, 2);
    if (f.layer.id === 'hud-ev-dot') {
      const ev = JSON.parse(p.data);
      openPopup(at, `<div class="pt">${esc(ev.place)} ${badge(feeds.ev.state)}</div>
        <div class="ps">${esc(ev.count)} headline(s) · ${esc(ev.corroboration)}</div>
        <div class="pd">${ev.headlines.map((h) => `<a href="${esc(safeUrl(h.url))}" target="_blank" rel="noopener noreferrer">${esc(h.title)}</a><br><small>${esc(h.source)} · ${esc(fmt(h.time))}</small>`).join('<br>')}<br><em>Marker sits on the place named in the headline, not an exact incident location.</em></div>`);
    } else if (f.layer.id === 'hud-eq-dot') {
      openPopup(at, `<div class="pt">M${esc(p.mag)} ${badge(feeds.eq.state)}</div><div class="pd">${esc(p.place)}<br>${esc(fmt(new Date(Number(p.time)).toISOString()))} · depth ${esc(Math.round(p.depth))} km<br>Source: USGS</div>`);
    } else {
      openPopup(at, `<div class="pt">✈️ ${esc(p.callsign)} ${badge(feeds.ac.state)}</div><div class="pd">Type ${esc(p.type || '—')} · ICAO ${esc(p.hex)}<br>Alt ${esc(p.alt ?? '—')} ft · ${esc(p.kt ?? '—')} kt<br>As of ${esc(fmt(feeds.ac.at))} · ${esc(feeds.ac.source)}</div>`);
    }
    return true;
  }

  // ---------- Panels, header, ticker ----------
  function renderStatus() {
    const el = document.getElementById('hud-status');
    if (!el) return;
    el.innerHTML = Object.entries(feeds).map(([k, f]) => {
      if (k === 'ac' && !on.ac) return '';
      return `<div class="hud-row"><span>${esc(f.label)}: <b>${f.count}</b></span>${f.state ? badge(f.state) : '…'}</div>
        <div class="hud-src">${esc(f.source)}${f.at ? ' · ' + esc(fmt(f.at)) : ''}</div>`;
    }).join('');
  }

  // ---------- Data Intelligence banner ----------
  async function renderIntelStates() {
    const el = document.getElementById('hud-gdi-states');
    if (!el) return;
    try {
      const d = await getJson('/api/data-states');
      el.innerHTML = 'STORED FEEDS: ' + d.sources.map((s) => `<span title="last live fetch ${esc(fmt(s.last_live_fetch))}${s.last_error ? ' · ' + esc(s.last_error) : ''}">${esc(s.id)} ${badge(s.data_state)}</span>`).join(' ');
    } catch {
      el.innerHTML = `STORED FEEDS: backend not running ${badge('stale_gap')}`;
    }
  }

  // ---------- Boot ----------
  function boot() {
    const q = new URLSearchParams(location.search);
    const map = bridge.getMap();
    if (map) {
      map.on('style.load', addLayers);
      if (map.isStyleLoaded()) addLayers();
      startRotation(map);
      // Optional URL view settings, e.g. ?basemap=street&z=1.3
      map.once('load', () => {
        if (q.get('basemap')) document.querySelector(`.sbtn[data-style="${CSS.escape(q.get('basemap'))}"]`)?.click();
        const box = map.getContainer();
        const fit = Math.log2((Math.min(box.clientWidth, box.clientHeight) * 2 * Math.PI) / (512 * 3.1));
        map.jumpTo({ zoom: Number(q.get('z')) || Math.max(0.6, Math.min(2, fit)) });
      });
    }

    document.querySelectorAll('[data-hud]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.hud;
      on[k] = !on[k];
      b.querySelector('.lc').classList.toggle('on', on[k]);
      setVisible(k);
      if (k === 'ac') loadAircraft();
      renderStatus();
    }));

    document.querySelector('.tab[data-tab="gdi"]')?.addEventListener('click', renderIntelStates);

    renderStatus();
    const retrying = async (load) => { if ((await load()) === false) setTimeout(() => retrying(load), 15000); };
    [loadEvents, loadQuakes].forEach(retrying);
    loadAircraft();
    renderIntelStates();
    setInterval(renderIntelStates, 5 * 60000);
    setInterval(loadEvents, 5 * 60000);
    setInterval(loadQuakes, 5 * 60000);
    setInterval(loadAircraft, 20000);
  }

  window.OSINT_HUD_LIVE = { handleClick, clickable, chokepointLine: () => '' };
  boot();
})();
