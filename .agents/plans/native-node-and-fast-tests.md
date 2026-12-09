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
2. **`hosted-probe.test.ts`.** In the shared fixture, call the page parser and the Nitro gate validator in-process, the same function boundary the scripts use, instead of `execFileSync`. Cover the CLI contract in-process through each script's exported `main(args)` (see step 7). Do not change production behavior. The assertions must not get weaker.
3. **`openspec-sync-safety.test.ts`.** Reuse generated Pi inventory fixtures and copied Git starting states. Keep the CLI stub's exact `--version` and `init` argument checks and all generator cases, including missing or empty output. Run the real OpenSpec CLI only in the on-demand acceptance check (see step 7).
4. **`agent-behavior-eval.test.ts`.** Keep the test in the suite. Digest the real checkout before and after, including ignored and untracked files; exclude only top-level `.git` and `node_modules`.
5. **Fix every failing test.** In `launchEnvironment`, drop the inherited `PI_WEB_SEARCH_CONFIG` the same way the inherited side question is dropped. `prepare` already sets it again for search roles. Add or extend a RED/GREEN assertion that a non-search launch from an environment that already has the variable doesn't inherit it. Also fix any other test that fails in the hook's real environments (a plain shell, and Pi planner, implementer and side tabs, all of which may carry `PI_*`/`AX_*` variables) by fixing the root cause or making the test hermetic. No skips, no loosened assertions.
6. Touch nothing else, and remove or skip no tests.
7. **No Node processes in tests (user requirement).** Nothing under `tests/` may start a Node process: not `process.execPath`, not `node`, `vp`, `pnpm`, `openspec` or `pi`, not a script or stub whose shebang runs Node (such as fake `bin/hc` or `bin/pi` written with `#!${process.execPath}`), and not an installed shim. On `main` that is about 240 spawns across about 21 test files. Each must become an in-process call or an injected fake:
   - **CLI entrypoints** (`hooks/pi/delivery.ts`, `launch.ts`, `scripts/ax.ts`, `bin/ax.mjs`, the skill scripts, the validators): export `main(args, io)` (or the existing equivalent) behind an `import.meta.main` guard, and test argument parsing, exit codes and stdout/stderr in-process. Environment, cwd, stdin and stdout go in through parameters or a scoped helper, never by changing global process state in a way that leaks between tests.
   - **External tools that are Node programs** (`openspec`, `pi`, `hc`, `vp`): replace them with injected command runners or `/bin/sh` stubs. A `/bin/sh` stub that only records its arguments is allowed; one that runs `node` is not.
   - **Process-boundary behavior:** test AX and Pi launch decisions in-process. Run real launcher/shim checks and the disabled-type-stripping exit before Ready using the acceptance tests below. Real Pi handoff, its fd-3 handshake, and OS signal/process-group behavior are not exercised; list them separately as known gaps.
   - The `tests/acceptance/openspec-cli.test.ts` real-CLI test either goes away or moves out of `tests/` into an on-demand script that is not part of `vp run test` or the hook. Say which one you did.
   - **Enforce it:** add a preload, run by the `test` scripts, that rejects direct Node child process targets (it resolves to `process.execPath`, a Node binary, or a file whose shebang runs Node). Add RED/GREEN tests proving it rejects Node but allows a shell stub named `openspec`. Audit indirect shell and Git-hook launches separately. Git and `/bin/sh` without Node stay allowed; keep git setup to a minimum by sharing fixture repositories within a file where the starting state is the same.
   - Rename tests whose names describe infrastructure they don't touch, for example "…for Herdr dispatch", which is really role and flag authorization.

Size: the user accepted exceeding the 15-file and 1,500-line targets and lifted the 50-file cap. Report the final file count.

## What done means

- Native Node acceptance from !285 still holds on the new head:
  - The real launcher, the installed shim from another directory, and `vp run ax` run `status` and `validate` successfully against an isolated HOME and runtime root. This is a manual check during delivery, outside the suite, with its output recorded in the MR.
  - The RED/GREEN tests for the native test command and the portability rule pass.
  - The tracked `tsx` inventory only has hits that are not invocations.
  - `tsx` is not installed.
  - The lockfile diff only removes `tsx`, `esbuild`, and the peer keys that go with them.
- Timing proof: per-file serial timings and the full-suite wall time on `main` before and on the head after, with the method recorded. The goal is as fast as possible. Report the full-suite wall time, the 10 slowest tests, and the run where the spawn-guard preload reports 0 Node spawns. Re-check whether concurrency 4 is still the best value once tests no longer spawn processes, and pick the fastest measured value.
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
  handling. Before Ready, run `node --test scripts/acceptance/*.test.ts` with
  Vite+ and OpenSpec 1.15.0 on `PATH` for the real launcher, AX shim and OpenSpec
  process checks. The hook suite does not start those processes.
- Profiling the eval test identified runtime assembly, not the digest, as the
  long pole. Assemble from a copy that excludes `.git` and `node_modules`;
  compare the complete remaining file inventory, including untracked files,
  before and after in both the checkout and the assembly input.
