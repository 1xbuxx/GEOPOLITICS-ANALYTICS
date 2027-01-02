# Handover procedure — OSINT HUD

Permanent rules: [`AGENTS.md`](AGENTS.md). Nobody's work may live only
on a laptop or in a private chat.

## Leaving work
1. Push your branch and open/update the PR to `main`.
2. Complete the template below in the PR description (or
   `docs/templates/HANDOVER-TEMPLATE.md`).
3. Add a dated `HANDOFF.md` entry and a `CHANGELOG.md` line in the PR.
4. State plainly what is **not** done, cached, stubbed, or unverified.

## Taking over
1. Read `AGENTS.md`, the task, `MODULES.md`, and the latest `HANDOFF.md`
   entries (history only).
2. Synchronise with `origin/main`; preserve any dirty work you find.
3. Reproduce the current state: run the HUD, run
   `node server/tests/run_tests.js`, check the live link's newest
   headline timestamp before changing anything.

## Template
- Task ID / objective:
- Branch / PR:
- Files changed (and modules touched):
- Tests run + exact results:
- Live verification (URL, served build/`?v=`, newest headline time):
- Phone + PC check:
- Known bugs / cached or stubbed parts:
- Risks / licences / costs introduced:
- Next actions:
- Explicitly NOT done or NOT verified:
