# Tasks — OSINT HUD

Permanent rules: [`AGENTS.md`](AGENTS.md). Every piece of work gets a
task before code changes. Template:
[`docs/templates/TASK-ASSIGNMENT.md`](docs/templates/TASK-ASSIGNMENT.md).

## Task fields (all required)
- ID (e.g. `HUD-001`), owner/assignee, objective in plain words.
- Authorised files/modules and forbidden files.
- Tests to run and the owner-visible acceptance check (live link,
  phone + PC, newest headline fresh).
- Deployment: whether owner approval to deploy is included or separate.

## Statuses
`proposed` → `approved` → `in-progress` → `in-review` (PR open) →
`merged` → `deployed-verified` → `owner-accepted`. A task the owner
parked ("not yet") is `parked` and stays parked until reopened.
Revoked work is `revoked` and must not be revived without new approval.

## Current known state (2027-01-02)
- Live news + live layers deployed; static Dec snapshot panels removed.
- Dashboard arranging implemented then **revoked and reverted** by the
  owner the same day; previous dashboard/layers/satellite restored,
  live news kept. Do not redo the arranging.
- Cloudflare Pages `project-osint` is Git-connected to `main`;
  GitHub Pages also serves `main`. See `docs/DEPLOYMENT.md`.
- Repo arrangement docs (this set) added so any contributor or agent
  can inspect and hand off without private context.
