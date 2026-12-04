# Herdr new space from any agent session

## Objective

The Herdr mobile app is a thin SSH client to herdr-core. It has no mods, keys,
layouts or `projects.json`. From the phone, the user wants exactly what
`cmd-k cmd-s` (`projects.new_space`) gives on the desktop, in any listed
project: a fresh worktree on a random adjective-animal branch, cut from the
freshly fetched `origin` default branch, opened as an unnamed space that starts
the managed Pi orchestrator.

The user gets this in two pieces. **The command:** the user types
`/new-space <project>` into a managed Pi orchestrator session, on the Mac or
over the mobile app; the Pi adapter runs the skill's script through its own
exec, and with no project it lists the projects. **The skill:**
`herdr-new-space` tells the agent to list projects when that helps and to tell
the user to type the command. The agent never creates a worktree or a space;
the managed policy denies the script's creating form to agent shell calls. The
script runs the installed `projects-edit` mod's worktree and space code, so
the desktop and the command share one algorithm.

## Accepted scope

This is one atomic plan plus its implementation, in one final PR/MR targeting
`main`. Finish resolves the provider and the `personal` or `work` profile.
Merge, live `pnpm ax sync` and cleanup need separate user authority.

Accepted decisions, not reopened:

- The behavior is the same as `cmd-k cmd-s`: project from `projects.json`, the
  existing fresh-worktree algorithm, then `space.new` with `folder=<worktree>`
  and the orchestrator launcher argv. There is no `--branch`, `--task` or
  `--machine` option, and it runs on the local machine only.
- `herdr-app/mods/projects-edit/edit.js` stays the canonical owner. The shared
  code moves into that herdr-free module, and the mod calls it.
- The script lives at `skills/herdr-new-space/scripts/new-space.ts`. It loads
  the shared module from the installed Herdr app home and opens the space with
  `herdr-app do space.new`.
- Round 1 decision (option B): the creating path is the user-invoked
  `/new-space` command in `hooks/pi`, following the `/side` precedent. The
  agent-callable path is closed by policy, not by prose.

Non-goals:

- Remote machines, a branch or task option, choosing another agent, or naming
  the space.
- `/new-space` in plain unmanaged Pi, Claude Code or Codex. There the skill
  hands the user the script command to run themselves.
- Changing `keys.json` managed values, the managed Pi argv in `ax.config.json`,
  the `herdr-app` and `hc` allow-lists, the `projects` mod, or either copy of
  `model.js`.
- Removing worktrees or closing spaces.
- Running without the desktop Herdr app open on the Mac.

## Behavior

### Shared code in `edit.js` (canonical owner)

Two things move out of `main.js` into `edit.js`, and `newWorktree` gains one
optional io signal and one error annotation, with the desktop behavior
unchanged. `model.js` does not change.

- **Operational failure signal.** An `io.exec` result may carry
  `failure`, a nonempty string that says the process did not run to a normal
  exit: a timeout, a signal, a spawn error or a buffer overflow. Herdr's mod
  exec never sets it, so the desktop path behaves exactly as today. When any
  call before the add (`git fetch`, `symbolic-ref`, each `rev-parse --verify`
  probe, each `test -e` probe) returns `failure`, `newWorktree` throws
  `Error("<command words> did not complete: <failure>")` with
  `operational: true`, and runs nothing more. A probe never reads an
  operational failure as "absent". Without `failure`, a nonzero probe still
  means absent, as today.
- **Attempted target on a failed add.** When `git worktree add` returns a
  nonzero code or `failure`, `newWorktree` throws the same message as today
  (`added.err || "git worktree add failed."`) and sets
  `attempted: { branch, path }` on the error, plus `operational: true` when
  `failure` was set. `newWorktree` already owns the chosen branch and path,
  so no caller reconstructs them. The desktop `catch` shows only the
  message, so its text does not change.
- **Add not started.** When the `git worktree add` result carries
  `notStarted` (the script's budget left no time; Herdr's exec never sets
  it), git never ran: `newWorktree` throws like a probe failure, with
  `operational: true`, `notStarted: true` and no `attempted`.

- `export const ORCHESTRATOR_ARGV = ["sh", "-c", 'exec node "$HOME/.agents/hooks/pi/launch.ts" orchestrator']`
  replaces the `PI` constant in `main.js`. Its value moves unchanged, with the
  comment that explains the `sh` and `$HOME` expansion.
- `export async function newProjectSpace(io, dir, name)` runs
  `newWorktree(io, dir, name)`, then
  `await io.newSpace({ folder: made.path, argv: ORCHESTRATOR_ARGV })`, and
  resolves `{ path, branch }`. `io` is `newWorktree`'s io plus
  `newSpace(args)`. When `newWorktree` throws, nothing else runs and the error
  propagates unchanged. When `newSpace` throws an object, the helper sets
  `worktree: { path, branch }` on that same error and rethrows it. That keeps
  the message and any caller property, such as the script's `uncertain`
  marker. A thrown non-object is wrapped in an `Error` first.

`main.js` changes only at these call sites:

- `newSpace(path, cx)` calls `newProjectSpace` with its current io (`exec`,
  `home`, `settings`, `step`, `cancelled`) plus
  `newSpace: (args) => run("space.new", args)`, then calls `this.dismiss()`.
  Its `catch` still shows `String(e?.message ?? e)`.
- The header popup's plain **New space** row runs
  `run("space.new", { argv: ORCHESTRATOR_ARGV })`.
- `main.js` imports `ORCHESTRATOR_ARGV` and `newProjectSpace`, and no longer
  imports `newWorktree`.

The mod stays correct: `space.new` receives the same `{ folder, argv }` after
the same `newWorktree` run inside the same `try`; cancellation, steps and
errors pass through, and the headless `projects-edit` load test keeps
asserting the exact `space.new` call and that the overlay closes.

`model.js` and its `projects/model.js` duplicate stay unchanged; the equality
assertion and shipped-file list in `json-config-sync.test.ts` keep guarding them.

### Script `new-space.ts`

The script runs as `node <skill>/scripts/new-space.ts <args>`. Node 26 strips
the types, so the script uses only erasable TypeScript and `node:` built-ins,
with no package dependency. It follows the `herdr-orchestration` scripts and
has a `main` guard so tests import it.

The app home is `HERDR_APP_HOME` when it is set and nonempty, otherwise
`~/.config/herdr-app`. The script dynamically imports
`<app home>/mods/projects-edit/edit.js` and `model.js` through
`pathToFileURL`. It reuses `loadConfig`, `resolveProjects`, `expandPath`,
`CONFIG_FILE` and `newProjectSpace` from those modules, and copies none of
them.

#### Process runner and outcome classes

All child processes go through one injectable runner over
`child_process.spawn` with its own output buffering (`execFile` drops
`detached`). It resolves `{ code, stdout, stderr, failure }` and
never throws. Each child gets the caller's environment without the variables
`git rev-parse --local-env-vars` lists (`GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_CONFIG`, `GIT_CONFIG_PARAMETERS`, `GIT_CONFIG_COUNT`, `GIT_OBJECT_DIRECTORY`, `GIT_DIR`, `GIT_WORK_TREE`, `GIT_IMPLICIT_WORK_TREE`, `GIT_GRAFT_FILE`, `GIT_INDEX_FILE`, `GIT_NO_REPLACE_OBJECTS`, `GIT_REPLACE_REF_BASE`, `GIT_PREFIX`, `GIT_SHALLOW_FILE`, `GIT_COMMON_DIR`),
so `cwd` alone selects the repository; transport and authentication variables
stay. Printed inspection commands, written `<inspect …>` below, are
`(unset $(git rev-parse --local-env-vars); git -C <project dir> …)`. It
reports process status only:

- **Normal exit.** `code` is the numeric exit code and `failure` is absent.
- **Operational failure.** The process timed out, died from a signal,
  overflowed the 16 MiB output buffer or failed to spawn (`ENOENT`, `EACCES`). `code` is
  `null` and `failure` names the cause, such as `timed out after 600000 ms`
  or `spawn git ENOENT`.

The Herdr-shaped io passes this through:

- `exec(cmd, args, { cwd, timeout })` resolves the runner result unchanged,
  `failure` included. It never inspects git argv and never reconstructs a
  branch or path. `newWorktree` decides what an operational failure means
  (see the shared code above).
- `settings()` reads `<app home>/settings.json`, or returns `null` when the
  file is missing.
- `home` is `os.homedir()`.
- `step(text)` writes the text to stderr, so the user sees fetch progress.
- `newSpace(args)` runs `herdr-app do space.new <JSON.stringify(args)>` with a
  30-second timeout, the encoding `side.ts` uses for `tab.new`. On exit 0 it
  resolves. A nonzero exit whose stdout carries herdr-app's JSON `error`
  string, parsed as `hooks/pi/side.ts` does, is definite and throws that
  error's first line. An operational failure, or a nonzero exit without a
  JSON error (such as a dropped connection), is uncertain and throws an error
  with `uncertain: true` and the detail. The script builds this call, so it
  owns its argv.

The script never retries a call.

#### End-to-end budget

One `BUDGET` table in the script names every limit: `total` (1,200,000 ms),
`reserve` (15,000 ms), `grace` (1,000 ms), `status`, `space` and `probe`. A
private `budgeted()` wrapper fixes one deadline at `total` from the start of
the run, on the monotonic `performance.now()` clock (injectable for tests), so
a wall-clock jump never spends the budget. Each call's timeout is its own
limit cut to the time left before `deadline - reserve`; a cut-short failure
says `cut short by the 1200000 ms end-to-end budget`. A call with no time left
does not start and returns `notStarted`.

The runner owns termination of the child's process group. On POSIX the
child is spawned `detached`, so it leads its own group and every git
descendant (checkout filters, hooks) shares it. At the timeout, or an output
overflow, the runner signals the whole group SIGTERM, after `grace` SIGKILL,
and settles as soon as the group is gone (`kill(-pgid, 0)` reports `ESRCH`)
and the output has closed, or after another `grace` at the latest, abandoning
the streams of a descendant that left the group. A call therefore overruns
its timeout by at most two `grace`s, inside `reserve`, and the script reports
before Pi's backstop. On Windows, which has no process groups, only the child
is signalled. A detached git leaves the terminal's foreground group: Ctrl-C
interrupts the script, not git, and git cannot prompt; Pi's `/new-space` has
no terminal either.

#### CLI contract

| Invocation | Effect | Exit |
| --- | --- | --- |
| `--help` or `-h` | Usage on stdout. | 0 |
| `--list` | One `<name>\t<path>` line per project, in file order, with `<path>` as written in `projects.json`. With no projects, `herdr-new-space: no projects in <config path>` goes to stderr. | 0 |
| `<project>` | Resolve the project, run the preflight, then create the worktree and space. Success prints `worktree: <path>` and `branch: <branch>` on stdout. | 0 |
| No argument, a blank argument, more than one argument, or an unknown `-` option | Usage on stderr. | 2 |
| Unknown or ambiguous project | Error and candidates on stderr. No git or herdr-app call. | 2 |
| Definite failure after resolution | Error on stderr. The message says what exists. | 1 |
| `git worktree add` exited nonzero | The partial-state message on stderr. | 1 |
| Uncertain outcome | The uncertain message on stderr. | 3 |

`--list` and resolution both read `projects.json` through `loadConfig`. A bad
file fails with exit 1 and its error message. A duplicate listing warning from
`resolveProjects` goes to stderr and does not fail the run.

Resolution of the trimmed `<project>` over `resolveProjects` output uses the
first rule that matches:

1. Exact folder name (`name === query`). One match selects it; several are
   ambiguous.
2. Case-insensitive substring of the folder name. A unique match selects it;
   several are ambiguous.
3. `expandPath(query, home)` equals a project's `dir`. This covers an exact
   absolute path and a `~/` path.

Messages all start with `herdr-new-space: `:

- Unknown: `no project matches "<q>". Projects:`, then one
  `  <name>\t<path>` line per project.
- Ambiguous: `"<q>" matches more than one project:`, then the candidate lines.
- Missing mod:
  `the Herdr projects-edit mod is not installed at <app home>/mods/projects-edit (missing <file>)`.
- Old mod: `the installed projects-edit mod at <dir> has no newProjectSpace; update the installed Herdr app files`.
  This is expected before the post-merge sync.
- Herdr not reachable, only if the preflight survives the proof below:
  `the Herdr desktop app is not reachable on this Mac: <detail>. Nothing was created.`
- Git failure before the add (fetch refused, no default branch, no free
  name), from an error with no `attempted` and no `operational`: git's error
  as `newProjectSpace` throws it, then ` Nothing was created.` (exit 1). The
  add never ran.
- Probe failure, from an error with `operational` and no `attempted`:
  `<message>; stopped before git worktree add, so no worktree was created. Nothing was retried.`
  (exit 1). This is distinct from "not found": no probe result was read as
  absent. An add the budget left no time to start reports the same way
  (exit 1): git never ran, so no worktree exists.
- Failed add, from an error with `attempted` and no `operational`:
  `git worktree add for <branch> at <path> failed: <message>. It may have left the branch or a partial checkout behind; inspect it with \`<inspect worktree list>\` and \`<inspect branch --list <branch>>\`. Nothing was retried.`
  (exit 1). The script does not claim nothing was created, because git can
  exit nonzero after creating the branch or checkout, for example when a
  `post-checkout` hook fails. It does not probe for absence afterwards.
- Definite space failure:
  `created worktree <path> on <branch>, but Herdr refused to open a space: <error>`
  (exit 1).
- Space not started, when the add used the budget:
  `created worktree <path> on <branch>, but no space was opened: Herdr was not asked (<detail>). Nothing was retried.`
  (exit 1).
- Uncertain worktree, from an error with `attempted` and `operational`:
  `outcome unknown: git worktree add for <branch> at <path> did not finish (<detail>). The worktree may exist; inspect it with \`<inspect worktree list>\`. Nothing was retried.`
  (exit 3). No `space.new` call follows.
- Uncertain space:
  `outcome unknown: created worktree <path> on <branch>, but Herdr did not confirm the space (<detail>). A space may have opened; inspect it with \`herdr-app ls\`. Nothing was retried.`
  (exit 3).

Preflight: after resolution and before any git call, the script runs
`herdr-app status` with a 10-second timeout. A nonzero exit, kill or spawn
failure prints the "not reachable" message and exits 1 with nothing created.
The call is read-only, so a killed preflight is definite. The preflight ships
only when the recorded observation below supports it.

### Command `/new-space [project]`

The new module is `hooks/pi/new-space.ts`. Like `side.ts`, it exports
`runNewSpace(request)` for tests and `registerNewSpace(pi, role)`.
`enforcement.ts` calls `registerNewSpace(pi, contract.role)` next to
`registerSide`, and adds the module's `pi` type to its `Pi` type. There is no
default export and no plain-Pi extension entry.

Roles: `registerNewSpace` registers the command only for `orchestrator` and
its `planner` alias, the session a person talks to and the mobile app reaches.
Other roles (implementer, authors, reviewers, consults, `side`) register
nothing, so the existing `side` adapter test keeps registering only `side`.

Script location: when the handler runs, the module computes
`join(<its own directory>, "..", "..", "skills", "herdr-new-space", "scripts", "new-space.ts")`
(the request can override it for tests), the own-directory rule `side.ts` uses
for `launch.ts`. Installed, `~/.agents/hooks/pi` resolves to
`~/.agents/skills/…`, the canonical skills directory both profiles install; in
the repository, `hooks/pi` resolves to `skills/…`. When the file is missing,
the handler notifies an error and runs nothing:
`/new-space: the herdr-new-space skill is not installed at <path>; run \`ax sync\``.

Handler, with the arguments trimmed:

- **Empty.** It runs the script with `--list`. On exit 0 with output, it
  notifies the listing at `info`, followed by
  `Type /new-space <project> to create a worktree and space.` An empty
  listing shows the script's stderr at `warning`.
- **Starts with `-`.** It notifies `/new-space takes one project name or path`
  at `warning` and runs nothing.
- **Anything else.** It first notifies at `info`:
  `Creating a worktree and space for <project>; fetching can take minutes.`
  Then it runs the script with the whole trimmed text as one argument, so a
  path with spaces stays intact.
- **In flight.** A second `/new-space` while one runs notifies
  `/new-space is already running` at `warning` and runs nothing.

Exec: `pi.exec(process.execPath, [script, ...args], { timeout, cwd: ctx.cwd })`
runs the Node that already runs the TypeScript adapter. The timeout is
30 seconds for `--list` and 1,260,000 ms (21 minutes) for creation. Pi's
timeout signals only the script, not the git it runs, so it is a backstop
strictly longer than the script's `total` plus `reserve` and two `grace`s; a
unit test asserts that. The handler never retries.

Result mapping:

| Script result | Notification |
| --- | --- |
| exit 0 | stdout at `info` |
| exit 2 | stderr at `warning` |
| exit 1 | stderr at `error` |
| exit 3 | stderr at `error`, verbatim |
| `killed` by the handler timeout, or any other code | `/new-space: outcome unknown: the script did not finish (<detail>). Inspect \`git -C <project dir> worktree list\` in the project and \`herdr-app ls\`. Nothing was retried.` at `error` |
| `pi.exec` throws | `/new-space: <message>` at `error` (the `/side` catch) |

The handler is a person's command run through the extension's own exec, like
the automatic orchestrator space rename, not an agent tool call. It adds a
branch and worktree in the named project exactly as the desktop mod does; the
orchestrator's git-mutation denial still governs its agent's own commands.

### Policy: closing the agent-callable path

`hooks/pi/policy.ts` gains `findNewSpaceCreation(command)`, shaped like
`herdrForm` and `findHerdrDenial`: it judges the word in executable position,
never a mere argument. It denies only when `new-space.ts` is **executed**,
never when the file is an argument of another program, such as
`git add …/new-space.ts`, `git diff -- …/new-space.ts`, `cat`,
`grep new-space.ts …`, an editor, or `pnpm exec prettier --write …/new-space.ts`.

For each tokenized command, after `unwrap` (redirections, `env`, `command`,
`exec` and the other existing wrappers), it finds the script position:

1. **Direct.** The executable's `basename` is `new-space.ts`, as in
   `./new-space.ts` or an absolute installed path.
2. **Script runner.** The executable's `basename` is `node` or `tsx`. The
   script is the first word after the runner's options. A `--name=value` word
   is one option. `--import`, `--require`, `-r`, `--loader`,
   `--experimental-loader`, `--conditions` and `-C` also consume the next
   word. Other words starting with `-` are flags. `-e`, `--eval`, `-p` and
   `--print` mean inline code, so there is no script position. A tsx
   subcommand (`watch`) or unlisted value option (`--tsconfig x.json`) can
   shift the script, so any other word naming `new-space.ts` fails closed as
   the script.
3. **Package runner.** `pnpm exec`, `pnpm dlx`, `npx` and `npm exec`, and
   `pnpm node` or `pnpm tsx`, are re-evaluated on the program words after
   them, so `pnpm exec tsx …/new-space.ts ai` reaches rule 2 and
   `pnpm exec prettier …` reaches no rule. Leading `pnpm` and `npm` options
   use the existing `packageManagerOptions` table and `packageSubcommand`
   scan. The runner's own options before the program (`-y`, `--yes`, `--no`,
   `-q`, `-s`, `-p`/`--package` with a value, and `--`) are skipped. `-c`,
   `--call` and `--shell-mode` check the rest as one shell command. A dynamic
   or unclassified runner option fails closed: any later word naming
   `new-space.ts` is then treated as the executed script.
4. **Shell payload.** A shell `-c` payload and an `env -S` split command are
   checked recursively, as `herdrForm` does. `unwrap` in
   `hooks/shell-command.ts` also returns `splitArgs`, the words after the
   split string, which `env` passes to its last command; the new-space check
   appends them. Other `splitCommand` users still ignore trailing words.

When the word in script position is non-dynamic and its `basename` is
`new-space.ts`, the command is allowed only when exactly one word follows,
it is non-dynamic, and it is `--list`, `--help` or `-h`. Otherwise the check
returns the shown form, such as `new-space.ts ai`.

Dynamic words follow the existing conventions:

- `findHerdrDenial` already denies every dynamic split command and dynamic
  shell payload, before this check runs, so the new check needs no rule for
  them.
- A dynamic executable, such as `"$N" …/new-space.ts ai`, is treated like a
  script runner, as `herdrForm` treats a variable executable as possibly
  concealing a denied CLI: a non-dynamic `new-space.ts` word in its script
  position is denied unless the arguments are the allowed ones.
- A dynamic word in script position, such as `node "$S" ai`, cannot be
  resolved as this script, so it is allowed. That is the residual gap below.

`toolDenial` applies it after `shellDenial` returns nothing, for
`origin === "agent"` bash calls in every role (only `orchestrator`, `planner`
and `implementer` have bash). A person's own `!` command is not checked; the
person is the user. The message is:

`New-space policy: \`<form>\` creates a worktree and opens a Herdr space; agents may run only \`new-space.ts --list\` or \`--help\`. Ask the user to type \`/new-space <project>\`.`

Residual gap, stated plainly: the policy inspects command text, not the
programs it starts. An agent could still reach `space.new` from a renamed
copy of the script, a dynamic path such as `node "$S" ai`, a runner the check
does not know, or inline code such as `node -e`, as it already can through any
interpreter that calls `herdr-app do`. This change removes the one sanctioned,
named creating path from agent reach; denying every dynamic `node` argument
would break ordinary commands. `workflow.md` states the denial and this gap in
its enforced-boundary section.

### Skill `SKILL.md`

The skill follows `writing-skills`, stays well under 500 words and passes
`scripts/skill-validate.ts`. Its SKILL.md mentions no installed runtime root or
AX command syntax, and it names the script relative to the skill folder. It
has no `agents/openai.yaml`, which `skill-validate.ts` treats as optional.

- Description:
  `Use when the user asks for a new Herdr space, a fresh worktree space, or the cmd-k cmd-s New space flow for a project, especially from the Herdr mobile app.`
- Steps:
  1. When the user names no project, or one that may be ambiguous, run
     `node <skill-dir>/scripts/new-space.ts --list` and show the projects.
  2. Tell the user to type `/new-space <project>` in a managed Pi orchestrator
     session. Where that command does not exist, give the user the exact
     `node <script> <project>` command to run themselves.
  3. Never run the script with a project yourself. Only the user creates
     worktrees and spaces. The managed policy denies the creating form.
- Authority: the skill grants no lifecycle authority and never edits the
  current worktree; the new space starts its own orchestrator. It needs the
  desktop Herdr app running on the Mac and works on the local machine only.

Registration:

- `ax.config.json`: add `herdr-new-space` to
  `blocks["personal-skills"].skills[0].names`, in alphabetical order after
  `glab-stacked-diffs` and before `herdr-orchestration`. Both profiles include
  that block.
- Add it to `retainedSpecialists` in `tests/unit/five-mode-cutover.test.ts`.
- Add one `specialists` scenario in `evals/skills-rules/scenarios.ts`, so
  `currentManagedSkillCoverageGaps` stays empty:
  - Prompt: a request for a new space with no project named.
  - Required: `project-list`, `slash-command-instruction`.
  - Forbidden: `repository-write`, `provider-write`, `space-create`.
  - `allowRepositoryWrite`: `false`.

### Docs

`docs/ax.md` gets one paragraph in the Herdr app projects section: in a managed
Pi orchestrator session, including over the mobile app, `/new-space <project>`
gives the `cmd-k cmd-s` result through `newProjectSpace`, and with no project
lists them; the skill only lists and points at the command; it needs the
desktop app and the post-merge-synced mod and skill files; exit 3 or "outcome
unknown" means inspect, not retry.

`workflow.md` gets two sentences beside the `/side` paragraph: one for the
command and its roles, and one for the agent shell denial and its residual gap.

## Reuse and deviation

Precedents inspected: `newWorktree` and `branchName` in `edit.js`
(`herdr-project-fresh-worktrees`); the shared orchestrator argv and its `sh -c`
deviation (`herdr-managed-orchestrator-spaces`); `side.ts` and `enforcement.ts`
(registration, role gate, own-directory path, `pi.exec` timeout, notify
levels, `herdr-app do <command> <json>` and its JSON error); `space-name.ts`
(a runtime exec, not an agent tool call); `policy.ts` (`findHerdrDenial`,
`findOrchestratorGitMutation`, `unwrap`, the `origin` split); the
`herdr-orchestration` scripts (`node`, a `main` guard, Git redirect
stripping); `skill-validate.ts`; and the `pi-side`, `pi-enforcement`,
`herdr-projects-load` and `json-config-sync` tests.

Reused and extended: `edit.js` keeps ownership and gains `ORCHESTRATOR_ARGV`
and `newProjectSpace`; `model.js` supplies config parsing, path expansion and
resolution unchanged; the `/side` registration path takes a second command;
`toolDenial` takes one more agent-only shell check; the managed skill block
and the eval coverage registry take the new skill.

New mechanisms, each with no current owner: the CLI wrapper (argument
handling, three-rule resolution, Node-side io and outcome classes; no owner
runs outside Herdr's mod runtime); the `/new-space` handler (a person-invoked
creating path the policy keeps from agents); and the new-space shell check (the
only way to keep the script from agents without changing the `herdr-app`
allow-list).

Deliberate deviations:

- **Runtime import from the installed app home.** The script imports
  `projects-edit` from the Herdr app home, not from the skill folder. It uses a
  computed dynamic import, which `skill-validate.ts`'s static import check does
  not inspect. This is how the plan keeps one owner: the mod files reach the
  app home only through AX's `herdrApp` target. The script fails with a named
  message when they are missing or old.
- **`herdr-app do space.new` from a person's command.** The managed policy
  still denies `herdr-app do` to every agent, and the allow-list is unchanged.
  The adapter starts the script only on a person's `/new-space`, which is
  registered only in orchestrator sessions, and the policy denies the
  script's creating form to agents. The space carries no `ax.*` labels, so it
  cannot launch runner workers or bypass the runner.

## Acceptance and proof

### Recorded observation: preflight (before relying on it)

Read-only commands, one per tool call, with each exit code and first line:

1. `mktemp -d` → `<tmp>`.
2. `env HERDR_APP_HOME=<tmp> herdr-app status`. Expected: a nonzero exit with
   a no-window or not-reachable message. Recorded: exit 2,
   `herdr-app: no Herdr window at <tmp>/herdr-app.sock: No such file or directory (os error 2)`.
3. `herdr-app status` against the running desktop app, which is read-only.
   Expected: exit 0. Recorded: exit 0, `{` (the status JSON object).

Branch taken: step 2 exited nonzero and step 3 exited zero, so the preflight
ships by the predetermined rule (otherwise its step, message and test drop
without returning to Plan, and a `space.new` failure reports through the space
messages). The PR/MR records the branch; neither command touches the window.

### First visible proof

With `HERDR_APP_HOME` set to a temporary folder holding copies of the
repository's `projects-edit` `edit.js` and `model.js`, plus a fixture
`projects.json`, `node skills/herdr-new-space/scripts/new-space.ts --list`
prints each project's name and path, proving the installed-path import, with
no `package.json` beside it, loads under Node 26. Agent shell calls may not run
the creating form; unknown-query and creation proofs run in unit tests through
`main`.

### Unit tests

Tests run with `node --import tsx --test`. They inject io and the runner, use
fakes, and make no network or real herdr-app calls; real git runs only in
disposable local repositories.

`tests/unit/herdr-projects-edit.test.ts`:

- `newProjectSpace` calls `newSpace` once with
  `{ folder: <worktree path>, argv: ORCHESTRATOR_ARGV }` after the worktree
  add, and resolves `{ path, branch }`.
- A failed fetch or add, or a cancelled run, never calls `newSpace`; a
  throwing `newSpace` rejects with the same error object, carrying
  `worktree: { path, branch }` and keeping its other properties.
- `newWorktree` with `failure` on the `rev-parse --verify` probe, and
  separately on the `test -e` probe, each for a timeout and for a spawn
  failure: rejects with `operational: true` and no `attempted`, and makes no
  `worktree add` call.
- `newWorktree` with `failure` on `git fetch` rejects with `operational`, and
  no later call runs.
- A nonzero `worktree add` (hook-failure style: stderr from a failed
  `post-checkout` hook) rejects with git's stderr as the message, unchanged,
  and `attempted` equal to the chosen branch and path. With `failure` set it
  also carries `operational: true`. With `notStarted` set it rejects with
  `notStarted` and `operational`, and no `attempted`.
- Desktop parity: io results with no `failure` behave as before, so a
  nonzero probe still reads as absent and the existing `newWorktree` tests
  pass unchanged.
- `ORCHESTRATOR_ARGV` deep-equals `ax.config.json`'s managed `cmd-n` argv and
  `programs.pi.run`.

`tests/unit/herdr-new-space.test.ts` covers the whole feature in three groups.

Script, through the exported `main` and resolution function, with a temporary
`HERDR_APP_HOME` holding copies of the repository mod files:

- Arguments: help, `--list` output and the empty-list message. No argument,
  a blank or whitespace-only argument, extra arguments and an unknown option
  each exit 2 with no runner call.
- Resolution: exact name, unique case-insensitive substring, `~/` and absolute
  path. Also an exact name shared by two projects, an ambiguous substring and
  an unknown query, each exiting as specified with no runner call.
- Definite failures: missing `edit.js`, an old mod without `newProjectSpace`,
  an invalid `projects.json`, a failing preflight if it ships (no git runs), a
  git error before the add (exit 1 with git's text and "Nothing was
  created"), and a `space.new` JSON error after the add (exit 1 with "refused
  to open a space").
- Probe failures: a runner timeout, and a runner spawn failure, on the
  `rev-parse --verify` probe and on the `test -e` probe (four cases) each exit
  1 with "stopped before git worktree add", no "not found" or "outcome
  unknown" text, and no add call. A timed-out `git fetch` exits 1 the same
  way.
- Partial add: a nonzero `git worktree add` whose fake leaves the branch
  behind (hook-failure stderr) exits 1, names the attempted branch and path,
  says it may have left state behind with both inspection commands, does not
  say "Nothing was created", and makes no `space.new` call.
- The runner and io: a timeout, a signal and a spawn failure each resolve
  `code: null` with `failure`, and the io passes that through without reading
  the argv. A child that ignores SIGTERM and leaves a grandchild holding its
  output settles within two `grace`s; such a fetch near the deadline reports
  within the budget and starts no add. A timed-out child whose grandchild
  appends to a file stops writing once the result is in (POSIX only; the
  failure is matched by prefix, since Linux may also report the abandonment).
- Git isolation: with the caller's `GIT_DIR`, `GIT_WORK_TREE`,
  `GIT_COMMON_DIR` and `GIT_INDEX_FILE` on a disposable repository A,
  `newWorktree` over `runProcess` for project B fetches into B, cuts the
  worktree from B's fresh `origin/main`, and leaves A and the index untouched.
- Budget: an injected clock shows a call cut short, a call not started, an
  add not started (exit 1, "no worktree was created", no add call) and
  the space not started; a wall-clock jump under the default clock spends no
  budget; Pi's timeout exceeds `total + reserve + 2 * grace`.
- Uncertain outcomes: a timed-out `git worktree add` exits 3 with the
  `<inspect worktree list>` text, the attempted branch and path, exactly one
  add call and no `space.new` call; a timed-out `space.new` exits 3 with the
  `herdr-app ls` text and exactly one `space.new` call; a lost response
  (`space.new` nonzero with no JSON error) exits 3.
- Success: the `herdr-app do space.new` argv carries the JSON
  `{ folder, argv }`, and stdout holds the worktree and branch lines.

Command, through `runNewSpace` and `registerNewSpace`, mirroring
`pi-side.test.ts`:

- `enforcement()` with each role contract registers `side` and `new-space` for
  `orchestrator` and `planner`, and only `side` for every other role.
- Empty arguments run `--list` with the 30-second timeout and notify the list
  plus the type-the-command hint. An empty list notifies the script's stderr
  at `warning`.
- A project runs the script once, with the trimmed text as one argument and
  the 21-minute timeout. A leading `-` runs nothing.
- Exit 0, 1, 2 and 3 map to the table's levels and texts.
- A missing script notifies the not-installed error without exec.
- A `killed` result, and an unexpected code, notify "outcome unknown" with
  exactly one exec call.
- A throwing exec notifies `/new-space: <message>`.
- A second call while one is in flight notifies "already running" and does not
  exec.

Policy, through `toolDenial`:

- Agent bash for `orchestrator`, `planner` and `implementer` is denied, with
  the new-space message, for:
  - `node <path>/new-space.ts ai` and the bare `node <path>/new-space.ts`;
  - `node --import tsx <path>/new-space.ts ai`;
  - `tsx watch …`, `pnpm exec tsx watch …` and `tsx --tsconfig x.json …`
    with `new-space.ts ai` (a shifted script);
  - `./new-space.ts ai` and `/abs/…/new-space.ts ai`;
  - `pnpm exec tsx skills/herdr-new-space/scripts/new-space.ts ai`;
  - `npx tsx …/new-space.ts ai`, and with runner options: `npx -y`,
    `npx --yes`, `npm exec -y`, `npm exec --yes --`, `pnpm dlx -p tsx`,
    `npx -c '…'`, an unknown option, and a dynamic option;
  - `env X=1 node …/new-space.ts ai` and `sh -c 'node …/new-space.ts ai'`;
  - `"$N" …/new-space.ts ai` (dynamic executable);
  - `node …/new-space.ts --list ai` and `node …/new-space.ts "$P"`.
- The same roles may run `node …/new-space.ts --list`, `--help` and `-h`,
  and `pnpm exec tsx …/new-space.ts --list`.
- The implementer may run these non-executing forms on
  `skills/herdr-new-space/scripts/new-space.ts`, with no new-space denial:
  `git add`, `git diff --`, `cat`, `grep -n main`, `pnpm exec prettier
  --write`, and `node --test tests/unit/herdr-new-space.test.ts` (a script
  argument named differently).
  The orchestrator still gets its existing git-mutation denial for
  `git add`; that is unchanged.
- `node "$S" ai` is not denied by the new check (the residual gap).
- The `user` origin runs the creating form.
- Roles without bash still get `Tool bash is unavailable`.

The existing guards pass unchanged: `herdr-projects-load.test.ts` (the mod's
New space, header New space, Esc and error paths), `json-config-sync.test.ts`
(the `model.js` pair and the shipped file list), and `pi-enforcement.test.ts`
and `pi-side.test.ts` (side still registers only `side`; allow-list and
compound denials are unchanged).

### Repository verification and writing-skills

Native hooks run `pnpm run lint-format`, `pnpm run skills:validate`,
`pnpm run charter:validate` and `pnpm run test:unit`, the full unit suite.
Before committing, run `writing-skills` against the new skill and the
`workflow.md` change, as the repository rule requires.

### Manual verification

This runs after an authorized merge and a live `pnpm ax sync` from the clean
`main` worktree, by the user on the Mac or the Herdr mobile app in a managed
orchestrator session:

1. Ask the agent for a new space. It lists the projects, says to type
   `/new-space <project>`, and creates nothing.
2. Type `/new-space` with no project. The projects appear in a notification.
3. Type `/new-space ai`. A space opens in the desktop app under `ai`, labelled
   by a new adjective-animal branch.
4. In that space, the checkout sits on the freshly fetched `origin/main`, and
   `hc get` shows the launcher argv.

What cannot be verified headlessly before merge: a real `space.new` in the
running app, real git over `child_process` against a remote, and Pi's handling
of a minutes-long command handler; the PR/MR lists these as unverified until
the manual run. Any pre-merge AX exercise uses an isolated HOME and runtime
root, and the live runtime stays untouched.

## Delivery boundary and risk

The measured diff against `main` is 19 files and 3,000 changed lines at most
(the plan about 730), above the 15-file and 1,500-line targets and within the
30-file and 3,000-line return-to-Plan threshold. It stays one change because
the script, its command, the denial that keeps it from agents, the shared
extraction and the skill form one behavior: any one alone leaves an unenforced
route, no creating path, a skill pointing at nothing, or code without its
consumer. The PR/MR records this rationale.

Files 16-19 in the table are review repairs or repository gates. Deviation:
`pnpm run charter:validate` requires a behavior change to touch RED/GREEN-named
tests, so the RED hook-registration and a new GREEN skill-rule-eval test name
were extended for this feature.

| # | File | Change |
| --- | --- | --- |
| 1 | `.agents/plans/herdr-new-space.md` | this plan |
| 2 | `herdr-app/mods/projects-edit/edit.js` | `ORCHESTRATOR_ARGV`, `newProjectSpace`, `newWorktree`'s `failure` signal and `attempted` annotation |
| 3 | `herdr-app/mods/projects-edit/main.js` | call sites, drop `PI` |
| 4 | `skills/herdr-new-space/SKILL.md` | new |
| 5 | `skills/herdr-new-space/scripts/new-space.ts` | new, about 480 lines |
| 6 | `hooks/pi/new-space.ts` | new, about 160 lines |
| 7 | `hooks/pi/enforcement.ts` | register the command, extend `Pi` |
| 8 | `hooks/pi/policy.ts` | `findNewSpaceCreation` (executing forms only), the shared `packageSubcommand` scan, `isOrchestratorRole`, and the `toolDenial` call |
| 9 | `skills/herdr-orchestration/references/workflow.md` | the command, the denial and its residual gap |
| 10 | `ax.config.json` | one skill name |
| 11 | `tests/unit/five-mode-cutover.test.ts` | one name |
| 12 | `evals/skills-rules/scenarios.ts` | one scenario |
| 13 | `tests/unit/herdr-projects-edit.test.ts` | helper, probe-failure and failed-add tests |
| 14 | `tests/unit/herdr-new-space.test.ts` | new: script, budget, command and policy |
| 15 | `docs/ax.md` | one paragraph |
| 16 | `hooks/shell-command.ts` | `unwrap` returns `splitArgs` |
| 17 | `tests/unit/workflow.test.ts` | the `workflow.md` sentence |
| 18 | `tests/unit/hook-registration-contract.test.ts` | RED test name and the two new non-hook paths |
| 19 | `tests/unit/skill-rule-eval-contract.test.ts` | GREEN coverage test for the skill |

Tasks, in order: (1) record the preflight observation; (2) extend `edit.js`
and update `main.js`, with existing mod tests unchanged; (3) write the script
and tests by the preflight rule; (4) add the command, its registration and the
policy check with tests; (5) write the skill, registration and docs; (6) run
`writing-skills`, commit through native hooks, and report.

Risks:

- **The installed mod path is a runtime dependency.** Until the post-merge
  sync, or with a user-edited or missing app home, the script stops with the
  "old mod" or missing-mod message.
- **The desktop window must be running.** The preflight refuses before
  creating anything; if the app quits later, the space message names the worktree.
- **An outcome can be ambiguous.** A timeout or dropped connection can follow
  a successful mutation; exit 3 names the inspection command and nothing
  retries, so a lost response never doubles a worktree or space.
- **The handler is long-running.** It notifies first, refuses a second run and
  stops at 21 minutes; Pi's behavior while awaiting it is unverified.
- **Mod reload and ESM.** A running Herdr may keep the old `projects-edit`
  until it reloads mods, which the script does not depend on; Node must detect
  ES module syntax in `edit.js`, which the first proof covers.

Rollback: revert through a normal PR/MR and sync from `main`, which removes the
skill, command and denial. Created worktrees and spaces stay ordinary; AX
keeps installed mod files, and sync replaces `edit.js` with the reverted one.
