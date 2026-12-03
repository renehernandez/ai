# Workflow workers and watchers start hidden in Herdr

## Objective

Right now every worker the orchestrator launches gets its own Herdr pane next
to the orchestrator. The panes pile up as workers finish. The person rarely
looks at workers, so they should be hidden by default and opened only when
the person asks. Workers and the workflow watcher should behave as ordinary
Herdr sub-agents of the orchestrator: listed under its tab, with no pane,
and reachable on demand.

## Root cause (verified)

- `skills/herdr-orchestration/scripts/workflow.ts`:
  - `bindOrchestrator` copies the orchestrator terminal's `herdr.space` and
    `herdr.tab` labels into `state.orchestrator.labels`.
  - `runArgs` spreads `state.orchestrator.labels` into the
    `hc run --label key=value` arguments of every worker.
- `skills/herdr-orchestration/scripts/watch.ts`: `watcherRunArgs` spreads the
  same labels into the watcher's launch whenever
  `state.orchestrator.id === parent`.
- Herdr (`~/.config/herdr-app/AGENTS.md`, "Every terminal is a core terminal"
  and "Sub-agents"): a terminal with `herdr.space`/`herdr.tab` labels is
  adopted into that space and tab with core keep, which gives it a pane. A
  terminal started by `hc run` with a `parent` and without those labels
  belongs to its parent's tab with no pane. The `agents` mod lists it,
  `terminal.peek` opens it, `terminal.keep` gives it a pane, and
  Cmd-click (Ctrl-click off macOS) on its address peeks at it.
- `.agents/plans/herdr-migration.md` recorded the original intent ("so they
  land in the same space"). This change reverses it. That plan is historical
  and stays unchanged.

## Observable behavior

- Workers (plan authors, implementers, repairs, reviewers, consult planners)
  and the watcher launch with `--parent <orchestrator id>` and their `ax.*`
  labels (`ax.workflow`, `ax.role`, plus `ax.generation` for the watcher).
  They carry no `herdr.space` or `herdr.tab` label, so Herdr gives them no
  pane.
- A worker shows up under the orchestrator's tab in the `agents` mod. The
  person can peek at it with `terminal.peek` or a Cmd-click on its address,
  and give it a pane with `terminal.keep`. A worker that already has a pane,
  including one launched before this change, can be hidden with
  `terminal.park`.
- The watcher does not report agent status, so it doesn't appear as an
  agent. Without the labels it isn't shown at all, which is what we want.
- Unchanged: the orchestrator's own terminal and labels, `--outlive-parent`
  and `--no-notify` for workers, `--rm` and die-with-parent for the watcher,
  `hooks/pi/side.ts` (it reads the primary terminal's `herdr.space`), and
  the space-naming rule in `rules/session-startup.md`. Workers still have a
  `parent`, so they still leave the space name alone. Without the label they
  also take the rule's "label missing, skip silently" path. Either way they
  don't rename the space.
- Runner verification is unchanged. `requireTerminal` checks only cwd, argv,
  `reported`, `ax.workflow`, and `ax.role`. The idle-child check compares
  `parent` with `state.orchestrator.id`. `labelledTerminals`, cleanup, and
  watcher liveness filter on `ax.workflow`, `ax.role`, and `ax.generation`.
  A search of `skills/herdr-orchestration/scripts/` finds no other reader of
  `herdr.space`, `herdr.tab`, or `orchestrator.labels`. The implementer
  repeats this search before committing and records the result.

## Design decision: remove `orchestrator.labels`

Remove the field outright. Nothing needs to stay for state compatibility:

- `readState` is a plain `JSON.parse` cast with no schema validation, so a
  state on disk that still has `orchestrator.labels` loads unchanged.
- After the change no launch path reads `state.orchestrator.labels`.
  `runArgs` and `watcherRunArgs` build their label maps only from the fixed
  `ax.*` keys, so a stale value can't leak into a launch. This also covers
  `tick`, which starts watchers without rebinding.
- `bindOrchestrator` writes `state.orchestrator = { id: callerId }`. That
  replaces the whole object, so the next dispatch also drops a stale
  `labels` key from an old state. Ticks don't rebind, so an old state may
  keep the inert key until the next dispatch. Nothing reads it.

Concrete edits:

- `workflow-state.ts`: the `orchestrator` type becomes `{ id: string }`. Its
  comment says workers start as the orchestrator's children, with no pane in
  its tab.
- `workflow.ts`: `bindOrchestrator` keeps its live-terminal inspection, so
  it still refuses a caller that is missing or not live. Its label capture
  is deleted. `runArgs` keeps only the `ax.workflow` and `ax.role` labels.
  The comment above `bindOrchestrator` is updated the same way.
- `watch.ts`: `watcherRunArgs` drops the conditional spread and keeps
  `ax.workflow`, `ax.role=watcher`, and `ax.generation`.

## Reuse and deviation

- Precedents: the existing `--parent` sub-agent model and Herdr's documented
  sub-agent handling. `--rm`, `--no-notify`, and `--outlive-parent` are
  unchanged.
- No new mechanism, no new flag, and no dependency change. This is a deletion
  in the existing launch-argument builders.

## Scope (files)

1. `skills/herdr-orchestration/scripts/workflow.ts`: binding, `runArgs`, and
   comment.
2. `skills/herdr-orchestration/scripts/watch.ts`: `watcherRunArgs`.
3. `skills/herdr-orchestration/scripts/workflow-state.ts`: the
   `orchestrator` type and its comment.
4. `skills/herdr-orchestration/references/workflow.md`: "Hand off to
   implementation" (about line 142). Replace "as a child of the
   orchestrator's terminal in its Herdr space and tab" with "as a child of
   the orchestrator's terminal". Add one sentence saying a worker carries no
   `herdr.*` label, so it has no Herdr pane, and the person can open it on
   demand. This is the managed-workflow contract text loaded into Pi
   sessions.
5. `docs/ax.md` (about line 374): replace "Workers appear as child terminals
   in the orchestrator's Herdr space and tab" with a short user note.
   Workers are hidden sub-agents under the orchestrator's tab. To see one,
   use the `agents` mod, `terminal.peek`, or Cmd-click its address. To give
   it a pane, use `terminal.keep`. To hide a kept one, including workers
   launched before this change, use `terminal.park`.
6. `tests/unit/workflow.test.ts`:
   - The fixture orchestrator `get` (about line 408) keeps its `herdr.space`
     and `herdr.tab` labels. A live orchestrator still has them, and keeping
     them proves they are not copied.
   - The test near lines 750-781 gets a new title: workers start as hidden
     children. It asserts that `bound.orchestrator` deep-equals
     `{ id: orchestrator.terminalId }`. For every `run`, it asserts that
     `--parent` is the orchestrator and the `ax.workflow`/`ax.role` labels
     are present, and that no `--label` value starts with `herdr.`.
   - The watcher test near lines 2732-2742 asserts `ax.role=watcher` and
     `ax.generation=1`, and asserts that no `herdr.*` label is present. The
     comment drops "in its space and tab".
   - New compatibility test. Write a state whose `orchestrator` is
     `{ id: orchestrator.terminalId, labels: { "herdr.space": "stale",
     "herdr.tab": "stale" } }`. Then:
     - Assert that a `tick` starting the watcher, and `runArgs` through a
       dispatch, both emit no `herdr.*` label.
     - Assert that after the dispatch rebinds, `state.orchestrator` equals
       `{ id }`.
     Reuse the existing fixture helpers. Name the test in the file's
     `GREEN pi-workflow:` style.
7. `tests/unit/skill-rule-eval-contract.test.ts`:
   - The binding test near line 747 gets a new title and expects
     `{ id: "t0" }`. `fakeTerminal` keeps its labels, which shows they are
     ignored.
   - The comment at about line 1061 ("Managed workers carry the
     orchestrator's herdr.space label") is corrected. Workers carry no
     `herdr.*` label, and their `parent` is what keeps them from renaming the
     space.
   - If the existing contract-text assertions read the edited `workflow.md`
     sentence, add one assertion that it no longer claims the space and tab.
8. `.agents/plans/herdr-workers-hidden.md`: this plan, committed with the
   implementation.

Checked and unchanged:

- `tests/unit/pi-enforcement.test.ts`: its `orchestrator:` at line 212 is a
  route table, not state labels.
- `tests/unit/pi-side.test.ts`: covers `side.ts`, which is unchanged.
- `rules/session-startup.md`: still correct.
- `instructions/AGENTS.md`, `AGENTS.md`, and other `rules/`: they make no
  claim that workers join the space or tab.
- Historical plans under `.agents/plans/`.

Forecast: 8 files and under 150 changed lines, well inside the 15-file and
1,500-line target.

## Acceptance and proof

Before commit (Execute, through native hooks):

- Unit: the updated and new assertions in `tests/unit/workflow.test.ts` and
  `tests/unit/skill-rule-eval-contract.test.ts` pass, along with the full
  unit suite the pre-commit hook runs. Run focused files with the repository's
  existing `pnpm run` scripts. Never call `node_modules/.bin`.
- Lint, format, and typecheck pass through the native hooks, with no
  `--no-verify`.
- A source search for `herdr.space`, `herdr.tab`, and `orchestrator.labels`
  under `skills/herdr-orchestration/scripts/` returns nothing. The search
  result goes in the implementer report.
- `writing-skills` runs against the changed agent behavior in
  `skills/herdr-orchestration/references/workflow.md` and the runner scripts,
  as the repository requires for shared skill changes. Its outcome goes in
  the implementer report.

Live Herdr proof: none before publication. The user chose unit tests as the
only delivery proof. No live Herdr or `hc` proof is required before Ready
publication, and the live proof gap is accepted by the user. The unit tests
pin the launch arguments and binding state only; they don't prove how Herdr
displays an unlabelled child.

After merge, the user-gated live `pnpm ax sync` (see the delivery boundary)
puts the patched runner live. The user may watch the first post-merge
workflow to see that its workers open no panes. That observation is optional
and isn't a gate on this change.

Follow-up context (non-binding, not planned or built here): the user wants a
separate later plan for an automated core-level proof script. It would run
with isolated `HC_SESSION`, `HOME`, `XDG_CONFIG_HOME`, and `XDG_STATE_HOME`,
launch a labelless worker, and assert through `hc get --json` that it has no
`herdr.*` labels, `keep` is false, and `parent` is correct.

## Delivery boundary and risk

- One atomic change on branch `fond-otter` (clean), Standard delivery, one
  final MR or PR. Finish checks the actual `origin` and resolves the
  provider route from the selected profile: a `work` GitLab Ready MR with
  Nitro, or a `personal` GitHub PR. This plan doesn't choose between them.
- No merge, deployment, cleanup, or live `ax sync` comes from this change.
  After merge, the user-gated follow-up is the AGENTS.md post-merge
  sequence: a clean `main` worktree, `git pull --ff-only origin main`, then
  live `pnpm ax sync` and `pnpm ax validate`, so the live runner picks up the
  change. The user may watch the first post-merge workflow.
- Risks:
  - Orphaned workers (accepted by the user). Workers launch with
    `--outlive-parent`. If the orchestrator terminal closes, a worker without
    `herdr.*` labels may not show in Herdr anywhere. It stays reachable
    through `hc ls`, the runner `status`, and label-based `cleanup`, and the
    runner's evidence still comes from session JSONL. Before this change the
    worker would have kept its own pane. No fallback labelling is added.
  - Live proof gap (accepted by the user). Delivery proof is unit tests only,
    so Herdr's display of unlabelled children is unproven until a post-merge
    workflow runs.
  - Workers already running when the change lands keep their panes until
    the person parks them or cleanup removes them.
  - Herdr behavior drift. If a future Herdr version adopts unlabelled
    sub-agents differently, panes could return. The unit tests pin only the
    launch arguments.
- Rollback: revert the MR or PR. Old and new states load either way, because
  the removed field was never validated.
