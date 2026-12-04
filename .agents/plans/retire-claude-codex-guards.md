# Remove the Claude and Codex guard registrations from tracked config (MR 2)

## Readable Summary

This is MR 2 of the Vite+ stack (standing order `vp-stack-rest`). MR 1 merged
as !276. The user no longer runs Claude Code or Codex, and chose the minimal
MR 2 ("go with A").

The MR deletes the two `runtime.hooks.registrations` entries,
`block-agent-force-push` and `block-delete-outside-cwd`, from `ax.config.json`.
Today `ax sync` renders both into `~/.claude/settings.json` and
`~/.codex/hooks.json` as `PreToolUse` `^Bash$` commands
`pnpm exec tsx ~/.agents/hooks/<id>.ts`. The MR also makes the matching edits
to docs, tests, and charter scenarios. It changes no code. The guard modules,
`scripts/ax/hook-registration.ts`, `scripts/ax/runtime-sync.ts`, and the Pi
enforcement path (`hooks/pi/policy.ts`, `hooks/pi/enforcement.ts`) stay
byte-identical. Pi keeps enforcing both guards in-process.

After merge and the live `pnpm ax sync`, the old entries stay in the live
`~/.claude/settings.json` and `~/.codex/hooks.json`. Sync stops managing them
and does not remove them. They stay until MR 3 retires Claude and Codex
support. They do no harm: the user runs neither tool, and `tsx` stays
installed until MR 4. `ax validate` passes with these leftover entries. The
code reading below shows why, and an isolated-HOME run proves it.

The MR is one commit with 6 changed files, well under the 50-file cap. Proof
covers:

- the full `pnpm test` run;
- the validators;
- the unchanged Pi enforcement and guard tests;
- an isolated-HOME `ax sync` plus `ax validate`, starting from the state
  `origin/main` produces;
- an installed-runtime Pi policy load;
- a reference grep;
- mutation proofs of the new assertions.

The live runtime stays unchanged until merge. To roll back, inspect and
preserve both live harness files, revert the commit, then run `pnpm ax sync`
from the main worktree. See [Rollback](#rollback) for the inspection that
guards that sync.

## Objective

After merge, tracked config declares no Claude or Codex hook registration. No
`ax sync` writes the guard registrations again, and `ax status` and
`ax validate` stop reporting registration findings and
`codex_hook_trust_unverified` warnings for them. Pi still denies force-push and
outside-cwd deletion. Live harness files and all code stay unchanged.

## Accepted scope

Authority:

- The user chose option A, "go with A".
- Standing order `vp-stack-rest`. It reads, verbatim: "MR 2 (the current
  plan) is minimal: it removes only the block-agent-force-push and
  block-delete-outside-cwd registrations from ax.config.json with their docs,
  tests and charter edits; it adds no live-file cleanup code, strips no guard
  module code, and Pi keeps enforcing the same guards in-process."
- The same order sets the 50-file cap, which cannot be waived. The user
  accepted going over the 15-file and 1,500-line targets.

In scope:

- `ax.config.json`: delete the `registrations` key and both entries from
  `runtime.hooks`. `sourceDir`, `canonicalDir`, and `targets` stay unchanged.
- `hooks/README.md`: state that tracked config declares no registration, that
  Pi enforces both guards in-process, and that entries an earlier sync wrote
  remain in the harness files, which sync neither updates nor removes; the
  README describes only this current behavior, while Claude and Codex
  retirement belongs to MR 3. Qualify the status paragraph so it covers only
  declared registrations.
- The test assertions that read the tracked registrations, and the two
  scenario edits the charter needs (see
  [Charter coverage](#charter-coverage)).

Out of scope. This MR adds or changes none of these:

- live-file cleanup code;
- any retirement function or `retiredRegistrations` list;
- support for mixed active and retired declarations;
- `retiredTargets`;
- any change to `scripts/ax/hook-registration.ts` or
  `scripts/ax/runtime-sync.ts`;
- the guard modules (`hooks/block-agent-force-push.ts`,
  `hooks/block-delete-outside-cwd.ts`, `hooks/shell-command.ts`) and their
  CLIs;
- `tests/integration/block-agent-force-push.test.ts` and
  `tests/integration/block-delete-outside-cwd.test.ts`;
- `tests/unit/hook-registration.test.ts` and
  `tests/integration/hook-registration-runtime.test.ts`, which use their own
  fixture configs;
- the generic registration machinery;
- `runtime.hooks.targets` and the `~/.claude/hooks` and `~/.codex/hooks`
  links;
- the generic registration and Codex trust lines in
  `rules/command-and-tools.md` (lines 83 and 105);
- `block-node-modules-bin.ts` and `startup-git-sync.ts`;
- `openspec/changes/add-runtime-hook-sync/`;
- `tsx`, package scripts, and test-runner changes;
- historical plans and OpenSpec archives.

MR 3 and MR 4 own these. See [Left for MR 3](#left-for-mr-3).

## Behavior

### Tracked config at the final head

```json
"hooks": {
  "sourceDir": "hooks",
  "canonicalDir": "~/.agents/hooks",
  "targets": {
    "claude": "~/.claude/hooks",
    "codex": "~/.codex/hooks"
  }
}
```

### Why sync and validate leave the live entries alone

Read from `scripts/ax/runtime-sync.ts` at planning time. Every path below reads
`config.runtime.hooks.registrations ?? []`, so an absent key behaves like an
empty list:

- **Candidate build** (about lines 734 to 779). It renders a harness candidate
  only when `registrations.length > 0`. With no declarations, it stages no
  candidate for either harness file. The hook links in `targets` still render
  through `registerSymlinkCandidate`.
- **Removal** (`runtimeTransactionOperations`, about lines 806 to 851). It
  deletes only paths in `configuredDesiredPaths(config, previousProfiles)`
  that are no longer desired, plus retired lifecycle paths. Both sets come
  from the current config. With no declarations, neither harness file is
  desired under the current profile or the previous one, so neither file is
  deleted. No code path rewrites a file to remove entries.
- **Status and validate** (about lines 395 to 413). `inspectHookRegistration`
  runs only for declared registrations, so the leftover entries produce no
  `hook_registration_*` finding. The `codex_hook_trust_unverified` warnings
  also disappear. `desiredPaths` no longer lists the harness files, so the
  status code checks them for neither presence nor absence.
- **Surface membership** (`pathBelongsToSurface`, through
  `runtimeHookRegistrationPaths`). The hooks surface no longer claims the two
  harness files. Scoped `ax hooks sync`, `ax hooks status`, and
  `ax hooks validate` leave them alone too.
- **Config validation** (about lines 1334 to 1352). The per-declaration checks
  loop over an empty list.

Expected result: `ax validate` passes with the leftover live entries present.
Layer 4 must prove this in an isolated HOME. If validate reports the leftover
entries as drift or failure anyway, any fix needs a change to
`scripts/ax/runtime-sync.ts`. That falls outside MR 2's config-only scope, so
Execute stops and returns to Plan with the observed finding.

### What the next live `pnpm ax sync` does on this machine

- `~/.claude/settings.json` and `~/.codex/hooks.json` stay byte-identical,
  including both `PreToolUse` `^Bash$` guard commands.
- `~/.agents/hooks` is replaced from source as usual. The guard modules there
  are unchanged and still have their CLIs, so the leftover registrations still
  run if either harness is ever started.
- The `~/.claude/hooks` and `~/.codex/hooks` links, skill links, instruction
  links, and the managed `~/.codex/config.toml` leaves stay unchanged.
- `pnpm ax validate` passes. `pnpm ax status` no longer prints
  `codex_hook_trust_unverified` for either guard.

## Reuse and deviation

- No new mechanism. The change uses the existing optional
  `registrations?: HookRegistrationDeclaration[]` field and the `?? []`
  handling already in every caller.
- A config change only stops AX from managing the entries. It cannot remove
  them. Removal needs code, and the user deferred that code to MR 3.
- Charter mapping is unchanged. `skill-rule-evals` owns `ax.config.json`.
  `hook-registration` owns `hooks/README.md`. It also owns `ax.config.json`,
  but only when the added lines match `"registrations"`. This commit only
  deletes those lines, so it does not trigger that contract through
  `ax.config.json`. `scripts/charter-validator-contracts.ts` is not edited.

## Charter coverage

`pnpm charter:validate` reads the staged set. For each staged behavior
surface, `validateBehaviorContractCoverage` requires:

- that contract's scenario file staged in the same commit, with the
  `charter-contracts:` header naming the contract;
- the file's first `RED <id>:` and first `GREEN <id>:` scenarios bound to the
  declared evidence.

The single commit stages a real assertion edit to each required scenario file,
the method MR 1 used. Plan files and `tests/**` are not behavior surfaces.

| Staged surface | Contract | Scenario file | Real edit |
| --- | --- | --- | --- |
| `ax.config.json` | `skill-rule-evals` | `tests/unit/skill-rule-eval-contract.test.ts` | Edit `GREEN skill-rule-evals: shared workflow surfaces route additive publication`, at about line 1147. Replace the legacy registration assertion `assert.match(config, /block-agent-force-push/u)` with `assert.match(read("hooks/README.md"), /Pi enforces `block-agent-force-push` and\s+`block-delete-outside-cwd`\s+in-process/u)`. It checks the new README guidance that Pi owns force-push enforcement (see [Documentation](#documentation)). Delete the then-unused `const config = read("ax.config.json");` line in the same test. Add no `"registrations"` check here and pin no `findForcePush` import spelling; declaration absence is asserted only in `ax-runtime-identity-docs.test.ts`, and Pi behavior is proven by layer 3. That test is not the file's first GREEN. The first GREEN, at line 163, stays bound to `currentManagedSkillCoverageGaps`. |
| `hooks/README.md` | `hook-registration` | `tests/unit/hook-registration-contract.test.ts` | Add `.agents/hooks/block-agent-force-push.ts`, `.agents/hooks/block-delete-outside-cwd.ts`, and `.agents/hooks/shell-command.ts` to the first path list in the first RED scenario. Each path is asserted to throw `hook_registration_target_invalid` from `assertRegistrationTargetSafe`. This asserts that the guard modules Pi imports are never harness registration targets. It holds because `assertRegistrationTargetSafe` accepts only `<home>/.claude/settings.json` and `<home>/.codex/hooks.json`. The first GREEN, at line 177, is unchanged. It still calls `renderHookRegistrationDocument` under `assert.match` with a literal fixture declaration that reads no tracked config. |

Every commit also keeps the validator's other rules:

- no added "exception" or "deviation" wording in a behavior surface;
- no `prohibitedAddedGuidance` match in `hooks/README.md`;
- `pnpm charter:validate` passes on the staged set before `git commit`.

## Tests

- `tests/unit/ax-runtime-identity-docs.test.ts`, test `hook source is
  repository-relative and snapshot-backed`: replace the
  `config.runtime.hooks.registrations.some(...)` assertion with
  `assert.equal(config.runtime.hooks.registrations, undefined)`. Keep
  `sourceDir` and the README assertions. This is the only test that asserts
  declaration absence.
- `tests/unit/skill-rule-eval-contract.test.ts` and
  `tests/unit/hook-registration-contract.test.ts`: the edits in
  [Charter coverage](#charter-coverage).
- Every other test stays unchanged and must pass, including:
  - `tests/unit/pi-enforcement.test.ts`;
  - `tests/integration/block-agent-force-push.test.ts`;
  - `tests/integration/block-delete-outside-cwd.test.ts`;
  - `tests/unit/hook-registration.test.ts`;
  - `tests/integration/hook-registration-runtime.test.ts`.

  The generic registration code they exercise does not change.

## Documentation

Two edits to `hooks/README.md`. Avoid "exception" and "deviation" wording.

1. **Status paragraph** (after `pnpm ax hooks validate`, about lines 38 to
   43). Replace exactly these two sentences:

   > They verify hook path presence, configured link targets, and every
   > AX-owned Codex and Claude registration. Missing, duplicate, or stale
   > owned registrations fail validation.

   with:

   > They verify hook path presence, configured link targets, and every Codex
   > and Claude registration that `runtime.hooks.registrations` currently
   > declares. Missing, duplicate, or stale entries of a declared registration
   > fail validation. They ignore entries that an earlier sync left in the
   > harness files for a registration that is no longer declared.

   The Codex trust and content-comparison sentences that follow stay
   unchanged.

2. **"Codex and Claude registration" section.** Keep the existing paragraph
   about how declared registrations sync. After it, add this paragraph (line
   wrapping may differ; the `skill-rule-evals` assertion tolerates
   whitespace between the quoted words):

   > Tracked `ax.config.json` declares no registration. Pi enforces
   > `block-agent-force-push` and `block-delete-outside-cwd` in-process
   > through `hooks/pi/policy.ts`. Entries an earlier sync wrote into
   > `~/.claude/settings.json` and `~/.codex/hooks.json` remain in those
   > files. Sync neither updates nor removes them, and status and validate do
   > not inspect them.

The guard sections stay. They describe CLIs and generic behavior that still
exist. Every README assertion in `ax-runtime-identity-docs.test.ts` and
`agent-instructions.test.ts` still holds; none reads the replaced status
sentences.

At planning, a grep found no `AGENTS.md`, `instructions/AGENTS.md`,
`rules/**`, `docs/ax.md`, or skill text that describes these two
registrations. Execute greps again. Any guard-specific hit joins the commit
together with its contract's scenario edit. Generic registration text stays
for MR 3.

## Acceptance and proof

First visible proof: an isolated HOME starts from the state `origin/main`'s
own `ax sync` writes. The feature branch's `pnpm ax sync` then leaves both
harness files byte-identical, and `pnpm ax validate` passes.

Named verification layers:

1. **Full suite.** Run `pnpm test` at `origin/main` before any edit and at the
   final head. Record pass counts and wall times. The test count must not
   change, because no test is added or removed.
2. **Validators.** At the final head, run `pnpm charter:validate`,
   `pnpm skills:validate`, and `pnpm run lint-format`. Also run
   `pnpm charter:validate` on the staged set before the commit.
3. **Pi guard enforcement.**
   - `tests/unit/pi-enforcement.test.ts` and both `block-*` integration tests
     pass unchanged.
   - On the isolated runtime from layer 4, load the installed policy with
     `node --input-type=module -e "<import <HOME>/.agents/hooks/pi/policy.ts; print shellDenial('git push --force origin x', '<tmp>', false) and shellDenial('rm -rf ../outside', '<tmp>/ws', false)>"`.
     Record the `Force-push policy: ...` and `Deletion policy: ...` outputs.
   - If Node 26 does not load the `.ts` import directly, record the error and
     rely on the in-repo tests.
4. **Isolated-HOME transition (`ax sync`, `ax validate`).**
   1. `git clone` the repository at `origin/main` into a temporary directory.
      Run `pnpm install --frozen-lockfile` there.
   2. With `HOME=<tmp>/home`, `AX_ISOLATED_RUNTIME=1`, and
      `--runtime-root <tmp>/runtime`, run that clone's
      `pnpm ax sync --profile work`. This writes the real legacy
      registrations and links.
   3. Confirm that both harness files contain the two exact
      `pnpm exec tsx ~/.agents/hooks/<id>.ts` commands. Record the
      `shasum -a 256` of both files.
   4. From this worktree, with the same HOME and runtime root, run
      `pnpm ax sync` (no `--profile`). Then run `pnpm ax status` and
      `pnpm ax validate`.
   5. Record that both digests are unchanged and that neither harness file
      appears in `changedPaths`. Record that status and validate report no
      `hook_registration_*` finding and no `codex_hook_trust_unverified`
      warning, and that validate passes. Record that `~/.claude/hooks`,
      `~/.codex/hooks`, `~/.claude/skills`, and `~/.codex/skills` are still
      symlinks to their earlier targets.
   6. Run `pnpm ax hooks sync` and `pnpm ax hooks validate`. Record the same
      unchanged digests and a pass.
   7. Run `pnpm ax sync` again, then `pnpm ax validate`. Record the same
      result.

   If validate reports the leftover entries, stop and return to Plan, as
   [Behavior](#why-sync-and-validate-leave-the-live-entries-alone) states.
   If a non-hook surface cannot complete in isolation for an environmental
   reason, such as network access or a config validator:
   - record the error;
   - seed the selected profile as `selected-profile.json`;
   - rerun steps 2 and 4 to 7 with `pnpm ax hooks sync` and
     `pnpm ax hooks validate`;
   - state the narrower layer.
5. **Mutation proofs.** Each new assertion must fail once against a mutation,
   then pass. Record each failure.
   - Restore `"registrations"` with either entry in `ax.config.json`. The
     `ax-runtime-identity-docs` assertion fails.
   - Remove the `Pi enforces ...` sentence from a scratch edit of
     `hooks/README.md`. The `skill-rule-evals` match fails. Revert before
     committing.
6. **Reference grep** at the final head, excluding `.agents/plans/**` and
   `openspec/changes/archive/**`:
   - `rg -n '"registrations"' ax.config.json` matches nothing.
   - `rg -n "pnpm exec tsx ~/.agents/hooks/block-(agent-force-push|delete-outside-cwd)"`
     matches only the guard modules' own usage strings, `hooks/README.md`'s
     metadata and help examples, and test fixtures. Each one is out of scope
     for MR 2.
7. **Shared behavior review.** Run `writing-skills` against the changed
   `hooks/README.md` behavior text and record the outcome.
8. **Native commit.** Commit from the worktree root with
   `git -c core.hooksPath=.vite-hooks/_ commit` and pass the full-suite hook.
   Never use `--no-verify`. Record:
   - the hook output;
   - the `.vite-hooks/_` digest comparison;
   - the read-only `git config --get core.hooksPath` value.
9. **After authorized merge.**
   1. Find the worktree that owns `refs/heads/main` with
      `git worktree list --porcelain`, and require a clean tree.
   2. Run `git pull --ff-only origin main` and verify that `HEAD` equals
      `origin/main`.
   3. Run `pnpm ax sync`, then `pnpm ax validate`.
   4. Report the observed result against
      [What the next live `pnpm ax sync` does](#what-the-next-live-pnpm-ax-sync-does-on-this-machine).
      Both live harness files must be byte-identical to their pre-sync
      digests.

## Delivery boundary and risk

Delivery is one final GitLab MR on the work-profile route, with Nitro,
targeting `main`. Publication follows the active managed Pi workflow. A merge
needs separate user authority.

Setup, following MR 1:

- Fetch `origin`. Create a fresh branch `retire-claude-codex-guards` from
  `origin/main` in this worktree. The merged `daring-marmot` branch is not
  reused.
- Leave the superseded untracked `.agents/plans/drop-tsx-native-node.md` in
  place. It is a private superseded draft. Deleting it is a destructive
  action that neither the user's acceptance nor `vp-stack-rest` authorizes,
  so Execute never deletes, moves, stages, or commits it. Stage paths by name
  (never `git add -A` or `git add .`) so it cannot enter a commit.
- Never run `vp config`, `mise run setup`, or any `git config` write in this
  shared clone.
- If `.vite-hooks/_` is missing or differs from a fresh dispatcher, rerun
  MR 1's cutover bootstrap steps 2 to 6 against `origin/main`:
  1. clone the repository;
  2. run `pnpm install --frozen-lockfile`;
  3. run `pnpm exec vp config` in the clone;
  4. run the absolute-path and byte-identical checks;
  5. `cp -R` the result back.

  Record the digest set.
- Every later commit uses the same relative per-command override. This covers
  Review repairs, hosted repairs, and merge-of-`main` reconciliation
  (`git merge --no-ff --no-commit`, then the override commit). Each one
  rechecks the digests, the cap count, and the untracked-draft check.

Commit:

| Commit | Files |
| --- | --- |
| 1. Stop registering the Claude/Codex guards from tracked config | this plan; `ax.config.json`; `hooks/README.md`; `tests/unit/ax-runtime-identity-docs.test.ts`; `tests/unit/skill-rule-eval-contract.test.ts`; `tests/unit/hook-registration-contract.test.ts` |

Forecast: 6 changed paths. About 40 changed lines outside the plan, and about
320 including it.

**Enforced cap count.** Before each commit, after staging, count
`git diff --cached --name-only <merge-base of origin/main and HEAD>` and
record the result. Above 50, do not commit. Stop and return to Plan. The cap
cannot be waived.

**Untracked-draft check.** Before each commit, after staging, confirm that
`.agents/plans/drop-tsx-native-node.md`:

- is absent from `git diff --cached --name-only`;
- is absent from `git diff --name-only <merge-base of origin/main and HEAD>`
  together with the staged set;
- appears in `git status --porcelain` only as untracked (`?? `).

Record the three results. If the file is staged, unstage it by name with
`git restore --staged` before committing. If it is missing or tracked, stop
and report; do not recreate or delete it. The 6-path forecast never counted
this file, so it stays unchanged.

Why one commit: the config removal and its test, doc, and scenario edits are a
single change. The charter requires the scenario edits in the same commit as
the surfaces they cover.

Risks:

- **Leftover live entries.** The leftover entries stay in both live harness
  files and still run the guard CLIs through `tsx` if either harness ever
  starts. This is accepted: neither harness runs, the guard modules and `tsx`
  stay until MR 3 and MR 4, and MR 3 removes the entries.
- **Hidden validate dependency.** The code reading shows that validate does
  not inspect undeclared registrations. If layer 4 shows otherwise, Execute
  stops and returns to Plan rather than widening scope.
- **Broken unowned `SessionStart` command.** Both live files hold an unowned
  `startup-git-sync` `SessionStart` command that uses the tsx loader by
  absolute path. It will break after MR 4. Neither harness runs. MR 3 or MR 4
  records it.

### Rollback

Rollback reverts the commit through a normal MR, then runs `pnpm ax sync` from
the merged `main` worktree. That sync re-activates both declarations, so it
runs the existing renderer. In `scripts/ax/hook-registration.ts`,
`renderHookRegistrationDocument` first calls `removeOwnedRegistrations`. That
function removes every `type: "command"` entry whose command matches
`ownedCommand` (any command containing `.agents/hooks/<id>.ts`) across all
events and matchers, including unowned commands such as
`echo ~/.agents/hooks/block-agent-force-push.ts`. It drops a matcher object
that it empties, together with that object's unrelated keys, and then pushes a
fresh `{ matcher, hooks }` object. The rollback sync can therefore delete
content AX never wrote. The inspection below guards it.

1. **Inspect** the live `~/.claude/settings.json` and `~/.codex/hooks.json`
   before any rollback sync, read-only, for:
   - (a) any command containing `.agents/hooks/block-agent-force-push.ts` or
     `.agents/hooks/block-delete-outside-cwd.ts` that is not exactly the
     legacy AX-rendered `pnpm exec tsx ~/.agents/hooks/<id>.ts`;
   - (b) any matcher object under `^Bash$` (or any other matcher whose every
     command contains a guard path) that carries keys other than the
     `matcher` string and `hooks`.
2. **Preserve** both files before the sync.
   - AX transaction backups live under the runtime root's `backups` folder
     (`runtimePaths` in `scripts/ax/runtime-sync.ts`; the default root is
     `~/.agents/runtime` from `defaultRuntimeRoot` in
     `scripts/ax/profile-state.ts`). `createVerifiedBackup` in
     `scripts/ax/backup-store.ts` stores each entry at
     `~/.agents/runtime/backups/hook-registration-<claude|codex>/<basename>-<hex>/<backupId>/`,
     where `<basename>` is `settings.json` or `hooks.json`, `<hex>` is the
     SHA-256 of the resolved absolute target path, and the entry holds
     `payload` (the copied file) and `metadata.json` (`targetPath`,
     `contentHash`, `backupId`). The asset name `hook-registration/<target>`
     is sanitized to `hook-registration-<target>`.
   - `applyPreparedTransaction` in `scripts/ax/transaction-engine.ts` writes
     that backup only when a sync replaces the file, just before the
     replacement, and `rotateBackups` keeps the newest 7 entries per file. The
     rollback sync therefore records a backup of the pre-sync file there
     itself. AX has no restore command; `restoreVerifiedBackup` has no CLI
     caller.
   - Before the sync, an existing entry counts as the preserved copy only if
     its `payload` is byte-identical to the current live file (`cmp`). If no
     such entry exists, make a manual copy of each file outside every Git
     work tree and the runtime root, and record its `shasum -a 256`.
3. **Decide.**
   - If (a) and (b) find nothing, the sync is safe. Revert, sync, and run
     `pnpm ax validate`.
   - If (a) or (b) finds anything, STOP before the sync and report it to the
     user. Recovery is a hand-edit, not a whole-file restore: after the sync,
     re-add each removed unowned command and each lost matcher key from the
     preserved copy into the post-sync file, keeping the newly rendered
     registrations. Restoring the whole preserved file would drop the
     re-rendered registrations. Every later sync repeats the removal while
     the registrations are declared, so the same inspection and hand-edit
     apply after each one until MR 3's exact legacy-command criterion lands.

The stale entries from before MR 2 stay in both live files until MR 3. MR 2
never touches them. In the common case, with no unowned match, rollback is
simply revert plus sync: the renderer removes the exact legacy commands and
adds each declared command once, so re-rendering creates no duplicates. The
inspection step is the guard for the uncommon case.

## Left for MR 3

MR 3 is the removal-only retirement of Claude and Codex support, planned after
MR 2 merges. It must meet these constraints. MR 2 implements none of them.

- **(a) Exact cleanup of the live entries.** Cleanup of the leftover entries in
  `~/.claude/settings.json` and `~/.codex/hooks.json` must delete only
  commands AX itself rendered. It must preserve:
  - unowned commands that only contain the guard path, such as
    `echo ~/.agents/hooks/block-agent-force-push.ts`;
  - matcher-level keys.

  The existing `ownedCommand` predicate ignores event and matcher and matches
  any command containing the path. MR 3 therefore needs an exact
  legacy-command criterion and a preservation test. That criterion is
  event, matcher, and a `{ type, command }` object with the exact rendered
  command.
- **(b) Emptied matchers.** A matcher that cleanup empties keeps its unrelated
  keys.
- **(c) Hook symlink retirement.** The `retiredTargets` design for the
  `~/.claude/hooks` and `~/.codex/hooks` symlinks must extend:
  - the existing `runtimeSkillRoots`/`validateRuntimeAssetRoots` ownership
    boundary;
  - physical path identity (`validateIndependentRuntimeRoots`,
    `resolveConfiguredRootLocation`).

  It must cover a hooks-only sync with a retired link under a remote wildcard
  skill target. `configuredDesiredPaths` is not a complete inventory of skill
  destinations: `configuredSkillNames` skips remote wildcard names
  (`scripts/ax/runtime-sync.ts`, about lines 1086 to 1148).
- **(d) Guard modules and their tests.** MR 3 owns the guard-module CLI strip
  (stdin payload parsing, deny JSON, `--agent-discovery`, `--help`, `main()`,
  and the payload helpers in `hooks/shell-command.ts` that only those use).
  It also owns rewriting the `block-*` integration tests to call
  `findForcePush` and `evaluateCommand` in-process.
- **(e) Rollback after MR 3.** Rollback after MR 3 cannot rely on a plain
  revert plus sync. That sync deletes nothing, so it would not undo MR 3's
  cleanup.

Not verified by the author, who has no shell:

- the baseline test count and wall time;
- whether Node 26 loads the installed `.ts` policy directly in layer 3;
- whether a full isolated `ax sync` completes surfaces that need the network
  in layer 4;
- the runtime result of the validate reasoning, which layer 4 proves.

Confidence: 0.92 that the plan executes as written without returning to Plan.
The main residual risk is an undocumented validate dependency on the harness
files, which layer 4 detects.

## Open questions

None.
