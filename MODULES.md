# Modules — OSINT HUD

Permanent rules: [`AGENTS.md`](AGENTS.md). This file maps boundaries so
a contributor (human or AI) can own one area without breaking another.

## Module map

| Area | Files | Notes |
|---|---|---|
| Globe core | `index.html`, `app.js`, `styles.css`, `config.js`, `data.js` | Mapbox globe, layer persistence, popups, clocks. Coordinated. |
| News wire | `news.js`, `news_side.js/.css`, `x_briefing.js/.css`, `live_snapshot.js`, `hud_live.js/.css` | Signal Chain, Live Wire, Scout, X trending. Verified outlets, dedupe, honest LIVE/CACHED labels. |
| Layers | `layers_hud.js`, `layers.css`, `alliances.js/.css`, `alliances_extra.js/.css` | Layer toggles drawn on the one globe. |
| Satellites/space | `space_hud.js`, `sat_view.js`, `live_radar.js` | Orbital elements (CelesTrak), SGP4 in browser. `sat_view.js`/`live_radar.js` kept but not loaded — do not delete or revive without owner approval. |
| Analysis | `analysis_hud.js`, `server/analysis.js` + config | Analysis lenses/results. |
| Top bar / phone | `topbar.js`, `phone_layout.js/.css`, `polish.js/.css`, `zoom_fix.js/.css`, `fallback_map.js`, `fallback_world.js` | Chrome, mobile sheet, place search. Coordinated (layout regressions hit every panel). |
| Data Intel (GDI) | `gdi.js`, `gdi.css` | API directory, discovery, satellite STAC, maritime, conflict, economic, environment, pipeline, quality/AI, connections. |
| Static hosting shim | `file_mode.js`, `runtime_data/offline/`, `tools_make_offline.js` | Answers `/api/*` in-browser on Pages/file://; saved copies badged CACHED. Coordinated. |
| Local backend | `server/` (`index.js`, `db.js`, `seed.js`, `connectors.js`, `discovery.js`, `intelligence.js`, `orbits.js`, `layers.js`, `bases.js`, `gnss.js`, `scout.js`, tests) | Node + SQLite; secrets in `.env` only. |
| Scheduler/worker | `scheduler/`, `_worker.js`, `_routes.json` | Periodic refresh (e.g. Scout copy to KV every 15 min). |

## Coordinated files (owner approval before edit)
`index.html`, `app.js`, `styles.css`, `file_mode.js`, `topbar.js`,
`phone_layout.js`, `server/index.js`, `_worker.js`. These touch every
panel or the deployment path; a small change can break the whole HUD.

## Boundary rules
- One task, one module where possible. Cross-module changes list every
  touched module in the PR.
- Frontend/backend payload shapes are a contract: change both sides
  together, and keep `file_mode.js` answers in step with `server/`.
- Never remove a layer, panel, or file to "simplify" without owner
  approval. Cancelled/revoked designs stay out (AGENTS.md rule 5).
