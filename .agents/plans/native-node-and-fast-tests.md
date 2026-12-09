# Native Node scripts and faster tests

## Goal

Make the commit-time suite (`vp run test`, run by `.vite-hooks/pre-commit`) much faster without losing coverage, and land the native-Node/`tsx` removal from !285 in the same MR. !285 is then closed in favor of this one.

## Evidence (current `main`, 458ca6b, Node 26.3.0, 12 cores)

- Full suite: 705 tests, about 38 s wall at `--test-concurrency=4`. Raising it to 8 or 11 is no faster (39.7 s and 45 s), so keep 4.
- Running without `--import tsx` gives about the same wall time (37.9 s). The loader barely matters. What costs time is the child processes the tests start, at about 0.2 s per `node x.ts` and about 0.64 s per `vp exec tsx x.ts`.
- Serial time per file totals about 107 s. These files take most of it:
  - `tests/unit/hosted-probe.test.ts`: 19.6 s. About 89 synchronous `node` spawns of `gitlab-evidence-collect.ts --parse-page` and `nitro-feedback-gate.ts` from the `nitroFixture` command runner. This file sets the suite's wall time.
  - `tests/unit/openspec-sync-safety.test.ts`: 9.2 s. 41 real `openspec` CLI calls (`--version` and `init`), plus about 180 `git rev-parse` calls and 27 `git init`s.
  - `tests/unit/ai-readiness-upkeep-script.test.ts`: 9.0 s. 14 `vp exec tsx` spawns.
  - `tests/unit/agent-behavior-eval.test.ts`: 8.1 s, nearly all in one test (sandbox, `assembleRuntime`, two full-tree `treeDigest` calls).
- The `pi-enforcement` test "a side launch sets the AX search config…" (`tests/unit/pi-enforcement.test.ts:925`) fails on `main` whenever the suite runs from a shell that already has `PI_WEB_SEARCH_CONFIG` set, such as a Pi planner or side session or anything launched from one. It passes with `env -u PI_WEB_SEARCH_CONFIG`. Root cause: `launchEnvironment` in `hooks/pi/provider-route.ts` clears the inherited `AX_PI_SIDE_QUESTION` but not the inherited `PI_WEB_SEARCH_CONFIG`. So a non-search role launched from a search role inherits the search config, which is a real leak and not just a test problem.

## Approach

1. **Bring !285 forward onto current `main`.** The branch `origin/native-node-scripts` (head `bdcc869`) is 43 commits behind and conflicts. Re-apply its changes onto this branch instead of merging the old branch. The repo now uses `vp` commands; rewrite any `pnpm` commands from !285 as `vp` equivalents (`vp install`, `vp run`). Bring over all of the following:
   - native `node` package scripts and `node --test` test scripts with the same globs and concurrency;
   - the `bin/ax.mjs` type-stripping guard;
   - the shim that records the absolute path of the Node that installed it (Nitro's blockers on `3e38eec`);
   - `engines.node` `^22.18.0 || ^24.11.0 || >=26.0.0`;
   - the skill-script shebangs and `process.execPath` invocations, including the `--file` path in `nitro-feedback-gate-runner.ts` (no `vp exec tsx`);
   - the evals and docs updates;
   - the skill portability rule;
   - `tsx` removed through the package manager, not by editing the lockfile by hand;
   - the charter/test RED/GREEN scenarios.

   Use `origin/native-node-scripts:.agents/plans/native-node-scripts.md` as the detailed inventory and acceptance reference, adapted to current `main`. Re-check the inventory against `main`, which has 43 newer commits that may add new `tsx` uses. Keep `vite-plus` at exactly 1.9.0 and `minimumReleaseAge` unchanged.
2. **`hosted-probe.test.ts`.** In the shared fixture, call the page parser and the Nitro gate validator in-process, the same function boundary the scripts use, instead of `execFileSync`. Keep one or two tests that start the real scripts, so the subprocess and CLI contract is still covered (the existing "native Node probe CLI…" test is one). Do not change production behavior. The assertions must not get weaker.
3. **`openspec-sync-safety.test.ts`.** Run `openspec init` once per file into a template folder and copy it for each test. Look up the `openspec --version` result once. Cut repeated git setup where a template copy gives the same starting state. Keep at least one test that runs the real `openspec init` end to end.
4. **`agent-behavior-eval.test.ts`.** Profile the slow test first. Reduce the cost without weakening the integrity guarantee (no change to the source tree, including untracked files that aren't ignored). One way is to digest the files from `git ls-files --cached --others --exclude-standard` instead of walking ignored directories. If the integrity guarantee can't be kept at lower cost, move the test to the on-demand eval suite and report that.
5. **Fix every failing test.** In `launchEnvironment`, drop the inherited `PI_WEB_SEARCH_CONFIG` the same way the inherited side question is dropped. `prepare` already sets it again for search roles. Add or extend a RED/GREEN assertion that a non-search launch from an environment that already has the variable doesn't inherit it. Also fix any other test that fails in the hook's real environments (a plain shell, and Pi planner, implementer and side tabs, all of which may carry `PI_*`/`AX_*` variables) by fixing the root cause or making the test hermetic. No skips, no loosened assertions.
6. Touch nothing else, and remove or skip no tests.

Size: about 35–40 files, which exceeds the 15-file and 1,500-line targets. The user accepted this by asking to combine everything. The 50-file hard cap still applies; stop and report if it would be exceeded.

## What done means

- Native Node acceptance from !285 still holds on the new head:
  - The real launcher, the installed shim from another directory, and `vp run ax` run `status` and `validate` successfully against an isolated HOME and runtime root.
  - The RED/GREEN tests for the native test command and the portability rule pass.
  - The tracked `tsx` inventory only has hits that are not invocations.
  - `tsx` is not installed.
  - The lockfile diff only removes `tsx`, `esbuild`, and the peer keys that go with them.
- Timing proof: per-file serial timings and the full-suite wall time on `main` before and on the head after, with the method recorded. The four files above drop significantly, and the full suite reaches about 15 s or less at concurrency 4. If it doesn't, report the actual number and the remaining long pole.
- The test count does not go down; any new tests are listed. The full suite has 0 failures through the native pre-commit hook. It also passes when run with `PI_WEB_SEARCH_CONFIG` and `AX_PI_CONTRACT` set to the values a planner session carries.
- `vp run lint-format`, `vp run charter:validate` and `vp run skills:validate` pass.
- One Ready GitLab MR to `main` (work profile, Nitro). The description lists the removed package (`tsx`) and why, and states that it supersedes !285.
- After that MR is published, comment on !285 with a link to it and close !285. The user authorized closing !285 specifically. Merge, deploy, and the post-merge `vp run ax sync`/`vp run ax validate` with `ax shim install` stay with the user's separate authority.

## Adjustments for current main

- The previous charter scenario runner and registry were retired. Validate the
  staged package commands and the skill portability rule in the native suite
  without restoring the old charter runner.
- The OpenSpec safety cases already stub the CLI. Reuse their generated Pi
  inventory while still calling the stub to exercise CLI argument and version
  handling. Run `node --test tests/acceptance/openspec-cli.test.ts` with the real
  OpenSpec CLI on `PATH`; the hook suite does not require that external tool.
- Profiling the eval test identified runtime assembly, not the digest, as the
  long pole. Assemble from a copy that excludes `.git` and `node_modules`;
  compare the complete remaining file inventory, including untracked files,
  before and after in both the checkout and the assembly input.
