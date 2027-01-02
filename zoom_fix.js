// Visible + / - zoom buttons that are never covered by the layer panels, news panels or side tabs.
// Also: in the alliances view a country click eases the globe toward that country (the country card still opens).
(() => {
  'use strict';
  const map = () => window.OSINT_MAP_BRIDGE?.getMap?.();
  const box = document.createElement('div');
  box.id = 'zoom-fix';
  box.setAttribute('aria-label', 'Zoom');
  box.innerHTML = '<button type="button" id="zoom-fix-in" title="Zoom in" aria-label="Zoom in">+</button><button type="button" id="zoom-fix-out" title="Zoom out" aria-label="Zoom out">−</button>';
  document.body.appendChild(box);
  box.querySelector('#zoom-fix-in').addEventListener('click', () => map()?.zoomIn({ duration: 300 }));
  box.querySelector('#zoom-fix-out').addEventListener('click', () => map()?.zoomOut({ duration: 300 }));

  const rect = (el) => { if (!el) return null; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return null; const r = el.getBoundingClientRect(); return r.width && r.height ? r : null; };
  const overlaps = (a, b, pad = 4) => a.left < b.right + pad && a.right > b.left - pad && a.top < b.bottom + pad && a.bottom > b.top - pad;

  function place() {
    const m = map();
    const canvas = m?.getCanvas?.();
    if (!canvas) { box.hidden = true; return; }
    const alliance = document.body.classList.contains('alliance-mode');
    // The built-in Mapbox buttons stay where they are, unless they are hidden or covered; then these take over.
    const native = document.querySelector('#map .maplibregl-ctrl-bottom-right .maplibregl-ctrl-group');
    const nr = rect(native);
    let nativeOk = false;
    if (nr) {
      const top = document.elementFromPoint(nr.left + nr.width / 2, nr.top + 14);
      nativeOk = !!top && native.contains(top);
    }
    if (nativeOk && !alliance) { box.hidden = true; return; }
    if (nativeOk && alliance) { box.hidden = true; return; }
    box.hidden = false;
    const W = 29, H = 58;
    const cr = canvas.getBoundingClientRect();
    const blockers = [];
    const ids = alliance
      ? ['al-card-panel', 'al-legend', 'al-clock', 'place-search']
      : ['lp', 'lp-right', 'bb-theatres', 'bb-news', 'bb-x', 'ns-tab-theatres', 'ns-tab-news', 'ns-tab-x', 'place-search', 'an', 'tz', 'xb-panel', 'left'];
    for (const id of ids) { const r = rect(document.getElementById(id)); if (r) blockers.push(r); }
    for (const el of document.querySelectorAll('#al-ui .al-top, #al-ui .al-org-panel, .al-org-legend')) { const r = rect(el); if (r) blockers.push(r); }
    const sb = rect(document.getElementById('sb'));
    const bottom = Math.min(cr.bottom, sb ? sb.top : innerHeight) - 10;
    const mk = (left, top) => ({ left, top, right: left + W, bottom: top + H });
    const cands = [];
    // Prefer the usual bottom-right spot, then step left past whatever is in the way, then try higher up the right side.
    for (let right = cr.right - 10; right - W > cr.left + 10; right -= 12) cands.push(mk(right - W, bottom - H));
    for (let top = bottom - H - 12; top > cr.top + 60; top -= 12) cands.push(mk(cr.right - 10 - W, top));
    for (let right = cr.right - 22; right - W > cr.left + 10; right -= 24) for (let top = bottom - H; top > cr.top + 60; top -= 24) cands.push(mk(right - W, top));
    let pick = cands.find((c) => !blockers.some((b) => overlaps(c, b)));
    if (!pick && !alliance) {
      // Everything below is covered (for example all news panels pulled back): sit in the top bar, left of the clock.
      const utc = rect(document.getElementById('utc'));
      const tb = rect(document.getElementById('topbar'));
      if (utc && tb) {
        box.style.flexDirection = 'row';
        const w2 = H, h2 = W;
        pick = { left: utc.left - w2 - 8, top: tb.top + (tb.height - h2) / 2 };
        box.style.left = Math.round(pick.left) + 'px';
        box.style.top = Math.round(pick.top) + 'px';
        box.classList.add('zf-row');
        return;
      }
    }
    box.classList.remove('zf-row');
    if (!pick) pick = cands[0];
    box.style.left = Math.round(pick.left) + 'px';
    box.style.top = Math.round(pick.top) + 'px';
    // Hide the built-in group only if it is hidden anyway; otherwise leave it alone.
  }
  setInterval(place, 400);
  window.addEventListener('resize', place);

  // Alliances: ease toward the clicked country (capture phase, because the alliances view stops canvas click events).
  document.addEventListener('click', (ev) => {
    if (!document.body.classList.contains('alliance-mode')) return;
    const m = map();
    const canvas = m?.getCanvas?.();
    if (!canvas || ev.target !== canvas) return;
    const r = canvas.getBoundingClientRect();
    const ll = m.unproject([ev.clientX - r.left, ev.clientY - r.top]);
    const z0 = m.getZoom();
    let tries = 0;
    const wait = setInterval(() => {
      tries++;
      const card = document.getElementById('al-card-panel');
      if (card && !card.hidden) {
        clearInterval(wait);
        const z = m.getZoom();
        m.easeTo({ center: [ll.lng, ll.lat], zoom: Math.max(z, Math.min(z0 + 1.2, Math.max(z0, 4.2))), duration: 900 });
      } else if (tries > 40) clearInterval(wait);
    }, 50);
  }, true);
})();
