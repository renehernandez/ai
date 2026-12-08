# AX CLI

`ax` synchronizes shared local Agents Experience assets from this durable AI
repository. Inside this repository, put a developer-installed `vp` on `PATH`
(see [Project Commands](../rules/project-local.md#project-commands)) and run:

```bash
vp run ax <command>
```

From another project, use the managed `~/.local/bin/ax` shim. The shim keeps the
durable AI repository as its source/config root. Repo-local scopes such as
OpenSpec target the current working directory.

## Set up a machine

On macOS with Homebrew installed, set up or refresh the whole AI toolchain from
the clean `main` checkout:

```bash
bin/bootstrap personal
```

Use `work` for the work profile. The script is safe to re-run and stops at the
first failing step, naming it. In order, it:

1. installs the `Brewfile`: mise, plus the Herdr and Claude Code apps.
   Homebrew does not pin these; they update to the latest release.
2. installs herdr-core (`hc`) into `~/.local/bin` with its vendor installer
   when `hc` is missing or older than the recorded minimum. The installer
   verifies the release checksum and Apple code-signing identity; bootstrap
   downloads it to a temporary file instead of piping it into a shell. It then
   requires `~/.local/bin` on PATH and a working `hc server status`.
3. installs this repository's mise tools and runs `mise run setup`.
4. installs the `ax` shim and runs `ax sync --profile <profile>`. This also
   writes the pinned Node, pnpm, Pi, and OpenSpec versions into
   `~/.config/mise/config.toml`.
5. installs those global mise tools.
6. installs Pi's configured packages and pre-downloads the managed launcher's
   pinned extensions (`pnpm run pi:packages-install <profile>`).
7. runs `ax validate` and checks that Node, pnpm, Pi, and OpenSpec run at
   their pinned versions. It fails when another copy shadows a pin, such as a
   global npm package inside a mise Node install, and lists any other copy on
   PATH, each with a suggested removal command. It never uninstalls anything.

Afterwards, run `hc server restart` after any PATH change (running terminals
keep going), and sign in where needed: Claude Code and Pi's `/login`. To change a version,
edit its pin (`runtime.configs.mise` in `ax.config.json`, the repo
`mise.toml`, or `packageManager`) and re-run bootstrap from `main`. pnpm is
pinned in all three places; a unit test keeps them in agreement.

## State model

Tracked `ax.config.json` is authoritative for available profile definitions,
source refs, exact targets, instructions, hooks, managed tool-config leaves,
and `runtime.retiredSkills`. Each machine stores one selected profile in
`<runtime-root>/selected-profile.json`; that profile controls both installed
assets and workflow policy.

AX replaces declared targets on every sync and leaves unrelated filesystem
paths untouched. It stores a disposable remote-source cache under
`~/.agents/runtime/cache` and temporary recovery journals plus verified backups
under `~/.agents/runtime/transactions` and `~/.agents/runtime/backups`.

## Synchronize runtime profiles

Initialize a machine by selecting one available profile:

```bash
vp run ax sync --profile personal
```

The selection is persisted locally. Later syncs reuse it:

```bash
vp run ax sync
```

Switch profiles explicitly with `vp run ax sync --profile work`. AX builds the
new candidate before mutation, removes paths owned only by the previous
profile, and commits the new selection last. A failed switch restores the
previous profile-owned runtime and selection. An uninitialized sync never
chooses a profile or contacts a profile source.

Scoped synchronization uses the same config without initialization state:

```bash
vp run ax skills sync
vp run ax instructions sync
vp run ax hooks sync
vp run ax configs sync
```

Each distinct configured source/ref pair resolves once per invocation. Every
selected entry from that source uses one immutable snapshot, preventing mixed
source versions inside one candidate. AX validates the full temporary candidate
before replacing exact live targets. If a run is interrupted, run sync again.

## Inspect local state offline

Status and validate are offline, read-only commands. They perform no network
access, source fetch, or target mutation.

```bash
vp run ax status
vp run ax validate
```

Status reports source/config roots, cache state, the selected profile,
missing targets, invalid links, and retired paths that remain present. Validate
checks the same structural contract and exits non-zero on findings. Neither
command compares file contents or proves remote-ref freshness. Run sync to
restore authoritative content and resolve current remote refs.

When offline inspection includes OpenSpec, AX locates the configured
`openspec` executable or the first executable on `PATH` through filesystem
checks. Status and validate never execute that CLI or probe its version. Only
`ax openspec sync` runs `openspec --version`.

Scoped `skills`, `instructions`, `hooks`, and `configs` status/validate
commands apply the same offline boundary to one surface.

The `configs` scope compares tracked leaf values with the local tool config.
`configs validate` additionally runs each tool's validator against a temporary
candidate home. It does not mutate the target.

## Synchronize managed tool configs

`runtime.configs` owns selected values inside mixed machine-local config files.
A profile may declare its own `configs` in the same shape; sync, status and
validate apply the global declarations plus the selected profile's. A tool
declared both globally and by the selected profile is an error, and a profile
that omits a tool leaves that file to the machine.

Parent tables are grouping only. AX preserves every unowned value and unowned
source text, including project trust entries, plugins, MCP servers, providers,
and machine-specific paths. Do not hand-edit a managed config leaf; change its
tracked value in `ax.config.json` and run:

```bash
vp run ax configs status
vp run ax configs sync
vp run ax configs validate
```

Status reports each missing or differing leaf. Sync starts from the existing
file, constructs a source-preserving candidate, parses the complete TOML,
runs the tool's validator against the candidate, verifies that the original
bytes have not changed, and uses a recoverable transaction. A matching file
is not rewritten. Validate is read-only and requires both convergence and a
successful validator run.

`runtime.configs.mise` manages the `[tools]` pins in
`~/.config/mise/config.toml`, leaving other tools and comments
untouched. Keys outside the bare-key set, such as
`"npm:@earendil-works/pi-coding-agent"`, are written quoted. Its validator runs
`mise ls --global --offline` against the candidate with isolated mise
directories and requires mise 2026.11.0 or newer, because older releases read
the live config instead of the candidate.

A missing config is ordinary drift; sync creates the minimum managed document.
AX rejects alternate targets, symlinked config paths, unsafe parent paths,
ambiguous TOML representations, validator failures, and concurrent target
changes without replacing the original file.

Only the `personal` profile manages the Claude bridge settings:
`profiles.personal.configs` sets `~/.pi/agent/settings.json` and
`~/.pi/agent/claude-bridge.json` for the Claude bridge on the Max plan. The
`work` profile manages three Pi settings leaves: the plain-Pi `/side` entry in
`extensions` (see [Side sessions](#side-sessions)), `hideThinkingBlock`, and
`quietStartup` (see [Pi display defaults](#pi-display-defaults)). Both
profiles manage only
one model leaf per GPT route model through global `runtime.configs.piModels`:
the `contextWindow` of `gpt-6.2-sol`, `gpt-6.2-astra`, and `gpt-6.1-terra`
under `providers.openai-codex.modelOverrides`. Each work workstation still
owns every other Pi provider and model setting, such as Claude through
Cloudflare AI Gateway. Switching a machine to `work` leaves
earlier bridge values in place.

Pi settings use JSON `managedPaths` at `~/.pi/agent/settings.json`; the GPT
route model overrides at `~/.pi/agent/models.json` use the same form.
Each entry names a path and value. An object or array at that path is replaced
as a whole; other JSON values survive, although formatting may change.
`expandHome: true` expands strings beginning with `~/` within that entry.

The GPT route models report an 840,000-token context window instead of the
catalog's 500K (Sol, Terra) or 272K (Astra). When automatic compaction is
enabled and no per-model or global `compaction.reserveTokens` override exists,
Pi compacts with its default 16,384-token reserve once estimated context
passes about 824K, checked between turns. For Sol and Astra, that is below the
839,684 input tokens verified live and their documented 922K input cap.
Terra's Codex input cap is not documented. The threshold is not a guarantee:
one turn that adds more than the remaining room can still overflow. Pi attempts
its single compact-and-retry for a recognized overflow only when automatic
compaction is enabled. AX manages neither `compaction.enabled` nor
`compaction.reserveTokens`. Unscoped `ax status` and `ax validate` do not
compare contents, so use `vp run ax configs status` and
`vp run ax configs validate` to detect drift in these leaves.

`runtime.configs.herdrTemplates` owns the `ax-*.md` files in
`~/.config/herdr-core/templates`: one planner template per planner
route (`ax-plan` on the default route) and one per consult role.
AX generates each from the selected profile's route table, so a person can start
`hc run ax-plan "task"` on exactly a tracked route. Each template has
an empty body, because herdr-core sends a nonempty body as a first prompt.
An `ax-*.md` file that the selected table no longer generates is stale:
status reports it, and sync deletes it unless it changed during the run.
Other templates in that folder are unowned.

### Herdr app projects sidebar

Two targets install a personal Herdr app sidebar that groups spaces into
projects. `runtime.configs.herdrApp` owns, whole, each file under `herdr-app/`
in this repository at the same path below `~/.config/herdr-app`:

- `mods/projects/`: the sidebar. A project is one local git repo, named after
  its folder, and lists the spaces open in its main checkout or its linked
  worktrees. Every other space is under **Other**.
- `mods/projects-edit/`: the Projects dialog, the sidebar's menus and New
  space. New space in a project (its `+`, its menu or the header `+`) fetches
  `origin` and adds a worktree on a random adjective-animal branch cut from
  the default branch, under `worktrees.directory` from Herdr's `settings.json`
  (default `~/.herdr/worktrees`), then opens a space there. Closing a space
  never deletes its worktree. `cmd-k cmd-s` opens the New space chooser:
  press `1`–`9`, or move with the up and down arrows and press Enter, to
  pick the project. Every space these mods create starts the managed
  planner in its shell, as `hc run ax-plan` does, on the default
  planner route of the selected profile. The tab menu's Terminal row
  still opens a plain shell, and its Pi row starts the managed planner
  through `herdrPrograms`.
- `layouts/projects.json`: a copy of Herdr's `main` layout with the `spaces`
  block showing the `projects` mod instead.

Where the sidebar is out of reach, such as the Herdr mobile app, type
`/new-space <project>` in a managed Pi planner session for the
`cmd-k cmd-s` result. The command runs the `herdr-new-space` skill's script,
which reuses `projects-edit`'s `newProjectSpace`; `/new-space` alone lists the
projects, and the skill only lists them and points at the command. It needs the
desktop app running on the Mac and the installed mod and skill files, which a
sync after merge installs. An exit 3 or "outcome unknown" message means inspect
with the commands it names, not retry.

Status reports a changed or missing owned file as `content` drift, and sync
replaces it, just as with `herdrTemplates`. AX never deletes: a file removed
from `herdr-app/` stays in the Herdr home until you delete it by hand. Source
may name only files in mod folders Herdr doesn't ship and layouts Herdr
doesn't ship. Sync refuses anything else.

`runtime.configs.herdrKeys` manages three JSON paths in
`~/.config/herdr-app/keys.json`. Keep cmd held for both keys of a sequence.

- `global."cmd-k cmd-p"` = `"mod.open:projects-edit"`: toggles the Projects
  dialog.
- `global."cmd-k cmd-s"` = `"projects.new_space"`: opens the New space
  chooser. Herdr delivers the command to the shown `projects` sidebar, so the
  key works only while the `projects` layout shows.
- `global."cmd-n"` = `{"command": "space.new", "args": {"argv": ["sh", "-c", "exec node \"$HOME/.agents/hooks/pi/launch.ts\" planner"]}}`:
  a plain new space, in the focused terminal's folder, that starts the
  managed planner. `sh` expands `$HOME` because Herdr passes argv
  unexpanded, and the launcher picks the route from the installed route
  table.

Every other key stays as it is. AX never removes a key it stops
managing, so a `cmd-k p` left by an earlier sync stays until you delete it by
hand. Once `keys.json` is edited, Herdr stops upgrading its default
shortcuts in it. When `keys.json` is missing, status and validate report drift
and sync does not create the file. A file with only these keys would replace
Herdr's whole default key table, so start Herdr once to create it, then sync.

`runtime.configs.herdrPrograms` manages one JSON path in
`~/.config/herdr-app/programs.json`: `programs.pi.run` = the same `sh -c`
launcher argv as `cmd-n`. Herdr's agent menus, its own and the tab menu's,
start Pi with that argv, so every Pi started from Herdr is the managed
planner. Herdr merges `programs.json` into its built-in program table
entry by entry and field by field, so every other program and every other Pi
field stays Herdr's. Sync creates the file when it is missing. The override
also applies to Pi started on another Herdr machine, which then needs AX
synced there. Herdr's installed check now finds `sh`, so the menus list Pi
even where Pi or the launcher is missing; starting it then fails with an
error in the terminal.

These files are never AX targets:

- Herdr's own data: `projects.json` (your projects, written by the sidebar and
  the dialog, shaped `{ "projects": [{ "path": "~/x" }] }`), `settings.json`,
  `shared.json` and `layouts/.state/`. A `projects.json` from before
  single-folder projects (with `name` and `repos`) is invalid and blocks saves:
  delete it and add each repo again with New project….
- Herdr's shipped mods and layouts, and the files Herdr writes into mod
  folders (`jsconfig.json`, `gpui-kit.d.ts`, `herdr.d.ts`).

After the first sync, show the sidebar once: run
`layout.switch {name: "projects"}`, or pick the layout in Herdr. Herdr
remembers the shown layout in `shared.json`, so sync never switches it.
Rollback: `layout.switch {name: "main"}`, `cmd-shift-l`, or
`ctrl-alt-shift-escape` brings back Herdr's own sidebar at once, and a later
sync does not undo that.

The `projects` mod is derived from Herdr 0.1.16's shipped `spaces` mod
(Apache License 2.0; the license and a change notice are in the mod folder),
and the layout copies that version's `main` layout. Neither follows Herdr
upgrades. When an upgrade changes the `spaces` mod, the `main` layout or the mod
API, re-derive both in a follow-up change. Until then, switch back to `main` if
the sidebar misbehaves. Herdr keeps the last working copy of a mod running when
a new one fails to load, and writes the error next to it.

Role routes live in one table per profile, `hooks/pi/routes/<profile>.json`.
Every table lists the same roles and labels; only each role's provider and
model may differ. Hook sync installs the selected profile's table as
`~/.agents/hooks/pi/routes.json`, which the launcher and workflow runner read
and the templates derive from. Change a route in its profile's table, in source.
The `work` table starts as a copy of `personal`. Credentials, sessions
and Pi's `auth.json` are never AX targets. Top-level sync applies configs,
instructions, skills, hooks and selected profile through the same runtime
transaction. Use it for migrations that change both routes and their adapters.

## Use Pi with herdr-core

[Set up a machine](#set-up-a-machine) installs Pi, herdr-core, and the Herdr
app. Authenticate Pi's
`openai-codex` provider with your ChatGPT account. This repository does not
supply or synchronize credentials. The managed launcher targets Pi 1.7.0 with
the pinned pi-mcp-adapter 7.0.0 and pi-claude-bridge 0.13.0. Older adapter releases do not support Pi 1.x.
Planner and side sessions load the pinned pi-web-search 1.7.0.
Planner, orchestrator, and side sessions load the pinned pi-copy-message 4.0.16,
which provides `/copy-message` and `/copy-user`. Other managed roles refuse an
`npm:pi-copy-message` spec passed with `-e`. AX does not load the package in
unmanaged `pi` sessions: install it with `pi install` to keep it, or pass
`-e npm:pi-copy-message@4.0.16` for one launch. Pi keeps one `-e` cache slot
per package name, so
launching any Pi session with `-e npm:pi-copy-message@<other version>`
replaces the preloaded copy. Afterwards, rerun
`vp run pi:packages-install <profile>` and confirm the cached
`package.json` `version` is `4.0.16` before the next managed session.

Bootstrap pre-downloads these packages, so a cold download does not consume the
wrapper's 60-second startup deadline. After changing a pin, run
`vp run pi:packages-install <profile>` before the next managed session.

On its first start the adapter adds `-builtin:mcp` to `extensions` in
`~/.pi/agent/settings.json`, so Pi's built-in MCP does not run next to it.
AX does not own that value and preserves it.

If startup times out, inspect the package installation before requesting a new
session. The workflow does not retry a failed launch automatically.

After the migration is merged, use the clean default-branch source:

```bash
vp run ax sync --profile personal
vp run ax validate
```

Use `work` instead of `personal` for work instructions. Shared role assignments
in [`hooks/pi/routes/roles.json`](../hooks/pi/routes/roles.json) reference model families. Each profile map
at `hooks/pi/routes/<profile>.json` resolves families to exact provider and model
IDs. Editing a family mapping upgrades every role that uses it in that profile.
That role table sets the model choices and effort for each role.
Personal uses the Claude subscription bridge. Work uses the `fs-gateway`
Bedrock provider. Both use `openai-codex` for OpenAI models.
Reviewers are read-only and receive no MCP. Route
changes apply to new sessions; existing sessions keep their launch
configuration.
If a saved workflow still points to a previous route, initialize a new workflow
before launching more workers. The old launch argument `plan` is refused.
If an `ax-plan` template still passes it, sync from the merged default branch
to regenerate the template; the template name stays the same.
After the post-merge `ax sync`, relaunch any planner session started as `plan`:
the updated policy rejects its old contract on `/reload` or on restart with
that contract.

A new Herdr space starts `planner` on its default route, as does
`hc run ax-plan "task"`. Use `/model` to switch to the other listed route.
The planner is a session role, not a lifecycle mode. It loads the skills that
match the request. In Explore it reports findings in chat without writing and
can use [`web_search`](#web-search) for current evidence. It writes a plan in `.agents/plans/`
only in Plan, after settling material decisions in conversation. It can ship a
small change when asked and allowed by repository policy. Type `/orchestrate`
followed by the plan path and any standing orders to launch the
[light workflow](../skills/herdr-orchestration/references/workflow.md) in a
new tab in the same space. The orchestrator runs one review per phase, then
publishes Ready and follows required hosted feedback. Workers are hidden sub-agents under the orchestrator's Herdr tab. To
see one, use the `agents` mod, `terminal.peek`, or Cmd-click its address. To
give it a pane, use `terminal.keep`. To hide a kept one, including workers
launched before this change, use `terminal.park`. A workflow watcher wakes the
orchestrator through its managed Pi
extension while work is in flight, without typing into its terminal, so you do
not need to ask for status and an unsent draft is never submitted. You do not
choose a model each time a reviewer or implementation worker starts.

### Use Herdr Mobile

AX owns no relay, pairing, or SSH configuration. To reach a Mac from Herdr
Mobile:

1. Enable **Remote Login** in macOS System Settings > General > Sharing.
2. Authorize an SSH key for your account; do not use password login.
3. Reach the Mac over Tailscale or the local network.
4. Add the machine in Herdr Mobile with that address and key.

If a work-machine policy forbids Remote Login, desktop and orchestration still
work; only mobile access is lost on that machine.

Two consult roles, named so a model swap only edits the route table, give
advice: `consult-primary` and `consult-secondary`. Ask the orchestrator to
"ask the primary consult", "get both consults' advice", or name a
model such as "ask Fable"; it runs the runner's `consult` action and passes the
advice to the user. Consults never block review or handoff. Start an advisory
session directly with `hc run ax-consult-primary "question"` or
`hc run ax-consult-secondary "question"`. These sessions can read files and
use MCP for research; they have no shell or write tools and launch no workers.

Managed launches require Node 26, Pi on PATH, and the synchronized mandatory
adapter. Nonreview roles explicitly load the pinned MCP adapter, and Claude-model
roles on personal also load the pinned bridge despite disabled extension discovery; a first launch can
require package download. On the managed Max plan, every Claude bridge route
uses its 1M context, included in the plan without Extra Usage. Bridge authentication remains in the operator's
Claude profile. Bridge launches reject alternate billing environment settings.
Work bootstrap skips the Claude Code cask and the managed bridge preload.
Pi still updates packages already configured by the operator. Work Pi needs a local
`~/.pi/agent/models.json` with the `fs-gateway` Converse provider and the exact
Bedrock IDs in the work map. The Fullscript gateway authenticates via Cloudflare
WARP. Use the literal `gateway` as the Pi provider's placeholder key.
Managed gateway launches preserve AWS settings for shell tools and MCP servers.
Set each `fs-gateway` model's Pi context to 1,000,000 tokens and output
limit to 64,000 tokens. AX manages the GPT route models' context window
separately; see
[Synchronize managed tool configs](#synchronize-managed-tool-configs). Pi uses its normal context compaction when the context fills.
AX manages no credentials.
Reviewers only receive read/search tools.

Managed launches follow the project trust you save with Pi's `/trust`, kept in
`~/.pi/agent/trust.json`, where the closest saved folder decides. In a trusted
folder every managed role loads the project's skills, settings, prompt
templates, and system-prompt files, and Pi installs packages that project
settings list. In any other folder, none of those load. Managed launches never
load project or package extensions, so a trusted project cannot bypass the
managed policy. User skills and `AGENTS.md` files load either way.

The launcher decides trust before Pi starts, because a worker cannot answer
Pi's trust prompt. Trust changes apply to new sessions.

The Herdr projects sidebar trusts Herdr projects for you. When it starts or
reloads, it trusts each project's main checkout and the worktrees root
(`worktrees.directory`, default `~/.herdr/worktrees`), so every Herdr
worktree is covered. Trusting the root trusts anything placed under it. A
saved "Do not trust" stays, and the sidebar warns about it. A folder that is
`/`, your home folder, or above it is skipped with a warning, whether it is a
main checkout or the root. The sidebar always writes `~/.pi/agent/trust.json`,
even when `PI_CODING_AGENT_DIR` points elsewhere. Trust any folder outside
Herdr projects and the root by hand with `/trust`.

In a trusted project, the MCP adapter asks before it starts a project
`.mcp.json` server or script tool you have not approved. Approvals cover
every worktree of the repository, so answer the question in the orchestrator.
A worker that meets an unanswered question fails its launch after 60 seconds.

Direct unmanaged `pi` launches outside Herdr do not acquire the managed
wrapper's guarantees.

### Pi display defaults

Both profiles set two display leaves in `~/.pi/agent/settings.json`:

| Managed leaf | Value | Effect |
| --- | --- | --- |
| `hideThinkingBlock` | `true` | Thinking blocks are hidden. Press `Ctrl+T` (`app.thinking.toggle`) to show them. |
| `quietStartup` | `"header"` | The startup header keeps the Pi version and key hints. Pi hides the model scope line and the loaded-resource listing. |

AX does not use `quietStartup: true`, because that also hides the key hints.

These leaves are Pi's global defaults for sessions that use the default agent
directory, so plain Pi sessions on the machine get them too. A session started
with `PI_CODING_AGENT_DIR` pointing elsewhere reads that directory's settings
instead. A trusted project's `.pi/settings.json` can override them.

In a default-directory session, `Ctrl+T` changes the global preference, not
only the current session. Later sessions start with the toggled value until the
next `vp run ax sync` sets `hideThinkingBlock` back to `true`.

To roll back, merge the revert. Config sync never deletes a managed leaf, so
the revert leaves both values in `~/.pi/agent/settings.json`. Remove or change
them by hand or with `/settings`.

### Side sessions

From any Pi session in a Herdr desktop terminal, `/side <question>` opens a
disposable, read-only Pi session in a new tab of the current space, named
`side: <slug>` after the question's first words. `/side` alone opens an idle
side session in a tab named `side`; repeated names get ` 2`, ` 3`. The side
session runs the `side` route from the role table in the same folder. It
answers from the worktree and from web search,
and its answer stays in its tab. Close the tab when you are done; it saves no
session and cannot be resumed.

A side session can only `read`, `grep`, `find`, and `ls` inside the worktree,
after following symlinks, and use `web_search`. It has no shell, edits, MCP, or
browser tools, refuses your own `!` commands, and refuses `/side` itself. Its
terminal is labelled `ax.role=side` without `ax.workflow`, so the workflow
runner never treats it as a worker. The question reaches the side session as a
launcher argument that the adapter sends as the first prompt after its
handshake; it is never typed into the tab, where a shell could read it.

`/side` reports `Opened tab "<name>"` once Herdr creates the tab. That does not
mean the session started: a launch failure shows its error line in the side
tab, which stays open, and a fast failure also shows a Herdr error toast.

Side sessions share the planner's [web search config and risks](#web-search).
When search fails, the side session says so and answers from the repository.

Managed sessions register `/side` through the adapter. Plain Pi sessions load
`~/.agents/hooks/pi/side.ts` from `extensions` in `~/.pi/agent/settings.json`,
which both the `personal` and `work` profiles append with `append-unique`,
keeping `-builtin:mcp` and every other entry. `/side` appears in sessions started
after `vp run ax sync`.

To roll back, run no `ax sync` between steps 1 and 3:

1. Merge the revert through a normal PR. The installed `side.ts` and the
   settings entry both remain, so plain Pi keeps working.
2. Delete the `~/.agents/hooks/pi/side.ts` line from `extensions` in
   `~/.pi/agent/settings.json` by hand. Config sync never removes it.
3. Fast-forward the clean `main` worktree to the revert, then run
   `vp run ax sync` and `vp run ax validate` from it. Hook sync then removes
   `side.ts` and the `side` route. Keep `web-search.json` if the planner still
   uses it.
4. Close open side tabs.

A successful config validation does not prove model availability or subscription
eligibility: the workflow rejects authentication, quota, provider, model-identity,
empty/truncated review-output, and missing-reviewer-evidence failures without a
billing or model fallback.

### Web search

Planner and side sessions share AX's `~/.agents/hooks/pi/web-search.json`,
installed from `hooks/pi/web-search.json`. The launcher passes it through
`PI_WEB_SEARCH_CONFIG` and refuses to start either role if the config is
missing or unreadable. The config pins a backend, `openai-codex/gpt-6.1-terra`,
independent of the conversation model. To switch backends, edit `provider` and
`model` in the source config and sync from the merged default branch. AX never
reads or writes `~/.pi/agent/web-search.json`.

Search can carry text out of the machine. A prompt injection in a file or web
page could put worktree content, including an untracked `.env`, into a query.
The planner and side prompts forbid this, but the rule is advisory: the launcher
does not inspect queries for sensitive content. Do not open a planner or side
session in a worktree whose secrets must not leave the machine.

## Synchronize repo-local OpenSpec

`ax openspec sync` converges missing, configured, and repairable partial state
in the invocation repository:

```bash
ax openspec sync
```

For missing or context-required state, interactive sync previews inferred
project context and asks for confirmation. Headless execution requires confirmed
context:

```bash
ax openspec sync --context-file ./openspec-context.md
```

Configured repositories retain explicit config review:

```bash
ax openspec sync --review-config
ax openspec sync --review-config --accept-config-changes
```

Config review shows the full effective proposal before authorization. When the
proposal does not specify `context` or `rules`, AX preserves those values from
the current valid project config instead of replacing them with defaults.

AX parses project config through a documented, fail-closed YAML subset:

- `schema` is a scalar;
- `context` supports literal (`|`) and folded (`>`) block scalars;
- `rules` is a mapping whose quoted or unquoted artifact keys contain lists, or
  an empty mapping (`{}`) when an artifact has no rules.

Unsupported YAML constructs and malformed values produce validation findings;
AX does not reinterpret them permissively.

Sync resolves the configured `openspec` executable or falls back to `PATH`,
probes and reports its version, and generates for Pi only. AX normalizes the
candidate before applying validated changes through a recoverable transaction.
The canonical skills live in `.agents/skills`, and the canonical commands live
in `.agents/commands/opsx`. The default Pi entrypoints link to those files from
`.pi/skills` and `.pi/prompts`, respectively.

In Pi, explicitly run `/opsx-apply`, `/opsx-archive`, `/opsx-explore`, or
`/opsx-propose`. Sync leaves unrelated prompts alone and refuses to replace a
regular file or unrelated link at a reserved prompt path. Top-level runtime
sync never changes repo-local OpenSpec state.

Use offline inspection after synchronization:

```bash
ax openspec status
ax openspec validate
```

Locally altered generated content is drift. Trigger metadata or prompts that
contradict the explicit-only invocation boundary are also drift. Status reports
these findings, validate fails, and the next authorized sync can regenerate the
managed assets.

## Prove changes without touching live runtime

Before merge, run AX behavior only with isolated HOME, cache, skill,
instruction, hook, profile, and config roots. Feature branches, dirty source,
and disposable worktrees cannot target canonical live runtime roots.
`--runtime-root` does not redirect managed tool configs such as
`~/.config/mise/config.toml`; config proof therefore requires an isolated HOME
and an isolated runtime root. AX rejects an
unverified source that points either surface at the operating system user's
live home.

After merge, verify the clean merged default branch source matches the hosted
default branch. Then run live `ax sync`. Candidate construction and structural
post-sync validation form the activation gate.

## Manage the shim

Shim lifecycle is distinct from runtime synchronization:

```bash
vp run ax shim install
vp run ax shim status
vp run ax shim uninstall
```

The shim manages only the `~/.local/bin/ax` executable entrypoint.

## See also

- [Hook runtime](../hooks/README.md)
- [Repository agent instructions](../AGENTS.md)
