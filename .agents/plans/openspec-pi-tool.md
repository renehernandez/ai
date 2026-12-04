# OpenSpec sync generates for Pi only (MR 3b)

## Readable Summary

`ax openspec sync` accepts Pi as its sole active tool. Keep canonical skills
in `.agents/skills/openspec-*` and canonical commands in
`.agents/commands/opsx/*.md`. Publish four relative skill links under
`.pi/skills/` and four relative command links at
`.pi/prompts/opsx-{apply,archive,explore,propose}.md`. Pi reads `.agents/skills`
and discovers those flat project prompts; the links do not duplicate content.
Retire only this repository's nine tracked legacy OpenSpec links. Release one
independent MR between MR 3 and MR 4, with no changes to MR 3's removal work.

## Resume the staged implementation

Continue from the previous implementer's staged, uncommitted work in this
worktree; do not restart or discard it. The handoff reports 162 passing focused
tests, idempotent isolated sync, and Pi discovery of four prompts and four
skills. Reuse those results as context, not final proof after repairs. Resolve
the outstanding charter-gate assertion failure in
`tests/unit/openspec-lifecycle-overlay-contract.test.ts` before committing.

## Generator discovery

An implementer already ran discovery twice with isolated HOME using OpenSpec
1.15.0. Both runs exited 0 without prompting and emitted five skills and five
prompts. Reuse the fresh and configured confirmation evidence when present;
rerun any missing confirmation and capture the verbatim Archive inputs as
specified below. A matching result does not reopen planning.

Use the installed OpenSpec 1.15.0 executable. In two separate disposable
roots under `/tmp`, isolate `HOME` and set `XDG_CONFIG_HOME` to an isolated
directory containing `openspec/config.json` with `profile: "custom"`,
`delivery: "both"`, and `workflows: ["propose", "explore", "apply", "archive"]`
(JSON). From each root run the same noninteractive command:

```sh
env HOME="$scratch_home" XDG_CONFIG_HOME="$scratch_config_home" openspec init . --tools pi --profile custom < /dev/null
```

1. Start with only `openspec/config.yaml` containing `schema: spec-driven`.
2. Start with a copy of this repository's complete `openspec/` tree (config,
   specs, and changes), plus its prior generated `.agents` OpenSpec assets and
   `.claude`/`.codex` links. Preserve links as links; do not use live paths or
   copy `.git`. Inventory the copied inputs before running the command.

The confirmed Pi layout includes four
`.pi/skills/openspec-{apply-change,archive-change,explore,propose}/SKILL.md`
files with matching `name:` frontmatter and four regular
`.pi/prompts/opsx-{apply,archive,explore,propose}.md` files, plus
`.pi/skills/openspec-sync-specs/SKILL.md` and `.pi/prompts/opsx-sync.md`.
Those two unrequested outputs are expected for this custom profile; neither
is present in the live repository today. Record the exact argv, output and
inventory from both confirmation runs. **Stop before editing and return the
evidence to Plan only if a confirmation differs from the recorded success:**
nonzero exit, prompting, or a different asset inventory or layout. The
configured-tree run is required; a fresh-tree result alone is insufficient.

Discovery also ran all eight requested Pi assets through the existing
normalizer and validator in a disposable candidate. Six passed. The generated
`openspec-explore/SKILL.md` and `opsx-explore.md` retained upstream permission
to create or update artifacts after confirmation. In `scripts/ax/openspec-sync.ts`,
`validateGeneratedAssets` reports `openspec_adapter_lifecycle_overlay_invalid`
for the skill and `openspec_command_lifecycle_overlay_invalid` for the canonical
`explore.md` when `lifecycleOverlayValid` rejects residual `MAY create OpenSpec
artifacts` or `capturing thinking, not implementing` text. Re-run this probe
only to pinpoint the exact rejected passage and missed replacement in each
asset. The known pattern mismatch is an Execute repair, not a discovery gate.

OpenSpec's `update .` scans disk for tools and has no `--tools` switch;
`init . --tools pi --profile custom` makes tool selection explicit. Pi 1.7.0's
`dist/core/prompt-templates.js` loads direct `.md` children of `.pi/prompts`
and follows file symlinks. Its `dist/core/skills.js` deduplicates by resolved
path. These are the precedents for using links rather than copied prompt text
or a Pi extension.

## Implementation and ownership

Extend the existing OpenSpec owner, `scripts/ax/openspec-sync.ts`. Reuse its
candidate normalization, relative-link validation, managed-path enumeration,
and transaction engine. No new generator, publication path, deletion engine,
or config shape.

- **Pi-only policy.** Default `tools` to `["pi"]`. In
  `validateResolvedConfig`, reject every active tool other than `pi` with
  `openspec_config_unknown_tool`, even if it appears in a target map. Preserve
  empty-list, duplicate, path and delivery validation. Inactive legacy
  target-map entries remain valid retirement inputs; they cannot select a
  generator. Defaults and the only edited `ax.config.json` block are:

  ```json
  {
    "tools": ["pi"],
    "canonicalSkillsDir": ".agents/skills",
    "canonicalCommandsDir": ".agents/commands",
    "skillTargets": { "pi": ".pi/skills" },
    "commandTargets": { "pi": ".pi/prompts" }
  }
  ```

  The active Pi command target is required for command delivery and resolves
  to `.pi/prompts`, the directory Pi actually scans. An explicit empty map
  still fails with `openspec_config_command_targets_empty` for command
  delivery. Keep inactive entries using the existing `<target>/opsx` shape.
  Extend `validateConfiguredPathCollisions` to reject inactive retirement
  paths that equal, contain, or sit inside active or canonical managed paths
  before cleanup. Compare the paths acted on (legacy command `opsx` and Pi
  prompt leaves, not their container directories); account for redirected
  parents without following managed symlink leaves. Report both conflicting
  paths with the existing `openspec_path_collision` code.
- **Generate cleanly in the candidate.** Always run `init . --tools pi
  --profile custom` in the isolated candidate, including for configured
  trees and repairs. Keep config confirmation, isolated generator config,
  and restoration of the confirmed `openspec/config.yaml` bytes. After
  candidate path validation and before generation, remove candidate-only
  managed skill directories, canonical `opsx`, and configured legacy target
  leaves. Also clear the expected flat `opsx-<id>.md` output leaves. Remove
  only regular files or symlink leaves for the flat paths, without following
  them; reject a directory or special node at a reserved leaf. Do not clear
  `.pi/prompts` or touch unrelated prompts. Use the actual `.pi/skills` and
  `.pi/prompts` generator roots for cleanup and import even when configured
  paths differ; custom skill link destinations still use the target map.
- **Normalize and expose through the same target mechanism.** Use the existing
  `WORKFLOW_ASSETS` catalog and import only the configured workflows enabled
  by the selected delivery. The defaults remain apply, archive, explore, and
  propose. Import their fresh skills from `.pi/skills` and their expected
  regular flat prompts into `<canonicalCommandsDir>/opsx/<id>.md`. Discard
  all unrequested generator output with the disposable candidate; do not
  publish, link, or hash it, or treat it as drift or an error during sync.
  With the default workflows this discards the extra `openspec-sync-specs`
  skill and `opsx-sync` prompt; explicit `workflows: ["sync"]` with `both`
  delivery publishes that skill and prompt. Do not accept a stale canonical
  command or generated symlink as a substitute for a missing regular
  generator output. Derive `opsx-<id>` once per canonical command entry in
  `WORKFLOW_ASSETS`. Use that identity for the flat basename (with `.md`)
  in generator import and link routing, and for the slash invocation.
  Share one exact invocation-marker builder between command normalization
  and validation. Keep explicit-only markers, lifecycle overlays and hashes.
  AX's Explore overlay owns the read-only boundary. In the existing Explore
  branch of `normalizeLifecycleOverlay`, adapt the same match-and-replace
  patterns to both verbatim 1.15.0 Pi inputs, including permission conditioned
  on user confirmation. Keep `lifecycleOverlayValid` at least as strict as it
  is today. Preserve `OpenSpec artifacts require Plan authority; remain
  read-only in this adapter.` and the full `LIFECYCLE_OVERLAYS.explore` text:
  no creation or updates to artifacts, repository files, trackers, or providers
  in Explore; return evidence and route durable work to Plan. Replace any
  conflicting upstream body wording rather than relying on the appended
  overlay to override it. Do not add a new mechanism or relax validation.
  In the same normalizer, adapt `archiveTransforms` to the verbatim 1.15.0
  Archive skill and Pi prompt. Keep drift detection and the existing lifecycle
  validator at least as strict. Each incomplete-artifact or incomplete-task
  branch reports the problem and has one `STOP; incomplete work blocks
  archival`, without asking the user to confirm they want to proceed. Cancel
  only stops: offer it once per applicable choice list, and never route it to
  archival or show it in a success summary. Remove the entire
  archive-with-warnings output path, including any examples of archival with
  incomplete work or skipped sync; do not leave doubled quotes (`""Cancel""`).
  Keep the required-spec-sync blocker: do not archive with unresolved sync
  blockers, required delta specs unsynchronized, or failed verification.
  Replace each consumed candidate prompt with a relative symlink to the
  normalized canonical file. Treat Pi command targets as individual leaves
  in the existing command-target normalization, validation and
  `managedOpenSpecPaths`; never treat the prompts directory as a transaction
  operation. Plan expected leaves and any previously managed links for command
  identities from the same full `WORKFLOW_ASSETS` catalog, not a second list
  or just the active inventory. Discover retired links at the fixed
  `.pi/prompts` root independently of `commandTargets`, including when that
  map is empty in skills-only delivery. Identify them by the exact relative
  target to the canonical command. Retire them if that workflow or command
  delivery is removed; do not enumerate unrelated prompts as managed or retire
  lookalike files.
  Continue using the existing legacy target shape for inactive map entries.
  Extend the existing `replaceRelativeSymlink` / `validateRelativeSymlink`
  helper boundary: share canonical relative target text construction with
  the writer, and share one exact lexical identity check across active
  validation, retired-link enumeration, and `openspec_prompt_collision`.
  Keep referent resolution separate from identity: active validation still
  checks the referent, but an obsolete link with exact canonical target text
  remains owned even if its canonical file is missing.
- **Safety and status.** Use existing containment and collision validation
  for the generator roots, configured targets and flat leaf parents. Reject
  redirected or non-directory `.pi`/prompt parents before cleanup, and
  recheck generator paths before importing or linking. Validate the live
  expected prompt links using `validateRelativeSymlink` against the canonical
  file, and report stray owned links when their delivery is retired. Pass
  each expected flat leaf through the same hash, dirty-path, transaction,
  recovery and post-apply checks as other targets. After candidate validation
  and dirty-path checks, but before applying the transaction, inspect each
  active expected live prompt leaf without following symlinks. Only a missing
  leaf or a symlink with the exact canonical relative target is eligible.
  Refuse an existing regular file or unrelated symlink with
  `openspec_prompt_collision` and the conflicting path, even if Git reports
  it clean. Candidate-only cleanup does not grant live ownership. Failed
  generation or candidate validation must not modify live content.

## Repository migration and scope

Use `pnpm ax openspec sync` to regenerate the four canonical skills and four
canonical commands and their four `.pi/skills` and four `.pi/prompts` links.
If the staged assets prevent sync in the owned worktree, regenerate in the
clean disposable checkout described below and carry back only the verified
canonical assets and relative links; do not bypass dirty-path protection or
reset the staged work. Expect OpenSpec `generatedBy` to move from
1.4.1 to 1.15.0, Pi command references to use `/opsx-<id>`, and commands to
carry Pi frontmatter and `$@` arguments without weakening the AX overlays.
Diff `.agents/skills/openspec-explore/SKILL.md` and
`.agents/commands/opsx/explore.md` against the exact effective base. Keep the
existing read-only text byte-identical where possible: expect only the Pi
trigger and format changes above, regenerated metadata and hashes, and edits
needed to remove contradictory write permission. In particular, do not
preserve the base's `Creating OpenSpec artifacts is fine` guardrail; make it
consistent with the base's read-only sentence and AX overlay. Verify neither
final asset grants Explore write permission, even after confirmation. Read
both regenerated Archive assets (`.agents/skills/openspec-archive-change/SKILL.md`
and `.agents/commands/opsx/archive.md`) in full and verify their completion
checks, option routing, and output examples against the Archive contract above.
The confirmed `openspec/config.yaml` and existing specs and changes must not
be rewritten by generation.

Before removing legacy links, use `git ls-files .claude .codex` and verify
exactly nine tracked symlinks: `.claude/commands/opsx`,
`.claude/skills/openspec-{apply-change,archive-change,explore,propose}`, and
`.codex/skills/openspec-{apply-change,archive-change,explore,propose}`. In
commit 2, use `git rm` on exactly those links and require
`git ls-files .claude .codex` to return no paths. Do not clean up
legacy links in other repositories by default; only targets explicitly kept
as inactive map entries use normal AX retirement. Update the generated-asset
scenario in `openspec/specs/ax-openspec/spec.md` to name Pi as the active tool
and require the skill and flat prompt links to their canonical owners.

Update the explicit OpenSpec trigger in `rules/docs-and-specs.md` and
`openspec/specs/agent-workflow-modes/spec.md` to name Pi's `/opsx-*` form.
Keep explicit `openspec-*` adapter invocation and ordinary-language lifecycle
routing unchanged.

Archive's delegation to the never-installed `openspec-sync-specs` skill
predates this MR and is out of scope. Keep the accepted four-entrypoint default
inventory; do not add the sync skill or prompt to fix the delegation.

Out of scope: other `ax.config.json` blocks, `hooks/**`, other rules,
`openai.yaml`, `automations/**`, historical plans and changes, AX live runtime
sync, and any dependency or toolchain changes. In shared test files, edit only
OpenSpec fixtures or append the dedicated contract case; leave MR 3's fixtures
and assertions untouched.

## Verification and stop conditions

- **OpenSpec unit and recovery tests.** Update the Pi fixtures and helpers in
  `tests/unit/openspec-sync-safety.test.ts` and
  `tests/unit/openspec-recovery-e2e.test.ts`. Every success fake must emit the
  full expected inventory even if the case only changes one file. Assert
  exact configured-tree generator argv, canonical import and relative prompt
  links, `current` on repeat, untouched unrelated prompts, and retirement of
  a retired workflow's owned link. Also test transition from command delivery
  to `delivery: "skills", commandTargets: {}`: report exact-owned flat links
  as unexpected before sync, retire them on sync even when a canonical
  referent is missing, preserve unrelated prompts (including lookalike files
  or non-owned links), then report `configured` and `current` on repeat.
  Exercise inactive legacy-map retirement
  with `pi` still the sole active tool. Add a config-validation regression:
  `skillTargets: { pi: ".pi/skills", codex: ".pi/skills" }` fails with
  `openspec_config_invalid` containing `openspec_path_collision` before any
  CLI invocation or cleanup; moving the inactive target to `.codex/skills`
  passes config validation and preserves normal retirement. Verify omitted
  command targets use the Pi default and an explicit empty map fails when
  commands are enabled. For
  explicit `codex` and `claude` (with matching target entries), assert rejection
  before any CLI invocation
  or tree mutation. Retain path, collision and dirty-path coverage, including
  a `.pi/prompts` escape, a directory at an expected prompt leaf, and a dirty
  managed prompt leaf. In the safety suite, use a fake generator that emits
  the full expected inventory plus `openspec-sync-specs`, `opsx-sync`, and a
  third unknown extra. Assert sync succeeds, publishes exactly the four owned
  skills and four owned prompts through their canonical files and Pi links,
  and leaves none of the extras anywhere in the live tree. Add a separate
  `workflows: ["sync"]` regression with `both` delivery: require only the
  canonical `openspec-sync-specs` skill and `sync.md` command and their Pi
  links, including `.pi/prompts/opsx-sync.md`. With a complete
  generator inventory, seed a clean, tracked regular prompt at an active
  expected leaf; require
  `openspec_prompt_collision` with that path and unchanged live bytes and
  tree. Cover an unrelated symlink at an active leaf with the same error and
  no link replacement. A no-output fake on a configured fixture must fail
  with `openspec_candidate_invalid`. Separately
  seed a stale regular `.pi/prompts/opsx-archive.md`, have the fake emit
  everything except archive, and require `openspec_candidate_invalid` with
  `openspec_command_missing` for `archive.md` and unchanged live bytes.
- **CLI integration and charter contracts.** Update only the OpenSpec fixture,
  fake and assertions in `tests/integration/ax-cli.test.ts`; assert the skill
  and prompt links and their canonical targets. Capture the full verbatim
  Archive skill and Pi prompt from a real disposable-HOME OpenSpec 1.15.0
  generator run. Keep the two raw inputs as shared test fixtures; do not
  substitute excerpts, synthetic bypass lines, or normalized shipped assets.
  Feed those fixtures to the Archive RED/GREEN charter scenarios in
  `tests/unit/openspec-lifecycle-overlay-contract.test.ts` and emit them from
  the OpenSpec fakes in `tests/unit/openspec-sync-safety.test.ts` and
  `tests/integration/ax-cli.test.ts`. Assert the clean Archive contract above
  for both output shapes through normalization and sync. In scratch, mutate
  the normalization to let a real upstream bypass survive; the focused proof
  must fail in the charter scenario and in the safety and CLI sync coverage.
  Keep the charter's named RED/GREEN assertions on the owning path; repair the
  failing assertion against the verbatim fixtures rather than weakening it.
  In the same contract test,
  use verbatim 1.15.0 Pi Explore skill and prompt text as fixtures. For each,
  show the existing validator rejects the old normalization with a residual
  permission passage, then assert the adapted output passes
  `lifecycleOverlayValid`, preserves the read-only sentences, and contains no
  permission to create or update artifacts, including the fixture's
  confirmation-based wording. Append an OpenSpec-only
  GREEN assertion in `tests/unit/skill-rule-eval-contract.test.ts` comparing
  the staged `runtime.openspec` block to the Pi config above. Prove the key
  regressions with focused mutations in scratch: restoring `update`, allowing
  an active legacy tool, skipping flat cleanup, or omitting flat link
  publication must fail the corresponding assertions.
- **End-to-end sync and Pi discovery.** In a disposable clone with the
  effective base's tracked assets, use the final sync code and config with
  real OpenSpec. First sync must report `synchronized` with exactly the
  migration paths (four canonical skill directories, canonical `opsx`, and
  eight Pi links); stage those scratch paths for comparison so new links are
  included. The resulting canonical assets and Pi links must match the final
  implementation tree exactly. Run a second sync for `current` with no
  changed paths, and `pnpm ax openspec status` and `pnpm ax openspec validate`
  for `configured` without findings. Repeat status and validation with the
  nine obsolete links absent. From that scratch checkout with an empty
  `PI_CODING_AGENT_DIR`, run Pi 1.7.0 with `--mode rpc --no-session --offline`
  and one-time `--approve` for the trust-protected project prompts and skills.
  RPC startup requires a selected model, but `get_commands` only reads local
  command metadata. Select `--provider openai --model gpt-4o-mini` with
  `--api-key unused-for-discovery` (a non-persistent placeholder, not a real
  credential); no provider login or live access is needed. Send only
  `get_commands` and record all four `opsx-*` names as project templates,
  sourced from the flat paths. Do not execute the prompts or call a model.
- **Repository and native hook proof.** Reuse the recorded pre-edit
  `pnpm test` unit/integration count; if missing, obtain it from the effective
  base in a disposable checkout, not by resetting the staged work. Run
  `pnpm run lint-format`, staged
  `pnpm charter:validate`, `pnpm skills:validate`, and the full native hook as
  specified under [Commits](#commits). Run `writing-skills` against the
  regenerated adapters and the revised explicit trigger rule before committing.
  Stage the associated `lifecycle-authority` RED/GREEN assertions in
  `tests/unit/agent-workflow-lifecycle.test.ts`: `/opsx-*` explicitly invokes
  the matching adapter; ordinary language still does not. Audit the effective
  diff for legacy tool names only in rejection or retirement coverage, and
  require `git ls-files .claude .codex` to be empty after staging commit 2.

Stop for a mechanism-level generator or overlay incompatibility: one that
cannot be resolved within the accepted generation and normalize/replace
mechanisms without a new mechanism or weaker validation. An overlay pattern
mismatch, including the known Explore findings, is not itself a stop; repair
it in scope and rerun the validator. Keep the discovery stop above and stop
for unresolved contradictory triggers, failed Pi discovery, or another material
discrepancy with the accepted plan. On a material discrepancy, Execute stops,
commits nothing further, and reports the evidence; the orchestrator may resolve
it through a fresh author pass. Repair ordinary in-scope validator/test
failures before committing.
Stop if the measured effective diff exceeds 50 files.

## Commits

Make exactly two implementation commits in this MR. Each passes the native
pre-commit hook on its own staged set: staged lint and format, charter gate,
shared skill validation, and the full `pnpm test` unit and integration suite.
Do not leave commit 2's changes unstaged in the worktree during commit 1's
hook: the full test suite reads the working tree.

| Commit | Staged set | Changed files (forecast) |
| --- | --- | ---: |
| 1. Switch OpenSpec generation and delivery to Pi | `scripts/ax/openspec-sync.ts`, `ax.config.json`, the five OpenSpec test files named above, two verbatim Archive fixtures, `tests/unit/agent-workflow-lifecycle.test.ts`, `docs/ax.md` (describe Pi-only output and `/opsx-*` invocation), `rules/docs-and-specs.md`, both canonical spec files named above, this plan, eight regenerated `.agents` files and eight new `.pi` links | 31 |
| 2. Retire the old repo-local OpenSpec entrypoints | Only the nine tracked legacy symlinks verified in Repository migration and scope | 9 |

The unit and CLI tests build disposable fixtures; they do not require the
old links in the checked-out repo or require their absence. The decisive
repository-state proof is `pnpm ax openspec validate`: changing the config
and code alone leaves old command invocation markers and missing Pi links.
Stage the regenerated assets and Pi links with commit 1 so its checkout
validates and exposes the commands. This also stages the canonical assets
with their required `openspec-lifecycle-overlay` scenario file, which the
charter gate requires in the same commit. The new config omits the legacy
targets, so status and validation ignore those links; prove `configured`
with them still present before committing. Keep the tracked-link absence
audit for commit 2, after their deletion. Those nine paths are outside the
charter behavior-surface registry, so commit 2 needs no duplicate scenario
edit. Record both native hook results; publish only the final head.

## Delivery, size and rollback

One atomic MR, no POC and no additional split. MR 3b is independently based
on `main` and ordered after MR 3, before MR 4 and then the Vitest migration.
Use the managed workflow's exact-head local review and Ready GitLab
publication with the configured hosted gates. Merge and cleanup are outside
the implementer's task and belong to Finish.

Forecast: **40 distinct changed paths** across the two commits. Expect about
1,600–2,300 changed lines, mostly asset regeneration and verbatim fixtures. The standing order
scopes the exception to one non-removal MR for Pi-only generation and command
availability within 50 files. Separating code from regenerated assets and Pi
links would leave a tree that cannot pass `ax openspec validate` or expose
the promised commands. Measure the staged effective diff against the exact
target before each commit, including additions and deletions. Stop for scope
drift or a hard-cap breach.

Use the relative `.vite-hooks/_` native hook override and disposable-clone
bootstrap from [Vite+ foundation](vite-plus-foundation.md#later-commits-in-this-worktree).
Never run `vp config`, `mise run setup`, or write shared Git configuration in
the owned worktree. No pre-merge live AX sync. Roll back with a normal revert
of the single change set to restore the previous targets, generated assets,
and tracked links together.
