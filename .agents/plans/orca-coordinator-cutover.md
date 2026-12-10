# Move managed delivery from Herdr to Orca with one coordinator

## Goal

The person talks to one coordinator chat in Orca. It explores, writes the
plan, starts the implementer and reviewers as Orca workers, and reports back.
The separate planner and orchestrator roles go away. AX stops managing Herdr
configuration. The installed Herdr app is left alone.

## What you asked for

### 1. One coordinator

- Replace the planner and orchestrator prompts with `coordinator.md`. After
  exploring read-only, give findings, options, and a recommendation, then ask
  once: "Fast or Standard?" The user chooses. Later questions and follow-ups
  do not change that choice for the delivery.
- The coordinator keeps the two-list format and never implements. Standard
  writes `.agents/plans/<slug>.md`, starts plan review with implementation,
  and gets two local code reviews at the same head and base. Fast uses the
  same implementer with a short inline brief, skips the plan file and plan
  review, and gets one local code review on `opus:medium`.
- In either mode the implementer publishes Ready and requests configured
  hosted review on each pushed head. The coordinator passes publication facts
  in the brief, starts local code reviews after the first pushed-head report,
  and follows each pushed head automatically with `wait`, up to 45 minutes
  from that head's first wait. Report pending checks at the deadline. Send
  grouped repairs to the same implementer and follow the last allowed repair
  push to its result or deadline before reporting and stopping.
  Authority comes only from the user's explicit words.
- Keep `implementer.md` and `reviewer.md`; remove the separate Fast worker
  prompt and role. The implementer follows either a plan or a brief.

### 2. Orca is the transport

- Start workers with `orca orchestration worker-start --environment local
  --worktree current --agent pi`, passing the role's model and effort from
  `hooks/pi/routes/roles.json`. Read the role prompt and put its content and
  the brief in a temporary spec file outside the repo; pass `--spec-file`.
- Send repairs with `orca orchestration send --to dispatch:<id>`; Orca can
  reopen a closed worker for the follow-up.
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
- `roles.json` keeps `coordinator`, `implementer`, and `reviewer` and their
  routes. Drop `planner`, `orchestrator`, and `worker`. Keep route helpers
  in `scripts/ax/`, not the synced hooks. The live eval uses its normal
  environment without a launcher billing filter.
- Both Pi profiles load `pi-web-search@1.7.0` from Pi settings. AX writes
  `openai-codex/gpt-6.1-terra` as a default to Pi's `web-search.json` only
  if missing; no launcher or new extension is needed.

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
- On top-level AX sync, retire only the earlier AX entries: the three global
  shortcuts (`cmd-k cmd-p`, `cmd-k cmd-s`, and `cmd-n`) in
  `~/.config/herdr-app/keys.json`, `programs.pi.run` in that directory's
  `programs.json`, AX-generated `ax-*.md` templates in
  `~/.config/herdr-core/templates` (keep and report other templates), and the
  two projects mod folders and
  `layouts/projects.json` under `~/.config/herdr-app`. Remove JSON entries
  only if they still equal the values AX wrote at
  `4b169754ecb512bff5ec57d9413b07327860c8f6`. Report and preserve
  user-changed values.
- Leave all other files, the installed app, and `hc` alone. Keep the Brewfile
  cask and the `bin/bootstrap` `hc` install.

### 5. Keep the two safety guards under Orca (approved extra)

- Load the force-push guard and the delete-outside-worktree guard in every Pi
  session, including ones Orca starts without the AX launcher. Reuse the
  existing `hooks/block-agent-force-push.ts` and
  `hooks/block-delete-outside-cwd.ts` logic; do not rewrite it.
- Proof: in a Pi session started with isolated HOME and no launcher, a
  force-push command and a delete outside the worktree are both refused.

## What done means

- `rg -i 'herdr|HC_TERMINAL_ID' hooks rules skills instructions scripts
  ax.config.json` finds only retirement code and configuration.
- `vp run charter:validate`, `vp run skills:validate` and the unit and
  integration tests pass through the native commit hooks.
- `vp run ax sync` and `vp run ax validate` pass against isolated HOME and
  runtime roots seeded with legacy AX files. Retired targets are removed
  while a user-changed JSON value and unrelated files survive.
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
- The launcher's copy-message extension is not loaded for Orca sessions.
  Independently configured tools are unaffected.
- `delivery.ts cleanup` is removed; Orca's workspace removal replaces it and
  still needs the user's explicit word.

## Extra, needs your yes

No extras. The guard item was approved and is section 5.
