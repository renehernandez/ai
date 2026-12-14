# Agent hooks

This directory contains versioned TypeScript hooks for the local agent runtime.
Tracked `ax.config.json` is authoritative runtime state. Hook sync replaces the
exact configured hook targets and leaves unrelated paths untouched.

`runtime.hooks.sourceDir` is the repository-relative `hooks` directory. AX
resolves it inside the immutable source snapshot used by the current sync, so
isolated feature-branch proof and post-merge live activation use the same source
model without a machine-specific checkout path.

## Synchronize hooks

Synchronize the complete runtime through top-level sync:

```bash
vp run ax sync
```

Synchronize only the hook surface with:

```bash
vp run ax hooks sync
```

Hook sync uses the locally selected profile. It builds the complete temporary
hook candidate before replacing canonical hooks. Rerun hook sync after an
interrupted update.

Inspect the surface offline and read-only:

```bash
vp run ax hooks status
vp run ax hooks validate
```

Status and validate perform no network access and no mutation. They verify hook
path presence and configured link targets. They do not compare hook file
contents or establish remote-ref freshness; sync restores source content.

Before merge, run hook synchronization with isolated HOME, cache, and targets.
Do not refresh the live hook runtime from a feature branch or disposable
worktree. After merge, verify the clean merged default branch source, then run
live `ax sync`.

Both AX profiles register `hooks/pi/enforcement.ts` in Pi’s normal user
settings. It applies `block-agent-force-push` and `block-delete-outside-cwd`
to agent Bash calls and Pi shell input and blocks MCP configuration,
authentication, and agent-control calls without a launcher. Use the AX agent
directory and do not disable extensions for managed delivery.

## `block-agent-force-push.ts`

This guard denies agent Git pushes that would rewrite remote history. It covers
force options, force-with-lease, short `-f` forms, leading-plus refspecs,
supported command wrappers, literal nested shells, and dynamic push arguments
that cannot be proven safe. It also blocks `git push --mirror` and
`glab stack sync`, which can force-update published refs without spelling a
force option in the outer agent command.

When a target branch advances, agents fetch it, merge it into the feature
branch, resolve conflicts, commit normally, and publish with an ordinary push.
If a linear-history rewrite is genuinely required, the agent stops with the
repository, branch, PR/MR, target, and local/remote head evidence for a human-
owned operation. Conversational authorization does not bypass the guard.

The hook protects supported intercepted shell calls. It does not intercept an
external terminal, provider API mutation, or child process whose push is not
statically visible. Treat it as an agent guardrail, not an operating-system or
server-side branch-protection boundary.

## `block-delete-outside-cwd.ts`

This guard allows supported shell deletion commands only when each target can
be proven to stay inside the session's `cwd`. It covers:

- `rm`, `rmdir`, and `unlink`;
- `find -delete`, and `find -exec`, `-execdir`, `-ok`, or `-okdir` when the cwd has changed or is uncertain;
- `git clean`, including `git -C`;
- visible commands in lists, pipelines, subshells, and literal `sh -c` strings;
- standard `command`, `env`, `sudo`, and `stdbuf` wrappers;
- `eval`, whose joined words are checked as a command;
- `xargs` with a visible deletion command, which is always denied because its
  targets arrive on stdin.

The guard denies parent traversal, external absolute paths, dynamic variables,
command substitution, globbing, ambiguous directory changes, and traversal
through an in-root symlink to an external directory. Deleting the in-root
symlink itself remains allowed.

The hook protects supported intercepted shell calls. It does not cover
`apply_patch`, MCP deletion tools, application APIs, a command that `xargs`
or a shell reads from stdin or a file, or child processes whose deletion
operation is not statically visible. Treat it as a guardrail, not an
operating-system security boundary.

## Focused verification

Run the hook integration suite after changing the guards:

```bash
vp run test:integration
```

Then run hook validation against isolated runtime roots before publication.

## See also

- [AX CLI](../docs/ax.md)
- [Session startup rules](../rules/session-startup.md)

## Managed Pi roles

Open a regular Pi chat in Orca to work with [Commander](pi/prompts/commander-interactive.md).
Commander keeps shared design and delivery references in the original workspace
and asks for Fast, Standard, or Toil once per initiative. Commander may suggest
Toil for mechanical work; the user confirms the mode. Before dispatching
slices, Commander starts an opposing-model review of the shared design. Each
authorized PR or MR gets a fresh supervised coordinator and a dedicated
worktree, even in the same repository. A throwaway POC stays local in its own
worktree. Bot and scheduled turns do not enter this flow. The
[legacy entry](pi/prompts/commander.md) stops without loading Commander.

Explicit worker assignments take precedence. In a Commander delivery, the
[coordinator](pi/prompts/coordinator.md) inherits the approved scope and mode
from Commander. Standard starts an opposing-model plan reviewer with the
implementer; it does not delay the push. Fast and Toil use briefs with no plan
review. A Toil brief names any live pipeline effects found by reading CI config.
If the work goes beyond the mechanical edit and its direct references or makes
a risky change, stop and ask to switch to Fast or Standard. In each mode, the implementer publishes and requests
hosted review. The coordinator follows hosted results, handles local repairs,
and starts local reviews at each exact pushed head and base. It asks the
verified assigning supervisor about decisions and reports Ready or blocked. To merge a Ready
request on a Commander assignment, the coordinator needs the user's exact
authorization relayed by Commander. It reports the merge and post-merge outcome
back. If the user merges outside this flow, resume Commander so it can check the
merge live. A fresh Commander verifies the recorded Run and its ownership, then
binds it with `orca orchestration run-use --id <run_id>` before handling mail or
starting workers. Role limits are instructions, not locks.

The [role table](pi/routes/roles.json) selects model families and effort by
mode. The synced `~/.agents/hooks/pi/routes.json` holds the selected profile's
model and effort in each slot's `route` field, alongside its source `alias`.
Use the mode's routes unless the user supplied an override; the Commander
passes overrides in the coordinator's assignment.

- **Standard:** `review` uses the opposing model for the plan (Astra for
  Anthropic authors, Opus for OpenAI authors), as it does for Commander design.
  Code review uses `diff-review` for correctness and plan fit, plus an
  independent `code-simplifier` and `code-quality-review` pass for
  simplification and architecture fit.
- **Fast:** One `diff-review` for correctness, brief fit and scope.
- **Toil:** One `diff-review` for brief fit, proof and no unapproved live effects.
- **Risky changes:** Standard and Fast add `security-review` for changes to
  auth, secrets, data or migrations, infrastructure, or how CI or deploy works.
  Changing only the deployed version doesn't change CI or deploy behavior, even
  in a manifest. Say why the review was added or skipped. Toil must stop and
  ask to switch when the change is risky.

See the [route matrix](../docs/ax.md#use-pi-with-orca) for models by mode.

Use `orca orchestration worker-start --environment local --agent pi` with the
resolved `--model <provider/id>` and `--effort <level>`. For a new delivery,
Commander matches one `orca repo list` entry by ID or path and uses
`--worktree new-top-level --repo <selector> --base-branch <ref> --name <slice>`.
The coordinator uses `--worktree current` for delivery workers.
Read the role prompt, then write it and the brief to a temporary spec file
outside the repo and pass `--spec-file <path>`. End the turn after starting
workers. Orca wakes the dispatcher with `worker_done`. Send repairs to the implementer’s original
`dispatch:<id>` using `orca orchestration send --type dispatch`. Check the
writer is idle or exited first; unknown liveness blocks delivery. For a lost
result, use only the exact replay command and request ID Orca prints.

Run `node ~/.agents/hooks/pi/delivery.ts --help` for the hosted `wait` and
`problem` commands. The coordinator follows the exact head automatically after
every push, including the last repair, with a 45-minute deadline from that
head's first wait. Honor rate-limit resume times and report
pending checks at the deadline.
Use `problem` to append a short non-sensitive line to `ax/problems.log` under the
state root. Only the user removes an authorized Orca workspace, from outside
that workspace and worktree.
