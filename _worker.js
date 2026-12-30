// PROJECT OSINT Pages file router (advanced mode).
// Serves scheduled copies from Workers KV:
//   /runtime_data/offline/aircraft_mil.js, /runtime_data/offline/news.js, /runtime_data/offline/analysis.js
//   /runtime_data/scheduled/bundle.json  (GPSJam grid, GDELT conflict zones, CelesTrak orbital elements)
// _routes.json limits this router to those paths, so every other file stays a free static asset.
// If KV has no copy yet, or KV fails, the file deployed with the site is served unchanged.
const KEYS = {
  '/runtime_data/offline/aircraft_mil.js': 'aircraft_mil',
  '/runtime_data/offline/news.js': 'news',
  '/runtime_data/offline/analysis.js': 'analysis',
  '/runtime_data/offline/scout.js': 'scout',
};
const BUNDLE_PATH = '/runtime_data/scheduled/bundle.json';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const key = KEYS[url.pathname];
    if (key && (request.method === 'GET' || request.method === 'HEAD') && env.OSINT_DATA) {
      try {
        const body = await env.OSINT_DATA.get(key);
        if (body) {
          return new Response(request.method === 'HEAD' ? null : body, {
            headers: {
              'content-type': 'application/javascript',
              'cache-control': 'public, max-age=0, must-revalidate',
              'access-control-allow-origin': '*',
              'x-osint-copy': 'scheduled',
            },
          });
        }
      } catch { /* fall back to the deployed copy */ }
    }
    if (url.pathname === BUNDLE_PATH && (request.method === 'GET' || request.method === 'HEAD')) {
      let body = null;
      try { body = env.OSINT_DATA ? await env.OSINT_DATA.get('bundle') : null; } catch { body = null; }
      return new Response(request.method === 'HEAD' ? null : (body || '{"ok":false}'), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=0, must-revalidate',
          'x-osint-copy': body ? 'scheduled' : 'none',
        },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
