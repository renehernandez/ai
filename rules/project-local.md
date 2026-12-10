# AI Repo Local Rules

These rules apply only when working in this repository checkout. Do not install
this file into user-level runtime instruction profiles.

## Project Commands

Install [Vite+](https://viteplus.dev/guide/) yourself and put `vp` on `PATH`
where you run Git. Both the standalone CLI and the npm `vite-plus` build work
with this repository's pinned local toolchain. Run `vp toolchain` to see which
version the checkout uses.

- Use `vp run <script>` for `package.json` scripts, `vp exec <tool>` for local
  binaries, `vp install` for dependencies, and `vp run ax ...` for AX commands.
  `vp install` delegates to the pinned pnpm package manager.
- Vite+ built-ins are not package scripts. For example, `vp test` runs Vitest;
  use `vp run test` for this repository's `node:test` suite. Run
  `vp run lint-format` for the repository script that wraps `vp check`.
- Do not call `pnpm` for project commands or invoke `node_modules/.bin`
  directly. `mise run setup` and `bin/bootstrap` are the only bootstrap paths
  that use `pnpm` before `vp` is available.

## Project Setup

- Use `mise install` to install the pinned bootstrap tools.
- Use `mise run setup` to install dependencies and configure the Vite+ Git
  hooks. It is the only hook-install entrypoint; installing dependencies alone
  does not change Git config.
- Use `mise run pre-commit` to run `.vite-hooks/pre-commit`, the same script
  Git runs before each commit.

## Orca delivery

Use the coordinator and worker prompts described in [Agent hooks](../hooks/README.md).
Prove AX sync and validation only with isolated HOME and runtime roots before
merge. Workspace creation and removal are Orca actions, not AX commands.

## Staged Lint and Format

- The pre-commit hook's staged step runs `vp check` without `--fix`. It
  rejects unformatted or unlinted staged files and never rewrites them, so a
  partially staged file keeps its unstaged changes. Keep the staged block
  check-only.
- Run `vp run lint-format:write` to fix lint and format findings, then
  restage.

## Hook Cutover

- Git stores `core.hooksPath` in the clone's shared config, so the first
  worktree that runs `mise run setup` switches hooks for every worktree of that
  clone. A worktree on a branch from before the Vite+ hook runs no hook until
  it merges `main`. Every existing or new worktree merges `main` and runs
  `mise run setup` before its next commit.
- If setup reports that `core.hooksPath` points elsewhere, run
  `vp hooks status` and inspect the value. Unset it only when nothing
  else owns it, then rerun `mise run setup`.
- Git ignores the old Lefthook shims in `.git/hooks` once `core.hooksPath` is
  set. Removing them is optional manual cleanup; setup deletes nothing inside
  `.git`.
