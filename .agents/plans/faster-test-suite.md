# Faster repository test suite and pre-commit hook

## Objective

Make `pnpm test` and the native pre-commit hook (`.vite-hooks/pre-commit`)
materially faster without losing any behavior coverage. The hook stays the
gate: it still runs `vp staged`, `pnpm charter:validate`,
`pnpm skills:validate`, and `env -u GIT_INDEX_FILE pnpm test`, unchanged.
Nothing is skipped, weakened, or bypassed.

The speedup comes from removing repeated process startup inside tests. It does
not come from running fewer behaviors. Each behavior now covered by a spawned
process stays covered, either by an in-process call to the same canonical
owner or by a named real-process smoke test.

## Readable Summary

- Scope: items 1, 2, and 4 from the Explore ranking, in one atomic plan and
  one final MR. Upstream supersedes item 3. Item 5, intra-file parallelism,
  was dropped with evidence (see
  [Dropped: item 5](#dropped-item-5)).
- Item 1 memoizes the Review catalog load once per process in
  `workflow-state.ts`. Each call returns a deep copy. Production still makes
  one catalog CLI call per runner process on success. A same-module test
  proves that a failed load can retry.
- Item 2 runs the Nitro gate in-process through an exported command entry in
  `nitro-feedback-gate.ts`. `runNitroGate` keeps its name, module, signature,
  and result fields, so the charter `nitro-raw-evidence` binding and its
  rejection fixtures do not change. Real CLI smoke cases pin pre-refactor
  output and status for all five commands, including `--file` and the hosted
  probe's stdin protocol. Unexpected exceptions escape the in-process entry.
- Item 3 is superseded: `origin/main` already runs the hook decision matrices
  in-process and retired the corresponding hook process entries.
- Item 4 runs `openspec-tasks.ts` through an exported command entry, with one
  real CLI smoke test. `review-planning-gate-script.test.ts` already has a
  single real CLI test, so it stays unchanged.
- Forecast after reconciliation: 13 files, about 1,050 to 1,300 changed lines.
  Re-measure against `origin/main` after the merge.
- Targets, to be proven by repeated before-and-after runs: `pnpm test` at
  about 40 to 55 s (from 120.6 s), the hook at about 50 to 60 s (from about
  125 s), and node-level spawns at about 400 to 500 (from 2,016).

```yaml
proof_targets:
  pnpm_test_wall_seconds: { before: 120.6, target: "40-55" }
  hook_wall_seconds: { before: 125, target: "50-60" }
  node_level_spawns: { before: 2016, target: "400-500" }
  pnpm_exec_tsx_spawns: { before: 175, target: "<10" }
  review_catalog_cli_spawns: { before: 178, target: "2-5" }
  test_names_removed: 0
```

## Evidence and discovered constraints

The brief's Explore measurements are the baseline. The implementer re-measures
before changing anything (see [Proof method](#proof-method)). Repository
reading established these constraints:

1. **The charter gate stages contract scenarios.**
   `scripts/charter-validate.ts` treats every staged path under `skills/` and
   `hooks/` as a behavior surface. For each one,
   `validateBehaviorContractCoverage` in `scripts/charter-validator-contracts.ts`
   requires every owning contract's scenario file to be staged in the same
   commit, with bound RED and GREEN scenarios. `runScenarios` then executes the
   staged test files. For this plan:
   - `skills/herdr-orchestration/**` maps to `pi-workflow`
     (`tests/unit/workflow.test.ts`) and `skill-rule-evals`
     (`tests/unit/skill-rule-eval-contract.test.ts`).
   - `skills/nitro-review-feedback/**` maps to `nitro-raw-evidence`
     (`tests/unit/nitro-feedback-gate-script.test.ts`) and `skill-rule-evals`.
   - `skills/openspec-tasks/**` maps to `skill-rule-evals`.
   - `hooks/*.ts` maps to `hook-registration`
     (`tests/unit/hook-registration-contract.test.ts`, which may import only
     `scripts/ax/hook-registration.ts`). This plan therefore leaves hook
     sources unchanged.

   Every commit that touches a skill script must include a real change to
   `skill-rule-eval-contract.test.ts`. That change is a meaningful assertion
   for the touched skill (see [Implementation sequence](#implementation-sequence)).
   The precedent is `degraded-reviewer-stops.md` and
   `worker-envelope-contract.md`.
2. **The Nitro binding checks only the scenario file.** The
   `nitro-raw-evidence` binding (`charter-validator-contracts.ts`, the
   `nitro-raw-evidence` entry) requires a named import of `runNitroGate` from
   `../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts`.
   Its `allowedModules` are only `node:assert/strict`, `node:test`,
   `gitlab-evidence-collect.ts`, and the runner. It forbids dynamic module
   access. `sourceBindingIsSafe` in `scripts/charter-validator-source.ts`
   accepts `runNitroGate` only as an import name or a direct callee, so a
   reassignment fails. The four fixtures in
   `tests/unit/charter-validator-evidence.test.ts` are a local runner, a
   replaced `spawnSync`, `process.getBuiltinModule`, and a reassigned import.
   They exercise only these scenario-file rules, so the runner's internals are
   outside the contract. Smoke tests in that file must import only from the
   runner. They cannot import `node:child_process`.
3. **The catalog result is mutated.** `initialize` in `workflow-state.ts`
   assigns `lensesByPhase[phase] = lenses` on the object that
   `loadReviewCatalog()` returns, after merging `additionalLenses`. A shared
   cached object would leak one workflow's additional lenses into the next
   workflow in the same process. No current test passes `additionalLenses`.
4. **The missing-Review-skill test is isolated.**
   `tests/unit/review-catalog.test.ts` copies `workflow-state.ts` to a temp
   directory and imports the copy. That copy is a separate module instance
   with its own cache, so the test still observes a fresh failing load. Its
   companion test makes the first call in that file's own process, so it
   still spawns the real Review CLI. `node --test` runs each file in its own
   process (`package.json` sets no isolation override).
5. **The hook decision functions are already exported.**
   `evaluateCommand` (`hooks/block-delete-outside-cwd.ts`) and `findForcePush`
   (`hooks/block-agent-force-push.ts`) are pure functions over the command and
   payload cwd. They read only the filesystem under the given cwd, never HOME,
   env, or `process.cwd()` for absolute cwds. `hooks/pi/policy.ts` imports
   both for in-process Pi enforcement. Upstream retired the standalone
   `main()` entry points before reconciliation.
6. **The Nitro gate CLI has other consumers.** `skills/finish/scripts/hosted-probe.ts`
   calls `run(process.execPath, [...process.execArgv, gatePath,
   "validate-gitlab-evidence"], JSON.stringify(raw))`. Its default `run`
   passes that JSON as `spawnSync`'s stdin `input`, without `--file`. It
   parses stdout on exit 0 and reports stderr on nonzero exit. The Nitro
   skill documents this command on the raw provider envelope. Preserve argv,
   both input transports, both output streams, and exit status.
   `tests/unit/agent-workflow-lifecycle.test.ts` asserts source text in
   `nitro-feedback-gate.ts` (`nitro-request-policy` and
   `requestObservedHeadSha !== gate.headSha`), so that text must survive.
7. **The review-planning gate needs no change.**
   `tests/unit/review-planning-gate-script.test.ts` has exactly one test, and
   that test is a real `pnpm exec tsx` CLI test of
   `skills/review/scripts/validate-planning-review.ts`. It already meets the
   one-smoke-test target. Changing `skills/review/` would also pull in the
   `removal-only-evidence` contract.
8. **The original Git sync tests were synchronous.** Before upstream retired
   `startup-git-sync`, its integration tests drove every case through
   `spawnSync`, so node:test concurrency could not overlap them.

## Selected approach

### Item 1: memoize the Review catalog per process

In `skills/herdr-orchestration/scripts/workflow-state.ts`, split the existing
subprocess call into a private loader. Cache its promise at module level so
concurrent first calls share one CLI invocation, and clear it on rejection
before rethrowing. `loadReviewCatalog()` keeps its async signature, its error
message, and its subprocess design; each caller gets `structuredClone` of the
resolved catalog. A rejected load does not poison future calls.

The seam is a module-level cache, not an injected loader:

- Every runner action is its own process, so production behavior stays at one
  catalog CLI call per process. The long-lived watcher (`watch.ts`) never
  calls `initialize`.
- The module cache needs no signature change to `initialize` or
  `transition`.
- An injected loader would thread a new parameter through about 100 fixture
  calls.

No repository precedent exists for a module-level memo. A grep of
`scripts/`, `skills/`, and `hooks/` found none. The cache is one variable,
and it exists only for the repeated in-process `initialize` calls that tests
make.

Add `Review catalog retries after a failed load in the same module` to
`tests/unit/review-catalog.test.ts`. Reuse the missing-skill test's temp-tree
copy and dynamic-import seam: place the copy at
`<tmp>/herdr-orchestration/scripts/workflow-state.ts` so its existing relative
CLI URL resolves to `<tmp>/review/scripts/review-catalog.ts`. Import the copy
once and assert the existing required-CLI error with that target absent.
Then create the target as a tiny entry that imports the real Review CLI by
absolute file URL, and call `loadReviewCatalog()` again on the same imported
module. Assert that both phases match the existing canonical expectations.
Do not reload the module, duplicate catalog generation, or change a
production signature or path to make the test work.
[confidence: 0.88 - high]

### Item 2: run the Nitro gate in-process

`nitro-feedback-gate.ts` stays the canonical owner and gets an exported
command entry. It follows the precedent of
`skills/herdr-new-space/scripts/new-space.ts`, whose `main(args, overrides)`
writes through injected `out` and `err`, returns an exit code, and leaves the
argv guard to set `process.exitCode`.

- Export `main(args, io = cliIo): number`. `io` supplies `out(text)`,
  `err(text)`, and `readStdin()`. Defaults wrap writes to the process
  streams and `readFileSync(0, "utf8")`. Set
  `process.exitCode = main(process.argv.slice(2))` under the existing argv
  guard, at the end of the module after command dependencies initialize.
- `fail()` in `planning-contracts.ts` throws an exported `CommandFailure`,
  preserving its `never` return type. Route expected `validate` and
  `validate-route` rejections through `fail` with their existing messages.
  Gate `main` catches only `CommandFailure`, writes `message + "\n"` to `err`,
  and returns `1`; success returns `0`. Rethrow any other exception unchanged.
  Do not add crash reporting to `main` or the in-process runner. Node owns
  uncaught CLI stderr and exit status.
- `printTemplate`, `normalizeFeedback`, and `validateGitLabEvidence` return
  stdout text including the final newline. Keep that newline for the
  `validate` and `validate-route` success messages too. `readInput(args,
  readStdin)` uses the injected reader only when `--file` is absent; it
  retains the missing-path rejection and existing file read.
- In `nitro-feedback-gate-runner.ts`, keep `runNitroGate(command, content =
  "")`. Call `main([command], io)` with `readStdin` returning `content`,
  without writing a temp file. Capture stream writes into local strings and
  return `{ status, stdout, stderr }`; do not catch unexpected exceptions.
- Export `runNitroGateCli(command, content = "", transport = "file")` from
  the same module, with transport `"file" | "stdin"`. For file mode keep
  the old `pnpm exec tsx` spawn and `executeGate = spawnSync` capture. For
  nonempty content, write a temp file, pass it via `--file`, and remove its
  directory in `finally`. For stdin mode spawn
  `process.execPath` with `[...process.execArgv, gateScript, command]`,
  `input: content`, and UTF-8 capture under Node 26. This matches the native
  hosted probe, including inherited Node flags. Return the actual child
  status and streams.

Keep existing `runNitroGate(...)` calls and assertions; none uses subprocess-
only fields. Keep the marked RED/GREEN scenarios' direct canonical calls and
literal `assert.match` expectations for blocked/passed receipts. Import the
smoke helper from the same allowlisted runner module, not `node:child_process`;
use ordinary smoke test names rather than charter RED/GREEN prefixes. Keep
all four rejection fixtures, the validator, and the contract entry unchanged.

Pin an independent pre-refactor `{ status, stdout, stderr }` for each real
CLI case below. Reuse these inputs in the baseline run and final smoke suite:

| Transport | CLI cases and inputs |
| --- | --- |
| No input | `template` under `pnpm exec tsx`; unknown command under native Node with empty stdin (usage rejection). |
| `--file` | `validate` with `cleanGate` and `invalid`. |
| Stdin | `validate-gitlab-evidence` with `rawGitLabEvidence()`, `rawGitLabEvidence({ laterPush: true })`, and the string `"null"` (uncaught crash); `normalize-feedback` with `providerObservation()` and the existing stale-request override; `validate-route` with the existing Fullscript GitLab and GitHub route inputs. |

Assert captured status and both streams as literals, including empty streams
and every trailing newline. Do not trim, parse and reserialize, or use
refactored in-process output as the oracle. For the crash, capture the full
raw stderr too. In the durable literal comparison normalize only volatile
checkout paths, stack/source coordinates, and the Node version token in the
runtime footer. Preserve the error message, named frames (including
`validateGitLabEvidence`), and whitespace in that comparison.
[confidence: 0.86 - high]

### Item 3: run hook case matrices in-process (superseded)

By `origin/main` at `eeb825aa17f2865ef9877b52d617e86c1ffa7c7e`, upstream
already calls `findForcePush` and `evaluateCommand` in-process for the hook
matrices and has retired the standalone CLI, stdin, and discovery entries.
MR !281 no longer changes `tests/integration/block-agent-force-push.test.ts`
nor `tests/integration/block-delete-outside-cwd.test.ts`. There is no process
entry left for the original smoke cases to exercise.

### Item 4: run openspec-tasks in-process

`skills/openspec-tasks/scripts/openspec-tasks.ts` gets the same shape. `main`
is exported as `main(args, io = { out, err })` and returns `0` or `1`.
`auditTasks` writes through `io` and returns its status. The local `fail`
writes to `err` and returns `1` through `main`. The argv guard sets
`process.exitCode`. Usage text, JSON output, the stderr summary, and exit
codes stay byte-identical.

`runOpenSpecTasks` in `tests/unit/openspec-tasks-script.test.ts` keeps its
signature and its temp-file write. It calls `main([command, path], io)`. One
new real CLI smoke test, `openspec-tasks CLI preserves parse and audit exit
behavior`, runs `pnpm exec tsx` twice. `parse` with `validTasks` exits 0
with stdout equal to in-process stdout. `audit` with `# Tasks\n` exits 1
and reports `tasks.md must include OpenSpec checkbox tasks` on stderr.

### Dropped: item 5

Intra-file parallelism was dropped because synchronous Git sync tests could
not overlap (constraint 8). Upstream has since retired those tests and moved
both block-* matrices in-process. The `workflow.test.ts` split remains deferred.

## Coverage preservation

| Rewritten file | Now in-process | Stays real-process, and why |
| --- | --- | --- |
| `tests/unit/workflow.test.ts` | All fixtures, through the memoized catalog. | The first `initialize` in the file still spawns the real Review CLI. New test: two `initialize` calls in one process, the first with `additionalLenses`, the second without. The second state must hold only the canonical lenses. |
| `tests/unit/review-catalog.test.ts` | None. | Keep both existing cases. New `Review catalog retries after a failed load in the same module` asserts rejection with a missing CLI, then canonical success after restoring the CLI target, without reimporting the module. |
| `tests/unit/nitro-feedback-gate-script.test.ts` | Existing `runNitroGate` cases through canonical `main`. New `Nitro gate in-process runner propagates unexpected exceptions` asserts that `runNitroGate("validate-gitlab-evidence", "null")` throws `TypeError`. | New `Nitro gate CLI preserves template and file validation` and `Nitro gate CLI preserves hosted-probe stdin and crash behavior` pin real CLI status and both untrimmed streams to the [item 2 baseline matrix](#item-2-run-the-nitro-gate-in-process), including the crash with only volatile diagnostic fields normalized. |
| `tests/unit/openspec-tasks-script.test.ts` | All existing cases, through `main`. | New CLI smoke test: `parse` exits 0 with stdout equal to in-process stdout, and an invalid `audit` exits 1 with its stderr. This proves the argv entry and exit codes. |
| `tests/unit/review-planning-gate-script.test.ts` (unchanged) | None. | `planning gate command rejects a handoff without lifecycle identity` is already the single CLI smoke test. |

MR !281 removes no test names relative to its reconciled base. The only
additions are the named smoke and regression tests.

## Implementation sequence

Each commit is hook-clean through native hooks, without `--no-verify`, and
leaves the suite green. `pnpm charter:validate` must pass on each commit's
staged set before `git commit`.

0. **Baseline before implementation.** Record `git rev-parse HEAD` and run
   the before side of the proof method. Before any refactor edit, run every
   item 2 smoke case against the baseline CLI. Use a throwaway test run in
   `nitro-feedback-gate-script.test.ts` with the existing fixture definitions:
   capture the old real-process runner's results for `pnpm exec tsx` cases;
   add only a temporary native-Node stdin spawn in the allowlisted runner
   for the native-Node cases. Run from the repo root and log `{ status, stdout,
   stderr }` as escaped strings, without trimming either stream. Save only
   the capture output with the baseline SHA in scratch, then remove the
   temporary capture instrumentation. Do not copy `rawGitLabEvidence` or any
   other fixture into a scratch script, and do not regenerate expectations
   from changed code.
1. **First objective proof, item 1.** Stage this plan,
   `workflow-state.ts`, `tests/unit/workflow.test.ts`,
   `tests/unit/review-catalog.test.ts`, and
   `tests/unit/skill-rule-eval-contract.test.ts`.
   - `workflow.test.ts` gets `additional review lenses do not leak between workflows`.
   - `review-catalog.test.ts` gets the same-module retry regression from item
     1. Run `node --import tsx --test tests/unit/review-catalog.test.ts`
     before measuring the separate workflow-file spawn census.
   - `skill-rule-eval-contract.test.ts` gets a `GREEN skill-rule-evals:`
     assertion that `workflow-state.ts` still loads lenses by executing
     `review/scripts/review-catalog.ts`, with no static import from
     `skills/review/`. That assertion protects the portable-skill boundary.

   Proof: the spawn shim shows at most 1 catalog CLI spawn for
   `tests/unit/workflow.test.ts`, down from about 100. The file's wall time
   falls by at least 25 percent between three-run medians from
   `time -p node --import tsx --test tests/unit/workflow.test.ts` before code
   changes and after item 1. If it does not, stop before the next item and
   report that the long-pole hypothesis was not proved.
2. **Item 3 (superseded).** No changes to stage after reconciliation.
3. **Item 4.** Stage `openspec-tasks.ts`, `openspec-tasks-script.test.ts`,
   and `skill-rule-eval-contract.test.ts`. The contract test gets a
   `GREEN skill-rule-evals:` assertion that `skills/openspec-tasks/SKILL.md`
   still documents `scripts/openspec-tasks.ts parse` and `audit`, and that
   the script keeps its argv entry guard.
4. **Item 2.** Stage the five Nitro scripts (`nitro-feedback-gate-runner.ts`,
   `nitro-feedback-gate.ts`, `nitro-feedback-render.ts`, `gitlab-evidence.ts`,
   and `planning-contracts.ts`), `nitro-feedback-gate-script.test.ts`, and
   `skill-rule-eval-contract.test.ts`. The contract test gets a
   `GREEN skill-rule-evals:` assertion that `nitro-review-feedback/SKILL.md`
   still documents `scripts/nitro-feedback-gate.ts validate-gitlab-evidence`,
   and that the gate keeps its argv entry guard. That guard is the process
   entry that `hosted-probe.ts` runs. Add the real-process helper and final
   smoke cases using the same inputs as step 0 and frozen literal assertions
   in the existing test file. Run them against the untouched CLI before
   refactoring the command entry, then rerun them unchanged afterward. Add
   the in-process exception assertion and run the charter rejection fixtures
   before committing.
5. **Final measurement.** Make no further code changes. Record the
   after-numbers task-locally.

Item 2 goes last because it carries the highest risk: the charter binding and
the hosted-probe CLI consumer. Items 1 and 4 still bank their gains if item 2
needs repair.

## Reconciliation with moved main

Merge `origin/main` into `glad-yak` in one ordinary merge commit, never a
rebase. Take main's version of both hook integration tests named in item 3.
Re-run `pnpm test` on the merged tree and let the native pre-commit hook run
normally when committing. Re-measure the effective diff against `origin/main`
and confirm neither test file appears in it. The original paired measurements
remain evidence for their original base and head; upstream test retirements
are not removals by this MR.

## Reuse and deviation contract

- **Precedents inspected:**
  - `skills/herdr-new-space/scripts/new-space.ts`: an exported `main` with
    injected `out` and `err`, and `process.exitCode`.
  - `hooks/pi/policy.ts`: in-process consumption of `evaluateCommand` and
    `findForcePush`.
  - The temp-tree module copy and import in `tests/unit/review-catalog.test.ts`.
  - The `executeGate = spawnSync` capture and the existing Nitro test fixtures.
  - The charter contracts and their rejection fixtures.
  - Earlier plans that staged `skill-rule-eval-contract.test.ts` for script
    changes.
- **Owners reused:**
  - Each gate and audit script stays the only implementation of its command.
  - Tests call those scripts' exported entries, with no copied logic.
  - The hook decision functions are reused unchanged.
  - `runNitroGate` stays the only producer that the Nitro scenarios bind to.
- **New mechanisms:**
  - The module-level catalog cache. No current owner caches anything, and it
    needs one variable.
  - `CommandFailure` in `planning-contracts.ts`. It replaces `exit` inside
    the existing `fail` owner.
  - `runNitroGateCli`, the previous runner body renamed and kept for the
    smoke tests.
- **Deviation with authority:** `fail` throws instead of the new-space style
  of returning a code. This is the accepted outcome of the brief's in-process
  Nitro item. It keeps nine call sites intact.
- **End-to-end proof:** native hooks run on each commit, and the
  [proof method](#proof-method) runs before and after.

## Verification layers

- Unit suite: `pnpm run test:unit`.
- Integration suite: `pnpm run test:integration`.
- Full suite: `pnpm test`, the hook's invocation.
- `pnpm charter:validate` on each commit's staged set. In commit 4 this also
  proves that the real Nitro scenario file still satisfies the
  `nitro-raw-evidence` binding while the runner is staged.
- Charter-validator rejection fixtures:
  `node --import tsx --test tests/unit/charter-validator-evidence.test.ts`.
  All four Nitro fixtures (local runner, replaced producer, dynamic producer,
  and reassigned runner) must still report
  `contract nitro-raw-evidence requires staged executable RED and GREEN scenarios`.
- Nitro command and real-process smoke tests:
  `node --import tsx --test tests/unit/nitro-feedback-gate-script.test.ts`.
- `pnpm skills:validate`, including the portable-boundary check for the three
  touched skill folders.
- `pnpm run lint-format`.
- The full native hook, run on every commit.
- `writing-skills` applies, because skill script sources change in
  `herdr-orchestration`, `nitro-review-feedback`, and `openspec-tasks`. Run it
  against those three folders before the commits that touch them, and record
  that no agent-facing instruction or CLI contract changed. No `SKILL.md`,
  rule, or instruction file changes.

## Proof method

Recreate the measurement tooling privately in a scratch directory outside the
repository, and never commit it:

- JUnit: `node --import tsx --test --test-concurrency=4 --test-reporter=junit --test-reporter-destination="$AX_JUNIT" tests/unit/*.test.ts tests/integration/*.test.ts`.
  Write separate before/after scratch XML files. Parse testcase names, source
  paths and durations, normalize paths to repo-relative paths, and aggregate
  per file and per test. Exclude runner summary rows, not test cases.
- Spawn census: `NODE_OPTIONS="--import=$AX_SPAWN_SHIM" AX_SPAWN_LOG="$AX_SPAWN_LOG" pnpm test`.
  Use an absolute shim path and a fresh scratch log per run. Wrap `spawn`,
  `spawnSync`, `execFile` (including its `promisify.custom` path), and
  `execFileSync`, then call `syncBuiltinESMExports()`. For the focused
  item 1 census use the same environment and the workflow-file test command
  in place of `pnpm test`. Keep census runs out of timing medians.

Measure on the same machine state: AC power, no other heavy jobs, and the same
Node and pnpm versions. Discard one warm-up run of each command, then make 3
measured runs each before and after: `time -p pnpm test`,
`time -p pnpm run test:unit`, `time -p pnpm run test:integration`, and
`time -p .vite-hooks/pre-commit` with nothing staged. Report the median,
minimum, and maximum. Claim an improvement only when the after maximum is
below the before minimum, and judge the targets on medians.

Run the spawn census once before and once after, counting node-level spawns,
`pnpm exec tsx` spawns, and catalog CLI spawns. Diff the sorted
`file::test name` lists from the before and after junit runs. The diff may
show only additions, and the expected additions are the named smoke and
regression tests. Any removal blocks completion. The targets are goals. Report
any miss with the measured numbers instead of re-scoping silently.

## Acceptance criteria

- The unchanged native hook and suite pass, the full test-name diff contains
  only additions, and timing and census use paired baseline/final commands.
- A catalog load with a missing CLI rejects with the existing error. After
  restoring the CLI target, the same module instance returns the canonical
  catalog. Additional lenses still do not leak between workflows.
- Every real CLI case in the item 2 matrix matches its independent baseline
  status, stdout, and stderr, including trailing newlines. The crash stderr
  comparison masks only the volatile diagnostic fields named in item 2.
  Baseline and final runs use the same inputs and existing fixture helpers;
  literal expectations are captured before refactoring and never regenerated.
- The in-process runner propagates an unexpected exception; the same fault
  through the real CLI keeps Node's exit status and uncaught-exception stderr.
  The staged charter validator still accepts the canonical RED/GREEN scenarios
  and all four fake-producer fixtures still reject the fakes.

## Constraints

- Dependencies, `package.json`, the lockfile, and `.vite-hooks/pre-commit`
  stay unchanged.
- Tests that touch runtime state keep their isolated HOME and runtime roots.
  This plan adds no live-runtime access.
- The Nitro gate and `openspec-tasks.ts` keep their arguments, stdin and file
  input, output bytes, and exit codes.
- Hook sources under `hooks/` and skill sources under `skills/review/` stay
  unchanged.

## Delivery shape and budget

One atomic plan and its implementation form one change set in one final MR.
There is no POC.

| # | File |
| --- | --- |
| 1 | `.agents/plans/faster-test-suite.md` |
| 2 | `skills/herdr-orchestration/scripts/workflow-state.ts` |
| 3 | `tests/unit/workflow.test.ts` |
| 4 | `tests/unit/skill-rule-eval-contract.test.ts` |
| 5 | `skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts` |
| 6 | `skills/nitro-review-feedback/scripts/nitro-feedback-gate.ts` |
| 7 | `skills/nitro-review-feedback/scripts/nitro-feedback-render.ts` |
| 8 | `skills/nitro-review-feedback/scripts/gitlab-evidence.ts` |
| 9 | `skills/nitro-review-feedback/scripts/planning-contracts.ts` |
| 10 | `tests/unit/nitro-feedback-gate-script.test.ts` |
| 11 | `skills/openspec-tasks/scripts/openspec-tasks.ts` |
| 12 | `tests/unit/openspec-tasks-script.test.ts` |
| 13 | `tests/unit/review-catalog.test.ts` |

Forecast: 13 files, about 1,050 to 1,300 changed lines (additions plus
 deletions). Re-measure after reconciliation. [confidence: 0.65 - moderate]

If the measured diff would exceed 15 files or 1,500 lines, item 2 moves to the
follow-up plan, because it is the largest and most self-contained item.
Finish owns publication and merge of MR !281 only. For this reconciliation,
do not run another local review round or request Nitro again; leave its open
minor notes as follow-up. No force-push or hook bypass. Deployment and cleanup
are not authorized.

## Risks

- **Nitro output drift.** CLI-to-in-process equality can miss shared drift.
  The smoke matrix compares both streams and status to pre-change literals
  rather than another refactored path. [confidence: 0.85 - high]
- **Catalog cache leakage or poisoning.** The `additionalLenses` test proves
  isolation across workflows; the same-module retry test catches a retained
  rejected promise. [confidence: 0.88 - high]
- **Wrong long-pole hypothesis.** If `workflow.test.ts` time is not dominated
  by catalog spawns, the item 1 checkpoint stops the work early.

## Out of scope (follow-up plan)

- Splitting `workflow.test.ts`.
- `--test-concurrency` tuning.
- Charter and skills validator caching.
- Replacing tsx with native type stripping.
