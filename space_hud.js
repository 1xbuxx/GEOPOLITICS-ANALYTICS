// Orbital surveillance drawn in space around the globe (canvas overlay), plus raised flow arcs.
// Positions are SGP4 from published elements. Heights are compressed so GEO stays on screen.
(() => {
  'use strict';
  const bridge = window.OSINT_MAP_BRIDGE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const badge = (s) => window.OSINT_STATE_BADGE(s);
  const RAD = Math.PI / 180;
  const canvas = document.getElementById('space-canvas');
  const ctx = canvas.getContext('2d');
  const mods = new Map(); // id -> {on, sats, meta, color, label}
  let arcs = [];
  let selected = null; // {sat, mod}
  let popup = null;
  let track = null;
  let drawn = []; // screen positions of the last frame, for picking
  let cam = null;

  const displayHeight = (altKm) => 0.07 + 0.46 * Math.min(1, Math.log10(1 + Math.max(0, altKm) / 500) / Math.log10(1 + 36000 / 500));
  const vec = (lon, lat) => [Math.cos(lat * RAD) * Math.sin(lon * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lon * RAD)];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

  // Camera model for the Mapbox globe, calibrated each frame against map.project so it matches any zoom.
  function camera(map) {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    const c = map.getCenter();
    const b = map.getBearing() * RAD;
    const p = map.getPitch() * RAD;
    const D = map.transform.cameraToCenterDistance || 1.5 * h;
    const n = vec(c.lng, c.lat);
    const east = [Math.cos(c.lng * RAD), 0, -Math.sin(c.lng * RAD)];
    const north = [-Math.sin(c.lat * RAD) * Math.sin(c.lng * RAD), Math.cos(c.lat * RAD), -Math.sin(c.lat * RAD) * Math.cos(c.lng * RAD)];
    const right = [0, 1, 2].map((i) => east[i] * Math.cos(b) - north[i] * Math.sin(b));
    const up = [0, 1, 2].map((i) => north[i] * Math.cos(b) + east[i] * Math.sin(b));
    // Reference point 25 degrees "up" from the centre gives the globe radius in pixels.
    const th = 25 * RAD;
    const ref = [0, 1, 2].map((i) => n[i] * Math.cos(th) + up[i] * Math.sin(th));
    const refPx = map.project([Math.atan2(ref[0], ref[2]) / RAD, Math.asin(Math.max(-1, Math.min(1, ref[1]))) / RAD]);
    const centre = map.project(c);
    const r = Math.hypot(refPx.x - centre.x, refPx.y - centre.y);
    const s = Math.sin(th);
    const k = 1 - Math.cos(th);
    // Screen radius r = D*(R s) cos-adjusted / depth, solved for R (includes pitch).
    const R = (r * D) / (D * s * Math.cos(p) - r * (k + s * Math.sin(p)));
    if (!Number.isFinite(R) || R <= 0) return null;
    // Camera position relative to the globe centre, in the (right, up, outward) frame.
    const pos = [0, -D * Math.sin(p), R + D * Math.cos(p)];
    const fwd = [0, Math.sin(p), -Math.cos(p)];
    const camUp = [0, Math.cos(p), Math.sin(p)];
    return { w, h, D, R, n, right, up, pos, fwd, camUp, cx: centre.x, cy: centre.y };
  }

  // Project a unit direction at height h (in globe radii). Returns null when hidden behind the Earth.
  function project(u, height) {
    const { R, right, up, n, pos, fwd, camUp, D, cx, cy } = cam;
    const m = R * (1 + height);
    const q = [dot(u, right) * m, dot(u, up) * m, dot(u, n) * m];
    const d = [q[0] - pos[0], q[1] - pos[1], q[2] - pos[2]];
    const depth = dot(d, fwd);
    if (depth <= 0) return null;
    const a = dot(d, d);
    const b = 2 * dot(pos, d);
    const c = dot(pos, pos) - R * R * 0.998;
    const disc = b * b - 4 * a * c;
    if (disc > 0) {
      const t = (-b - Math.sqrt(disc)) / (2 * a);
      if (t > 0 && t < 0.999) return null;
    }
    return [cx + (D * d[0]) / depth, cy - (D * dot(d, camUp)) / depth];
  }

  function position(s, when) {
    try {
      const pv = satellite.propagate(s.rec, when);
      if (!pv?.position) return null;
      const geo = satellite.eciToGeodetic(pv.position, satellite.gstime(when));
      const lat = satellite.degreesLat(geo.latitude);
      const lon = satellite.degreesLong(geo.longitude);
      return [lat, lon, geo.height].every(Number.isFinite) ? { lat, lon, alt: geo.height } : null;
    } catch {
      return null;
    }
  }

  function propagateAll() {
    const now = new Date();
    const before = new Date(now.getTime() - 150000);
    for (const m of mods.values()) {
      if (!m.on) continue;
      for (const s of m.sats) {
        const p = position(s, now);
        const q = position(s, before);
        s.pos = p;
        s.u = p && vec(p.lon, p.lat);
        s.h = p && displayHeight(p.alt);
        s.tu = q && vec(q.lon, q.lat);
        s.th = q && displayHeight(q.alt);
      }
    }
  }

  const slerp = (a, b, t) => {
    const w = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (w < 1e-6) return a;
    const k0 = Math.sin((1 - t) * w) / Math.sin(w);
    const k1 = Math.sin(t * w) / Math.sin(w);
    return [0, 1, 2].map((i) => a[i] * k0 + b[i] * k1);
  };

  function line(points, color, width, alpha) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    let pen = false;
    for (const p of points) {
      if (!p) { pen = false; continue; }
      if (pen) ctx.lineTo(p[0], p[1]);
      else ctx.moveTo(p[0], p[1]);
      pen = true;
    }
    ctx.stroke();
  }

  // Small satellite glyph: central body with two solar-panel wings, coloured by group.
  function drawIcon(x, y, color, k) {
    ctx.save();
    ctx.translate(x, y);
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(5,7,11,.85)';
    ctx.lineWidth = 0.8;
    const bw = 3.2 * k; const bh = 4.2 * k;
    const pw = 5.2 * k; const ph = 3 * k;
    ctx.fillRect(-bw / 2 - 1.2 * k - pw, -ph / 2, pw, ph);
    ctx.strokeRect(-bw / 2 - 1.2 * k - pw, -ph / 2, pw, ph);
    ctx.fillRect(bw / 2 + 1.2 * k, -ph / 2, pw, ph);
    ctx.strokeRect(bw / 2 + 1.2 * k, -ph / 2, pw, ph);
    ctx.beginPath();
    ctx.moveTo(-bw / 2 - 1.2 * k, 0); ctx.lineTo(-bw / 2, 0);
    ctx.moveTo(bw / 2, 0); ctx.lineTo(bw / 2 + 1.2 * k, 0);
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillRect(-bw / 2, -bh / 2, bw, bh);
    ctx.strokeStyle = 'rgba(5,7,11,.85)';
    ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    ctx.restore();
  }

  // Light build: the overlay redraws at most ~30 times a second, and its pixel density is capped,
  // so weak GPUs are not asked to repaint ~1000 satellites with beams 60+ times a second.
  const FRAME_MS = 1000 / 30;
  let lastFrame = -1e9;
  let styleSeen = false;
  function frame(t) {
    requestAnimationFrame(frame);
    if (t - lastFrame < FRAME_MS) return;
    lastFrame = t;
    const map = bridge.getMap();
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    drawn = [];
    // Above zoom 5 the globe flattens into a map and there is no "space" to draw in.
    if (!map || map.getZoom() > 5) return;
    // isStyleLoaded() also turns false whenever source tiles are still loading (for example while the
    // globe auto-rotates), which used to clear the canvas and make the satellites blink off.
    // Only wait for the style before it has ever finished loading.
    try { if (map.isStyleLoaded && map.isStyleLoaded()) styleSeen = true; } catch { /* keep last state */ }
    if (!styleSeen) return;
    cam = camera(map);
    if (!cam) return;

    for (const arc of arcs) {
      const pts = [];
      for (let i = 0; i <= 40; i++) pts.push(project(slerp(arc.a, arc.b, i / 40), Math.sin((Math.PI * i) / 40) * arc.lift));
      line(pts, '#38bdf8', arc.width, 0.55);
      const k = (t / 4000 + arc.phase) % 1;
      const head = [];
      for (let i = 0; i <= 6; i++) {
        const f = Math.max(0, k - 0.12 + i * 0.02);
        head.push(project(slerp(arc.a, arc.b, f), Math.sin(Math.PI * f) * arc.lift));
      }
      line(head, '#ffffff', arc.width + 1, 0.95);
    }

    for (const m of mods.values()) {
      if (!m.on) continue;
      const dense = m.sats.length > 300;
      for (const s of m.sats) {
        if (!s.u) continue;
        const p = project(s.u, s.h);
        const foot = project(s.u, 0);
        if (p && foot) {
          // Torch-like beam: narrow at the satellite, widening toward the ground. Steady, no pulsing.
          const dx = foot[0] - p[0];
          const dy = foot[1] - p[1];
          const len = Math.hypot(dx, dy) || 1;
          const w = dense ? 2.2 : 4.2;
          const nx = (-dy / len) * w;
          const ny = (dx / len) * w;
          const beamA = dense ? 0.07 : m.sats.length > 150 ? 0.1 : 0.18;
          const grad = ctx.createLinearGradient(p[0], p[1], foot[0], foot[1]);
          grad.addColorStop(0, m.color);
          grad.addColorStop(1, m.color);
          ctx.globalAlpha = beamA;
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(p[0], p[1]);
          ctx.lineTo(foot[0] + nx, foot[1] + ny);
          ctx.lineTo(foot[0] - nx, foot[1] - ny);
          ctx.closePath();
          ctx.fill();
          // Ground footprint: small, faint, steady ring with a clear thin outline so it reads as a footprint, not an alarm.
          ctx.beginPath();
          ctx.ellipse(foot[0], foot[1], w, w * 0.45, 0, 0, 7);
          ctx.globalAlpha = dense ? 0.05 : 0.1;
          ctx.fill();
          ctx.globalAlpha = dense ? 0.28 : 0.55;
          ctx.strokeStyle = m.color;
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }
        if (!p) continue;
        if (s.tu) line([project(s.tu, s.th), p], m.color, dense ? 0.7 : 1, dense ? 0.25 : 0.4);
        drawIcon(p[0], p[1], m.color, dense ? 0.62 : 0.9);
        drawn.push({ x: p[0], y: p[1], s, m });
        if (m.label) {
          ctx.font = '10px "IBM Plex Mono", monospace';
          if (s.name === 'International Space Station' || s.name === 'Hubble') ctx.fillText(s.name === 'Hubble' ? 'HST' : 'ISS', p[0] + 8, p[1] - 5);
        }
      }
    }

    if (selected?.sat?.u) {
      // Selected satellite: translucent blue viewing cone down to its ground point.
      const s = selected.sat;
      const p = project(s.u, s.h);
      const foot = project(s.u, 0);
      if (p && foot) {
        const dx = foot[0] - p[0];
        const dy = foot[1] - p[1];
        const len = Math.hypot(dx, dy) || 1;
        const w = Math.max(14, Math.min(46, len * 0.55));
        const nx = (-dy / len) * w;
        const ny = (dx / len) * w;
        const grad = ctx.createLinearGradient(p[0], p[1], foot[0], foot[1]);
        grad.addColorStop(0, 'rgba(56,189,248,0.55)');
        grad.addColorStop(1, 'rgba(56,189,248,0.12)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(foot[0] + nx, foot[1] + ny);
        ctx.lineTo(foot[0] - nx, foot[1] - ny);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(125,211,252,0.8)';
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(foot[0], foot[1], w, w * 0.45, 0, 0, 7);
        ctx.fillStyle = 'rgba(56,189,248,0.22)';
        ctx.fill();
        ctx.stroke();
      }
    }

    if (selected?.path) {
      line(selected.path.map((q) => project(q.u, q.h)), 'rgba(255,255,255,.75)', 1.2, 0.8);
      const p = selected.sat.u && project(selected.sat.u, selected.sat.h);
      if (p) {
        ctx.globalAlpha = 1;
        ctx.strokeStyle = '#7dd3fc';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(p[0], p[1], 10, 0, 7);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // ---------- Details, orbit track and passes ----------
  function orbitOf(s) {
    const periodMin = (2 * Math.PI) / s.rec.no;
    const path = [];
    const ground = [];
    let prev = null;
    let seg = [];
    for (let i = 0; i <= 180; i++) {
      const p = position(s, new Date(Date.now() + (i / 180) * periodMin * 60000));
      if (!p) continue;
      path.push({ u: vec(p.lon, p.lat), h: displayHeight(p.alt) });
      if (prev !== null && Math.abs(p.lon - prev) > 180) { ground.push(seg); seg = []; }
      seg.push([p.lon, p.lat]);
      prev = p.lon;
    }
    ground.push(seg);
    return { periodMin, path, ground: ground.filter((g) => g.length > 1) };
  }

  // Passes above 10 degrees elevation for an observer at the given point, next 24 h, 30 s steps.
  function passes(s, lat, lon) {
    const obs = { latitude: lat * RAD, longitude: lon * RAD, height: 0 };
    const out = [];
    let cur = null;
    for (let t = Date.now(); t < Date.now() + 86400000 && out.length < 4; t += 30000) {
      const when = new Date(t);
      const pv = satellite.propagate(s.rec, when);
      if (!pv?.position) continue;
      const look = satellite.ecfToLookAngles(obs, satellite.eciToEcf(pv.position, satellite.gstime(when)));
      const el = look.elevation / RAD;
      if (el > 10) {
        cur = cur || { start: when, max: el };
        cur.max = Math.max(cur.max, el);
        cur.end = when;
      } else if (cur) {
        out.push(cur);
        cur = null;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  function setTrack(ground) {
    track = { type: 'FeatureCollection', features: ground.map((g) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: g } })) };
    drawTrack();
  }

  function drawTrack() {
    const map = bridge.getMap();
    if (!map || !track || !map.isStyleLoaded()) return;
    if (map.getSource('sat-track')) map.getSource('sat-track').setData(track);
    else {
      map.addSource('sat-track', { type: 'geojson', data: track });
      map.addLayer({ id: 'sat-track-line', type: 'line', source: 'sat-track', paint: { 'line-color': '#ffffff', 'line-width': 1.2, 'line-dasharray': [2, 2], 'line-opacity': 0.8 } });
    }
  }

  function clearSelection() {
    selected = null;
    setTrack([]);
  }

  // ---------- Satellite detail card ----------
  // Owner codes from the CelesTrak SATCAT source list: [country/region, organisation if the code is an organisation].
  const OWNERS = {
    AB: ['Member states', 'Arab Satellite Communications Organization (Arabsat)'], ABS: ['', 'Asia Broadcast Satellite'], AC: ['', 'Asia Satellite Telecommunications Company (AsiaSat)'],
    ALG: ['Algeria', ''], ANG: ['Angola', ''], ARGN: ['Argentina', ''], ARM: ['Armenia', ''], ASRA: ['Austria', ''], AUS: ['Australia', ''], AZER: ['Azerbaijan', ''], BEL: ['Belgium', ''],
    BELA: ['Belarus', ''], BGD: ['Bangladesh', ''], BHR: ['Bahrain', ''], BOL: ['Bolivia', ''], BRAZ: ['Brazil', ''], BUL: ['Bulgaria', ''], BWA: ['Botswana', ''], CA: ['Canada', ''],
    CHBZ: ['China / Brazil', ''], CHLE: ['Chile', ''], CIS: ['Russia (former USSR states)', ''], COL: ['Colombia', ''], CZCH: ['Czech Republic', ''], DEN: ['Denmark', ''], ECU: ['Ecuador', ''],
    EGYP: ['Egypt', ''], ESA: ['Europe (ESA member states)', 'European Space Agency'], EUME: ['Europe', 'EUMETSAT'], EUTE: ['Europe', 'Eutelsat'], FIN: ['Finland', ''], FR: ['France', ''],
    FRIT: ['France / Italy', ''], GER: ['Germany', ''], GLOB: ['', 'Globalstar'], GREC: ['Greece', ''], HRV: ['Croatia', ''], HUN: ['Hungary', ''], IM: ['International', 'Inmarsat'],
    IND: ['India', ''], INDO: ['Indonesia', ''], IRAN: ['Iran', ''], IRAQ: ['Iraq', ''], IRID: ['', 'Iridium'], ISRA: ['Israel', ''], ISS: ['International', 'ISS partnership (NASA, Roscosmos, ESA, JAXA, CSA)'],
    IT: ['Italy', ''], ITSO: ['International', 'Intelsat'], JPN: ['Japan', ''], KAZ: ['Kazakhstan', ''], LAOS: ['Laos', ''], LTU: ['Lithuania', ''], LUXE: ['Luxembourg', ''], MA: ['Morocco', ''],
    MALA: ['Malaysia', ''], MEX: ['Mexico', ''], MNE: ['Montenegro', ''], NATO: ['NATO member states', 'NATO'], NETH: ['Netherlands', ''], NICO: ['', 'New ICO'], NIG: ['Nigeria', ''],
    NKOR: ['North Korea', ''], NOR: ['Norway', ''], NZ: ['New Zealand', ''], O3B: ['', 'O3b (SES)'], ORB: ['', 'ORBCOMM'], PAKI: ['Pakistan', ''], PERU: ['Peru', ''], POL: ['Poland', ''],
    POR: ['Portugal', ''], PRC: ['China', ''], QAT: ['Qatar', ''], RASC: ['', 'RascomStar'], ROC: ['Taiwan', ''], ROM: ['Romania', ''], RP: ['Philippines', ''], RWA: ['Rwanda', ''],
    SAFR: ['South Africa', ''], SAUD: ['Saudi Arabia', ''], SES: ['Luxembourg', 'SES'], SING: ['Singapore', ''], SKOR: ['South Korea', ''], SPN: ['Spain', ''], SVN: ['Slovenia', ''],
    SWED: ['Sweden', ''], SWTZ: ['Switzerland', ''], THAI: ['Thailand', ''], TURK: ['Türkiye', ''], UAE: ['United Arab Emirates', ''], UK: ['United Kingdom', ''], UKR: ['Ukraine', ''],
    US: ['United States', ''], VENZ: ['Venezuela', ''], VTNM: ['Vietnam', ''],
  };
  // Operator and mission are only stated where they follow from the satellite's own name or catalogue group.
  const MISSIONS = [
    [/^STARLINK/i, 'Starlink broadband internet constellation', 'SpaceX'],
    [/^ONEWEB/i, 'OneWeb broadband internet constellation', 'Eutelsat OneWeb'],
    [/^IRIDIUM/i, 'Iridium voice and data communications constellation', 'Iridium Communications'],
    [/^SENTINEL-1/i, 'Copernicus radar imaging (C-band SAR)', 'ESA / European Union (Copernicus)'],
    [/^SENTINEL-2/i, 'Copernicus optical multispectral imaging', 'ESA / European Union (Copernicus)'],
    [/^SENTINEL-3/i, 'Copernicus ocean and land monitoring', 'ESA / European Union (Copernicus)'],
    [/^SENTINEL-5P/i, 'Copernicus atmospheric monitoring', 'ESA / European Union (Copernicus)'],
    [/^SENTINEL-6/i, 'Ocean surface topography (radar altimetry)', 'ESA / EUMETSAT / NASA / NOAA'],
    [/^LANDSAT/i, 'Land imaging', 'USGS / NASA'],
    [/^(TERRA|AQUA)$/i, 'Earth science (MODIS imaging)', 'NASA'],
    [/^AURA$/i, 'Atmospheric chemistry', 'NASA'],
    [/^SUOMI NPP|^NOAA (20|21)/i, 'Weather and Earth observation (VIIRS)', 'NOAA / NASA'],
    [/^GPS B/i, 'GPS navigation', 'US Space Force'],
    [/^GALILEO/i, 'Galileo navigation', 'European Union / ESA'],
    [/^BEIDOU/i, 'BeiDou navigation', ''],
    [/^(GOES|METEOSAT|METOP|HIMAWARI|ELEKTRO|FENGYUN|FY-)/i, 'Weather observation', ''],
    [/^ISS|^INTERNATIONAL SPACE STATION/i, 'Crewed space station', ''],
    [/^TDRS/i, 'Tracking and data relay', 'NASA'],
    [/^HUBBLE/i, 'Space telescope (astrophysics)', 'NASA / ESA'],
  ];
  const GROUP_MISSION = {
    starlink: 'Starlink broadband internet constellation', oneweb: 'OneWeb broadband internet constellation', iridium: 'Iridium communications constellation',
    gnss: 'Satellite navigation', weather: 'Weather observation', eo: 'Earth observation (CelesTrak resource group)', sar: 'Radar imaging (SAR)',
    military: 'Military / reconnaissance (CelesTrak military group)', leo: 'Low Earth orbit object', meo: 'Medium Earth orbit object', geo: 'Geostationary orbit object',
  };
  const SENSORS = [
    [/^SENTINEL-2/i, 'Resolution: 10 m · MSI (multispectral)'],
    [/^SENTINEL-1/i, 'Resolution: 5 × 20 m · C-SAR, IW mode'],
    [/^SENTINEL-3/i, 'Resolution: 300 m · OLCI'],
    [/^LANDSAT [89]/i, 'Resolution: 30 m · OLI (15 m panchromatic)'],
    [/^(TERRA|AQUA)$/i, 'Resolution: 250 m – 1 km · MODIS'],
    [/^SUOMI NPP|^NOAA (20|21)/i, 'Resolution: 375 – 750 m · VIIRS'],
  ];
  // Real imagery from NASA GIBS, only for satellites whose instrument GIBS publishes.
  const PREVIEWS = [
    [/^TERRA$/i, 'MODIS_Terra_CorrectedReflectance_TrueColor', 'MODIS Terra true colour'],
    [/^AQUA$/i, 'MODIS_Aqua_CorrectedReflectance_TrueColor', 'MODIS Aqua true colour'],
    [/^SUOMI NPP$/i, 'VIIRS_SNPP_CorrectedReflectance_TrueColor', 'VIIRS Suomi NPP true colour'],
    [/^SENTINEL-1/i, 'OPERA_L2_Radiometric_Terrain_Corrected_SAR_Sentinel-1', 'Sentinel-1 radar backscatter (OPERA RTC)'],
  ];

  let satcat = null;
  function loadSatcat() {
    if (satcat) return;
    window.OSINT_POLISH_DATA = window.OSINT_POLISH_DATA || {};
    if (window.OSINT_POLISH_DATA.satcat) { satcat = window.OSINT_POLISH_DATA.satcat; return; }
    const el = document.createElement('script');
    el.src = 'runtime_data/polish/satcat.js';
    el.onload = () => { satcat = window.OSINT_POLISH_DATA.satcat || null; if (selected && popup) refreshCard(); };
    document.head.appendChild(el);
  }

  function speedKmS(s) {
    try {
      const pv = satellite.propagate(s.rec, new Date());
      const v = pv?.velocity;
      return v ? Math.hypot(v.x, v.y, v.z) : null;
    } catch { return null; }
  }

  const SAT_ICON = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="7" width="6" height="10" rx="1" fill="#35d0ff"/><rect x="1" y="9" width="6.5" height="6" rx="0.6" fill="#0e7490" stroke="#35d0ff" stroke-width="0.8"/><rect x="16.5" y="9" width="6.5" height="6" rx="0.6" fill="#0e7490" stroke="#35d0ff" stroke-width="0.8"/><path d="M7.5 12h1.5M15 12h1.5" stroke="#35d0ff" stroke-width="1.2"/><path d="M12 7V3.5" stroke="#35d0ff" stroke-width="1.2"/><circle cx="12" cy="3" r="1.2" fill="#35d0ff"/></svg>';

  function cardHtml(s, m, o) {
    const rec = satcat?.records?.[String(s.id)];
    const owner = rec ? OWNERS[rec[0]] : null;
    const named = MISSIONS.find(([re]) => re.test(s.name));
    let country = owner ? owner[0] : '';
    let org = owner ? owner[1] : '';
    if (named && named[2]) org = named[2];
    if (named && /^SENTINEL/.test(s.name.toUpperCase()) && !country) country = 'Europe (ESA member states)';
    if (/^STARLINK/i.test(s.name)) { org = 'SpaceX'; country = country || 'United States'; }
    const mission = named ? named[1] : (s.group ? s.group + (s.note ? ' · ' + s.note : '') : (GROUP_MISSION[m.id] || m.title));
    const sensor = SENSORS.find(([re]) => re.test(s.name));
    const preview = PREVIEWS.find(([re]) => re.test(s.name));
    const speed = speedKmS(s);
    const inc = s.rec?.inclo != null ? (s.rec.inclo * 180 / Math.PI) : (s.omm?.INCLINATION ?? null);
    const intl = s.intl || s.omm?.OBJECT_ID || rec?.[2] || '';
    const orbit = s.orbit || '';
    const epoch = String(s.epoch || '').slice(0, 16).replace('T', ' ');
    const launch = rec?.[1] || '';
    const field = (k, v, cls = '', wide = false) => '<div class="sc-f' + (wide ? ' wide' : '') + '"><div class="sc-k">' + k + '</div><div class="sc-v ' + cls + '">' + v + '</div></div>';
    let previewHtml = '';
    if (preview && s.pos) {
      const day = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
      const lat = Math.max(-80, Math.min(80, s.pos.lat));
      const lon = s.pos.lon;
      const bbox = (lat - 5).toFixed(2) + ',' + (lon - 7.5).toFixed(2) + ',' + (lat + 5).toFixed(2) + ',' + (lon + 7.5).toFixed(2);
      const url = 'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=' + preview[1] + '&CRS=EPSG:4326&BBOX=' + bbox + '&WIDTH=372&HEIGHT=150&FORMAT=image/jpeg&TIME=' + day;
      previewHtml = '<img class="sc-preview" alt="' + esc(preview[2]) + ' around the satellite ground point" src="' + esc(url) + '" onload="if(this.naturalWidth<8){this.nextElementSibling?.remove();this.remove()}" onerror="this.nextElementSibling?.remove();this.remove()"><div class="sc-preview-cap">' + esc(preview[2]) + ' · NASA GIBS · ' + esc(day) + ' · area around the ground point, not necessarily captured at this pass</div>';
    }
    return '<div class="sc-head">'
      + '<div class="sc-kicker">Satellite · ' + esc(m.title) + '</div>'
      + '<div class="sc-name">' + SAT_ICON + '<span>' + esc(s.name) + '</span></div>'
      + '<div class="sc-badges">' + badge(m.meta.data_state) + '<span class="sc-chip">NORAD ' + esc(s.id) + '</span>' + (orbit ? '<span class="sc-chip">' + esc(orbit) + '</span>' : '') + '<span class="sc-chip">Epoch ' + esc(epoch) + 'Z</span></div>'
      + '</div>'
      + (sensor ? '<div class="sc-sensor"><b>' + esc(sensor[1]) + '</b></div>' : '')
      + previewHtml
      + '<div class="sc-grid">'
      + field('Mission', esc(mission), '', true)
      + field('Owner country', esc(country || (rec ? 'Not listed' : (satcat ? 'Unknown' : 'Loading…'))))
      + field('Operator / owner', esc(org || (country ? country + ' (per SATCAT owner code)' : (satcat ? 'Unknown' : 'Loading…'))))
      + field('Launch date', esc(launch || (satcat ? 'Unknown' : 'Loading…')), 'mono')
      + field('International designator', esc(intl || '—'), 'mono')
      + field('Altitude', s.pos ? Math.round(s.pos.alt).toLocaleString() + ' km' : '—', 'mono')
      + field('Speed', speed != null ? speed.toFixed(2) + ' km/s' : '—', 'mono')
      + field('Inclination', inc != null ? Number(inc).toFixed(2) + '°' : '—', 'mono')
      + field('Orbital period', Math.round(o.periodMin) + ' min', 'mono')
      + field('Position now (sub-point)', s.pos ? Math.abs(s.pos.lat).toFixed(2) + '° ' + (s.pos.lat >= 0 ? 'N' : 'S') + ', ' + Math.abs(s.pos.lon).toFixed(2) + '° ' + (s.pos.lon >= 0 ? 'E' : 'W') : '—', 'mono', true)
      + '</div>'
      + '<div class="sc-foot">Position, altitude and speed computed with SGP4 from orbital elements (' + esc(s.source || m.meta.source || 'CelesTrak GP') + '), not direct telemetry. Owner and launch date from CelesTrak SATCAT' + (satcat?.saved_at ? ', saved ' + esc(String(satcat.saved_at).slice(0, 10)) : '') + '.</div>';
  }

  const DAY = 86400000;

  function refreshCard() {
    if (!selected || !popup) return;
    popup.setHTML(cardHtml(selected.sat, selected.mod, selected.orbit));
  }

  function select(s, m) {
    const map = bridge.getMap();
    const o = orbitOf(s);
    selected = { sat: s, mod: m, path: o.path, orbit: o };
    setTrack(o.ground);
    loadSatcat();
    popup?.remove();
    popup = new maplibregl.Popup({ maxWidth: '380px', className: 'sat-card', closeButton: true, offset: 14 }).setLngLat(s.pos ? [s.pos.lon, s.pos.lat] : map.getCenter()).setHTML(cardHtml(s, m, o)).addTo(map);
    popup.on('close', clearSelection);
  }

  function nearest(point, radius) {
    let best = null;
    let dist = radius;
    for (const d of drawn) {
      const v = Math.hypot(d.x - point.x, d.y - point.y);
      if (v < dist) { best = d; dist = v; }
    }
    return best;
  }

  function pick(point) {
    const best = nearest(point, 13);
    if (!best) return false;
    select(best.s, best.m);
    return true;
  }

  const satAt = (point) => Boolean(nearest(point, 13));

  // Hover label for satellites.
  let tip = null;
  function hoverSat(point) {
    const best = nearest(point, 11);
    if (!best) { hoverSatEnd(); return false; }
    const map = bridge.getMap();
    if (!tip) tip = new maplibregl.Popup({ closeButton: false, closeOnClick: false, className: 'sat-tip', offset: 12 });
    const lngLat = best.s.pos ? [best.s.pos.lon, best.s.pos.lat] : map.getCenter();
    tip.setLngLat(lngLat).setHTML('<b>' + esc(best.s.name) + '</b> · ' + esc(best.m.title) + '<br><small>NORAD ' + esc(best.s.id) + ' · click for details</small>').addTo(map);
    return true;
  }
  function hoverSatEnd() { if (tip) { tip.remove(); } }

  // ---------- Loading ----------
  function toSats(id, data) {
    const rows = id === 'nasa'
      ? data.satellites.map((x) => ({ id: x.norad_id, name: x.name, epoch: x.epoch, source: x.source, omm: x.omm, tle1: x.tle1, tle2: x.tle2, group: x.group, note: x.note, role: x.role }))
      : data.satellites.map((x) => ({ id: x.omm.NORAD_CAT_ID, name: x.omm.OBJECT_NAME, epoch: x.omm.EPOCH, orbit: x.orbit, omm: x.omm, intl: x.omm.OBJECT_ID }));
    return rows.map((x) => {
      let rec = null;
      try { rec = x.omm ? satellite.json2satrec(x.omm) : satellite.twoline2satrec(x.tle1, x.tle2); } catch { /* unreadable element set: not plotted */ }
      return { ...x, rec };
    }).filter((x) => x.rec);
  }

  async function load(id) {
    const m = mods.get(id);
    try {
      const r = await fetch(id === 'nasa' ? '/api/live/nasa-satellites' : `/api/space?module=${id}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = await r.json();
      const next = toSats(id, d);
      // A refresh that comes back empty must not wipe satellites that are already on screen.
      if (!next.length && m.sats.length) {
        m.meta = { ...m.meta, data_state: 'cached_last_known' };
        document.dispatchEvent(new CustomEvent('hud:space'));
        return;
      }
      m.sats = next;
      m.meta = { data_state: d.data_state, fetched_at: d.fetched_at, total: d.total, shown: m.sats.length, source: d.source, cap: d.cap, rule: d.rule };
      propagateAll();
    } catch {
      // Keep the last good set but never leave it marked live.
      m.meta = { ...m.meta, data_state: m.sats.length ? 'cached_last_known' : 'stale_gap' };
    }
    document.dispatchEvent(new CustomEvent('hud:space'));
  }

  function register(id, title, color, on) {
    mods.set(id, { id, title, color, on, sats: [], meta: {}, label: id === 'nasa' });
    if (on) load(id);
  }

  function toggle(id) {
    const m = mods.get(id);
    m.on = !m.on;
    if (m.on) load(id);
    else if (selected) popup?.remove();
    document.dispatchEvent(new CustomEvent('hud:space'));
    return m.on;
  }

  function setArcs(features) {
    const max = Math.max(1, ...features.map((f) => f.properties.value));
    arcs = features.map((f, i) => {
      const [p, q] = f.geometry.coordinates;
      const a = vec(p[0], p[1]);
      const b = vec(q[0], q[1]);
      return { a, b, lift: 0.04 + 0.12 * (Math.acos(Math.max(-1, Math.min(1, dot(a, b)))) / Math.PI), width: 0.8 + 2.2 * Math.sqrt(f.properties.value / max), phase: (i * 0.137) % 1, name: f.properties.name };
    });
  }

  // check() compares this camera model with Mapbox's own projection (used to verify placement).
  const check = (points) => points.map(([lon, lat]) => {
    const map = bridge.getMap();
    cam = camera(map);
    const mine = project(vec(lon, lat), 0);
    const real = map.project([lon, lat]);
    return mine ? Math.round(Math.hypot(mine[0] - real.x, mine[1] - real.y)) : 'hidden';
  });
  const screen = () => drawn.map((d) => ({ x: d.x, y: d.y, m: d.m.id, name: d.s.name }));
  window.OSINT_SPACE = { register, toggle, pick, setArcs, check, screen, modules: mods, satAt, hoverSat, hoverSatEnd };
  bridge.getMap()?.on('style.load', drawTrack);
  setInterval(propagateAll, 1000);
  setInterval(() => { for (const m of mods.values()) if (m.on) load(m.id); }, 15 * 60000);
  // Static hosting answers first with the saved satellite copy, then fetches live elements in the
  // background. Reload the affected modules once those live elements are ready.
  document.addEventListener('osint:space-live', (e) => {
    const key = e.detail?.key;
    for (const m of mods.values()) {
      if (!m.on) continue;
      if (key === 'nasa' ? m.id === 'nasa' : key === `space_${m.id}`) load(m.id);
    }
  });
  requestAnimationFrame(frame);
})();
