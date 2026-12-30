(() => {
  'use strict';

  const SUBVIEWS = [
    { id: 'directory', label: 'API DIRECTORY' },
    { id: 'discovery', label: 'DISCOVERY' },
    { id: 'satellite', label: 'SATELLITE' },
    { id: 'maritime', label: 'MARITIME' },
    { id: 'conflict', label: 'CONFLICT' },
    { id: 'economic', label: 'ECONOMIC' },
    { id: 'environment', label: 'ENVIRONMENT' },
    { id: 'pipeline', label: 'PIPELINE & COST' },
    { id: 'quality', label: 'QUALITY & AI' },
    { id: 'connections', label: 'CONNECTIONS' },
  ];

  const AOI_PRESETS = {
    niger: { label: 'Niger State / NW Nigeria', bbox: [4.0, 9.0, 7.6, 13.5] },
    hormuz: { label: 'Strait of Hormuz', bbox: [55.2, 25.6, 57.5, 27.4] },
    ukraine: { label: 'Eastern Ukraine (Donetsk)', bbox: [36.5, 47.0, 39.0, 49.5] },
    sudan: { label: 'El Obeid / Kordofan', bbox: [28.8, 12.0, 31.6, 14.3] },
    lebanon: { label: 'Southern Lebanon', bbox: [35.0, 33.0, 36.2, 33.9] },
  };

  const state = {
    subview: 'directory',
    backendOk: null,
    sources: [],
    dirFilter: { q: '', category: 'all', status: 'all', pricing: 'all' },
    lastScenes: [],
    contextCountry: 'NGA',
    busyMsg: '',
  };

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

  function statusBadgeClass(st) {
    if (st === 'operational') return 'ok';
    if (st === 'keyless_ready') return 'info';
    if (st === 'awaiting_auth') return 'warn';
    if (st === 'degraded') return 'err';
    return 'meta';
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
  }

  function setBusy(msg) {
    state.busyMsg = msg || '';
    const el = document.getElementById('gdi-busy');
    if (el) el.textContent = state.busyMsg;
  }

  function renderSubnav() {
    const nav = document.getElementById('gdi-subnav');
    if (!nav) return;
    nav.innerHTML = SUBVIEWS.map(
      (s) => `<button type="button" class="gdi-stab ${state.subview === s.id ? 'on' : ''}" data-gdisub="${s.id}">${s.label}</button>`
    ).join('');
  }

  async function checkBackend() {
    if (location.protocol === 'file:') {
      state.backendOk = false;
      return false;
    }
    try {
      await api('/api/health');
      state.backendOk = true;
      return true;
    } catch {
      state.backendOk = false;
      return false;
    }
  }

  function renderOfflineNotice(container) {
    container.innerHTML = `
      <div class="gdi-banner err">
        <strong>Data Intel backend is not connected on this host</strong><br />
        The map, layers, satellites and news use the saved copies bundled in <code>runtime_data/offline/</code>, refreshed live where the source allows browser requests.<br />
        API acquisition, secret management (<code>.env</code>), SQLite provenance storage, STAC satellite search, and self-evaluation require the local zero-dependency Node.js server.<br />
        Run: <code>node server/index.js</code> in <code>PROJECT OSINT</code>, then open <code>http://127.0.0.1:8787</code>.
      </div>
      <div class="gdi-banner">
        The map, Signal Chain, Scout, X News live trending, layers and satellites keep working here with live/scheduled data. Data Intel sub-views open when the local server is running — nothing here is faked.
      </div>`;
  }

  // ---------- 1. API Directory ----------
  async function renderDirectory(container) {
    const { q, category, status, pricing } = state.dirFilter;
    const qs = new URLSearchParams({ category, status, pricing, q });
    const data = await api(`/api/sources?${qs.toString()}`);
    state.sources = data.sources || [];
    const allRes = await api('/api/health');
    const c = allRes.counts || {};

    container.innerHTML = `
      <div class="gdi-kpis">
        <div class="gdi-kpi"><div class="gdi-kpi-v">${c.sources ?? 0}</div><div class="gdi-kpi-l">Cataloged Sources</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--g)">${c.operational ?? 0}</div><div class="gdi-kpi-l">Operational (Verified)</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--t)">${c.observations ?? 0}</div><div class="gdi-kpi-l">Stored Observations</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--a)">${c.pending_approvals ?? 0}</div><div class="gdi-kpi-l">Pending Approvals</div></div>
      </div>

      <div class="gdi-toolbar">
        <input id="gdi-dir-q" class="gdi-input" type="search" placeholder="Search provider, dataset, coverage..." value="${esc(q)}" />
        <select id="gdi-dir-cat" class="gdi-select">
          <option value="all" ${category === 'all' ? 'selected' : ''}>All categories</option>
          <option value="geopolitical" ${category === 'geopolitical' ? 'selected' : ''}>Geopolitical</option>
          <option value="satellite" ${category === 'satellite' ? 'selected' : ''}>Satellite / EO</option>
          <option value="maritime" ${category === 'maritime' ? 'selected' : ''}>Maritime</option>
          <option value="economic" ${category === 'economic' ? 'selected' : ''}>Economic</option>
          <option value="environment" ${category === 'environment' ? 'selected' : ''}>Environment / Geo</option>
          <option value="demographic" ${category === 'demographic' ? 'selected' : ''}>Demographic / Social</option>
        </select>
        <select id="gdi-dir-st" class="gdi-select">
          <option value="all" ${status === 'all' ? 'selected' : ''}>All statuses</option>
          <option value="operational" ${status === 'operational' ? 'selected' : ''}>Operational</option>
          <option value="keyless_ready" ${status === 'keyless_ready' ? 'selected' : ''}>Keyless ready</option>
          <option value="awaiting_auth" ${status === 'awaiting_auth' ? 'selected' : ''}>Awaiting auth</option>
          <option value="degraded" ${status === 'degraded' ? 'selected' : ''}>Degraded</option>
          <option value="metadata_only" ${status === 'metadata_only' ? 'selected' : ''}>Metadata only</option>
        </select>
        <select id="gdi-dir-pr" class="gdi-select">
          <option value="all" ${pricing === 'all' ? 'selected' : ''}>All pricing</option>
          <option value="free" ${pricing === 'free' ? 'selected' : ''}>Free</option>
          <option value="freemium" ${pricing === 'freemium' ? 'selected' : ''}>Freemium</option>
          <option value="paid" ${pricing === 'paid' ? 'selected' : ''}>Paid</option>
        </select>
        <button type="button" class="gdi-btn g" id="gdi-sync-all-btn">↻ Sync All Keyless</button>
      </div>

      <div class="gdi-grid">
        ${state.sources
          .map(
            (s) => `
          <div class="gdi-card st-${esc(s.status)}">
            <div class="gdi-card-head">
              <div class="gdi-card-title">${esc(s.name)}</div>
              <span class="gdi-bdg ${statusBadgeClass(s.status)}">${esc(s.status)}</span>
            </div>
            <div class="gdi-badges">
              <span class="gdi-bdg info">${esc(s.category)}</span>
              <span class="gdi-bdg ${s.pricing === 'free' ? 'ok' : s.pricing === 'paid' ? 'err' : 'warn'}">${esc(s.pricing)}</span>
              <span class="gdi-bdg">${esc(s.source_tier)}</span>
              <span class="gdi-bdg ${s.commercial_allowed ? 'ok' : 'warn'}">${s.commercial_allowed ? 'COMM OK' : 'NO COMM'}</span>
              <span class="gdi-bdg">SCORE ${esc(s.composite_score)}</span>
            </div>
            <div class="gdi-meta">
              <strong>Auth:</strong> ${esc(s.auth_method)}<br />
              <strong>Access:</strong> ${esc(s.access_method)}<br />
              <strong>Datasets:</strong> ${esc(s.datasets || '—')}<br />
              <strong>Cadence:</strong> ${esc(s.update_frequency || '—')} · <strong>History:</strong> ${esc(s.historical_coverage || '—')}<br />
              <strong>Limits:</strong> ${esc(s.rate_limits || '—')}<br />
              <strong>Last OK:</strong> ${esc(s.last_connected_at || 'Never tested')}
              ${s.last_error ? `<br /><span style="color:var(--r)"><strong>Note/Error:</strong> ${esc(s.last_error)}</span>` : ''}
            </div>
            <div class="gdi-meta" style="color:var(--text)">${esc(s.data_quality_notes || '')}</div>
            <div class="gdi-card-foot">
              ${s.connector_type ? `<button type="button" class="gdi-btn g" data-sync-src="${esc(s.id)}">Test / Sync</button>` : ''}
              <button type="button" class="gdi-btn" data-toggle-src="${esc(s.id)}" data-next-enabled="${s.enabled ? '0' : '1'}">${s.enabled ? 'Disable' : 'Enable'}</button>
              ${s.docs_url ? `<a class="gdi-bdg info" href="${esc(safeUrl(s.docs_url))}" target="_blank" rel="noopener noreferrer">Docs ↗</a>` : ''}
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;

    const rerender = () => {
      state.dirFilter.q = document.getElementById('gdi-dir-q').value;
      state.dirFilter.category = document.getElementById('gdi-dir-cat').value;
      state.dirFilter.status = document.getElementById('gdi-dir-st').value;
      state.dirFilter.pricing = document.getElementById('gdi-dir-pr').value;
      loadSubview();
    };
    document.getElementById('gdi-dir-cat').addEventListener('change', rerender);
    document.getElementById('gdi-dir-st').addEventListener('change', rerender);
    document.getElementById('gdi-dir-pr').addEventListener('change', rerender);
    document.getElementById('gdi-dir-q').addEventListener('keydown', (e) => { if (e.key === 'Enter') rerender(); });
    document.getElementById('gdi-sync-all-btn').addEventListener('click', syncAllEnabled);
  }

  async function syncAllEnabled() {
    setBusy('Syncing enabled connectors...');
    try {
      const res = await api('/api/sync-all', { method: 'POST', body: JSON.stringify({ force: false }) });
      const okCount = (res.results || []).filter((r) => r.ok).length;
      setBusy(`Sync complete: ${okCount}/${(res.results || []).length} succeeded.`);
      loadSubview();
    } catch (e) {
      setBusy(`Sync failed: ${e.message}`);
    }
  }

  // ---------- 2. Source Discovery & Recommendations ----------
  async function renderDiscovery(container) {
    const [disc, rec] = await Promise.all([
      api('/api/discover'),
      api('/api/recommendations?reason=cost_optimization&pricing=freemium'),
    ]);

    container.innerHTML = `
      <div class="gdi-banner ok">
        Safe autonomous discovery inspects public headers, STAC/OpenAPI/GeoJSON/OData/RSS hints, and <code>robots.txt</code>. It never bypasses auth, paywalls, CAPTCHAs, or licensing limits.
      </div>
      <div class="gdi-sec-title">PROBE NEW CANDIDATE API / PORTAL</div>
      <div class="gdi-form-row">
        <div class="gdi-field" style="flex:1;min-width:240px">
          <label for="gdi-probe-url">Official API or catalog URL</label>
          <input id="gdi-probe-url" class="gdi-input" type="url" placeholder="https://stac.dataspace.copernicus.eu/v1/" />
        </div>
        <button type="button" class="gdi-btn g" id="gdi-probe-btn">Probe URL</button>
      </div>

      <div class="gdi-sec-title">DISCOVERY QUEUE (${(disc.queue || []).length})</div>
      <div class="gdi-table-wrap" style="margin-bottom:14px">
        <table class="gdi-table">
          <thead><tr><th>URL / Name</th><th>Standards</th><th>Score</th><th>Auth / Access Hint</th><th>Status</th></tr></thead>
          <tbody>
            ${(disc.queue || []).length
              ? disc.queue
                  .map(
                    (q) => `<tr>
                      <td><strong>${esc(q.detected_name)}</strong><br /><a href="${esc(safeUrl(q.candidate_url))}" target="_blank" rel="noopener noreferrer">${esc(q.candidate_url)}</a></td>
                      <td>${(q.detected_standards || []).map((st) => `<span class="gdi-bdg info">${esc(st)}</span>`).join(' ') || '—'}</td>
                      <td>${esc(q.score)}</td>
                      <td>${esc(q.auth_hint)}<br /><span style="color:var(--dim)">${esc(q.robots_or_access_note)}</span></td>
                      <td><span class="gdi-bdg warn">${esc(q.status)}</span></td>
                    </tr>`
                  )
                  .join('')
              : '<tr><td colspan="5" style="color:var(--dim)">No candidates probed yet. Try probing a STAC, OpenAPI, GeoJSON, or public data portal URL above.</td></tr>'}
          </tbody>
        </table>
      </div>

      <div class="gdi-sec-title">INTELLIGENT SOURCE RECOMMENDATIONS (Ranked)</div>
      <div class="gdi-toolbar">
        <select id="gdi-rec-cat" class="gdi-select">
          <option value="all">All categories</option>
          <option value="geopolitical">Geopolitical</option>
          <option value="satellite">Satellite</option>
          <option value="maritime">Maritime</option>
          <option value="economic">Economic</option>
          <option value="environment">Environment</option>
          <option value="demographic">Demographic</option>
        </select>
        <select id="gdi-rec-reason" class="gdi-select">
          <option value="cost_optimization">Cost optimization (prefer open/free)</option>
          <option value="failover">Operational failover</option>
          <option value="high_resolution">Highest satellite resolution</option>
          <option value="historical_depth">Deepest historical archive</option>
        </select>
        <label style="font-size:8.5px;color:var(--dim);display:flex;align-items:center;gap:4px">
          <input type="checkbox" id="gdi-rec-comm" /> Commercial-use allowed only
        </label>
        <button type="button" class="gdi-btn" id="gdi-rec-run">Re-rank</button>
      </div>
      <div class="gdi-table-wrap" id="gdi-rec-table">
        ${renderRecTable(rec.recommendations || [])}
      </div>
    `;

    document.getElementById('gdi-probe-btn').addEventListener('click', async () => {
      const url = document.getElementById('gdi-probe-url').value.trim();
      if (!url) return;
      setBusy('Probing candidate URL...');
      try {
        await api('/api/discover', { method: 'POST', body: JSON.stringify({ url }) });
        setBusy('Candidate probed and added to discovery queue.');
        loadSubview();
      } catch (e) {
        setBusy(`Probe error: ${e.message}`);
      }
    });

    document.getElementById('gdi-rec-run').addEventListener('click', async () => {
      const cat = document.getElementById('gdi-rec-cat').value;
      const reason = document.getElementById('gdi-rec-reason').value;
      const comm = document.getElementById('gdi-rec-comm').checked ? '1' : '0';
      const data = await api(`/api/recommendations?category=${cat}&reason=${reason}&commercial=${comm}`);
      document.getElementById('gdi-rec-table').innerHTML = renderRecTable(data.recommendations || []);
    });
  }

  function renderRecTable(rows) {
    return `<table class="gdi-table">
      <thead><tr><th>Rank</th><th>Provider</th><th>Category</th><th>Pricing</th><th>Score</th><th>Flags &amp; Reasons</th></tr></thead>
      <tbody>
        ${rows
          .slice(0, 12)
          .map(
            (r, i) => `<tr>
              <td>#${i + 1}</td>
              <td><strong>${esc(r.name)}</strong><br /><span class="gdi-bdg ${statusBadgeClass(r.status)}">${esc(r.status)}</span></td>
              <td>${esc(r.category)}</td>
              <td>${esc(r.pricing)}</td>
              <td><strong>${esc(r.composite_score)}</strong></td>
              <td>${(r.reasons || []).map((x) => `<span class="gdi-bdg ${x.includes('FLAG') || x.includes('Paid') ? 'warn' : 'ok'}">${esc(x)}</span>`).join(' ') || 'Balanced overall metrics'}</td>
            </tr>`
          )
          .join('')}
      </tbody>
    </table>`;
  }

  // ---------- 3. Satellite Intelligence (STAC Discovery + Globe Footprints) ----------
  async function renderSatellite(container) {
    const srcRes = await api('/api/sources?category=satellite');
    const obsRes = await api('/api/observations?domain=satellite&limit=20');
    const satSources = srcRes.sources || [];
    const storedScenes = obsRes.observations || [];

    container.innerHTML = `
      <div class="gdi-banner">
        <strong>SATELLITE ACCURACY NOTICE:</strong> STAC queries return <strong>archived scene metadata &amp; footprints</strong> — NOT live streaming imagery. Every scene explicitly displays acquisition date, processing date, resolution, and cloud cover.
      </div>
      <div class="gdi-sec-title">STAC IMAGERY DISCOVERY (CDSE Sentinel-2 + USGS Landsat Collection 2)</div>
      <div class="gdi-form-row">
        <div class="gdi-field">
          <label for="sat-preset">Area preset</label>
          <select id="sat-preset" class="gdi-select">
            ${Object.entries(AOI_PRESETS)
              .map(([k, v]) => `<option value="${k}">${esc(v.label)}</option>`)
              .join('')}
          </select>
        </div>
        <div class="gdi-field">
          <label for="sat-provider">Catalog</label>
          <select id="sat-provider" class="gdi-select">
            <option value="both">CDSE + USGS Landsat</option>
            <option value="cdse_stac">Copernicus CDSE (Sentinel-2)</option>
            <option value="usgs_landsat_stac">USGS LandsatLook (L8/L9)</option>
          </select>
        </div>
        <div class="gdi-field">
          <label for="sat-cloud">Max Cloud %</label>
          <input id="sat-cloud" class="gdi-input" style="min-width:80px;width:85px" type="number" min="0" max="100" value="40" />
        </div>
        <button type="button" class="gdi-btn g" id="sat-search-btn">Search STAC</button>
        <button type="button" class="gdi-btn" id="sat-plot-btn">Plot Footprints on Map</button>
        <button type="button" class="gdi-btn r" id="sat-clear-btn">Clear Map Footprints</button>
      </div>

      <div id="sat-results" class="gdi-table-wrap" style="margin-bottom:14px">
        ${renderSatelliteTable(state.lastScenes.length ? state.lastScenes : storedScenes)}
      </div>

      <div class="gdi-sec-title">SATELLITE PROVIDER COMPARISON (Open vs Commercial)</div>
      <div class="gdi-table-wrap">
        <table class="gdi-table">
          <thead><tr><th>Provider</th><th>Resolution</th><th>Revisit / Bands</th><th>Cloud Limits</th><th>Formats</th><th>Pricing / Status</th></tr></thead>
          <tbody>
            ${satSources
              .map((s) => {
                const m = s.satellite_meta || {};
                return `<tr>
                  <td><strong>${esc(s.name)}</strong></td>
                  <td>${esc(m.resolution_m || '—')}</td>
                  <td>${esc(m.revisit || '—')}<br /><span style="color:var(--dim)">${esc(m.spectral_bands || '')}</span></td>
                  <td>${esc(m.cloud_limits || '—')}</td>
                  <td>${(m.formats || []).map((f) => `<span class="gdi-bdg">${esc(f)}</span>`).join(' ')}</td>
                  <td><span class="gdi-bdg ${s.pricing === 'free' ? 'ok' : 'warn'}">${esc(s.pricing)}</span> <span class="gdi-bdg ${statusBadgeClass(s.status)}">${esc(s.status)}</span></td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById('sat-search-btn').addEventListener('click', async () => {
      const presetKey = document.getElementById('sat-preset').value;
      const provider = document.getElementById('sat-provider').value;
      const maxCloud = Number(document.getElementById('sat-cloud').value || 40);
      const bbox = AOI_PRESETS[presetKey]?.bbox || [5.5, 9.0, 7.5, 11.0];
      setBusy('Querying STAC catalogs...');
      try {
        const res = await api('/api/satellite/search', {
          method: 'POST',
          body: JSON.stringify({ provider, bbox, maxCloud, limit: 8 }),
        });
        state.lastScenes = res.scenes || [];
        document.getElementById('sat-results').innerHTML = renderSatelliteTable(state.lastScenes);
        const summary = (res.results || []).map((r) => `${r.source_id}: ${r.ok ? r.count + ' scenes' : r.error}`).join(' | ');
        setBusy(summary || 'STAC search finished.');
      } catch (e) {
        setBusy(`STAC search failed: ${e.message}`);
      }
    });

    document.getElementById('sat-plot-btn').addEventListener('click', () => {
      const scenes = state.lastScenes.length ? state.lastScenes : storedScenes;
      if (window.OSINT_MAP_BRIDGE && scenes.length) {
        window.OSINT_MAP_BRIDGE.plotStacFootprints(scenes);
        setBusy(`Plotted ${scenes.length} STAC footprint(s) on map.`);
      } else {
        setBusy('No scenes to plot yet — run Search STAC first.');
      }
    });

    document.getElementById('sat-clear-btn').addEventListener('click', () => {
      if (window.OSINT_MAP_BRIDGE) window.OSINT_MAP_BRIDGE.clearStacFootprints();
      setBusy('Cleared STAC footprints from map.');
    });
  }

  function renderSatelliteTable(rows) {
    if (!rows.length) {
      return '<div class="empty-state">No STAC scenes retrieved yet. Click Search STAC above to query real Copernicus Sentinel-2 and USGS Landsat metadata.</div>';
    }
    return `<table class="gdi-table">
      <thead><tr><th>Scene / Source</th><th>Acquisition Date</th><th>Processing Date</th><th>Res.</th><th>Cloud</th><th>Type</th></tr></thead>
      <tbody>
        ${rows
          .map((r) => {
            const m = r.metadata || r;
            return `<tr>
              <td><strong>${esc(r.external_id || r.id)}</strong><br /><span style="color:var(--dim)">${esc(r.source_id)} · ${esc(m.collection || '')}</span></td>
              <td>${esc(m.acquisition_date || r.observation_date || '—')}</td>
              <td>${esc(m.processing_date || r.publication_date || '—')}</td>
              <td>${esc(m.resolution_m ? m.resolution_m + 'm' : '—')}</td>
              <td>${m.cloud_cover_pct !== null && m.cloud_cover_pct !== undefined ? Number(m.cloud_cover_pct).toFixed(1) + '%' : '—'}</td>
              <td><span class="gdi-bdg meta">ARCHIVED</span></td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;
  }

  // ---------- 4. Maritime ----------
  async function renderMaritime(container) {
    const srcRes = await api('/api/sources?category=maritime');
    container.innerHTML = `
      <div class="gdi-banner">
        <strong>OBSERVED vs INFERRED:</strong> Actual AIS transponder pings represent <em>observed</em> positions only when transponders transmit truthfully. Dark-fleet/spoofed voyages, fishing effort scores, and route predictions are <em>inferred</em> and flagged accordingly.
      </div>
      <div class="gdi-grid">
        ${(srcRes.sources || [])
          .map(
            (s) => `
          <div class="gdi-card st-${esc(s.status)}">
            <div class="gdi-card-head">
              <div class="gdi-card-title">${esc(s.name)}</div>
              <span class="gdi-bdg ${statusBadgeClass(s.status)}">${esc(s.status)}</span>
            </div>
            <div class="gdi-badges">
              <span class="gdi-bdg ${s.pricing === 'free' ? 'ok' : 'err'}">${esc(s.pricing)}</span>
              <span class="gdi-bdg ${s.commercial_allowed ? 'ok' : 'warn'}">${s.commercial_allowed ? 'COMM OK' : 'NON-COMMERCIAL'}</span>
            </div>
            <div class="gdi-meta">${esc(s.datasets)}<br /><br />${esc(s.data_quality_notes)}</div>
            <div class="gdi-card-foot">
              <a class="gdi-bdg info" href="${esc(safeUrl(s.docs_url || s.website))}" target="_blank" rel="noopener noreferrer">Official Docs ↗</a>
            </div>
          </div>`
          )
          .join('')}
      </div>
    `;
  }

  // ---------- 5, 6, 7. Domain Observation Views ----------
  async function renderDomainView(container, domain, title, note) {
    const obsRes = await api(`/api/observations?domain=${domain}&limit=50`);
    const rows = obsRes.observations || [];
    const groups = domain === 'conflict' ? new Set(rows.map((r) => r.syndication_group || r.id)).size : null;

    container.innerHTML = `
      <div class="gdi-banner ok"><strong>${esc(title)}:</strong> ${esc(note)}
        ${groups !== null && rows.length ? `<br />Syndication check: <strong>${rows.length}</strong> report(s) clustered into <strong>${groups}</strong> independent group(s).` : ''}
      </div>
      <div class="gdi-toolbar">
        <button type="button" class="gdi-btn g" id="dom-sync-btn">↻ Sync All Keyless Sources</button>
        ${domain === 'economic' ? `<button type="button" class="gdi-btn" id="dom-demo-btn">View Demographics (WHO/WB)</button>` : ''}
      </div>
      <div class="gdi-table-wrap">
        ${rows.length
          ? rows
              .map(
                (r) => `
              <div class="gdi-obs-row">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <strong>${r.url ? `<a href="${esc(safeUrl(r.url))}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>` : esc(r.title)}</strong>
                  <span>
                    <span class="gdi-bdg ${r.epistemic_label === 'VERIFIED_FACT' ? 'ok' : r.epistemic_label === 'FORECAST' ? 'meta' : 'warn'}">${esc(r.epistemic_label)}</span>
                    <span class="gdi-bdg">${esc(r.source_id)}</span>
                    <span class="gdi-cite">[obs:${r.id}]</span>
                  </span>
                </div>
                <div class="gdi-meta">${esc(r.summary || '')} · Obs: ${esc(r.observation_date || 'n/a')} · Ingested: ${esc(r.ingested_at.slice(0, 16))}Z ${r.country_iso3 ? `· ${esc(r.country_iso3)}` : ''}</div>
              </div>`
              )
              .join('')
          : `<div class="empty-state">No ingested ${esc(domain)} observations yet. Click Sync All Keyless Sources to pull real data.</div>`}
      </div>
    `;
    document.getElementById('dom-sync-btn').addEventListener('click', syncAllEnabled);
    const demoBtn = document.getElementById('dom-demo-btn');
    if (demoBtn) demoBtn.addEventListener('click', () => renderDomainView(container, 'demographic', 'DEMOGRAPHIC & HEALTH', 'Keyless World Bank population & WHO Global Health Observatory OData indicators.'));
  }

  // ---------- 8. Pipeline & Cost Monitor ----------
  async function renderPipeline(container) {
    const [runsRes, costRes] = await Promise.all([api('/api/pipeline/runs'), api('/api/costs')]);
    const t = costRes.totals || {};
    const dbKb = ((costRes.db_size_bytes || 0) / 1024).toFixed(1);

    container.innerHTML = `
      <div class="gdi-kpis">
        <div class="gdi-kpi"><div class="gdi-kpi-v">${t.requests ?? 0}</div><div class="gdi-kpi-l">Total API Requests</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--t)">${t.cache_hits ?? 0}</div><div class="gdi-kpi-l">Cache Hits Saved</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:${t.failed ? 'var(--r)' : 'var(--g)'}">${t.failed ?? 0}</div><div class="gdi-kpi-l">Failed Requests</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--g)">$${Number(t.estimated_cost_usd || 0).toFixed(2)}</div><div class="gdi-kpi-l">Est. Spend (USD)</div></div>
        <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--p)">${dbKb} KB</div><div class="gdi-kpi-l">SQLite Storage</div></div>
      </div>

      <div class="gdi-toolbar">
        <button type="button" class="gdi-btn g" id="pip-sync-all">↻ Run All Enabled Connectors</button>
      </div>

      <div class="gdi-sec-title">RECENT INGESTION RUNS</div>
      <div class="gdi-table-wrap">
        <table class="gdi-table">
          <thead><tr><th>Started (UTC)</th><th>Source</th><th>Status</th><th>HTTP</th><th>Fetched / New / Dedup</th><th>Latency</th><th>Cache</th><th>Error</th></tr></thead>
          <tbody>
            ${(runsRes.runs || []).length
              ? runsRes.runs
                  .map(
                    (r) => `<tr>
                      <td>${esc((r.started_at || '').slice(0, 19).replace('T', ' '))}</td>
                      <td>${esc(r.source_name || r.source_id)}</td>
                      <td><span class="gdi-bdg ${r.status === 'success' ? 'ok' : r.status === 'awaiting_auth' ? 'warn' : 'err'}">${esc(r.status)}</span></td>
                      <td>${esc(r.http_status ?? '—')}</td>
                      <td>${r.records_fetched} / ${r.records_inserted} / ${r.records_deduped}</td>
                      <td>${r.latency_ms} ms</td>
                      <td>${r.cache_hit ? 'HIT' : 'MISS'}</td>
                      <td style="color:var(--r)">${esc(r.error_message || '')}</td>
                    </tr>`
                  )
                  .join('')
              : '<tr><td colspan="8" style="color:var(--dim)">No runs recorded yet.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    document.getElementById('pip-sync-all').addEventListener('click', syncAllEnabled);
  }

  // ---------- 9. Quality, Self-Eval, AI Models, Forecasts & Cross-Domain Context ----------
  async function renderQuality(container) {
    const [evalRes, modelsRes, fcRes, ctxRes] = await Promise.all([
      api('/api/quality/eval'),
      api('/api/models'),
      api('/api/forecasts'),
      api(`/api/context/${state.contextCountry}`),
    ]);
    const ev = evalRes.evaluation;
    const m = ev?.metrics || {};

    container.innerHTML = `
      <div class="gdi-toolbar">
        <button type="button" class="gdi-btn g" id="q-run-eval">▶ Run Self-Evaluation</button>
        <select id="q-ctx-country" class="gdi-select">
          ${['NGA', 'IRN', 'LBN', 'UKR', 'SDN', 'MLI']
            .map((c) => `<option value="${c}" ${state.contextCountry === c ? 'selected' : ''}>Country Context: ${c}</option>`)
            .join('')}
        </select>
        <input id="q-rag-q" class="gdi-input" type="search" placeholder="Search knowledge base (RAG)..." />
        <button type="button" class="gdi-btn" id="q-rag-btn">Search</button>
      </div>
      <div id="q-rag-results"></div>

      ${ev
        ? `<div class="gdi-kpis">
            <div class="gdi-kpi"><div class="gdi-kpi-v">${esc(m.overall_score)}%</div><div class="gdi-kpi-l">Overall Quality</div></div>
            <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--t)">${esc(m.provenance_completeness_pct)}%</div><div class="gdi-kpi-l">Provenance Complete</div></div>
            <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--g)">${esc(m.source_independence_pct)}%</div><div class="gdi-kpi-l">Source Independence</div></div>
            <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--a)">${esc(m.connector_health_pct)}%</div><div class="gdi-kpi-l">Connector Health</div></div>
            <div class="gdi-kpi"><div class="gdi-kpi-v" style="color:var(--p)">${m.avg_brier_score !== null && m.avg_brier_score !== undefined ? esc(m.avg_brier_score) : 'N/A'}</div><div class="gdi-kpi-l">Avg Brier Score</div></div>
          </div>
          ${(ev.findings || []).length ? `<div class="gdi-banner">${ev.findings.map((f) => `• ${esc(f)}`).join('<br />')}</div>` : ''}`
        : '<div class="gdi-banner">No evaluation run yet. Click Run Self-Evaluation above.</div>'}

      <div class="gdi-two-col">
        <div>
          <div class="gdi-sec-title">CROSS-DOMAIN CONTEXT (${esc(ctxRes.country_iso3)})</div>
          <div class="gdi-card">
            <div class="gdi-meta">
              Total linked observations: <strong>${ctxRes.total_observations}</strong> ·
              Independent conflict clusters: <strong>${ctxRes.independent_conflict_clusters}</strong><br />
              Epistemic breakdown:
              Verified Fact: ${ctxRes.epistemic_summary.VERIFIED_FACT} ·
              Reported Claim: ${ctxRes.epistemic_summary.REPORTED_CLAIM} ·
              Estimate: ${ctxRes.epistemic_summary.ESTIMATE} ·
              Forecast: ${ctxRes.epistemic_summary.FORECAST}<br />
              ${ctxRes.data_gaps.length ? `<span style="color:var(--a)">Domain gaps: ${esc(ctxRes.data_gaps.join(', '))}</span>` : '<span style="color:var(--g)">All core domains populated.</span>'}
            </div>
            <div style="margin-top:6px;max-height:180px;overflow-y:auto">
              ${(ctxRes.citations || []).map((c) => `<div class="gdi-meta" style="border-top:1px solid var(--border);padding:3px 0"><span class="gdi-cite">[${esc(c.ref)}]</span> <strong>${esc(c.source)}</strong> (${esc(c.epistemic_label)}): ${esc(c.title)}</div>`).join('') || '<div class="gdi-meta">No country observations yet — sync keyless sources.</div>'}
            </div>
          </div>
        </div>

        <div>
          <div class="gdi-sec-title">AI MODEL INTELLIGENCE MANAGER</div>
          <div class="gdi-table-wrap">
            <table class="gdi-table">
              <thead><tr><th>Role</th><th>Model / Provider</th><th>Cost</th><th>Status</th></tr></thead>
              <tbody>
                ${(modelsRes.models || [])
                  .map(
                    (md) => `<tr>
                      <td>${esc(md.role)}</td>
                      <td><strong>${esc(md.provider)}</strong><br />${esc(md.model_name)}<br /><span style="color:var(--dim)">Fallback: ${esc(md.fallback_model_id || 'none')}</span></td>
                      <td>${esc(md.relative_cost)}</td>
                      <td><span class="gdi-bdg ${md.effective_status === 'operational' ? 'ok' : md.effective_status === 'configured_ready' ? 'info' : 'warn'}">${esc(md.effective_status)}</span></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      <div class="gdi-sec-title">IMMUTABLE FORECAST REGISTRY &amp; BRIER CALIBRATION</div>
      <div class="gdi-table-wrap">
        <table class="gdi-table">
          <thead><tr><th>Forecast</th><th>Prob.</th><th>Horizon</th><th>Outcome / Brier</th><th>Action</th></tr></thead>
          <tbody>
            ${(fcRes.forecasts || [])
              .map(
                (f) => `<tr>
                  <td><strong>${esc(f.title)}</strong> (${esc(f.country_iso3 || 'GLB')})<br /><span style="color:var(--dim)">${esc(f.statement)}</span></td>
                  <td><strong>${Math.round(Number(f.probability) * 100)}%</strong></td>
                  <td>${esc(f.horizon_date || '—')}</td>
                  <td>${f.outcome === null || f.outcome === undefined ? '<span class="gdi-bdg warn">OPEN</span>' : `Outcome: ${f.outcome} · Brier: <strong>${esc(f.brier_score)}</strong>`}</td>
                  <td>${f.outcome === null || f.outcome === undefined
                    ? `<button type="button" class="gdi-btn g" data-resolve-fc="${esc(f.id)}" data-outcome="1">True (1)</button> <button type="button" class="gdi-btn r" data-resolve-fc="${esc(f.id)}" data-outcome="0">False (0)</button>`
                    : 'Immutable'}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;

    document.getElementById('q-run-eval').addEventListener('click', async () => {
      setBusy('Running self-evaluation...');
      await api('/api/quality/eval', { method: 'POST', body: '{}' });
      setBusy('Self-evaluation updated.');
      loadSubview();
    });
    document.getElementById('q-ctx-country').addEventListener('change', (e) => {
      state.contextCountry = e.target.value;
      loadSubview();
    });
    document.getElementById('q-rag-btn').addEventListener('click', async () => {
      const q = document.getElementById('q-rag-q').value.trim();
      const res = await api(`/api/rag/search?q=${encodeURIComponent(q)}`);
      document.getElementById('q-rag-results').innerHTML = `
        <div class="gdi-table-wrap" style="margin-bottom:10px">
          ${(res.results || []).length
            ? res.results.slice(0, 8).map((r) => `<div class="gdi-obs-row"><span class="gdi-cite">[obs:${r.id}]</span> <strong>${esc(r.title)}</strong> <span class="gdi-bdg">${esc(r.epistemic_label)}</span><div class="gdi-meta">${esc(r.summary || '')}</div></div>`).join('')
            : '<div class="gdi-obs-row" style="color:var(--dim)">No matching knowledge records.</div>'}
        </div>`;
    });
  }

  // ---------- 10. Connections & Human Approval Queue ----------
  async function renderConnections(container) {
    const [envRes, aprRes] = await Promise.all([api('/api/env-status'), api('/api/approvals')]);

    container.innerHTML = `
      <div class="gdi-banner ok">
        <strong>SECURITY BOUNDARY:</strong> Secrets live exclusively in server-side <code>.env</code> (see <code>.env.example</code>). This UI only reads boolean configured flags — API keys and tokens are NEVER sent to the browser.
      </div>
      <div class="gdi-two-col">
        <div>
          <div class="gdi-sec-title">ENVIRONMENT CREDENTIAL STATUS (.env)</div>
          <div class="gdi-table-wrap">
            <table class="gdi-table">
              <thead><tr><th>Variable</th><th>Status</th></tr></thead>
              <tbody>
                ${(envRes.keys || [])
                  .map(
                    (k) => `<tr>
                      <td><code>${esc(k.name)}</code></td>
                      <td><span class="gdi-bdg ${k.configured ? 'ok' : 'warn'}">${k.configured ? 'CONFIGURED' : 'NOT SET'}</span></td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        </div>

        <div>
          <div class="gdi-sec-title">HUMAN OVERSIGHT APPROVAL QUEUE</div>
          <div class="gdi-grid" style="grid-template-columns:1fr">
            ${(aprRes.approvals || [])
              .map(
                (a) => `
              <div class="gdi-card st-${a.status === 'approved' ? 'operational' : a.status === 'rejected' ? 'degraded' : 'awaiting_auth'}">
                <div class="gdi-card-head">
                  <div class="gdi-card-title">${esc(a.title)}</div>
                  <span class="gdi-bdg ${a.status === 'approved' ? 'ok' : a.status === 'rejected' ? 'err' : 'warn'}">${esc(a.status)}</span>
                </div>
                <div class="gdi-badges">
                  <span class="gdi-bdg">${esc(a.action_type)}</span>
                  <span class="gdi-bdg ${a.risk_level === 'HIGH' ? 'err' : a.risk_level === 'MEDIUM' ? 'warn' : 'ok'}">RISK: ${esc(a.risk_level)}</span>
                  <span class="gdi-bdg">${esc(a.estimated_cost)}</span>
                </div>
                <div class="gdi-meta">${esc(a.description)}</div>
                ${a.status === 'pending'
                  ? `<div class="gdi-card-foot">
                      <button type="button" class="gdi-btn g" data-apr-id="${esc(a.id)}" data-apr-dec="approved">Approve</button>
                      <button type="button" class="gdi-btn r" data-apr-id="${esc(a.id)}" data-apr-dec="rejected">Reject / Hold</button>
                    </div>`
                  : `<div class="gdi-meta">Decided: ${esc(a.decided_at || '')}</div>`}
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
  }

  async function loadSubview() {
    renderSubnav();
    const container = document.getElementById('gdi-content');
    if (!container) return;
    if (state.backendOk === null) await checkBackend();
    if (!state.backendOk) {
      renderOfflineNotice(container);
      return;
    }

    try {
      if (state.subview === 'directory') await renderDirectory(container);
      else if (state.subview === 'discovery') await renderDiscovery(container);
      else if (state.subview === 'satellite') await renderSatellite(container);
      else if (state.subview === 'maritime') await renderMaritime(container);
      else if (state.subview === 'conflict') await renderDomainView(container, 'conflict', 'CONFLICT & EVENTS', 'Unified timeline from connected feeds (GDELT live, plus ACLED/UCDP when .env keys are provided).');
      else if (state.subview === 'economic') await renderDomainView(container, 'economic', 'ECONOMIC & TRADE', 'Keyless World Bank v2, IMF DataMapper (forecasts explicitly labeled), and UN Comtrade v1 preview.');
      else if (state.subview === 'environment') await renderDomainView(container, 'environment', 'ENVIRONMENTAL & GEO', 'USGS M4.5+ earthquakes (verified primary feed) and Open-Meteo regional conditions.');
      else if (state.subview === 'pipeline') await renderPipeline(container);
      else if (state.subview === 'quality') await renderQuality(container);
      else if (state.subview === 'connections') await renderConnections(container);
    } catch (err) {
      container.innerHTML = `<div class="gdi-banner err">Error loading view: ${esc(err.message)}</div>`;
    }
  }

  function init() {
    const root = document.getElementById('tv-gdi');
    if (!root) return;

    root.addEventListener('click', async (e) => {
      const subBtn = e.target.closest('[data-gdisub]');
      if (subBtn) {
        state.subview = subBtn.dataset.gdisub;
        loadSubview();
        return;
      }

      const syncBtn = e.target.closest('[data-sync-src]');
      if (syncBtn) {
        const id = syncBtn.dataset.syncSrc;
        setBusy(`Syncing ${id}...`);
        try {
          const res = await api(`/api/sources/${id}/sync`, { method: 'POST', body: JSON.stringify({ force: true }) });
          setBusy(res.awaitingAuth ? `${id}: awaiting_auth (${res.error})` : `${id}: ${res.status} (fetched ${res.fetched || 0}, new ${res.inserted || 0})`);
          loadSubview();
        } catch (err) {
          setBusy(`${id} failed: ${err.message}`);
        }
        return;
      }

      const toggleBtn = e.target.closest('[data-toggle-src]');
      if (toggleBtn) {
        const id = toggleBtn.dataset.toggleSrc;
        const enabled = toggleBtn.dataset.nextEnabled === '1';
        await api(`/api/sources/${id}`, { method: 'PATCH', body: JSON.stringify({ enabled, approved: enabled }) });
        loadSubview();
        return;
      }

      const fcBtn = e.target.closest('[data-resolve-fc]');
      if (fcBtn) {
        const id = fcBtn.dataset.resolveFc;
        const outcome = Number(fcBtn.dataset.outcome);
        await api(`/api/forecasts/${id}/resolve`, { method: 'POST', body: JSON.stringify({ outcome }) });
        setBusy(`Forecast ${id} resolved as ${outcome} (Brier score recorded).`);
        loadSubview();
        return;
      }

      const aprBtn = e.target.closest('[data-apr-id]');
      if (aprBtn) {
        await api(`/api/approvals/${aprBtn.dataset.aprId}`, {
          method: 'POST',
          body: JSON.stringify({ status: aprBtn.dataset.aprDec }),
        });
        setBusy(`Approval ${aprBtn.dataset.aprId} marked ${aprBtn.dataset.aprDec}.`);
        loadSubview();
      }
    });

    window.OSINT_GDI = { open: loadSubview };
  }

  document.addEventListener('DOMContentLoaded', init);
})();
