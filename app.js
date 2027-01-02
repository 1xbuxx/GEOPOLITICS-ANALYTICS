(() => {
  'use strict';

  const STORAGE_KEY = 'osint_hud_custom_snapshot_v1';
  const CFG = window.OSINT_CONFIG || {};
  const initialLoad = loadInitialData();
  let DATA = initialLoad.data;

  const state = {
    tab: 'map',
    style: CFG.defaultStyle || 'satellite',
    layers: {
      ev: false,
      hm: false,
      ng: false,
      bm: false,
      be: false,
      ba: false,
      bf: false,
      nv: false,
      ol: false,
    },
    filters: {
      query: '',
      region: 'all',
      severity: 'all',
    },
    ngSev: 'all',
    baseReg: 'all',
    activeSignalId: null,
    wireRegion: 'all',
    wireTimer: null,
    wireAbort: null,
    isCustomSnapshot: initialLoad.isCustom,
  };

  let map = null;
  let mapReady = false;
  let activePopup = null;
  const layerMap = {
    ev: ['ev-l', 'ev-p'],
    hm: ['hm-l'],
    ng: ['ng-l', 'ng-p'],
    bm: ['bm-l'],
    be: ['be-l'],
    ba: ['ba-l'],
    bf: ['bf-l'],
    nv: ['nv-l'],
    ol: ['ol-l'],
  };
  const clickableLayers = ['ev-l', 'ng-l', 'bm-l', 'be-l', 'ba-l', 'bf-l', 'nv-l', 'ol-l'];

  // ---------- Helpers ----------
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(raw) {
    try {
      const u = new URL(raw);
      return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
    } catch {
      return '#';
    }
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function loadInitialData() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (validateSnapshot(parsed)) {
          return { data: parsed, isCustom: true };
        }
      }
    } catch (e) {
      console.warn('Could not load saved snapshot:', e);
    }
    return { data: clone(window.OSINT_SNAPSHOT), isCustom: false };
  }

  function validateSnapshot(obj) {
    return (
      obj &&
      typeof obj === 'object' &&
      obj.meta &&
      Array.isArray(obj.globalEvents) &&
      Array.isArray(obj.nigeriaZones) &&
      obj.bases &&
      typeof obj.bases === 'object' &&
      Array.isArray(obj.signals)
    );
  }

  function toneColor(tone) {
    const mapTone = {
      r: 'var(--r)',
      a: 'var(--a)',
      g: 'var(--g)',
      t: 'var(--t)',
      p: 'var(--p)',
      o: 'var(--o)',
    };
    return mapTone[tone] || 'var(--g)';
  }

  function sevBadgeStyle(sev) {
    if (sev === 'CRITICAL') return 'background:#2a000a;color:var(--r);border:1px solid var(--r2)';
    if (sev === 'HIGH') return 'background:#1a0d00;color:var(--a);border:1px solid #885000';
    return 'background:#001520;color:var(--t);border:1px solid #005870';
  }

  function toGeoJSON(items, coordKey, mapProps) {
    return {
      type: 'FeatureCollection',
      features: (items || []).map((item) => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: item[coordKey] },
        properties: mapProps ? mapProps(item) : item,
      })),
    };
  }

  function formatGdeltDate(seendate) {
    if (!seendate || seendate.length < 15) return 'RECENT';
    // GDELT format: YYYYMMDDTHHMMSSZ
    const y = seendate.slice(0, 4);
    const m = seendate.slice(4, 6);
    const d = seendate.slice(6, 8);
    const hh = seendate.slice(9, 11);
    const mm = seendate.slice(11, 13);
    return `${y}-${m}-${d} ${hh}:${mm}Z`;
  }

  // ---------- Render Static/Snapshot UI ----------
  function renderHeaderAndMeta() {
    const meta = DATA.meta || {};
    document.getElementById('brand-title').textContent = meta.title || 'OSINT HUD';
    document.dispatchEvent(new CustomEvent('hud:meta'));
  }

  function renderAnalystScores() {
    const el = document.getElementById('analyst-scores');
    el.innerHTML = (DATA.analystScores || [])
      .map((s) => {
        const pct = Math.max(0, Math.min(100, Number(s.pct) || 0));
        const col = toneColor(s.tone);
        return `
          <div class="hr">
            <span class="hl v${esc(s.tone)}">${esc(s.label)}</span>
            <div class="hbw"><div class="hb" style="width:${pct}%;background:${col}"></div></div>
            <span class="hpct v${esc(s.tone)}">${pct}%</span>
          </div>`;
      })
      .join('');
  }

  function renderTollsAndEscalation() {
    document.getElementById('tolls-list').innerHTML = (DATA.reportedTolls || [])
      .map((t) => {
        const pct = Math.max(0, Math.min(100, Number(t.pct) || 0));
        return `
          <div class="crow">
            <span>${esc(t.flag)}</span>
            <span class="cn">${esc(t.label)}</span>
            <span class="cv v${esc(t.tone)}">${esc(t.value)}</span>
          </div>
          <div class="bar"><div class="bf" style="width:${pct}%;background:${toneColor(t.tone)}"></div></div>`;
      })
      .join('');

    const score = Math.max(0, Math.min(100, Number(DATA.meta?.escalationScore ?? 0)));
    const circ = 113.1;
    const offset = circ * (1 - score / 100);
    const ring = document.getElementById('esc-ring');
    const color = score >= 75 ? '#ff073a' : score >= 50 ? '#ffb800' : '#00ff41';
    const cls = score >= 75 ? 'vr' : score >= 50 ? 'va' : 'vg';
    ring.style.strokeDashoffset = offset.toFixed(1);
    ring.style.stroke = color;
    const pctEl = document.getElementById('esc-pct');
    pctEl.textContent = `${score}%`;
    pctEl.className = `rn ${cls}`;
    const lblEl = document.getElementById('esc-label');
    lblEl.textContent = DATA.meta?.escalationLabel || (score >= 75 ? 'CRITICAL' : score >= 50 ? 'ELEVATED' : 'GUARDED');
    lblEl.className = `rr ${cls}`;
    document.getElementById('esc-note').textContent = (DATA.meta?.escalationNote || 'ESCALATION JUDGEMENT').toUpperCase();
  }

  function renderTimezoneSkeleton() {
    document.getElementById('tz-list').innerHTML = (DATA.timezones || [])
      .map(
        (tz) => `
          <div class="tzr">
            <span class="tzn">${esc(tz.label)}</span>
            <span class="tzv" id="${esc(tz.id)}">--:--</span>
            <span class="tzf">${esc(tz.flag || '')}</span>
          </div>`
      )
      .join('');
  }

  function renderAircraftLinks() {
    document.getElementById('aircraft-links').innerHTML = (DATA.aircraftLinks || [])
      .map(
        (link) => `
          <a class="link-card" href="${esc(safeUrl(link.url))}" target="_blank" rel="noopener noreferrer">
            <div class="link-card-title">▶ ${esc(link.label)}</div>
            <div class="link-card-desc">${esc(link.desc)}</div>
            <div class="link-card-cta">OPEN ADS-B EXCHANGE ↗</div>
          </a>`
      )
      .join('');
  }

  function renderVesselJumps() {
    document.getElementById('vessel-jumps').innerHTML = (DATA.chokepoints || [])
      .map(
        (cp) =>
          `<button class="pill-btn" type="button" data-fly-layer="nv" data-fly-id="${esc(cp.id)}">${esc(cp.n)}</button>`
      )
      .join('');
  }

  function renderNigeriaCards() {
    const zones = (DATA.nigeriaZones || []).filter(
      (z) => state.ngSev === 'all' || z.sev === state.ngSev
    );
    document.getElementById('ngg').innerHTML = zones.length
      ? zones
          .map(
            (z) => `
              <article class="ngc" style="border-left-color:${esc(z.col)}" data-fly-layer="ng" data-fly-id="${esc(z.id)}" tabindex="0" role="button">
                <div class="ngz">${esc(z.z)}</div>
                <div class="ngn" style="color:${esc(z.col)}">${esc(z.n)}</div>
                <div class="ngt">${esc(z.t)}</div>
                <div class="ngd">${esc(z.d)}</div>
                <div class="ngs">
                  <span class="ngsb" style="background:#1a000a;color:var(--r)">☠ ${esc(z.cas)}</span>
                  <span class="ngsb" style="${sevBadgeStyle(z.sev)}">${esc(z.sev)}</span>
                  <span class="card-fly">Fly map →</span>
                </div>
              </article>`
          )
          .join('')
      : '<div class="empty-state">No Nigeria zones match the selected severity filter.</div>';
  }

  function renderBases() {
    const keys = Object.keys(DATA.bases || {}).filter(
      (k) => state.baseReg === 'all' || state.baseReg === k
    );
    let totalBases = 0;
    let totalPersonnel = 0;

    const html = keys
      .map((k) => {
        const group = DATA.bases[k];
        if (!group) return '';
        const groupTotal = (group.items || []).reduce((sum, b) => sum + (Number(b.tr) || 0), 0);
        totalBases += (group.items || []).length;
        totalPersonnel += groupTotal;
        return `
          <div class="base-region">
            <div class="base-region-head" style="color:${esc(group.color)}">
              <span>${esc(group.title)}</span>
              <span style="color:var(--dim);font-family:'Share Tech Mono',monospace;font-size:8px">
                ${(group.items || []).length} bases · ~${groupTotal.toLocaleString()} personnel
              </span>
            </div>
            <div class="base-grid">
              ${(group.items || [])
                .map((b) => {
                  const isLost = b.st === 'lost';
                  const stLabel = (b.st || 'active').toUpperCase();
                  const stStyle = isLost
                    ? 'background:#1a000a;color:var(--r);border:1px solid var(--r2)'
                    : b.st === 'expanding'
                      ? 'background:#1a0d00;color:var(--a);border:1px solid #885000'
                      : 'background:#001a06;color:var(--g);border:1px solid var(--g2)';
                  return `
                    <article class="base-card ${isLost ? 'lost' : ''}" data-fly-layer="${esc(k)}" data-fly-id="${esc(b.id)}" tabindex="0" role="button">
                      <div class="base-name" style="color:${esc(isLost ? '#888' : group.color)}">${esc(b.n)}</div>
                      <div class="base-cc">${esc(b.cc)}</div>
                      <div class="base-desc">${esc(b.d)}</div>
                      <div class="base-foot">
                        <span class="ngsb" style="${stStyle}">${esc(stLabel)}</span>
                        <span style="color:var(--dim)">👥 ${Number(b.tr || 0).toLocaleString()}</span>
                        <span style="color:var(--t)">Fly →</span>
                      </div>
                    </article>`;
                })
                .join('')}
            </div>
          </div>`;
      })
      .join('');

    document.getElementById('bases-title').textContent =
      `⭐ US MILITARY BASES — ${totalBases} LISTED (~${totalPersonnel.toLocaleString()} PERSONNEL)`;
    document.getElementById('blist').innerHTML = html;
  }

  // ---------- Signals & Unified Filtering ----------
  function matchesFilters(sig) {
    const { query, region, severity } = state.filters;
    if (region !== 'all' && sig.region !== region) return false;
    if (severity !== 'all' && sig.sev !== severity) return false;
    if (query) {
      const hay = `${sig.tg || ''} ${sig.tx || ''} ${sig.src || ''} ${sig.region || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  }

  // The signal chain shows current headlines (news.js); snapshot signals are no longer listed.
  function renderSignalFeed() {
    document.dispatchEvent(new CustomEvent('hud:filters'));
    applyMapFilters();
  }

  function applyMapFilters() {
    if (!map || !mapReady) return;
    const { region, severity, query } = state.filters;

    // Global events filter (ev-l, ev-p, hm-l)
    const evConds = ['all'];
    if (region !== 'all') evConds.push(['==', ['get', 'region'], region]);
    if (severity !== 'all') evConds.push(['==', ['get', 'severity'], severity]);
    if (query) {
      const q = query.toLowerCase();
      const matchingIds = (DATA.globalEvents || [])
        .filter((e) => `${e.name} ${e.detail} ${e.cas} ${e.region}`.toLowerCase().includes(q))
        .map((e) => e.id);
      evConds.push(['in', ['get', 'id'], ['literal', matchingIds]]);
    }
    const evFilter = evConds.length > 1 ? evConds : null;
    ['ev-l', 'ev-p', 'hm-l'].forEach((lid) => {
      if (map.getLayer(lid)) map.setFilter(lid, evFilter);
    });

    // Nigeria zones filter (ng-l, ng-p)
    const ngConds = ['all'];
    if (region !== 'all' && region !== 'africa') {
      ngConds.push(['==', ['get', 'id'], '__none__']);
    }
    if (severity !== 'all') ngConds.push(['==', ['get', 'sev'], severity]);
    if (query) {
      const q = query.toLowerCase();
      const matchingIds = (DATA.nigeriaZones || [])
        .filter((z) => `${z.n} ${z.z} ${z.t} ${z.d} ${z.cas}`.toLowerCase().includes(q))
        .map((z) => z.id);
      ngConds.push(['in', ['get', 'id'], ['literal', matchingIds]]);
    }
    const ngFilter = ngConds.length > 1 ? ngConds : null;
    ['ng-l', 'ng-p'].forEach((lid) => {
      if (map.getLayer(lid)) map.setFilter(lid, ngFilter);
    });
  }

  // ---------- Map Initialization & Persistent Layers ----------
  function showMapFallback(message) {
    const el = document.getElementById('map');
    // Flat 2D world map when WebGL / Mapbox cannot start (fallback_map.js).
    if (window.OSINT_FLAT_MAP && !window.OSINT_FLAT_MAP.isActive()) {
      try {
        const ok = window.OSINT_FLAT_MAP.show(message, {
          getMap: () => map,
          getData: () => DATA,
          getFilters: () => state.filters,
        });
        if (ok) {
          if (map) { try { map.remove(); } catch {} }
          map = null;
          mapReady = false;
          return;
        }
      } catch (e) {
        console.warn('Flat map fallback failed:', e);
      }
    }
    if (el.querySelector('.map-fallback') || el.querySelector('.flat-map')) return;
    const div = document.createElement('div');
    div.className = 'map-fallback';
    div.innerHTML = `<strong>MAP UNAVAILABLE</strong><p>${esc(message)}</p><p>The Signal Chain and Data Intel remain usable.</p>`;
    el.appendChild(div);
  }

  function webglAvailable() {
    try {
      if (typeof window.maplibregl !== 'undefined' && typeof maplibregl.supported === 'function') {
        return maplibregl.supported();
      }
      const c = document.createElement('canvas');
      return !!(c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl'));
    } catch {
      return false;
    }
  }

  function addAllDataLayers() {
    if (!map) return;

    // 1. Global conflict events + heatmap
    const evGJ = toGeoJSON(DATA.globalEvents, 'coords', (e) => ({
      id: e.id,
      name: e.name,
      region: e.region,
      severity: e.severity,
      cas: e.cas,
      detail: e.detail,
      color: e.color,
      type: e.type,
      zoom: e.zoom || 7,
    }));
    map.addSource('ev', { type: 'geojson', data: evGJ });
    map.addLayer({
      id: 'hm-l',
      type: 'heatmap',
      source: 'ev',
      layout: { visibility: state.layers.hm ? 'visible' : 'none' },
      paint: {
        'heatmap-weight': 1,
        'heatmap-intensity': 1.4,
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0, 'rgba(0,0,0,0)',
          0.3, 'rgba(255,7,58,0.16)',
          1, 'rgba(255,7,58,0.82)',
        ],
        'heatmap-radius': 54,
        'heatmap-opacity': 0.52,
      },
    });
    map.addLayer({
      id: 'ev-p',
      type: 'circle',
      source: 'ev',
      layout: { visibility: state.layers.ev ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 12, 8, 26],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.1,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': ['get', 'color'],
        'circle-stroke-opacity': 0.25,
      },
    });
    map.addLayer({
      id: 'ev-l',
      type: 'circle',
      source: 'ev',
      layout: { visibility: state.layers.ev ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 5.5, 8, 12],
        'circle-color': ['get', 'color'],
        'circle-opacity': 0.94,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#05070b',
        'circle-stroke-opacity': 0.85,
      },
    });

    // 2. Nigeria zones
    const ngGJ = toGeoJSON(DATA.nigeriaZones, 'c', (z) => ({
      id: z.id,
      n: z.n,
      z: z.z,
      t: z.t,
      d: z.d,
      cas: z.cas,
      sev: z.sev,
      col: z.col,
    }));
    map.addSource('ng', { type: 'geojson', data: ngGJ });
    map.addLayer({
      id: 'ng-p',
      type: 'circle',
      source: 'ng',
      layout: { visibility: state.layers.ng ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 14, 8, 28],
        'circle-color': ['get', 'col'],
        'circle-opacity': 0.09,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': ['get', 'col'],
        'circle-stroke-opacity': 0.22,
      },
    });
    map.addLayer({
      id: 'ng-l',
      type: 'circle',
      source: 'ng',
      layout: { visibility: state.layers.ng ? 'visible' : 'none' },
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 6, 8, 13],
        'circle-color': ['get', 'col'],
        'circle-opacity': 0.94,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#05070b',
        'circle-stroke-opacity': 0.85,
      },
    });

    // 3. US bases
    Object.entries(DATA.bases || {}).forEach(([id, group]) => {
      const gj = toGeoJSON(group.items, 'c', (b) => ({
        id: b.id,
        n: b.n,
        cc: b.cc,
        d: b.d,
        st: b.st,
        tr: b.tr,
        color: group.color,
      }));
      map.addSource(id, { type: 'geojson', data: gj });
      map.addLayer({
        id: `${id}-l`,
        type: 'circle',
        source: id,
        layout: { visibility: state.layers[id] ? 'visible' : 'none' },
        paint: {
          'circle-radius': ['case', ['==', ['get', 'st'], 'lost'], 4.5, 6.5],
          'circle-color': ['case', ['==', ['get', 'st'], 'lost'], '#555', group.color],
          'circle-opacity': 0.9,
          'circle-stroke-width': 2,
          'circle-stroke-color': group.color,
          'circle-stroke-opacity': 0.6,
        },
      });
    });

    // 4. Maritime chokepoints
    const nvGJ = toGeoJSON(DATA.chokepoints, 'c');
    map.addSource('nv', { type: 'geojson', data: nvGJ });
    map.addLayer({
      id: 'nv-l',
      type: 'circle',
      source: 'nv',
      layout: { visibility: state.layers.nv ? 'visible' : 'none' },
      paint: {
        'circle-radius': 8,
        'circle-color': '#9d4edd',
        'circle-opacity': 0.88,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#fff',
        'circle-stroke-opacity': 0.5,
      },
    });

    // 5. Oil / gas infrastructure
    const olGJ = toGeoJSON(DATA.oilGas, 'c');
    map.addSource('ol', { type: 'geojson', data: olGJ });
    map.addLayer({
      id: 'ol-l',
      type: 'circle',
      source: 'ol',
      layout: { visibility: state.layers.ol ? 'visible' : 'none' },
      paint: {
        'circle-radius': 7.5,
        'circle-color': '#ffb800',
        'circle-opacity': 0.88,
        'circle-stroke-width': 2,
        'circle-stroke-color': '#05070b',
        'circle-stroke-opacity': 0.85,
      },
    });

    try {
      // Free DEM terrain (AWS Terrarium tiles) + globe sky. No token.
      if (!map.getSource('dem')) {
        map.addSource('dem', {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          encoding: 'terrarium',
          tileSize: 256,
          maxzoom: 15,
          attribution: 'Terrain: Mapzen/AWS Terrarium (SRTM, Copernicus EU-DEM)',
        });
      }
      if (!map.getLayer('hillshade')) {
        const firstSymbol = (map.getStyle().layers || []).find((l) => l.type === 'symbol');
        map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem', paint: { 'hillshade-exaggeration': 0.35, 'hillshade-shadow-color': '#0a1420' } }, firstSymbol && firstSymbol.id);
      }
      map.setTerrain({ source: 'dem', exaggeration: state.style === 'terrain' ? 1.4 : 1.0 });
      if (map.setProjection) map.setProjection({ type: 'globe' });
      if (map.setSky) map.setSky({ 'sky-color': '#020814', 'horizon-color': '#0a1a30', 'fog-color': '#020814', 'sky-horizon-blend': 0.4, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.8, 'atmosphere-blend': 0.6 });
    } catch {
      // Terrain/sky are enhancements; base map must still render.
    }

    mapReady = true;
    applyMapFilters();
    if (typeof renderStacLayer === 'function') renderStacLayer();
  }

  function openFeaturePopup(layer, props, lngLat, zoomTarget) {
    if (!map) return;
    if (activePopup) {
      activePopup.remove();
      activePopup = null;
    }

    const wrap = document.createElement('div');
    if (layer === 'ev') {
      wrap.innerHTML = `
        <div class="pt">${esc(props.name)}</div>
        <div class="ps" style="color:${esc(props.color || '#ffb800')}">${esc((props.region || '').toUpperCase())} · ${esc(props.severity || '')}</div>
        <div class="pd">${esc(props.detail)}</div>
        <div class="pc">☠ ${esc(props.cas)}</div>`;
    } else if (layer === 'ng') {
      wrap.innerHTML = `
        <div class="pt">🇳🇬 ${esc(props.n)}</div>
        <div class="ps" style="color:${esc(props.col || '#ffb800')}">${esc(props.z)} · ${esc(props.t)} · ${esc(props.sev)}</div>
        <div class="pd">${esc(props.d)}</div>
        <div class="pc">☠ ${esc(props.cas)}</div>`;
    } else if (['bm', 'be', 'ba', 'bf'].includes(layer)) {
      wrap.innerHTML = `
        <div class="pt">⭐ ${esc(props.n)}</div>
        <div class="ps" style="color:${esc(props.color || '#00d4ff')}">${esc(props.cc)} · ${esc((props.st || '').toUpperCase())}</div>
        <div class="pd">${esc(props.d)}</div>
        <div style="color:var(--o);font-size:9px;margin-top:4px">👥 ${Number(props.tr || 0).toLocaleString()} personnel</div>`;
    } else if (layer === 'nv') {
      wrap.innerHTML = `
        <div class="pt">⚓ ${esc(props.n)}</div>
        <div class="ps" style="color:var(--p)">MARITIME CHOKEPOINT · ${esc(props.status || '')}</div>
        <div class="pd">${esc(props.d)}</div>`;
    } else if (layer === 'ol') {
      wrap.innerHTML = `
        <div class="pt">🛢️ ${esc(props.n)}</div>
        <div class="ps" style="color:var(--a)">ENERGY INFRASTRUCTURE · ${esc(props.status || '')}</div>
        <div class="pd">${esc(props.d)}</div>`;
    }

    const note = document.createElement('div');
    note.className = 'hud-src';
    note.textContent = ['ev', 'ng'].includes(layer)
      ? 'Live-wire derived — verify with linked reporting'
      : 'Reference geography — status from live layers';
    if (layer === 'nv') {
      const live = window.OSINT_HUD_LIVE?.chokepointLine(props.id);
      note.textContent = 'Status and description are static reference, not live.';
      if (live) note.insertAdjacentHTML('beforeend', '<br>' + live);
    }
    wrap.appendChild(note);

    const zBtn = document.createElement('button');
    zBtn.type = 'button';
    zBtn.className = 'pz';
    zBtn.textContent = '🔍 Zoom in';
    zBtn.addEventListener('click', () => {
      map.flyTo({ center: lngLat, zoom: zoomTarget || 7.5, speed: 1.2, curve: 1.1 });
    });
    wrap.appendChild(zBtn);

    activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '300px' })
      .setLngLat(lngLat)
      .setDOMContent(wrap)
      .addTo(map);
  }

  function bindMapInteractions() {
    map.on('click', (e) => {
      if (!mapReady) return;
      // Live layers (satellites, events, quakes, aircraft) get first claim on a click.
      if (window.OSINT_HUD_LIVE?.handleClick(e)) {
        activePopup?.remove();
        return;
      }
      const activeClickable = clickableLayers.filter((lid) => map.getLayer(lid));
      const features = map.queryRenderedFeatures(e.point, { layers: activeClickable });

      if (features.length > 0) {
        const f = features[0];
        const lid = f.layer.id;
        const baseKey = lid.replace(/-l$/, '');
        const coords = f.geometry?.coordinates || [e.lngLat.lng, e.lngLat.lat];
        const defaultZoom = baseKey === 'ng' ? 8.5 : baseKey === 'ev' ? Number(f.properties.zoom || 7) : 7.5;
        openFeaturePopup(baseKey, f.properties, coords, defaultZoom);
        return;
      }

      // Empty map click: show coordinate + approximate solar local time
      const lng = e.lngLat.lng.toFixed(2);
      const lat = e.lngLat.lat.toFixed(2);
      const off = Math.round(e.lngLat.lng / 15);
      const lt = new Date(Date.now() + off * 3600000);
      const ts = `${String(lt.getUTCHours()).padStart(2, '0')}:${String(lt.getUTCMinutes()).padStart(2, '0')}`;

      if (activePopup) activePopup.remove();
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <div class="pt">📍 ${esc(lat)}°, ${esc(lng)}°</div>
        <div class="pd">Solar local ~${esc(ts)} (UTC${off >= 0 ? '+' : ''}${off})<br>Scroll = zoom · Drag = rotate</div>`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pz';
      btn.textContent = '🔍 Zoom here';
      btn.addEventListener('click', () => map.flyTo({ center: e.lngLat, zoom: 7, speed: 1.2 }));
      wrap.appendChild(btn);

      activePopup = new maplibregl.Popup({ closeButton: true, maxWidth: '220px' })
        .setLngLat(e.lngLat)
        .setDOMContent(wrap)
        .addTo(map);
    });

    map.on('mousemove', (e) => {
      if (!mapReady) return;
      const activeClickable = clickableLayers.filter((lid) => map.getLayer(lid));
      const live = (window.OSINT_HUD_LIVE?.clickable || []).filter((lid) => map.getLayer(lid));
      const features = map.queryRenderedFeatures(e.point, { layers: activeClickable.concat(live) });
      map.getCanvas().style.cursor = features.length ? 'pointer' : '';
    });
  }

  function initMap() {
    if (typeof window.maplibregl === 'undefined') {
      showMapFallback('MapLibre GL JS could not load (check internet connection or script blockers).');
      return;
    }
    if (!webglAvailable()) {
      showMapFallback('Failed to initialize WebGL.');
      return;
    }

    try {
      const styles = DATA.mapStyles || {};
      map = new maplibregl.Map({
        container: 'map',
        style: styles[state.style] || styles.satellite,
        center: CFG.defaultCenter || [20, 15],
        zoom: CFG.defaultZoom ?? 2,
        projection: 'globe',
        // Lighter GPU/memory use on PCs whose browser struggles with WebGL.
        antialias: false,
        fadeDuration: 0,
        maxTileCacheSize: 60,
        pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
      });
      map.addControl(new maplibregl.NavigationControl({ showCompass: true, visualizePitch: true }), 'bottom-right');

      map.on('style.load', () => {
        addAllDataLayers();
      });
      map.on('error', (err) => {
        const msg = String(err?.error?.message || err?.message || err || '');
        console.warn('MapLibre error:', msg);
        if (/webgl/i.test(msg) && !mapReady) showMapFallback(msg);
      });
      const glCanvas = map.getCanvas();
      glCanvas.addEventListener('webglcontextlost', (ev) => {
        // Browsers under graphics/memory pressure drop the WebGL context; the globe then goes blank.
        // Give the browser a moment to restore it, otherwise show the flat map so the view is not empty.
        try { ev.preventDefault(); } catch {}
        setTimeout(() => {
          let lost = true;
          try { const gl = glCanvas.getContext('webgl2') || glCanvas.getContext('webgl'); lost = !gl || gl.isContextLost(); } catch {}
          if (lost && map) showMapFallback('WebGL context lost.');
        }, 4000);
      });
      // If the style never loads and WebGL is gone, fall back to the flat map.
      setTimeout(() => {
        if (!mapReady && map && !webglAvailable()) showMapFallback('Failed to initialize WebGL.');
      }, 8000);
      bindMapInteractions();
    } catch (err) {
      console.error('Map initialization failed:', err);
      showMapFallback(err.message || 'Failed to initialize MapLibre globe.');
    }
  }

  function ensureLayerVisible(key) {
    if (state.layers[key]) return;
    state.layers[key] = true;
    const chk = document.getElementById(`lc-${key}`);
    if (chk) chk.classList.add('on');
    if (!map || !mapReady) return;
    (layerMap[key] || []).forEach((lid) => {
      if (map.getLayer(lid)) map.setLayoutProperty(lid, 'visibility', 'visible');
    });
  }

  function toggleLayer(key) {
    state.layers[key] = !state.layers[key];
    const chk = document.getElementById(`lc-${key}`);
    if (chk) chk.className = `lc${state.layers[key] ? ' on' : ''}`;
    if (!map || !mapReady) return;
    (layerMap[key] || []).forEach((lid) => {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', state.layers[key] ? 'visible' : 'none');
      }
    });
  }

  function setMapStyle(styleKey) {
    const styles = DATA.mapStyles || {};
    if (!styles[styleKey]) return;
    state.style = styleKey;
    document.querySelectorAll('.sbtn').forEach((b) => {
      b.classList.toggle('on', b.dataset.style === styleKey);
    });
    if (!map) return;
    mapReady = false;
    map.setStyle(styles[styleKey]);
    // addAllDataLayers() runs automatically on 'style.load'
  }

  function findTarget(layer, id) {
    if (layer === 'ev') {
      const e = (DATA.globalEvents || []).find((x) => x.id === id);
      if (!e) return null;
      return { coords: e.coords, zoom: e.zoom || 6.8, props: e };
    }
    if (layer === 'ng') {
      const z = (DATA.nigeriaZones || []).find((x) => x.id === id);
      if (!z) return null;
      return { coords: z.c, zoom: 8.5, props: z };
    }
    if (['bm', 'be', 'ba', 'bf'].includes(layer)) {
      const group = DATA.bases?.[layer];
      const b = (group?.items || []).find((x) => x.id === id);
      if (!b) return null;
      return { coords: b.c, zoom: 7.5, props: { ...b, color: group.color } };
    }
    if (layer === 'nv') {
      const cp = (DATA.chokepoints || []).find((x) => x.id === id);
      if (!cp) return null;
      return { coords: cp.c, zoom: 6.5, props: cp };
    }
    if (layer === 'ol') {
      const ol = (DATA.oilGas || []).find((x) => x.id === id);
      if (!ol) return null;
      return { coords: ol.c, zoom: 7.5, props: ol };
    }
    return null;
  }

  function flyToTarget(layer, id) {
    const target = findTarget(layer, id);
    if (!target) return;
    switchTab('map');
    ensureLayerVisible(layer);
    if (!map) {
      if (window.OSINT_FLAT_MAP?.isActive()) window.OSINT_FLAT_MAP.flyTo(target.coords, target.zoom);
      return;
    }
    map.flyTo({ center: target.coords, zoom: target.zoom, speed: 1.3, curve: 1.1 });
    openFeaturePopup(layer, target.props, target.coords, target.zoom + 1);
  }

  function resetGlobeView() {
    if (activePopup) {
      activePopup.remove();
      activePopup = null;
    }
    if (!map && window.OSINT_FLAT_MAP?.isActive()) window.OSINT_FLAT_MAP.resetView();
    if (map) {
      map.flyTo({
        center: CFG.defaultCenter || [20, 15],
        zoom: CFG.defaultZoom ?? 2,
        pitch: 0,
        bearing: 0,
        speed: 1.1,
      });
    }
  }

  // ---------- Tabs & Chrome ----------
  function switchTab(tabId) {
    state.tab = tabId;
    document.querySelectorAll('.tab').forEach((t) => {
      t.classList.toggle('on', t.dataset.tab === tabId);
    });
    document.querySelectorAll('.tv').forEach((v) => {
      v.classList.toggle('show', v.id === `tv-${tabId}`);
    });
    if (tabId === 'map' && map) {
      setTimeout(() => map.resize(), 40);
    }
    if (tabId === 'aircraft') window.OSINT_RADAR?.open();
    if (tabId === 'satellite') window.OSINT_SAT?.open();
    if (tabId === 'gdi' && window.OSINT_GDI) {
      window.OSINT_GDI.open();
    }
  }

  function toggleSidebar(side) {
    const root = document.getElementById('root');
    const cls = side === 'left' ? 'left-collapsed' : 'right-collapsed';
    root.classList.toggle(cls);
    const btn = document.getElementById(`toggle-${side}`);
    const collapsed = root.classList.contains(cls);
    if (side === 'left') btn.textContent = collapsed ? '›' : '‹';
    else btn.textContent = collapsed ? '‹' : '›';
    if (map) setTimeout(() => map.resize(), 220);
  }

  // ---------- Clocks (IANA DST-aware) ----------
  const clockFormatters = {};
  function getTimeInZone(date, zone) {
    try {
      if (!clockFormatters[zone]) {
        clockFormatters[zone] = new Intl.DateTimeFormat('en-GB', {
          timeZone: zone,
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
      }
      return clockFormatters[zone].format(date);
    } catch {
      return '--:--';
    }
  }

  function tick() {
    const now = new Date();
    const utcStr = `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}:${String(now.getUTCSeconds()).padStart(2, '0')} UTC`;
    const utcEl = document.getElementById('utc');
    if (utcEl) {
      utcEl.textContent = utcStr;
    }
    (DATA.timezones || []).forEach((tz) => {
      const el = document.getElementById(tz.id);
      if (el) el.textContent = getTimeInZone(now, tz.zone);
    });
  }

  // ---------- Live Wire (GDELT DOC 2.0 + Fallback) ----------
  function setWireStatus(label, mode) {
    const b = document.getElementById('wire-status');
    b.textContent = label;
    b.className = `ph-b${mode === 'live' ? ' live' : mode === 'warn' ? ' warn' : ''}`;
    const dot = document.getElementById('top-mode-dot');
    dot.className = `ldot${mode === 'live' ? ' live' : mode === 'warn' ? ' warn' : ''}`;
  }

  // GDELT is the only source of this panel. When it fails, say so; the signal chain above has the RSS headlines.
  function renderFallbackWire(reason) {
    setWireStatus('STALE', 'warn');
    document.getElementById('wire-updated').textContent = '—';
    document.getElementById('wire-source').textContent = `${reason || 'Live wire unavailable'} · stale_gap`;
    document.getElementById('nc').textContent = 0;
    document.getElementById('wire').innerHTML = '<div class="empty-state">GDELT unavailable. Current headlines from the other sources are listed above.</div>';
  }

  async function fetchLiveWire() {
    const lw = CFG.liveWire || {};
    if (!lw.enabled || !lw.endpoint) {
      renderFallbackWire('Source: Live wire disabled');
      return;
    }

    if (state.wireAbort) state.wireAbort.abort();
    const controller = new AbortController();
    state.wireAbort = controller;
    const timer = setTimeout(() => controller.abort(), lw.timeoutMs || 8000);

    setWireStatus('FETCH', 'warn');
    document.getElementById('wire-source').textContent = 'Querying GDELT DOC 2.0...';

    const query = lw.queries?.[state.wireRegion] || lw.queries?.all || 'conflict OR ceasefire';
    const params = new URLSearchParams({
      query,
      mode: 'artlist',
      format: 'json',
      maxrecords: String(lw.maxRecords || 18),
      timespan: lw.timespan || '48h',
      sort: 'date',
    });

    try {
      const resp = await fetch(`${lw.endpoint}?${params.toString()}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const rawArticles = Array.isArray(json?.articles) ? json.articles : [];
      // No repeats: drop wire items already shown in the Signal Chain above, and
      // duplicates inside the wire itself. One story appears once on the screen.
      const normT = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 72);
      const shown = new Set([...document.querySelectorAll('#feed .etxt a')].map((a) => normT(a.textContent)));
      const articles = rawArticles.filter((a) => { const k = normT(a.title); if (!k || shown.has(k)) return false; shown.add(k); return true; });
      if (!articles.length) throw new Error('No new articles beyond the Signal Chain');

      setWireStatus('LIVE', 'live');
      document.getElementById('wire-source').textContent = 'Source: GDELT DOC 2.0';
      const now = new Date();
      document.getElementById('wire-updated').textContent =
        `${String(now.getUTCHours()).padStart(2, '0')}:${String(now.getUTCMinutes()).padStart(2, '0')}Z`;
      document.getElementById('nc').textContent = articles.length;

      document.getElementById('wire').innerHTML = articles
        .map((a) => {
          const url = safeUrl(a.url);
          const domain = a.domain || 'source';
          const country = a.sourcecountry ? ` · ${a.sourcecountry}` : '';
          return `
            <div class="ni live">
              <div class="ni-top">
                <span class="etag tg">${esc(domain.toUpperCase().slice(0, 18))}</span>
                <span class="ets">${esc(formatGdeltDate(a.seendate))}</span>
              </div>
              <div class="ntxt">
                <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(a.title || 'Untitled report')}</a>
              </div>
              <div class="nsrc">${esc(domain + country)}</div>
            </div>`;
        })
        .join('');
    } catch (err) {
      if (err.name === 'AbortError') {
        renderFallbackWire('GDELT timeout');
      } else {
        renderFallbackWire(`Source: Offline/blocked (${err.message})`);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Import / Export Snapshot ----------
  function showDataMsg(text, ok) {
    const el = document.getElementById('data-msg');
    el.textContent = text;
    el.style.color = ok ? 'var(--g)' : 'var(--r)';
  }

  function exportSnapshot() {
    const blob = new Blob([JSON.stringify(DATA, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `osint-hud-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showDataMsg('Snapshot exported as JSON.', true);
  }

  function importSnapshotFile(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!validateSnapshot(parsed)) {
          showDataMsg('Invalid JSON schema (requires meta, globalEvents, nigeriaZones, bases, signals).', false);
          return;
        }
        DATA = parsed;
        state.isCustomSnapshot = true;
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(DATA));
        } catch {
          // Storage quota exceeded; still apply in memory
        }
        renderAll();
        if (map) {
          mapReady = false;
          map.setStyle((DATA.mapStyles || {})[state.style] || (DATA.mapStyles || {}).satellite);
        }
        showDataMsg('Custom snapshot imported and saved locally.', true);
      } catch (err) {
        showDataMsg(`Failed to parse JSON: ${err.message}`, false);
      }
    };
    reader.readAsText(file);
  }

  function resetSnapshot() {
    localStorage.removeItem(STORAGE_KEY);
    DATA = clone(window.OSINT_SNAPSHOT);
    state.isCustomSnapshot = false;
    renderAll();
    if (map) {
      mapReady = false;
      map.setStyle((DATA.mapStyles || {})[state.style] || (DATA.mapStyles || {}).satellite);
    }
    showDataMsg('Reverted to built-in data.js snapshot.', true);
  }

  function renderAll() {
    renderHeaderAndMeta();
    renderAnalystScores();
    renderTollsAndEscalation();
    renderTimezoneSkeleton();
    renderAircraftLinks();
    renderVesselJumps();
    renderNigeriaCards();
    renderBases();
    renderSignalFeed();
    tick();
  }

  // ---------- Event Bindings ----------
  function bindEvents() {
    // Tabs
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Sidebars
    document.getElementById('toggle-left').addEventListener('click', () => toggleSidebar('left'));
    document.getElementById('toggle-right').addEventListener('click', () => toggleSidebar('right'));

    // Collapsible floating panels
    document.querySelectorAll('[data-collapse]').forEach((head) => {
      head.addEventListener('click', () => {
        const panel = document.getElementById(head.dataset.collapse);
        panel.classList.toggle('collapsed');
        const caret = head.querySelector('.fp-caret');
        if (caret) caret.textContent = panel.classList.contains('collapsed') ? '▸' : '▾';
      });
    });

    // Layer toggles
    document.querySelectorAll('[data-layer]').forEach((btn) => {
      btn.addEventListener('click', () => toggleLayer(btn.dataset.layer));
    });

    // Map styles
    document.querySelectorAll('.sbtn').forEach((btn) => {
      btn.addEventListener('click', () => setMapStyle(btn.dataset.style));
    });

    // Reset globe view
    document.getElementById('btn-reset-view').addEventListener('click', resetGlobeView);

    // Search & filter controls
    const searchEl = document.getElementById('signal-search');
    searchEl.addEventListener('input', () => {
      state.filters.query = searchEl.value.trim().toLowerCase();
      renderSignalFeed();
    });
    document.getElementById('filter-region').addEventListener('change', (e) => {
      state.filters.region = e.target.value;
      renderSignalFeed();
    });
    document.getElementById('filter-severity').addEventListener('change', (e) => {
      state.filters.severity = e.target.value;
      renderSignalFeed();
    });
    document.getElementById('btn-reset-filters').addEventListener('click', () => {
      state.filters = { query: '', region: 'all', severity: 'all' };
      searchEl.value = '';
      document.getElementById('filter-region').value = 'all';
      document.getElementById('filter-severity').value = 'all';
      state.activeSignalId = null;
      renderSignalFeed();
    });

    // Signal Chain click-to-fly
    document.getElementById('feed').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-signal-id]');
      if (!btn) return;
      const sig = (DATA.signals || []).find((s) => s.id === btn.dataset.signalId);
      if (!sig) return;
      state.activeSignalId = sig.id;
      renderSignalFeed();
      if (sig.target) flyToTarget(sig.target.layer, sig.target.id);
    });

    // Delegated click-to-fly on Nigeria cards, Base cards, Vessel chokepoint jumps
    document.addEventListener('click', (e) => {
      const flyEl = e.target.closest('[data-fly-layer][data-fly-id]');
      if (flyEl) flyToTarget(flyEl.dataset.flyLayer, flyEl.dataset.flyId);
    });
    document.addEventListener('keydown', (e) => {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-fly-layer][data-fly-id]')) {
        e.preventDefault();
        flyToTarget(e.target.dataset.flyLayer, e.target.dataset.flyId);
      }
    });

    // Nigeria severity filter pills
    document.getElementById('ng-sev-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ngsev]');
      if (!btn) return;
      state.ngSev = btn.dataset.ngsev;
      document.querySelectorAll('#ng-sev-filters .pill-btn').forEach((b) => {
        b.classList.toggle('on', b === btn);
      });
      renderNigeriaCards();
    });

    // Bases region filter pills
    document.getElementById('base-region-filters').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-basereg]');
      if (!btn) return;
      state.baseReg = btn.dataset.basereg;
      document.querySelectorAll('#base-region-filters .pill-btn').forEach((b) => {
        b.classList.toggle('on', b === btn);
      });
      renderBases();
    });

    // Live Wire controls
    document.getElementById('wire-region').addEventListener('change', (e) => {
      state.wireRegion = e.target.value;
      fetchLiveWire();
    });
    document.getElementById('btn-wire-refresh').addEventListener('click', fetchLiveWire);

    // Data / shortcuts modal
    const modal = document.getElementById('data-modal');
    document.getElementById('btn-data-modal').addEventListener('click', () => {
      modal.classList.add('show');
    });
    document.getElementById('btn-close-modal').addEventListener('click', () => {
      modal.classList.remove('show');
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) modal.classList.remove('show');
    });
    document.getElementById('btn-export-json').addEventListener('click', exportSnapshot);
    document.getElementById('input-import-json').addEventListener('change', (e) => {
      importSnapshotFile(e.target.files?.[0]);
      e.target.value = '';
    });
    document.getElementById('btn-reset-snapshot').addEventListener('click', resetSnapshot);

    // Global keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      const tag = e.target.tagName;
      const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        if (modal.classList.contains('show')) {
          modal.classList.remove('show');
        } else if (state.tab !== 'map') {
          switchTab('map');
        } else {
          resetGlobeView();
        }
        return;
      }

      if (inInput) return;

      if (e.key === '/') {
        e.preventDefault();
        if (document.getElementById('root').classList.contains('left-collapsed')) toggleSidebar('left');
        searchEl.focus();
      } else if (e.key === '[') {
        toggleSidebar('left');
      } else if (e.key === ']') {
        toggleSidebar('right');
      } else if (e.key === 'r' || e.key === 'R') {
        fetchLiveWire();
      } else if ((e.key === '1' || e.key === '2')) {
        const order = ['map', 'gdi'];
        switchTab(order[Number(e.key) - 1]);
      }
    });
  }

  // ---------- Map Bridge for Global Data Intelligence (STAC footprints) ----------
  let lastStacGJ = null;

  function renderStacLayer() {
    if (!map || !mapReady || !lastStacGJ) return;
    if (map.getSource('stac-fp')) {
      map.getSource('stac-fp').setData(lastStacGJ);
    } else {
      map.addSource('stac-fp', { type: 'geojson', data: lastStacGJ });
      map.addLayer({
        id: 'stac-fp-fill',
        type: 'fill',
        source: 'stac-fp',
        paint: { 'fill-color': '#00d4ff', 'fill-opacity': 0.14 },
      });
      map.addLayer({
        id: 'stac-fp-line',
        type: 'line',
        source: 'stac-fp',
        paint: { 'line-color': '#00d4ff', 'line-width': 1.5, 'line-dasharray': [2, 2] },
      });
    }
  }

  window.OSINT_MAP_BRIDGE = {
    getMap: () => map,
    plotStacFootprints(scenes) {
      const features = (scenes || [])
        .filter((s) => s.geometry)
        .map((s) => ({
          type: 'Feature',
          geometry: s.geometry,
          properties: {
            id: s.id || s.external_id,
            acquisition_date: s.acquisition_date || s.observation_date || '',
            source_id: s.source_id || '',
          },
        }));
      lastStacGJ = { type: 'FeatureCollection', features };
      switchTab('map');
      renderStacLayer();
      if (map && features.length) {
        const bounds = new maplibregl.LngLatBounds();
        const addCoords = (c) => {
          if (typeof c[0] === 'number' && typeof c[1] === 'number') bounds.extend([c[0], c[1]]);
          else if (Array.isArray(c)) c.forEach(addCoords);
        };
        features.forEach((f) => addCoords(f.geometry.coordinates));
        if (!bounds.isEmpty()) map.fitBounds(bounds, { padding: 70, maxZoom: 9 });
      }
    },
    clearStacFootprints() {
      lastStacGJ = null;
      if (!map) return;
      ['stac-fp-fill', 'stac-fp-line'].forEach((lid) => {
        if (map.getLayer(lid)) map.removeLayer(lid);
      });
      if (map.getSource('stac-fp')) map.removeSource('stac-fp');
    },
  };

  // ---------- Boot ----------
  if (window.innerWidth <= 820) {
    document.getElementById('root').classList.add('left-collapsed', 'right-collapsed');
    document.getElementById('toggle-left').textContent = '›';
    document.getElementById('toggle-right').textContent = '‹';
  }

  renderAll();
  bindEvents();
  initMap();
  setInterval(tick, 1000);

  fetchLiveWire();
  const intervalMs = CFG.liveWire?.autoRefreshMs || 0;
  if (intervalMs > 0) {
    state.wireTimer = setInterval(fetchLiveWire, intervalMs);
  }
})();
