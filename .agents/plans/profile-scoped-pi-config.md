# Profile-scoped Pi configuration and role routes

## Objective

Let each AX profile decide how Pi connects to its models. The `personal`
profile keeps today's Claude subscription bridge and ChatGPT routes. The
`work` profile reaches Claude through Cloudflare AI Gateway's Bedrock route,
which the user configures on the work workstation. Roles and labels stay the
same in every profile; only each role's provider and model may differ.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`, published as a draft. The personal profile
requires no hosted CI or hosted reviewer. Merge needs separate user authority.

User decisions (this session):

- Split both Pi settings and the managed role routes by profile.
- AX manages no Pi settings on `work`. The user owns `~/.pi/agent/settings.json`
  and `~/.pi/agent/claude-bridge.json` there.
- Seed the `work` route table as a copy of `personal`. The user commits the
  final gateway and Bedrock connections from the workstation later.
- Credentials stay outside AX, as today.

Out of scope: the final `work` provider and model values; Cloudflare gateway
or Bedrock credentials; removing bridge leaves that an earlier `personal`
sync left on a machine that switches to `work` (AX never deletes unowned
values); per-profile overrides for any other tool config.

## Behavior

Profile configs:

- A profile may declare `configs`, with the same declaration shape as
  `runtime.configs`. Config sync, status and validate apply the global
  declarations plus those of the selected profile.
- A tool declared both globally and by the selected profile is a
  configuration error. There is no leaf-level override.
- `pi` and `piClaudeBridge` move, unchanged, from `runtime.configs` to
  `profiles.personal.configs`. `profiles.work` declares neither.
- `ax sync --profile <name>` applies the requested profile's configs in the
  same run that selects it. Later runs use the persisted selection. Scoped
  `configs` commands use the persisted selection and, like top-level status,
  report `runtime_profile_uninitialized` when no profile is selected.

Role routes:

- Source holds one route table per profile at `hooks/pi/routes/<profile>.json`.
  The single `hooks/pi/routes.json` is removed.
- Hook sync installs the selected profile's table as
  `~/.agents/hooks/pi/routes.json` and does not install the per-profile
  tables. The launcher and the workflow runner keep reading that one installed
  path and are unchanged.
- Herdr templates are generated from the selected profile's table.
- Config validation rejects a profile without a route table. A unit test
  requires every profile table to have the same roles and labels.
- The charter contract guard that covers `hooks/pi/routes.json` today covers
  every profile route table.

## Reuse and deviation

Precedent: [selectable-ax-profile](selectable-ax-profile.md) (persisted
profile selection), [managed-tool-configs](managed-tool-configs.md) (config
targets and leaves), [pi-1-7-five-reviewer-roster](pi-1-7-five-reviewer-roster.md)
(route table ownership).

- `scripts/ax/runtime-sync.ts` stays the owner of profile selection and the
  hooks copy. It gains the install of the selected route table.
- `scripts/ax/config-sync.ts` stays the owner of tool declarations, targets
  and safety checks. It gains the combination of global and selected-profile
  declarations. Targets, the allowlist and safety checks are unchanged.
- `scripts/ax/herdr-templates.ts` keeps generating templates, now from the
  selected profile's table.
- `hooks/pi/launch.ts` and the workflow runner stay unchanged as consumers of
  the installed `routes.json`.
- New: profile-level `configs` and per-profile route tables. Blocks cannot
  carry them, because blocks only add assets, and a profile must be able to
  leave a target unmanaged.

## Acceptance and proof

First visible proof: under isolated HOME and runtime roots, `ax sync
--profile personal` writes today's Pi settings and installs the personal
route table. `ax sync --profile work` leaves a hand-edited `settings.json`
untouched, reports no Pi config drift, and installs the work table at
`~/.agents/hooks/pi/routes.json`.

- Unit tests: the global and profile declarations combine for the selected
  profile; a duplicate tool fails; a requested profile's configs apply on the
  selecting run; a missing profile route table fails validation; every profile
  table has the same roles and labels; templates come from the selected table;
  existing route, pin and bridge assertions read from `profiles.personal`.
- Integration test: sync for each profile installs exactly one `routes.json`
  with that profile's content.
- Docs: `docs/ax.md`, the `ax-cli` skill and the `herdr-orchestration`
  workflow reference describe profile configs and per-profile routes. Every
  tracked statement naming `hooks/pi/routes.json` as the source is updated.
  Run `writing-skills` on the changed skills.
- Native hooks (lint, format, typecheck, unit and integration suites) and
  skill and charter validation.
- After authorized merge: fast-forward the clean `main` worktree, then live
  `pnpm ax sync` and `pnpm ax validate`.

## Delivery boundary and risk

About 24 files and under 800 changed lines, above the 15-file target. Most
of the excess is path updates in tests that read the renamed route table.
Splitting profile configs from profile routes would change `ax.config.json`,
`docs/ax.md` and the `ax-cli` skill twice, and neither half alone lets `work`
connect differently. Above 30 files or 3,000 lines, return to Plan.

Risks:

- A sync applying the persisted profile's configs while it switches to
  another profile. Covered by the selecting-run test.
- A stale `routes.json` left in source or installed beside the per-profile
  tables. Covered by the integration test.

Rollback: revert through a normal PR and rerun sync from `main`.
