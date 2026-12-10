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

## Orca workspace name

When a substantive task starts or changes direction, the top-level Orca
session gives the current workspace a short name, such as `Sidebar Esc fix`:

```sh
orca worktree set --worktree current --display-name "Sidebar Esc fix"
```

This changes only local workspace metadata and is allowed in every mode.
Workers leave the name to the top-level session. Do not pass an empty name.
Outside Orca, or if naming fails, skip this step and continue the task.

## Starting from a handoff

A session that starts from a handoff brief follows `session-handoff`: verify
the brief against live state, then enter Explore. Do not create or depend on a
persisted workflow ledger.

## Startup brief

Keep the brief short: surface, repository/worktree, branch and dirty state,
relevant hosted artifact if any, mode authority, and next action.
