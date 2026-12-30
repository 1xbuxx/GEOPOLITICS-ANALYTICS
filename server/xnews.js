'use strict';
// LIVE NEWS panel feed (Dec 2026). Free public RSS only, no API keys.
// Pulls publisher and Google News RSS, sorts newest first, and groups items into the panel topics.
// The browser cannot read these feeds directly (no CORS), so the local server fetches them here.

const TOPICS = [
  { key: 'geo', label: 'Geopolitics' },
  { key: 'pol', label: 'Politics & international relations' },
  { key: 'wars', label: 'Wars & conflicts' },
  { key: 'econ', label: 'Economics' },
  { key: 'trade', label: 'Trade' },
  { key: 'tech', label: 'Tech' },
  { key: 'intl', label: 'International news' },
];

const gn = (q) => 'https://news.google.com/rss/search?q=' + encodeURIComponent(q + ' when:1d') + '&hl=en-US&gl=US&ceid=US:en';
const FEEDS = [
  { src: 'BBC News', topic: 'intl', url: 'https://feeds.bbci.co.uk/news/world/rss.xml' },
  { src: 'France 24', topic: 'intl', url: 'https://www.france24.com/en/rss' },
  { src: 'DW', topic: 'intl', url: 'https://rss.dw.com/rdf/rss-en-world' },
  { src: 'Al Jazeera', topic: 'intl', url: 'https://www.aljazeera.com/xml/rss/all.xml' },
  { src: 'Google News World', topic: 'intl', google: true, url: 'https://news.google.com/rss/headlines/section/topic/WORLD?hl=en-US&gl=US&ceid=US:en' },
  { src: 'Google News', topic: 'geo', google: true, url: gn('(geopolitics OR "foreign policy" OR NATO OR "Western sanctions" OR "US sanctions" OR "Russia sanctions" OR "security pact")') },
  { src: 'BBC News', topic: 'pol', url: 'https://feeds.bbci.co.uk/news/politics/rss.xml' },
  { src: 'Google News', topic: 'pol', google: true, url: gn('(election OR parliament OR coalition OR president OR "prime minister" OR diplomacy OR "foreign minister" OR summit)') },
  { src: 'Google News', topic: 'wars', google: true, url: gn('(war OR airstrike OR ceasefire OR offensive OR troops OR missile strike OR shelling)') },
  { src: 'BBC News', topic: 'econ', url: 'https://feeds.bbci.co.uk/news/business/rss.xml' },
  { src: 'Google News Business', topic: 'econ', google: true, url: 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=en-US&gl=US&ceid=US:en' },
  { src: 'Google News', topic: 'trade', google: true, url: gn('(tariffs OR "trade deal" OR "trade war" OR exports OR "export controls" OR "trade talks")') },
  { src: 'BBC News', topic: 'tech', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml' },
  { src: 'Google News Technology', topic: 'tech', google: true, url: 'https://news.google.com/rss/headlines/section/topic/TECHNOLOGY?hl=en-US&gl=US&ceid=US:en' },
];

const SPORTS = /\b(nfl|nba|mlb|nhl|fifa|uefa|premier league|la liga|serie a|bundesliga|champions league|world cup|olympic|tennis|cricket|rugby|golf|mls|nascar|cup summit|formula 1|grand prix|playoffs?|touchdown|quarterback|super bowl|ballon d'or|wimbledon|transfer deal|striker|midfielder)\b/i;
const TRADE = /\b(tariffs?|trade|exports?|imports?|export controls?)\b/i;
const RULES = [
  ['trade', TRADE],
  ['wars', /\b(war|wars|warfare|airstrikes?|air strikes?|ceasefire|offensive|troops|shelling|missile strikes?|drone (?:attack|strike)s?|invasion|militants?|insurgen\w*|front ?line|rebels?|strikes? (?:on|in|kill\w*))\b/i],
  ['geo', /\b(geopolitic\w*|nato|foreign policy|sovereignty|territorial dispute|indo-pacific|security pact|defen[cs]e pact|(?:us|u\.s\.|western|eu|european|russia|russian|iran|iranian|un|new) sanctions)\b/i],
  ['tech', /\b(ai|a\.i\.|artificial intelligence|chips?|semiconductors?|openai|nvidia|anthropic|google|apple|microsoft|cyber\w*|software|tech|technology|robot\w*|quantum|spacex|starship)\b/i],
  ['econ', /\b(economy|economic|inflation|central bank|interest rates?|rate hike|gdp|markets?|stocks?|bonds?|recession|jobs report|unemployment|imf|federal reserve|dollar|oil prices?)\b/i],
  ['pol', /\b(election\w*|parliament\w*|coalition|president\w*|prime minister|ministers?|government|senate|congress|vote[sd]?|voting|diplomatic|diplomacy|summit|foreign minister|ambassador|opposition|cabinet)\b/i],
];
const NOISE = /\b(to the editor|letters? to the editor|opinion|names? .{0,20}president of|appoints?|crossword|horoscope|recipe|gift guide|memes?)\b/i;
const isLatin = (t) => { const letters = t.match(/\p{L}/gu) || []; const latin = t.match(/\p{Script=Latin}/gu) || []; return letters.length > 0 && latin.length / letters.length > 0.8; };

function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}
const stripTags = (s) => decodeXml(String(s || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const tag = (block, name) => { const m = block.match(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'i')); return m ? m[1] : ''; };

function parseFeed(xml, feed) {
  const out = [];
  for (const m of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const b = m[1];
    let title = stripTags(tag(b, 'title'));
    const link = decodeXml(tag(b, 'link')).trim();
    const pub = Date.parse(tag(b, 'pubDate').trim());
    const sourceTag = stripTags(tag(b, 'source'));
    let source = feed.src;
    if (feed.google) {
      if (sourceTag) source = sourceTag;
      const i = title.lastIndexOf(' - ');
      if (i > 20) { if (!sourceTag) source = title.slice(i + 3); title = title.slice(0, i); }
    }
    let summary = stripTags(tag(b, 'description'));
    if (feed.google || summary === title || summary.startsWith(title)) summary = '';
    if (summary.length > 320) summary = summary.slice(0, 317).replace(/\s+\S*$/, '') + '…';
    if (!title || !link || !Number.isFinite(pub)) continue;
    out.push({ title, link, published: new Date(pub).toISOString(), ts: pub, source, summary, feedTopic: feed.topic });
  }
  return out;
}

function classify(item) {
  const t = item.title + ' ' + item.summary;
  for (const [key, re] of RULES) if (re.test(t)) return key;
  return item.feedTopic;
}

async function fetchFeed(feed) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(feed.url, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (OSINT dashboard live news)', Accept: 'application/rss+xml, application/xml, text/xml, */*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return { feed, items: parseFeed(await r.text(), feed) };
  } catch (e) {
    return { feed, items: [], error: String(e && e.message || e) };
  } finally { clearTimeout(timer); }
}

const normTitle = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set('the a an and or of to in on for at by with from as is are was were be it its that this after over into says say said new will has have had not no us uss about up out more than his her their they he she who what how why'.split(' '));
const words = (t) => new Set(normTitle(t).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
function nearDuplicate(w, kept) {
  for (const k of kept) {
    let common = 0;
    for (const x of w) if (k.has(x)) common++;
    if (common >= 3 && common / Math.max(1, Math.min(w.size, k.size)) >= 0.6) return true;
  }
  return false;
}
function idOf(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); }

let cache = null;
let inflight = null;
const TTL = 2 * 60 * 1000;
const MAX_AGE = 48 * 3600 * 1000;
const PER_TOPIC = 15;

async function build() {
  const results = await Promise.all(FEEDS.map(fetchFeed));
  const seen = new Set();
  const keptWords = [];
  const byTopic = Object.fromEntries(TOPICS.map((t) => [t.key, []]));
  const all = results.flatMap((r) => r.items).filter((it) => Date.now() - it.ts < MAX_AGE && it.ts - Date.now() < 3600 * 1000);
  all.sort((a, b) => b.ts - a.ts);
  for (const it of all) {
    if (SPORTS.test(it.title) || NOISE.test(it.title) || !isLatin(it.title)) continue;
    const k = normTitle(it.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const w = words(it.title);
    if (nearDuplicate(w, keptWords)) continue;
    keptWords.push(w);
    const topic = classify(it);
    if (!byTopic[topic] || byTopic[topic].length >= PER_TOPIC) continue;
    byTopic[topic].push({ id: idOf(k), h: it.title, s: it.summary, u: it.link, published: it.published, source: it.source });
  }
  const failed = results.filter((r) => r.error).map((r) => r.feed.src + ' (' + r.feed.topic + '): ' + r.error);
  return {
    ok: results.some((r) => r.items.length),
    mode: 'live',
    source: 'Public news feeds: BBC News, Al Jazeera, France 24, DW, Google News',
    fetched_at: new Date().toISOString(),
    refresh_s: 180,
    topics: TOPICS.map((t) => ({ ...t, stories: byTopic[t.key] })),
    feeds_ok: results.filter((r) => !r.error).length,
    feeds_total: FEEDS.length,
    failed,
  };
}

async function getLiveNewsPanel() {
  if (cache && Date.now() - cache.at < TTL) return { ...cache.data, cached_s: Math.round((Date.now() - cache.at) / 1000) };
  if (!inflight) inflight = build().then((d) => { if (d.ok) cache = { at: Date.now(), data: d }; return d; }).finally(() => { inflight = null; });
  try { return await inflight; } catch (e) {
    if (cache) return { ...cache.data, stale: true };
    return { ok: false, error: String(e && e.message || e) };
  }
}

module.exports = { getLiveNewsPanel, TOPICS };
