# Vite+ foundation: add Vite+, move evals to Vitest 5, replace Lefthook and Biome

## Readable Summary

This is MR 1, the bottom of an ordered stack (MR 1 this foundation, then drop
`tsx`, then the test migration split by area). MR 1 does four things, each in
its own commit:

1. Adds `vite-plus` pinned at exactly 1.9.0. Moves the evals to one Vitest 5
   identity: `vitest-evals` goes to the newest release whose `vitest` peer
   range admits 5.1.2 (0.19.0 at planning time, re-checked at execution), and `vitest` becomes exactly
   upstream 5.1.2 through a direct devDependency plus the documented Vite+
   pnpm overrides (`vitest@*: 5.1.2` and `vite@*` to the Vite+ core). It also
   adds exact `minimumReleaseAgeExclude` entries for the Vite+, Oxc, and
   `vitest-evals` packages that the real resolution installs inside the 7-day
   window.
2. Replaces `lefthook.yml` with `.vite-hooks/pre-commit`, which the Vite+
   dispatcher runs. The hook keeps today's four steps and order, including
   the full test suite. `mise run setup` is the only hook-install entrypoint;
   there is no `prepare` script. `mise run pre-commit` runs the same
   `.vite-hooks/pre-commit` script that Git runs, and the existing
   `hook-entrypoint` charter contract covers `mise.toml`.
3. Removes Biome. Oxlint and Oxfmt, through Vite+, own lint and format, with
   settings chosen to keep today's style. The staged step becomes a
   check-only `vp check --no-error-on-unmatched-pattern`: it rejects
   unformatted or unlinted staged files and never rewrites them, matching the
   old Biome step, and a commit with nothing checkable (such as docs-only)
   passes. `pnpm run lint-format:write` (`vp check --fix`) is the manual
   fixer. No type check is added. (Commit 3 first shipped `vp check --fix`;
   layer 6 showed it rewrote partially staged files, so a later repair commit
   made the staged step check-only. No later change reintroduces `--fix`
   there.)
4. Applies the Oxfmt reformat as one pure formatting commit, last: the
   output of a whole-tree `pnpm exec vp fmt` run on the post-commit-3 tree.

`node:test` and `tsx` stay. Every commit passes the native hook and the
charter gate on its own staged set. Oxfmt formats only the file types Biome
formats today (JS, TS, JSON, JSONC) at 80 columns; Markdown, YAML, and TOML
are excluded. A read-only Oxfmt 0.81.0 run at 80 columns found about 3
reformat-only files, so the forecast is 27 to 31 files, under the 50-file
cap. The forecast formula only predicts; the cap is enforced before each
commit against the actual distinct paths in the effective target-base diff.
If that count would exceed 50 files, Execute stops and returns to Plan with
the measurements; the cap cannot be waived.

Every commit in this worktree before merge, including Review repairs,
hosted repairs, and merge-of-`main` reconciliation, runs the Vite+ hook
through a per-command `core.hooksPath` override. The shared clone's git
config is never changed (see
[Later commits in this worktree](#later-commits-in-this-worktree)).

## Objective

Make Vite+ the repository's hook owner, lint and format owner, and installed
toolchain, with one coherent Vitest 5 identity for the evals. The pre-commit
gate keeps the same coverage, except the staged lint step: Oxlint and Oxfmt
replace Biome there. The later MRs then build on a stable `vp` CLI,
`vite.config.ts`, hook entrypoint, and Vitest major.

## Accepted scope

User decisions (this session, plus standing orders `vp-stack-order` and
`vp-pin`):

- "let's rip biome altogether. We can go over the limit and reduce the number
  of MRs." Biome removal joins this MR. The user accepted going over the
  15-file and 1,500-line targets and the 30-file and 3,000-line
  return-to-Plan bound for this MR. The 50 changed-file cap for a
  non-removal final MR still applies and cannot be waived.
- Add `vite-plus` as a devDependency pinned at exactly `1.9.0`. It bundles
  Vitest 5.1.2, Oxlint, Oxfmt, `vp staged` (lint-staged), and the
  `vp config` / `vp hooks` dispatcher.
- Update `vitest-evals` from `0.15.0` to exactly the version `V` from the
  [`vitest-evals` version rule](#vitest-evals-version-rule). That was
  `0.19.0` at planning time, with peers `vitest >=5 <6`, `ai >=4 <7`,
  `zod >=3 <5`, and `tinyrainbow >=2 <4`. Change the direct `vitest`
  devDependency from `^4.1.10` to exactly `5.1.2`. Apply the Vite+ pnpm
  overrides (see [Vitest 5 identity](#vitest-5-identity)).
- Add the `minimumReleaseAgeExclude` list in `pnpm-workspace.yaml` that
  [Release-age exclusions](#release-age-exclusions) defines. Keep
  `minimumReleaseAge: 10080` for every other package.
- Add a root `vite.config.ts` built with `defineConfig` from `vite-plus`. It
  holds `staged`, `lint`, and `fmt` blocks and no `run` or `test` blocks.
- Delete `lefthook.yml` and add `.vite-hooks/pre-commit`. Remove the Lefthook
  pin and update the setup task, repo-local rule, tests, and charter validator
  mapping that name Lefthook.
- Remove `@biomejs/biome` and `biome.json`. Replace the three
  `biome:lint-format*` scripts with behavior-specific names. Fix every
  non-historical doc, rule, instruction, hook doc, and test that names Biome.
- Add no `prepare`, `postinstall`, or other lifecycle script. `mise run setup`
  alone installs hooks.
- Leave `node:test` and `tsx` alone. `pnpm test`, `test:unit`, and
  `test:integration` keep their bodies. All 917 baseline tests still pass;
  new assertions raise the total.
- Keep the full suite in the pre-commit hook (`vp-pin`).
- Worktree cutover follows the Vite+ default (shared `core.hooksPath`), with
  the documentation described below.

Out of scope (later MRs): `tsx` removal, test porting, `vp test`, moving eval
imports to `vite-plus/test`, adding a type-check gate, and fixing code that
new Oxlint rules would flag. Historical text also stays unchanged: archived
OpenSpec changes, historical `.agents/plans` and `docs/plans`, and the
completed `[x]` task lines in active OpenSpec changes
`enable-openspec-runtime/tasks.md` (line 21) and
`complete-ax-runtime-identity/tasks.md` (line 59). Those lines record a
`biome:check:all` command that was run in the past and no longer exists.
`openspec/changes/enforce-explicit-plan-workflow-reviewers/design.md` names
Lefthook only as a generic hook system and stays unchanged.

## Behavior

### Pre-commit gate

At the final head, `.vite-hooks/pre-commit` runs these four commands in this
order:

1. `pnpm exec vp staged`, which runs the `staged` block
   (`"*": "vp check --no-error-on-unmatched-pattern"`, check-only) on the
   staged paths.
2. `pnpm charter:validate`
3. `pnpm skills:validate`
4. `env -u GIT_INDEX_FILE pnpm test`

Decisions:

- **Fail fast.** The hook stops at the first failing command. If the
  dispatcher does not already run the script with errexit, the script sets
  `set -e` itself. This shortens failing runs; either way the commit is
  blocked.
- **One staged-file selector.** `vp staged` is the only selector. With Biome
  gone, the old two-selector fallback no longer exists. If `vp staged` cannot
  run the chosen command on the staged paths, stop and return to Plan.
- **Staged command (decided: check-only).** At the final head the staged
  block maps `"*"` to `vp check --no-error-on-unmatched-pattern`, with no
  `--fix`. The hook rejects unformatted or unlinted staged files and does
  not rewrite them, matching the old Biome step (`biome check` without
  `--write`). Run `pnpm run lint-format:write` to fix, then restage. The
  `--no-error-on-unmatched-pattern` flag exists because a commit that
  stages only ignored or unsupported files, such as a docs-only commit, has
  nothing to check and must pass instead of failing on an empty match.
  Commit 3 first used `vp check --fix`; layer 6 showed that `vp staged` then
  rewrote the partially staged file's working tree, so a repair commit made
  the step check-only. The one assertion of the exact staged block lives in
  the `agent-workflow-charter.test.ts` hook-entrypoint GREEN scenario,
  which pins `"*": "vp check --no-error-on-unmatched-pattern"` and so
  admits no `--fix`; `skill-rule-eval-contract.test.ts` no longer pins the
  block and only asserts that it runs no `eval:skills-rules`.
  `rules/project-local.md` records the rule. The `"*"` glob relies on the
  `fmt`/`lint` ignore patterns and on
  `vp check` skipping unsupported files. Execute proves that staging a
  Markdown, YAML, or TOML file does not fail the step. If it fails, narrow the
  glob to the formatted extensions and record the output. The selector stays
  single either way.
- **No type check (decided).** The repository has no type-check gate today,
  and this MR adds none. Execute confirms from `pnpm exec vp check --help`
  and the Vite+ docs that `vp check` type-checks only when it is configured
  to. Leave the type-aware and type-check lint options unset. If `vp check`
  type-checks by default and config cannot turn that off, use
  `["vp lint", "vp fmt --check"]` in the staged block and the matching
  commands in the scripts, and record why.
- **Interim staged command (commit 2 only).** Biome is still installed at
  commit 2, so its staged block maps `"*"` to
  `biome check --no-errors-on-unmatched`. This is the lint-staged pattern
  Biome documents: Biome checks only the paths it is given. Commit 3 replaces
  it.
- **Manual run.** `mise run pre-commit` keeps its name and runs
  `.vite-hooks/pre-commit` directly. It invokes the same script file that
  the Vite+ dispatcher runs for Git, so the manual gate and the Git gate
  cannot drift apart. The `hook-entrypoint` contract test asserts the task
  body (see [Charter coverage per commit](#charter-coverage-per-commit)), and
  layer 5 proves the behavior.
- **Naming.** Package scripts at the final head are `lint-format`
  (`vp check`, whole tree, check-only) and `lint-format:write`
  (`vp check --fix`). They replace `biome:lint-format` and
  `biome:lint-format:write`. The staged script is removed because the staged
  block calls `vp check` itself. No script, task, or hook entry uses a
  generic `check` name; `vp check` stays behind these purpose-specific names.

### Lint and format settings

Biome's settings today: 2-space indent and Biome formatter defaults (80
columns, double quotes, trailing commas `all` in JS/TS and none in JSON,
semicolons always, arrow parentheses always, LF). Linter recommended rules
are on, the `assist` import sorter is on, unknown files are ignored, and
`.gitignore` is honored. Biome formats JS, TS, and JSON here. It does not
format the repo's Markdown, YAML, or TOML files.

`fmt` block (decided). Oxfmt must format exactly the files Biome formats
today and nothing else.

Key names below come from the Oxfmt 0.81.0 configuration schema
(`oxfmt/configuration_schema.json`, read from the package the orchestrator's
read-only run resolved). Its Biome migrator (`oxfmt --migrate biome`) maps
this repo's `biome.json` to the same style values. Vite+ passes the `fmt`
block to Oxfmt as its config. Before writing the block, Execute confirms two
things from the resolved `vite-plus@1.9.0` package: that the `fmt` type in
its shipped declarations accepts these keys, including `ignorePatterns`, and
that it bundles Oxfmt 0.81.0. If it bundles another Oxfmt version, re-read
that version's `configuration_schema.json` and record any key differences.

```ts
fmt: {
  printWidth: 80,            // Biome lineWidth default; Oxfmt defaults to 100
  tabWidth: 2,
  useTabs: false,
  semi: true,
  singleQuote: false,
  jsxSingleQuote: false,
  quoteProps: "as-needed",
  trailingComma: "all",      // JS/TS/JSONC; plain JSON gets none, as in Biome
  arrowParens: "always",
  bracketSpacing: true,
  bracketSameLine: false,
  endOfLine: "lf",
  sortPackageJson: false,    // Oxfmt default true; Biome never sorted keys
  embeddedLanguageFormatting: "off", // Biome formats no embedded code
  ignorePatterns: [
    "**/*.md", "**/*.mdx", "**/*.yaml", "**/*.yml", "**/*.toml",
    "pnpm-lock.yaml", ".vite-hooks/", ".ax/",
    // plus every other extension from the Gate 0 inventory that Oxfmt
    // formats and Biome does not
  ],
},
```

- `ignorePatterns` uses gitignore-style globs rooted at the config's
  directory (schema text). `overrides` only changes options for matching
  files and cannot exclude them, so exclusion uses `ignorePatterns` alone.
  The list holds file-type and generated-path exclusions only; it never
  names an individual source file.
- **Biome's real set.** Biome's `**` include with `ignoreUnknown: true`
  covers only the languages Biome 2.4.16 handles. Gate 0 derives that set
  from the tree: build an extension inventory of `git ls-files`, and record
  which extensions Biome 2.4.16 processes there, using its verbose file
  listing or by staging one sample file per extension. Every inventory
  extension that Oxfmt formats and Biome does not goes into
  `ignorePatterns`.
- `.gitignore` handling: confirm that `vp fmt` skips git-ignored paths, as
  Biome does through `vcs.useIgnoreFile`. If it does not, add the ignored
  roots that hold source files (`node_modules/`, plus any other found) to
  `ignorePatterns`.
- `sortImports` stays unset (schema default: disabled). Biome's `assist`
  sorted imports. Enable `sortImports` only if turning it on adds zero files
  to the measured list. Otherwise leave it off and record import ordering as
  a coverage gap.
- Change any other style value only if it shrinks the measured list without
  changing Biome's style, and record why.

`lint` block (decided rule):

- Start from Oxlint's default `correctness` category.
- Map each Biome 2.4.16 recommended rule to its Oxlint equivalent, using
  Biome's rule-source metadata and `pnpm exec vp lint --rules` (or the
  equivalent Oxlint rule listing). Enable each mapped rule that reports zero
  diagnostics on the current tree. Biome passes today, so a mapped rule that
  flags existing code is a semantic mismatch. Leave it off and record it.
- Turn off any Oxlint default rule that flags existing code, and record it.
  Fixing that code is out of scope.
- `tests/unit/charter-validator-evidence.test.ts` line 117 carries a
  `biome-ignore lint/suspicious/noTemplateCurlyInString` comment. If the
  mapped Oxlint rule is enabled and flags that line, replace the comment with
  the Oxlint disable comment for that rule and keep the reason. Otherwise
  delete the comment.
- Record the real coverage list in the MR description as one table. It holds
  every Biome recommended rule with no Oxlint equivalent, every mapped rule
  left off with its diagnostic count, every Oxlint default turned off, JSON
  linting (Biome linted JSON; Oxlint does not), and the import-sorting
  decision. `vite.config.ts` carries a short comment beside each rule that is
  turned off.
- **Recorded at execution.** Biome rule metadata came from
  `biomejs.dev/metadata/rules.json`, filtered to rules available in 2.4.16.
  Mapped rules left off because they flag existing code:
  `import/consistent-type-specifier-style` (112), `no-use-before-define`
  (1,076), `prefer-template` (2), `typescript/no-extraneous-class` (1), and
  `unicorn/new-for-builtins` (5). Type-aware equivalents
  (`typescript/consistent-type-exports`, `typescript/dot-notation`,
  `typescript/prefer-optional-chain`) stay unavailable because type-aware
  linting is off. Oxlint defaults turned off: `unicorn/prefer-string-starts-ends-with`,
  `no-unused-expressions`, `vitest/no-standalone-expect`, and
  `vitest/valid-expect`. `lint.ignorePatterns: [".ax/"]` keeps Biome's
  lint scope, because Biome excluded `.ax` from linting as well as
  formatting; the hook-entrypoint GREEN scenario asserts it.
  `no-unused-vars` is set to `["warn", { argsIgnorePattern: "^_",
  ignoreRestSiblings: true }]`: Biome ignored unused siblings of an object
  rest pattern, and setting options replaces Oxlint's default `^_` argument
  pattern, so it is restated. `ignoreRestSiblings` is slightly wider than
  Oxlint's default, which reports those siblings. The React, JSX a11y, Vue, and Jest equivalents are
  not enabled because the tree has no JSX, Vue, or Jest files.
  `no-template-curly-in-string` flags the line-117 fixture, so its
  `biome-ignore` comment became an `oxlint-disable-next-line` comment with
  the same reason. `sortImports` would add about 84 files, so it stays off
  and import ordering is a coverage gap. The pre-commit-3 list also held
  `hooks/pi/space-name.ts` (new from `main`, `hook-registration` surface); commit 3
  formats it with `vp fmt --write <path>` and stages it with the
  `hook-registration` scenario edit.

### Reformat rule

This is the single definition of commit 4; every other section refers to it.

- **Content.** Commit 4 is the output of one whole-tree `pnpm exec vp fmt`
  run on the post-commit-3 tree. It contains every file that run changes,
  hand-written or not, and nothing else. No hand edit is added to it.
- **Hand-written files.** A hand-written file that Oxfmt would change is
  handled in one of two ways. If commit 3 re-stages it, the commit-3 hook
  (`vp check --fix`) formats it there, and it does not appear in commit 4.
  Otherwise commit 4 picks it up. Either way it is already counted among the
  hand-written paths.
- **Behavior surfaces stay out of commit 4.** Commit 4 never touches a
  behavior surface (`isPotentialBehaviorSurface`), so it never needs a
  charter scenario edit. Any behavior surface that Oxfmt would change on the
  post-commit-3 tree is formatted and staged in commit 3 instead. The known
  candidate is `scripts/charter-validator-contracts.ts` (edited only in
  commit 2, owned by the `charter-gate` contract). Its scenario file,
  `tests/unit/agent-workflow-charter.test.ts`, already carries a real edit in
  commit 3, so coverage holds without new scenario work. If a behavior
  surface whose contract scenario file has no planned real edit in commit 3
  would need formatting, stop and return to Plan.
- **Mechanism for surfaces commit 3 does not otherwise edit (decided).** A
  surface changed only in an earlier commit is clean after that commit, so
  `git add` alone cannot put it in commit 3, and the commit-3 hook never
  sees it. Commit 3 therefore formats it explicitly. After writing the final
  `fmt` block and before staging, run `pnpm exec vp fmt <path>` on each such
  surface from the pre-commit-3 `--list-different` list, one path per
  command. Stage the result with that surface's planned scenario-file edit.
  The alternative, formatting in commit 2, is rejected on evidence: commit 2
  carries only the interim Biome `staged` block and no `fmt` block, so
  Oxfmt there would run with its defaults (100 columns, `sortPackageJson`
  on) unless the commit-3 config were pulled forward into commit 2. The
  staged-set charter check stays honest: the surface's diff is
  formatting-only, and the contract's scenario file is staged with a real
  assertion edit, as `validateBehaviorContractCoverage` requires. After
  staging, `pnpm exec vp fmt --list-different <path>` must list nothing for
  each such surface. Commit 4 stays pure because the surface is already
  formatted when the whole-tree run happens. If `vp fmt <path>` output
  differs from what the whole-tree run would produce, or the charter check
  fails on the staged set, stop and return to Plan.
- **`R`.** `R` is the number of paths in commit 4 that no hand-written commit
  touches. It is measured on the post-commit-3 tree, never on the pre-edit
  head. Commits 1 to 3 edit no non-hand-written file, and Gate 0 uses the
  final `fmt` block, so the Gate 0 forecast of the non-hand-written list
  should equal `R`; the post-commit-3 run is the authoritative measurement.
- **Checks after the hand-written edits.** Before commit 3 and again before
  commit 4, re-run the purity and count checks:
  1. `pnpm exec vp fmt --list-different .` lists only files in Biome's set
     and no excluded-type file.
  2. Before commit 3: every behavior surface in that list is in the commit-3
     staged set, either through a planned edit or through the explicit
     `vp fmt <path>` step above.
  3. Before commit 4: after `pnpm exec vp fmt`, `git diff --name-only`
     contains no behavior surface, and `pnpm charter:validate` passes on the
     staged reformat with no scenario edit.
  4. The [enforced cap count](#enforced-cap-count) is at most 50.
  A failed check stops before the next commit and returns to Plan with the
  measurements. Commits already made stay local and unpublished; nothing is
  rewritten.

### Hook installation across clones and worktrees

Git stores `core.hooksPath` in the clone's local config, which all linked
worktrees share. `.vite-hooks/_` is a relative path that Git resolves against
each worktree root. The dispatcher is generated into each checkout and is
git-ignored.

- **Single install entrypoint.** `mise run setup` runs
  `pnpm install --frozen-lockfile`, then `pnpm exec vp config` (replacing
  `lefthook install`). A plain `pnpm install` never touches git config or
  generates `.vite-hooks/_`. `rules/project-local.md` says every existing or
  new worktree runs `mise run setup`.
- **Dependency build scripts.** `allowBuilds` allows only `esbuild` today. Do
  not add `vite-plus`, `@voidzero-dev/*`, `oxlint`, `oxfmt`, or their bindings
  to `allowBuilds` unless install fails without it. If it does, first confirm
  from `pnpm view <package>@<version> scripts` that the script does not run
  `vp config` or write git config, and record that. A build script that
  writes git config means stop and return to Plan.
- **`.gitignore`.** Add `.vite-hooks/_` in the cutover commit, unless the
  dispatcher writes its own ignore file there; record which applies.
  Recorded: `vp config` writes `.vite-hooks/_/.gitignore` containing `*`, so
  the root `.gitignore` is unchanged.
- **Custom `core.hooksPath`.** Per the Vite+ docs, `vp config` skips
  installation and reports it when `core.hooksPath` points elsewhere. Add no
  guard. Layer 7 proves setup leaves a custom value untouched and prints the
  message. `rules/project-local.md` tells the user to run
  `pnpm exec vp hooks status`, inspect the value, unset it only if nothing
  else owns it, and rerun `mise run setup`. If `vp config` overwrites a custom
  value, stop and return to Plan.
- **Stale Lefthook shims.** Once `core.hooksPath` is set, Git ignores the
  shims in the shared `.git/hooks`. Setup deletes nothing inside `.git`; the
  repo-local rule documents an optional manual cleanup.
- **Worktree cutover (decided: Vite+ default).** After merge, the first
  worktree to run setup switches the shared `core.hooksPath` for every
  worktree of that clone. A worktree on a pre-migration branch then runs no
  hook until it merges `main` and runs setup. `rules/project-local.md` says
  so: every active worktree merges `main` and runs `mise run setup` before its
  next commit.
- **CI and non-git environments.** The repository has no hosted CI. With no
  lifecycle script, `pnpm install` anywhere runs nothing hook-related.

### Where installs, measurement, and hook proof run

Before merge, nothing may change this shared clone's git config, because that
would switch every one of the user's parallel worktrees. Every rule in this
section is unconditional.

- **This shared clone (the owned worktree).** Execute runs only
  `pnpm install` or `pnpm install --frozen-lockfile` here, plus read-only
  `vp fmt --list-different`, `vp lint`, and the reformat run that produces
  commit 4. It never runs `mise run setup`, `pnpm exec vp config`, or
  `git config` writes here. Record `git config --get core.hooksPath`
  (read-only) before the first install and after every commit, including
  every later commit below; every reading must match the first.
- **Gate 0: forecast, before commit 1.** `git clone` this repository into a
  temporary directory outside every worktree, at the current branch head.
  Before removing Biome there, record Biome's real processed set and the
  `git ls-files` extension inventory (see
  [Lint and format settings](#lint-and-format-settings)). Then copy in the
  prepared `package.json`, `pnpm-workspace.yaml`, and `vite.config.ts` (with
  the final `fmt` and `lint` blocks), delete `biome.json`, and run
  `pnpm install`. Then:
  1. Run `pnpm exec vp fmt --list-different .` (if `vp fmt --help` names a
     different list or check flag, use that and record it). Every listed
     path must be in Biome's set. If any Markdown, YAML, TOML, or other
     excluded-type file appears, the exclusion config is not honored. Fix
     the key placement from the resolved `vite-plus` declarations and
     rerun. If Vite+ cannot exclude those types, stop and return to Plan.
     The orchestrator's standalone run listed such files because Oxfmt did
     not load its `ignorePatterns` file. Only this `vite.config.ts` run
     counts as proof.
  2. The expected list is the orchestrator's 80-column measurement:
     `tests/integration/mode-lifecycle.test.ts`,
     `tests/unit/herdr-projects-load.test.ts`, `tests/unit/workflow.test.ts`,
     and possibly `package.json` (likely key sorting, which
     `sortPackageJson: false` turns off). Record the real list, split into
     hand-written and non-hand-written paths, and mark every behavior surface
     in it. The non-hand-written part is the forecast of `R` (see
     [Reformat rule](#reformat-rule)).
  3. Run `pnpm exec vp lint` on the unformatted tree and on the reformatted
     tree, and build the coverage list.
  4. Compute the forecast total: the 24 fixed hand-written files, plus all 4
     conditional eval files, plus the forecast `R`. This formula is a
     forecast only; it never replaces the
     [enforced cap count](#enforced-cap-count).
  Gate 0 has one stop rule: if the forecast total would exceed 50 changed
  files, stop before any commit and return to Plan with the measurements.
  The user cannot waive the 50-file cap. A non-hand-written behavior surface
  in the list whose scenario file has no planned commit-3 edit also stops
  here, per the [Reformat rule](#reformat-rule).
- **Cutover bootstrap (every commit that uses the dispatcher).** Commits 2,
  3, and 4 run through the Vite+ dispatcher, but no committed tree has one
  before commit 2, and `mise run setup` at commit 1 still runs
  `lefthook install`. Execute follows these steps in order before commit 2:
  1. In this worktree, write the cutover files and leave them uncommitted:
     `.vite-hooks/pre-commit`, `vite.config.ts`, and the `.gitignore`
     change.
  2. Clone this repository into a fresh temporary directory outside every
     worktree, check out commit 1, and run `pnpm install --frozen-lockfile`.
  3. Copy those three files into the clone. Compare `shasum -a 256` for each
     file in both places; the digests must match.
  4. In the clone, run `pnpm exec vp config` directly (not
     `mise run setup`). This writes only the clone's git config.
  5. Confirm `.vite-hooks/_` holds no absolute path to the clone. After a
     one-line change to the clone's `.vite-hooks/pre-commit`, a second
     `pnpm exec vp config` must produce a byte-identical `.vite-hooks/_`
     (compare every file's digest). Restore the hook script.
  6. Copy only `.vite-hooks/_` back into this worktree with `cp -R`.
     `git status --ignored` must show it as ignored, and
     `git config --get core.hooksPath` must be unchanged.
  7. Make commit 2 with
     `git -c core.hooksPath=.vite-hooks/_ commit -m ...`, run from the
     worktree root. The `-c` override applies to that one command, and Git
     resolves the relative path against the worktree root. The absolute form
     is rejected on evidence: Git exports the override through
     `GIT_CONFIG_PARAMETERS`, the charter-validation test fixtures create
     their own repositories, and an absolute path made those fixture commits
     run this worktree's hook, failing the suite. The relative form resolves
     inside each fixture repository, where no dispatcher exists, and passed
     all four hook steps and the full suite on the identical patch. Confirm
     from the output that all four hook steps ran.
  Commits 3 and 4 use the same override. If any step fails, for example
  because the dispatcher holds an absolute path, stop and report. Never
  commit without a hook. Record the `shasum -a 256` digest of every file in
  the copied `.vite-hooks/_` as the bootstrap digest set.
- **Hook proof (layers 5 to 7).** Use a disposable clone of the final head
  and a `git worktree add` worktree of it, after `mise run setup` there.
  These runs change only the disposable clone's git config.

### Later commits in this worktree

This owned worktree keeps receiving commits after commit 4 and before
merge: Review repair commits, hosted-repair commits (up to three batches),
and merge-of-`main` reconciliation commits. `core.hooksPath` stays unset in
this shared clone. The shared `.git/hooks` Lefthook shims would target a
deleted `lefthook.yml` and a removed pin, so a plain `git commit` here has
no working hook. The contract for every such commit:

- **Same override, every time.** Every later commit uses
  `git -c core.hooksPath=.vite-hooks/_ commit ...` from the worktree root,
  the relative form chosen in cutover bootstrap step 7 for the reason
  recorded there.
  A merge-of-`main` reconciliation runs `git merge --no-ff --no-commit main`,
  resolves any conflicts, and then concludes with the same
  `git -c core.hooksPath=... commit`, so the pre-commit gate runs on the
  merge commit. No merge is concluded by `git merge` alone, and no commit
  here uses a plain `git commit`.
- **Keep the dispatcher copy.** The git-ignored `.vite-hooks/_` copy stays
  in this worktree until merge. Run no `git clean -X`, `git clean -x`, or
  other command that removes ignored files here. Before each later commit,
  compare the digests of `.vite-hooks/_` with the bootstrap digest set. If
  the copy is missing or differs, re-run cutover bootstrap steps 2 to 6
  before committing.
- **Re-verify after a base merge.** If a merge of `main` changes
  `.vite-hooks/pre-commit`, `vite.config.ts`, or `.gitignore`, re-run
  cutover bootstrap steps 2 to 6 with the merged working-tree files before
  concluding the merge. Clone at the current `HEAD`, copy in the merged
  files, and run the checksum comparison, `pnpm exec vp config`, the
  absolute-path check, and the byte-identical dispatcher check. Copy
  `.vite-hooks/_` back only after those checks pass, and record the new
  digest set.
- **Re-run the cap and purity checks.** Before any later commit that changes
  the tree, re-run the [enforced cap count](#enforced-cap-count) and these
  reformat-purity checks: `pnpm exec vp fmt --list-different .` lists
  nothing, so the tree stays fully formatted, and no Markdown, YAML, TOML,
  or other excluded-type file was reformatted. A repair never amends or
  rewrites commits 1 to 4; it lands as a new commit. A failed check stops
  before the commit and returns to Plan with the measurements.
- **Confirm the hook ran.** Confirm from each commit's output that all four
  hook steps ran, and record it. If the hook cannot be exercised for any
  reason, stop and report. Never commit without it, and never use
  `--no-verify`.
- **Briefs carry the rule.** The implementer brief, every Review repair
  brief, and every hosted-repair brief state this contract, with the
  worktree root named.

### Release-age exclusions

`pnpm dlx oxfmt@0.81.0` failed with `ERR_PNPM_NO_MATURE_MATCHING_VERSION`:
`oxfmt` and 19 `@oxfmt/binding-*` packages were published 2026-11-30, inside
the 7-day window. `vite-plus` hard-depends on `oxfmt`, `oxlint`,
`@oxlint/plugins`, `@oxc-project/types`, `@oxc-project/runtime`, and `tsrs`.

`minimumReleaseAgeExclude` holds exact `name@version` entries, which are
narrower than bare names, with no globs. The shipped list has 65 entries.
Each one is a package that the real resolution records in `pnpm-lock.yaml`,
that falls inside the 7-day window at execution, and that belongs to one of
these families:

- `vite-plus`, and every package it hard-depends on or bundles:
  `@voidzero-dev/*` (including platform packages), `@vitest/*`, `oxfmt` and
  every `@oxfmt/*` platform binding, `oxlint`, `@oxlint/plugins` and every
  `@oxlint/*` platform binding, `@oxc-project/types`, `@oxc-project/runtime`,
  `tsrs` and any platform package it uses, and any other dependency the
  resolution proves `vite-plus` pulls in;
- `vitest-evals@V` and each `@vitest-evals/*` package it depends on;
- any peer package (`vitest`, `ai`, `zod`, `tinyrainbow`) that the resolver
  proves it needs at a version inside the window.

Name the entries from the lockfile, including every platform variant the
lockfile lists, whether or not it is installed on this machine. Derive each
entry from the real resolution: the package and exact version that the
lockfile records and that the install rejected as inside the window. A package in these families that is older than 7
days gets no entry. If the resolver needs an exclusion outside these
families, stop and return to Plan. Never disable the age check globally. The
MR lists each entry with its publish date.

### Vitest 5 identity

Repository evidence:

- `vitest.evals.config.ts` imports `defineConfig` from `vitest/config` and
  uses the `vitest-evals/reporter` reporter.
- `evals/skills-rules/*.eval.ts` import `expect` from `vitest`,
  `describeEval` from `vitest-evals`, and `createHarness` from
  `vitest-evals/harness` (`harness.ts` also imports `vitest-evals/harness`).
- `eval:skills-rules` is `vitest --config vitest.evals.config.ts run`, and
  `tests/unit/agent-workflow-charter.test.ts` asserts that exact body.
- No repository file imports `ai`, `zod`, or `tinyrainbow`.
- The pre-migration lockfile resolved `vitest@4.1.10` on upstream
  `vite@8.1.5`, `tinyrainbow@3.1.1`, and `zod@4.4.3`, and installed no
  `ai`. After commit 1 the lockfile resolves `vitest-evals@0.19.0` with
  `tinyrainbow@3.2.0` and `zod@4.4.3`.

Decision (settled): the identity is upstream `vitest@5.1.2`, using the
override form Vite+ documents for pnpm.

- A direct `vitest` devDependency pinned exactly at `5.1.2`.
- Two `pnpm-workspace.yaml` overrides:
  - `vitest@*` → `5.1.2` (a plain version, not an alias);
  - `vite@*` → `npm:@voidzero-dev/vite-plus-core@<the exact core version
    that vite-plus@1.9.0 depends on>`.

pnpm links only direct dependencies at the root, so `vitest/config`, the
eval imports, and the asserted script body need the direct dependency until
the later test MR moves imports to `vite-plus/test`. The `vite` override makes
Vitest 5 and Vite+ share one Vite core.

Evidence: `pnpm why vitest` shows exactly one `vitest@5.1.2`, and
`vitest-evals@V` resolves its `vitest` peer to it; `pnpm why vite` shows only
the overridden core and no upstream `vite@8`; and `pnpm peers check` is
clean. If the real resolution shows `vitest` as an alias form, more than one
`vitest`, or any other failure here, stop and return to Plan. Do not
suppress warnings.

### `vitest-evals` version rule

Before editing the manifest, Execute re-checks the registry with
`pnpm view vitest-evals versions` and
`pnpm view vitest-evals@<candidate> peerDependencies peerDependenciesMeta dependencies`.

- `V` is the newest published release whose `vitest` peer range admits
  `5.1.2`. Whether the range also admits Vitest 6 does not matter; the
  range need not exclude 6. If a release newer than `0.19.0` qualifies, it
  wins. The direct pin and the `vitest@*` override keep `vitest` at 5.1.2
  either way.
- Record `V`, its peer ranges, `peerDependenciesMeta`, and `@vitest-evals/*`
  dependency versions. `V` is never downgraded by release age. If its `zod`
  or `tinyrainbow` peer range does not admit the locked `zod@4.4.3` or
  `tinyrainbow@3.1.1`, add the needed peer at an admitted version as an
  exact devDependency, or add a justified release-age exclusion for it, as
  [`vitest-evals` peers](#vitest-evals-peers) and
  [Release-age exclusions](#release-age-exclusions) allow. If neither
  resolves the peer cleanly, stop and return to Plan.
- Every pin, test, and MR statement in this plan follows `V`.

### `vitest-evals` peers

Add no direct devDependency for `ai`, `zod`, or `tinyrainbow` while
`pnpm peers check` stays clean without one, because no repository code imports
them. Contingency: if `V` makes a peer required and the resolution leaves it
unsatisfied, add it as an exact devDependency. Use `tinyrainbow` 3.1.1 and
`zod` 4.4.3 when admitted. When `V`'s range does not admit the locked
version, use the newest release in that range; if that release is inside
the 7-day window, add its exact name to `minimumReleaseAgeExclude` under the
peer family and record the reason. For `ai`, use the newest in-range release
older than 7 days. Record each added peer.

### 0.15 → `V` API, reporter, and runtime compatibility

Read the `vitest-evals` release notes from 0.16 through `V` for the
`vitest-evals/reporter` export, `describeEval` and its `run` fixture, and
`createHarness` and `vitest-evals/harness`. Change `vitest.evals.config.ts` or
`evals/skills-rules/**` only where a renamed or removed surface requires it,
keeping every eval assertion the same. Record each change. If a change would
alter what an eval asserts, stop and return to Plan.

Runtime smoke, task-local and with no model calls (layer 8): in a disposable
clone of the final head, run
`env AX_EVAL_RUNNER=codex AX_EVAL_MODEL=smoke-no-model pnpm exec vitest --config vitest.evals.config.ts run evals/skills-rules/runtime-setup.eval.ts`.
That eval's harness is already a stub: its `run` returns `readEvalLane()` from
the environment and calls no model or runner. The command executes the
`describeEval` `run` fixture, the harness result shape (`output`, `events`,
`artifacts`, `usage`), and the `vitest-evals/reporter` reporter under Vitest
5.1.2 and `vitest-evals@V`. The smoke passes when the run exits 0, the eval
passes, and the reporter writes its output without error. Record the output
and any reporter artifact path. The clone keeps reporter files out of this
worktree. No new committed test is added. Collection alone is not enough,
and `pnpm test` excludes evals.

### Dependency fallout

- **`@napi-rs/wasm-runtime` override.** It exists because of Vite 8's WASI
  binding. Remove the override and its comment, reinstall, and run
  `pnpm peers check`. Restore both only if the conflict returns, and update
  the comment to name the package that still needs it.
- Treat any new peer warning involving `vite`, `vitest`, `vitest-evals`, its
  peers, Oxlint, or Oxfmt as a blocker, not something to suppress.

### Interfaces left stable for later MRs

- The hook calls `vp staged` and package scripts by name
  (`charter:validate`, `skills:validate`, `test`). The `tsx` MR changes
  script bodies, and the test MR changes `test` to `vp test`. Neither edits
  the hook order or the hook contract test.
- `vite.config.ts` is the single Vite+ config; the test MR adds its `test`
  block.
- The evals already run on Vitest 5.1.2 with one Vite core.

## Charter coverage per commit

`pnpm charter:validate` reads the staged set. Each staged behavior surface
(`isPotentialBehaviorSurface`) needs a canonical owner and, through
`validateBehaviorContractCoverage`, its contract's scenario file staged in
the same commit. That file must carry the contract ID in its
`charter-contracts:` header and bound RED/GREEN scenarios. Each scenario file
below already has its header and bound scenarios. Each commit stages a real
assertion edit to it, not a whitespace touch. Plan files under
`.agents/plans/` are not behavior surfaces. Neither are `pnpm-lock.yaml`,
`pnpm-workspace.yaml`, `.gitignore`, `biome.json`, or eval files. From
commit 2, `mise.toml` is one (see below).

Commit 2 changes the mapping in `scripts/charter-validator-contracts.ts`.
The hook-entrypoint paths are classified once in that module, and every
consumer reuses that classification:

- Add one module-level classification, for example
  `const hookEntrypointSurfacePaths = new Set([".vite-hooks/pre-commit",
  "vite.config.ts", "mise.toml"])` with an `isHookEntrypointSurface(path)`
  helper beside it. It replaces the three separate `lefthook.yml` checks.
  `mise.toml` joins the set because its `setup` task installs the hook and
  its `pre-commit` task runs the hook script. Classification is per path,
  so the whole file becomes a surface, including its `[tools]` and `[env]`
  sections; that is conservative and accepted.
- The `hook-entrypoint` contract's `owns` predicate becomes
  `isHookEntrypointSurface(change.path) || change.path === "package.json"`
  (today around line 575). This extends the existing contract; no second
  contract is added.
- `isPotentialBehaviorSurface` calls `isHookEntrypointSurface(path)` in
  place of `path === "lefthook.yml"` (today around lines 599 to 607).
- `canonicalOwnerFor` calls `isHookEntrypointSurface(path)` and returns
  `rules/testing-and-verification.md`, as `lefthook.yml` was mapped (today
  around lines 654 to 658). That rule owns the native pre-commit hook, which
  both `mise.toml` tasks install or run. `rules/project-local.md` stays the
  repo-local setup guidance and is not the canonical owner.
- `package.json` stays its own case in all three places, because its
  canonical owner is `rules/command-and-tools.md`.
- None of the three consumers names `.vite-hooks/pre-commit`,
  `vite.config.ts`, or `mise.toml` directly. The `hook-entrypoint` GREEN
  evidence regex matches test source text, not a changed path, so it still
  names them:
  `/\(["'](?:\.vite-hooks\/pre-commit|vite\.config\.ts|mise\.toml|package\.json)/`.

The commit-2 mapping assertions in `agent-workflow-charter.test.ts` cover
all three consumers: the three hook-entrypoint paths are behavior surfaces,
are owned by `hook-entrypoint`, and map to
`rules/testing-and-verification.md`, while `lefthook.yml` is none of these.
The commit-2 GREEN hook test also reads `mise.toml` through `read` and
asserts that the `setup` task runs `pnpm install --frozen-lockfile` and then
`pnpm exec vp config`, that the `pre-commit` task body is exactly
`.vite-hooks/pre-commit`, and that no task names `lefthook`. Because the
dispatcher runs `.vite-hooks/pre-commit` for Git, the same file is the gate
for both entrypoints; layer 5 proves this at runtime. This extends an
existing contract and adds no new mechanism.

| Commit | Staged behavior surfaces → contract | Scenario file and real edit |
| --- | --- | --- |
| 1 | `package.json` → `hook-entrypoint` | `tests/unit/agent-workflow-charter.test.ts`: the GREEN canonical-ownership hook test asserts, through `read("package.json")`, that no `preinstall`, `install`, `postinstall`, or `prepare` script exists |
| 2 | `lefthook.yml` (deleted) and the new `.vite-hooks/pre-commit`, `vite.config.ts`, and the changed `mise.toml` → `hook-entrypoint`; `scripts/charter-validator-contracts.ts` → `charter-gate`; `rules/project-local.md` → `skill-rule-evals` | `agent-workflow-charter.test.ts`: the GREEN hook test reads `.vite-hooks/pre-commit` for the charter gate and the full suite, reads `mise.toml` for the `setup` and `pre-commit` task bodies, plus mapping assertions. `tests/unit/skill-rule-eval-contract.test.ts`: the line-1777 test reads `.vite-hooks/pre-commit` |
| 3 | `package.json` and `vite.config.ts` → `hook-entrypoint`; `AGENTS.md` and `instructions/AGENTS.md` → `lifecycle-authority`; `rules/ci-infra-and-cloudflare.md` → `skill-rule-evals` and `lifecycle-authority`; `hooks/README.md` → `hook-registration`; plus every behavior surface the [Reformat rule](#reformat-rule) formats with `vp fmt <path>` and stages (for example `scripts/charter-validator-contracts.ts` → `charter-gate`) | `agent-workflow-charter.test.ts` (scenario file for both `hook-entrypoint` and `charter-gate`): assert `package.json` has `lint-format` and `lint-format:write` and no `biome` script or dependency. `tests/unit/agent-workflow-lifecycle.test.ts`: a new RED/GREEN authority pair, through `read("rules/ci-infra-and-cloudflare.md")`, rejects `biome check` and requires `vp check` as the native-command example. `skill-rule-eval-contract.test.ts`: assert the `vite.config.ts` staged block runs no `eval:skills-rules`. `tests/unit/hook-registration-contract.test.ts`: the GREEN force-push render test asserts the rendered hook command names no `node_modules/.bin` path, the policy `hooks/README.md`'s blocked examples document. The README itself is read in `agent-instructions.test.ts`, which asserts its blocked examples name `node_modules/.bin/oxlint` and no Biome binary, because the `hook-registration` evidence binding allows only `node:assert/strict`, `node:test`, and `scripts/ax/hook-registration.ts` imports in its scenario file, so that file cannot read a document |
| 4 | none, by the [Reformat rule](#reformat-rule) | none; `pnpm charter:validate` passes on the staged reformat with no scenario edit |
| Repair: check-only staged step | `vite.config.ts` → `hook-entrypoint`; `rules/project-local.md` → `skill-rule-evals` | `agent-workflow-charter.test.ts`: the hook-entrypoint GREEN scenario is the single assertion that the staged block is exactly `"*": "vp check --no-error-on-unmatched-pattern"` (no `--fix`), and it asserts `lint.ignorePatterns: [".ax/"]`. `skill-rule-eval-contract.test.ts` no longer pins the staged block; it only asserts the block runs no `eval:skills-rules`. `hook-registration-contract.test.ts`: the comment on the rendered-command `node_modules/.bin` assertion now describes what it examines; the assertion stays because the range validator needs that scenario file in the MR diff for the `hooks/README.md` change |

Other gate checks: added lines in behavior surfaces must not say "exception"
or "deviation" without naming the accepted outcome or authority, and guidance
files must not match `prohibitedAddedGuidance`. Execute runs
`pnpm charter:validate` on each commit's staged set before committing, and
the hook runs it again. Changes to `AGENTS.md`, `instructions/AGENTS.md`, and
`rules/**` also need `writing-skills` run against the changed behavior.

## Reuse and deviation

Precedents: [pi-1-5-upgrade](pi-1-5-upgrade.md) (pinned toolchain upgrade
with compatibility decisions) and
[pi-1-7-five-reviewer-roster](pi-1-7-five-reviewer-roster.md).

- `rules/testing-and-verification.md` stays the canonical owner of the native
  pre-commit hook; the charter mapping moves as described above.
- Contract tests that read `lefthook.yml` read `.vite-hooks/pre-commit`
  instead: `agent-workflow-charter.test.ts` (line 115),
  `agent-instructions.test.ts` (lines 785 and 793; the `biome-lint-format`
  match becomes a match on `vp staged`), and
  `skill-rule-eval-contract.test.ts` (line 1777).
- Biome references fixed in commit 3:
  - `AGENTS.md` line 77 and `instructions/AGENTS.md` line 80: the
    native-command example `biome check` becomes `vp check`.
  - `rules/ci-infra-and-cloudflare.md` line 49: `biome check` becomes
    `vp check`.
  - `hooks/README.md` line 90: `node_modules/.bin/biome check` becomes
    `node_modules/.bin/oxlint`.
  - `tests/unit/pi-enforcement.test.ts` line 947: the allowed-command sample
    `pnpm exec biome check .` becomes `pnpm exec vp check .`.
  - `tests/unit/charter-validator-evidence.test.ts` line 117: handled as in
    [Lint and format settings](#lint-and-format-settings).
- `tests/unit/toolchain-pins.test.ts` gains these assertions:
  - commit 1: `vite-plus`, `vitest`, and `vitest-evals` pinned at exactly
    `1.9.0`, `5.1.2`, and `V` (the version the
    [version rule](#vitest-evals-version-rule) resolves; the test asserts
    that exact string and nothing about Vitest 6), and the `vitest@*`
    override equal to the plain version `5.1.2`;
  - commit 2: no Lefthook pin in repo `mise.toml` or the `ax.config.json`
    managed mise tools, and `lefthook.yml` absent;
  - commit 3: no `@biomejs/biome` dependency, and `biome.json` absent.

  Lefthook is pinned only at `mise.toml` line 4, so `ax.config.json` needs no
  edit.
- `mise.toml` stays the setup and pre-commit task owner, and
  `rules/project-local.md` stays the repo-local setup rule.
- New mechanisms: the Vite+ dispatcher replaces Lefthook, and Oxlint/Oxfmt
  replace Biome. The user accepted both.

## Acceptance and proof

First visible proof: in a disposable clone of the final head, `git commit`
with a staged Oxlint violation is rejected by `.vite-hooks/pre-commit`
through `vp staged`.

Named verification layers:

0. **Gate 0 forecast** (before commit 1): the extension inventory, Biome's
   processed set, the real `--list-different` list under the chosen `fmt`
   block (with no excluded-type file in it), split into hand-written and
   non-hand-written paths with behavior surfaces marked, the forecast `R`,
   the Oxlint coverage list, and the forecast total (a forecast only; the
   [enforced cap count](#enforced-cap-count) enforces the cap).
1. **Install:** in this shared clone, `pnpm install --frozen-lockfile` and
   `pnpm peers check` are clean, and `git config --get core.hooksPath` is
   unchanged. Record each `minimumReleaseAgeExclude` entry with its version
   and publish date, plus `V` with its registry evidence.
2. **Vitest identity:** the `pnpm why vitest` output (exactly one
   `vitest@5.1.2`, with `vitest-evals@V`'s peer resolved to it) and the
   `pnpm why vite` output.
3. **Unit and integration suites:** `pnpm test` passes. All 917 baseline
   tests still pass and none is removed or skipped. Record the before count
   (917), the after count, and the added case names. Also record wall time
   before (114 s baseline) and after.
4. **Contract tests:** each new assertion fails once against a mutated file
   or fixture before it passes. The mutations are: `lefthook.yml` or a
   Lefthook pin returning, `biome.json` or `@biomejs/biome` returning, a pin
   drifting, the `vitest` override becoming an alias, a lifecycle script
   being added, the hook losing, reordering, or gaining a command, and a
   `mise.toml` `pre-commit` task pointing at anything other than
   `.vite-hooks/pre-commit` or a `setup` task losing `pnpm exec vp config`.
   A mapping mutation that drops `mise.toml` from the one classification
   set must fail the commit-2 mapping assertions.
5. **Scratch-repo hook integration (disposable clone of the final head):**
   after `mise run setup`:
   - `pnpm exec vp hooks status` shows pre-commit enabled.
   - Seed an Oxlint violation in a staged file and another in a modified but
     unstaged tracked file. The commit fails, and only the staged file is
     reported. A retry with only the unstaged violation passes the staged
     step.
   - A staged formatting deviation is rejected by the check-only
     `vp check --no-error-on-unmatched-pattern`, and the file is left
     unchanged.
   - A staged Markdown, YAML, and TOML file does not fail the step.
   - A clean commit runs all four steps.
   - With one clean change staged, `mise run pre-commit` runs the same four
     steps in the same order as the Git hook run, and a staged Oxlint
     violation fails it the same way. Record both outputs side by side. If
     the manual run differs from the Git run, stop and return to Plan.
   - The setup-generated `.vite-hooks/_` matches the bootstrap copy, or the
     difference is recorded.
   - A marker Lefthook shim in `.git/hooks` does not run.
   - A plain `pnpm install` in a fresh clone leaves `core.hooksPath` unset
     and creates no `.vite-hooks/_`.
6. **Partial-staging integration (disposable clone of the final head):**
   after `mise run setup`, take one tracked TypeScript file and make three
   separate hunks: an unstaged hunk above, a staged hunk in the middle that
   carries a lint or format violation, and an unstaged hunk below. Stage
   only the middle hunk with `git apply --cached <patch>`. Record
   `git diff`, `git diff --cached`, and the working-tree checksum before the
   commit, then commit. Passes when:
   - the commit is rejected for the staged violation, and `vp staged` runs
     the check-only `vp check --no-error-on-unmatched-pattern` on the
     staged paths only;
   - the working-tree file is byte-identical (checksum) before and after
     the hook, and the index is unchanged after the rejection;
   - no backup stash is left behind (`git stash list` unchanged);
   - after unstaging the violation, a commit whose only violation is
     unstaged passes the staged step.
   Record every output. If the hook mutates any file, stop and report.
7. **Linked-worktree and custom-path integration:** repeat the failing and
   passing commits in a `git worktree add` worktree after `mise run setup`
   there. In a second fresh clone with a custom `core.hooksPath`,
   `mise run setup` leaves the value unchanged and prints the skip message;
   record `pnpm exec vp hooks status`.
8. **Evals (no model calls):** collection with
   `env AX_EVAL_RUNNER=codex AX_EVAL_MODEL=collection-only pnpm exec vitest --config vitest.evals.config.ts list`,
   with the collected names recorded, plus the runtime smoke in
   [compatibility](#015--v-api-reporter-and-runtime-compatibility). If
   `list` executes test bodies or spawns a runner, stop it and record a
   config-and-import-only load instead. Run no live model evals.
9. **Repository validators:** `pnpm lint-format` (whole tree, check-only),
   `pnpm charter:validate`, and `pnpm skills:validate` pass at the final
   head. `writing-skills` is run against the changed
   `rules/project-local.md`, `rules/ci-infra-and-cloudflare.md`,
   `AGENTS.md`, and `instructions/AGENTS.md` behavior.
10. **Native commits:** every commit passes a real full-suite hook run, never
    with `--no-verify`, including every later repair and merge commit under
    [Later commits in this worktree](#later-commits-in-this-worktree).
    `pnpm charter:validate` passes on each commit's staged set. Record each
    commit's hook output, the `.vite-hooks/_` digest comparison, and the
    `core.hooksPath` reading.
11. **Reformat purity** (the [Reformat rule](#reformat-rule) checks, run
    before commit 3 and before commit 4): commit 4 equals a fresh whole-tree
    `pnpm exec vp fmt` run on commit 3 and nothing else; it touches no
    behavior surface; its diff is whitespace, line breaks, punctuation, and
    import order only (if enabled); `pnpm test` passes on it. Record the
    measured `R`, commit 4's path list and `git diff --shortstat`, any
    difference from the Gate 0 forecast, and the
    [enforced cap count](#enforced-cap-count) recorded before each commit.
    Later commits that change the tree re-run the cap count and the
    `--list-different` purity check and record both.
12. **After authorized merge:** fast-forward the clean `main` worktree, run
    `mise run setup`, `pnpm ax sync`, and `pnpm ax validate`, then tell the
    user that every active worktree must merge `main` and run
    `mise run setup`.

## Delivery boundary and risk

One final GitLab MR on the work-profile route, with Nitro, targeting `main`.
It is the bottom of the stack and is created before the `tsx` MR.

Commits, in order. Each passes the full-suite hook and the charter gate on
its staged set:

| Commit | Files | Hook that runs |
| --- | --- | --- |
| 1. Vite+ and Vitest 5 dependencies | this plan; `package.json` (`vite-plus` 1.9.0, `vitest` 5.1.2, `vitest-evals` `V`, any contingency peer); `pnpm-lock.yaml`; `pnpm-workspace.yaml` (exclusions, `vitest@*` and `vite@*` overrides, `@napi-rs/wasm-runtime` decision); `tests/unit/toolchain-pins.test.ts`; `tests/unit/agent-workflow-charter.test.ts`; eval files only if `V` requires | existing Lefthook |
| 2. Lefthook to Vite+ hook cutover | `vite.config.ts` (new, interim Biome `staged` block); `.vite-hooks/pre-commit` (new); `lefthook.yml` (deleted); `mise.toml` (drop the line-4 pin; setup runs `pnpm exec vp config`; the `pre-commit` task runs `.vite-hooks/pre-commit`); `.gitignore`; `rules/project-local.md`; `scripts/charter-validator-contracts.ts`; `agent-workflow-charter.test.ts`; `agent-instructions.test.ts`; `skill-rule-eval-contract.test.ts`; `toolchain-pins.test.ts` | Vite+ hook through the cutover bootstrap and `git -c core.hooksPath=...` |
| 3. Biome to Oxlint/Oxfmt | `biome.json` (deleted); `package.json` (drop `@biomejs/biome`; scripts become `lint-format` and `lint-format:write`); `pnpm-lock.yaml`; `vite.config.ts` (`lint`, `fmt`, `staged` = `vp check --fix`); `AGENTS.md`; `instructions/AGENTS.md`; `rules/ci-infra-and-cloudflare.md`; `hooks/README.md`; `pi-enforcement.test.ts`; `charter-validator-evidence.test.ts`; `agent-workflow-lifecycle.test.ts`; `hook-registration-contract.test.ts`; `agent-workflow-charter.test.ts`; `agent-instructions.test.ts`; `skill-rule-eval-contract.test.ts`; `toolchain-pins.test.ts`; every behavior surface the [Reformat rule](#reformat-rule) formats with `vp fmt <path>` | Vite+ hook (override); `vp check --fix` formats the staged files with Oxfmt (a later repair commit made the staged step check-only) |
| 4. Oxfmt reformat (formatting only) | exactly the files the [Reformat rule](#reformat-rule) defines (forecast: `mode-lifecycle.test.ts`, `herdr-projects-load.test.ts`, `workflow.test.ts`, plus any hand-written non-surface file commit 3 did not re-stage) | Vite+ hook (override) |

File forecast (distinct paths across the MR):

- Fixed hand-written, 24: commit 1 adds 6, commit 2 adds 9 new paths
  (`vite.config.ts`, `.vite-hooks/pre-commit`, `lefthook.yml`, `mise.toml`,
  `.gitignore`, `rules/project-local.md`,
  `scripts/charter-validator-contracts.ts`, `agent-instructions.test.ts`,
  `skill-rule-eval-contract.test.ts`), and commit 3 adds 9 new paths
  (`biome.json`, `AGENTS.md`, `instructions/AGENTS.md`,
  `rules/ci-infra-and-cloudflare.md`, `hooks/README.md`,
  `pi-enforcement.test.ts`, `charter-validator-evidence.test.ts`,
  `agent-workflow-lifecycle.test.ts`, `hook-registration-contract.test.ts`).
- Conditional, 0 to 4: `vitest.evals.config.ts`,
  `evals/skills-rules/harness.ts`, `skills-rules.eval.ts`, and
  `runtime-setup.eval.ts`, only if `V`'s API requires them.
- Reformat-only, `R`: 3 by the orchestrator's 80-column measurement
  (`tests/integration/mode-lifecycle.test.ts`,
  `tests/unit/herdr-projects-load.test.ts`, `tests/unit/workflow.test.ts`).
  `package.json` and `mise.toml` also appeared, but both are hand-written,
  and TOML is excluded. Hand-written files that land in commit 4 add no
  distinct path. The post-commit-3 run replaces this forecast with the
  measured value.
- Forecast total: 27 to 31 distinct paths, under the 50-file cap with 19
  files of margin. The `24 + conditional eval files + R` formula is a
  forecast only. Extending `hook-entrypoint` to `mise.toml` adds no path:
  `mise.toml`, `scripts/charter-validator-contracts.ts`, and
  `tests/unit/agent-workflow-charter.test.ts` are already counted in commits
  1 and 2, and the partial-staging proof runs only in a disposable clone.

#### Enforced cap count

The 50-file cap is enforced against the real diff, not the formula. Before
each commit (1 to 4, and every later commit under
[Later commits in this worktree](#later-commits-in-this-worktree)), after
staging and before `git commit`, Execute counts
the distinct paths in the effective target-base diff with
`git diff --cached --name-only <merge-base of main and HEAD>`. That count
covers every path committed since the merge base, every pending staged
change, deletions, and any behavior surface or other file re-staged in
commit 3 outside the fixed list. Record the count with each commit. If it
exceeds 50, do not commit; stop and return to Plan with the measurements.
Commits already made stay local and unpublished. The cap is not waivable.

Line forecast:

| Source | Lines |
| --- | --- |
| Commit 1 hand-written (manifest, about 60 to 80 exact exclusion lines, overrides, tests) | ~150 |
| Commit 2 hand-written (hook, config, rule, validator mapping, tests) | ~300 |
| Commit 3 hand-written (`vite.config.ts` lint/fmt, scripts, docs, tests) | ~200 |
| Conditional eval edits | up to ~40 |
| `pnpm-lock.yaml`: Vite+ and its bindings added, Vitest 4 set replaced, upstream Vite 8 removed, `vitest-evals` moved, Biome and its platform CLIs removed | ~900 to 1,700 |
| Commit 4 reformat (about 3 test files, line wraps from 100 to 80 columns) | small; measured on the post-commit-3 tree |

That is about 650 to 690 hand-written lines and 1,550 to 2,400 lines before
the reformat. These sizes are over the targets, which the user accepted.

Why one MR and not more: the user chose to fold Biome removal in and reduce
the MR count. The hook cutover needs the `vp` binary from commit 1. The
Biome replacement needs the `vite.config.ts` and hook from commit 2. The
reformat must follow the formatter change. Shipping any of these alone would
leave `vite-plus` unused, or leave the tree inconsistent with its formatter,
for one MR. An eval-only MR on upstream Vite 8 would resolve a graph that the
Vite+ overrides replace one MR later. The seams remain as separate commits.
Only the 50-file cap could force a split, and exceeding it returns to Plan.

Risks:

- Pre-migration worktrees lose their hook after the shared `core.hooksPath`
  switch (accepted; documented and reported after merge).
- Lint coverage drops where Biome rules have no Oxlint equivalent (accepted;
  recorded as a real list).
- The staged hook is check-only (`vp check --no-error-on-unmatched-pattern`),
  so it never rewrites staged or unstaged content; contributors run `pnpm run lint-format:write` to fix.
  Commit 3 shipped `vp check --fix` and its hook formatted re-staged files;
  those changes belong to the hand-written commit, not commit 4.
- Oxfmt could reformat file types Biome never formatted, such as Markdown
  prose, YAML, and TOML. The `ignorePatterns` exclusion and the Gate 0
  list proof contain this risk; a failed exclusion stops at Gate 0.
- Reformat churn above the cap stops the work and returns to Plan with the
  measurements (Gate 0 before any commit, or the post-commit-3 recheck
  before commit 4).
- Vite fork and Vitest 5 peer interactions (identity stop rule).
- `vitest-evals` API or reporter changes (compatibility review and runtime
  smoke).
- Release-age exclusion creep (exact names from the resolution only).
- A later repair or merge commit in this worktree could run without a hook
  because `core.hooksPath` stays unset here (contained by the per-command
  override contract and the dispatcher digest check).
- Fail-fast hook semantics differ from Lefthook's run-all (accepted).

Rollback: revert through a normal MR. Then `git config --unset
core.hooksPath` and `mise run setup` restore Lefthook and Biome from the
reverted `main`.

Unverified by the author (no shell or web; Execute confirms from the Vite+
`commit-hooks.md`, `migrate.md`, config, and `vitest-v5.md` docs, the
resolved `vite-plus@1.9.0` declarations, and the `vitest-evals` release
notes). The Oxfmt key names, defaults (`printWidth` 100, `sortPackageJson`
true, `sortImports` disabled, `embeddedLanguageFormatting` auto), and
`ignorePatterns` semantics are confirmed from the Oxfmt 0.81.0 schema. The
override forms (`vitest@*` plain version, `vite@*` core alias) are settled
from the Vite+ pnpm documentation. The Vite+ side is otherwise not
confirmed:

- the dispatcher's hooks path, its ignore file, whether it runs hooks with
  errexit, and whether it holds absolute paths;
- the custom `core.hooksPath` skip message;
- the exact core version that `vite-plus@1.9.0` depends on;
- that the Vite+ `fmt` block accepts the Oxfmt keys and that
  `vite-plus@1.9.0` bundles Oxfmt 0.81.0; the `lint` key names; whether
  `vp fmt` honors `.gitignore`; the `vp fmt` list flag; and whether
  `vp check` type-checks by default;
- how `vp check` treats unsupported or ignored staged files;
- that `vp staged` with check-only `vp check` leaves a partially staged
  file untouched (layer 6 proves it);
- the current `V` and its peers;
- install scripts;
- whether `vitest list` stays collection-only;
- the exact reformat list and `R` on the post-commit-3 tree.

## Open questions

None.
