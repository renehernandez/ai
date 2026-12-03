# Session startup and mode preflight

Use this shared startup pass for non-trivial repository work. It is part of
every mode preflight and is not a separate lifecycle entrypoint.

## Startup pass

Gather only the context required for the request:

1. Read the workspace `AGENTS.md` and relevant project rule files.
2. Check the branch and working tree with `git status --short --branch`.
3. Run `git worktree list` when worktrees, detached state, or branch ownership
   may affect the request.
4. Verify hosted state only when the request depends on a PR/MR, CI, review,
   merge, deployment, remote branch, or latest default branch.
5. Search memory only when prior decisions, preferences, or continuity matter.
6. Inspect directly affected files before expanding to generated or unrelated
   surfaces.
7. Identify independent lanes, their concrete dependencies, and available
   capacity. Start ready work within current authority immediately when
   parallel execution will finish faster; do not turn Git order, one worktree
   owner, or a later join point into a task-wide start gate.

Prefer targeted `rg`, Git, and provider-CLI reads. Do not turn startup into a
broad audit unless the first pass exposes a wider risk.

## Mode preflight

For non-trivial work, report the mode, mutation authority, and goal once.
Explicit mode language overrides inference.

| Mode | Preflight requirement |
| --- | --- |
| Explore | Confirm read-only authority; create no repository, tracker, or provider state. |
| Plan | Confirm artifact-write authority, the target planning artifact, and one dedicated branch/worktree before the first write. |
| Execute | Confirm accepted implementation scope and exactly one writer for the owned branch/worktree. |
| Review | Bind inspection to one artifact fingerprint, target-base diff, or exact HEAD and remain read-only. |
| Finish | Confirm provider route, hook-clean commit evidence for publication, hosted artifact identity when present, and explicit authority for merge, deployment, or cleanup. |

If the worktree is dirty, shared, divergent from its handoff, changed by an
uncoordinated process, or has unknown ownership, Plan and Execute block or move
to a new isolated worktree. Review may inspect the state but does not repair it.

## Herdr space name

In a Herdr terminal, the space is named after the work so the person can scan
the sidebar, with a short summary of about 40 characters or less, such as
`Sidebar Esc fix`.

- **Managed Pi sessions** (started by the AX Pi launcher with a managed role):
  the adapter names the space automatically for the `orchestrator` role only,
  after the first substantive prompt and then every 5 user prompts. No
  managed role, the orchestrator included, runs the rename itself: the
  managed policy denies `herdr-app do space.rename` to every role, so only the
  orchestrator's adapter renames the space, and the `planner` alias,
  implementers, reviewers, authors, consult planners, and `side` never do.
- **Unmanaged top-level sessions** (Codex, Claude Code, and plain Pi in a
  Herdr terminal without a `parent`): name the space when a substantive task
  starts and again whenever the work changes direction, using the two steps
  below. The steps apply to these sessions only.

1. Read the `herdr.space` label from `hc get "$HC_TERMINAL_ID" --json`. If
   that terminal has a `parent`, it is a sub-agent or worker: leave the name
   to the agent that started it.
2. Run `herdr-app do space.rename --id <space> --name "<summary>"`.

The rename is local Herdr UI state, not repository, tracker, or provider
state, so it is allowed in every mode, including Explore and Review. Never pass
an empty name: it resets the space to Herdr's automatic name. Replace the
current name even if the person set it. If `HC_TERMINAL_ID` or the label is
missing, or a command fails, skip the step silently and continue the task.

## Starting from a handoff

A session that starts from a handoff brief follows `session-handoff`: verify
the brief against live state, then enter Explore. Do not create or depend on a
persisted workflow ledger.

## Startup brief

Keep the brief short: surface, repository/worktree, branch and dirty state,
relevant hosted artifact if any, mode authority, and next action.
