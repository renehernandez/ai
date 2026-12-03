# AI Repo Local Rules

These rules apply only when working in this repository checkout. Do not install
this file into user-level runtime instruction profiles.

## Project Setup

- Use `mise install` to install the project toolchain.
- Use `mise run setup` to install dependencies and configure the Vite+ git
  hooks. It is the only hook-install entrypoint; `pnpm install` alone never
  changes git config.
- Use `mise run pre-commit` to run `.vite-hooks/pre-commit`, the same script
  Git runs before each commit.

## Staged Lint and Format

- The pre-commit hook's staged step runs `vp check` without `--fix`. It
  rejects unformatted or unlinted staged files and never rewrites them, so a
  partially staged file keeps its unstaged changes. Keep the staged block
  check-only.
- Run `pnpm run lint-format:write` to fix lint and format findings, then
  restage.

## Hook Cutover

- Git stores `core.hooksPath` in the clone's shared config, so the first
  worktree that runs `mise run setup` switches hooks for every worktree of that
  clone. A worktree on a branch from before the Vite+ hook runs no hook until
  it merges `main`. Every existing or new worktree merges `main` and runs
  `mise run setup` before its next commit.
- If setup reports that `core.hooksPath` points elsewhere, run
  `pnpm exec vp hooks status` and inspect the value. Unset it only when nothing
  else owns it, then rerun `mise run setup`.
- Git ignores the old Lefthook shims in `.git/hooks` once `core.hooksPath` is
  set. Removing them is optional manual cleanup; setup deletes nothing inside
  `.git`.
