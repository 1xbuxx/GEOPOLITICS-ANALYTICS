# Architecture — OSINT HUD

Permanent rules: [`../AGENTS.md`](../AGENTS.md). Boundaries:
[`../MODULES.md`](../MODULES.md). Providers/licences:
[`DATA-SOURCES.md`](DATA-SOURCES.md). Hosting:
[`DEPLOYMENT.md`](DEPLOYMENT.md).

## Shape

```
Browser (index.html + vanilla JS, Mapbox GL globe)
   │
   ├─ Static hosting (GitHub Pages / Cloudflare Pages / file://)
   │     file_mode.js answers /api/* in-browser:
   │       CORS-open sources → refreshed LIVE
   │       others → saved copies in runtime_data/offline/, badged CACHED
   │
   └─ Local backend (node server/index.js → 127.0.0.1:8787)
         server/ connectors → SQLite (node:sqlite) provenance/cache
         .env secrets server-side only

Scheduler / _worker.js → periodic refresh (e.g. Scout copy to KV)
```

No frontend framework, no build step, zero-dependency local server
(Node `node:http` + `node:sqlite`, Node 22.5+).

## Frontend
Root-level vanilla JS/CSS per feature (see MODULES.md): globe core,
news wire (Signal Chain / Live Wire / Scout / X), Layers drawer,
satellites (CelesTrak elements + SGP4 via `vendor/satellite.min.js`),
analysis, Data Intel (`gdi.js`), top bar, phone layout, place search
(bundled `runtime_data/polish/search_index.js`, works offline).

Honesty states are part of the architecture: LIVE only when the wire/
source is fresh, otherwise CACHED/OFFLINE with saved time; archived
satellite scenes carry acquisition dates. See AGENTS.md rules 1–2.

## Backend (`server/`)
- `index.js` — HTTP routing/static; coordinated file.
- `db.js` — SQLite schema: sources, observations, entity_links,
  ingestion_runs, cost_usage, http_cache, discovery_queue,
  approval_queue, ai_models, forecasts, eval_runs.
- `seed.js` — verified provider catalog, AI model roles, approvals,
  baseline forecasts.
- `connectors.js` — keyless live connectors (GDELT, World Bank, IMF,
  WHO GHO, UN Comtrade preview, USGS, Open-Meteo, CDSE/Landsat STAC)
  + authenticated free-tier stubs, honestly labelled.
- `discovery.js` — safe public URL/OpenAPI/STAC/GeoJSON/RSS probe.
- `intelligence.js` — local RAG, context briefs with citations,
  forecast Brier calibration, self-evaluation.
- `orbits.js`, `layers.js`, `bases.js`, `gnss.js`, `analysis.js`,
  `scout.js` — globe layer data and Scout intake.
- Tests: `node server/tests/run_tests.js`.

## Data flow rules
- Frontend/backend payload shapes are a contract; `file_mode.js` must
  answer the same shapes as `server/`.
- Saved copies are regenerated deliberately (`tools_make_offline.js`),
  never silently presented as fresh.
- Untrusted provider/news text is escaped before DOM insertion.
