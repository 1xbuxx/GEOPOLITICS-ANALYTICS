'use strict';

// Focus countries for multi-domain macro/health/climate/conflict correlation
const DEFAULT_COUNTRIES = [
  { iso3: 'NGA', iso2: 'NG', name: 'Nigeria', region: 'africa', lat: 9.08, lon: 8.68, bbox: [2.6, 4.2, 14.7, 13.9] },
  { iso3: 'IRN', iso2: 'IR', name: 'Iran', region: 'mideast', lat: 32.43, lon: 53.69, bbox: [44.0, 25.0, 63.3, 39.8] },
  { iso3: 'LBN', iso2: 'LB', name: 'Lebanon', region: 'mideast', lat: 33.85, lon: 35.86, bbox: [35.1, 33.0, 36.7, 34.7] },
  { iso3: 'UKR', iso2: 'UA', name: 'Ukraine', region: 'ukraine', lat: 48.38, lon: 31.17, bbox: [22.1, 44.3, 40.2, 52.4] },
  { iso3: 'SDN', iso2: 'SD', name: 'Sudan', region: 'africa', lat: 12.86, lon: 30.22, bbox: [21.8, 8.6, 38.6, 22.2] },
  { iso3: 'MLI', iso2: 'ML', name: 'Mali', region: 'africa', lat: 17.57, lon: -4.0, bbox: [-12.2, 10.1, 4.3, 25.0] },
];

const STOP_WORDS = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'over', 'after', 'about', 'amid', 'have', 'says', 'said', 'near', 'more', 'than', 'will', 'new']);

function titleTokens(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));
}

function jaccardSimilarity(tokensA, tokensB) {
  const a = new Set(tokensA);
  const b = new Set(tokensB);
  if (!a.size || !b.size) return 0;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

function findSyndicationGroup(dbApi, title, fallbackGroup) {
  const tokens = titleTokens(title);
  if (tokens.length < 3) return fallbackGroup || null;
  const recent = dbApi.db
    .prepare("SELECT title, syndication_group FROM observations WHERE domain = 'conflict' ORDER BY id DESC LIMIT 120")
    .all();
  for (const r of recent) {
    if (jaccardSimilarity(tokens, titleTokens(r.title)) >= 0.55) {
      return r.syndication_group || dbApi.sha256(r.title.toLowerCase().slice(0, 60)).slice(0, 12);
    }
  }
  return fallbackGroup || dbApi.sha256(tokens.slice(0, 6).join(' ')).slice(0, 12);
}

function hasEnvKeys(source) {
  const keys = JSON.parse(source.env_keys_json || '[]');
  return keys.every((k) => Boolean(process.env[k] && String(process.env[k]).trim()));
}

async function fetchWithPolicy(dbApi, { sourceId, url, method = 'GET', headers = {}, body = null, ttlMs = 10 * 60 * 1000, timeoutMs = 10000, retries = 2, skipCache = false }) {
  const cacheKey = dbApi.sha256(`${method}|${url}|${body || ''}`);
  if (!skipCache && method === 'GET') {
    const cached = dbApi.getCached(cacheKey);
    if (cached) {
      dbApi.recordUsage({ sourceId, category: 'api', ok: true, cacheHit: true, bytes: cached.body.length });
      return { ok: true, status: cached.status_code, text: cached.body, cacheHit: true, bytes: cached.body.length };
    }
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, {
        method,
        headers: {
          'User-Agent': 'OSINT-HUD-LocalIntel/1.0 (+authorized-open-data)',
          Accept: 'application/json, text/plain, */*',
          ...headers,
        },
        body,
        signal: controller.signal,
      });
      const text = await resp.text();
      clearTimeout(timer);

      if (resp.status === 429 || resp.status >= 500) {
        lastErr = new Error(`HTTP ${resp.status}`);
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
          continue;
        }
        dbApi.recordUsage({ sourceId, category: 'api', ok: false, bytes: text.length });
        return { ok: false, status: resp.status, text, error: `HTTP ${resp.status}`, cacheHit: false, bytes: text.length };
      }

      if (!resp.ok) {
        dbApi.recordUsage({ sourceId, category: 'api', ok: false, bytes: text.length });
        return { ok: false, status: resp.status, text, error: `HTTP ${resp.status}: ${text.slice(0, 140)}`, cacheHit: false, bytes: text.length };
      }

      if (method === 'GET' && ttlMs > 0) {
        dbApi.setCached(cacheKey, sourceId, resp.status, text, ttlMs);
      }
      dbApi.recordUsage({ sourceId, category: 'api', ok: true, bytes: text.length });
      return { ok: true, status: resp.status, text, cacheHit: false, bytes: text.length };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * Math.pow(2, attempt)));
        continue;
      }
    }
  }
  dbApi.recordUsage({ sourceId, category: 'api', ok: false });
  return { ok: false, status: 0, error: lastErr?.name === 'AbortError' ? 'Request timed out' : String(lastErr?.message || lastErr), cacheHit: false, bytes: 0 };
}

// ---------- Individual Real Connectors ----------
async function syncGdelt(dbApi, source, options = {}) {
  const query = options.query || '(Hormuz OR Iran OR Lebanon OR Ukraine OR Sudan OR Nigeria OR Sahel OR Myanmar OR Taiwan) sourcelang:english';
  const params = new URLSearchParams({
    query,
    mode: 'artlist',
    format: 'json',
    maxrecords: String(options.maxRecords || 15),
    timespan: options.timespan || '48h',
    sort: 'date',
  });
  const res = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url: `https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}`,
    ttlMs: 10 * 60 * 1000,
    timeoutMs: 18000,
    retries: 1,
    skipCache: Boolean(options.force),
  });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };

  const json = JSON.parse(res.text);
  const articles = Array.isArray(json.articles) ? json.articles : [];
  let inserted = 0;
  let deduped = 0;

  for (const a of articles) {
    const title = (a.title || '').trim();
    if (!title) continue;
    const matched = DEFAULT_COUNTRIES.find((c) => title.toLowerCase().includes(c.name.toLowerCase()));
    const pubDate = a.seendate && a.seendate.length >= 15
      ? `${a.seendate.slice(0, 4)}-${a.seendate.slice(4, 6)}-${a.seendate.slice(6, 8)}T${a.seendate.slice(9, 11)}:${a.seendate.slice(11, 13)}:00Z`
      : null;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'conflict',
      external_id: a.url,
      title,
      summary: `Source: ${a.domain || 'unknown'}${a.sourcecountry ? ' (' + a.sourcecountry + ')' : ''}`,
      country_iso3: matched?.iso3 || null,
      region: matched?.region || 'global',
      lat: matched?.lat ?? null,
      lon: matched?.lon ?? null,
      observation_date: pubDate,
      publication_date: pubDate,
      epistemic_label: 'REPORTED_CLAIM',
      source_tier: 'secondary',
      reliability_weight: 0.65,
      url: a.url,
      metadata: { domain: a.domain, sourcecountry: a.sourcecountry, language: a.language },
      syndication_group: findSyndicationGroup(dbApi, title),
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, cacheHit: res.cacheHit, fetched: articles.length, inserted, deduped };
}

async function syncUsgsEarthquakes(dbApi, source, options = {}) {
  const res = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson',
    ttlMs: 5 * 60 * 1000,
    timeoutMs: 10000,
    skipCache: Boolean(options.force),
  });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };

  const json = JSON.parse(res.text);
  const features = Array.isArray(json.features) ? json.features.slice(0, 40) : [];
  let inserted = 0;
  let deduped = 0;

  for (const f of features) {
    const p = f.properties || {};
    const [lon, lat, depth] = f.geometry?.coordinates || [];
    const obsDate = p.time ? new Date(p.time).toISOString() : null;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'environment',
      external_id: f.id,
      title: `M${p.mag ?? '?'} Earthquake — ${p.place || 'Unknown location'}`,
      summary: `Depth: ${depth ?? '?'} km · Status: ${p.status || 'reviewed'} · Tsunami alert: ${p.tsunami ? 'YES' : 'NO'}`,
      region: 'global',
      lat,
      lon,
      geometry: f.geometry,
      observation_date: obsDate,
      publication_date: p.updated ? new Date(p.updated).toISOString() : obsDate,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.98,
      value_num: p.mag ?? null,
      value_unit: 'Mw',
      indicator_code: 'USGS_EQ_MAG',
      url: p.url,
      metadata: { depth_km: depth, alert: p.alert, felt: p.felt },
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, cacheHit: res.cacheHit, fetched: features.length, inserted, deduped };
}

async function syncWorldBank(dbApi, source, options = {}) {
  const countries = options.countries || DEFAULT_COUNTRIES.map((c) => c.iso3).join(';');
  const indicators = [
    { code: 'NY.GDP.MKTP.CD', label: 'GDP (current USD)', unit: 'USD', domain: 'economic' },
    { code: 'FP.CPI.TOTL.ZG', label: 'Inflation, consumer prices (annual %)', unit: '%', domain: 'economic' },
    { code: 'SP.POP.TOTL', label: 'Population, total', unit: 'people', domain: 'demographic' },
  ];

  let fetched = 0;
  let inserted = 0;
  let deduped = 0;
  let lastStatus = 200;
  let anyCache = false;

  for (const ind of indicators) {
    const url = `https://api.worldbank.org/v2/country/${encodeURIComponent(countries)}/indicator/${ind.code}?format=json&mrv=3&per_page=50`;
    const res = await fetchWithPolicy(dbApi, {
      sourceId: source.id,
      url,
      ttlMs: 12 * 60 * 60 * 1000,
      timeoutMs: 12000,
      skipCache: Boolean(options.force),
    });
    if (!res.ok) return { ...res, fetched, inserted, deduped };
    lastStatus = res.status;
    if (res.cacheHit) anyCache = true;

    const payload = JSON.parse(res.text);
    const rows = Array.isArray(payload?.[1]) ? payload[1] : [];
    fetched += rows.length;

    for (const row of rows) {
      if (row.value === null || row.value === undefined) continue;
      const iso3 = row.countryiso3code;
      const matched = DEFAULT_COUNTRIES.find((c) => c.iso3 === iso3);
      const r = dbApi.insertObservation({
        source_id: source.id,
        domain: ind.domain,
        external_id: `${ind.code}:${iso3}:${row.date}`,
        title: `${row.country?.value || iso3} — ${ind.label} (${row.date})`,
        summary: `Value: ${Number(row.value).toLocaleString()} ${ind.unit}`,
        country_iso3: iso3,
        region: matched?.region || 'global',
        lat: matched?.lat ?? null,
        lon: matched?.lon ?? null,
        observation_date: `${row.date}-01-01`,
        publication_date: payload?.[0]?.lastupdated || null,
        epistemic_label: 'VERIFIED_FACT',
        source_tier: 'primary',
        reliability_weight: 0.96,
        value_num: Number(row.value),
        value_unit: ind.unit,
        indicator_code: ind.code,
        url: `https://data.worldbank.org/indicator/${ind.code}?locations=${row.country?.id || ''}`,
      });
      if (r.inserted) inserted++;
      else deduped++;
    }
  }
  return { ok: true, status: lastStatus, cacheHit: anyCache, fetched, inserted, deduped };
}

async function syncImf(dbApi, source, options = {}) {
  const indicators = [
    { code: 'NGDP_RPCH', label: 'Real GDP growth', unit: '%' },
    { code: 'PCPIPCH', label: 'Inflation rate (CPI avg)', unit: '%' },
    { code: 'GGXWDG_NGDP', label: 'Gross government debt (% GDP)', unit: '% GDP' },
  ];
  const currentYear = new Date().getFullYear();
  let fetched = 0;
  let inserted = 0;
  let deduped = 0;
  let lastStatus = 200;
  let anyCache = false;

  const allowedIso = new Set((options.countries || DEFAULT_COUNTRIES.map((c) => c.iso3)));
  for (const ind of indicators) {
    const isoList = [...allowedIso].join('/');
    const url = `https://www.imf.org/external/datamapper/api/v1/${ind.code}/${isoList}`;
    const res = await fetchWithPolicy(dbApi, {
      sourceId: source.id,
      url,
      ttlMs: 12 * 60 * 60 * 1000,
      timeoutMs: 12000,
      skipCache: Boolean(options.force),
    });
    if (!res.ok) return { ...res, fetched, inserted, deduped };
    lastStatus = res.status;
    if (res.cacheHit) anyCache = true;

    const json = JSON.parse(res.text);
    const values = json?.values?.[ind.code] || {};
    for (const [iso3, byYear] of Object.entries(values)) {
      if (!allowedIso.has(iso3)) continue;
      const matched = DEFAULT_COUNTRIES.find((c) => c.iso3 === iso3);
      for (const year of [currentYear - 1, currentYear, currentYear + 1]) {
        const val = byYear?.[String(year)];
        if (val === undefined || val === null) continue;
        fetched++;
        const isForecast = year >= currentYear;
        const r = dbApi.insertObservation({
          source_id: source.id,
          domain: 'economic',
          external_id: `${ind.code}:${iso3}:${year}`,
          title: `${matched?.name || iso3} — IMF ${ind.label} (${year})`,
          summary: `${isForecast ? 'IMF WEO Projection' : 'IMF WEO Historical'}: ${val} ${ind.unit}`,
          country_iso3: iso3,
          region: matched?.region || 'global',
          lat: matched?.lat ?? null,
          lon: matched?.lon ?? null,
          observation_date: `${year}-01-01`,
          epistemic_label: isForecast ? 'FORECAST' : 'VERIFIED_FACT',
          source_tier: 'primary',
          reliability_weight: isForecast ? 0.78 : 0.94,
          value_num: Number(val),
          value_unit: ind.unit,
          indicator_code: `IMF_${ind.code}`,
          url: `https://www.imf.org/external/datamapper/${ind.code}@WEO/${iso3}`,
        });
        if (r.inserted) inserted++;
        else deduped++;
      }
    }
  }
  return { ok: true, status: lastStatus, cacheHit: anyCache, fetched, inserted, deduped };
}

async function syncWhoGho(dbApi, source, options = {}) {
  const filter = DEFAULT_COUNTRIES.map((c) => `SpatialDim eq '${c.iso3}'`).join(' or ');
  const url = `https://ghoapi.azureedge.net/api/WHOSIS_000001?$filter=${encodeURIComponent(`(${filter}) and Dim1 eq 'SEX_BTSX' and TimeDim ge 2019`)}&$top=30`;
  const res = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url,
    ttlMs: 24 * 60 * 60 * 1000,
    timeoutMs: 12000,
    skipCache: Boolean(options.force),
  });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };

  const json = JSON.parse(res.text);
  const rows = Array.isArray(json.value) ? json.value : [];
  let inserted = 0;
  let deduped = 0;

  for (const row of rows) {
    const iso3 = row.SpatialDim;
    const matched = DEFAULT_COUNTRIES.find((c) => c.iso3 === iso3);
    const val = row.NumericValue;
    if (val === undefined || val === null) continue;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'demographic',
      external_id: `WHOSIS_000001:${iso3}:${row.TimeDim}`,
      title: `${matched?.name || iso3} — Life expectancy at birth (${row.TimeDim})`,
      summary: `${Number(val).toFixed(1)} years (both sexes, WHO GHO)`,
      country_iso3: iso3,
      region: matched?.region || 'global',
      lat: matched?.lat ?? null,
      lon: matched?.lon ?? null,
      observation_date: `${row.TimeDim}-01-01`,
      epistemic_label: 'ESTIMATE',
      source_tier: 'primary',
      reliability_weight: 0.93,
      value_num: Number(val),
      value_unit: 'years',
      indicator_code: 'WHOSIS_000001',
      url: 'https://www.who.int/data/gho/data/indicators/indicator-details/GHO/life-expectancy-at-birth-(years)',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, cacheHit: res.cacheHit, fetched: rows.length, inserted, deduped };
}

async function syncUnComtradePreview(dbApi, source, options = {}) {
  // UN Comtrade public preview allows max 1 period per request (500 records cap).
  // Reporter 566 = Nigeria, Partner 0 = World, Annual total goods trade (cmdCode=TOTAL)
  const period = options.period || String(new Date().getFullYear() - 2);
  const url = `https://comtradeapi.un.org/public/v1/preview/C/A/HS?reporterCode=566&partnerCode=0&cmdCode=TOTAL&period=${encodeURIComponent(period)}&maxRecords=20`;
  const res = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url,
    ttlMs: 24 * 60 * 60 * 1000,
    timeoutMs: 12000,
    skipCache: Boolean(options.force),
  });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };

  const json = JSON.parse(res.text);
  const rows = Array.isArray(json.data) ? json.data : [];
  let inserted = 0;
  let deduped = 0;

  for (const row of rows) {
    const flow = row.flowCode === 'X' ? 'Exports' : row.flowCode === 'M' ? 'Imports' : row.flowCode;
    const val = row.primaryValue ?? row.fobvalue ?? row.cifvalue;
    if (val === undefined || val === null) continue;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'economic',
      external_id: `COMTRADE:${row.reporterCode}:${row.flowCode}:${row.period}:${row.cmdCode}`,
      title: `Nigeria Total Goods ${flow} (${row.period})`,
      summary: `Value: $${(Number(val) / 1e9).toFixed(2)}B USD (UN Comtrade preview, 500-record cap)`,
      country_iso3: 'NGA',
      region: 'africa',
      lat: 9.08,
      lon: 8.68,
      observation_date: `${row.period}-01-01`,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.94,
      value_num: Number(val),
      value_unit: 'USD',
      indicator_code: `COMTRADE_${row.flowCode}`,
      url: 'https://comtradeplus.un.org/',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, cacheHit: res.cacheHit, fetched: rows.length, inserted, deduped };
}

async function syncOpenMeteo(dbApi, source, options = {}) {
  const points = [
    { name: 'Strait of Hormuz', iso3: 'IRN', region: 'mideast', lat: 26.57, lon: 56.27 },
    { name: 'Maiduguri (Borno)', iso3: 'NGA', region: 'africa', lat: 11.85, lon: 13.16 },
    { name: 'El Obeid (Sudan)', iso3: 'SDN', region: 'africa', lat: 13.18, lon: 30.22 },
    { name: 'Kyiv (Ukraine)', iso3: 'UKR', region: 'ukraine', lat: 50.45, lon: 30.52 },
  ];
  let fetched = 0;
  let inserted = 0;
  let deduped = 0;
  let lastStatus = 200;
  let anyCache = false;

  for (const pt of points) {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${pt.lat}&longitude=${pt.lon}&current=temperature_2m,precipitation,wind_speed_10m`;
    const res = await fetchWithPolicy(dbApi, {
      sourceId: source.id,
      url,
      ttlMs: 30 * 60 * 1000,
      timeoutMs: 10000,
      skipCache: Boolean(options.force),
    });
    if (!res.ok) return { ...res, fetched, inserted, deduped };
    lastStatus = res.status;
    if (res.cacheHit) anyCache = true;
    const json = JSON.parse(res.text);
    const cur = json.current || {};
    fetched++;
    const obsTime = cur.time || new Date().toISOString().slice(0, 16);
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'environment',
      external_id: `${pt.name}:${obsTime}`,
      title: `Weather — ${pt.name}: ${cur.temperature_2m ?? '?'}°C, wind ${cur.wind_speed_10m ?? '?'} km/h`,
      summary: `Precipitation: ${cur.precipitation ?? 0} mm (Open-Meteo model analysis, non-commercial tier)`,
      country_iso3: pt.iso3,
      region: pt.region,
      lat: pt.lat,
      lon: pt.lon,
      observation_date: obsTime,
      epistemic_label: 'ESTIMATE',
      source_tier: 'derived',
      reliability_weight: 0.88,
      value_num: cur.temperature_2m ?? null,
      value_unit: '°C',
      indicator_code: 'WEATHER_TEMP_2M',
      url: 'https://open-meteo.com/',
      metadata: cur,
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: lastStatus, cacheHit: anyCache, fetched, inserted, deduped };
}

async function searchStacProvider(dbApi, { sourceId, endpoint, collections, bbox, datetime, limit = 8, maxCloud = 40, skipCache = false }) {
  const payload = {
    collections,
    bbox,
    limit,
  };
  if (datetime) payload.datetime = datetime;
  if (typeof maxCloud === 'number' && !Number.isNaN(maxCloud)) {
    payload.query = { 'eo:cloud_cover': { lte: maxCloud } };
  }

  const res = await fetchWithPolicy(dbApi, {
    sourceId,
    url: endpoint,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    ttlMs: 0,
    timeoutMs: 14000,
    skipCache,
  });
  if (!res.ok) return { ...res, features: [], fetched: 0, inserted: 0, deduped: 0 };

  const json = JSON.parse(res.text);
  const features = Array.isArray(json.features) ? json.features : [];
  let inserted = 0;
  let deduped = 0;

  const normalized = features.map((f) => {
    const props = f.properties || {};
    const acq = props.datetime || props.start_datetime || null;
    const proc = props.created || props.updated || props['processing:datetime'] || null;
    const cloud = props['eo:cloud_cover'] ?? null;
    const platform = props.platform || f.collection || sourceId;
    const resM = props.gsd || (String(f.collection || '').includes('sentinel-2') ? 10 : String(f.collection || '').includes('landsat') ? 30 : null);
    const b = f.bbox || bbox;
    const centerLon = b && b.length >= 4 ? (b[0] + b[2]) / 2 : null;
    const centerLat = b && b.length >= 4 ? (b[1] + b[3]) / 2 : null;
    const previewHref =
      f.assets?.thumbnail?.href ||
      f.assets?.rendered_preview?.href ||
      f.assets?.preview?.href ||
      null;

    const r = dbApi.insertObservation({
      source_id: sourceId,
      domain: 'satellite',
      external_id: f.id,
      title: `Scene ${f.id} (${platform})`,
      summary: `Acquired: ${acq || 'unknown'} · Processed: ${proc || 'n/a'} · Cloud: ${cloud !== null ? Number(cloud).toFixed(1) + '%' : 'n/a'} · Res: ${resM ? resM + 'm' : 'n/a'} (METADATA — NOT LIVE)`,
      lat: centerLat,
      lon: centerLon,
      geometry: f.geometry,
      observation_date: acq,
      publication_date: proc,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.96,
      value_num: cloud,
      value_unit: '% cloud',
      indicator_code: 'STAC_SCENE',
      url: previewHref || endpoint,
      metadata: {
        collection: f.collection,
        platform,
        cloud_cover_pct: cloud,
        resolution_m: resM,
        acquisition_date: acq,
        processing_date: proc,
        is_live: false,
        asset_keys: Object.keys(f.assets || {}).slice(0, 12),
      },
    });
    if (r.inserted) inserted++;
    else deduped++;

    return {
      id: f.id,
      source_id: sourceId,
      collection: f.collection,
      platform,
      bbox: f.bbox,
      geometry: f.geometry,
      acquisition_date: acq,
      processing_date: proc,
      cloud_cover_pct: cloud,
      resolution_m: resM,
      preview_url: previewHref,
      is_live: false,
    };
  });

  return { ok: true, status: res.status, cacheHit: false, fetched: features.length, inserted, deduped, scenes: normalized };
}

async function syncCdseStac(dbApi, source, options = {}) {
  const end = new Date();
  const start = new Date(end.getTime() - 45 * 86400000);
  const bbox = options.bbox || [5.5, 9.0, 7.5, 11.0]; // Default: Niger State / NW Nigeria corridor
  const datetime = options.datetime || `${start.toISOString().slice(0, 10)}T00:00:00Z/${end.toISOString().slice(0, 10)}T23:59:59Z`;
  return searchStacProvider(dbApi, {
    sourceId: source.id,
    endpoint: 'https://stac.dataspace.copernicus.eu/v1/search',
    collections: options.collections || ['sentinel-2-l2a'],
    bbox,
    datetime,
    limit: options.limit || 6,
    maxCloud: options.maxCloud ?? 40,
    skipCache: Boolean(options.force),
  });
}

async function syncUsgsLandsatStac(dbApi, source, options = {}) {
  const end = new Date();
  const start = new Date(end.getTime() - 60 * 86400000);
  const bbox = options.bbox || [55.4, 25.7, 57.2, 27.3]; // Default: Strait of Hormuz corridor
  const datetime = options.datetime || `${start.toISOString().slice(0, 10)}T00:00:00Z/${end.toISOString().slice(0, 10)}T23:59:59Z`;
  return searchStacProvider(dbApi, {
    sourceId: source.id,
    endpoint: 'https://landsatlook.usgs.gov/stac-server/search',
    collections: options.collections || ['landsat-c2l2-sr'],
    bbox,
    datetime,
    limit: options.limit || 6,
    maxCloud: options.maxCloud ?? 50,
    skipCache: Boolean(options.force),
  });
}

// ---------- Authenticated Free-Tier Connectors (honest awaiting_auth when unconfigured) ----------
async function syncNasaFirms(dbApi, source, options = {}) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing NASA_FIRMS_MAP_KEY in .env' };
  const key = process.env.NASA_FIRMS_MAP_KEY;
  const area = options.area || '2,4,15,14'; // Nigeria bbox
  const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/VIIRS_SNPP_NRT/${area}/1`;
  const res = await fetchWithPolicy(dbApi, { sourceId: source.id, url, ttlMs: 30 * 60 * 1000, timeoutMs: 12000 });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };
  const lines = res.text.trim().split('\n');
  const header = lines[0]?.split(',') || [];
  const rows = lines.slice(1, 51);
  let inserted = 0;
  let deduped = 0;
  for (const line of rows) {
    const cols = line.split(',');
    const obj = Object.fromEntries(header.map((h, i) => [h, cols[i]]));
    if (!obj.latitude || !obj.longitude) continue;
    const obsDate = `${obj.acq_date || ''}T${String(obj.acq_time || '0000').padStart(4, '0').replace(/(\d{2})(\d{2})/, '$1:$2')}:00Z`;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'environment',
      external_id: `FIRMS:${obj.latitude}:${obj.longitude}:${obsDate}`,
      title: `Thermal anomaly (${obj.satellite || 'VIIRS'}) ${obj.latitude}, ${obj.longitude}`,
      summary: `Brightness: ${obj.bright_ti4 || obj.brightness || '?'}K · Confidence: ${obj.confidence || '?'} · FRP: ${obj.frp || '?'} MW (NOT confirmed combat strike)`,
      lat: Number(obj.latitude),
      lon: Number(obj.longitude),
      observation_date: obsDate,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.91,
      value_num: Number(obj.frp || 0),
      value_unit: 'MW',
      indicator_code: 'FIRMS_FRP',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, fetched: rows.length, inserted, deduped };
}

async function syncAcled(dbApi, source) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing ACLED_EMAIL / ACLED_PASSWORD in .env' };
  const form = new URLSearchParams({
    username: process.env.ACLED_EMAIL,
    password: process.env.ACLED_PASSWORD,
    grant_type: 'password',
    client_id: 'acled',
  });
  const tokRes = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url: 'https://acleddata.com/oauth/token',
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    ttlMs: 0,
  });
  if (!tokRes.ok) return { ...tokRes, fetched: 0, inserted: 0, deduped: 0 };
  const tok = JSON.parse(tokRes.text).access_token;
  if (!tok) return { ok: false, error: 'ACLED OAuth token missing in response', fetched: 0, inserted: 0, deduped: 0 };

  const dataRes = await fetchWithPolicy(dbApi, {
    sourceId: source.id,
    url: 'https://acleddata.com/api/acled/read?limit=25',
    headers: { Authorization: `Bearer ${tok}` },
    ttlMs: 30 * 60 * 1000,
  });
  if (!dataRes.ok) return { ...dataRes, fetched: 0, inserted: 0, deduped: 0 };
  const json = JSON.parse(dataRes.text);
  const rows = Array.isArray(json.data) ? json.data : [];
  let inserted = 0;
  let deduped = 0;
  for (const row of rows) {
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'conflict',
      external_id: row.event_id_cnty,
      title: `${row.country}: ${row.sub_event_type || row.event_type}`,
      summary: `${row.notes || ''} (Fatalities: ${row.fatalities ?? 0})`,
      country_iso3: row.iso || null,
      lat: row.latitude ? Number(row.latitude) : null,
      lon: row.longitude ? Number(row.longitude) : null,
      observation_date: row.event_date,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.94,
      value_num: Number(row.fatalities || 0),
      value_unit: 'fatalities',
      indicator_code: 'ACLED_EVENT',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: dataRes.status, fetched: rows.length, inserted, deduped };
}

async function syncUcdpGed(dbApi, source) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing UCDP_TOKEN in .env' };
  const url = `https://ucdpapi.pcr.uu.se/api/gedevents/26.1?pagesize=20&page=0&token=${encodeURIComponent(process.env.UCDP_TOKEN)}`;
  const res = await fetchWithPolicy(dbApi, { sourceId: source.id, url, ttlMs: 60 * 60 * 1000 });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };
  const json = JSON.parse(res.text);
  const rows = Array.isArray(json.Result) ? json.Result : [];
  let inserted = 0;
  let deduped = 0;
  for (const row of rows) {
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'conflict',
      external_id: String(row.id),
      title: `${row.country}: ${row.dyad_name || 'Conflict event'}`,
      summary: `Best fatalities estimate: ${row.best ?? 0} (low ${row.low ?? 0}–high ${row.high ?? 0})`,
      lat: row.latitude ? Number(row.latitude) : null,
      lon: row.longitude ? Number(row.longitude) : null,
      observation_date: row.date_start,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.95,
      value_num: Number(row.best || 0),
      value_unit: 'fatalities_best',
      indicator_code: 'UCDP_GED',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, fetched: rows.length, inserted, deduped };
}

async function syncFred(dbApi, source) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing FRED_API_KEY in .env' };
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=DCOILBRENTEU&limit=10&sort_order=desc&api_key=${encodeURIComponent(process.env.FRED_API_KEY)}&file_type=json`;
  const res = await fetchWithPolicy(dbApi, { sourceId: source.id, url, ttlMs: 6 * 60 * 60 * 1000 });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };
  const json = JSON.parse(res.text);
  const rows = Array.isArray(json.observations) ? json.observations : [];
  let inserted = 0;
  let deduped = 0;
  for (const row of rows) {
    if (row.value === '.') continue;
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'economic',
      external_id: `DCOILBRENTEU:${row.date}`,
      title: `Brent Crude Spot Price (${row.date})`,
      summary: `$${row.value}/bbl (FRED DCOILBRENTEU)`,
      country_iso3: 'USA',
      region: 'global',
      observation_date: row.date,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.97,
      value_num: Number(row.value),
      value_unit: 'USD/bbl',
      indicator_code: 'DCOILBRENTEU',
      url: 'https://fred.stlouisfed.org/series/DCOILBRENTEU',
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, fetched: rows.length, inserted, deduped };
}

async function syncEia(dbApi, source) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing EIA_API_KEY in .env' };
  const url = `https://api.eia.gov/v2/petroleum/pri/spt/data/?frequency=daily&data[0]=value&length=10&sort[0][column]=period&sort[0][direction]=desc&api_key=${encodeURIComponent(process.env.EIA_API_KEY)}`;
  const res = await fetchWithPolicy(dbApi, { sourceId: source.id, url, ttlMs: 6 * 60 * 60 * 1000 });
  if (!res.ok) return { ...res, fetched: 0, inserted: 0, deduped: 0 };
  const json = JSON.parse(res.text);
  const rows = Array.isArray(json.response?.data) ? json.response.data : [];
  let inserted = 0;
  let deduped = 0;
  for (const row of rows) {
    const r = dbApi.insertObservation({
      source_id: source.id,
      domain: 'economic',
      external_id: `EIA:${row.series}:${row.period}`,
      title: `EIA Energy Spot — ${row['product-name'] || row.series} (${row.period})`,
      summary: `${row.value} ${row.units || ''}`,
      region: 'global',
      observation_date: row.period,
      epistemic_label: 'VERIFIED_FACT',
      source_tier: 'primary',
      reliability_weight: 0.97,
      value_num: Number(row.value),
      value_unit: row.units || 'USD/bbl',
      indicator_code: `EIA_${row.series}`,
    });
    if (r.inserted) inserted++;
    else deduped++;
  }
  return { ok: true, status: res.status, fetched: rows.length, inserted, deduped };
}

async function syncGfw(dbApi, source) {
  if (!hasEnvKeys(source)) return { ok: false, awaitingAuth: true, error: 'Missing GLOBAL_FISHING_WATCH_TOKEN in .env (non-commercial use only)' };
  return { ok: false, awaitingAuth: false, error: 'GFW token detected; configure specific AOI/dataset query before enabling automated pulls.' };
}

const REGISTRY = {
  gdelt: syncGdelt,
  usgs_earthquakes: syncUsgsEarthquakes,
  worldbank: syncWorldBank,
  imf: syncImf,
  who_gho: syncWhoGho,
  un_comtrade_preview: syncUnComtradePreview,
  open_meteo: syncOpenMeteo,
  cdse_stac: syncCdseStac,
  usgs_landsat_stac: syncUsgsLandsatStac,
  nasa_firms: syncNasaFirms,
  acled: syncAcled,
  ucdp_ged: syncUcdpGed,
  fred: syncFred,
  eia_v2: syncEia,
  gfw: syncGfw,
};

async function runConnector(dbApi, sourceId, options = {}) {
  const source = dbApi.db.prepare('SELECT * FROM sources WHERE id = ?').get(sourceId);
  if (!source) return { ok: false, error: `Unknown source: ${sourceId}` };
  if (!source.connector_type || !REGISTRY[source.connector_type]) {
    return { ok: false, error: `Source "${source.name}" is cataloged as metadata_only (no active automated connector).` };
  }

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  let result;
  try {
    result = await REGISTRY[source.connector_type](dbApi, source, options);
  } catch (err) {
    result = { ok: false, status: 0, error: String(err?.message || err), fetched: 0, inserted: 0, deduped: 0 };
  }
  const latencyMs = Date.now() - t0;
  const finishedAt = new Date().toISOString();
  const runStatus = result.awaitingAuth ? 'awaiting_auth' : result.ok ? 'success' : 'error';

  dbApi.db.prepare(`
    INSERT INTO ingestion_runs (
      source_id, started_at, finished_at, status, http_status,
      records_fetched, records_inserted, records_deduped, cache_hit, latency_ms, error_message
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    sourceId, startedAt, finishedAt, runStatus, result.status ?? null,
    result.fetched || 0, result.inserted || 0, result.deduped || 0,
    result.cacheHit ? 1 : 0, latencyMs, result.error || null
  );

  if (result.ok) {
    dbApi.db.prepare(`
      UPDATE sources SET status = 'operational', last_connected_at = ?, last_error = NULL, updated_at = ?
      WHERE id = ?
    `).run(finishedAt, finishedAt, sourceId);
  } else if (result.awaitingAuth) {
    dbApi.db.prepare(`
      UPDATE sources SET status = 'awaiting_auth', last_error = ?, updated_at = ?
      WHERE id = ?
    `).run(result.error, finishedAt, sourceId);
  } else {
    dbApi.db.prepare(`
      UPDATE sources SET status = 'degraded', last_error = ?, updated_at = ?
      WHERE id = ?
    `).run(result.error || 'Unknown error', finishedAt, sourceId);
  }

  return { ...result, sourceId, httpStatus: result.status ?? null, status: runStatus, latencyMs };
}

module.exports = {
  DEFAULT_COUNTRIES,
  runConnector,
  searchStacProvider,
  hasEnvKeys,
  titleTokens,
  jaccardSimilarity,
};
