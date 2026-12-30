'use strict';

// Current-events layer for the globe, built from the live RSS wire.
// A headline is plotted only when it names a place in the gazetteer and contains a conflict term.
// The marker sits on that named place, so it is approximate and labelled as such.

const { fetchLiveNews } = require('./live');

// [pattern, label, lon, lat, specificity] - higher specificity wins when a headline names several places.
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

async function fetchGlobeEvents({ hours = 48 } = {}) {
  const news = await fetchLiveNews({ region: 'all', limit: 300 });
  const cutoff = Date.now() - hours * 3600000;
  const buckets = new Map();
  for (const item of news.items || []) {
    if (!item.pub_ts || item.pub_ts < cutoff) continue;
    if (!CONFLICT.test(item.title)) continue;
    const hits = PLACES.filter((p) => p.re.test(item.title)).sort((a, b) => b.rank - a.rank);
    if (!hits.length) continue;
    const place = hits[0];
    if (!buckets.has(place.label)) buckets.set(place.label, { place, items: [] });
    buckets.get(place.label).items.push(item);
  }
  const events = [...buckets.values()].map(({ place, items }) => {
    items.sort((a, b) => b.pub_ts - a.pub_ts);
    const outlets = [...new Set(items.map((i) => i.source_name))];
    return {
      place: place.label,
      coords: [place.lon, place.lat],
      region: items[0].region,
      severity: items.some((i) => HARD.test(i.title)) ? 'HIGH' : 'INFO',
      latest: items[0].pub_date,
      count: items.length,
      outlets,
      corroboration: outlets.length >= 2 ? '2+ outlets mention this place' : 'single outlet',
      headlines: items.slice(0, 5).map((i) => ({ title: i.title, url: i.url, source: i.source_name, time: i.pub_date })),
    };
  }).sort((a, b) => Date.parse(b.latest) - Date.parse(a.latest));
  return { ok: Boolean(news.ok), updated_at: news.updated_at, feeds: news.feeds, total: events.length, events };
}

module.exports = { fetchGlobeEvents, PLACES };
