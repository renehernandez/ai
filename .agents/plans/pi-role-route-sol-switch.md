# Switch four Pi role routes and derive model prose from roles.json

## Objective

The user set four managed Pi role routes, with their effort levels fixed:

| Role | Now | After |
| --- | --- | --- |
| `implementer` | `opus:medium` | `sol:medium` |
| `author-default` | `opus:medium` | `sol:medium` |
| `side` | `opus:medium` | `sol:medium` |
| `review-correctness` | `sonnet:high` | `opus:medium` |

`review-architecture` stays `sol:medium` with the label
`Sol · Architecture Review`. Every other role keeps its route and label.

The documentation stops restating which model each role uses and points to
[`hooks/pi/routes/roles.json`](../../hooks/pi/routes/roles.json) instead. Tests
read the shipped table where that stays simple, so a later route change edits
`roles.json` and one pin test.

## Accepted scope

This is one atomic plan and its implementation in one final change request.
The orchestrator resolves the provider from the selected profile and the live
`origin`: GitLab with Nitro on the work profile, GitHub with no required hosted
CI or reviewer on the personal profile. Merge, the post-merge live `ax sync`,
and cleanup each need separate user authority.

Out of scope:

- The family maps `hooks/pi/routes/personal.json` and `work.json`. Both already
  map `sol` to `openai-codex/gpt-6.2-sol` and `opus` to the profile's Claude
  route.
- `ax.config.json`, including the plain-Pi `defaultModel`, `piClaudeBridge`,
  and `piModels` context-window leaves. The set of GPT route models does not
  change.
- `hooks/pi/web-search.json`.
- Launcher, policy, enforcement, runner, and template code. Role names, lens
  assignment, and the `focused-v3` roster marker.
- Historical `.agents/plans/` files.
- Prose that describes behavior `roles.json` cannot express: provider and
  billing behavior per profile, bridge settings, context-window overrides, and
  the "ask Fable" example of mapping a model name through a route label.

## Behavior

### Route table

All of the behavior change is in `hooks/pi/routes/roles.json`:

| Role | `routes` | `label` |
| --- | --- | --- |
| `implementer` | `["sol:medium"]` | `Sol · Implement` |
| `author-default` | `["sol:medium"]` | `Sol · Default Author` |
| `side` | `["sol:medium"]` | `Sol · Side` |
| `review-correctness` | `["opus:medium"]` | `Opus · Correctness Review` |

The implementer label drops its version. Every other non-orchestrator label is
`<Family> · <purpose>`, and the new pin test enforces that form (see
[Tests](#tests)). `Opus 5.5 · Implement` was the only exception.

Resolved routes:

| Role | personal | work |
| --- | --- | --- |
| implementer, default author, side | `openai-codex/gpt-6.2-sol:medium` | same |
| correctness reviewer | `claude-bridge/claude-opus-5-5:medium` | `fs-gateway/global.anthropic.claude-opus-5-5:medium` |

### Reviewer families

After the change the five reviewers run on:

| Lens owner | Family |
| --- | --- |
| correctness | Opus |
| quality | Terra |
| architecture | Sol |
| simplification | Terra |
| contract | Sonnet |

That is three OpenAI sessions (Sol, Terra ×2) and two Anthropic sessions (Opus,
Sonnet). Before the change: Sonnet ×2, Terra ×2, Sol. "Five fresh reviewer
sessions on two model families" stays true, and that sentence does not change.

Independence shifts. Sol now writes plans (`author-default`) and code
(`implementer`), and the Sol architecture reviewer reviews them. Before, the
author and implementer were Opus and no reviewer ran on Opus. Now correctness
runs on Opus, a family that no longer authors or implements by default. The user
chose these routes. The plan records the Sol overlap as an accepted risk and
does not change the roster for it.

### Codex route feasibility for Sol write and side roles

Checked against the source. No code change is needed:

- Launcher (`hooks/pi/launch.ts`) compares the argv tuple with the installed
  `routes.json` and does not depend on the provider. `providerPackage` in
  `hooks/pi/provider-route.ts` loads `pi-claude-bridge` only for
  `claude-bridge`. MCP loading (`usesMcp`) and web search and copy-message for
  side depend on the role, not the provider. `grep` finds no other provider
  literal in `hooks/pi/*.ts`, `scripts/`, or the runner scripts.
- Environment: `launchEnvironment` strips alternate-billing Anthropic variables
  only for `claude-bridge`. An `openai-codex` launch is unaffected.
- Runtime identity (`runtimeDenial` in `policy.ts`) compares provider, model,
  and thinking with the contract for every role. Four roles already pass it on
  `openai-codex`: `review-quality`, `review-architecture`,
  `review-simplification`, and `consult-primary`.
- Tools (`allowedTools`) depend on the role only. The implementer keeps shell,
  edit, write, and MCP, and the one-command, force-push, deletion, and
  herdr-core policies. Authors keep read, search, MCP, and plan-only writes
  without a shell. Side keeps `read,grep,find,ls,web_search`. The brief calls
  side write-capable, but it is read-only and stays read-only.
- MCP on Codex already works: `consult-primary` runs MCP on
  `openai-codex/gpt-6.2-astra`.
- Prompt injection (`enforcement.ts`) uses structured system-prompt sections,
  which Codex reviewers already receive.
- Claude bridge settings (`piClaudeBridge`, alternate-billing removal) now
  apply only to the remaining Claude routes: the orchestrator, the deep author,
  the secondary consult, and the correctness and contract reviewers. The bridge
  statements in docs stay true for them. The side role's "through the Claude
  bridge" prose was already wrong for work and goes away.
- Context window: the managed Sol override (840,000 tokens) and its compaction
  description in `docs/ax.md` (about lines 196-208) already describe Sol. They
  now also cover the implementer, the default author, and side, so that text
  does not change. Those roles drop from a 1M Claude context to 840K, so long
  implementations may compact sooner.
- Work machines: the three switched roles, including plain-Pi `/side`, now need
  the operator's `openai-codex` authentication. That authentication already
  exists where the Terra and Sol reviewers and the Astra consult run.

The code cannot prove Sol's compliance with the role prompts: one valid
`AX_PLAN` or `AX_REPORT` envelope, native-hook commits with one command per
call, and `path:line` citations in side answers. The named trial launch below
covers that.

### Prose derived from roles.json

Remove model and effort statements that `roles.json` already holds, and point
to it once. Keep the fixed-route rule, the no-model-selection rule, and the
orchestrator launch entrypoints. Reflow a line only when the formatter requires
it.

`skills/herdr-orchestration/references/workflow.md` is the contract that
`launch.ts` injects through `AX_PI_WORKFLOW_FILE`. No separate injected source
exists.

- About line 65: "The Orchestrator runs on Sonnet 5.5 at medium thinking,
  started by …" becomes "The orchestrator runs on its single route in that
  table, started by …". The rest of the sentence stays, because
  `workflow.test.ts` asserts the entrypoint wording.
- About line 93: "`author-default` writes by default. `author-deep` writes when
  …". Drop both model parentheticals.
- About lines 133-135: "Every managed route uses exact model identity. On
  personal, Claude routes use the pinned subscription bridge with alternate
  billing redirects, paid long-context fallback, and AskClaude delegation
  disabled. On work, Claude routes use the Fullscript Bedrock gateway. OpenAI
  routes use `openai-codex` in both profiles." The sentences after these stay.
- About line 147: "new implementer session with that brief". Drop "Opus".
- About lines 397-400: "… so a model swap only edits the route table:
  `consult-primary` and `consult-secondary`." Drop both model parentheticals
  and "Both run at medium thinking."

`skills/herdr-orchestration/SKILL.md`, about line 46: "a fresh
`author-default` writes it, or `author-deep` when …". Drop "(Opus)" and
"(Fable)".

`docs/ax.md`:

- About lines 369-370: replace "Both profiles default plan authorship and
  implementation to Opus 5.5. Five focused reviewer sessions use the models and
  effort set in that role table." with "That role table sets each role's model
  and effort: the orchestrator, both plan authors, the implementer, the five
  focused reviewers, both consult planners, and side." The provider sentences
  after it stay.
- About line 380: "Both open the orchestrator on its single route."
- About line 384: "fresh implementer". Drop "Opus".
- About lines 408-410: "`consult-primary` and `consult-secondary`". Drop the
  "shown as" labels and model parentheticals. Keep the "ask Fable" example.
- About lines 416-417: "`author-default` by default, or `author-deep` when …".
  Drop the bold labels.
- About line 429: "Claude-model roles on personal also load the pinned bridge".
  Drop "(Opus, Sonnet, and Fable)".
- About lines 505-506: "The side session runs the `side` route from the role
  table in the same folder." Drop the label and "Opus 5.5 at medium thinking
  through the Claude bridge".

## Tests

Pin the user's route decision once. Derive every other launch tuple and model
literal from the shipped table through `parseRoute` and `resolvePiRoutes`.
Leave synthetic fixtures alone.

### `tests/unit/pi-routes.test.ts`

- Replace the side test (about lines 134-143), the reviewer literal block
  inside the reviewer test (about lines 183-215), and the author test (about
  lines 240-256) with one pin test, "roles.json assigns each role one family
  route and labels name that family". It does two things:
  - It reads `hooks/pi/routes/roles.json` and deep-equals each role's `routes`
    against the full twelve-role `family:effort` table. This is the single
    hard-coded copy of the decision.
  - For every role except `orchestrator`, it asserts that the label text before
    ` · ` equals the capitalized family from that role's route.
- Keep the bridge-setting assertions in the reviewer test. Retitle it to drop
  the reviewer family list.
- The bridge launch at about line 218: replace the `implementer` tuple with
  the first role whose route starts with `claude-bridge/`, parsed with
  `parseRoute`. It still proves that the bridge argument and `--no-extensions`
  load.
- Consult test (about lines 261-273): keep the `planner-astra` and
  `planner-fable` absence assertions. Replace the hard-coded Astra and Fable
  label and route deep-equals: for both profiles, assert that
  `consult-primary` and `consult-secondary` exist with exactly one route that
  `parseRoute` accepts. The pin test owns their family, effort, and label.
  Retitle it to "primary and secondary consult planners have purpose names and
  one fixed route".
- Orchestrator test (about lines 276-282): replace the deep-equal of the
  shipped Sonnet tuple with `first[0] === "orchestrator"`, label
  `Orchestrator`, and a nonempty `routes` list. The template, bare-space, and
  `--model=gpt-6-astra` override assertions already build from
  `first[1].routes` and stay.
- Leave the work-mapping and label-parity tests. They already derive from the
  table or test other behavior.

### `tests/unit/pi-enforcement.test.ts`

Add one module-level helper next to `table`, reusing the copy-message test's
`argvFor` form: `routeArgv(role)` returns
`[role, provider, model, thinking]` from `parseRoute((table[role] ??
table.orchestrator).routes[0])`. Define it before `baseArgs`. Use it in place
of shipped-table literals:

- `baseArgs` (about lines 46-51) becomes `routeArgv("review-architecture")`.
  In the fixed-route test (about lines 60-120):
  - The accepted matching flags become `--model`,
    `` `${baseArgs[1]}/${baseArgs[2]}` ``, `--thinking`, `baseArgs[3]`.
  - The wrong-thinking rejection becomes
    `[...baseArgs.slice(0, 3), baseArgs[3] === "high" ? "medium" : "high"]`.
  - The rejected override tails, the unknown-role case, the RPC refusal, and
    the synthetic `terra:medium` table stay. That table is a fixed synthetic
    tuple, not shipped policy.

- The implementer launch at about line 80, and the implementer tuples at about
  lines 1199, 1254, and 1602.
- The fixed-route loop (about lines 307-314) iterates role names. The reviewer
  loop (about lines 351-357) iterates the five `review-*` names. Keep its
  bridge assertion keyed on `provider === "claude-bridge"`. Retitle it "each
  focused reviewer is read-only without MCP and only Claude reviewers load the
  Claude bridge".
- The author loop (about lines 398-404) uses `routeArgv` for both authors and
  asserts that the bridge argument is present exactly when the provider is
  `claude-bridge`.
- The MCP loop (about lines 1197-1201) and the `review-correctness` MCP refusal
  (about lines 1214-1222) use `routeArgv`.
- `sideArgs` becomes `routeArgv("side")`. In the side launch test (about lines
  1563-1599):
  - Assert `args.includes(bridgePackage)` equals
    `providerPackage(sideArgs[1]) !== undefined`.
  - Change the provider-override tail to `["--provider", "anthropic"]`, which
    is never side's provider.
  - Change the wrong-thinking rejection to
    `[...sideArgs.slice(0, 3), sideArgs[3] === "high" ? "medium" : "high"]`.
  - Retitle the test to drop "loads the bridge".

The synthetic `review-astra`, `orchestratorRoutes`, `choose`,
`driveSideAdapter`, and `roleModels` fixtures stay, along with the malformed
tuple at about line 329.

### `tests/unit/pi-side.test.ts`

About lines 96-100 and 142: derive the expected `openSide` argv and
`launched.contract.model` from `parseRoute(resolvePiRoutes("personal").side.routes[0])`.
`hooksDirectory()` already writes the shipped personal table.

### `tests/unit/workflow.test.ts`

- About lines 926-940: for `implementer`, `review-correctness`,
  `review-architecture`, and `consult-primary`, assert that the runner's
  recorded model equals `parseRoute(resolvePiRoutes(profile)[role].routes[0]).model`.
  Import `parseRoute` if the file lacks it. The test keeps its purpose: `init`
  reads the selected profile's installed table.
- About lines 5540-5543: `sideRoute` becomes `resolvePiRoutes("personal").side`,
  so the fixture is the shipped person-started role.

### `tests/unit/skill-rule-eval-contract.test.ts`

- Consult test (about lines 541-575): replace the docs label regex (about line
  557) with a match for `` `consult-primary` `` and `` `consult-secondary` ``
  in the docs. Remove the Fable-version extraction and its two `includes`
  assertions (about lines 560-574). Add one negative assertion over the
  contract, the skill, and the docs:
  `/\b(?:Opus|Sonnet|Fable|Sol|Terra|Astra|GPT)[ -]\d|\*\*(?:Opus|Sonnet|Fable|Sol|Terra|Astra) · /`.
  This is the `writing-skills` RED/GREEN evidence that the prose derives from
  `roles.json`. Retitle the test to add "and docs name no routed model".
- Author test (about line 603): the docs regex becomes
  `` /`author-default` by default, or\s+`author-deep`/ ``.

### `tests/integration/ax-cli.test.ts`

About lines 415-421: implementer is now `openai-codex` in both fixture maps,
so the per-profile assertion would lose its teeth, and naming any shipped role
and tuple would pin shipped policy. Keep the per-profile selection assertion,
but derive its expectation from the fixture itself:

- After writing the fixture (about lines 339-350), parse the copied
  `roles.json` and keep the parsed `maps`.
- Select the first role whose `family:effort` route maps, in the personal
  map, to a `claude-bridge/` model. The `replaceAll` in the fixture makes that
  role's personal and work routes differ. Assert that such a role exists.
- Expected route per profile: `` `${maps[profile][family]}:${effort}` ``.
  Compute it with string splitting, not `resolvePiRoutes`, so the expectation
  stays independent of the sync code under test.
- Assert the installed `routes.json` entry for that role equals the expected
  route, and that the personal and work expectations differ.

The `ax-consult-secondary.md` template match (about lines 427-432) checks only
the provider prefix and stays.

### Leave as is

`runtime-sync-safety.test.ts`, `skill-rule-eval-runtime.test.ts`,
`toolchain-pins.test.ts`, and `herdr-contract.test.ts` use synthetic maps or
already derive from the table. Other synthetic literals in the files above
also stay. If a "leave" literal fails after the route change, it depends on the
table. Derive it the same way and record the reason in the implementer report.

## Reuse and deviation

- `roles.json` owns role-to-family assignment, and the profile maps resolve
  families. `docs/ax.md` already documents editing `roles.json` as the way to
  move a role.
- `workflow.md` stays the normative injected contract. `docs/ax.md`
  summarizes it.
- Derivation reuses `parseRoute`, `resolvePiRoutes`, `providerPackage`, and the
  existing `argvFor` pattern in `pi-enforcement.test.ts`. The plan adds no new
  module, helper file, or generator.
- Precedent: [gpt-6-2-sol-astra-routes](gpt-6-2-sol-astra-routes.md) for test
  classification and drift search, and
  [pi-1-7-five-reviewer-roster](pi-1-7-five-reviewer-roster.md) for roster
  relabeling.
- Rejected: Codex-specific launcher branches, because none is needed. Also
  rejected: generating doc text from `roles.json`, which would be a new
  mechanism.

## Acceptance and proof

Run one command per tool call. Use `pnpm exec` with the same arguments when
policy requires it.

1. RED: edit the tests above first. Each focused file must fail against the
   current `roles.json` and prose:
   - `node --import tsx --test tests/unit/pi-routes.test.ts`, which fails on
     the pin and the implementer label rule.
   - `node --import tsx --test tests/unit/skill-rule-eval-contract.test.ts`,
     which fails on the negative model-name assertion and the author regex.
   The derived-only files (`pi-enforcement`, `pi-side`, `workflow`,
   `ax-cli`) and the rewritten consult and orchestrator tests pass both before
   and after, which shows that they no longer
   duplicate the table. Run each of them once before the route edit:
   - `node --import tsx --test tests/unit/pi-enforcement.test.ts`
   - `node --import tsx --test tests/unit/pi-side.test.ts`
   - `node --import tsx --test tests/unit/workflow.test.ts`
   - `node --import tsx --test tests/integration/ax-cli.test.ts`
2. GREEN: edit `roles.json`, `workflow.md`, `SKILL.md`, and `docs/ax.md`. All
   six focused files pass. The `pi-enforcement` launch tests are the pre-merge
   proof that the implementer, both authors, and side launch on an
   `openai-codex` route with the right tools, MCP, and web-search packages, and
   without the bridge.
3. Run `writing-skills` on the changed `workflow.md` and `SKILL.md`. Steps 1-2
   are its RED/GREEN evidence. Confirm three things: neither file names a
   routed model for any role, the bridge sentence covers only Claude routes,
   and no authority, tool, or gate wording changed. The `docs/ax.md` edits
   only delete or shorten sentences. The contract review lens covers them
   rather than a separate `doc-smith` pass.
4. Drift search outside `.agents/plans/`:
   `Opus · Side|Opus · Default Author|Opus 5\.5 · Implement|Sonnet · Correctness Review|Opus implementer|Sonnet 5\.5 at medium|\((Opus|Fable)( 5\.\d)?\)`.
   It must return no matches. The report lists the search and its result.
5. Commit through native pre-commit hooks without bypass. The hooks run lint,
   format, typecheck, and the full suite. Local Review uses that evidence.
6. Isolated runtime check before merge, with the live runtime unchanged. Set
   `HOME` and `--runtime-root` to a temporary folder, then run
   `pnpm ax sync --profile personal` from the feature worktree. The installed
   `routes.json` must show the implementer, `author-default`, and side on
   `openai-codex/gpt-6.2-sol:medium`, `review-correctness` on
   `claude-bridge/claude-opus-5-5:medium`, and `review-architecture` on
   `openai-codex/gpt-6.2-sol:medium`. Run `pnpm ax validate` with the same
   isolation. Repeat with `--profile work`, where the correctness reviewer must
   show `fs-gateway/global.anthropic.claude-opus-5-5:medium`. Never run live
   `ax sync` from the feature worktree.

### Named trial launch (post-merge)

A live Sol launch needs the operator's real `openai-codex` credentials and the
installed live route table. The pre-merge runtime has to stay unchanged, so
the trial runs only after an authorized merge. In the clean `main` worktree,
fast-forward, then run live `pnpm ax sync` and `pnpm ax validate`. Then run
these three trials:

- **Side trial**: from a managed Pi session, run
  `/side where is the side route defined?`. The tab runs the Sol route. It
  answers with `path:line` citations and refuses an edit or a shell request.
- **Author and implementer trial**: the next orchestrated workflow, started
  with a fresh `init` because older states keep their route snapshot. Its
  author launches on `openai-codex/gpt-6.2-sol:medium` and returns one valid
  `AX_PLAN` envelope. Its implementer runs on the same route, commits through
  native hooks with one command per call, and returns one valid `AX_REPORT`
  envelope that `tick` accepts. `status` shows each route.
- **Reviewer trial**: the first review round shows `review-correctness` on
  Opus at medium and `review-architecture` on Sol at medium.

If a trial fails because of the model or provider, the workflow stops as policy
requires, with no fallback. Report the failure, then roll back through a normal
revert change request followed by live sync from `main`.

## Delivery boundary and risk

This is one coherent outcome. The route table, the prose that stops
restating it, and the tests that derive from it have to change together.
Forecast: 11 files (`roles.json`, `workflow.md`, `SKILL.md`, `docs/ax.md`,
six test files, and this plan) and under 400 changed lines. That is well inside
the 15-file / 1,500-line target.

Risks:

- Sol's compliance with envelopes and hook discipline in write roles stays
  unproven until the post-merge trial.
- Sol authors, implements, and reviews architecture, which reduces model
  independence for that lens. The user accepted this.
- The switched roles drop from a 1M to an 840K context, so long sessions may
  compact sooner.
- Work machines need `openai-codex` authentication for the switched roles,
  including plain-Pi `/side`.
- Quota or availability failures on `gpt-6.2-sol` now stop more of the
  workflow. The policy stops instead of falling back.
- Workflows in flight at live sync keep their old route snapshot until a new
  `init`. This is existing documented behavior.
- After the docs no longer name models, a reader has to open `roles.json` to
  see a role's model. The user chose that trade.

Rollback: revert through a normal change request, then rerun live sync from
`main`.
