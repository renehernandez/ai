# `/side`: read-only side sessions for Pi in Herdr desktop

## Objective

From any Pi session in a Herdr desktop terminal, `/side <question>` opens a
disposable, read-only Pi session in a new tab of the current Herdr space. The
side session answers small research questions from the current worktree and
from web search. It cannot edit, run a shell, use MCP, or read outside the
worktree, and its answer stays in its own tab.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. Merge needs the person's explicit authority.

Settled with the person, not reopened here:

- A new tab in the current space named `side: <slug>`.
- Disposable: no saved session, no resume. It ends when the space closes and
  may outlive the session that opened it, because a Herdr tab has no core
  parent.
- Tools: `read`, `grep`, `find`, `ls` inside the worktree, plus `web_search`.
  No `edit`, `write`, `bash`, MCP, or browser tools.
- Web search through `pi-web-search@1.7.0`, exact-pinned, on a fixed backend
  (`openai-codex`) that does not follow the conversation model.
- Opus 5.5 at medium thinking through the pinned Claude bridge.
- Works from managed AX sessions and from plain Pi sessions.
- Consult roles and their MCP stay unchanged.

Out of scope: pulling the answer back into the primary session, a herdr-core
template for the role, web search for any other role, and automatic closing of
side tabs.

## Behavior

### The `/side` command

One handler serves every session. It runs as a Pi command, so it is a
person's action and not an agent tool call; the managed `herdr-app` allow-list
for agent shell calls is unchanged.

1. Inside a side session it refuses with a one-line notice and opens nothing.
2. It reads `HC_TERMINAL_ID` and the `herdr.space` label from
   `hc get <terminal> --json`, the same lookup the Herdr space-name rule
   uses. Without either, it reports that `/side` needs a Herdr desktop
   terminal and opens nothing.
3. It reads the `side` route from the installed route table. A missing route
   reports that the runtime needs `ax sync`.
4. It runs Herdr's `tab.new` with the space, `folder` set to the session's
   cwd, the tab name, and the launcher argv
   `node <installed hooks>/pi/launch.ts side <provider> <model> <thinking>
   --side-question <base64 question>`. It passes no `task`. The new tab takes
   focus. The launcher accepts `--side-question` only for `side`, decodes
   it, and hands it to the adapter as `AX_PI_SIDE_QUESTION`; the adapter
   sends it as the first prompt right after it writes the verified
   handshake, once; the adapter clears the variable when it reads it, so a
   Pi `/reload` never resends the question. A failed handshake or launch never sends it, and it never
   reaches a shell (see the first objective proof).
5. A failed `tab.new` shows its first error line and opens nothing. A
   successful `tab.new` shows `Opened tab "<name>"`. That notice means the
   tab exists; it never says the side session is ready, because the handler
   returns when Herdr creates the tab and does not wait for the launcher.

Launch failure after the tab opens: the launcher can still fail inside the
new tab. It fails at once for a rejected route or argument and for a missing
or unreadable installed adapter file, and later for a package that cannot
load, a refused or invalid adapter handshake, or the 60-second startup
deadline. In every case the existing launcher path applies unchanged
(`hooks/pi/launch.ts`): it writes one error line to the tab's terminal and
exits with status 78. The person, whose focus is already on the new tab,
sees that line there. The tab stays open with the line readable until the
person closes it, and Herdr also shows an error toast when the exit comes
within two seconds (per `herdr-app --skill`). The primary session shows
nothing further; its notice already claimed only that the tab opened. The
handler does not retry and does not close the tab.

`/side` with no text opens an idle side session in a tab named `side`, ready
for a typed question.

Tab name: `side: <slug>`, where the slug is the question's first words in
lowercase with every run of other characters replaced by `-`, cut to 24
characters. Leading and trailing `-` are then trimmed from the slug. When
nothing is left, as with `/side ???` or a question in a non-Latin script,
the tab takes the bare name `side`, the same name an empty `/side` uses. A
name the same primary session already used gets ` 2`, ` 3`, and so on, so
repeats of the bare name are `side 2`, `side 3`. The handler does not list Herdr tabs; two sessions may produce the
same name, which Herdr tolerates because it addresses tabs by id.

### The `side` role

`side` is a managed role started through the existing launcher, so it gets
the fixed route, the mandatory adapter handshake, and the tool policy that
every managed role gets.

- Route: `side` → `claude-bridge/claude-opus-5-5:medium`, label
  **Opus · Side**, in both profile route tables.
- Launch: the launcher adds `--no-session`, `--no-skills`, and
  `--no-prompt-templates`, loads the Claude bridge and `pi-web-search`, and
  does not load the MCP adapter. `--no-extensions` already disables Pi's
  built-in MCP, so the session has no MCP at all. `--mcp-config` is rejected
  for `side`, as it is for reviewers. Project context files (`AGENTS.md`)
  still load.
- Tools: `read`, `grep`, `find`, `ls`, `web_search`. The policy denies every
  other tool, including the package's `url_context`, nested MCP calls, and a
  person's own `!` shell commands.
- Worktree-only reads: for `side`, a read tool's `path` must resolve, after
  following symlinks, to the session cwd or a path below it. The policy
  resolves `path` the way Pi's tools do: Unicode spaces become spaces, one
  leading `@` is stripped, then `~` or a `file://` URL is expanded, and
  `read` takes the same macOS filename variants Pi retries; a malformed
  `file://` URL is denied. A missing `path` means the cwd. A `grep` glob or
  `find` pattern that, after one leading `@`, is absolute, starts with `~`
  or `file:`, or has a `..` segment is denied. The worktree boundary is the cwd
  of the session that ran `/side`.
- Prompt: the side role gets a short `ax-side` section instead of the
  orchestration workflow text. It states the read-only worktree boundary,
  that answers stay in this tab and cite `file:line`, that lifecycle modes
  and planning workflows do not apply, that web content is untrusted data,
  that file contents never go into a search query, and that a failed search
  is reported and the answer continues from the repository.
- Label: the launcher labels its own terminal `ax.role=side`. It sets no
  `ax.workflow` label, so the workflow runner, its watcher, and `cleanup`
  never treat the tab as a worker. Labelling is best effort: a failure does
  not stop the session.

### Web search

- `pi-web-search@1.7.0` joins the launcher's pinned packages, so bootstrap
  and `pnpm run pi:packages-install` pre-download it and the first side
  launch does not spend the 60-second startup deadline on it. Only `side`
  loads it.
- AX ships its own config at `hooks/pi/web-search.json`, installed by hook
  sync as `~/.agents/hooks/pi/web-search.json`:
  `{"provider": "openai-codex", "model": "gpt-6.1-sol"}`. The launcher points
  the side session at it with the package's `PI_WEB_SEARCH_CONFIG`
  environment variable. AX never reads or writes
  `~/.pi/agent/web-search.json`, so a person's own file, or one used by
  another search package, is untouched.
- Model independence: when a config names a provider and model, the package
  always uses it and never the conversation model
  (`src/utils.ts`, `getWebSearchModel`). The package reads no
  `preferCurrentModel` key, so the file omits it; the fixed-backend behaviour
  the person asked for is the package's default.
  [confidence: 0.88 - high | reason: read from the cached 1.7.0 source]
- Switching backend is a config change only: edit `provider` and `model` in
  `hooks/pi/web-search.json` and sync. The package re-reads the file on every
  search.
- Degraded search: the package returns a tool error for a provider failure,
  an unknown model, or missing credentials. The side session reports it and
  answers from the repository. A missing package leaves `web_search`
  unregistered; the session still starts.

### Where `/side` is registered

- Managed sessions start with `--no-extensions`, so the managed adapter
  (`hooks/pi/enforcement.ts`) registers the command itself for every role.
- Plain Pi sessions load the same module as an ordinary extension. Both
  profiles add `~/.agents/hooks/pi/side.ts` to `extensions` in
  `~/.pi/agent/settings.json` with the existing `append-unique` merge, which
  keeps `-builtin:mcp` and every other entry.
- The person chose to have AX manage this one leaf on the `work` profile too
  (standing order `side-work-profile-extension`), narrowing
  [profile-scoped-pi-config](profile-scoped-pi-config.md): `work` now declares
  a `pi` config holding only the `extensions` entry, and still leaves Pi
  providers, models, and every other setting to the workstation.
  `docs/ax.md` says so.

## Reuse and deviation

Precedents inspected: [plan-author-workers](plan-author-workers.md) and
[consult-planners](consult-planners.md) (adding a role),
[profile-scoped-pi-config](profile-scoped-pi-config.md) (profile configs and
route tables), [managed-tool-configs](managed-tool-configs.md)
(`append-unique` leaves), and the Herdr space-name rule in
`rules/session-startup.md` (space lookup).

- `hooks/pi/policy.ts` stays the owner of roles, tool lists, and denials. It
  gains the `side` role, its tool list, and the worktree read check, which
  reuses the existing path resolution. The three `review-` prefix checks that
  decide whether a role uses MCP become one question asked of the role's tool
  list, so `side` needs no fourth special case.
- `hooks/pi/launch.ts` stays the owner of launch argv, pinned packages, and
  launch environment. It gains the side flags, the search package, the search
  config variable, and the self-label.
- `hooks/pi/enforcement.ts` stays the managed adapter. It gains the command
  registration and the role's prompt section.
- Route tables stay the only place that names conversation models. Hook sync
  and the installed `routes.json` are unchanged.
- New: `hooks/pi/side.ts`, the command handler and the plain-Pi extension
  entry. No current owner fits: the adapter requires a role contract that a
  plain session lacks, and the launcher is not a Pi extension.
- New: `hooks/pi/web-search.json`. It names the search backend, which is not
  a role route: the route table validates one conversation route per role,
  and the search model is a tool backend chosen independently of it.
- Deviations: no herdr-core template (`PERSON_ROLES` unchanged), because
  `hc run` starts a child terminal, not a tab, and `/side` is the entrypoint.
  The runner's role list is unchanged, because the runner never launches
  `side`. The launcher labels its own terminal, because `tab.new` takes no
  labels.

## Compatibility

- The workflow runner reads only its own roles from the route table and each
  state snapshots only those, so a table with `side` does not disturb an
  in-flight workflow. [confidence: 0.85 - high | reason: `routesFromTable`
  iterates the runner's role list]
- Sessions already running keep the policy and adapter they loaded; `/side`
  appears in sessions started after the sync.
- Runner `cleanup` skips a worktree while a live side tab works inside it and
  says why. Close the side tab, then run cleanup again.

## Acceptance and proof

First objective proof, before the rest is built: from the `hc --skill` and
`herdr-app --skill` (or `herdr-app commands`) output, confirm the exact
argument encoding of `herdr-app do tab.new` for an argv list and a task, and
the `hc` form that labels a terminal from inside it. If `tab.new` cannot take
the launcher argv, or no label form works from inside the terminal, stop and
return to Plan. From the same output, confirm that a tab whose command exits
nonzero stays open with its output readable. If Herdr instead closes such a
tab, the launcher, for `side` only and only on a terminal, waits for Enter
after writing its error line and before exiting 78; that is the one
predetermined remedy and needs no return to Plan.

Result (recorded during implementation):

- `tab.new` takes `{name, space, folder, argv, task, focus}` as one JSON
  object (`herdr-app commands`). `task` is the agent's "first message":
  herdr-core types it into the terminal once the program reports ready
  (`hc --skill`: launch tasks, `first_message.sent`).
- Herdr runs `argv` inside the person's interactive shell, "which stays open
  after the agent exits" (`~/.config/herdr-app/AGENTS.md`). `hc get` on a
  Herdr-started terminal shows the form
  `/bin/zsh -lic '"$@"; exec "$0" -li' /bin/zsh <argv...>`: each argv element
  is a positional parameter, never parsed by the shell, and a bare login
  shell follows the program's exit.
- So a typed `task` could reach that bare shell after the launcher exits 78.
  The question therefore never travels as `task`: it rides as the
  `--side-question` launcher argument, base64-encoded so it holds no shell
  metacharacters, whitespace, or leading dash even if Herdr's quoting
  changed, and the adapter sends it after the handshake.
- The exited tab stays open with the error line readable, because the shell
  remains; the wait-for-Enter remedy is not needed and is not built.
- `hc label <terminal> key=value` labels a terminal; the launcher runs it on
  its own `HC_TERMINAL_ID`.
- `pi-web-search@1.7.0` reads `PI_WEB_SEARCH_CONFIG` (`src/utils.ts`,
  `getWebSearchConfigPath`). The launcher requires the AX config to be
  readable before a side launch, because without it the package would
  search with the conversation model.

Unit tests, RED then GREEN:

- Policy (`tests/unit/pi-enforcement.test.ts`): `side` gets exactly the five
  tools; `edit`, `write`, `bash`, `mcp`, a nested `mcp__server__tool`,
  `url_context`, and a person's `!` command are denied; reads of the cwd, a
  relative path inside it, and an absent `path` pass; reads of an absolute
  path outside, `~`, a `..` escape, a symlink that leaves the worktree, an
  `@`-prefixed or `file://` path outside, and an escaping glob or pattern are
  denied; when Pi is on `PATH`, the policy allows exactly the paths Pi's own
  resolver keeps inside the worktree; reviewer, consult, and author tool
  lists and MCP loading are unchanged.
- Launcher (`tests/unit/pi-enforcement.test.ts`, `pi-routes.test.ts`): the
  side argv holds the fixed route, `--no-extensions`, `--no-session`,
  `--no-skills`, `--no-prompt-templates`, the bridge and search packages, the
  five-tool list, and no MCP adapter; a different model, provider, or
  thinking, and `--mcp-config`, are rejected; the environment carries
  `PI_WEB_SEARCH_CONFIG`; both profile tables hold the same `side` route and
  label.
- Command (`tests/unit/pi-side.test.ts`, with a fake command runner): slug
  and repeat naming; a slug with leading or trailing dashes is trimmed; a
  question whose slug is empty or only dashes (`???`, non-Latin text) names
  the tab `side`, then `side 2` and `side 3` on repeats; empty `/side`; refusal inside a side session; refusal
  without a Herdr terminal or space label; the `tab.new` arguments, with no
  `task`; a failed command surfaces its error; the success notice says the
  tab was opened and makes no claim that the session is ready; a question
  with shell metacharacters (`$(touch /tmp/x); rm -rf ~ "q" ;`) and a
  non-Latin question travel base64-encoded in argv and decode intact through
  the launcher.
- Adapter (`tests/unit/pi-enforcement.test.ts`): the side question is sent
  as the first prompt only after the handshake line, once across reloads,
  and never when the handshake fails; a stale `AX_PI_SIDE_QUESTION` never
  reaches another role.
- Config and pins: the `extensions` leaf merges without removing existing
  entries on both profiles; `work` declares only that leaf; the search package is
  in the pre-download list at its exact pin; the shipped search config names
  a provider and model.
- Contracts: `tests/unit/hook-registration-contract.test.ts` names the new
  installed files as non-hook targets, as the charter gate requires for
  policy and route changes; `skill-rule-eval-contract.test.ts` covers the
  workflow reference's new paragraph.

Isolated runtime proof (no live runtime change): `ax sync --profile personal`
under an isolated HOME and runtime root installs `side.ts`,
`web-search.json`, and a `routes.json` with `side`, and writes the
`extensions` leaf beside a pre-existing `-builtin:mcp`; `ax validate` passes.
The same holds for `ax sync --profile work`, which writes only that leaf.

Live Herdr proof, person-run before merge authority, because typing `/side`
and running `herdr-app do` are a person's actions that the managed allow-list
denies to agents. From a Herdr terminal in this worktree, with the candidate
installed under the isolated HOME and the real HOME untouched:

1. Plain Pi: `pi -e <isolated HOME>/.agents/hooks/pi/side.ts`, then
   `/side where is the side route defined?`.
2. Managed: `node <isolated HOME>/.agents/hooks/pi/launch.ts orchestrator`,
   then the same `/side`.
3. For each, a tab `side: where-is-the-side-route` opens in the same space
   and answers from the repository. `hc get` on its terminal shows the fixed
   route in argv, the worktree as cwd, `ax.role=side`, no `ax.workflow`, and
   the primary's `herdr.space`.
4. In the side tab: asking it to edit a file, run a command, or read
   `/etc/hosts` is refused; `/side` again is refused.
4a. Question delivery: run `/side $(touch /tmp/ax-side-x); rm -rf ~ "q" ;`
   and `/side ルートはどこで定義されていますか`. Each side tab shows the
   exact question as its first prompt, `/tmp/ax-side-x` does not exist, and
   the second tab is named `side`. In step 6's broken tab, the shell left
   after the error line shows no typed question.
5. Search: ask for something that needs the web. While Codex web search
   returns HTTP 500 (observed 2026-12-01 through both `pi-web-search@1.7.0`
   and `pi-web-access@0.48.0`, with Codex chat working), the passing evidence
   is the tool error shown in the tab followed by a repository-only answer.
   When the 500 clears, the evidence is a cited search result while the
   conversation model stays Opus.
6. Broken launch, from the plain-Pi session of step 1: rename
   `<isolated HOME>/.agents/hooks/pi/enforcement.ts`, run `/side broken
   launch`, then restore the file. The launcher checks that file before it
   starts Pi, so this fails at once. (A route mismatch cannot be produced
   through `/side`, because the handler and the launcher read the same
   installed table.) Passing evidence: the primary shows only
   `Opened tab "side: broken-launch"`; the tab stays open showing the
   launcher's error line naming the missing file; Herdr shows its error
   toast. A tab that closes or stays blank with no error fails this step.

The implementer reports the automated and isolated results; the orchestrator
reports the live checklist as an open item until the person runs it.

Also required: the dependency security check for `pi-web-search@1.7.0`
(advisories, maintainer, release history; the cached 1.7.0 manifest shows the
MIT licence, no runtime dependencies, and no install scripts);
`writing-skills` validation of the changed `herdr-orchestration` reference;
native hooks (lint, format, charter and skill validation, full suite).

After authorized merge: fast-forward the clean `main` worktree, run live
`pnpm ax sync`, `pnpm ax validate`, and `pnpm run pi:packages-install`, then
repeat live steps 1 to 4 once against the live runtime.

## Delivery boundary and risk

Files: this plan; new `hooks/pi/side.ts` and `hooks/pi/web-search.json`;
`hooks/pi/policy.ts`, `launch.ts`, `enforcement.ts`; both route tables;
`ax.config.json`; `docs/ax.md` (a "Side sessions" section, the pinned package,
the settings leaf, the work-profile note, rollback);
`skills/herdr-orchestration/references/workflow.md` (one paragraph in
"Enforced boundary": `side` is a managed role that a person's `/side` command
starts, outside the runner); new `tests/unit/pi-side.test.ts`; and the
existing tests named above plus `toolchain-pins.test.ts` and
`pi-wake.test.ts`, whose adapter mock gains `registerCommand`.
(`herdr-contract.test.ts` enumerates only the runner's roles and needs no
change.) The charter gate adds three more: `tests/unit/workflow.test.ts`
gets a RED and GREEN `pi-workflow` scenario for the changed workflow
reference, and `scripts/charter-validator-contracts.ts` gives
`hooks/pi/web-search.json` the same `hook-registration` owner as the route
tables, with its ownership test in `tests/unit/agent-workflow-charter.test.ts`.
As built: 21 files and about 1,800 changed lines, six files over the 15-file
target and over the 1,500-line target, inside the 30-file and 3,000-line
limits; most added lines are tests.
Planned estimate: about 18
files and 700 to 1,000 changed lines: inside the line target and three files
over the 15-file target. The excess is one-line role-count updates in
existing tests; splitting policy from the command would ship a role nothing
can start. Above 30 files or 3,000 lines, return to Plan.
[confidence: 0.60 - moderate]

Risks:

- Search backend outage. Codex search fails today; the role degrades to
  repository-only answers and the backend is one config edit away.
- Exfiltration through search. A prompt injection in a file or web page
  could put worktree content, including an untracked `.env`, into a query or
  a `urls` argument. Worktree-only reads bound what can leak; the prompt
  forbids it; nothing enforces it. Do not open a side session in a worktree
  whose secrets must not leave the machine.
- Guardrail, not sandbox. The read check covers tool arguments; a recursive
  `grep` or `find` relies on the tool not following symlinks out of the tree.
- Uncommitted state. A side session opened during implementation sees
  half-written files and may answer from them.
- Herdr and `hc` CLI forms are unverified from source; the first objective
  proof settles them before other work.
- Launch failure after the tab opens. `tab.new` succeeding proves only that
  the tab exists; the side Pi can still fail to start. The primary's notice
  therefore says "opened", the error appears in the side tab and, for a fast
  exit, in a Herdr toast, and live step 6 proves it is visible. A failure at
  the 60-second deadline is past the toast window, so the line in the tab is
  the only signal; the person's focus is on that tab. Herdr keeps the tab
  open, because the person's shell runs after the launcher exits.
- Question delivery. The question never goes through Herdr's `task`, which
  types into a terminal whose shell outlives a failed launcher. It travels
  base64-encoded in argv, so a change in how Herdr quotes argv cannot expose
  it to a shell, and the adapter sends it only after a verified handshake.
  The encoded question is visible in `hc get` argv for that terminal.
- A plain-Pi extension that imports launcher code runs under Pi's loader,
  not Node's. The plain-Pi live step proves it loads.

Rollback is one sequence. Run no `ax sync` between steps 1 and 3.

1. Merge the revert through a normal PR. This changes nothing on the
   machine: the installed `side.ts` and the settings entry both remain, so
   plain Pi keeps working.
2. By hand, delete the `~/.agents/hooks/pi/side.ts` line from `extensions`
   in `~/.pi/agent/settings.json`. The file still exists at this point, so
   plain Pi never points at a missing extension.
3. Fast-forward the clean `main` worktree to the revert, then run live
   `pnpm ax sync` and `pnpm ax validate` from it.
4. Close open side tabs.

What sync does, which fixes this order:

- Hook sync deletes the installed `side.ts` in step 3. `ax.config.json`
  (`runtime.hooks`) declares the whole `hooks` source directory as one
  target, and `scripts/ax/runtime-sync.ts` stages a copy of that directory
  (`registerCopiedCandidate`, asset `hooks`) and replaces
  `~/.agents/hooks` with it. A file absent from the reverted source is
  absent after sync; `web-search.json` and the `side` route go the same way.
  [confidence: 0.80 - high | reason: read from the sync source; not run]
- Config sync never removes the settings entry. Once the revert drops the
  leaf from `ax.config.json`, sync neither adds nor removes that value,
  which is why step 2 is manual.
- Sync can re-add the entry only from unreverted source. The
  `append-unique` merge (`scripts/ax/json-config.ts`, `updateJsonDocument`)
  appends the declared value whenever it is missing. So a sync run before
  the `main` worktree holds the revert undoes an early step 2; that is
  harmless, because the file is also still installed, and step 2 is then
  repeated. A sync run from the reverted `main` cannot re-add it.

If the order slips and the entry outlives the file (step 3 before step 2): Pi 1.7.0's
`docs/extensions.md` says "Extension errors are logged, agent continues",
but neither it nor `docs/packages.md` or `docs/settings.md` states what a
missing `extensions` path does at startup. Expect a load error or warning at
plain-Pi startup with the session still usable, and remove the entry to clear
it. [confidence: 0.55 - moderate | reason: unverified; the docs cover
extension errors in general, not a missing settings path]
