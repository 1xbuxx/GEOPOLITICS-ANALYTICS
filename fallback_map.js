
// Flat-map fallback for browsers that cannot start WebGL (the 3D globe needs it).
// Draws a dark equirectangular world map on a 2D canvas from bundled simplified
// country outlines (fallback_world.js, Natural Earth, public domain), plus the
// dashboard's own markers. No tiles, no network and no WebGL needed; works on file://.
// Optional OpenStreetMap street tiles can be switched on with the TILES button;
// if they fail to load, the drawn map stays visible.
(() => {
  'use strict';

  const W = 1440;
  const H = 720;
  const proj = ([lng, lat]) => [((lng + 180) / 360) * W, ((90 - lat) / 180) * H];

  let active = false;
  let root = null;
  let canvas = null;
  let ctx = null;
  let view = { cx: W / 2, cy: H / 2, scale: 1 };
  let baseScale = 1;
  let land = [];
  let markers = [];
  let selected = null;
  let useTiles = false;
  let tileOk = 0;
  let tileFail = 0;
  const tileCache = new Map();
  let api = null;
  let pop = null;

  const css = [
    '.flat-map{position:absolute;inset:0;overflow:hidden;background:radial-gradient(circle at 50% 45%,#0a1422 0%,#04060a 80%);z-index:4;cursor:grab;touch-action:none;user-select:none}',
    '.flat-map.dragging{cursor:grabbing}',
    '.flat-map canvas{position:absolute;inset:0;width:100%;height:100%;display:block}',
    ".flat-map-badge{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:6;font:9px 'Share Tech Mono',monospace;letter-spacing:1.2px;color:#8fb3c9;background:rgba(5,9,15,.82);border:1px solid rgba(0,212,255,.28);padding:4px 10px;border-radius:3px;pointer-events:none;white-space:nowrap;max-width:92%;overflow:hidden;text-overflow:ellipsis}",
    '.flat-map-badge b{color:#00d4ff;font-weight:normal}',
    '.flat-map-ctl{position:absolute;right:12px;bottom:44px;z-index:6;display:flex;flex-direction:column;gap:4px}',
    ".flat-map-ctl button{min-width:30px;height:26px;font:12px 'Share Tech Mono',monospace;color:#cfe8f5;background:rgba(6,11,18,.88);border:1px solid rgba(0,212,255,.35);border-radius:3px;cursor:pointer}",
    '.flat-map-ctl button.wide{padding:0 6px;font-size:8.5px;letter-spacing:1px}',
    '.flat-map-ctl button.on{color:#00d4ff;border-color:#00d4ff}',
    ".flat-map-pop{position:absolute;z-index:7;min-width:170px;max-width:260px;background:rgba(6,10,17,.95);border:1px solid rgba(0,212,255,.4);border-radius:4px;padding:8px 10px;font:10px 'Share Tech Mono',monospace;color:#c9dbe6;box-shadow:0 4px 18px rgba(0,0,0,.6)}",
    '.flat-map-pop .fp-kind{font-size:8px;letter-spacing:1.4px;color:#00d4ff}',
    '.flat-map-pop .fp-name{font-size:11px;color:#fff;margin:3px 0}',
    '.flat-map-pop .fp-detail{color:#8fa6b5;line-height:1.45}',
    '.flat-map-pop button{position:absolute;top:3px;right:5px;background:none;border:0;color:#8fa6b5;cursor:pointer;font-size:11px}',
    '@media (max-width:820px){.flat-map-badge{bottom:46px;font-size:8px}.flat-map-ctl{bottom:76px}}',
  ].join('\n');

  function injectCss() {
    if (document.getElementById('flat-map-css')) return;
    const s = document.createElement('style');
    s.id = 'flat-map-css';
    s.textContent = css;
    document.head.appendChild(s);
  }

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function buildLand() {
    const world = window.OSINT_FLAT_WORLD || [];
    land = [];
    world.forEach((c) => {
      (c.p || []).forEach((poly) => {
        poly.forEach((ring, ri) => {
          let parts = [[]];
          for (let i = 0; i < ring.length; i++) {
            const p = ring[i];
            if (i > 0 && Math.abs(p[0] - ring[i - 1][0]) > 180) parts.push([]);
            parts[parts.length - 1].push(proj(p));
          }
          parts.forEach((pts) => { if (pts.length > 1) land.push({ pts, closed: parts.length === 1, hole: ri > 0 }); });
        });
      });
    });
  }

  function layerOn(key) {
    const chk = document.getElementById('lc-' + key);
    return !!(chk && chk.classList.contains('on'));
  }

  function collectMarkers() {
    const D = (api && api.getData && api.getData()) || window.OSINT_DATA || {};
    const out = [];
    const add = (layer, item, coordKey, name, detail, color, extra) => {
      const c = item[coordKey];
      if (!Array.isArray(c) || typeof c[0] !== 'number') return;
      out.push({ layer, id: item.id, lng: c[0], lat: c[1], name, detail, color, ...(extra || {}) });
    };
    (D.globalEvents || []).forEach((e) => add('ev', e, 'coords', e.name, [e.severity, e.cas, e.detail].filter(Boolean).join(' · '), e.color || '#ff073a', { region: e.region, severity: e.severity, heat: true, text: (e.name + ' ' + e.detail + ' ' + e.cas + ' ' + e.region).toLowerCase() }));
    (D.nigeriaZones || []).forEach((z) => add('ng', z, 'c', z.n, [z.z, z.t, z.cas, z.d].filter(Boolean).join(' · '), z.col || '#ffb800'));
    const bases = D.bases || {};
    Object.keys(bases).forEach((g) => {
      const grp = bases[g] || {};
      (grp.items || []).forEach((b) => add(g, b, 'c', b.n, [b.cc, b.d].filter(Boolean).join(' · '), b.st === 'lost' ? '#777' : (grp.color || '#00d4ff')));
    });
    (D.chokepoints || []).forEach((k) => add('nv', k, 'c', k.n, k.d || k.detail || '', '#9d4edd'));
    (D.oilGas || []).forEach((o) => add('ol', o, 'c', o.n, o.d || o.detail || '', '#ffb800'));
    markers = out;
  }

  function passesFilter(m) {
    const f = (api && api.getFilters && api.getFilters()) || {};
    if (m.layer === 'ev') {
      if (f.region && f.region !== 'all' && m.region !== f.region) return false;
      if (f.severity && f.severity !== 'all' && m.severity !== f.severity) return false;
      if (f.query && !m.text.includes(String(f.query).toLowerCase())) return false;
    }
    if (m.layer === 'ng' && f.region && f.region !== 'all' && f.region !== 'africa') return false;
    return true;
  }

  function size() {
    const r = canvas.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.round(r.width * dpr));
    const h = Math.max(1, Math.round(r.height * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    return { w: r.width, h: r.height, dpr };
  }

  function fitScale(w, h) { return Math.min(w / W, h / (H * 0.92)) * 0.98; }

  function toScreen(x, y, w, h) {
    return [w / 2 + (x - view.cx) * view.scale, h / 2 + (y - view.cy) * view.scale];
  }

  function drawTiles(w, h) {
    if (!useTiles) return;
    const z = Math.max(0, Math.min(7, Math.round(Math.log2((view.scale * W) / 256))));
    const n = 2 ** z;
    const tileWorld = W / n;
    const tx0 = Math.floor((view.cx - w / 2 / view.scale) / tileWorld);
    const tx1 = Math.floor((view.cx + w / 2 / view.scale) / tileWorld);
    const ty0 = Math.max(0, Math.floor((view.cy - h / 2 / view.scale) / tileWorld));
    const ty1 = Math.min(n - 1, Math.floor((view.cy + h / 2 / view.scale) / tileWorld));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const wx = ((tx % n) + n) % n;
        const key = z + '/' + wx + '/' + ty;
        let img = tileCache.get(key);
        if (!img) {
          img = new Image();
          img.onload = () => { tileOk++; schedule(); };
          img.onerror = () => { tileFail++; if (tileOk === 0 && tileFail >= 3) { useTiles = false; updateTileBtn(); } schedule(); };
          img.src = 'https://tile.openstreetmap.org/' + z + '/' + wx + '/' + ty + '.png';
          tileCache.set(key, img);
        }
        if (img.complete && img.naturalWidth) {
          const [sx, sy] = toScreen(tx * tileWorld, ty * tileWorld, w, h);
          const s = tileWorld * view.scale;
          ctx.save();
          ctx.filter = 'invert(1) hue-rotate(180deg) grayscale(.6) brightness(.8)';
          ctx.drawImage(img, sx, sy, s + 0.5, s + 0.5);
          ctx.restore();
        }
      }
    }
  }

  function draw() {
    if (!active) return;
    const { w, h, dpr } = size();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const bg = ctx.createRadialGradient(w / 2, h * 0.45, 10, w / 2, h * 0.45, Math.max(w, h) * 0.75);
    bg.addColorStop(0, '#0a1626');
    bg.addColorStop(1, '#04060a');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = 'rgba(0,212,255,.07)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let lng = -180; lng <= 180; lng += 30) {
      const [sx] = toScreen(proj([lng, 0])[0], 0, w, h);
      ctx.moveTo(sx, 0); ctx.lineTo(sx, h);
    }
    for (let lat = -60; lat <= 60; lat += 30) {
      const sy = toScreen(0, proj([0, lat])[1], w, h)[1];
      ctx.moveTo(0, sy); ctx.lineTo(w, sy);
    }
    ctx.stroke();

    const tiled = useTiles && tileOk > 0;
    ctx.beginPath();
    land.forEach((ring) => {
      ring.pts.forEach(([x, y], i) => {
        const [sx, sy] = toScreen(x, y, w, h);
        if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
      });
      if (ring.closed) ctx.closePath();
    });
    if (!tiled) { ctx.fillStyle = '#14283a'; ctx.fill('evenodd'); }
    drawTiles(w, h);
    ctx.strokeStyle = tiled ? 'rgba(0,212,255,.55)' : 'rgba(72,160,200,.55)';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    if (layerOn('hm')) {
      markers.filter((m) => m.heat && passesFilter(m)).forEach((m) => {
        const [x, y] = proj([m.lng, m.lat]);
        const [sx, sy] = toScreen(x, y, w, h);
        const r = Math.max(28, 60 * Math.sqrt(view.scale / baseScale));
        const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
        g.addColorStop(0, 'rgba(255,7,58,.42)');
        g.addColorStop(1, 'rgba(255,7,58,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
      });
    }

    const placed = [];
    markers.forEach((m) => {
      m.sx = null;
      if (!layerOn(m.layer) || !passesFilter(m)) return;
      const [x, y] = proj([m.lng, m.lat]);
      const [sx, sy] = toScreen(x, y, w, h);
      if (sx < -20 || sy < -20 || sx > w + 20 || sy > h + 20) return;
      m.sx = sx; m.sy = sy;
      const r = m.layer === 'ev' ? 5.5 : 4.5;
      ctx.beginPath(); ctx.arc(sx, sy, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = m.color; ctx.globalAlpha = 0.14; ctx.fill(); ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fillStyle = m.color; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#05070b'; ctx.stroke();
      if (selected === m) { ctx.beginPath(); ctx.arc(sx, sy, r + 4, 0, Math.PI * 2); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke(); }
      if (m.layer === 'ev' || view.scale > baseScale * 2.2) placed.push(m);
    });
    ctx.font = "9px 'Share Tech Mono', monospace";
    ctx.fillStyle = 'rgba(220,235,245,.85)';
    placed.forEach((m) => {
      const label = String(m.name || '').split('—')[0].trim();
      ctx.fillText(label.length > 28 ? label.slice(0, 27) + '…' : label, m.sx + 9, m.sy + 3);
    });

    if (selected) positionPopup(w, h);
  }

  let raf = 0;
  function schedule() { if (!raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  function positionPopup(w, h) {
    if (!pop || !selected) return;
    const [x, y] = proj([selected.lng, selected.lat]);
    const [sx, sy] = toScreen(x, y, w, h);
    pop.style.left = Math.max(6, Math.min(w - pop.offsetWidth - 6, sx + 12)) + 'px';
    pop.style.top = Math.max(6, Math.min(h - pop.offsetHeight - 6, sy - pop.offsetHeight - 10)) + 'px';
  }

  function showPopup(m) {
    selected = m;
    if (!pop) {
      pop = document.createElement('div');
      pop.className = 'flat-map-pop';
      root.appendChild(pop);
    }
    const kinds = { ev: 'CONFLICT', ng: 'NIGERIA ZONE', bm: 'BASE', be: 'BASE', ba: 'BASE', bf: 'BASE', nv: 'CHOKEPOINT', ol: 'OIL / GAS' };
    pop.innerHTML = '<button type="button" aria-label="Close">✕</button><div class="fp-kind">' + esc(kinds[m.layer] || 'MARKER') + '</div><div class="fp-name">' + esc(m.name) + '</div><div class="fp-detail">' + esc(m.detail) + '</div><div class="fp-detail">' + m.lat.toFixed(2) + '°, ' + m.lng.toFixed(2) + '°</div>';
    pop.querySelector('button').onclick = () => { pop.remove(); pop = null; selected = null; schedule(); };
    schedule();
  }

  function hitTest(px, py) {
    let best = null; let bd = 12;
    markers.forEach((m) => {
      if (m.sx == null) return;
      const d = Math.hypot(m.sx - px, m.sy - py);
      if (d < bd) { bd = d; best = m; }
    });
    return best;
  }

  function zoomAt(factor, px, py) {
    const r = canvas.getBoundingClientRect();
    const w = r.width, h = r.height;
    if (px == null) px = w / 2;
    if (py == null) py = h / 2;
    const mx = view.cx + (px - w / 2) / view.scale;
    const my = view.cy + (py - h / 2) / view.scale;
    view.scale = Math.max(baseScale * 0.8, Math.min(baseScale * 40, view.scale * factor));
    view.cx = mx - (px - w / 2) / view.scale;
    view.cy = my - (py - h / 2) / view.scale;
    schedule();
  }

  function resetView() {
    const r = canvas.getBoundingClientRect();
    baseScale = fitScale(r.width || 800, r.height || 500);
    view = { cx: W / 2, cy: H * 0.47, scale: baseScale };
    schedule();
  }

  function flyTo(center, zoom) {
    if (!active || !Array.isArray(center)) return;
    const [x, y] = proj(center);
    view.cx = x; view.cy = y;
    const z = typeof zoom === 'number' ? zoom : 5;
    view.scale = Math.max(baseScale, Math.min(baseScale * 40, baseScale * 2 ** Math.max(0, z - 1.5)));
    schedule();
  }

  function updateTileBtn() {
    const b = root && root.querySelector('.flat-tiles');
    if (b) b.classList.toggle('on', useTiles);
  }

  function bindInteractions() {
    let drag = null;
    canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, cx: view.cx, cy: view.cy, moved: false };
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      root.classList.add('dragging');
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      view.cx = drag.cx - dx / view.scale;
      view.cy = drag.cy - dy / view.scale;
      schedule();
    });
    const end = (e) => {
      if (!drag) return;
      const wasDrag = drag.moved;
      drag = null;
      root.classList.remove('dragging');
      if (!wasDrag) {
        const r = canvas.getBoundingClientRect();
        const m = hitTest(e.clientX - r.left, e.clientY - r.top);
        if (m) showPopup(m);
        else if (pop) { pop.remove(); pop = null; selected = null; schedule(); }
      }
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', () => { drag = null; root.classList.remove('dragging'); });
    canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.25 : 0.8, e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    root.querySelector('.flat-zin').onclick = () => zoomAt(1.4);
    root.querySelector('.flat-zout').onclick = () => zoomAt(1 / 1.4);
    root.querySelector('.flat-reset').onclick = resetView;
    root.querySelector('.flat-tiles').onclick = () => { useTiles = !useTiles; tileFail = 0; updateTileBtn(); schedule(); };
    window.addEventListener('resize', () => { if (active) { const r = canvas.getBoundingClientRect(); baseScale = fitScale(r.width, r.height); schedule(); } });
    document.addEventListener('click', (e) => { if (active && e.target.closest('[data-layer], #btn-reset-filters, .sbtn, #btn-reset-view')) setTimeout(() => { if (e.target.closest('#btn-reset-view')) resetView(); else schedule(); }, 0); });
    document.addEventListener('input', () => { if (active) setTimeout(schedule, 0); });
    document.addEventListener('change', () => { if (active) setTimeout(schedule, 0); });
    document.addEventListener('hud:filters', () => { if (active) schedule(); });
    if (window.ResizeObserver) new ResizeObserver(() => { if (active) schedule(); }).observe(canvas);
  }

  function show(message, bridge) {
    if (active) return true;
    const el = document.getElementById('map');
    if (!el) return false;
    api = bridge || null;
    injectCss();
    try { if (bridge && bridge.getMap && bridge.getMap()) bridge.getMap().remove(); } catch {}
    el.querySelectorAll('.maplibregl-canvas-container, .maplibregl-control-container, .maplibregl-ctrl, canvas').forEach((n) => n.remove());
    root = document.createElement('div');
    root.className = 'flat-map';
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'Flat world map (2D fallback)');
    root.innerHTML = '<canvas></canvas>' +
      '<div class="flat-map-ctl">' +
      '<button type="button" class="flat-zin" title="Zoom in">+</button>' +
      '<button type="button" class="flat-zout" title="Zoom out">−</button>' +
      '<button type="button" class="flat-reset" title="Reset view">⌂</button>' +
      '<button type="button" class="flat-tiles wide" title="Optional OpenStreetMap street tiles">TILES</button>' +
      '</div>' +
      '<div class="flat-map-badge"><b>FLAT MAP · 2D</b> &nbsp;3D globe unavailable in this browser' + (message ? ' (' + esc(message) + ')' : '') + ' · drag to pan, scroll to zoom</div>';
    el.appendChild(root);
    canvas = root.querySelector('canvas');
    ctx = canvas.getContext('2d');
    if (!ctx) { root.remove(); return false; }
    active = true;
    buildLand();
    collectMarkers();
    bindInteractions();
    resetView();
    setTimeout(resetView, 300);
    const lbl = document.getElementById('map-mode-label');
    if (lbl) lbl.textContent = 'FLAT MAP';
    document.documentElement.classList.add('flat-map-active');
    return true;
  }

  window.OSINT_FLAT_MAP = {
    show,
    isActive: () => active,
    flyTo,
    resetView,
    refresh: () => { if (active) { collectMarkers(); schedule(); } },
  };
})();
