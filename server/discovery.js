'use strict';

// Safe autonomous source discovery probe + gap-based recommendation engine.
// NEVER bypasses authentication, paywalls, CAPTCHAs, or provider restrictions.

function isSafeHttpUrl(raw) {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

async function probeCandidateUrl(dbApi, rawUrl) {
  if (!isSafeHttpUrl(rawUrl)) {
    throw new Error('Only valid http(s) URLs are allowed for discovery probes.');
  }
  const u = new URL(rawUrl);
  // Block localhost / private link-local SSRF probes from the discovery endpoint
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.')
  ) {
    throw new Error('Private/local addresses are blocked in external source discovery.');
  }

  const standards = [];
  let detectedName = u.hostname;
  let detectedCategory = 'general';
  let authHint = 'Unknown — check official documentation';
  let note = 'Inspected publicly reachable headers & root metadata only (no scraping or bypass).';
  let score = 45;
  const probeDetails = {};

  async function tryFetch(url, timeoutMs = 6000) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, {
        headers: { 'User-Agent': 'OSINT-HUD-SourceDiscovery/1.0', Accept: 'application/json, application/xml, text/html' },
        signal: ctrl.signal,
      });
      const text = (await r.text()).slice(0, 60000);
      return { ok: r.ok, status: r.status, contentType: r.headers.get('content-type') || '', text };
    } catch (e) {
      return { ok: false, status: 0, error: e.message, text: '', contentType: '' };
    } finally {
      clearTimeout(t);
    }
  }

  const main = await tryFetch(u.href);
  probeDetails.main_status = main.status;
  probeDetails.content_type = main.contentType;

  if (main.status === 401 || main.status === 403) {
    authHint = `Restricted / auth required (HTTP ${main.status}) — do NOT bypass`;
    score = 35;
  } else if (main.ok) {
    score += 15;
    if (main.contentType.includes('json')) {
      try {
        const j = JSON.parse(main.text);
        if (j.stac_version) {
          standards.push(`STAC ${j.stac_version}`);
          detectedCategory = 'satellite';
          score += 25;
        }
        if (j.openapi || j.swagger) {
          standards.push(`OpenAPI ${j.openapi || j.swagger}`);
          score += 20;
        }
        if (j.type === 'FeatureCollection') {
          standards.push('GeoJSON');
          score += 15;
        }
        if (j['@odata.context']) {
          standards.push('OData');
          score += 15;
        }
        if (j.title) detectedName = j.title;
        authHint = 'Root JSON reachable without auth (verify data endpoint terms & licensing)';
      } catch {
        // ignore JSON parse failure
      }
    } else if (main.contentType.includes('xml') || /<rss|<feed|WMS_Capabilities/i.test(main.text)) {
      if (/<rss|<feed/i.test(main.text)) standards.push('RSS/Atom Feed');
      if (/WMS_Capabilities/i.test(main.text)) {
        standards.push('WMS');
        detectedCategory = 'satellite';
      }
      score += 12;
    } else if (main.contentType.includes('html')) {
      const titleMatch = main.text.match(/<title[^>]*>([^<]{2,120})<\/title>/i);
      if (titleMatch) detectedName = titleMatch[1].trim();
      if (/api|developer|docs|stac|odata|geojson|csv/i.test(main.text)) {
        standards.push('API/Docs Mentioned');
        score += 8;
      }
      if (/download|dataset|portal/i.test(main.text)) {
        standards.push('Downloadable Dataset Hint');
      }
    }
  } else {
    note = `Probe could not reach URL (${main.error || 'HTTP ' + main.status}).`;
    score = 20;
  }

  // Safely check common public OpenAPI/STAC/robots hints on the same origin
  if (main.status !== 401 && main.status !== 403) {
    const openapi = await tryFetch(`${u.origin}/openapi.json`, 3500);
    if (openapi.ok && openapi.contentType.includes('json')) {
      standards.push('OpenAPI (origin)');
      probeDetails.openapi_url = `${u.origin}/openapi.json`;
      score += 15;
    }
    const robots = await tryFetch(`${u.origin}/robots.txt`, 3000);
    probeDetails.robots_status = robots.status;
    if (robots.ok && /Disallow:\s*\/$/im.test(robots.text)) {
      note += ' Site robots.txt restricts automated crawling — use official API/download only.';
    }
  }

  score = Math.min(100, score);
  const now = new Date().toISOString();
  dbApi.db.prepare(`
    INSERT INTO discovery_queue (
      candidate_url, detected_name, detected_category, detected_standards_json,
      auth_hint, robots_or_access_note, status, score, raw_probe_json, discovered_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?)
    ON CONFLICT(candidate_url) DO UPDATE SET
      detected_name = excluded.detected_name,
      detected_standards_json = excluded.detected_standards_json,
      auth_hint = excluded.auth_hint,
      robots_or_access_note = excluded.robots_or_access_note,
      score = excluded.score,
      raw_probe_json = excluded.raw_probe_json,
      discovered_at = excluded.discovered_at
  `).run(
    u.href, detectedName, detectedCategory, JSON.stringify([...new Set(standards)]),
    authHint, note, score, JSON.stringify(probeDetails), now
  );

  return dbApi.db.prepare('SELECT * FROM discovery_queue WHERE candidate_url = ?').get(u.href);
}

function recommendSources(dbApi, { category = 'all', requireCommercial = false, maxPricing = 'all', excludeId = null, reason = 'general' } = {}) {
  let rows = dbApi.db.prepare('SELECT * FROM sources').all();
  if (category && category !== 'all') rows = rows.filter((r) => r.category === category);
  if (excludeId) rows = rows.filter((r) => r.id !== excludeId);
  if (requireCommercial) rows = rows.filter((r) => r.commercial_allowed === 1);
  if (maxPricing === 'free') rows = rows.filter((r) => r.pricing === 'free');
  if (maxPricing === 'freemium') rows = rows.filter((r) => r.pricing === 'free' || r.pricing === 'freemium');

  return rows
    .map((s) => {
      let score = dbApi.computeCompositeScore(s);
      const reasons = [];

      if (reason === 'cost_optimization' && s.pricing === 'free') {
        score += 10;
        reasons.push('Free open-tier alternative');
      }
      if (reason === 'high_resolution' && s.satellite_meta_json) {
        const meta = JSON.parse(s.satellite_meta_json);
        if (/0\.3|0\.5|3m/.test(meta.resolution_m || '')) {
          score += 12;
          reasons.push(`Higher spatial resolution (${meta.resolution_m})`);
        }
      }
      if (reason === 'historical_depth') {
        score += s.history_score * 10;
        reasons.push(`Historical depth: ${s.historical_coverage}`);
      }
      if (reason === 'failover' && (s.status === 'operational' || s.status === 'keyless_ready')) {
        score += 12;
        reasons.push('Keyless / operational failover');
      }
      if (!s.commercial_allowed) {
        reasons.push('FLAG: non-commercial / restricted license');
      }
      if (s.pricing === 'paid') {
        reasons.push('Paid commercial agreement required (approval gate)');
      }

      return {
        id: s.id,
        name: s.name,
        category: s.category,
        pricing: s.pricing,
        status: s.status,
        commercial_allowed: Boolean(s.commercial_allowed),
        commercial_license: s.commercial_license,
        composite_score: Number(score.toFixed(1)),
        reasons,
        docs_url: s.docs_url,
      };
    })
    .sort((a, b) => b.composite_score - a.composite_score);
}

module.exports = { probeCandidateUrl, recommendSources };
