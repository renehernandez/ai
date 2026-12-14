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
6. installs Pi's configured packages and pre-downloads its provider extensions
   (`vp run pi:packages-install <profile>`).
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
and `runtime.retiredSkills`. `runtime.retiredInstructionLinks` removes only
named dangling instruction symlinks. Each machine stores one selected profile in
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

Both profiles set Pi's startup defaults in `~/.pi/agent/settings.json` to
match the coordinator route: Opus 5.5 at `medium` thinking.

- `personal`: `claude-bridge/claude-opus-5-5`
- `work`: `fs-gateway/global.anthropic.claude-opus-5-5`

Only `personal` manages `~/.pi/agent/claude-bridge.json` for the Max plan.
Switching to `work` leaves that file in place. On `work`, the workstation
still registers the `fs-gateway` provider in `~/.pi/agent/models.json` and
handles authentication. AX does not manage credentials or unrelated Pi settings.

Both profiles configure the Pi shell guard extension, the pinned MCP and web
search packages, and [display defaults](#pi-display-defaults). Global
`runtime.configs.piModels` overrides the `contextWindow` of `gpt-6.2-sol`
and `gpt-6.1-terra`. It also adds `gpt-6.3-astra` to the built-in
`openai-codex` provider's `models` array because Pi 1.7.0 lacks that model.
Astra uses the same ChatGPT subscription sign-in as Sol and Terra.

Pi settings at `~/.pi/agent/settings.json` and model configuration at
`~/.pi/agent/models.json` both use JSON `managedPaths`.
Each entry names a path and value. An object or array at that path is replaced
as a whole; other JSON values survive, although formatting may change.
`expandHome: true` expands strings beginning with `~/` within that entry.
`merge: "append-unique"` keeps unowned array entries and ensures the declared
entry or list of entries is present once. Object entries match by their full
value unless the leaf sets `key`. The Codex model list sets `key: "id"` so AX
replaces the matching model without touching other models. An optional
`replaces` removes a named obsolete entry without touching others. Both
profiles replace the retired `side.ts` settings entry with the shell guards.

Pi sees an 840,000-token context window for Sol, Terra, and Astra. For Sol
and Terra, this overrides the catalog's 500K window. Astra's output limit is
128,000 tokens. When automatic compaction is enabled and no per-model or
global `compaction.reserveTokens` override exists, Pi uses a 16,384-token
reserve. It checks between turns and compacts once estimated context passes
about 824K. This is a Pi setting, not a guarantee of what the provider accepts.
Terra's Codex input cap is not documented. One turn can still overflow, and Pi
only attempts a compact-and-retry for recognized overflow when automatic
compaction is enabled.
AX manages neither `compaction.enabled` nor `compaction.reserveTokens`.
The unscoped commands do not compare contents, so use `vp run ax configs status`
and `vp run ax configs validate` to detect drift in these leaves.

AX no longer manages Herdr configuration.

## Use Pi with Orca

Open a regular Pi chat in Orca with the AX-synced Pi agent directory. Shared
instructions route it to [Commander](../hooks/pi/prompts/commander-interactive.md), which
keeps the design in your workspace and asks you to confirm Fast, Standard, or
Toil. No bot or tracker is required. Commander starts an opposing-model design
review before starting delivery. For each authorized PR or MR, Commander
starts a supervised coordinator in a dedicated Orca worktree with the approved
scope and mode. Explicitly dispatched workers keep their assigned roles. The old
[`SOUL.md` entry](../hooks/pi/prompts/commander.md) stops without starting
Commander.

The implementer publishes and requests hosted review. The coordinator follows
the pushed head and sends repairs. Standard uses a plan and starts its review
alongside implementation. Fast and Toil use a brief and no plan review. Choose
Toil for mechanical work such as a patch bump, pin, image tag, or rename and
its direct references. The brief names live pipeline effects found by reading
CI config. A version-only bump doesn't change how CI or deployment works, even
if it updates a deploy manifest. Stop and ask to switch modes if work goes past
the mechanical edit and its direct references, tests fail, or the change is
[risky](../hooks/README.md#managed-pi-roles). Commander
reconciles dependencies after the coordinator reports an authorized merge
and its post-merge result. If you merge externally, resume Commander so it can
verify the merge. Use Orca's workspace removal UI for authorized cleanup. AX
does not provide a cleanup command.

The [role assignments](../hooks/pi/routes/roles.json) name model families and
effort for `standard`, `fast`, `toil`, and `shared` roles. AX resolves each slot
through `hooks/pi/routes/<profile>.json` and writes `alias` (family and effort)
and `route` (provider, model ID and effort) to `~/.agents/hooks/pi/routes.json`.
For example, `standard.plan-review.anthropic` routes a plan by an Anthropic
author to Astra. Dispatchers pass the resolved `provider/id` and effort to Orca
and honor user overrides. See [managed Pi roles](../hooks/README.md#managed-pi-roles)
for review lenses and dispatch.

| Role | Standard | Fast | Toil |
| --- | --- | --- | --- |
| Coordinator | `opus:medium`, or `astra:medium` | `sonnet:high` | `sonnet:high` |
| Implementer | `sol:high`, or `astra:high` on request | `sol:high` | `sol:high` |
| Plan review | `astra:medium` for Anthropic authors; `opus:medium` for OpenAI authors | None | None |
| Code review | `opus:medium` and `terra:high` | `opus:medium` | `sonnet:high` |
| Security review for risky changes | `sonnet:high` | `sonnet:high` | Stop and ask to switch |

Commander design review uses the Standard plan-review routes in every mode.
The shared read-only second opinion defaults to `fable:medium`. The
`sol:medium` reviewer route is used only on request.

Authenticate `openai-codex` with your ChatGPT account. Personal Claude routes
use the pinned `pi-claude-bridge@0.13.0`. On the managed Max plan, every
Claude bridge route uses its 1M context, included in the plan without Extra
Usage. Work uses the local `fs-gateway` Converse provider in
`~/.pi/agent/models.json` with the exact IDs in the work map. The Fullscript
gateway authenticates via Cloudflare WARP; use the literal `gateway` as the
provider's placeholder key. Set each gateway model's Pi context to 1,000,000
tokens and output limit to 64,000 tokens. AX manages no credentials.
Validation does not prove that a model is usable or that a session completed.

Pi handles project trust normally. Use Pi's `/trust` if the project needs its
local skills, settings, prompts, or extensions. Approve any required project
MCP server or script tool yourself before workers need it. The role prompts
are advisory; the shell guards load from the user settings in ordinary Pi
sessions, including Orca workers. The old launcher-provided copy commands
are not loaded.

Both profiles pin `pi-web-search@1.7.0` in Pi's packages. By default the
package reads `~/.pi/agent/web-search.json`. AX creates it with
`openai-codex/gpt-6.1-terra` only if missing; it leaves an existing file
alone. The default search model requires the operator's Codex login. Do not
send secrets or repository text in search queries.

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

The shim manages only the `~/.local/bin/ax` executable entrypoint. It records
the absolute Node path used at installation instead of picking up Node from
the invoking repository's `PATH`.

If the shim predates this behavior or the recorded Node is no longer available,
run `vp run ax shim install` from the AI repository with its pinned Node.

## See also

- [Hook runtime](../hooks/README.md)
- [Repository agent instructions](../AGENTS.md)
