# HANDOFF — OSINT HUD history

Chronological history/evidence only. **Not** current rules — those live
in [`AGENTS.md`](AGENTS.md) and its domain documents. Newest first.
Add a dated entry in the same PR as every merged change.

## 2027-01-02 — Repo arrangement docs added
- Added AGENTS.md, AI_AGENTS.md, CONTRIBUTING.md, SECURITY.md,
  MODULES.md, TASKS.md, HANDOVER.md, HANDOFF.md, CHANGELOG.md,
  docs/ARCHITECTURE.md, docs/DEPLOYMENT.md, docs/DATA-SOURCES.md,
  docs/templates/, docs/modules/README.md — mirroring the Companion
  repo arrangement so contributors/agents can inspect and hand off.
- Docs only. No code, UI, or behaviour change.

## 2027-01-02 — Dashboard arranging revoked and reverted
- Owner revoked the same-day arranging (one-feed tabs, satellites off,
  erased counters/ticker/archive). Reverted `0f6fd62`; previous
  dashboard, layers, and satellite view restored whole. Live news kept.

## 2027-01-02 — HUD made live; Cloudflare Git-connected
- Removed Dec 11 snapshot panels/signals/ticker; analyst scores and
  headlines derive live from the verified wire (60s refresh).
- Bases/cables/economic layers gained live sources (OSM / World Bank);
  cache-busting `?v=` added to local CSS/JS.
- Cloudflare Pages project `project-osint` recreated as Git-connected
  to `1xbuxx/GEOPOLITICS-ANALYTICS` `main` (was Direct Upload, stale);
  https://project-osint.pages.dev serves the live build and future
  pushes auto-deploy. GitHub Pages serves the same `main`.
- koala73/worldmonitor cloned locally as reference only (AGPL-3.0);
  no code, text, assets, or branding copied.

## 2026-12-30 — Live trending, Scout, GitHub Pages
- X NEWS clusters the live 13-outlet wire (60s); SCOUT live signals
  from the wire; Signal Chain dedupes headlines (90s); GDELT Live Wire
  drops stories already shown. GitHub Pages hosting via Actions.

## 2026-12-23 — Single-globe HUD; double-click mode
- One map view plus Data Intel; every topic a Layers toggle.
  `file_mode.js` answers `/api/*` in-browser for static/file use;
  saved copies badged CACHED, CORS-open sources refresh LIVE.
