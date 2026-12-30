(() => {
  'use strict';

  const PRESETS = {
    mil: { label: 'Global Military', mode: 'mil', center: [15, 28], zoom: 2.1 },
    hormuz: { label: 'Hormuz / Persian Gulf', mode: 'point', lat: 26.5, lon: 56.3, dist: 250, center: [56.3, 26.5], zoom: 6 },
    nigeria: { label: 'Nigeria / Sahel', mode: 'point', lat: 10.5, lon: 8.5, dist: 250, center: [8.5, 10.5], zoom: 5.5 },
    ukraine: { label: 'Ukraine / Black Sea', mode: 'point', lat: 46.5, lon: 33.5, dist: 250, center: [33.5, 46.5], zoom: 5.5 },
    redsea: { label: 'Red Sea / Bab al-Mandab', mode: 'point', lat: 15.0, lon: 42.5, dist: 250, center: [42.5, 15.0], zoom: 5.5 },
    med: { label: 'Eastern Med', mode: 'point', lat: 34.5, lon: 32.0, dist: 250, center: [32.0, 34.5], zoom: 5.8 },
    taiwan: { label: 'Taiwan Strait', mode: 'point', lat: 24.2, lon: 120.5, dist: 250, center: [120.5, 24.2], zoom: 6 },
    europe: { label: 'Central Europe', mode: 'point', lat: 50.0, lon: 10.0, dist: 250, center: [10.0, 50.0], zoom: 5.5 },
    usa: { label: 'US East Coast', mode: 'point', lat: 38.5, lon: -77.0, dist: 250, center: [-77.0, 38.5], zoom: 5.5 },
  };

  let radarMap = null;
  let radarReady = false;
  let radarPopup = null;
  let autoTimer = null;
  let currentPreset = 'mil';
  let allAircraft = [];
  let filterText = '';
  let milOnly = false;
  let autoRefresh = true;

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initRadarMap() {
    if (radarMap || typeof window.mapboxgl === 'undefined') return;
    const token = window.OSINT_CONFIG?.mapboxToken;
    if (!token) return;
    mapboxgl.accessToken = token;

    radarMap = new mapboxgl.Map({
      container: 'radar-map',
      style: 'mapbox://styles/mapbox/dark-v11',
      center: [15, 28],
      zoom: 2.1,
    });
    radarMap.addControl(new mapboxgl.NavigationControl({ showCompass: true }), 'bottom-right');

    radarMap.on('load', () => {
      radarMap.addSource('radar-ac', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      radarMap.addLayer({
        id: 'radar-ac-glow',
        type: 'circle',
        source: 'radar-ac',
        paint: {
          'circle-radius': ['case', ['get', 'emergency'], 13, ['get', 'military'], 9, 6],
          'circle-color': ['case', ['get', 'emergency'], '#ff073a', ['get', 'military'], '#ffb800', '#00d4ff'],
          'circle-opacity': 0.22,
        },
      });

      radarMap.addLayer({
        id: 'radar-ac-dot',
        type: 'circle',
        source: 'radar-ac',
        paint: {
          'circle-radius': ['case', ['get', 'emergency'], 6, ['get', 'military'], 4.5, 3.5],
          'circle-color': ['case', ['get', 'emergency'], '#ff073a', ['get', 'military'], '#ffb800', '#00d4ff'],
          'circle-stroke-width': 1.2,
          'circle-stroke-color': '#05070b',
        },
      });

      radarMap.addLayer({
        id: 'radar-ac-lbl',
        type: 'symbol',
        source: 'radar-ac',
        minzoom: 4,
        layout: {
          'text-field': ['get', 'callsign'],
          'text-size': 10,
          'text-offset': [0, 1.2],
          'text-font': ['Open Sans Semibold', 'Arial Unicode MS Bold'],
        },
        paint: {
          'text-color': '#b7d7cc',
          'text-halo-color': '#05070b',
          'text-halo-width': 1,
        },
      });

      radarMap.on('click', 'radar-ac-dot', (e) => {
        const p = e.features[0].properties;
        const coords = e.features[0].geometry.coordinates;
        showAircraftPopup(p, coords);
      });
      radarMap.on('mouseenter', 'radar-ac-dot', () => { radarMap.getCanvas().style.cursor = 'pointer'; });
      radarMap.on('mouseleave', 'radar-ac-dot', () => { radarMap.getCanvas().style.cursor = ''; });

      radarReady = true;
      updateMapData();
    });
  }

  function showAircraftPopup(ac, coords) {
    if (!radarMap) return;
    if (radarPopup) radarPopup.remove();
    const div = document.createElement('div');
    const isMil = ac.military === true || ac.military === 'true';
    const isEmg = ac.emergency === true || ac.emergency === 'true';
    div.innerHTML = `
      <div class="pt">✈️ ${esc(ac.callsign)} ${isMil ? '<span style="color:var(--a)">[MIL]</span>' : ''} ${isEmg ? '<span style="color:var(--r)">[EMG]</span>' : ''}</div>
      <div class="ps" style="color:var(--t)">ICAO: ${esc(ac.hex)} · Type: ${esc(ac.type || '—')} · Reg: ${esc(ac.reg || '—')}</div>
      <div class="pd">
        Altitude: <strong>${ac.alt_ft !== null && ac.alt_ft !== undefined ? Number(ac.alt_ft).toLocaleString() + ' ft' : '—'}</strong><br />
        Speed: <strong>${ac.speed_kt !== null && ac.speed_kt !== undefined ? ac.speed_kt + ' kt' : '—'}</strong> · Heading: <strong>${esc(ac.track)}°</strong><br />
        Squawk: <strong>${esc(ac.squawk || '—')}</strong> · Age: ${ac.seen_s ?? '—'}s
      </div>`;
    radarPopup = new mapboxgl.Popup({ closeButton: true, maxWidth: '260px' })
      .setLngLat(coords)
      .setDOMContent(div)
      .addTo(radarMap);
  }

  function getFilteredAircraft() {
    return allAircraft.filter((a) => {
      if (milOnly && !a.military) return false;
      if (filterText) {
        const hay = `${a.callsign} ${a.reg} ${a.type} ${a.hex} ${a.squawk}`.toLowerCase();
        if (!hay.includes(filterText)) return false;
      }
      return true;
    });
  }

  function updateMapData() {
    const filtered = getFilteredAircraft();
    if (radarMap && radarReady && radarMap.getSource('radar-ac')) {
      radarMap.getSource('radar-ac').setData({
        type: 'FeatureCollection',
        features: filtered.map((a) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [a.lon, a.lat] },
          properties: a,
        })),
      });
    }

    const listEl = document.getElementById('radar-list');
    if (!listEl) return;
    listEl.innerHTML = filtered.length
      ? filtered
          .slice(0, 120)
          .map(
            (a) => `
          <button type="button" class="ev ${a.emergency ? 'hot' : a.military ? 'warn' : 'inf'}" data-ac-hex="${esc(a.hex)}">
            <div class="ev-top">
              <span class="etag ${a.emergency ? 'tr' : a.military ? 'ta' : 'tt'}">${esc(a.callsign)}</span>
              <span class="ets">${esc(a.type || 'AIR')}</span>
            </div>
            <div class="etxt">Alt: ${a.alt_ft !== null ? a.alt_ft.toLocaleString() + ' ft' : '—'} · ${a.speed_kt ?? '—'} kt · ${a.track}°</div>
            <div class="esrc"><span>${esc(a.reg || a.hex)}</span><span class="ev-fly">Track →</span></div>
          </button>`
          )
          .join('')
      : '<div class="empty-state">No aircraft match the current filter in this sector.</div>';
  }

  async function fetchRadar(customCenter = null) {
    const statusEl = document.getElementById('radar-status');
    if (statusEl) statusEl.textContent = 'SCANNING...';

    const p = PRESETS[currentPreset] || PRESETS.mil;
    const qs = new URLSearchParams();
    if (customCenter) {
      qs.set('mode', 'point');
      qs.set('lat', customCenter.lat.toFixed(2));
      qs.set('lon', customCenter.lng.toFixed(2));
      qs.set('dist', '250');
    } else if (p.mode === 'mil') {
      qs.set('mode', 'mil');
    } else {
      qs.set('mode', 'point');
      qs.set('lat', String(p.lat));
      qs.set('lon', String(p.lon));
      qs.set('dist', String(p.dist || 250));
    }

    try {
      const resp = await fetch(`/api/live/aircraft?${qs.toString()}`);
      const data = await resp.json();
      if (!resp.ok || !data.ok) throw new Error(data.error || `HTTP ${resp.status}`);
      allAircraft = data.aircraft || [];

      document.getElementById('radar-total').textContent = data.total ?? allAircraft.length;
      document.getElementById('radar-mil').textContent = data.military_count ?? 0;
      document.getElementById('radar-emg').textContent = data.emergency_count ?? 0;
      if (statusEl) statusEl.innerHTML = `${window.OSINT_STATE_BADGE?.(data.data_state) || esc(data.data_state)} ${esc(data.source)} · ${esc(String(data.fetched_at || '').slice(11, 19))}Z`;
      updateMapData();
    } catch (err) {
      if (statusEl) statusEl.textContent = `ERR: ${err.message} (start node server/index.js)`;
    }
  }

  function open() {
    initRadarMap();
    if (radarMap) setTimeout(() => radarMap.resize(), 60);
    fetchRadar();
    if (autoTimer) clearInterval(autoTimer);
    if (autoRefresh) {
      autoTimer = setInterval(() => {
        const panel = document.getElementById('tv-aircraft');
        if (panel && panel.classList.contains('show')) fetchRadar();
      }, 15000);
    }
  }

  function init() {
    const presetSel = document.getElementById('radar-preset');
    if (presetSel) {
      presetSel.innerHTML = Object.entries(PRESETS)
        .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`)
        .join('');
      presetSel.addEventListener('change', () => {
        currentPreset = presetSel.value;
        const p = PRESETS[currentPreset];
        if (radarMap && p) radarMap.flyTo({ center: p.center, zoom: p.zoom, speed: 1.2 });
        fetchRadar();
      });
    }

    document.getElementById('radar-scan-here')?.addEventListener('click', () => {
      if (radarMap) fetchRadar(radarMap.getCenter());
    });
    document.getElementById('radar-refresh')?.addEventListener('click', () => fetchRadar());
    document.getElementById('radar-search')?.addEventListener('input', (e) => {
      filterText = e.target.value.trim().toLowerCase();
      updateMapData();
    });
    document.getElementById('radar-mil-only')?.addEventListener('change', (e) => {
      milOnly = e.target.checked;
      updateMapData();
    });
    document.getElementById('radar-auto')?.addEventListener('change', (e) => {
      autoRefresh = e.target.checked;
    });

    document.getElementById('radar-list')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ac-hex]');
      if (!btn) return;
      const ac = allAircraft.find((a) => a.hex === btn.dataset.acHex);
      if (!ac || !radarMap) return;
      radarMap.flyTo({ center: [ac.lon, ac.lat], zoom: 8, speed: 1.3 });
      showAircraftPopup(ac, [ac.lon, ac.lat]);
    });

    window.OSINT_RADAR = { open };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
