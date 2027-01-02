# Contributing to the OSINT HUD

Permanent rules: [`AGENTS.md`](AGENTS.md) — read it first; it governs if
anything here conflicts. This file is human onboarding and workflow.

Ownership: the HUD is the owner's project (MIDE). The founder retains
final authority over accounts, money, merge, and deployment, and grants
access only to what each assigned task needs. The team is hybrid:
employees, contractors, and AI agents. Working on a module gives no
contributor ownership. No legal agreement should be described as
executed until it actually has been.

## Before work
1. Read [`AGENTS.md`](AGENTS.md), [`README.md`](README.md),
   [`MODULES.md`](MODULES.md), [`SECURITY.md`](SECURITY.md).
   `HANDOFF.md` is history only, not current rules.
2. Get an assigned task ([`TASKS.md`](TASKS.md),
   [`docs/templates/TASK-ASSIGNMENT.md`](docs/templates/TASK-ASSIGNMENT.md))
   with scope, module, and branch name.
3. Work only in authorised files. Ask before touching coordinated
   files (see MODULES.md).
4. External contributors: NDA/IP arrangements before access.

## Workflow
1. Clone with your own GitHub account. Never share/receive the owner's
   login. Synchronise with `origin/main` before starting; preserve any
   pre-existing dirty work.
2. Branch from `main`: `feature/<task-id>-<short>`,
   `fix/<task-id>-<short>`, `docs/<task-id>-<short>`.
3. Change only the authorised scope. No secrets, no paid services
   without owner approval.
4. Run `node server/tests/run_tests.js` plus any named tests; report
   exact results. Never claim a pass without fresh evidence.
5. Open a Pull Request to `main`: task ID, files changed, tests,
   screenshots for UI, risks, handover link.
6. Owner approves. No self-merge. Deployment only with owner approval,
   following [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md), and verified on
   the live link (served build + newest headline timestamp).
7. Update `HANDOFF.md` + `CHANGELOG.md` in the same PR; complete
   [`HANDOVER.md`](HANDOVER.md).

## Roles (least privilege)
- Owner (founder, MIDE): accounts, money, merge/deploy approval.
- Manager/reviewer: task assignment, PR review, no secrets by default.
- Developer: repo branch/PR only, own GitHub account.
- Contractor: one module, time-boxed, NDA/IP before access.
- Designer: docs/assets only; no backend credentials.
- AI agent: one task scope; replaceable worker (rules: AGENTS.md).
- On exit: access removed the same day; rotate any secret the
  contributor could have seen (SECURITY.md).

## Documentation maintenance
Docs change in the same PR as the behaviour change. One rule, one home:
update the owning file and link from elsewhere. Stale doc = bug.
