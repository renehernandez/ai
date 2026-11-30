# Opus-only orchestrator and stale template pruning

## Objective

Make Opus 5.5 the only orchestrator that every profile offers, and have AX
remove a herdr-core template that it no longer generates. Today the route
tables list a second orchestrator route, Astra, so AX generates an
`ax-orchestrator-gpt-6-astra` template. When a route goes away, AX leaves its
template behind and `hc templates` still lists it.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`, published as a draft. The personal profile
requires no hosted CI or hosted reviewer. Merge needs separate user authority.

User decisions (this session):

- Opus is always the orchestrator, on both profiles.
- AX prunes the `ax-*.md` templates it no longer generates, rather than
  leaving them for manual deletion.

Out of scope: the consult planners (`ax-planner-astra`, `ax-planner-fable`),
worker and reviewer routes, and adding templates for workflow roles, which
the runner launches without templates.

## Behavior

Routes:

- `orchestrator.routes` in `hooks/pi/routes/personal.json` and `work.json`
  lists only `claude-bridge/claude-opus-5-5:medium`.
- AX generates one orchestrator template, `ax-orchestrator`.
- The launcher keeps accepting several orchestrator routes, so a profile
  could offer a choice again. The `planner` alias resolves to Opus.

Template pruning:

- `herdrTemplates` owns every `ax-*.md` file in
  `~/.config/herdr-core/templates`, as documented today. Any such file that
  the selected profile's table does not generate is stale.
- `configs status` and `validate` report a stale template as `content`
  drift with reason `stale`.
- Sync deletes it in the same transaction as the other config changes, after
  confirming that its contents have not changed since the run read them.
  A stale path that is a symlink or not a regular file stops sync with the
  existing unsafe-target error.
- Templates whose names do not start with `ax-` are never touched.

## Reuse and deviation

Precedent: [profile-scoped-pi-config](profile-scoped-pi-config.md) (template
generation from the selected table) and
[managed-tool-configs](managed-tool-configs.md) (config targets and safety).

- `scripts/ax/config-sync.ts` stays the owner of template targets, drift and
  safety. It gains stale-template detection and a delete operation.
- `scripts/ax/transaction-engine.ts` already supports `delete` operations
  with an expected previous hash; runtime removal uses them. No new
  transaction machinery.
- `scripts/ax/herdr-templates.ts` and `hooks/pi/launch.ts` are unchanged.

## Acceptance and proof

First visible proof: under an isolated HOME, sync with a leftover
`ax-orchestrator-gpt-6-astra.md` and an unowned `reviewer.md` deletes the
former, keeps the latter, and leaves `hc`'s template folder with exactly
`ax-orchestrator`, `ax-planner-astra` and `ax-planner-fable`.

- Unit tests: templates come from a one-route orchestrator; a stale `ax-*.md`
  is reported by status and deleted by sync; an unowned template survives; a
  stale template changed between read and apply fails without deletion; a
  symlinked stale template is refused. Launcher route-choice tests use a
  fixture table with two routes.
- Docs: `docs/ax.md` and the `herdr-orchestration` workflow reference drop
  the Astra orchestrator and describe pruning.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After authorized merge: fast-forward the clean `main` worktree, then live
  `pnpm ax sync` and `pnpm ax validate`, and confirm `hc templates` no longer
  lists the Astra orchestrator.

## Delivery boundary and risk

About 10 files and under 300 changed lines, within the repository target.

Risks:

- Deleting a person's own `ax-*.md` template. The prefix is already AX-owned
  in the docs; the docs restate it.
- Deleting a template a person edited after the run read it. Covered by the
  expected-hash check.

Rollback: revert through a normal PR and rerun sync from `main`.
