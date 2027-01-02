// Analysis layers: keyword and counting tags over real headlines, plus scout deltas. Off by default.
(() => {
  'use strict';
  const bridge = window.OSINT_MAP_BRIDGE;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u) ? u : '#');
  const badge = (s) => window.OSINT_STATE_BADGE(s);
  const LENSES = [['realist', 'Realist', '#f87171'], ['idealist', 'Idealist', '#60a5fa'], ['historical', 'Historical', '#d6b37a'], ['behavioralist', 'Behavioralist', '#4ade80'], ['ideology', 'Ideology & regime framing', '#f0abfc'], ['psychosphere', 'Psychosphere (leads)', '#fb923c']];
  const on = new Set();
  let data = null;
  let scout = null;

  document.getElementById('analysis-rows').innerHTML = LENSES.map(([id, label, color]) => `<button class="lr" type="button" data-lens="${id}"><span class="lc"></span><span class="li"><i class="swatch" style="background:${color}"></i></span><span class="ll">${label}</span></button>`).join('');

  const link = (i) => `<a href="${esc(safeUrl(i.url))}" target="_blank" rel="noopener noreferrer">${esc(i.title)}</a> <small>${esc(i.source || '')}</small>`;
  const lead = (s) => `<span class="lead">${esc(s === 'uncorroborated lead/signal' ? 'Several outlets are reporting on this place' : s)}</span>`;

  function section([id, label, color]) {
    if (id === 'ideology') {
      const seen = new Set((data.items || []).flatMap((i) => i.actors));
      return `<h4 style="color:${color}">${label}</h4><div class="an-note">${esc(data.actors_note)} Reviewed ${esc(data.actors_reviewed_at)}. Listed: actors named in current headlines.</div>`
        + data.actors.filter((a) => seen.has(a.id)).map((a) => `<div class="an-item"><b>${esc(a.label)}</b><br>Governance: ${esc(a.governance_framing)}<br>Posture: ${esc(a.ideological_posture)}</div>`).join('');
    }
    const lens = data.lenses.find((l) => l.id === id);
    const items = data.items.filter((i) => i.tags.some((t) => t.lens === id));
    const signals = data.place_signals.filter((s) => s.lens === id);
    const leads = id === 'psychosphere' ? (scout?.items || []).filter((s) => s.layer === 'psychosphere') : [];
    const scoutTagged = (scout?.items || []).filter((s) => s.theory_tags?.includes(id));
    const counts = lens.rules.map((r) => `${esc(r.tag)} <b>${items.filter((i) => i.tags.some((t) => t.lens === id && t.tag === r.tag)).length}</b>`).join(' · ');
    return `<h4 style="color:${color}">${label} <small>${esc(lens.group)}</small></h4><div class="an-note">${counts}</div>
      <details class="an-note"><summary>Rules used</summary>${lens.rules.map((r) => `<b>${esc(r.tag)}</b>: <code>${esc(r.pattern)}</code>`).join('<br>')}${id === 'psychosphere' ? `<br><b>sentiment anomaly</b>: ${esc(data.sentiment_rule.rule)}<br><b>media amplification</b>: 4+ headlines from 3+ outlets about one place in 12 h` : ''}</details>`
      + leads.concat(scoutTagged).map((s) => `<div class="an-item">${lead(s.label)} ${badge(s.data_state)}<br>${esc(s.title)}<br><small>scout · ${esc(s.modalities.join(', '))}</small></div>`).join('')
      + signals.map((s) => `<div class="an-item">${s.status ? lead(s.status) + '<br>' : ''}<b>${esc(s.place)}</b>: ${esc(s.tag)} (${esc(s.detail)})</div>`).join('')
      + (items.length ? items.slice(0, 8).map((i) => `<div class="an-item">${id === 'psychosphere' && i.status ? lead(i.status) + '<br>' : ''}${link(i)}<br><small>${esc(i.tags.filter((t) => t.lens === id).map((t) => `${t.tag}: “${t.matched}”`).join(', '))}</small></div>`).join('') : '<div class="an-note">No matching headlines in the last 48 h.</div>');
  }

  function points() {
    const by = new Map();
    for (const i of data?.items || []) {
      if (!i.coords) continue;
      for (const t of i.tags) {
        if (!on.has(t.lens)) continue;
        const k = `${t.lens}|${i.place}`;
        by.set(k, { lens: t.lens, place: i.place, coords: i.coords, n: (by.get(k)?.n || 0) + 1 });
      }
    }
    return { type: 'FeatureCollection', features: [...by.values()].map((p) => {
      const at = LENSES.findIndex((l) => l[0] === p.lens);
      return { type: 'Feature', geometry: { type: 'Point', coordinates: [p.coords[0] + (at - 2.5) * 0.9, p.coords[1] - 1.2] }, properties: { n: p.n, color: LENSES[at][2] } };
    }) };
  }

  function draw() {
    const map = bridge.getMap();
    if (!map || !map.getStyle()) return;
    try {
      if (map.getSource('an')) map.getSource('an').setData(points());
      else if (on.size) {
        map.addSource('an', { type: 'geojson', data: points() });
        map.addLayer({ id: 'an-ring', type: 'circle', source: 'an', paint: { 'circle-radius': ['interpolate', ['linear'], ['get', 'n'], 1, 5, 12, 13], 'circle-color': 'rgba(0,0,0,0)', 'circle-stroke-width': 2.5, 'circle-stroke-color': ['get', 'color'] } });
      }
    } catch { /* style still loading */ }
  }

  // The analysis lenses live in their own ANALYSIS panel, opened by the top-bar ANALYSIS button, not in the layers list.
  let panelOpen = false;
  function render() {
    const panel = document.getElementById('an');
    panel.hidden = !(panelOpen || on.size);
    document.getElementById('btn-analysis')?.classList.toggle('on', !panel.hidden);
    draw();
    if (!on.size) return;
    const body = document.getElementById('an-body');
    if (!data) { body.innerHTML = `Analysis unavailable ${badge('stale_gap')}`; return; }
    body.innerHTML = `<div class="an-note">${badge(data.data_state)} ${esc(data.headlines_scanned)} headlines, last 48 h. Tags describe wording; they are not findings.</div>`
      + LENSES.filter((l) => on.has(l[0])).map(section).join('');
  }

  async function load() {
    try {
      [data, scout] = await Promise.all(['/api/analysis', '/api/scout/deltas'].map(async (u) => (await fetch(u)).json()));
    } catch {
      if (data) data.data_state = 'cached_last_known';
    }
    render();
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('#lp, #lp-right, #an')) return;
    const b = e.target.closest('[data-lens]');
    if (!b) return;
    const id = b.dataset.lens;
    if (on.has(id)) on.delete(id);
    else on.add(id);
    b.querySelector('.lc').classList.toggle('on', on.has(id));
    render();
    if (on.size) load();
  });
  document.getElementById('btn-analysis')?.addEventListener('click', () => {
    panelOpen = document.getElementById('an').hidden;
    if (!panelOpen) {
      on.clear();
      document.querySelectorAll('[data-lens] .lc').forEach((n) => n.classList.remove('on'));
    }
    render();
    document.getElementById('btn-analysis').setAttribute('aria-expanded', String(panelOpen));
  });
  document.getElementById('btn-an-close').addEventListener('click', () => {
    panelOpen = false;
    on.clear();
    document.querySelectorAll('[data-lens] .lc').forEach((n) => n.classList.remove('on'));
    render();
  });
  bridge.getMap()?.on('style.load', draw);
  setInterval(() => { if (on.size) load(); }, 5 * 60000);
})();
