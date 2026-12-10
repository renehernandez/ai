# Move managed delivery from Herdr to Orca with one coordinator

## Goal

The person talks to one coordinator chat in Orca. It explores, writes the
plan, starts the implementer and reviewers as Orca workers, and reports back.
The separate planner and orchestrator roles go away. AX stops managing Herdr
configuration. The installed Herdr app is left alone.

## What you asked for

### 1. One coordinator

- Replace `hooks/pi/prompts/planner.md` and `orchestrator.md` with one
  `coordinator.md`. It keeps the current behavior of both: read-only first
  reply with findings, options and a recommended shape; Standard by default,
  Fast only when the user chooses it; the two-list reply format; plan file at
  `.agents/plans/<slug>.md`; publish Ready with two local reviews at the same
  head and base; one repair batch to the same implementer; stop after two
  repair pushes or 45 minutes of hosted waiting; authority only from the
  user's explicit words.
- The coordinator never implements. It writes only the plan file.
- `implementer.md`, `reviewer.md` and `worker.md` keep their content. Replace
  Herdr and `delivery.ts start`/`follow-up` wording with Orca wording.

### 2. Orca is the transport

- Start workers with `orca orchestration worker-start --environment local
  --worktree current --agent pi`, passing the role's model and effort from
  `hooks/pi/routes/roles.json` and the role prompt plus brief as the spec.
- Send repair batches with `orca orchestration send --to dispatch:<id>`.
- No polling. After starting workers the coordinator ends its turn and Orca
  wakes it. Remove the 15-second slice rule and the quiet-recheck rule.
- A lost start is replayed only with the ID Orca returns; never started fresh.
- One writer per worktree stays: no second implementer until Orca shows the
  first has settled or exited. Unknown liveness means stop and tell the user.
- The hosted CI and review wait (`delivery-wait.ts` and the `wait` command)
  stays. It does not depend on Herdr.
- Workspace naming uses `orca worktree set --display-name`, replacing the
  "Herdr space name" section in `rules/session-startup.md`.

### 3. Role limits become prompt text

- Remove the launcher-enforced tool lists, model lock and handshake for
  planner, orchestrator, implementer, reviewer and worker. The prompts state
  the limits: reviewer is read-only, implementer does not start or message
  other agents, coordinator does not edit code.
- `roles.json` keeps `coordinator`, `implementer`, `worker`, `reviewer` and
  their routes. Drop `planner`, `orchestrator`.

### 4. Remove the Herdr configuration AX manages

- `ax.config.json`: remove `herdrApp`, `herdrKeys`, `herdrPrograms`,
  `herdrTemplates`; add `herdr-new-space` to `retiredSkills`.
- Delete from the repo: `herdr-app/`, `skills/herdr-new-space/`,
  `scripts/ax/herdr-templates.ts`, and in `hooks/pi/`: `herdr-terminal.ts`,
  `space-name.ts`, `new-space.ts`, `new-space-policy.ts`, `side.ts`,
  `delivery-session.ts`, `delivery-cleanup.ts`, and the parts of `launch.ts`,
  `enforcement.ts`, `policy.ts` and `delivery.ts` that only serve them.
- Delete or update their tests and evals.
- Update `hooks/README.md`, `docs/ax.md`, `rules/session-startup.md`,
  `rules/project-local.md` and `instructions/AGENTS.md` where they name Herdr,
  the planner, the orchestrator or `delivery.ts cleanup`.
- Not touched: the installed Herdr app, `hc`, and files already in
  `~/.config/herdr-app` and `~/.config/herdr-core`. AX stops writing them and
  does not delete them. The `Brewfile` cask and the `bin/bootstrap` `hc`
  install stay, so the app remains installed.

### 5. Keep the two safety guards under Orca (approved extra)

- Load the force-push guard and the delete-outside-worktree guard in every Pi
  session, including ones Orca starts without the AX launcher. Reuse the
  existing `hooks/block-agent-force-push.ts` and
  `hooks/block-delete-outside-cwd.ts` logic; do not rewrite it.
- Proof: in a Pi session started with isolated HOME and no launcher, a
  force-push command and a delete outside the worktree are both refused.

## What done means

- `rg -i 'herdr|HC_TERMINAL_ID' hooks rules skills instructions scripts
  ax.config.json` returns only the `retiredSkills` entries.
- `vp run charter:validate`, `vp run skills:validate` and the unit and
  integration tests pass through the native commit hooks.
- `vp run ax sync` and `vp run ax validate` pass against isolated HOME and
  runtime roots, and the synced tree has no managed Herdr target.
- `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts` is run
  once against the new coordinator prompt and its result is reported.
- One real Standard delivery of a trivial change is driven from an Orca
  coordinator chat: implementer and plan reviewer start as workers, a repair
  message reaches the implementer, and the coordinator is woken without
  polling.

## Cuts

- `/side` is removed with `side.ts`; it opens a Herdr tab and has no Orca
  replacement in this change.
- `/new-space` is removed; Orca's own new-workspace flow replaces it.
- The launcher's `web_search` and copy-message extensions are not loaded for
  Orca sessions. Independently configured tools are unaffected.
- `delivery.ts cleanup` is removed; Orca's workspace removal replaces it and
  still needs the user's explicit word.

## Extra, needs your yes

No extras. The guard item was approved and is section 5.
