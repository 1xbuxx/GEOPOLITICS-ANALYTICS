// PROJECT OSINT scheduled data refresher (Cloudflare Worker, cron only, no public route).
// Refreshes the saved copies that the static site cannot refresh in the browser:
//   aircraft_mil  <- api.adsb.lol /v2/mil, fallback opendata.adsb.fi /v2/mil (neither allows browser requests)
//   news          <- the 13 public RSS wires (only DW and ABC allow browser requests)
//   analysis      <- recomputed from the refreshed news with the dashboard's own rules
// Results are stored in Workers KV as the same window.OSINT_OFFLINE_PUT(...) scripts the page loads
// from runtime_data/offline/<key>.js. The Pages file router (_worker.js) serves them when present.
// Parsing rules are copied from server/live.js, server/analysis.js and server/globe.js.
'use strict';

const SITE = 'https://project-osint.pages.dev';
const HOUR = 3600000;
const MAX_ITEM_AGE_MS = 72 * HOUR;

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

const CONFIG = {"version": 1, "lenses": [{"id": "realist", "label": "Realist", "group": "IR theory", "rules": [{"tag": "balance of power", "pattern": "allian\\w*|rival\\w*|superpowers?|arms race|buildup|build-up|military aid|arms (?:sale|deal|package)"}, {"tag": "security dilemma", "pattern": "rearm\\w*|mobili[sz]\\w*|war ?games?|drills?|exercises|missile tests?|nuclear"}, {"tag": "deterrence", "pattern": "deter\\w*|retaliat\\w*|red lines?|countermeasures|warns? (?:iran|russia|china|israel|ukraine|taiwan|north korea|the us|nato)|threaten\\w* to (?:strike|attack|retaliate|invade)"}, {"tag": "chokepoint", "pattern": "hormuz|bab[- ]el[- ]mandeb|suez|malacca|bosphorus|taiwan strait|red sea|panama canal|blockade|shipping"}]}, {"id": "idealist", "label": "Idealist", "group": "IR theory", "rules": [{"tag": "institutions", "pattern": "united nations|UN|security council|IMF|world bank|OPEC|african union|ECOWAS|ASEAN|G7|G20"}, {"tag": "international law", "pattern": "international law|ICC|ICJ|court|tribunal|war crimes?|genocide|treaty|convention|ruling"}, {"tag": "diplomacy", "pattern": "talks|negotiat\\w*|ceasefire|truce|peace|summit|envoys?|diplomat\\w*|mediat\\w*|accord"}, {"tag": "blocs (NATO/EU/BRICS)", "pattern": "NATO|EU|european union|BRICS"}]}, {"id": "historical", "label": "Historical", "group": "Political science approach", "rules": [{"tag": "precedent", "pattern": "since (?:19|20)\\d\\d|first time|anniversary|decades?|historic|cold war|world war"}, {"tag": "treaty / embargo timeline", "pattern": "treaty|embargo|sanctions?|expir\\w*|extends?|renew\\w*|withdraw\\w* from|deadline"}, {"tag": "state succession", "pattern": "successor|succession|independence|secession|statehood|breakaway|interim government|transitional"}]}, {"id": "behavioralist", "label": "Behavioralist", "group": "Political science approach", "rules": [{"tag": "event pattern", "pattern": "(?:air)?strikes?|attacks?|attacked|clash\\w*|raids?|shell\\w*|ambush\\w*|kidnap\\w*|protests?"}, {"tag": "escalation indicator", "pattern": "escalat\\w*|offensive|invasion|mobili[sz]\\w*|evacuat\\w*|state of emergency|martial law|declares? war|surge\\w*"}]}, {"id": "psychosphere", "label": "Psychosphere", "group": "Information environment", "rules": [{"tag": "information operation", "pattern": "disinformation|misinformation|propaganda|influence (?:campaign|operation)|fake (?:news|video|images?)|deepfakes?|hack\\w*|cyber\\w*|censor\\w*|internet (?:blackout|shutdown)"}, {"tag": "framing shift", "pattern": "rebrand\\w*|redefin\\w*|reframes?|now calls?|u-turn|reverses?|backtracks?|softens?|hardens?"}, {"tag": "elite rhetoric", "pattern": "vows?|warns?|threatens?|condemns?|slams?|accuses?|denounces?|claims?|blames?"}, {"tag": "public rhetoric", "pattern": "protests?|protesters|rall(?:y|ies)|boycotts?|outrage|unrest|riots?"}]}], "sentiment": {"negative": "kill\\w*|dead|deaths?|crisis|fear\\w*|attack\\w*|war|strikes?|threat\\w*|collapse\\w*|massacre|famine|violence|bomb\\w*", "rule": "Share of headlines per place using negative wording: last 12 h vs prior 36 h; flagged when it rises by 34 points or more with at least 3 headlines in each window."}, "actors_reviewed_at": "2026-12-22", "actors_note": "Static editorial reference based on formal constitutional or self-described framing. Not derived from telemetry and not externally verified. Review before relying on it.", "actors": [{"id": "usa", "label": "United States", "pattern": "U\\.S\\.|US|[Uu]nited [Ss]tates|[Ww]ashington|[Pp]entagon", "governance_framing": "Federal presidential constitutional republic", "ideological_posture": "Liberal-democratic constitutional framing", "case_sensitive": true}, {"id": "chn", "label": "China", "pattern": "china|chinese|beijing", "governance_framing": "One-party state led by the Communist Party of China", "ideological_posture": "Self-described socialism with Chinese characteristics"}, {"id": "rus", "label": "Russia", "pattern": "russia|russian|kremlin|moscow", "governance_framing": "Formally a federal semi-presidential republic; power concentrated in the presidency", "ideological_posture": "Self-framed sovereigntist and conservative"}, {"id": "irn", "label": "Iran", "pattern": "iran|iranian|tehran", "governance_framing": "Islamic republic with a Supreme Leader and elected institutions", "ideological_posture": "Self-described Islamic revolutionary"}, {"id": "isr", "label": "Israel", "pattern": "israel|israeli", "governance_framing": "Parliamentary democracy", "ideological_posture": "Self-described Jewish and democratic state"}, {"id": "ukr", "label": "Ukraine", "pattern": "ukraine|ukrainian|kyiv", "governance_framing": "Semi-presidential republic under martial law", "ideological_posture": "Self-framed European integration and national sovereignty"}, {"id": "nga", "label": "Nigeria", "pattern": "nigeria|nigerian|abuja", "governance_framing": "Federal presidential republic", "ideological_posture": "Secular constitutional federalism"}, {"id": "sau", "label": "Saudi Arabia", "pattern": "saudi|riyadh", "governance_framing": "Absolute monarchy", "ideological_posture": "Islamic monarchical legitimacy"}, {"id": "tur", "label": "Turkey", "pattern": "turkey|turkish|ankara|erdogan", "governance_framing": "Presidential republic", "ideological_posture": "Constitutionally secular republic; national-conservative government"}, {"id": "ind", "label": "India", "pattern": "india|indian|new delhi", "governance_framing": "Federal parliamentary republic", "ideological_posture": "Constitutionally secular and democratic"}, {"id": "pak", "label": "Pakistan", "pattern": "pakistan|pakistani|islamabad", "governance_framing": "Federal parliamentary Islamic republic", "ideological_posture": "Constitutionally Islamic; military has large political weight"}, {"id": "prk", "label": "North Korea", "pattern": "north korea|pyongyang", "governance_framing": "One-party state under the Workers' Party of Korea", "ideological_posture": "Self-described Juche socialism"}, {"id": "eu", "label": "European Union", "pattern": "EU|[Ee]uropean [Uu]nion|[Bb]russels", "governance_framing": "Supranational union of member states", "ideological_posture": "Liberal institutionalist framing", "case_sensitive": true}, {"id": "nato", "label": "NATO", "pattern": "NATO", "governance_framing": "Intergovernmental military alliance", "ideological_posture": "Collective defence"}]};

const P = (re, label, lon, lat, rank = 1) => ({ re: new RegExp(`\\b(${re})\\b`, 'i'), label, lon, lat, rank });
const PLACES = [
  P('strait of hormuz|hormuz', 'Strait of Hormuz', 56.4, 26.6, 3), P('red sea', 'Red Sea', 39.5, 19.0, 2), P('gaza', 'Gaza', 34.4, 31.45, 3),
  P('west bank|ramallah|jenin', 'West Bank', 35.25, 31.95, 3), P('jerusalem', 'Jerusalem', 35.21, 31.77, 3), P('beirut', 'Beirut', 35.5, 33.89, 3),
  P('damascus', 'Damascus', 36.29, 33.51, 3), P('tehran', 'Tehran', 51.39, 35.69, 3), P('baghdad', 'Baghdad', 44.37, 33.31, 3), P('sanaa', 'Sanaa', 44.2, 15.35, 3),
  P('kyiv|kiev', 'Kyiv', 30.52, 50.45, 3), P('kharkiv', 'Kharkiv', 36.23, 49.99, 3), P('odesa|odessa', 'Odesa', 30.72, 46.48, 3), P('donetsk|donbas', 'Donetsk', 37.8, 48.0, 3),
  P('zaporizhzhia', 'Zaporizhzhia', 35.14, 47.84, 3), P('crimea', 'Crimea', 34.1, 45.3, 2), P('moscow', 'Moscow', 37.62, 55.75, 3),
  P('borno|maiduguri', 'Borno, Nigeria', 13.15, 11.85, 3), P('niger state', 'Niger State, Nigeria', 5.6, 9.9, 3), P('abuja', 'Abuja', 7.49, 9.06, 3), P('lagos', 'Lagos', 3.38, 6.52, 3),
  P('khartoum', 'Khartoum', 32.56, 15.5, 3), P('darfur|el[- ]fasher', 'Darfur', 25.35, 13.63, 3), P('kordofan|el[- ]obeid', 'Kordofan', 30.22, 13.18, 3),
  P('goma', 'Goma', 29.23, -1.68, 3), P('mogadishu', 'Mogadishu', 45.34, 2.04, 3), P('kabul', 'Kabul', 69.17, 34.53, 3), P('taiwan', 'Taiwan', 121.0, 23.7, 2),
  P('south china sea', 'South China Sea', 114.0, 14.0, 2), P('kashmir', 'Kashmir', 75.0, 34.1, 2),
  P('israel|israeli', 'Israel', 34.9, 31.4), P('lebanon|hezbollah', 'Lebanon', 35.8, 33.9), P('syria|syrian', 'Syria', 38.5, 35.0), P('iran|iranian', 'Iran', 53.7, 32.4),
  P('iraq|iraqi', 'Iraq', 43.7, 33.2), P('yemen|houthi|houthis', 'Yemen', 47.6, 15.6), P('saudi', 'Saudi Arabia', 45.1, 23.9), P('turkey|turkish', 'Turkey', 35.2, 39.0),
  P('ukraine|ukrainian', 'Ukraine', 31.2, 48.4), P('russia|russian', 'Russia', 45.0, 56.0), P('nigeria|nigerian', 'Nigeria', 8.7, 9.1), P('sudan|sudanese', 'Sudan', 30.2, 15.6),
  P('south sudan', 'South Sudan', 30.3, 7.3, 2), P('somalia|somali', 'Somalia', 46.2, 5.2), P('ethiopia|ethiopian', 'Ethiopia', 39.6, 8.6), P('congo|drc', 'DR Congo', 23.6, -2.9),
  P('mali', 'Mali', -3.5, 17.0), P('burkina', 'Burkina Faso', -1.6, 12.3), P('niger', 'Niger', 9.4, 17.0), P('chad', 'Chad', 18.7, 15.4), P('cameroon', 'Cameroon', 12.4, 6.0),
  P('libya|libyan', 'Libya', 17.2, 27.0), P('egypt|egyptian', 'Egypt', 30.8, 26.8), P('mozambique', 'Mozambique', 37.0, -13.5), P('myanmar', 'Myanmar', 96.0, 21.0),
  P('china|chinese|beijing', 'China', 104.0, 35.9), P('north korea|pyongyang', 'North Korea', 127.0, 40.0, 2), P('south korea|seoul', 'South Korea', 127.8, 36.4, 2),
  P('japan|japanese', 'Japan', 138.3, 36.2), P('philippines|philippine', 'Philippines', 122.9, 12.9), P('india|indian', 'India', 79.0, 22.0), P('pakistan|pakistani', 'Pakistan', 69.3, 30.4),
  P('afghanistan|afghan', 'Afghanistan', 66.0, 33.9), P('thailand|thai', 'Thailand', 101.0, 15.9), P('cambodia|cambodian', 'Cambodia', 104.9, 12.6),
  P('venezuela|venezuelan', 'Venezuela', -66.6, 7.1), P('colombia|colombian', 'Colombia', -74.3, 4.6), P('mexico|mexican', 'Mexico', -102.5, 23.6), P('haiti|haitian', 'Haiti', -72.3, 19.0),
  P('cuba|cuban', 'Cuba', -79.0, 21.8), P('armenia', 'Armenia', 45.0, 40.1), P('azerbaijan', 'Azerbaijan', 47.6, 40.3), P('serbia|kosovo', 'Serbia / Kosovo', 21.0, 43.0),
  P('poland|polish', 'Poland', 19.1, 52.0),
];

const CONFLICT = /\b(war|strikes?|airstrikes?|attack(s|ed)?|kill(s|ed|ing)?|dead|bomb(s|ed|ing)?|missiles?|drones?|troops?|military|army|militants?|gunmen|bandits?|clash(es)?|ceasefire|offensive|shell(ed|ing)|hostages?|raid(s|ed)?|invasion|sanctions?|embargo|blockade|navy|nuclear|protest(s|ers)?|coup)\b/i;
const HARD = /\b(kill(s|ed|ing)?|dead|airstrikes?|strikes?|bomb(s|ed|ing)?|missiles?|attack(s|ed)?|massacre|offensive)\b/i;


const LEAD = 'uncorroborated lead/signal';
const compile = (p) => new RegExp(`\\b(?:${p})\\b`, 'i');
const LENSES = CONFIG.lenses.map((l) => ({ ...l, rules: l.rules.map((r) => ({ ...r, re: compile(r.pattern) })) }));
const ACTORS = CONFIG.actors.map((a) => ({ ...a, re: new RegExp(`\\b(?:${a.pattern})(?![A-Za-z])`, a.case_sensitive ? '' : 'i') }));
const NEGATIVE = compile(CONFIG.sentiment.negative);
const placeOf = (title) => PLACES.filter((p) => p.re.test(title)).sort((a, b) => b.rank - a.rank)[0] || null;

function tagHeadline(title) {
  const tags = [];
  for (const lens of LENSES) {
    for (const r of lens.rules) {
      const m = title.match(r.re);
      if (m) tags.push({ lens: lens.id, tag: r.tag, matched: m[0] });
    }
  }
  return tags;
}

// Counting rules over headlines grouped by named place.
function placeSignals(items, now = Date.now()) {
  const by = new Map();
  for (const i of items) if (i.place) by.set(i.place, [...(by.get(i.place) || []), i]);
  const out = [];
  for (const [place, list] of by) {
    const age = (i) => now - Date.parse(i.time);
    const recent = list.filter((i) => age(i) <= 12 * HOUR);
    const prior = list.filter((i) => age(i) > 12 * HOUR && age(i) <= 48 * HOUR);
    const outlets = new Set(recent.map((i) => i.source));
    const share = (l) => (l.length ? l.filter((i) => NEGATIVE.test(i.title)).length / l.length : 0);
    const base = { place, coords: list[0].coords, headlines: recent.slice(0, 3) };
    if (recent.length >= 3 && recent.length >= 2 * (prior.length / 3)) {
      out.push({ ...base, lens: 'behavioralist', tag: 'reporting cadence', detail: `${recent.length} headlines in 12 h vs ${prior.length} in the prior 36 h` });
    }
    if (outlets.size >= 3 && recent.length >= 4) {
      out.push({ ...base, lens: 'psychosphere', tag: 'media amplification', detail: `${recent.length} headlines from ${outlets.size} outlets in 12 h` });
    }
    if (recent.length >= 3 && prior.length >= 3 && share(recent) - share(prior) >= 0.34) {
      out.push({ ...base, lens: 'psychosphere', tag: 'sentiment anomaly', detail: `negative-wording share ${Math.round(share(prior) * 100)}% -> ${Math.round(share(recent) * 100)}%` });
    }
  }
  return out;
}

function analyse(news, now = Date.now()) {
  const headlines = (news.items || []).filter((i) => i.pub_ts && now - i.pub_ts <= 48 * HOUR);
  const items = headlines.map((h) => {
    const p = placeOf(h.title);
    return {
      title: h.title, url: h.url, source: h.source_name, time: h.pub_date,
      place: p?.label || null, coords: p ? [p.lon, p.lat] : null,
      tags: tagHeadline(h.title),
      actors: ACTORS.filter((a) => a.re.test(h.title)).map((a) => a.id),
    };
  });
  const signals = placeSignals(items, now);
  const psy = (x) => ({ ...x, status: LEAD, modalities: ['text_media'] });
  return {
    items: items.filter((i) => i.tags.length || i.actors.length).map((i) => (i.tags.some((t) => t.lens === 'psychosphere') ? psy(i) : i)),
    place_signals: signals.map((s) => (s.lens === 'psychosphere' ? psy(s) : s)),
    headlines_scanned: headlines.length,
  };
}



async function getText(url, timeoutMs = 15000) {
  const r = await fetch(url, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.text();
}

function wrap(key, data) {
  const json = JSON.stringify(data).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/<\//g, '<\\/');
  return `window.OSINT_OFFLINE_PUT(${JSON.stringify(key)},${json});\n`;
}

function unwrap(key, js) {
  const prefix = `window.OSINT_OFFLINE_PUT(${JSON.stringify(key)},`;
  if (!js || !js.startsWith(prefix)) return null;
  try { return JSON.parse(js.slice(prefix.length).trim().replace(/\);$/, '')); } catch { return null; }
}

// Previous saved copy: the last scheduled copy in KV, otherwise the copy deployed with the site.
async function previous(env, key) {
  const kv = unwrap(key, await env.OSINT_DATA.get(key));
  if (kv) return kv;
  try { return unwrap(key, await getText(`${SITE}/runtime_data/offline/${key}.js`)); } catch { return null; }
}

async function refreshAircraft(env, log) {
  const prev = await previous(env, 'aircraft_mil');
  // adsb.lol rate-limits Cloudflare's shared addresses (HTTP 429 on the first scheduled run),
  // so adsb.fi's open data, which uses the same response format, is the fallback.
  let json = null;
  let source = 'adsb.lol /v2/mil';
  const errors = [];
  for (const [name, url] of [['adsb.lol /v2/mil', 'https://api.adsb.lol/v2/mil'], ['adsb.fi /v2/mil', 'https://opendata.adsb.fi/api/v2/mil']]) {
    try {
      const j = JSON.parse(await getText(url, 12000));
      if (Array.isArray(j.ac) && j.ac.some((a) => typeof a.lat === 'number' && typeof a.lon === 'number')) { json = j; source = name; break; }
      errors.push(`${name}: no positioned aircraft`);
    } catch (err) { errors.push(`${name} ${err.message}`); }
  }
  if (!json) { log.aircraft = `kept previous: ${errors.join('; ')}`; return; }
  const list = Array.isArray(json.ac) ? json.ac : [];
  const aircraft = list
    .filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number')
    .map((a) => {
      const squawk = a.squawk || '';
      const emergency = (a.emergency && a.emergency !== 'none') || squawk === '7700' || squawk === '7600' || squawk === '7500';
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
        military: true,
        seen_s: typeof a.seen_pos === 'number' ? Number(a.seen_pos.toFixed(1)) : null,
        category: a.category || '',
      };
    });
  // An empty answer is treated as a failed fetch, never written over a good copy.
  if (!aircraft.length) { log.aircraft = 'kept previous: adsb.lol returned no positioned aircraft'; return; }
  const at = new Date().toISOString();
  const payload = {
    ...(prev || {}),
    ok: true, source, mode: 'mil', timestamp: at,
    total: aircraft.length,
    military_count: aircraft.filter((a) => a.military).length,
    emergency_count: aircraft.filter((a) => a.emergency).length,
    aircraft, fetched_at: at, age_s: 0, data_state: 'live_feed',
    scheduler: 'cloudflare-cron',
  };
  await env.OSINT_DATA.put('aircraft_mil', wrap('aircraft_mil', payload));
  log.aircraft = `updated ${aircraft.length} military aircraft at ${at} from ${source}${errors.length ? ' (after ' + errors.join('; ') + ')' : ''}`;
}

async function buildNews(env) {
  const prev = await previous(env, 'news');
  const results = await Promise.allSettled(RSS_FEEDS.map(async (f) => ({ feed: f, items: parseRssItems(await getText(f.url, 10000), f) })));
  const allItems = [];
  const feedStatus = [];
  const seen = new Set();
  const failedIds = new Set();
  results.forEach((r, idx) => {
    const f = RSS_FEEDS[idx];
    if (r.status === 'fulfilled') {
      const fresh = r.value.items.filter((i) => i.pub_ts && Date.now() - i.pub_ts < MAX_ITEM_AGE_MS).sort((x, y) => y.pub_ts - x.pub_ts).slice(0, 25);
      if (!fresh.length) failedIds.add(f.id);
      const state = !fresh.length ? 'stale_gap' : f.via ? 'fallback_provider' : 'live_feed';
      feedStatus.push({ id: f.id, name: f.name, via: f.via || null, ok: fresh.length > 0, count: fresh.length, data_state: state });
      for (const item of fresh) {
        const norm = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
        if (!seen.has(norm)) { seen.add(norm); allItems.push(item); }
      }
    } else {
      failedIds.add(f.id);
      feedStatus.push({ id: f.id, name: f.name, via: f.via || null, ok: false, count: 0, data_state: 'stale_gap', error: r.reason?.message || 'failed' });
    }
  });
  // A feed that failed keeps its earlier headlines from the previous copy, marked as a saved copy.
  if (prev && Array.isArray(prev.items)) {
    for (const i of prev.items) {
      if (!failedIds.has(i.source_id) || !i.pub_ts || Date.now() - i.pub_ts >= MAX_ITEM_AGE_MS) continue;
      const norm = i.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 56);
      if (!seen.has(norm)) { seen.add(norm); allItems.push({ ...i, data_state: 'cached_last_known' }); }
    }
  }
  allItems.sort((a, b) => b.pub_ts - a.pub_ts);
  const at = new Date().toISOString();
  const okCount = feedStatus.filter((f) => f.ok).length;
  return {
    okCount,
    news: {
      ...(prev || {}),
      ok: allItems.length > 0,
      updated_at: at,
      feeds: feedStatus,
      items: allItems,
      region: 'all',
      total: allItems.length,
      fetched_at: at,
      age_s: 0,
      data_state: okCount === feedStatus.length ? 'live_feed' : okCount ? 'fallback_provider' : 'stale_gap',
      scheduler: 'cloudflare-cron',
    },
    feedStatus,
  };
}

function buildAnalysis(news, prev) {
  const failed = (news.feeds || []).filter((f) => !f.ok).map((f) => f.name);
  return {
    ...(prev || {}),
    ok: Boolean(news.ok),
    data_state: news.data_state || 'stale_gap',
    fetched_at: news.fetched_at || news.updated_at || null,
    age_s: 0,
    source: `News wire (${(news.feeds || []).filter((f) => f.ok).map((f) => f.name).join(', ')})`,
    feeds_failed: failed,
    lenses: CONFIG.lenses,
    sentiment_rule: CONFIG.sentiment,
    actors: CONFIG.actors,
    actors_reviewed_at: CONFIG.actors_reviewed_at,
    actors_note: CONFIG.actors_note,
    ...analyse(news),
    scheduler: 'cloudflare-cron',
  };
}

async function refreshNews(env, log) {
  const b = await buildNews(env);
  if (b.okCount < 3) { log.news = `kept previous: only ${b.okCount} feeds answered`; return; }
  await env.OSINT_DATA.put('news', wrap('news', b.news));
  log.news = `updated ${b.news.items.length} headlines from ${b.okCount}/${b.feedStatus.length} feeds`;
  const prevA = await previous(env, 'analysis');
  const a = buildAnalysis(b.news, prevA);
  await env.OSINT_DATA.put('analysis', wrap('analysis', a));
  log.analysis = `updated ${a.items.length} tagged headlines, ${a.headlines_scanned} scanned`;
  // Scout is no longer a gap: the live place signals from this same wire are the scout
  // deltas, refreshed on the same schedule (was: empty stale_gap copy, no schedule).
  const scout = {
    ok: true,
    data_state: a.data_state || 'live_feed',
    last_observed_at: a.fetched_at,
    fetched_at: a.fetched_at,
    age_s: 0,
    note: 'Live scout signals computed from the current news wire (reporting cadence, media amplification, sentiment shifts).',
    inbox_errors: [],
    items: (a.place_signals || []).map((x, n) => ({
      delta_id: `scout-${n}-${String(x.place || '').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      domain: 'news_wire',
      layer: x.lens || 'behavioralist',
      title: `${x.place}: ${x.tag} — ${x.detail || ''}`,
      label: x.status || 'live signal',
      data_state: a.data_state || 'live_feed',
      observed_at: a.fetched_at,
      modalities: ['text_media'],
      theory_tags: [x.lens].filter(Boolean),
      place: x.place, tag: x.tag, detail: x.detail, headlines: x.headlines || [],
    })),
    scheduler: 'cloudflare-cron',
  };
  await env.OSINT_DATA.put('scout', wrap('scout', scout));
  log.scout = `updated ${scout.items.length} live scout signals`;
}


// ---------------------------------------------------------------------------
// Added 30 Dec 2026: more saved copies refreshed on a schedule, because the
// browser cannot read these sources (no CORS) or CelesTrak refuses repeat downloads.
//   bundle.gnss_jam    GPSJam daily interference grid (raw CSV, polygons built in the browser)
//   bundle.conflicts   GDELT 2.0 15-minute event files, collected a few per run, aggregated here
//   bundle.gp          CelesTrak orbital elements, refreshed every ~2 h, raw JSON text per group
// One KV value "bundle" holds all three, so each run adds at most one extra KV write.
// Heavy geometry (H3 cell boundaries) is left to the browser to stay within free-plan CPU.
// ---------------------------------------------------------------------------
const BUNDLE_VERSION = 1;
const GP_GROUPS = ['active', 'starlink', 'military', 'oneweb', 'iridium-NEXT', 'weather', 'resource', 'sar', 'gps-ops', 'galileo', 'glo-ops', 'beidou'];
const GP_REFRESH_MS = 2 * HOUR + 10 * 60000;
const GDELT_BATCH = 12;
const GDELT_KEEP_DAYS = 3;

async function readBundle(env) {
  try {
    const t = await env.OSINT_DATA.get('bundle');
    if (t) return JSON.parse(t);
  } catch { /* start fresh */ }
  return { v: BUNDLE_VERSION };
}

// ---------- Military aircraft fallback: OpenSky positions + a public military-flag list ----------
let milHexCache = null;
async function militaryHexes(env) {
  if (milHexCache) return milHexCache;
  let txt = null;
  try { txt = await env.OSINT_DATA.get('mil_hex'); } catch { /* fetch below */ }
  if (!txt) {
    txt = await getText(`${SITE}/runtime_data/mil_hex.txt`, 15000);
    if (txt && txt.length > 1000) { try { await env.OSINT_DATA.put('mil_hex', txt); } catch { /* cache optional */ } }
  }
  const set = new Set(String(txt || '').split(/\s+/).filter((h) => /^[0-9a-f]{6}$/.test(h)));
  if (set.size > 1000) milHexCache = set;
  return set;
}

async function openskyMilitary(env) {
  const set = await militaryHexes(env);
  if (!set || set.size < 1000) throw new Error('military hex list unavailable');
  const j = JSON.parse(await getText('https://opensky-network.org/api/states/all', 15000));
  if (!Array.isArray(j.states)) throw new Error('no states');
  const out = [];
  for (const s of j.states) {
    const hex = String(s[0] || '').toLowerCase();
    if (!set.has(hex) || typeof s[5] !== 'number' || typeof s[6] !== 'number') continue;
    out.push({
      hex,
      callsign: String(s[1] || '').trim() || hex.toUpperCase(),
      reg: '', type: '', desc: '',
      lat: s[6], lon: s[5],
      alt_ft: s[8] ? 0 : (typeof s[7] === 'number' ? Math.round(s[7] * 3.28084) : (typeof s[13] === 'number' ? Math.round(s[13] * 3.28084) : null)),
      on_ground: Boolean(s[8]),
      speed_kt: typeof s[9] === 'number' ? Math.round(s[9] * 1.94384) : null,
      track: typeof s[10] === 'number' ? Math.round(s[10]) : 0,
      squawk: s[14] || '',
      emergency: ['7500', '7600', '7700'].includes(s[14]),
      military: true,
      seen_s: typeof s[3] === 'number' && typeof j.time === 'number' ? Math.max(0, j.time - s[3]) : null,
      category: '',
    });
  }
  return out;
}

async function refreshAircraftV2(env, log) {
  const prev = await previous(env, 'aircraft_mil');
  const errors = [];
  let aircraft = null;
  let source = '';
  for (const [name, url] of [['adsb.lol /v2/mil', 'https://api.adsb.lol/v2/mil'], ['adsb.fi open data /v2/mil', 'https://opendata.adsb.fi/api/v2/mil']]) {
    try {
      const j = JSON.parse(await getText(url, 12000));
      if (Array.isArray(j.ac) && j.ac.some((a) => typeof a.lat === 'number' && typeof a.lon === 'number')) {
        aircraft = j.ac.filter((a) => typeof a.lat === 'number' && typeof a.lon === 'number').map((a) => {
          const squawk = a.squawk || '';
          const emergency = (a.emergency && a.emergency !== 'none') || squawk === '7700' || squawk === '7600' || squawk === '7500';
          return {
            hex: a.hex || '', callsign: (a.flight || '').trim() || a.r || a.hex || 'UNKNOWN', reg: a.r || '', type: a.t || '', desc: a.desc || '',
            lat: a.lat, lon: a.lon,
            alt_ft: a.alt_baro === 'ground' ? 0 : (typeof a.alt_baro === 'number' ? a.alt_baro : (typeof a.alt_geom === 'number' ? a.alt_geom : null)),
            on_ground: a.alt_baro === 'ground',
            speed_kt: typeof a.gs === 'number' ? Math.round(a.gs) : null,
            track: typeof a.track === 'number' ? Math.round(a.track) : 0,
            squawk, emergency, military: true,
            seen_s: typeof a.seen_pos === 'number' ? Number(a.seen_pos.toFixed(1)) : null,
            category: a.category || '',
          };
        });
        source = name;
        break;
      }
      errors.push(`${name}: no positioned aircraft`);
    } catch (err) { errors.push(`${name} ${err.message}`); }
  }
  if (!aircraft || !aircraft.length) {
    try {
      const list = await openskyMilitary(env);
      if (list.length) { aircraft = list; source = 'OpenSky Network positions filtered by the tar1090 aircraft database military flag'; }
      else errors.push('OpenSky: no military aircraft matched');
    } catch (err) { errors.push(`OpenSky ${err.message}`); }
  }
  if (!aircraft || !aircraft.length) { log.aircraft = `kept previous: ${errors.join('; ')}`; return; }
  const at = new Date().toISOString();
  const payload = {
    ...(prev || {}),
    ok: true, source, mode: 'mil', timestamp: at,
    total: aircraft.length,
    military_count: aircraft.length,
    emergency_count: aircraft.filter((a) => a.emergency).length,
    aircraft, fetched_at: at, age_s: 0, data_state: 'live_feed',
    scheduler: 'cloudflare-cron',
    fallback_note: errors.length ? 'after ' + errors.join('; ') : undefined,
  };
  await env.OSINT_DATA.put('aircraft_mil', wrap('aircraft_mil', payload));
  log.aircraft = `updated ${aircraft.length} military aircraft at ${at} from ${source}${errors.length ? ' (after ' + errors.join('; ') + ')' : ''}`;
}

// ---------- GPSJam ----------
async function refreshJam(bundle, log) {
  try {
    const manifest = await getText('https://gpsjam.org/data/manifest.csv', 15000);
    const last = manifest.trim().split(/\r?\n/).pop().split(',');
    const date = last[0];
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('unexpected manifest');
    if (bundle.gnss_jam && bundle.gnss_jam.date === date && bundle.gnss_jam.csv) {
      bundle.gnss_jam.checked_at = new Date().toISOString();
      log.gnss = `GPSJam ${date} already stored`;
      return;
    }
    const csv = await getText(`https://gpsjam.org/data/${date}-h3_4.csv`, 30000);
    if (!/^hex,/.test(csv) || csv.length < 1000) throw new Error('unexpected csv');
    // Keep only cells that can be medium or high: pct = (bad - 1) / (good + bad) > 0.02.
    const lines = csv.trim().split(/\r?\n/).slice(1);
    const kept = [];
    for (const line of lines) {
      const [hex, good, bad] = line.split(',');
      const g = Number(good), b = Number(bad);
      if (!hex || !Number.isFinite(g) || !Number.isFinite(b) || g + b <= 0) continue;
      if ((b - 1) / (g + b) > 0.02) kept.push(`${hex},${g},${b}`);
    }
    bundle.gnss_jam = { date, suspect: last[1] === 'true', csv: 'hex,good,bad\n' + kept.join('\n'), cells: kept.length, fetched_at: new Date().toISOString(), source: 'GPSJam.org daily grid (derived from ADS-B navigation accuracy)' };
    log.gnss = `GPSJam ${date}: ${kept.length} medium/high cells`;
  } catch (err) {
    log.gnss = `kept previous: ${err.message}`;
  }
}

// ---------- GDELT conflicts ----------
const THEATRE_CC = new Set('UP,RS,IS,GZ,WE,LE,SY,IZ,IR,YM,SU,OD,NI,ML,UV,NG,CD,CG,BM,AF,PK,SO,LY,ET,HA,MX,CO,MZ,CT,BC,CM,RP,KE,AM,AJ,GG,ER'.split(','));
const CAMEO = { 180: 'Use unconventional violence', 181: 'Abduct, hijack or take hostage', 182: 'Physically assault', 183: 'Conduct suicide, car or other non-military bombing', 186: 'Assassinate', 190: 'Use conventional military force', 191: 'Impose blockade, restrict movement', 192: 'Occupy territory', 193: 'Fight with small arms and light weapons', 194: 'Fight with artillery and tanks', 195: 'Employ aerial weapons', 196: 'Violate ceasefire', 200: 'Use unconventional mass violence', 201: 'Engage in mass expulsion', 202: 'Engage in mass killings', 203: 'Engage in ethnic cleansing' };
const cleanName = (s) => String(s || '').replace(/[\u0080-\u009f]/g, "'").replace(/NariñO/g, 'Nariño');

async function unzipFirst(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x04034b50) throw new Error('not a zip');
  const method = dv.getUint16(8, true);
  const size = dv.getUint32(18, true);
  const start = 30 + dv.getUint16(26, true) + dv.getUint16(28, true);
  const comp = new Uint8Array(buf, start, size || undefined);
  if (method === 0) return new TextDecoder().decode(comp);
  const stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Response(stream).text();
}

function stampOf(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(Math.floor(d.getUTCMinutes() / 15) * 15)}00`;
}

function filterV2(text, stamp) {
  const rows = [];
  for (const l of text.split('\n')) {
    if (!l) continue;
    const r = l.split('\t');
    if (r.length < 61 || (r[28] !== '19' && r[28] !== '20')) continue;
    if (!THEATRE_CC.has(r[53]) || !r[56] || r[51] === '1' || r[51] === '2') continue;
    if (![r[12], r[22]].some((x) => /MIL|REB|INS|SEP|GOV/.test(x))) continue;
    const lat = Number(r[56]), lon = Number(r[57]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    let host = '';
    try { host = new URL(r[60]).hostname.replace(/^www\./, ''); } catch { /* no url */ }
    rows.push([lat, lon, r[52], Number(r[33]) || 0, host, r[60], r[6] || '', r[16] || '', r[26], (r[59] || stamp).slice(0, 8)].join('\t'));
  }
  return rows.join('\n');
}

function aggregateRows(files) {
  const cells = new Map();
  const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n).map((x) => x[0]);
  for (const text of Object.values(files)) {
    if (!text) continue;
    for (const l of text.split('\n')) {
      if (!l) continue;
      const [latS, lonS, name, artsS, host, url, a1, a2, code, day] = l.split('\t');
      const lat = Number(latS), lon = Number(lonS);
      const k = (Math.round(lat * 2) / 2).toFixed(1) + ',' + (Math.round(lon * 2) / 2).toFixed(1);
      const e = cells.get(k) || { n: 0, arts: 0, src: new Map(), names: {}, actors: {}, codes: {}, lat: 0, lon: 0, days: new Set() };
      e.n++; e.arts += Number(artsS) || 0; e.lat += lat; e.lon += lon;
      if (host && !e.src.has(host)) e.src.set(host, url);
      e.names[name] = (e.names[name] || 0) + 1;
      for (const a of [a1, a2]) if (a) e.actors[a] = (e.actors[a] || 0) + 1;
      e.codes[code] = (e.codes[code] || 0) + 1;
      e.days.add(day);
      cells.set(k, e);
    }
  }
  const zones = [...cells.values()].filter((e) => e.src.size >= 2).map((e) => ({
    lon: +(e.lon / e.n).toFixed(3), lat: +(e.lat / e.n).toFixed(3), name: cleanName(top(e.names, 1)[0]), events: e.n, articles: e.arts, sources: e.src.size,
    days: [...e.days].sort(), actors: top(e.actors, 4).map(cleanName), actions: top(e.codes, 3).map((c) => CAMEO[c] || 'CAMEO ' + c),
    links: [...e.src].slice(0, 3).map(([h, u]) => ({ host: h, url: u })),
  })).sort((a, b) => b.articles - a.articles);
  const sorted = zones.map((z) => z.articles).sort((a, b) => b - a);
  const hi = sorted[Math.floor(sorted.length * 0.15)] || 1;
  const mid = sorted[Math.floor(sorted.length * 0.5)] || 1;
  zones.forEach((z) => { z.intensity = z.articles >= hi ? 'high' : z.articles >= mid ? 'medium' : 'low'; z.country = null; });
  return zones;
}

async function refreshConflicts(bundle, log) {
  const st = bundle.gdelt || { files: {}, missing: {} };
  st.files = st.files || {};
  st.missing = st.missing || {};
  const now = Date.now();
  const STEP = 15 * 60000;
  // Files appear a few minutes after their slot; start from the slot before the current one.
  const newest = Math.floor(now / STEP) * STEP - STEP;
  const oldest = newest - GDELT_KEEP_DAYS * 24 * HOUR;
  const wanted = [];
  for (let t = newest; t >= oldest; t -= STEP) wanted.push(stampOf(t));
  const keep = new Set(wanted);
  for (const k of Object.keys(st.files)) if (!keep.has(k)) delete st.files[k];
  for (const k of Object.keys(st.missing)) if (!keep.has(k)) delete st.missing[k];
  // Newest first so current days fill in before older ones.
  const todo = wanted.filter((s) => st.files[s] === undefined && (st.missing[s] || 0) < 4).slice(0, GDELT_BATCH);
  let got = 0;
  const results = await Promise.allSettled(todo.map(async (s) => {
    const r = await fetch(`https://data.gdeltproject.org/gdeltv2/${s}.export.CSV.zip`, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(20000) });
    if (r.status === 404) return { s, missing: true };
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const text = await unzipFirst(await r.arrayBuffer());
    return { s, rows: filterV2(text, s) };
  }));
  results.forEach((res, i) => {
    const s = todo[i];
    if (res.status === 'fulfilled' && !res.value.missing) { st.files[s] = res.value.rows; got++; }
    else st.missing[s] = (st.missing[s] || 0) + 1;
  });
  const have = Object.keys(st.files).sort();
  const remaining = wanted.filter((s) => st.files[s] === undefined && (st.missing[s] || 0) < 4).length;
  bundle.gdelt = st;
  if (have.length) {
    const zones = aggregateRows(st.files);
    const days = [...new Set(have.map((s) => s.slice(0, 8)))].sort();
    const iso = (d) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
    const latestStamp = have[have.length - 1];
    const latestMs = Date.UTC(+latestStamp.slice(0, 4), +latestStamp.slice(4, 6) - 1, +latestStamp.slice(6, 8), +latestStamp.slice(8, 10), +latestStamp.slice(10, 12));
    bundle.conflicts = {
      ok: true, id: 'conflicts', label: 'Conflicts (current)',
      source: 'GDELT 2.0 15-minute event files (data.gdeltproject.org), machine-coded events',
      note: 'Automated machine coding of news reports (CAMEO fight / mass-violence events involving military, rebel, insurgent, separatist or government actors, located in conflict theatres, reported by at least 2 distinct outlets). Zones are approximate 0.5 degree cells. Not verified incident reports.',
      fetched_at: new Date().toISOString(),
      dataset_date: iso(days[days.length - 1]),
      window: iso(days[0]) + ' to ' + iso(days[days.length - 1]),
      latest_slot: latestStamp,
      files_used: have.length,
      files_pending: remaining,
      coverage_hours: Math.round(have.length * 0.25),
      zones,
      scheduler: 'cloudflare-cron',
      data_state: now - latestMs < 24 * HOUR && have.length >= 96 ? 'live_feed' : (now - latestMs < 3 * 24 * HOUR ? 'cached_last_known' : 'stale_gap'),
    };
  }
  log.conflicts = `GDELT: fetched ${got}/${todo.length}, stored ${have.length} slots, pending ${remaining}, zones ${bundle.conflicts ? bundle.conflicts.zones.length : 0}`;
}

// ---------- CelesTrak orbital elements ----------
async function refreshGp(bundle, log) {
  const gp = bundle.gp || { groups: {}, fetched: {} };
  gp.groups = gp.groups || {};
  gp.fetched = gp.fetched || {};
  const now = Date.now();
  const due = GP_GROUPS.filter((g) => !gp.groups[g] || !gp.fetched[g] || now - Date.parse(gp.fetched[g]) > GP_REFRESH_MS);
  // At most 4 groups per run keeps each run short; groups rotate until all are fresh.
  const batch = due.sort((a, b) => (Date.parse(gp.fetched[a] || 0) || 0) - (Date.parse(gp.fetched[b] || 0) || 0)).slice(0, 4);
  const notes = [];
  for (const g of batch) {
    try {
      const r = await fetch(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=json`, { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(30000) });
      const text = await r.text();
      if (r.status === 403 && /has not updated/i.test(text)) {
        // CelesTrak says our stored copy is still the current release.
        if (gp.groups[g]) {
          gp.fetched[g] = new Date().toISOString();
          notes.push(`${g}: unchanged`);
          continue;
        }
        // No stored copy yet: CelesTrak's supplemental Starlink elements are published separately.
        if (g === 'starlink') {
          const sr = await fetch('https://celestrak.org/NORAD/elements/supplemental/sup-gp.php?FILE=starlink&FORMAT=json', { headers: { 'User-Agent': 'OSINT-HUD/2.0' }, signal: AbortSignal.timeout(30000) });
          const st = await sr.text();
          if (sr.ok && st.startsWith('[')) {
            gp.groups[g] = st;
            gp.fetched[g] = new Date().toISOString();
            notes.push(`starlink: supplemental ${Math.round(st.length / 1024)} KB`);
            continue;
          }
        }
        notes.push(`${g}: unchanged and no stored copy`);
        continue;
      }
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      if (!text.startsWith('[')) throw new Error('not JSON');
      gp.groups[g] = text;
      gp.fetched[g] = new Date().toISOString();
      notes.push(`${g}: updated ${Math.round(text.length / 1024)} KB`);
    } catch (err) { notes.push(`${g}: ${err.message}`); }
  }
  gp.updated_at = new Date().toISOString();
  bundle.gp = gp;
  log.satellites = notes.length ? notes.join('; ') : 'all groups fresh';
}

async function refreshBundle(env, log) {
  const bundle = await readBundle(env);
  bundle.v = BUNDLE_VERSION;
  await refreshJam(bundle, log);
  try { await refreshConflicts(bundle, log); } catch (err) { log.conflicts = `error ${err.message}`; }
  try { await refreshGp(bundle, log); } catch (err) { log.satellites = `error ${err.message}`; }
  bundle.updated_at = new Date().toISOString();
  await env.OSINT_DATA.put('bundle', JSON.stringify(bundle));
}

async function runAll(env) {
  const log = { ran_at: new Date().toISOString() };
  await Promise.allSettled([
    refreshAircraftV2(env, log).catch((e) => { log.aircraft = `error ${e.message}`; }),
    refreshBundle(env, log).catch((e) => { log.bundle = `error ${e.message}`; }),
    refreshNews(env, log).catch((e) => { log.news = `error ${e.message}`; }),
  ]);
  await env.OSINT_DATA.put('status', JSON.stringify(log));
  return log;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runAll(env));
  },
  // No public HTTP route is enabled (workers_dev = false). Kept for local testing only.
  async fetch(request, env) {
    return new Response(JSON.stringify(await runAll(env)), { headers: { 'content-type': 'application/json' } });
  },
};
