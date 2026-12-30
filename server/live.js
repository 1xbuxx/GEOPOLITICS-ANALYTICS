'use strict';

// Real-time keyless live proxies for:
// 1. Live aircraft ADS-B (adsb.lol v2 /mil & /point, fallback: OpenSky Network)
// 2. Live world news RSS aggregator (BBC, Al Jazeera, The Guardian, NPR)
// 3. Live satellite orbital telemetry (wheretheiss.at + CelesTrak GP stations)
// 4. Live seismic feed (USGS M4.5+ GeoJSON)

const { withState } = require('./datastate');

const memCache = new Map();

function getMem(key) {
  const entry = memCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    memCache.delete(key);
    return null;
  }
  return entry.data;
}

function setMem(key, data, ttlMs) {
  memCache.set(key, { data, expiresAt: Date.now() + ttlMs });
}

async function fetchText(url, timeoutMs = 9000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: {
        'User-Agent': 'OSINT-HUD/2.0 (+local-intelligence-dashboard)',
        Accept: 'application/json, application/rss+xml, application/xml, text/xml, */*',
      },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally {
    clearTimeout(t);
  }
}

// ---------- 1. LIVE AIRCRAFT (ADS-B) ----------
async function fetchLiveAircraft({ mode = 'mil', lat = 26.5, lon = 56.3, dist = 250 } = {}) {
  const safeLat = Math.max(-90, Math.min(90, Number(lat) || 26.5));
  const safeLon = Math.max(-180, Math.min(180, Number(lon) || 56.3));
  const safeDist = Math.max(20, Math.min(250, Number(dist) || 250));
  const key = `ac:${mode}:${safeLat.toFixed(1)}:${safeLon.toFixed(1)}:${safeDist}`;
  const cached = getMem(key);
  if (cached) return { ...cached, cached: true };

  // Primary: adsb.lol v2 (keyless, verified HTTP 200)
  if (mode === 'mil' || mode === 'point') {
    const url =
      mode === 'mil'
        ? 'https://api.adsb.lol/v2/mil'
        : `https://api.adsb.lol/v2/point/${safeLat}/${safeLon}/${safeDist}`;
    try {
      const text = await fetchText(url, 9000);
      const json = JSON.parse(text);
      const list = Array.isArray(json.ac) ? json.ac : [];
      const aircraft = list
        .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number')
        .map((a) => {
          const squawk = a.squawk || '';
          const emergency =
            (a.emergency && a.emergency !== 'none') ||
            squawk === '7700' ||
            squawk === '7600' ||
            squawk === '7500';
          return {
            hex: a.hex || '',
            callsign: (a.flight || '').trim() || a.r || a.hex || 'UNKNOWN',
            reg: a.r || '',
            type: a.t || '',
            desc: a.desc || '',
            lat: a.lat,
            lon: a.lon,
            alt_ft: a.alt_baro === 'ground' ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : (typeof a.alt_geom === 'number' ? a.alt_geom : null)),
            on_ground: a.alt_baro === 'ground',
            speed_kt: typeof a.gs === 'number' ? Math.round(a.gs) : null,
            track: typeof a.track === 'number' ? Math.round(a.track) : 0,
            squawk,
            emergency,
            military: mode === 'mil' || Boolean((a.dbFlags || 0) & 1),
            seen_s: typeof a.seen_pos === 'number' ? Number(a.seen_pos.toFixed(1)) : null,
            category: a.category || '',
          };
        });

      const payload = {
        ok: true,
        source: mode === 'mil' ? 'adsb.lol /v2/mil' : `adsb.lol /v2/point (${safeLat.toFixed(1)}, ${safeLon.toFixed(1)}, ${safeDist}nm)`,
        mode,
        timestamp: new Date().toISOString(),
        total: aircraft.length,
        military_count: aircraft.filter((a) => a.military).length,
        emergency_count: aircraft.filter((a) => a.emergency).length,
        aircraft,
      };
      setMem(key, payload, 12000);
      return payload;
    } catch (err) {
      // Fall through to OpenSky fallback for regional mode
      if (mode === 'mil') {
        return { ok: false, source: 'adsb.lol', error: err.message, aircraft: [], total: 0 };
      }
    }
  }

  // Fallback / OpenSky regional bounding box
  try {
    const dDeg = Math.max(2, Math.min(20, safeDist / 45));
    const url = `https://opensky-network.org/api/states/all?lamin=${(safeLat - dDeg).toFixed(2)}&lomin=${(safeLon - dDeg).toFixed(2)}&lamax=${(safeLat + dDeg).toFixed(2)}&lomax=${(safeLon + dDeg).toFixed(2)}`;
    const text = await fetchText(url, 10000);
    const json = JSON.parse(text);
    const states = Array.isArray(json.states) ? json.states : [];
    const aircraft = states
      .filter((s) => typeof s[6] === 'number' && typeof s[5] === 'number')
      .slice(0, 400)
      .map((s) => ({
        hex: s[0] || '',
        callsign: String(s[1] || '').trim() || s[0] || 'UNKNOWN',
        reg: s[2] || '',
        type: '',
        desc: `Origin: ${s[2] || 'unknown'}`,
        lat: s[6],
        lon: s[5],
        alt_ft: typeof s[7] === 'number' ? Math.round(s[7] * 3.28084) : null,
        on_ground: Boolean(s[8]),
        speed_kt: typeof s[9] === 'number' ? Math.round(s[9] * 1.94384) : null,
        track: typeof s[10] === 'number' ? Math.round(s[10]) : 0,
        squawk: s[14] || '',
        emergency: s[14] === '7700' || s[14] === '7600' || s[14] === '7500',
        military: false,
        seen_s: null,
        category: '',
      }));

    const payload = {
      ok: true,
      source: 'OpenSky Network /states/all',
      mode: 'opensky',
      timestamp: new Date().toISOString(),
      total: aircraft.length,
      military_count: 0,
      emergency_count: aircraft.filter((a) => a.emergency).length,
      aircraft,
    };
    setMem(key, payload, 20000);
    return payload;
  } catch (err) {
    return { ok: false, source: 'OpenSky Network', error: err.message, aircraft: [], total: 0 };
  }
}

// ---------- 2. LIVE WORLD NEWS (RSS MULTI-SOURCE AGGREGATOR) ----------
const RSS_FEEDS = [
  { id: 'BBC', name: 'BBC World', url: 'https://feeds.bbci.co.uk/news/world/rss.xml', badge: 'tr' },
  { id: 'AJ', name: 'Al Jazeera', url: 'https://www.aljazeera.com/xml/rss/all.xml', badge: 'ta' },
  { id: 'GUARDIAN', name: 'The Guardian', url: 'https://www.theguardian.com/world/rss', badge: 'tt' },
  { id: 'NPR', name: 'NPR World', url: 'https://feeds.npr.org/1004/rss.xml', badge: 'tg' },
  { id: 'BLOOMBERG', name: 'Bloomberg Politics', url: 'https://feeds.bloomberg.com/politics/news.rss', badge: 'ta' },
  { id: 'F24', name: 'France 24', url: 'https://www.france24.com/en/rss', badge: 'tt' },
  { id: 'DW', name: 'DW World', url: 'https://rss.dw.com/rdf/rss-en-world', badge: 'tt' },
  { id: 'UN', name: 'UN News', url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml', badge: 'tg' },
  { id: 'CBS', name: 'CBS News World', url: 'https://www.cbsnews.com/latest/rss/world', badge: 'tg' },
  { id: 'ABC', name: 'ABC News International', url: 'https://abcnews.go.com/abcnews/internationalheadlines', badge: 'tg' },
  // No usable publisher feed (CNN's RSS stopped updating in 2023): headlines come through Google News.
  ...[['REUTERS', 'Reuters', 'reuters.com'], ['AP', 'AP News', 'apnews.com'], ['CNN', 'CNN', 'cnn.com']].map(([id, name, site]) => ({
    id, name, badge: 'tr', via: 'Google News', url: `https://news.google.com/rss/search?q=when:1d+site:${site}+world&hl=en-US&gl=US&ceid=US:en`,
  })),
];
const MAX_ITEM_AGE_MS = 72 * 3600000;

const REGION_KEYWORDS = {
  mideast: /\b(iran|israel|gaza|lebanon|hezbollah|houthi|yemen|syria|iraq|hormuz|qatar|saudi|uae|gulf|palestin|tehran|middle east|red sea)\b/i,
  ukraine: /\b(ukraine|russia|kyiv|moscow|putin|zelensky|donetsk|crimea|kremlin|nato)\b/i,
  africa: /\b(nigeria|sahel|sudan|mali|niger|burkina|boko haram|iswap|congo|drc|ethiopia|somalia|kenya|africa|kordofan|darfur|lagos|abuja|borno)\b/i,
  asia: /\b(china|taiwan|korea|japan|myanmar|india|pakistan|philippines|south china sea|beijing|asia|indo-pacific)\b/i,
  americas: /\b(venezuela|mexico|cuba|brazil|haiti|colombia|canada|trump|us |united states|washington|pentagon|cartel)\b/i,
};

function decodeXml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyRegion(text) {
  for (const [region, re] of Object.entries(REGION_KEYWORDS)) {
    if (re.test(text)) return region;
  }
  return 'global';
}

function parseRssItems(xml, feedMeta) {
  const items = [];
  const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches.slice(0, feedMeta.via ? 100 : 30)) {
    const titleM = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkM = block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const pubM = block.match(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/i) || block.match(/<dc:date[^>]*>([\s\S]*?)<\/dc:date>/i);
    const descM = block.match(/<description[^>]*>([\s\S]*?)<\/description>/i);
    let title = decodeXml(titleM?.[1] || '');
    if (feedMeta.via) title = title.replace(/\s+[-|]\s+[^-|]{2,30}$/, '');
    const link = decodeXml(linkM?.[1] || '');
    const pubRaw = decodeXml(pubM?.[1] || '');
    const desc = feedMeta.via ? '' : decodeXml(descM?.[1] || '').slice(0, 220);
    if (!title) continue;
    const parsedTime = pubRaw ? Date.parse(pubRaw) : NaN;
    const isoDate = Number.isFinite(parsedTime) ? new Date(parsedTime).toISOString() : null;
    items.push({
      source_id: feedMeta.id,
      source_name: feedMeta.name,
      via: feedMeta.via || null,
      data_state: feedMeta.via ? 'fallback_provider' : 'live_feed',
      badge: feedMeta.badge,
      title,
      summary: desc,
      url: /^https?:\/\//i.test(link) ? link : '#',
      pub_date: isoDate,
      pub_ts: Number.isFinite(parsedTime) ? parsedTime : 0,
      region: classifyRegion(`${title} ${desc}`),
    });
  }
  return items;
}

async function fetchLiveNews({ region = 'all', limit = 40 } = {}) {
  const cacheKey = 'news:all';
  let base = getMem(cacheKey);

  if (!base) {
    const results = await Promise.allSettled(
      RSS_FEEDS.map(async (f) => {
        const xml = await fetchText(f.url, 8000);
        return { feed: f, items: parseRssItems(xml, f) };
      })
    );

    const allItems = [];
    const feedStatus = [];
    const seen = new Set();

    results.forEach((r, idx) => {
      const f = RSS_FEEDS[idx];
      if (r.status === 'fulfilled') {
        const fresh = r.value.items.filter((i) => i.pub_ts && Date.now() - i.pub_ts < MAX_ITEM_AGE_MS).sort((x, y) => y.pub_ts - x.pub_ts).slice(0, 25);
        const state = !fresh.length ? 'stale_gap' : f.via ? 'fallback_provider' : 'live_feed';
        feedStatus.push({ id: f.id, name: f.name, via: f.via || null, ok: fresh.length > 0, count: fresh.length, data_state: state });
        for (const item of fresh) {
          const norm = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
          if (!seen.has(norm)) {
            seen.add(norm);
            allItems.push(item);
          }
        }
      } else {
        feedStatus.push({ id: f.id, name: f.name, via: f.via || null, ok: false, count: 0, data_state: 'stale_gap', error: r.reason?.message || 'failed' });
      }
    });

    allItems.sort((a, b) => b.pub_ts - a.pub_ts);
    base = {
      ok: allItems.length > 0,
      updated_at: new Date().toISOString(),
      feeds: feedStatus,
      items: allItems,
    };
    setMem(cacheKey, base, 4 * 60 * 1000);
  }

  const filtered = region && region !== 'all'
    ? base.items.filter((i) => i.region === region)
    : base.items;

  return {
    ...base,
    region,
    total: filtered.length,
    items: filtered.slice(0, Math.max(1, Math.min(300, Number(limit) || 40))),
  };
}

// ---------- 3. LIVE SATELLITE TELEMETRY (ISS + CelesTrak GP) ----------
async function fetchLiveSatellites() {
  const cached = getMem('sat:live');
  if (cached) return { ...cached, cached: true };

  let iss = null;
  let stations = [];
  const errors = [];

  try {
    const issTxt = await fetchText('https://api.wheretheiss.at/v1/satellites/25544', 7000);
    const j = JSON.parse(issTxt);
    iss = {
      name: 'ISS (ZARYA)',
      norad_id: j.id,
      lat: j.latitude,
      lon: j.longitude,
      altitude_km: Number((j.altitude || 0).toFixed(1)),
      velocity_kmh: Math.round(j.velocity || 0),
      footprint_km: Math.round(j.footprint || 0),
      visibility: j.visibility || 'unknown',
      timestamp: j.timestamp ? new Date(j.timestamp * 1000).toISOString() : new Date().toISOString(),
    };
  } catch (err) {
    errors.push(`ISS: ${err.message}`);
  }

  try {
    const ctTxt = await fetchText('https://celestrak.org/NORAD/elements/gp.php?GROUP=stations&FORMAT=json', 8000);
    const ct = JSON.parse(ctTxt);
    if (Array.isArray(ct)) {
      stations = ct.slice(0, 14).map((s) => ({
        name: s.OBJECT_NAME,
        object_id: s.OBJECT_ID,
        norad_cat_id: s.NORAD_CAT_ID,
        epoch: s.EPOCH,
        mean_motion: s.MEAN_MOTION,
        inclination: s.INCLINATION,
        eccentricity: s.ECCENTRICITY,
      }));
    }
  } catch (err) {
    errors.push(`CelesTrak: ${err.message}`);
  }

  const payload = {
    ok: Boolean(iss || stations.length),
    timestamp: new Date().toISOString(),
    iss,
    stations,
    stations_state: stations.length ? 'live_feed' : 'stale_gap',
    errors,
    note: 'Real orbital telemetry (wheretheiss.at + CelesTrak GP). Satellite imagery tiles come from NASA GIBS WMTS / STAC archives — NOT live video.',
  };
  setMem('sat:live', payload, 8000);
  return payload;
}

// ---------- 4. LIVE EARTHQUAKES (USGS GeoJSON) ----------
async function fetchLiveEarthquakes() {
  const cached = getMem('eq:live');
  if (cached) return { ...cached, cached: true };
  try {
    const text = await fetchText('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/4.5_week.geojson', 9000);
    const json = JSON.parse(text);
    const payload = { ok: true, source: 'USGS M4.5+ (7 days)', timestamp: new Date().toISOString(), geojson: json, total: (json.features || []).length };
    setMem('eq:live', payload, 3 * 60 * 1000);
    return payload;
  } catch (err) {
    return { ok: false, error: err.message, geojson: { type: 'FeatureCollection', features: [] }, total: 0 };
  }
}

const MIN = 60000;

module.exports = {
  fetchLiveAircraft: (o = {}) =>
    withState(`ac:${o.mode || 'mil'}:${o.lat || ''}:${o.lon || ''}:${o.dist || ''}`, () => fetchLiveAircraft(o), {
      maxStaleMs: 5 * MIN,
      isFallback: (r) => r.mode === 'opensky',
    }),
  // News is cached per filter so a region request never returns another region's items.
  fetchLiveNews: (o = {}) =>
    withState(`news:${o.region || 'all'}:${o.limit || 40}`, () => fetchLiveNews(o), { maxStaleMs: 60 * MIN }),
  fetchLiveSatellites: () =>
    withState('sat:iss', fetchLiveSatellites, { maxStaleMs: 5 * MIN }),
  fetchLiveEarthquakes: () => withState('eq', fetchLiveEarthquakes, { maxStaleMs: 60 * MIN }),
};
