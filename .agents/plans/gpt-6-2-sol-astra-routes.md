# GPT-6.2 Sol and Astra routes

## Objective

The user asked: "Let's update the GPT list of models to use GPT 6.2 for Astra
and Sol." Every managed Pi route that uses the Sol family moves from
`openai-codex/gpt-6.1-sol` to `openai-codex/gpt-6.2-sol`. Every route that uses
the Astra family moves from `openai-codex/gpt-6-astra` to
`openai-codex/gpt-6.2-astra`. Terra (`openai-codex/gpt-6.1-terra`) and all
Anthropic routes stay as they are.

## Accepted scope

This is one atomic plan and its implementation in one final MR on the work
profile's GitLab `origin`, targeting `main`. Nitro is the required hosted
reviewer and hosted CI is not required. Merge, the post-merge live `ax sync`,
and cleanup each need separate user authority.

Model evidence: `pi --list-models gpt-6` lists `openai-codex/gpt-6.2-sol`
(500K context) and `openai-codex/gpt-6.2-astra` (272K context), and both
support thinking.

Out of scope: Terra, Opus, Sonnet, Fable, role names, route labels, lens
assignment, the reviewer roster marker, historical `.agents/plans/` files, and
test fixtures that do not depend on the shipped route table.

## Behavior

Route families. Both profile maps change only the `sol` and `astra` values:

| File | Key | From | To |
| --- | --- | --- | --- |
| `hooks/pi/routes/personal.json` | `sol` | `openai-codex/gpt-6.1-sol` | `openai-codex/gpt-6.2-sol` |
| `hooks/pi/routes/personal.json` | `astra` | `openai-codex/gpt-6-astra` | `openai-codex/gpt-6.2-astra` |
| `hooks/pi/routes/work.json` | `sol` | `openai-codex/gpt-6.1-sol` | `openai-codex/gpt-6.2-sol` |
| `hooks/pi/routes/work.json` | `astra` | `openai-codex/gpt-6-astra` | `openai-codex/gpt-6.2-astra` |

`hooks/pi/routes/roles.json` refers only to family aliases, so it does not
change. This upgrades `review-correctness` and `review-architecture` (Sol) and
`consult-primary` (Astra) in both profiles, with medium thinking as before.
Labels such as "Sol · Correctness Review" and "Astra · Primary Consult" name the
family and stay the same.

Web search. `hooks/pi/web-search.json` changes `"model": "gpt-6.1-sol"` to
`"model": "gpt-6.2-sol"`, and `provider` stays `openai-codex`. Decision: the
web-search backend follows Sol. `docs/ax.md` calls it the Sol backend, and the
user asked for Sol to use 6.2. Keeping 6.1 here would leave one stale Sol pin.

Prose. These sentences name the new versions:

- `docs/ax.md`, reviewer roster paragraph (about lines 332-334): "GPT-6.2 Sol
  for correctness … GPT-6.2 Sol for architecture, GPT-6.1 Terra for
  simplification".
- `docs/ax.md`, consult paragraph (about line 370): "(GPT-6.2 Astra)".
- `docs/ax.md`, web-search paragraph (about line 452):
  "`openai-codex/gpt-6.2-sol`".
- `skills/herdr-orchestration/references/workflow.md` (about lines 72-73):
  "GPT-6.2 Sol for correctness … GPT-6.2 Sol for architecture, GPT-6.1 Terra
  for simplification". Line 380: "`consult-primary` (GPT-6.2 Astra)".

Every other sentence stays as it is. Reflow a changed line only when the
formatter requires it.

Runtime. New sessions use the new routes only after the post-merge live
`pnpm ax sync` from the clean `main` worktree. Existing sessions keep their
launch configuration. A saved workflow whose route snapshot predates the change
must be reinitialized, as `docs/ax.md` already says. No runner, launcher,
policy, or roster-marker code changes.

## Test classification

Update a test literal only when the assertion goes through the shipped route
table, web-search config, or workflow contract text. A literal in a synthetic
fixture that never resolves the shipped table stays as it is.

Update these, because they assert shipped routes or text:

- `tests/unit/pi-enforcement.test.ts`
  - `baseArgs` (line 45). `launch` validates it against
    `resolvePiRoutes("personal")`. Lines 60 and 102 also use it.
  - The fixed-route loop, lines 222 and 224 (`review-correctness`,
    `review-architecture`).
  - The reviewer loop, lines 264 and 266.
  - Every `consult-primary` launch tuple: line 354, line 1079, and line 1483.
  - The `review-correctness` MCP-refusal launch at line 1098. It runs through
    `launch`, and the wrong model would fail for the wrong reason.
  - Line 60, `--model openai-codex/gpt-6.1-sol` passed with `baseArgs`. It must
    match the fixed route.
- `tests/unit/pi-routes.test.ts`
  - Web-search assertion at line 141, changed to `gpt-6.2-sol`.
  - Reviewer route table at lines 183 and 193, changed to
    `openai-codex/gpt-6.2-sol:medium`.
  - `consult-primary` at line 257, changed to
    `openai-codex/gpt-6.2-astra:medium`. Make this assertion loop over both
    `personal` and `work` tables, following the plan-author test's precedent,
    so `work.json` has direct coverage.
- `tests/unit/skill-rule-eval-contract.test.ts`
  - `assertFiveReviewerContract` (line 247): the roster regex reads
    `GPT-6\.2 Sol for correctness … GPT-6\.2 Sol for architecture, GPT-6\.1
    Terra for simplification`. The brief's discovery missed this file. It is
    the RED/GREEN evidence for the workflow-reference change.

Leave these, because they are fixtures independent of the route table:

- `tests/unit/pi-enforcement.test.ts`
  - The `contract` fixture (line 51, role `review-astra`, `gpt-6-astra`). It is
    parsed directly to test runtime drift.
  - Override tails that must be rejected whatever the model (lines 82, 170,
    171, 175, 230).
  - The synthetic `orchestratorRoutes` table and its `choose`/`runtimeDenial`
    cases (lines 121, 140-146, 199, 211, 239). They test multi-route selection
    on a table the test builds itself.
  - Retired `planner-astra`/`planner-fable` refusal (line 412).
  - The implementer contract fixture (line 920), parsed directly.
- `tests/unit/pi-routes.test.ts` line 285: a `--model=gpt-6-astra` override
  that must be rejected.
- `tests/unit/pi-side.test.ts` line 123: a question string that must round-trip
  unchanged.
- `tests/unit/pi-wake.test.ts` lines 164 and 185: a synthetic contract and
  session model.
- `tests/unit/json-config-sync.test.ts` line 101: a synthetic managed-config
  value. Lines 232 and 236: deliberate stale-template drift coverage for a
  retired `ax-orchestrator-gpt-6-astra.md`.
- `tests/unit/hook-registration-contract.test.ts` line 35: the same retired
  template path, kept as rejected-target coverage.
- `tests/integration/ax-cli.test.ts` lines 336 and 413: a synthetic
  `defaultModel` managed-path value.

If a "leave" literal fails after the route change, it actually depends on the
table. Move it to "update" and record the reason in the implementer report.

## Reuse and deviation

- The profile route maps own the family-to-model mapping. Editing the `sol`
  and `astra` values is the documented upgrade path ("Editing a family mapping
  upgrades every role that uses it").
- `hooks/pi/web-search.json` owns the search backend, and `docs/ax.md`
  documents editing it as the switch.
- `skills/herdr-orchestration/references/workflow.md` remains the normative
  contract, and `docs/ax.md` summarizes it.
- No new mechanism. Rejected: renaming route labels or roles (no behavior
  gain, and it churns worker names), and rewriting synthetic test fixtures to
  pass a grep (it hides deliberate legacy coverage).

## Acceptance and proof

1. RED: update the `skill-rule-eval-contract` roster regex and the
   `pi-routes`/`pi-enforcement` expectations first. Run the focused tests,
   which must fail against the old routes and text.
   - `pnpm exec node --test tests/unit/pi-routes.test.ts`
   - `pnpm exec node --test tests/unit/pi-enforcement.test.ts`
   - `pnpm exec node --test tests/unit/skill-rule-eval-contract.test.ts`

   Use the project's documented unit-test runner form if it differs.
2. GREEN: edit the two route maps, `web-search.json`, `docs/ax.md`, and
   `workflow.md`. The same focused tests pass.
3. `writing-skills` pass on the changed `workflow.md` reference. Steps 1-2 are
   its RED/GREEN evidence. Confirm the reference still states the five-reviewer
   roster, still gives each lens one owner, and changes only the version names.
4. Drift search: run a repository search for `gpt-6\.1-sol|gpt-6-astra|GPT-6\.1
   Sol|GPT-6 Astra` outside `.agents/plans/`. Only the "leave" fixtures listed
   above may match. The report lists the search and every remaining match.
5. Commit through native pre-commit hooks without bypass. The hooks run the
   full lint, format, typecheck, and test suite. Local Review uses that
   evidence and does not rerun it.
6. Isolated runtime check (optional, read-only for the live runtime): under an
   isolated HOME and `--runtime-root`, run `pnpm ax sync --profile work` from
   the feature worktree. The installed `~/.agents/hooks/pi/routes.json` should
   show `review-correctness` and `review-architecture` on
   `openai-codex/gpt-6.2-sol:medium` and `consult-primary` on
   `openai-codex/gpt-6.2-astra:medium`. Never run live `ax sync` from the
   feature worktree.

Post-merge (only with merge authority): fast-forward the clean `main` worktree,
then run live `pnpm ax sync` and `pnpm ax validate` from it.

## Delivery boundary and risk

This is one coherent outcome: the route maps, web-search pin, normative
workflow text, docs, and tests must change together. Otherwise the shipped
routes and their contract tests disagree. Forecast: 9 files, counting this
plan, and well under 150 changed lines. That is inside the 15-file / 1,500-line
repository target.

Risks:

- Model availability or quota on `gpt-6.2-sol`/`gpt-6.2-astra` for this
  account. The listing proves registration, not a live call. A failure after
  sync stops the workflow per policy, with no fallback.
- Astra's context drops to 272K. This matters only for long consult briefs,
  which the runner keeps as snapshot paths.
- Workflows in flight at live sync keep their old route snapshot and need
  reinitialization (existing documented behavior).

Rollback: revert through a normal MR, then rerun live sync from `main`.
