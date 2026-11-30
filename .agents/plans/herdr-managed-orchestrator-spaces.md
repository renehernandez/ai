# Herdr spaces start the managed orchestrator

## Objective

Every Pi session that the AX Herdr entrypoints start runs as the managed
orchestrator, with the role contract, tool policy, workflow, and watcher that
`hc run ax-orchestrator` provides. Today the New space flow, the header
menu's plain New space, `cmd-n`, and Herdr's agent menus' Pi entry start bare
`pi`, so the session the person
talks to has no orchestrator policy: it edits, commits, merges, and reviews
inline without the runner.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`, published as a draft. The personal profile
requires no hosted CI or hosted reviewer. Merge needs separate user authority.

User decisions (this session):

- The person starts sessions only through Herdr; every Herdr entrypoint that
  starts Pi starts the managed orchestrator.
- Bare `pi` started outside Herdr stays unguarded for now.
- Narrowing the orchestrator itself, a plan-author worker, and replacing
  inline review fallback with an `awaiting-user` stop are a separate,
  later atomic change.

## Behavior

- The launcher accepts `orchestrator` with no route arguments and then uses
  the installed route table's orchestrator routes, so the default (first)
  route applies unless `--model`, `--provider`, or `--thinking` select
  another listed route. Explicit route arguments keep today's exact-list
  check. Other roles, including the `planner` alias, still require their
  route arguments.
- The New space flow, the header menu's plain New space, and `cmd-n` pass one
  shared argv to Herdr's `space.new`:
  `["sh", "-c", "exec node \"$HOME/.agents/hooks/pi/launch.ts\" orchestrator"]`.
  The shell expands `$HOME`, because Herdr passes argv without tilde
  expansion. The route therefore follows the selected profile without
  generating mod files.
- Herdr's agent menus (its own and the `projects-edit` tab menu) start the
  `run` argv of Herdr's built-in `pi` program entry, `["pi"]`. A new
  `runtime.configs.herdrPrograms` target owns only `programs.pi.run` in
  `~/.config/herdr-app/programs.json` and sets it to the same argv. Herdr
  merges that file into its table field by field, so other programs and Pi
  fields stay Herdr's. Sync creates the file when it is missing.
- The tab menu's Terminal row still opens a plain shell. Already open spaces
  keep their running session.
- A launch failure (missing Node, Pi, adapter, or route table) exits with the
  launcher's existing error in the space's shell, which stays open.

## Reuse and deviation

Precedents: [herdr-pi-project-spaces](herdr-pi-project-spaces.md) (the Pi
argv for spaces and the managed `cmd-n` leaf),
[opus-only-orchestrator](opus-only-orchestrator.md) (route table as the only
orchestrator route authority), and the `ax-orchestrator` herdr-core
template (managed launch through the installed launcher).

- `hooks/pi/launch.ts` stays the only managed entrypoint; it gains the
  no-argument default. No new shim or template.
- `herdr-app/mods/projects-edit` keeps owning New space; only its argv
  constant changes.
- `runtime.configs.herdrKeys` keeps owning `cmd-n`; only its value changes.
- `herdrPrograms` reuses the JSON `managedPaths` leaf mechanism that
  `herdrKeys` and the Pi settings targets use; config-sync only gains its
  fixed target.
- Deviation: argv uses `sh -c` for `$HOME` expansion instead of a new PATH
  shim, because a shim would add an install lifecycle for one command.

## Acceptance and proof

First visible proof: under an isolated HOME with a synced route table,
`launchArguments(["orchestrator"])` returns the same role, route, and Pi
arguments as the `ax-orchestrator` template's argv, apart from the nonce.

- Unit tests: the no-argument orchestrator launch selects the default route
  and honors a matching `--model` override; explicit routes still must match
  the table; mod tests assert both New space paths use the managed argv;
  config-sync and skill-rule tests assert the new `cmd-n` value and the
  `herdrPrograms` leaf, which sync creates, repairs, and merges without
  touching other programs.
- Docs: `docs/ax.md` states that Herdr spaces start the managed orchestrator
  and shows the new `cmd-n` and `herdrPrograms` values; the herdr-orchestration
  workflow names the Herdr entrypoints that start the orchestrator.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After authorized merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`, and confirm `keys.json`,
  `programs.json`, and the installed mod carry the managed argv.

Unverified until the person's next use: agents cannot press Herdr keys, so
the PR states that a real New space, `cmd-n`, and the Pi menu entry starting
the orchestrator are unverified; `hc get` on that terminal should show the launcher argv.

## Delivery boundary and risk

About 13 files and under 350 changed lines, within the repository target.

Risks:

- A broken launcher leaves new spaces without an agent. The shell stays open,
  and `pi` remains runnable by hand.
- The orchestrator now denies worktree edits and Git mutations in new
  spaces, so implementation goes through the runner. That is the intended
  behavior.

Rollback: revert through a normal PR and sync from `main`; the reverted source
still manages `cmd-n`, so sync restores `["pi"]`. The `programs.pi.run`
leaf stays after a revert (AX never removes leaves it stops managing) and
must be deleted by hand.
