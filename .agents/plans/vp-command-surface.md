# Make `vp` this repository's command surface

## Outcome

This repository's current guidance and hook run JavaScript and TypeScript
project commands through `vp`, the Vite+ CLI, the way stat's
`.agents/rules/COMMANDS.md` does. pnpm stays the package manager underneath
(`packageManager`, `pnpm-lock.yaml`); `vp install` delegates to it. The project's
local `vite-plus@1.9.0` stays the toolchain.

The portable `instructions/AGENTS.md` stops telling other projects how to run
their commands. Each project declares its own command surface.

`vp` is a developer-installed prerequisite, as in stat. This change adds no mise
pin, no `ax.config.json` pin, and no bootstrap version validation. The mise
`vp` build (`npm:vite-plus`) is the local toolchain build without `vp env`,
`vp dlx`, or `vp node`, so nothing here depends on those.

## Design

### 1. Instruction ownership

- `instructions/AGENTS.md` removes the line "For JavaScript and TypeScript,
  use `pnpm exec`, `pnpm dlx`, or `pnpm run`; never invoke
  `node_modules/.bin` directly." It adds no replacement, and no other portable
  sentence names a project runner. The generic-`check` naming rule stays,
  including its `vp check` example.
- The repository `AGENTS.md` replaces its equivalent line with the `vp`
  contract: use `vp run <script>`, `vp exec <tool>`, `vp install`, and
  `vp run ax ...`; do not call `pnpm` for project commands or
  `node_modules/.bin` directly; `pnpm` may appear only in bootstrap paths that
  run before `vp` is available.
- `rules/project-local.md` owns the details: the command list, the
  bootstrap-only exception (`mise run setup` and `bin/bootstrap` keep `pnpm`
  because `vp` may not be installed yet), `vp` as a developer prerequisite, and
  the trap that `vp test`, `vp check`, and other built-ins differ from
  `vp run <script>` (`vp test` runs Vitest, not this repository's `node:test`
  suite).
- `rules/ci-infra-and-cloudflare.md` stays project-neutral and unchanged.

### 2. Command surfaces

- `.vite-hooks/pre-commit` becomes `vp staged`, `vp run charter:validate`,
  `vp run skills:validate`, and `env -u GIT_INDEX_FILE vp run test`, in that
  order. It first exits with an install hint when `vp` is not on `PATH`.
  `vp run` runs `package.json` scripts uncached by default and `vite.config.ts`
  defines no `run` block, so every step runs on every commit.
- `mise.toml` `setup` and `bin/bootstrap` are unchanged: they are the
  bootstrap-only paths.
- Current guidance changes from `pnpm ax`, `pnpm run`, and `pnpm exec` to
  `vp run ax`, `vp run`, and `vp exec`: `AGENTS.md`, `rules/command-and-tools.md`,
  `rules/project-local.md`, `docs/ax.md`, `hooks/README.md`, `vite.config.ts`
  comments, user-facing script and error messages, `skills/ax-cli/SKILL.md`
  (prose and `allowed-tools: Bash(pnpm:*)` becoming `Bash(vp:*)`), and the
  in-repository column and isolated-HOME examples of
  `skills/ax-cli/references/command-routing.md`. The `ax` shim column is
  unchanged. Bootstrap-only mentions stay `pnpm`.
- `scripts/skill-validate.ts` keeps catching skill-script calls once they are
  written with `vp exec tsx`; its AX-command pattern already matches
  `vp run ax`.
- Historical text stays: `docs/plans/`, existing `openspec/changes/`, and
  earlier `.agents/plans/` files.

### 3. New-space guard

`hooks/pi/new-space-policy.ts` treats `vp exec`, `vp dlx`, `vp node`, `vpx`,
`vpr`, and `vp run` like its `pnpm` and `npx` launchers, extending the existing
`hooks/pi/package-manager.ts` parser with `vp`'s leading options (no second
parser). `vp dlx` and `vp node` are blocked because the standalone global CLI
has them. A `vp` leading option the parser cannot classify, or a dynamic one,
blocks the command only when a later word names `new-space.ts`, as the existing
exec-runner path does; otherwise it is allowed. A `vp run` script name cannot
be resolved statically, so `vp run` is an opaque runner under the same rule.

## Acceptance

1. `instructions/AGENTS.md` names no project runner and has no
   `node_modules/.bin` rule. The repository `AGENTS.md` and
   `rules/project-local.md` state the `vp` contract and its pnpm bootstrap
   exception.
2. The pre-commit hook runs the four `vp` commands in order and refuses with an
   install hint when `vp` is missing.
3. Current guidance, scripts, and the ax-cli skill contain no `pnpm exec`,
   `pnpm run`, `pnpm <script>`, or `pnpm ax` invocation outside the bootstrap
   exception. Historical files are unchanged.
4. The new-space guard blocks `new-space.ts` through every `vp` launcher. The
   existing `node`, `tsx`, `npx`, `npm exec`, and `pnpm` cases behave as before.

## Proof

- Unit tests updated with the sentences and commands they pin:
  `agent-workflow-charter`, `agent-instructions`, `ax-cli-skill-contract`,
  `ax-runtime-identity-docs`, `skill-rule-eval-contract`, `skill-validate`, and
  any other test that pins a changed string.
- New-space guard tests: one blocked case for each `vp` launcher, one
  unclassified-option case that is blocked only with a later `new-space.ts`
  word, and the existing `pnpm` and `npx` cases unchanged.
- A disposable clone of the final head, after `mise run setup`: `vp hooks status`
  shows pre-commit enabled, a commit with a seeded lint violation fails, a clean
  commit passes through the `vp` hook, and with `vp` removed from `PATH` the hook
  prints the install hint.
- `ax validate` still passes with an isolated HOME and runtime root.
- `writing-skills` on the changed instructions, rules, and ax-cli skill.
- Native hooks, including the full suite.

## Reuse and deviation

| Owner | Use |
| --- | --- |
| `rules/project-local.md` | Owns the repository's command contract. |
| `hooks/pi/package-manager.ts` option parser | Extended with `vp`; no second parser. |
| stat's `.agents/rules/COMMANDS.md` | Precedent: `vp` command surface, developer-installed, bootstrap-only pnpm exception. |

No new mechanism.

## Risks

- **`vp` missing or old:** the hook refuses when `vp` is absent. An older
  standalone `vp` still delegates to the project's local `vite-plus@1.9.0`.
- **Built-in confusion:** `vp test` runs Vitest, not the `node:test` suite. The
  rule and the hook use `vp run test`.

## Left out

- Pinning `vp` in mise or `ax.config.json`, bootstrap version validation, and
  `mise run setup` changes.
- Changing how any other project runs its commands.
- Moving package scripts into `vite.config.ts` `run.tasks` or enabling caching.
- Hosted CI: neither profile requires it here.
- Rewriting historical plans and OpenSpec changes.

## Delivery shape

One atomic change and one final MR from a fresh branch on `origin/main`, routed
through the selected profile's `origin`. No merge.
