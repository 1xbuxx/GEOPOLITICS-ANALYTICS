# Security — OSINT HUD

Permanent rules: [`AGENTS.md`](AGENTS.md). This file records what is
implemented, what is unverified, and what is planned. Do not claim a
guarantee this file does not support.

## Implemented in repo
- API keys/tokens live only in server-side `.env` (names in
  `.env.example`); never returned by `/api/env-status`, never served
  statically, never in frontend code, docs, tests, chat, or logs.
- The local server listens on 127.0.0.1 only. Scout intake
  (`POST /api/scout/deltas`) requires `SCOUT_TOKEN` before accepting
  requests from anywhere but this machine.
- Unauthenticated providers stay labelled `awaiting_auth` or
  `metadata_only` until a real connection test succeeds.
- Satellite STAC scenes show acquisition/processing dates, resolution,
  and cloud cover — never labelled live video.
- Fetched news/provider content is untrusted data: escaped before DOM
  insertion, never treated as instructions.
- Restrict the public Mapbox token in `config.js` by URL referrer in
  the Mapbox dashboard before publishing changes to it.

## Licences that bind this repo
- Repository code: MIT (see `LICENSE`) — but bundled third-party data
  keeps its own licence:
  - Submarine cable data: CC BY-NC-SA (**non-commercial**).
  - OpenStreetMap data: ODbL (attribution + share-alike for derived DBs).
  - satellite.js (`vendor/`): MIT.
- Reference projects are ideas-only. koala73/worldmonitor is AGPL-3.0
  with a trademark policy: never copy its code, text, assets, or
  branding into this repo.
- Provider terms are tracked per source in
  [`docs/DATA-SOURCES.md`](docs/DATA-SOURCES.md); commercial-use flags
  must stay accurate.

## Rules
- Never share the owner's GitHub/Cloudflare/personal-AI login or any
  production key. Each contributor uses their own account.
- Least privilege: access only what the assigned task needs.
- No paid subscription or provider is activated without explicit owner
  approval.
- On contributor exit: remove GitHub/Cloudflare access the same day;
  rotate any secret they could have seen.
- Report a suspected leak to the owner immediately; never paste secret
  values anywhere.

## Known limitations (honest list)
- Static hosting (GitHub/Cloudflare Pages) has no server: keyed
  providers cannot run there; those layers serve badged saved copies.
- No branch protection is assumed; process control is branch → PR →
  owner merge. Do not change repository visibility to obtain features
  without owner approval.
- Live-layer freshness depends on third-party CORS/API availability;
  states must degrade honestly (LIVE → CACHED → OFFLINE), never fake.
