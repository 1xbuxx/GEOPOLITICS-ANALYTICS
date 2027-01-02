# Data sources — OSINT HUD

Permanent rules: [`../AGENTS.md`](../AGENTS.md) (live honesty,
provenance). Security/licences: [`../SECURITY.md`](../SECURITY.md).
Keep this file updated in the same PR as any provider change.

## Honesty labels
- **LIVE** — fetched fresh from the provider in this session.
- **CACHED** — saved copy (`runtime_data/offline/`), shown with saved
  time. Never relabel as live.
- **OFFLINE / stale_gap** — source unreachable; say so.
- **Archived metadata** — satellite STAC scenes with acquisition date;
  never live video.
- `awaiting_auth` / `metadata_only` — provider needs a key or only
  metadata is available; never presented as connected.

## Sources in use (summary; README + server/seed.js are detailed)
- News wire: verified outlets only (browser-live CORS outlets on
  static hosting, e.g. DW, ABC News International; fuller wire via
  backend/scheduler). Dedupe across outlets; one story once.
- GDELT Live Wire; Scout signals computed from the current wire.
- Earthquakes: USGS. Natural events: NASA EONET, GDACS.
- Satellites: CelesTrak GP orbital elements (fallback SatNOGS),
  positions computed in-browser (SGP4); STAC search via Copernicus
  CDSE Sentinel-2 and USGS LandsatLook (archived scenes).
- Chokepoints: IMF PortWatch. Displacement: UNHCR. Internet: IODA.
- Ships: Digitraffic AIS (observed; no global live AIS without a
  keyed/paid provider — say so). Military aircraft: adsb.lol
  (saved copy on static hosting; browsers blocked).
- Bases/cables/economic: OpenStreetMap / World Bank live where CORS
  allows; cable data CC BY-NC-SA (non-commercial), OSM ODbL.
- Economic/health: World Bank v2, IMF DataMapper, UN Comtrade preview,
  WHO GHO. Weather: Open-Meteo.
- Keyed free-tier stubs (honestly labelled until tested): NASA FIRMS,
  ACLED, UCDP GED, FRED, EIA, Global Fishing Watch.

## Adding a source
Record here: provider, endpoint, auth (none/key), licence + commercial
flag, refresh cadence, CORS/static-hosting behaviour, fallback state.
No paid source without owner approval. No source that requires
bypassing access controls, paywalls, or terms.
