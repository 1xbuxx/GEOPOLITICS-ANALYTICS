// Phone layout: on screens up to 820px wide the map is shown first. The layout buttons
// (Layers, Data / Keys, News, Events, Chokepoints, Scout, ...) and all panels stay hidden
// until the side PANELS button is tapped. Tapping it again closes them.
(() => {
  'use strict';
  const mq = window.matchMedia('(max-width: 820px)');
  const root = document.getElementById('root');
  const $ = (id) => document.getElementById(id);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.id = 'phone-panels-btn';
  btn.setAttribute('aria-label', 'Open panels');
  btn.setAttribute('aria-expanded', 'false');
  btn.innerHTML = '<span class="ppb-arrow">\u203a</span><span>PANELS</span>';
  root.appendChild(btn);

  const sheet = document.createElement('div');
  sheet.id = 'phone-panels-sheet';
  sheet.setAttribute('aria-label', 'Panels');
  const items = [
    ['signal', '\u2630 SIGNAL CHAIN'],
    ['layers', '\u2b21 LAYERS'],
    ['theatres', '\u25c8 GLOBAL THEATRES'],
    ['news', '\u25a4 LIVE NEWS'],
    ['gdi', '\u25c9 DATA INTEL'],
    ['search', '\u2315 SEARCH'],
  ];
  items.forEach(([k, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.panel = k;
    b.textContent = label;
    sheet.appendChild(b);
  });
  root.appendChild(sheet);

  const isPhone = () => mq.matches;

  function setSignal(open) {
    root.classList.toggle('left-collapsed', !open);
    const t = $('toggle-left');
    if (t) t.textContent = open ? '\u2039' : '\u203a';
  }

  function setSearch(open) {
    root.classList.toggle('phone-search', !!open);
    const input = $('ps-input');
    if (open && input) setTimeout(() => { try { input.focus({ preventScroll: true }); } catch { input.focus(); } }, 60);
    if (!open && input) input.blur();
  }

  function closeAll() {
    setSearch(false);
    root.classList.remove('phone-open');
    root.classList.add('phone-closed');
    setSignal(false);
    if ($('lp') && !$('lp').hidden) $('box-layers')?.click();
    if ($('tz') && !$('tz').hidden) $('tz-close')?.click();
    if ($('xb-panel') && !$('xb-panel').hidden) $('xb-close')?.click();
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Open panels');
    btn.querySelector('.ppb-arrow').textContent = '\u203a';
    syncSheet();
  }

  function openPanels() {
    root.classList.remove('phone-closed');
    root.classList.add('phone-open');
    setSignal(true);
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-label', 'Close panels');
    btn.querySelector('.ppb-arrow').textContent = '\u2039';
    syncSheet();
  }

  function syncSheet() {
    const st = {
      signal: !root.classList.contains('left-collapsed'),
      layers: $('lp') && !$('lp').hidden,
      theatres: $('tz') && !$('tz').hidden,
      news: $('xb-panel') && !$('xb-panel').hidden,
      search: root.classList.contains('phone-search'),
    };
    sheet.querySelectorAll('button').forEach((b) => b.classList.toggle('on', !!st[b.dataset.panel]));
  }

  btn.addEventListener('click', () => {
    root.dataset.phoneTouched = '1';
    if (root.classList.contains('phone-open')) closeAll(); else openPanels();
  });

  sheet.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    root.dataset.phoneTouched = '1';
    const k = b.dataset.panel;
    if (k === 'signal') setSignal(root.classList.contains('left-collapsed'));
    if (k === 'layers') { if ($('lp')?.hidden) setSignal(false); $('box-layers')?.click(); }
    if (k === 'theatres') {
      const tz = $('tz');
      if (tz?.hidden) { setSignal(false); $('tz-open')?.click(); if (tz.hidden) $('tz-close')?.click(); }
      else $('tz-close')?.click();
    }
    if (k === 'news') { setSignal(false); $('box-briefing')?.click(); }
    if (k === 'gdi') { document.querySelector('.tbox.tab[data-tab="gdi"]')?.click(); }
    if (k === 'search') {
      const open = !root.classList.contains('phone-search');
      if (open) setSignal(false);
      setSearch(open);
    }
    setTimeout(syncSheet, 50);
  });

  // After a place is chosen, slide the Signal Chain away so the destination is visible.
  document.addEventListener('click', (e) => {
    if (isPhone() && root.classList.contains('phone-search') && e.target.closest('#ps-results li[data-i]')) setTimeout(() => setSignal(false), 0);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (isPhone() && root.classList.contains('phone-search') && e.key === 'Enter' && e.target.id === 'ps-input') setTimeout(() => setSignal(false), 0);
  }, true);

  mq.addEventListener?.('change', () => {
    if (isPhone()) { if (!root.classList.contains('phone-open')) closeAll(); }
    else root.classList.remove('phone-closed', 'phone-open');
  });

  if (isPhone()) closeAll();
  // Other scripts may reopen panels shortly after load; keep them closed until the user opens them.
  [300, 800, 1500, 3000].forEach((ms) => setTimeout(() => {
    if (isPhone() && !root.classList.contains('phone-open') && !root.dataset.phoneTouched) closeAll();
  }, ms));
})();
