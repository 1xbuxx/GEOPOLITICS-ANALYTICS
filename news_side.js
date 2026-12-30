// News panels as vertical side panels, parallel with the LAYERS panels and the same size.
// Each of Global theatres, World news and X news has a PULL button that pulls the panel aside,
// and a side tab that brings it back. On phones the panels start pulled aside (globe first).
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const isPhone = () => window.innerWidth <= 820;
  const PANELS = [
    ['theatres', 'bb-theatres', 'GLOBAL THEATRES'],
    ['news', 'bb-news', 'WORLD NEWS'],
    ['x', 'bb-x', 'X NEWS'],
  ];
  function start() {
    const band = $('bottom-band');
    if (!band || band.dataset.nsReady) { if (!band) setTimeout(start, 200); return; }
    band.dataset.nsReady = '1';
    const tabs = {};
    const setOff = (key, off) => {
      const p = PANELS.find((x) => x[0] === key);
      const el = $(p[1]);
      if (isPhone()) {
        if (!off && key === 'theatres') { const body = $('tz-list'); const host = $('bb-theatres-body'); if (body && host && body.parentNode !== host) host.appendChild(body); }
        el.classList.toggle('ns-open', !off);
        if (off && key === 'theatres') { const body = $('tz-list'); const tz = $('tz'); if (body && tz && body.parentNode !== tz) tz.appendChild(body); }
      } else {
        el.classList.toggle('ns-off', off);
      }
      tabs[key].hidden = !off;
      el.setAttribute('aria-hidden', off ? 'true' : 'false');
    };
    PANELS.forEach(([key, id, label]) => {
      const el = $(id);
      const head = el.querySelector('.bb-head');
      let tools = head.querySelector('.bb-tools');
      if (!tools) { tools = document.createElement('span'); tools.className = 'bb-tools'; head.appendChild(tools); }
      let btn = key === 'theatres' ? $('bb-tz-push') : null;
      if (!btn) { btn = document.createElement('button'); btn.type = 'button'; btn.id = 'ns-pull-' + key; tools.appendChild(btn); }
      btn.className = 'tz-push ns-pull';
      btn.textContent = 'PULL ›';
      btn.title = 'Pull ' + label.charAt(0) + label.slice(1).toLowerCase() + ' aside';
      btn.setAttribute('aria-label', btn.title);
      // Replace the old click handler (Global theatres) with the side-panel pull.
      const fresh = btn.cloneNode(true);
      btn.parentNode.replaceChild(fresh, btn);
      fresh.addEventListener('click', (e) => { e.stopPropagation(); setOff(key, true); });
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.id = 'ns-tab-' + key;
      tab.className = 'tbox ns-tab';
      tab.textContent = (key === 'x' ? '› ' : '‹ ') + label;
      tab.title = 'Bring ' + label.toLowerCase() + ' back';
      tab.hidden = true;
      ($('ctr') || band).appendChild(tab);
      tab.addEventListener('click', () => setOff(key, false));
      tabs[key] = tab;
    });
    // Short panels start visible under the Signal Chain and under LAYERS · MORE.
    PANELS.forEach(([key, id]) => { $(id).classList.remove('ns-off'); if (isPhone()) $(id).classList.add('ns-open'); tabs[key].hidden = true; });
    const oldReopen = $('bb-tz-reopen');
    if (oldReopen) oldReopen.hidden = true;
    const sync = () => {
      band.classList.toggle('ns-phone', isPhone());
      if (isPhone()) PANELS.forEach(([key, id]) => { const open = $(id).classList.contains('ns-open'); tabs[key].hidden = open; $(id).classList.remove('ns-off'); });
      // Phone right side: when only one of World news / X news is open, it uses the full short 30% height.
      const n = $('bb-news'), x = $('bb-x');
      const both = n.classList.contains('ns-open') && x.classList.contains('ns-open');
      n.classList.toggle('ns-pair', both); x.classList.toggle('ns-pair', both);
      if (!isPhone()) PANELS.forEach(([key, id]) => { $(id).classList.remove('ns-open'); tabs[key].hidden = !$(id).classList.contains('ns-off'); });
    };
    sync();
    // Headlines move upward inside each short panel (looping). Hover or touch pauses.
    const tracks = {};
    const scrollers = () => {
      for (const id of ['bb-theatres-body', 'bb-news-body', 'bb-x-body']) {
        const body = $(id);
        if (!body || body.dataset.nsScroll) continue;
        body.dataset.nsScroll = '1';
        body.classList.add('ns-scroll');
        const track = document.createElement('div');
        track.className = 'ns-track';
        tracks[id] = track;
        while (body.firstChild) track.appendChild(body.firstChild);
        body.appendChild(track);
        new MutationObserver(() => {
          // Content refreshed by the news loaders: move new nodes into the track and rebuild the loop copy.
          if (track.parentNode !== body) { while (body.firstChild) track.appendChild(body.firstChild); body.appendChild(track); }
          [...body.childNodes].forEach((c) => { if (c !== track) { track.appendChild(c); moved = true; } });
          rebuild(body, track);
        }).observe(body, { childList: true });
        body.addEventListener('touchstart', () => body.classList.add('ns-hold'), { passive: true });
        body.addEventListener('touchend', () => setTimeout(() => body.classList.remove('ns-hold'), 2500), { passive: true });
        rebuild(body, track);
      }
    };
    const sigs = new WeakMap();
    const rebuild = (body, track) => {
      const sig = [...track.children].filter((c) => !c.classList.contains('ns-clone')).map((c) => c.textContent).join('|') + '#' + body.clientHeight;
      if (sigs.get(track) === sig) return;
      sigs.set(track, sig);
      [...track.querySelectorAll('.ns-clone')].forEach((c) => c.remove());
      const h = track.scrollHeight;
      if (h > body.clientHeight + 4 && body.clientHeight > 0) {
        [...track.children].forEach((c) => { const k = c.cloneNode(true); k.classList.add('ns-clone'); k.setAttribute('aria-hidden', 'true'); track.appendChild(k); });
        track.style.animation = 'ns-up ' + Math.max(12, Math.round(h / 14)) + 's linear infinite';
        track.dataset.loop = '1';
      } else { track.style.animation = 'none'; delete track.dataset.loop; }
    };
    scrollers();
    // Desktop: #ctr clips anything left of it, so the World news panel under the Signal Chain lives on <body>, fixed in place.
    const placeLeft = () => {
      const n = $('bb-news'), tab = $('ns-tab-news'), left = $('left');
      if (!n) return;
      if (!isPhone()) {
        if (n.parentNode !== document.body) document.body.appendChild(n);
        if (tab && tab.parentNode !== document.body) document.body.appendChild(tab);
        const lr = left && getComputedStyle(left).display !== 'none' ? left.getBoundingClientRect() : null;
        const w = lr && lr.width > 40 && lr.right > 40 ? lr.right : 0;
        n.classList.add('ns-fixed-left');
        n.style.left = '0px'; n.style.width = (w || 252) + 'px';
        if (!w) { n.style.visibility = 'hidden'; } else { n.style.visibility = ''; }
        const sb = $('sb'); const sbTop = sb ? sb.getBoundingClientRect().top : innerHeight;
        n.style.bottom = Math.round(innerHeight - sbTop + 6) + 'px';
        if (lr && w) n.style.height = Math.max(80, Math.round(sbTop - 6 - lr.bottom - 6)) + 'px';
        if (tab) tab.style.bottom = Math.round(innerHeight - sbTop + 2) + 'px';
        if (tab) { tab.classList.add('ns-fixed-left'); tab.style.left = '6px'; }
      } else {
        if (n.parentNode !== band) band.appendChild(n);
        if (tab && tab.parentNode === document.body) ($('ctr') || band).appendChild(tab);
        n.classList.remove('ns-fixed-left'); n.style.left = ''; n.style.width = ''; n.style.visibility = '';
        if (tab) { tab.classList.remove('ns-fixed-left'); tab.style.left = ''; }
      }
    };
    placeLeft();
    setInterval(placeLeft, 500);
    window.addEventListener('resize', placeLeft);
    setInterval(scrollers, 3000);
    window.addEventListener('resize', () => scrollers());
    window.addEventListener('resize', sync);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => setTimeout(start, 0));
  else setTimeout(start, 0);
})();
