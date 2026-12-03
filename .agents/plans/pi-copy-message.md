# Load pi-copy-message in the managed sessions a person talks to

## Objective

Give the person using Pi the `/copy-message` searchable picker,
`/copy-message latest|N`, and `/copy-user` commands from the community package
`npm:pi-copy-message@4.0.16` (MIT, by fitchmultz). They copy a session
message's raw text, without the soft-wrap newlines and padding that
fullscreen mouse selection adds. They must work in the managed sessions the
person talks to: the orchestrator (and its `planner` alias) and `side`
sessions.

## Accepted scope

The user chose this package after exploring copy approaches and asked to
install it and open the MR. After the planning bound, the user narrowed scope
with standing order `copy-message-roles`: "Yes only the sessions that I talk
to: the main Orchestrator one and side sessions." The order governs what AX
injects. AX injects the pi-copy-message pin only for the managed orchestrator,
its `planner` alias, and `side`, through an explicit launcher `-e` pin. There
is no `settings.json` packages pin, no AX config-sync change, and no load in
consult, author, implementer, or reviewer roles. The launcher refuses a
caller-supplied npm spec of the package (`npm:pi-copy-message`, with or
without a version) in those roles; direct local file paths to an installed
copy are out of scope (user-accepted).

Accepted scope changes during review. The first launcher version forwarded
every caller extension unchanged and deduplicated only the exact pin. Three
review outcomes widened that, and the user accepted each:

- Nitro's first-round major finding (version conflict): a caller-supplied
  pi-copy-message spec of another version, or none, replaces the AX pin for
  that launch instead of loading beside it.
- Local review: matching is scoped to `-e`/`--extension` values, mirrors Pi
  1.7.0 npm spec parsing, and treats `npm:pi-copy-message@` (empty version)
  as a different package.
- The standing order's literal "no load in ... roles": every other role
  refuses a caller-supplied pi-copy-message npm spec with an error.

This change is one atomic plan plus its implementation in one final MR. The MR
goes to GitLab `origin` (`git.fullscript.io/rene.hernandez/ai`) on the work
profile and targets `main`. Nitro is required and hosted CI is not. It is
published Ready under the managed Pi workflow. There is no merge authority.

Non-goals:

- AX ownership of plain `pi` sessions. Plain `pi` gets the commands only
  through the person's own live `pi install npm:pi-copy-message@4.0.16`, which
  the orchestrator already ran on this machine (it added the package to the
  unmanaged `packages` list in `~/.pi/agent/settings.json`; npm warned
  `EBADENGINE`). AX does not add, sync, validate, or remove that entry.
- `ax.config.json`, `scripts/ax/json-config.ts`, and `scripts/ax/config-sync.ts`
  changes.
- Loading in `consult-primary`, `consult-secondary`, `author-default`,
  `author-deep`, `implementer`, or any reviewer role.
- Filtering other caller-supplied extensions. `launchArguments` still
  forwards a caller's own `-e`/`--extension` values unchanged for every role
  (the `valueFlags` set in `hooks/pi/launch.ts`; the test "managed arguments
  preserve caller extensions and enforce the fixed route" in
  `tests/unit/pi-enforcement.test.ts` keeps this). The only exception is a
  pi-copy-message npm spec, described under Behavior.
- Refusing direct local file paths to an installed copy of the package.
- Copy buttons, a custom renderer, rule or instruction changes, role
  tool-policy changes, a Node upgrade, and Herdr Mobile clipboard work.

## Evidence

- Every managed launch passes `--no-extensions` (`hooks/pi/launch.ts`,
  `launchArguments`). Pi's `docs/cli.md` says explicit `-e` paths still load,
  so settings-configured packages never load in a managed role.
- `launch.ts` is the only owner of explicit extension pins: `mcpPackage`,
  `claudeBridgePackage`, and `webSearchPackage`, the side-only precedent
  (`if (role === "side") args.push("-e", webSearchPackage)`). Each is pushed as
  `-e <pkg>` before the `enforcement.ts` adapter, which loads last, calls
  `setActiveTools`, and installs the `before_agent_start` and `tool_call`
  handlers.
- `packagesForRoutes` feeds `scripts/pi-packages-install.ts`, which runs
  `pi update --extensions` and then preloads each launch package with
  `pi --no-extensions -e <pkg> --list-models ax-no-model`. Without that, the
  first managed launch would have to download the package within the
  wrapper's 60-second adapter-handshake deadline. The script checks only exit
  status, and Pi can skip a failed package install with a warning and still
  exit 0, so its success is not registration evidence.
- Pi 1.7.0 `dist/main.js:848-851` exits before RPC mode when no model is
  selected. In a credential-free scratch home, an RPC `get_commands` probe is
  therefore ambiguous, so this plan uses no RPC probe.
- Pi 1.7.0 loads extensions with jiti (`dist/core/extensions/loader.js`,
  `loadExtensionModule`), aliasing `@earendil-works/pi-coding-agent` to its
  own `dist/index.js` and `@earendil-works/pi-tui` to its resolved pi-tui
  entry (`getAliases`). The package imports both at runtime and ships
  TypeScript under `node_modules`, so a plain Node `import` of its entry
  cannot stand in for Pi's loader; the registration check below uses Pi's own
  jiti with the same aliases.
- Two install locations exist for this package, and they are independent:
  - **Settings packages** live under `~/.pi/agent/npm/`. Pi 1.7.0
    `dist/core/resource-loader.js` resolves settings packages (and installs
    missing ones through `packageManager.resolve()`) before it applies
    `--no-extensions`. So a managed launch on a machine with the person's live
    settings install may still resolve that entry, but it does not load it.
    That entry is the person's, not AX's.
  - **The `-e` cache.** Pi 1.7.0 installs every temporary npm package into
    one shared root, `<agentDir>/tmp/extensions/npm/<hash>/node_modules/<name>`
    (`dist/core/package-manager.js:1937-1940,1984-1990`; the hash covers only
    the `npm` prefix). So each package name has exactly one slot, whatever
    version a caller names. Pi `docs/packages.md` says an exact-version pin
    such as `@4.0.16` is not re-checked against the registry; Pi loads the
    cached copy.

  The managed path depends only on the `-e` cache, which
  `pi:packages-install` pre-populates. It does not depend on the settings
  install.
- Roles (`hooks/pi/policy.ts`): `orchestrator`, its `planner` alias,
  `implementer`, `author-default`, `author-deep`, five `review-*` roles,
  `review-astra`, `consult-primary`, `consult-secondary`, and `side`.
- The package's `package.json` declares `"pi": {"extensions": ["./extensions"]}`;
  that directory holds one extension file, `extensions/copy-message.ts`.

## Behavior

### Managed launch

`launch.ts` adds `const copyMessagePackage = "npm:pi-copy-message@4.0.16"`, a
fixed set of person-facing roles, `copyMessageRoles` (`orchestrator`,
`planner`, and `side`), and a matcher, `isCopyMessageSpec`.

Matching. `isCopyMessageSpec` mirrors Pi 1.7.0 npm spec parsing: the value
must start with `npm:`; the text after it is trimmed; the name must be
`pi-copy-message` exactly or `pi-copy-message@<nonempty version>`. So
`npm:pi-copy-message`, `npm:pi-copy-message@4.0.17`, and the padded
`npm: pi-copy-message@4.0.17` match. `npm:pi-copy-message@` does not: Pi
reads it as a different package name, so it is forwarded like any other
extension and leaves the pin in place.

Caller spec. Inside the existing caller-flag forwarding loop in
`launchArguments`, the branch that pushes a value flag (`args.push(flag,
value)`) checks the value only when `flag` is `-e` or `--extension`. Both
spellings and the `--extension=X` form reach that branch, so one check covers
them. A matching value under an unrelated flag, such as
`--append-system-prompt`, is ignored. When the value matches:

- for a role outside `copyMessageRoles`, the launch throws
  `pi-copy-message loads only in orchestrator, planner, and side sessions`;
- for a person-facing role, it sets `callerCopyMessage` and is forwarded
  unchanged. Any version or none, including the exact pin, replaces the AX
  pin for that launch.

Injection. For the person-facing roles, and only when `callerCopyMessage` is
false, `launchArguments` pushes `-e copyMessagePackage` after the provider,
MCP, and web-search packages and before `-e enforcement.ts`, so the adapter
still loads last and the package appears once. Other caller extensions are
forwarded unchanged. For every other role AX injects nothing new.

Why these roles: the person talks to the orchestrator, and `planner` is the
same session kind under its earlier name. The person reads a side session's
answer directly. Every other role is a runner-dispatched worker or advisory
session the standing order excludes. Keeping them unchanged also keeps
third-party code out of every review and write lane.

`packagesForRoutes` adds `copyMessagePackage` to its fixed list after
`mcpPackage` and `webSearchPackage`, so `pnpm run pi:packages-install
<profile>` and bootstrap pre-download it on both profiles.

### Docs

In `docs/ax.md`, the pinned-package paragraph (about line 306) gains one
sentence beside the side-only pi-web-search sentence: orchestrator and side
sessions also load the pinned pi-copy-message 4.0.16, which provides
`/copy-message` and `/copy-user`, and other managed roles refuse a `-e` spec
for the package. It also says:

- plain `pi` sessions get the commands only if the person installs the
  package with `pi install`; AX does not manage that;
- Pi keeps one `-e` cache slot per package name, so launching any Pi session
  with `-e npm:pi-copy-message@<other version>` replaces the preloaded copy;
  rerun `pnpm run pi:packages-install <profile>` afterwards and confirm the
  cached `package.json` `version` is `4.0.16` before the next default managed
  launch.

The existing pre-download sentence already covers the new pin.

## Implementation steps

1. Bring `lucky-sparrow` up to current `origin/main` by fast-forward or a
   normal merge, never a rebase. Re-read the touched files on the merged head.
   If the branch carries earlier implementation commits for the wider scope
   (settings leaf, `json-config.ts` exemption, `config-sync.ts` dedup, or
   their tests), revert them with ordinary commits so the effective diff
   against `main` matches this plan.
2. Dependency gate (`rules/dependency-security.md`). This adds a runtime Pi
   package, not a repository manifest dependency, so no `package.json` or
   lockfile changes. Record the following in the MR description:
   - The current version (none) and the target version, exact 4.0.16.
   - npm provenance and maintainer for 4.0.16, the release history, and
     GitHub or npm advisory searches for the package and its dependencies.
   - Install scripts (`preinstall`, `install`, `postinstall`) and the
     dependency tree from the published tarball.

   Download the published tarball into private scratch
   (`npm pack pi-copy-message@4.0.16 --pack-destination <scratch>`), compare
   its integrity with `npm view pi-copy-message@4.0.16 dist.integrity`, and
   inspect its `extensions/`, `src/`, and `package.json` against the behavior
   profile below. Record the confirmed profile in the MR description.

   **Accepted behavior profile.** The plan author checked the installed
   4.0.16 copy (`~/.pi/agent/npm/node_modules/pi-copy-message`). It shows:
   - `extensions/copy-message.ts` calls `registerCommand` for `copy-message`
     and `copy-user` and nothing else on the API. Its default export is typed
     `Pick<ExtensionAPI, "registerCommand" | "on">`.
   - It registers `session_start`, `session_shutdown`, and `session_tree`
     handlers. All three call `PickerSession.reset`, which only bumps an
     in-memory generation counter and aborts the open picker.
   - The picker uses `ctx.ui.custom` only when `ctx.mode === "tui"`.
   - `src/clipboard.ts` writes through Pi's `copyToClipboard`, then reads
     the clipboard back to confirm the copy (`readCopiedText`,
     `src/clipboard.ts:60-94`). Both reads run only inside a copy command
     handler. On every platform except Linux it first awaits
     `@earendil-works/pi-tui` `getNativeClipboard()?.getText()`
     (`readViaNativeHelper`) with no package-level timeout; a hang there
     blocks that copy command until the helper returns. Only when the native
     helper is absent or throws does it fall back to `execFile` of a fixed
     platform reader (`readViaReader`), and only that fallback carries the
     3-second `READER_TIMEOUT_MS`. On Linux it uses only the `execFile`
     readers.
   - It has no other `node:` imports, no `fetch`, no file writes, no runtime
     `dependencies`, and only optional peer dependencies on Pi packages.
     `prepublishOnly` is a publish-time script; there is no `preinstall`,
     `install`, or `postinstall`.

   **Clipboard boundary.** Two layers are judged separately.

   (a) The package's own code (`extensions/` and `src/`). It may:
   - register the two slash commands and render the TUI picker;
   - call Pi's `copyToClipboard` and pi-tui `getNativeClipboard().getText()`;
   - `execFile` only these fixed platform clipboard readers, only from a
     user-invoked copy command: macOS `pbpaste`; Windows `powershell`
     `Get-Clipboard`; Linux `wl-paste`, `xclip`, or `xsel` in output mode;
     WSL `powershell.exe` `Get-Clipboard`; Termux `termux-clipboard-get`;
   - register lifecycle handlers that only reset in-memory picker state.

   The package's own code may not write, create, or delete any file, and may
   not spawn any other process.

   (b) Pi's `copyToClipboard` helper, which belongs to Pi 1.7.0, not to the
   package. Its behavior is accepted as Pi's: on macOS the native helper with
   a `pbcopy` fallback, OSC 52 only in remote or headless sessions, and on WSL
   a temporary file it writes and deletes plus `wslpath` and `powershell.exe`.
   File writes and process spawns inside that helper do not count against
   (a).

   Only macOS is exercised, and only post-merge by the person (see
   post-merge steps 5 and 6). Windows, Linux, WSL, and Termux paths are
   accepted from source inspection but not exercised; the MR description says
   so.

   Stop and report to the orchestrator if the published tarball's own code
   shows any of these:
   - a `registerTool` or `setActiveTools` call;
   - a `tool_call`, `input`, `before_agent_start`, or `context` handler;
   - any network access;
   - any process spawn other than the readers listed in (a);
   - any file write, creation, or deletion;
   - a lifecycle handler that does more than reset its own state;
   - any install script.

   Any of these could interfere with the enforcement adapter or with wake/tick
   delivery. Nothing outside the accepted profile is waived. A tarball that
   differs from the installed copy is re-inspected in full.
3. `hooks/pi/launch.ts`: add the constant, the role set, the
   `isCopyMessageSpec` matcher, and the refusal and `callerCopyMessage`
   boolean in the forwarding loop; push the pin as described; extend
   `packagesForRoutes`.
4. `docs/ax.md`: update the pinned-package paragraph.
5. Tests, as listed under acceptance.
6. Run the isolated pre-merge registration check below, then commit through
   native hooks.

This change touches no skill, agent, instruction, or rule source, so
`writing-skills` is not required. If an implementer finds that it must touch
one, it stops and reports.

## Acceptance and proof

Unit tests (`node:test`, run by the pre-commit full suite), each added to the
file that already owns that coverage:

- `tests/unit/pi-enforcement.test.ts`:
  - For default launches (no caller-supplied `-e`/`--extension`), the
    AX-injected `npm:pi-copy-message@4.0.16` appears exactly once in
    `launchArguments` for `orchestrator`, `planner`, and `side`, before the
    `enforcement.ts` argument, which stays the last `-e`. It is absent for
    every other role: `consult-primary`, `consult-secondary`,
    `author-default`, `author-deep`, `implementer`, every `review-*` role, and
    `review-astra`.
  - Exact-pin dedupe, one assertion per flag spelling: for `orchestrator`,
    a caller passing `-e npm:pi-copy-message@4.0.16`,
    `--extension npm:pi-copy-message@4.0.16`, and
    `--extension=npm:pi-copy-message@4.0.16` each yields exactly one
    `npm:pi-copy-message@4.0.16`, and `enforcement.ts` is still the last
    `-e`.
  - Overrides: a caller's `npm:pi-copy-message@4.0.17`, unversioned
    `npm:pi-copy-message`, and padded `npm: pi-copy-message@4.0.17` each
    leave exactly that spec as the only pi-copy-message extension.
  - Empty version: `npm:pi-copy-message@` is forwarded and the AX pin still
    appears once.
  - Refusal: every other role throws on a caller-supplied
    `-e npm:pi-copy-message@4.0.16`.
  - Unrelated flag: a matching value under `--append-system-prompt`, in both
    the separate and `=` forms, is forwarded and the AX pin stays.
  - The existing caller-extension forwarding test and the role tool lists
    stay unchanged and passing.
- `tests/unit/pi-routes.test.ts`: the existing exact work
  `packagesForRoutes` list in "work Claude roles use the gateway without the
  bridge and keep AWS tool settings" becomes `npm:pi-mcp-adapter@7.0.0`,
  `npm:pi-web-search@1.7.0`, `npm:pi-copy-message@4.0.16`. This is the only
  work-profile coverage.
- `tests/unit/toolchain-pins.test.ts`: the existing personal pre-download
  test ("Pi package pre-download covers the managed bridge, MCP adapter, and
  side web search at its exact pin") gains
  `assert.ok(launchPackages.includes("npm:pi-copy-message@4.0.16"))`, and its
  title adds the copy-message pin. It adds no work-profile assertion.
- `tests/unit/hook-registration-contract.test.ts`: the existing assertion
  that rendered harness hooks never mention launcher internals adds
  `pi-copy-message` to its pattern.

### Registration check (model-independent)

One scratch Node script, kept outside the repository and never committed,
run with the same Node 26.3.0 that runs `pi`. It has two modes: `isolated`
(pre-merge) and `live` (post-merge step 2).

1. **Populate the cache through the real path.**
   - `isolated`: the script builds the child environment below, asserts it,
     snapshots live state, and spawns `pnpm run pi:packages-install work` in
     the worktree with that environment. Then it compares the live snapshot
     (see isolation).
   - `live`: the person or Finish has just run
     `pnpm run pi:packages-install work` from the clean merged `main`
     worktree; the script spawns nothing.
2. **Locate the slot.** Under the effective agent dir
   (`<scratch>/work/home/.pi/agent` or live `~/.pi/agent`), require exactly
   one directory matching
   `tmp/extensions/npm/*/node_modules/pi-copy-message`, and require its
   `package.json` `version` to be exactly `4.0.16`.
3. **Resolve the entry.** Read `pi.extensions` from that `package.json`. For
   each entry, resolve it against the slot; when it is a directory, take its
   `.ts` and `.js` files. Require exactly one file
   (`extensions/copy-message.ts`).
4. **Load it with Pi's loader and a stub API.** Locate the installed Pi
   1.7.0 package by resolving the real path of the `pi` executable. Import
   `createJiti` from its `dist/core/extensions/jiti-loader.js` by absolute
   path. Create a jiti instance with `moduleCache: false` and the same two
   aliases Pi's `getAliases` builds: `@earendil-works/pi-coding-agent` to
   Pi's `dist/index.js`, and `@earendil-works/pi-tui` to the entry
   `import.meta.resolve` returns from Pi's `dist` directory. Import the entry
   with `{ default: true }` and require a function. Call it with a `Proxy`
   stub `ExtensionAPI` whose every property is a no-op function that records
   its name; `registerCommand` also records its first argument, and `on`
   records its event name.
5. **Assert.**
   - The recorded command names are exactly `copy-message` and `copy-user`.
   - The only API members called are `registerCommand` and `on`, and the
     recorded events are a subset of `session_start`, `session_shutdown`, and
     `session_tree`.
   - The factory did not throw.

   The script prints the slot path, version, entry path, and recorded calls.
   The `EBADENGINE` warning during install is expected. A failure on Node
   26.3.0 stops the change and is reported; a Node bump is an out-of-scope
   follow-up.

This check proves the cached 4.0.16 copy loads through Pi's resolution and
registers the two commands. It does not prove clipboard behavior or
coexistence with the live enforcement adapter; post-merge steps 5 and 6 own
those.

### Isolation for the pre-merge check

`scripts/pi-packages-install.ts` runs `pi update --extensions` against the
active Pi home, which can update unrelated live extensions. So the implementer
does not run any install or load against the live home, and does not run
`pnpm run pi:packages-install` live before merge. This follows the repository
rule that AX changes are exercised before merge only with isolated HOME and
runtime roots. The isolated install is the only pre-merge Pi invocation.

Use one fresh scratch environment (`<scratch>/work/`). Pi 1.7.0
`dist/config.js` lets an inherited `PI_CODING_AGENT_DIR` override the
`HOME`-derived agent dir, so `HOME` alone does not isolate Pi. The child
environment sets or clears explicitly:

- `HOME=<scratch>/work/home`;
- `PI_CODING_AGENT_DIR=<scratch>/work/home/.pi/agent`;
- the AX runtime root, pointed at a scratch path;
- `XDG_STATE_HOME=<scratch>/work/state`;
- `HC_TERMINAL_ID` deleted;
- `PI_CODING_AGENT_SESSION_DIR` deleted. Pi 1.7.0 `dist/main.js:606` reads it
  independently of the agent dir; with it cleared, any session storage falls
  under the scratch agent dir.

Before spawning, the script asserts that `PI_CODING_AGENT_DIR` and
`XDG_STATE_HOME` resolve under `<scratch>` and are not the live
`~/.pi/agent` or `~/.local/state`, and that `HC_TERMINAL_ID` and
`PI_CODING_AGENT_SESSION_DIR` are absent.

It records modification times for these live paths before the install and
compares them after; any created, changed, or removed file stops the check
and is reported:

- `~/.pi/agent/tmp/extensions/` and `~/.pi/agent/settings.json`;
- the live wake roots: `$XDG_STATE_HOME/ax/wake/` when the implementer's own
  environment sets `XDG_STATE_HOME`, and `~/.local/state/ax/wake/`;
- the live `~/.pi/agent/sessions/` tree, and the directory named by the
  implementer's own `PI_CODING_AGENT_SESSION_DIR` when that is set.

The scratch `settings.json` has no `packages` entry, so the slot comes only
from the `-e` preload. Never copy `auth.json` or other credentials into
scratch. If `pnpm`, mise, or Node resolution breaks under the isolated
`HOME`, call the tools by absolute path in the spawned child; never fall
back to the live home.

### Pre-merge argument evidence

The implementer records the actual `launchArguments` output for
`orchestrator`, `planner`, `side`, and one excluded role (for example
`consult-primary`) in its report. The unit tests assert the same ordering.

Any proof the implementer cannot perform is reported as an explicit
deviation with its reason, never as passed.

### Functional fixture (prepared pre-merge, run post-merge)

There is no clipboard permission, so the implementer runs no copy command.
It prepares the fixture and expected files in scratch and includes their
paths and contents in its report, for the person to run in post-merge
step 5.

Build one session following the session JSONL format Pi 1.7.0 writes, with
one branch of exactly three message entries in this order and nothing else
that is copyable (no tool results, bash executions, summaries, or displayed
custom messages):

1. User message **A**: multiline, with one line longer than 300 characters,
   indented lines, and a fenced code block.
2. Assistant message **B**: multiline, distinct text.
3. Assistant message **C**: multiline, distinct text.

B and C must have different `responseId` values (or none). The package's
`collectCopyableMessages` coalesces assistant entries that share a
`responseId`, which would merge them.

Numbering, from `src/session-content.ts`: `messageByDefaultNumber` indexes
`defaultVisibleMessages`, which keeps the branch order (oldest first) and
shows user, assistant, and displayed custom messages but not tool messages.
So A is 1, B is 2, and C is 3. `latestDefaultMessage` returns C.
`getMostRecentUserMessage` returns A.

Write each expected text to its own file with exactly the message text and
no added trailing newline.

| Case | Command | Expected |
| --- | --- | --- |
| 1 | `/copy-user` | A |
| 2 | `/copy-message 2` | B |
| 3 | `/copy-message latest` | C |

Pass for each case: the notice says `Copied ... message`, not the "could not
be verified" warning, and `pbpaste` saved to a scratch file is
byte-identical (`cmp`) to the expected file, with no soft-wrap newlines or
padding. The person runs these; they overwrite the person's macOS
pasteboard, which is per user.

### Post-merge (Finish follow-up; needs merge authority)

From the clean, merged `main` worktree, in this order, with no managed Pi
launch between steps 1 and 3:

1. `pnpm run pi:packages-install work`. It reads `packagesForRoutes` from the
   merged source, so it populates the `-e` cache with 4.0.16 before the new
   launcher is installed.
2. Run the registration check in `live` mode. If it fails, stop the
   rollout: do not run `pnpm ax sync`, and report to the orchestrator.
3. `pnpm ax sync`, which installs the new launcher.
4. `pnpm ax validate`.
5. The person starts a managed orchestrator through the installed launcher
   with `--session <fresh copy of the fixture>`, confirms the handshake, runs
   cases 1 to 3, and checks each against its expected file. Then the person
   opens the `/copy-message` picker, copies a message, and pastes it to
   confirm the text.
6. In a fresh managed orchestrator session, the person opens `/side` with a
   question. When the side session answers, the person runs
   `/copy-message latest` there, pastes the clipboard, and compares it with
   the side answer's text.

If step 5 or 6 fails, stop the rollout and follow the recovery path below.

Recovery. The trigger is any of these failures in a managed orchestrator or
side session:

- a failed adapter handshake (timeout or exit 78);
- a healthy handshake whose session lacks `/copy-message` or `/copy-user`;
- functional failure with the commands registered: a fixture case fails, the
  picker does not open, does not copy, or hangs, or the text pasted after
  the picker copy or after `/copy-message latest` in side differs from the
  source message.

Every trigger follows the same escalation and revert-MR path. This path
does not need a working orchestrator; a person runs it:

1. From the clean merged `main` worktree, rerun
   `pnpm run pi:packages-install work` and the `live` registration check,
   then relaunch the orchestrator and a side session.
2. If any trigger still holds in either session, escalate to rollback.
   Open a normal revert MR for the merge commit targeting `main`. Without a
   working orchestrator, open it from a plain `pi` session (unmanaged, which
   still has the person's live install and is unaffected by the launcher),
   or directly with `glab` or the GitLab web revert button. Do not push
   `main` directly, and do not run `pnpm ax sync` from a dirty or locally
   reverted `main`.
3. After the revert MR merges, in the `main` worktree, require it clean, run
   `git pull --ff-only origin main`, and verify `HEAD` matches `origin/main`.
   Then run `pnpm ax sync` and `pnpm ax validate`, relaunch, and confirm the
   handshake.

## Risks

- **Node engines.** The package declares `>=24.22.3 <25 || >=26.13.1`, and Pi
  runs on Node 26.3.0. npm only warned. Mitigation: the registration check
  loads the entry through Pi's own jiti on that Node; a failure stops the
  change rather than bumping Node.
- **Shared `-e` cache slot.** Pi 1.7.0 keeps one temporary npm root, so each
  package name has one slot. Any Pi session launched with a
  caller-supplied `-e npm:pi-copy-message@<other version>` replaces the
  preloaded 4.0.16 copy; the next default managed launch then finds a
  different version and reinstalls 4.0.16 inside the 60-second handshake.
  Among managed roles only orchestrator, planner, and side accept such an
  override, because every other role refuses the npm spec; an unmanaged Pi
  session can still replace the slot. Mitigation: `docs/ax.md` names the
  recovery, and before the next default managed launch after such an
  override, rerun `pnpm run pi:packages-install <profile>` and positively
  recheck that the slot's `package.json` `version` is `4.0.16` (the `live`
  registration check does both checks).
- **Third-party code in the orchestrator and side processes** beside the
  enforcement adapter. Mitigations: the accepted, bounded behavior profile,
  re-confirmed against the published tarball; the registration check's
  record of every API member the factory touches; the exact pin, which Pi
  does not re-check or auto-update; loading before the adapter, so the
  adapter's `setActiveTools` and handlers win; and no load in any other
  role, where the launcher also refuses a caller-supplied npm spec.
  Its lifecycle handlers only reset picker state, and it registers no `input`
  handler, so wake/tick delivery through `sendUserMessage` is untouched.
- **No pre-merge proof of coexistence or clipboard behavior.** Without
  credentials no isolated Pi session reaches the adapter handshake, and
  without clipboard permission no copy runs. Both are post-merge steps 5 and
  6 with a defined recovery path.
- **Clipboard read-back** after each copy. On macOS and Windows the package
  first awaits the pi-tui native helper with no package-level timeout, so a
  hung helper would leave that copy command, and the session's command
  turn, waiting. Only the `execFile` fallback readers have the 3-second
  timeout. Mitigations: the read runs only inside a user-invoked copy
  command, never in a lifecycle or tick path, so a hang does not affect
  launch, the adapter handshake, or wake delivery; a hang in post-merge
  steps 5 or 6 is a recovery trigger. Pi's `copyToClipboard` behavior,
  including its WSL temporary file, is Pi's and accepted as such.
- **Two install locations.** The person's live settings install and the
  managed `-e` cache are separate copies. Managed sessions use only the `-e`
  cache; a stale or removed settings entry does not affect them. Plain `pi`
  depends entirely on the person's own install, which AX does not manage.
- **Pre-merge proof touching live state.** The one pre-merge Pi invocation,
  the isolated install, runs under an isolated `HOME`, an explicit scratch
  `PI_CODING_AGENT_DIR`, a scratch `XDG_STATE_HOME` and AX runtime root, with
  `HC_TERMINAL_ID` and `PI_CODING_AGENT_SESSION_DIR` cleared, and a
  before/after comparison of live paths.
- **Startup time** against the 60-second handshake. Mitigated by
  `packagesForRoutes` pre-download, the post-merge order above, and the
  shared-slot recheck.
- **Herdr Mobile OSC 52 delivery** is unverified; not a blocker. It is noted
  in the MR as a known gap.

Rollback: a normal revert MR, then `pnpm ax sync` from the clean, verified
merged `main` worktree, as in the recovery path above. The person's own
plain-`pi` install is theirs to keep or `pi remove`.

## Delivery shape

One final MR of 7 files (`hooks/pi/launch.ts`, `docs/ax.md`,
`tests/unit/pi-enforcement.test.ts`, `tests/unit/pi-routes.test.ts`,
`tests/unit/toolchain-pins.test.ts`,
`tests/unit/hook-registration-contract.test.ts`, and this plan). Measured
against `main` at `67bcb97`, the effective diff is 724 changed lines: 593
for this plan, 31 in `launch.ts`, 9 in `docs/ax.md`, 85 in
`pi-enforcement.test.ts`, 3 in `toolchain-pins.test.ts`, 2 in
`hook-registration-contract.test.ts`, and 1 in `pi-routes.test.ts`. That is
within the repository's 15-file and 1,500-line target. There is no POC and
no OpenSpec.
