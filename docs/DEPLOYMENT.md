# Deployment — OSINT HUD

Permanent rules: [`../AGENTS.md`](../AGENTS.md). Deployment needs owner
approval. A push is not proof of deployment — verify the live link.

## Live sites (both serve `main`)
- Cloudflare Pages: https://project-osint.pages.dev — project
  `project-osint`, Git-connected to `1xbuxx/GEOPOLITICS-ANALYTICS`,
  production branch `main`, automatic production deployments, no build
  command, output directory `.` (repo root). Connected 2027-01-02;
  before that it was a stale Direct Upload copy.
- GitHub Pages: https://1xbuxx.github.io/GEOPOLITICS-ANALYTICS/ —
  `.github/workflows/pages.yml` deploys `main` on push.

Static hosting has no server/KV/scheduler: `file_mode.js` answers
`/api/*` in the browser (LIVE where CORS allows, badged CACHED saved
copies otherwise). The local Node backend is for development and
keyed providers; it is not the public host.

## Release checklist
1. Branch → PR → owner merge to `main` (CONTRIBUTING.md).
2. Frontend changes bump the `?v=` cache-bust version in `index.html`.
3. Tests: `node server/tests/run_tests.js`, exact results in the PR.
4. After merge, verify **both** live links serve the new build
   (cache-bust version present) and the newest headline timestamp is
   fresh — nothing dated days old presented as live.
5. Owner hard-refresh phone/PC check is acceptance.
6. Rollback = revert the merge commit on `main` and re-verify both
   links; never hand-edit a deployed copy.

## Do not
- Do not deploy by direct upload to Cloudflare (breaks the Git link).
- Do not point previews at production keys/data.
- Do not add paid hosting/services without owner approval.
