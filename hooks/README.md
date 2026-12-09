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

Pi enforces `block-agent-force-push` and
`block-delete-outside-cwd` in-process through `hooks/pi/policy.ts`.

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
- `xargs`, which is denied whenever a deletion command appears anywhere after it, because its targets arrive on stdin.

The guard denies parent traversal, external absolute paths, dynamic variables,
command substitution, globbing, ambiguous directory changes, and traversal
through an in-root symlink to an external directory. Deleting the in-root
symlink itself remains allowed.

The hook protects supported intercepted shell calls. It does not cover
`apply_patch`, MCP deletion tools, application APIs, or child processes whose
deletion operation is not statically visible. Treat it as a guardrail, not an
operating-system security boundary.

## Focused verification

Run the hook integration suite after changing the guards:

```bash
vp exec tsx --test tests/integration/block-agent-force-push.test.ts
vp exec tsx --test tests/integration/block-delete-outside-cwd.test.ts
```

Then run hook validation against isolated runtime roots before publication.

## See also

- [AX CLI](../docs/ax.md)
- [Session startup rules](../rules/session-startup.md)

## Managed Pi roles

New spaces launch the planner. Standard opens an orchestrator that coordinates
a single implementer; Fast opens one worker. The [role table](pi/routes/roles.json)
sets the routes. All managed shell roles keep force-push and deletion guards.
Reviewers get read-only Git commands and no writes or MCP. `/side` is unchanged.
In implementer agent Bash calls, Pi allows only recognized inspection forms of
`hc` and `herdr-core` (such as `ls`, `get`, `read`, `wait`, and `server status`).
It also blocks `herdr-app do` and dynamic app subcommands. A variable executable
is blocked if it has no action, a dynamic action, or a terminal-control word in
a possible action position. Running `delivery.ts` is blocked: as the program
itself, or as any word after a script runner such as `node`, `tsx`, `npx` or
`vp`, including a glob that could expand to it. Reading it with `git` or `cat`
is allowed. A Herdr CLI followed by a control word, or a runner followed by
`delivery.ts`, is blocked wherever it appears in a command, which covers
`find -exec`, `watch` and unknown wrappers. Under `xargs` any Herdr CLI or
script runner is blocked, because the rest of the command arrives on stdin.
The same guard inspects `eval` and shell `-c` strings. It does not apply to other roles
or to commands the user types. It stops accidental terminal control by a
cooperating agent; it is not a sandbox, and a script, child process or encoded
command can get past it.

For `start` and `follow-up`, `delivery.ts` requires a valid role contract when
`HC_TERMINAL_ID` identifies a Herdr caller. Only the orchestrator role can
start or send new work to an implementer. A plain shell without either variable
is not subject to the role gate; other command checks still apply. The role
prompts direct agents to keep one writer per worktree and leave Standard
publication to the orchestrator.

Run `node ~/.agents/hooks/pi/delivery.ts --help` for the session commands. Run
`start` once with a role and brief. `start`, `follow-up` and `wait` return
within about five minutes so the caller can answer the user: a `working` or
`waiting` result names the command that observes again. After a lost result, inspect Herdr and Git,
then use `follow-up <terminal> --assignment <id>` with the ID printed before
sending. It waits for that assignment's reply without sending again. Stop if
the previous writer's status is unknown. Use `wait` with the exact head and one
45-minute deadline; honor a returned rate-limit resume time. Use `problem` to
append a short non-sensitive line to `ax/problems.log` under the state root.

After explicit cleanup permission, the user runs `cleanup` from a shell
outside both the target Herdr space and worktree (not a managed Pi role).
Supply the exact worktree, branch, full head, space and all intended tab IDs.
It refuses dirty worktrees, active or unverified terminals, and unrelated tabs.
If it stops partway, it names completed and remaining actions and never forces
a removal or branch deletion.
