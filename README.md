# OSINT HUD — Global Data Acquisition & Intelligence Platform

Zero-dependency, local-first global intelligence dashboard built on **Mapbox GL JS v3**, **Node.js v26 (`node:http` + `node:sqlite`)**, and open geospatial/institutional APIs.

## Quick Start

```powershell
# Optional: copy .env.example to .env and add any free-tier API keys you register
Copy-Item .env.example .env

# Start the local backend + dashboard server (defaults to http://127.0.0.1:8787)
node server/index.js
```

Open **`http://127.0.0.1:8787`** in your browser and click the **DATA INTEL** tab (or press `6`).

*(The core Map, Aircraft, Vessels, Nigeria, US Bases, and Signal Chain views also still work statically by double-clicking `index.html`, though backend features — `.env` secrets, SQLite provenance, STAC search, discovery probes, self-evaluation, and approvals — require `node server/index.js`.)*

## Architecture

- **`index.html` / `styles.css` / `app.js` / `config.js` / `data.js`** — Core OSINT HUD, globe, layer persistence, filtering, click-to-fly popups, DST-aware clocks, and client-side GDELT fallback wire.
- **`gdi.css` / `gdi.js`** — **Global Data Intelligence** workspace with 10 sub-views:
  1. `API DIRECTORY` (search, filter, composite score, commercial license flags, test/sync)
  2. `DISCOVERY` (safe public URL/OpenAPI/STAC/GeoJSON/OData/RSS probe + ranked recommendations)
  3. `SATELLITE` (Copernicus CDSE Sentinel-2 & USGS LandsatLook STAC search + globe footprints; explicitly marks scenes as **archived metadata, not live**)
  4. `MARITIME` (observed AIS vs inferred disclaimer, commercial/license flags, Kpler/Spire-exactEarth lineage)
  5. `CONFLICT` (unified feed + syndication clustering)
  6. `ECONOMIC` (World Bank v2, IMF DataMapper WEO, UN Comtrade v1 preview, WHO GHO demographic link)
  7. `ENVIRONMENT` (USGS M4.5+ earthquakes, Open-Meteo regional conditions, NASA FIRMS stub)
  8. `PIPELINE & COST` (ingestion logs, HTTP status, retries, cache hits, SQLite storage, est. spend)
  9. `QUALITY & AI` (self-evaluation runner, cross-domain Country Context brief with `[obs:id]` citations, local RAG search, AI Model Intelligence Manager, immutable Forecast Registry + Brier score)
  10. `CONNECTIONS` (`.env` boolean configured status — never leaks values — plus Human Oversight Approval Queue)
- **`server/db.js`** — SQLite schema (`sources`, `observations`, `entity_links`, `ingestion_runs`, `cost_usage`, `http_cache`, `discovery_queue`, `approval_queue`, `ai_models`, `forecasts`, `eval_runs`).
- **`server/seed.js`** — Verified catalog of 24+ global providers across all 6 domains, AI model role catalog, approval queue, and immutable baseline forecasts.
- **`server/connectors.js`** — Keyless live connectors (`gdelt`, `worldbank`, `imf`, `who_gho`, `un_comtrade_preview`, `usgs_earthquakes`, `open_meteo`, `cdse_stac`, `usgs_landsat_stac`) + authenticated free-tier stubs (`nasa_firms`, `acled`, `ucdp_ged`, `fred`, `eia_v2`, `gfw`).
- **`server/discovery.js`** — Safe non-bypassing URL probe & gap-based source recommendation engine.
- **`server/intelligence.js`** — Local RAG, cross-domain context builder, Brier calibration, self-evaluation, and AI model status manager.

## Security & Governance Rules

- API keys/tokens live **only** in server-side `.env` (never returned by `/api/env-status`, never served statically).
- Restrict the public Mapbox token in `config.js` by URL referrer in your Mapbox dashboard before publishing.
- No commercial/paid subscriptions are activated without explicit owner approval.
- Unauthenticated providers remain clearly labeled `awaiting_auth` or `metadata_only` until a real connection test succeeds.
- Satellite STAC scenes always show `acquisition_date`, `processing_date`, resolution, and cloud cover — never labeled as live video.

## Running Automated Tests

```powershell
node server/tests/run_tests.js
```

## Live globe layers (added Dec 2026)

Run node server/index.js and open http://127.0.0.1:8787. Live layers need the backend.

- NASA satellites: orbital elements from CelesTrak GP (fallback SatNOGS DB), refreshed every 3 h, cached in runtime_data/nasa_orbits.json; positions computed in the browser with SGP4 (vendor/satellite.min.js, satellite.js 6, MIT). List and inclusion rule: server/orbits.js.
- Current events: BBC, Al Jazeera, Guardian, NPR headlines placed at the named location (approximate), refreshed every 5 min.
- Earthquakes: USGS. Military aircraft: adsb.lol.
- Data states: live_feed, cached_last_known, fallback_provider, stale_gap.
- data.js layers remain a dated snapshot; bases, chokepoints and oil/gas are static reference.
- Chokepoint traffic: IMF PortWatch (weekly publication), shown in the Vessels tab and chokepoint popups.
- The globe rotates slowly; it pauses during drag/zoom, while a popup is open and above zoom 4. Button at the bottom toggles it.
- Still static: US bases, chokepoint descriptions/status, oil and gas sites, Nigeria zone cards, analyst scores, tolls, escalation score. No live vessel positions (needs a paid or keyed AIS provider).

## Single-globe HUD (23 Dec 2026)

One map view plus Data Intel. Every topic is a toggle in the Layers drawer and draws on the globe.
This replaces the earlier tab notes above (aircraft, satellite imagery, vessels, Nigeria and US bases tabs, rotation button, right sidebar).

- Start: `node server/index.js` (Node 22.5+ for node:sqlite), open http://127.0.0.1:8787
- Tests: `node server/tests/run_tests.js`
- New server modules: space.js (satellite groups), layers.js (globe layers), bases.js (military bases), gnss.js, analysis.js + analysis_config.json, scout.js + scout_schema.json + scout_config.json.
- New browser files: space_hud.js, layers_hud.js, analysis_hud.js, news.js, topbar.js, layers.css.
- live_radar.js and sat_view.js are kept in the folder but no longer loaded by index.html.
- Scouting intake: POST /api/scout/deltas with Content-Type application/json, or drop files in runtime_data/scout_inbox/. Set SCOUT_TOKEN before accepting requests from anywhere but this machine. The server listens on 127.0.0.1 only.
- Licences: submarine cable data is CC BY-NC-SA (non-commercial); OpenStreetMap data is ODbL.

## Double-click mode (23 Dec 2026)

Double-click `index.html` and the dashboard loads without starting the server.

- `file_mode.js` only acts when the page is opened as a file (file://). It answers the page's /api/... requests inside the browser. Under http://127.0.0.1:8787 it does nothing, and the server works as before.
- Saved copies are in `runtime_data/offline/`: the `.js` files are what the page loads (browsers block fetch of local files, but allow `<script>`), and the `.json` files are the same data. Saved copies are badged CACHED with their saved time.
- Where a public source allows browser requests, the page refreshes it live and badges it LIVE: USGS earthquakes, NASA EONET, GDACS, Digitraffic AIS ships, IMF PortWatch chokepoints, UNHCR flows, IODA internet, Launch Library spaceports, Overpass nuclear/minerals/data centres, CelesTrak satellite elements and GPS almanac, and DW news.
- Saved copies only (no browser access to the source): military aircraft (adsb.lol), military bases, undersea cables, GPSJam interference, and the other news outlets.
- To refresh the saved copies: run `node server/index.js`, save the API responses listed in `runtime_data/offline/*.json` again, then run `node tools_make_offline.js`.

## Place search (polish update)
A small search box sits at the top centre of the map (below the top bar). Type a country, city, capital, region/state/province, or a site already on the map (conflict place, military base, nuclear plant), pick a suggestion (arrow keys + Enter, or click) and the map flies there. Countries and regions are fitted to their bounds; other places get a small label pin.
It uses the bundled list `runtime_data/polish/search_index.js` (Natural Earth countries, admin-1 regions and populated places, plus the dashboard's bases, nuclear sites and conflict places), so it works with no internet, both when `index.html` is opened directly and through `node server/index.js`.

## Satellite beams and ground footprints
Military/recon beams and ground footprints (and the grey Starlink ones) are drawn steady: fainter beams, small faint footprint rings with a thin outline, and dimmer trails. Nothing pulses or blinks. Satellite tracking, icons, hover and click cards are unchanged.

## Live trending + Scout (30 Dec 2026)

- **X NEWS · LIVE TRENDING** no longer shows the saved 22 Dec X snapshot (that file is
  no longer loaded, and the LIVE NEWS panel has no saved-copy fallback). It clusters the
  live 13-outlet news wire into the stories most outlets are carrying now, ranked by
  outlet count and recency, refreshing every 60 seconds; new clusters pop in marked NEW.
  Labels stay honest: LIVE only when the wire is fresh, otherwise CACHED/OFFLINE.
- **SCOUT · LIVE SIGNALS** replaces the duplicate World News panel under the Signal
  Chain and closes the empty SCOUT gap: live place signals (reporting cadence, media
  amplification, sentiment shifts) computed from the current wire. The scheduler now
  also writes them to KV as the `scout` copy on the same 15-minute schedule, served by
  `_worker.js` at `/runtime_data/offline/scout.js`.
- **Signal Chain** dedupes identical headlines across outlets into one row (other
  outlets named as "also …"), newest first, new signals marked NEW, refreshing every
  90 seconds. The GDELT Live Wire drops anything already shown in the Signal Chain, so
  one story appears once on screen.

## GitHub Pages hosting (30 Dec 2026)

GitHub is where this code is stored and served from (`.github/workflows/pages.yml`
deploys `main` to GitHub Pages on every push). No Cloudflare deploy.

Static hosting has no server, KV or scheduler, so `file_mode.js` answers the
news requests in the browser from outlets verified to allow browser requests
(CORS `*`) and to carry today's headlines: DW World, ABC News International,
NYT World, CNA World, Dawn, Vanguard Nigeria and Daily Trust. X NEWS, Signal
Chain and Scout all derive from that live wire, refreshing every 60–90 seconds
with the updated date/time shown. Outlets without browser access (BBC,
Al Jazeera, Guardian, France 24, UN, CBS, Google News) are never simulated:
they only appear from a server/scheduler copy, labelled CACHED with its date,
and headlines older than 72 h are dropped rather than shown as current.
