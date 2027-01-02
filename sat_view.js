(() => {
  'use strict';

  const GIBS_LAYERS = {
    viirs_true: {
      label: 'VIIRS NOAA-20 True Color (Latest)',
      url: () => 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_CorrectedReflectance_TrueColor/default/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg',
      maxzoom: 9,
      note: 'Direct NASA GIBS daily true-color swath (latest available pass).',
    },
    night_lights: {
      label: 'VIIRS Black Marble (Night Lights)',
      url: () => 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png',
      maxzoom: 8,
      note: 'NASA Black Marble nighttime illumination composite.',
    },
    modis_date: {
      label: 'MODIS Terra True Color (By Date)',
      url: (d) => `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/MODIS_Terra_CorrectedReflectance_TrueColor/default/${d}/GoogleMapsCompatible_Level9/{z}/{y}/{x}.jpg`,
      maxzoom: 9,
      note: 'Historical MODIS Terra daily archive — select any past date.',
    },
    blue_marble: {
      label: 'Blue Marble Next Generation',
      url: () => 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_NextGeneration/default/GoogleMapsCompatible_Level8/{z}/{y}/{x}.jpeg',
      maxzoom: 8,
      note: 'Cloud-free global composite baseline.',
    },
  };

  const SAT_AOIS = {
    niger: { label: 'Niger State / NW Nigeria', center: [6.1, 9.93], zoom: 7, bbox: [4.0, 9.0, 7.6, 13.5] },
    hormuz: { label: 'Strait of Hormuz', center: [56.27, 26.57], zoom: 7, bbox: [55.2, 25.6, 57.5, 27.4] },
    ukraine: { label: 'Donetsk / Eastern Ukraine', center: [37.8, 48.0], zoom: 7, bbox: [36.5, 47.0, 39.0, 49.5] },
    sudan: { label: 'El Obeid / Kordofan', center: [30.22, 13.18], zoom: 7, bbox: [28.8, 12.0, 31.6, 14.3] },
    global: { label: 'Global View', center: [20, 15], zoom: 2, bbox: [-20, -20, 60, 45] },
  };

  let satMap = null;
  let satReady = false;
  let issTimer = null;
  let activeGibs = 'viirs_true';
  let activeDate = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  let lastStacScenes = [];

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function initSatMap() {
    if (satMap || typeof window.mapboxgl === 'undefined') return;
    const token = window.OSINT_CONFIG?.mapboxToken;
    if (!token) return;
    mapboxgl.accessToken = token;

    satMap = new mapboxgl.Map({
      container: 'sat-map',
      style: 'mapbox://styles/mapbox/dark-v11',
      center: [20, 15],
      zoom: 2.2,
      projection: 'globe',
    });
    satMap.addControl(new mapboxgl.NavigationControl({ showCompass: true }), 'bottom-right');

    satMap.on('load', () => {
      try {
        satMap.setFog({
          color: 'rgb(2,8,20)',
          'high-color': 'rgb(5,12,30)',
          'horizon-blend': 0.02,
          'space-color': 'rgb(2,4,12)',
          'star-intensity': 0.9,
        });
      } catch { /* ignore */ }

      applyGibsLayer();

      satMap.addSource('sat-iss', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      satMap.addLayer({
        id: 'sat-iss-ring',
        type: 'circle',
        source: 'sat-iss',
        paint: { 'circle-radius': 16, 'circle-color': '#00ff41', 'circle-opacity': 0.18, 'circle-stroke-width': 1.5, 'circle-stroke-color': '#00ff41' },
      });
      satMap.addLayer({
        id: 'sat-iss-dot',
        type: 'circle',
        source: 'sat-iss',
        paint: { 'circle-radius': 5, 'circle-color': '#00ff41', 'circle-stroke-width': 2, 'circle-stroke-color': '#05070b' },
      });

      satMap.addSource('sat-stac', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      satMap.addLayer({
        id: 'sat-stac-fill',
        type: 'fill',
        source: 'sat-stac',
        paint: { 'fill-color': '#00d4ff', 'fill-opacity': 0.14 },
      });
      satMap.addLayer({
        id: 'sat-stac-line',
        type: 'line',
        source: 'sat-stac',
        paint: { 'line-color': '#00d4ff', 'line-width': 1.6 },
      });

      satReady = true;
    });
  }

  function applyGibsLayer() {
    if (!satMap) return;
    const cfg = GIBS_LAYERS[activeGibs] || GIBS_LAYERS.viirs_true;
    const tileUrl = cfg.url(activeDate);
    if (satMap.getLayer('gibs-raster')) satMap.removeLayer('gibs-raster');
    if (satMap.getSource('gibs-src')) satMap.removeSource('gibs-src');

    satMap.addSource('gibs-src', {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
      maxzoom: cfg.maxzoom || 9,
      attribution: 'NASA EOSDIS GIBS',
    });
    const beforeId = satMap.getLayer('sat-iss-ring') ? 'sat-iss-ring' : undefined;
    satMap.addLayer(
      {
        id: 'gibs-raster',
        type: 'raster',
        source: 'gibs-src',
        paint: { 'raster-opacity': Number(document.getElementById('sat-opacity')?.value || 0.9) },
      },
      beforeId
    );
    const noteEl = document.getElementById('sat-layer-note');
    if (noteEl) noteEl.textContent = cfg.note;
  }

  async function refreshOrbitTelemetry() {
    try {
      const r = await fetch('/api/live/satellites');
      const d = await r.json();
      if (!r.ok || !d.ok) return;
      if (d.iss) {
        document.getElementById('sat-iss-pos').textContent = `${d.iss.lat.toFixed(2)}°, ${d.iss.lon.toFixed(2)}°`;
        document.getElementById('sat-iss-alt').textContent = `${d.iss.altitude_km} km · ${d.iss.velocity_kmh.toLocaleString()} km/h (${d.iss.visibility})`;
        if (satMap && satReady && satMap.getSource('sat-iss')) {
          satMap.getSource('sat-iss').setData({
            type: 'FeatureCollection',
            features: [{
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [d.iss.lon, d.iss.lat] },
              properties: d.iss,
            }],
          });
        }
      }
      const stEl = document.getElementById('sat-stations');
      if (stEl && Array.isArray(d.stations)) {
        stEl.innerHTML = d.stations
          .slice(0, 6)
          .map((s) => `<div style="display:flex;justify-content:space-between;font-size:8px;padding:2px 0;border-bottom:1px solid var(--border)"><span>${esc(s.name)}</span><span style="color:var(--dim)">${esc((s.epoch || '').slice(0, 16))}Z</span></div>`)
          .join('');
      }
    } catch { /* ignore */ }
  }

  async function searchStacInSatTab() {
    const aoiKey = document.getElementById('satv-aoi').value;
    const aoi = SAT_AOIS[aoiKey] || SAT_AOIS.niger;
    const statusEl = document.getElementById('satv-stac-status');
    if (statusEl) statusEl.textContent = 'Querying CDSE + USGS STAC...';
    if (satMap && aoi.center) satMap.flyTo({ center: aoi.center, zoom: aoi.zoom, speed: 1.2 });

    try {
      const r = await fetch('/api/satellite/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'both', bbox: aoi.bbox, maxCloud: 45, limit: 6 }),
      });
      const d = await r.json();
      lastStacScenes = d.scenes || [];
      if (statusEl) statusEl.textContent = `${lastStacScenes.length} archived scenes found (NOT live video)`;

      if (satMap && satReady && satMap.getSource('sat-stac')) {
        satMap.getSource('sat-stac').setData({
          type: 'FeatureCollection',
          features: lastStacScenes.filter((s) => s.geometry).map((s) => ({
            type: 'Feature',
            geometry: s.geometry,
            properties: { id: s.id },
          })),
        });
      }

      const listEl = document.getElementById('satv-scenes');
      if (listEl) {
        listEl.innerHTML = lastStacScenes.length
          ? lastStacScenes
              .map(
                (s) => `
              <div class="ev inf" style="cursor:default">
                <div class="ev-top">
                  <span class="etag tt">${esc(s.collection || s.source_id)}</span>
                  <span class="ets">${s.cloud_cover_pct !== null && s.cloud_cover_pct !== undefined ? Number(s.cloud_cover_pct).toFixed(0) + '% cloud' : '—'}</span>
                </div>
                <div class="etxt">${esc(s.id)}</div>
                <div class="esrc"><span>Acq: ${esc((s.acquisition_date || '').slice(0, 10))}</span><span>${s.resolution_m ? s.resolution_m + 'm' : ''}</span></div>
              </div>`
              )
              .join('')
          : '<div class="empty-state">No STAC scenes matched cloud filter.</div>';
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `Error: ${err.message}`;
    }
  }

  function open() {
    initSatMap();
    if (satMap) setTimeout(() => satMap.resize(), 60);
    refreshOrbitTelemetry();
    if (issTimer) clearInterval(issTimer);
    issTimer = setInterval(() => {
      const panel = document.getElementById('tv-satellite');
      if (panel && panel.classList.contains('show')) refreshOrbitTelemetry();
    }, 10000);
  }

  function init() {
    document.getElementById('sat-layer-sel')?.addEventListener('change', (e) => {
      activeGibs = e.target.value;
      const dateWrap = document.getElementById('sat-date-wrap');
      if (dateWrap) dateWrap.style.display = activeGibs === 'modis_date' ? 'flex' : 'none';
      if (satMap && satReady) applyGibsLayer();
    });

    document.getElementById('sat-date-inp')?.addEventListener('change', (e) => {
      activeDate = e.target.value || new Date(Date.now() - 86400000).toISOString().slice(0, 10);
      if (satMap && satReady && activeGibs === 'modis_date') applyGibsLayer();
    });

    document.getElementById('sat-opacity')?.addEventListener('input', (e) => {
      if (satMap && satMap.getLayer('gibs-raster')) {
        satMap.setPaintProperty('gibs-raster', 'raster-opacity', Number(e.target.value));
      }
    });

    document.getElementById('satv-aoi')?.addEventListener('change', (e) => {
      const aoi = SAT_AOIS[e.target.value];
      if (satMap && aoi) satMap.flyTo({ center: aoi.center, zoom: aoi.zoom, speed: 1.2 });
    });

    document.getElementById('satv-search-btn')?.addEventListener('click', searchStacInSatTab);

    window.OSINT_SAT = { open };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
