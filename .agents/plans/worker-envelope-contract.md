# One envelope contract for every managed worker role

## Objective

Make the review (`AX_REVIEW`), plan author (`AX_PLAN`), consult
(`AX_CONSULT`), and implementer or repair report (`AX_REPORT`) envelopes
follow one aligned contract. For each one, the assignment prompt, the runner
parser, the stored-state validator, and `references/workflow.md` must
describe the same shape. If a worker leaves out a list key whose contract
already allows an empty list, the runner stops degrading it. Wrong reports
still fail closed, and the error names the envelope, the key or lens, and the
check that failed.

## Settled decisions

These come from the user and are not open for discussion here:

1. Use option (c): the runner tolerates harmless omissions, each prompt
   states the rule in words and gives a worked example, and each runner error
   names the check that failed.
2. Apply this to all four worker envelopes, not only to reviews.
3. Wrong reports still fail closed.
4. Prompt alignment (this revision, user: "go with your rec"): no
   prompt-shape generator. Each prompt keeps one hand-written worked
   example. A test runs every prompt's example through its real parser and
   checks its keys against the shared contract metadata, so a drifting
   example fails.

Evidence: all four recorded `Invalid outcome for <lens>` degradations had the
same cause. A Sonnet 5.5 `passed` outcome had a valid status and nonempty
evidence but no `findings` key. That was 4 of its 15 passed outcomes. Each
failure used up the reviewer's single automatic retry, and one lens needed a
user-authorized third attempt. The review prompt made this mistake easy: its
text said "Passed outcomes require empty findings", but it never said the key
must be present.

## What this revision changes

Removed from the earlier revision:

- The contract-generated prompt JSON: `envelopeShape`, rendering
  `{ ...contract.example, ...fields }` into prompts, and the `example` field
  on every `envelopeContracts` entry.
- `outcomeContract.example` and `outcomeContract.findingExample`, which only
  rendering used.
- The "single prompt shape" test: its balanced-`{...}` scan of the whole
  prompt, its outermost-object handling, and its snapshot-label exclusions.

Replaced by:

- One hand-written JSON response example per prompt, at one fixed location.
- One alignment test per role that extracts that example, parses it with the
  role's real parser, and compares its keys with the contract metadata.

Unchanged: everything else in this plan.

## Nitro repair scope (MR !272)

The scope above is implemented on `glad-marmot` at
`3db8fbc5fe7953b4664d72f63e12288db14b9cdd` (target base `e3ee0d6`). Nitro
raised two maintainability findings. This section adds only those two
repairs; nothing else in the plan widens.

1. The nonempty-entry sentence follows the list kind. Today the prompt
   sentence "Each list entry MUST be a nonempty string." is switched by a
   `strings` boolean on `listRule`, and the test mirrors it with a
   `kind !== "report"` special case in `assertAligned`. After the repair,
   `listRule(keys)` renders only the MUST-include sentence and serves
   object lists. A sibling `stringListRule(keys)` returns `listRule(keys)`
   followed by the nonempty-entry sentence and serves string lists: the
   `lists` of the author (`plan`), consult, and report entries of
   `envelopeContracts`. `envelopeContracts.review.lists` is empty, so the
   review prompt is the only `listRule` caller, through
   `outcomeContract.lists` (the per-lens `findings` object list), and it
   never contains "Each list entry MUST be a nonempty string." The
   `strings` parameter is removed. `assertAligned` derives the expected
   sentence from string-list versus object-list kind, with no hard-coded
   kind name (see Proof).
2. `parseReview` has no dead branch for a non-record outcome. The
   `if (!isRecord(outcome)) { requireOutcome(...); return ...; }` block,
   whose return can never run, becomes
   `requireThat(isRecord(outcome), `Invalid outcome for ${lens.id}: missing outcome`)`.
   The message is unchanged, and the assertion narrows `outcome` for the
   near-miss checks that follow.

Outcome: the review, author, and consult prompts keep their current text.
The sentence appears exactly where string lists are declared and nowhere
else. `AX_REPORT` declares string lists, so the handoff and repair prompts
gain "Each list entry MUST be a nonempty string." This is an intended
behavior change, accepted by the user: the sentence is derived from the
string-list versus object-list difference (`stringListRule` versus
`listRule`), not from a `strings` flag, and it matches the existing
`workflow.md` rule that "The four lists hold nonempty strings". A test of
the rendered handoff and repair prompts covers it. Both repairs reuse existing helpers (`requireThat`, `isRecord`, `listRule`)
and add no mechanism.

## Ownership and reuse

- `skills/herdr-orchestration/scripts/workflow-state.ts` keeps ownership of
  the envelope types (`Outcome`, `ImplementerReport`, `Advice`,
  `PlanReport`) and of stored-state gating. Its private `validOutcomes`
  predicate duplicated the outcome check in `parseReview`. There is now one
  exported check, `outcomeProblem(value): string | undefined`. It returns the
  first failed check as text, or `undefined` when the outcome is valid.
  `outcomeProblem` is strict: it takes an already-normalized outcome and
  requires a present `findings` array. It never tolerates an absent list and
  never calls the near-miss helper. `validOutcomes` calls it only for
  persisted legacy fallback assessments in `reviewGates` and `settled`, so
  that gating keeps the pre-change rule: a stored assessment without
  `findings` fails validation and does not satisfy its gate. Completed
  review outcomes are not re-validated in stored state: `reviewGates` keeps
  sending them straight to `outcomeGates`, exactly as before this change.
  They carry a `findings` array because `parseReview` stores normalized
  data. This change adds no new stored-state validation.
- Tolerance belongs to the parse path only. `parseReview` normalizes an
  outcome record whose `findings` is absent to a copy with `findings: []`,
  then narrows it with the exported `requireOutcome(value, lensId)`, which
  throws `Invalid outcome for <lens>: <problem>` from `outcomeProblem`.
  `isRecord` is exported from `workflow-state.ts` and shared by
  `workflow-io.ts`.
- The per-outcome key metadata has one owner. Next to `outcomeProblem`,
  replace the private `outcomeKeys` array with one exported constant,
  `outcomeContract`. It holds validator-side metadata only: the declared
  outcome keys (`status`, `evidence`, `findings`) and the list keys
  (`findings`). The per-status rules stay in `outcomeProblem`. It carries no
  example. No other module declares the per-lens `findings` list.
- One near-miss helper, `absentListProblem(value, declaredKeys, listKeys):
  string | undefined`, private to `workflow.ts`, rejects an undeclared key
  beside an absent list; `absentList` owns the absent-list predicate.
  `envelopeFields` calls it for each envelope object, and `parseReview` for
  each lens outcome with `outcomeContract` keys. `parseReview` owns the
  misplaced-list check: it compares the root with
  `undeclaredKeys(root, contractKeys(envelopeContracts.review))`.
- `parseReview` runs, per lens: those two checks, then
  `requireOutcome` on the normalized outcome. It throws
  `Invalid outcome for <lens>: <problem>` on the first problem, and returns
  the normalized outcomes, so `review.outcomes` is stored with `findings:
  []`. `outcomeGates` then always reads a stored array. The shared metadata
  and strict check (`outcomeContract`, `outcomeProblem`, `validOutcomes`)
  stay in the state module, and the live-reply tolerance helpers stay with
  the parsers in `workflow.ts`. This follows the existing import direction
  (`workflow.ts` imports from `workflow-state.ts`) and adds no import cycle.
- `skills/herdr-orchestration/scripts/workflow.ts` keeps ownership of
  envelope extraction (`envelope`), the parsers (`parseReport`,
  `parseReview`, `parseConsult`, `parsePlan`), and the prompts
  (`assignmentPrompt`, `implementerAssignment`). Next to `envelope`, keep one
  small declarative table, `envelopeContracts`. Each entry lists the
  envelope's marker, label, subject, required scalar keys, list keys,
  optional keys, and `records` (object-valued keys such as review
  `outcomes`, which `envelopeFields` rejects unless they are objects). It is validator metadata and carries no example. One shared
  helper, `envelopeFields(contract, value)`, applies the uniform rule below
  and throws `Malformed <subject>: <key> <check>`. Checks that only one
  envelope needs stay in its parser after `envelopeFields` runs: the head
  pattern, fingerprint binding, path containment, and the review lens set.
- The `envelopeContracts.review` entry describes only the AX_REVIEW root:
  `required: ["fingerprint"]` and `lists: []`. It does not declare the
  per-lens `findings` list; `outcomeContract` does. `parseReview` reads the
  root through `envelopeFields(envelopeContracts.review, ...)` before the
  fingerprint binding, so it does not bypass the shared helper. A missing or
  empty root `fingerprint` therefore fails as `Malformed review: fingerprint
  must be a nonempty string`; a wrong value still fails as `Review target
  fingerprint mismatch`. A non-object root `outcomes` fails as
  `Malformed review: outcomes must be an object`; lens coverage is then
  checked by the existing lens-set rule.
- `listRule(keys)` renders only the MUST-include sentence, and
  `stringListRule(keys)` appends that each entry is a nonempty string.
  Neither renders JSON or changes a prompt's framing. The review prompt is
  the only `listRule` caller: it passes `outcomeContract.lists` (object
  lists). The author, consult, handoff, and repair prompts pass their
  entry's `lists` (string lists) to `stringListRule`.
- No new module, parser, state field, gate, role, route, or retry rule is
  added. Persisted states stay readable and gate exactly as before:
  tolerance applies only to live worker replies at parse time, completed
  outcomes still go to `outcomeGates` unchanged, and legacy fallback
  assessments keep requiring a present `findings` array.
- Leave the hosted-probe `findings` check (`workflow.ts` about L1514) as it
  is. It validates provider output, not a worker envelope.

[confidence: 0.85 - likely | reason: both owners and the duplicate check are directly visible. A new module was rejected because it would either create a `nonempty`/`requireThat` import cycle or move about 150 lines with no behavior gain.]

## Uniform tolerance rule

- If a list key is absent and the contract allows an empty list, the runner
  stores `[]`. An absent key means the key is missing from the parsed JSON.
  `JSON.stringify` drops `undefined`, so a value of `undefined` also counts
  as absent.
- A list key that is present but wrong still fails. This covers `null`, a
  string, an object, nonstring elements, and empty or whitespace-only
  elements.
- Required scalars stay strict.
- Optional scalars (`draft`) are either absent or nonempty.
- Near-miss limit. Within one envelope object or one review outcome, if a
  declared list key is absent and the same object also carries an undeclared
  key, the report is rejected. The error names the absent declared key and
  every undeclared key found, for example `Malformed implementer report:
  risks is absent and unrecognized keys are present: risk` or `Invalid
  outcome for diff-review: findings is absent and unrecognized keys are
  present: issues`. A near-miss key such as `risk`, `issues`, or `finding`
  may hold the real content, and storing `[]` would lose it silently. Today
  such a report fails because the declared key is missing, so this limit
  keeps that protection.
- Misplaced-list limit (AX_REVIEW only). If a lens outcome omits a declared
  per-outcome list key (`findings`) and the envelope root carries any key
  other than `fingerprint` and `outcomes`, the reply is rejected:
  `Invalid outcome for <lens>: findings is absent and the envelope root
  carries unrecognized keys: <keys>`. A root key such as `findings`,
  `issues`, or `finding` may hold the lens's real findings, and storing `[]`
  would lose it. `parseReview` owns this check: it compares the root with
  `undeclaredKeys(root, contractKeys(envelopeContracts.review))` and
  rejects when a lens outcome's declared list is absent and that set is
  nonempty. It is not part of `absentListProblem`, which owns only the
  same-object limit. Root extras when every lens outcome carries
  `findings` stay ignored.
- Otherwise unknown extra keys are still ignored, as they are today. When no
  list key is absent, nothing is normalized and nothing can be lost, so a
  harmless extra key does not create a new degradation or use up a retry.
  Rejecting every unknown key would turn today's accepted replies into new
  failures, which is the cost this change exists to remove.
- Review outcomes keep today's per-status findings rules, which
  `parseReview` and `validOutcomes` both accept now: `passed` requires empty
  findings; `finding` requires at least one finding; `blocked` accepts
  either `[]` or valid nonempty findings. Absent `findings` on `passed` or
  `blocked` normalizes to `[]`, subject to the near-miss limit. A `blocked`
  outcome's findings never add gates; it gates only as
  `<role>:<lens>:blocked`, as `outcomeGates` does today.
- The marker rules (exactly one begin marker and one end marker), the JSON
  parse, and fingerprint binding do not change.

The rule for each envelope:

| Envelope | Required scalars (strict) | Lists that may be absent (stored as `[]`) | Still fails |
| --- | --- | --- | --- |
| `AX_REVIEW` | `fingerprint`; per lens `status`, `evidence` | per lens `findings` when the status is `passed` or `blocked` (`blocked` also accepts valid nonempty findings) | absent `findings` alongside an undeclared outcome key; absent `findings` while the envelope root carries any key other than `fingerprint` and `outcomes`; `finding` with absent or empty `findings`; `passed` with any finding; a finding with an empty `id`, an `id` containing `:`, or empty `evidence`; duplicate finding ids; an unknown status; a missing, extra, or unassigned lens |
| `AX_PLAN` | `fingerprint`, `path`, `summary` | `openQuestions` | absent `openQuestions` alongside an undeclared key; a path that is absolute, outside `.agents/plans/`, not `.md`, or missing or empty on disk |
| `AX_CONSULT` | `fingerprint`, `summary`, `recommendation` | `options`, `risks`, `questions` | an absent list alongside an undeclared key; `draft` present but empty |
| `AX_REPORT` | `branch`, `head` (40 or 64 hex) | `commits`, `verification`, `deviations`, `risks` | an absent list alongside an undeclared key; a short or odd-length head; a branch or head that differs from the worktree |

`AX_REPORT` tolerates all four lists. The contract in `workflow.md` already
says "The four lists hold nonempty strings and may be empty". An absent list
means the same thing as `[]`. The facts that matter for safety, `branch` and
`head`, stay strict and are checked against `git rev-parse`. Implementer
reports get no automatic retry, and `adopt` re-reads the same reply. Today a
missing `verification` key forces a person to intervene, even though that
reply would be accepted with `[]`. Tolerance does not hide missing proof. The
stored `verification: []` stays visible to triage and to the reviewers of
that head, exactly as an explicit `[]` is today.

[confidence: 0.8 - likely | reason: the implementer rule follows directly from the existing "may be empty" contract. The one cost is that an omitted list is now silent rather than a hard stop. Explicit `[]` already had that cost.]

## Named failures

Keep every existing message prefix so the current tests and the reference
still match. Add the specific check after a colon. Examples:

- `Invalid outcome for delivery-shape: finding outcomes require at least one finding`
- `Invalid outcome for code-simplifier: passed outcomes require no findings`
- `Invalid outcome for diff-review: findings must be a list`
- `Invalid outcome for diff-review: finding ids must be unique`
- `Invalid outcome for diff-review: missing outcome`
- `Incomplete review lens outcomes: expected <ids>; received <ids>`
- `Malformed implementer report: head must be a full 40- or 64-character object ID`
- `Malformed implementer report: verification must be a list of nonempty strings`
- `Malformed implementer report: risks is absent and unrecognized keys are present: risk`
- `Invalid outcome for diff-review: findings is absent and unrecognized keys are present: issues`
- `Invalid outcome for diff-review: findings is absent and the envelope root carries unrecognized keys: findings`
- `Malformed review: fingerprint must be a nonempty string`
- `Malformed consult advice: draft must be a nonempty string when present`
- `Malformed plan report: path must be a relative .md path inside .agents/plans`

Unchanged messages: `Missing or ambiguous final <label> envelope`, the JSON
parse error, `<kind> fingerprint mismatch`, `differs from worktree`, and
`Authored plan <path> is empty`.

## Prompts

Each role's prompt (review, author, consult, handoff, repair) carries
exactly one hand-written JSON response example. It replaces the current
template, and `listRule` no longer appends a "Minimal example", so no
second response shape remains. The snapshot descriptors that prompts already
serialize stay as they are; they are not response examples.

Fixed location. In every prompt the example sits between the literal text
`<MARKER>_BEGIN followed by JSON ` and ` followed by <MARKER>_END`. That
pair occurs exactly once per prompt, and the alignment test extracts from
it. Review, author, and consult already use this text.

Each caller keeps its own framing; no shared helper renders or changes it:

- Review, author, and consult keep "Return only `<MARKER>_BEGIN` followed
  by JSON … followed by `<MARKER>_END`".
- Handoff and repair (`implementerAssignment`) keep "End with a prose report
  of branch, head, commits, verification, deviations, and open risks,
  followed by exactly one final AX_REPORT envelope". The envelope clause
  becomes "AX_REPORT_BEGIN followed by JSON <example> followed by
  AX_REPORT_END, then stop", so it uses the same fixed location.

The examples. Each includes every declared list key, with `[]` where empty:

- Review: `{"fingerprint":"<round fingerprint>","outcomes":{"lens-id":{"status":"passed","evidence":"specific source evidence","findings":[]}}}`.
  The prose states the per-status rules: `passed` carries `"findings":[]`;
  `finding` carries one or more findings with unique ids; `blocked` carries
  either `"findings":[]` or valid findings with unique ids. It also states
  the finding shape in words: each finding is an object with a nonempty
  `id`, unique within the lens and without `:`, and a nonempty `evidence`.
  The text "Passed outcomes require empty findings" is gone.
- Author: `{"fingerprint":"<author fingerprint>","path":".agents/plans/<slug>.md","summary":"One atomic plan.","openQuestions":[]}`,
  plus the existing "relative to the workflow cwd" sentence.
- Consult: `{"fingerprint":"<consult fingerprint>","summary":"One viable shape.","recommendation":"Keep the current owner.","options":[],"risks":[],"questions":[]}`,
  plus the existing "Omit draft when you have none" sentence and one
  sentence that `draft`, when present, is a nonempty string.
- Implementer (handoff and repair):
  `{"branch":"feature","head":"0123456789abcdef0123456789abcdef01234567","commits":["0123456789abcdef0123456789abcdef01234567 Implement the change"],"verification":["pnpm run test:unit: pass"],"deviations":[],"risks":[]}`.
  The prose says the branch and head are placeholders: substitute the
  actual current branch and the full HEAD object ID (40 hex characters, or
  64 in SHA-256 repositories).

Each prompt keeps the explicit sentence from `listRule`: "Include every list
key (`<keys>`); each MUST be present, and use [] when a list is empty."

Assignment snapshots and digests work as they do today. An
already-dispatched assignment stays immutable: its sent text and digest never
change. A retry (`retryLaunch`) calls `assignmentPrompt` again, so it gets a
fresh assignment rendered by the current code from the original input
snapshots; the snapshots are preserved, not the earlier wording. This is
today's behavior and does not change.

## Docs alignment

In `skills/herdr-orchestration/references/workflow.md`:

- The `AX_REPORT`, `AX_PLAN`, and `AX_CONSULT` descriptions state the same
  rule. Every list key is expected. An absent list is recorded as `[]`,
  unless the same object also carries an undeclared key; then the report is
  malformed and the error names the absent key and the undeclared keys. A
  present but wrong value is malformed, and the error names the key and the
  check. Other unknown keys are ignored.
- "Review every head" gets one sentence on the review outcome rule, using
  the same per-status wording as the prompt: `passed` requires empty
  findings, `finding` requires one or more findings, and `blocked` accepts
  `[]` or valid findings. Absent `findings` on `passed` or `blocked` is
  recorded as `[]` (with the same undeclared-key limit), and a `blocked`
  outcome still keeps its unresolved gate. Append one sentence: an outcome
  that omits `findings` while the review root carries any key other than
  `fingerprint` and `outcomes` is malformed, and the error names the lens.
- The snapshot paragraph gets one sentence: a `retry-launch` relaunch
  renders a fresh assignment with the current wording from the same input
  snapshots, and the earlier sent text and digest stay unchanged.

Nothing else changes: roles, routes, gates, retries, rounds, and delivery stay
the same. `SKILL.md` has no envelope wording and is not changed.

## Proof

These are RED/GREEN unit tests run with the repository's native Node test
runner.

`tests/unit/workflow.test.ts`:

- Review. A `passed` outcome without `findings` and a `blocked` outcome
  without `findings` each parse to `findings: []`. A `passed` outcome with
  `issues: [...]` and no `findings` fails with `Invalid outcome for <lens>:
  findings is absent and unrecognized keys are present: issues` and does not
  parse to `[]`. A `passed` outcome with `findings: []` plus an unrelated
  extra key still parses. A `blocked` outcome with valid nonempty findings
  parses unchanged, findings included, and gates only as
  `<role>:<lens>:blocked`. Each existing rejection keeps failing, and the
  test asserts its named reason: duplicate ids, `finding` with `[]`,
  `finding` with absent `findings`, `passed` with a finding, `findings:
  null`, `findings: "none"`, an id containing `:`, empty evidence, and an
  unknown status.
- Misplaced root keys. A reply with the exact lens set, a `passed`
  outcome without `findings`, and a root `findings`, `issues`, `finding`, or
  `note` fails with `Invalid outcome for <lens>: findings is absent and the
  envelope root carries unrecognized keys: <key>` and is never stored as
  `[]`. Control: root extras (`findings`, `note`) beside a lens that carries
  `findings: []` still parse. A root without
  `fingerprint` fails as `Malformed review: fingerprint must be a nonempty
  string`.
- Legacy fallback assessments stay strict. Completed outcomes get no new
  stored-state check, so no test asserts one. Extend the legacy-assessment
  scenario (the "A state triaged with an inline assessment before this
  change still settles" block) with one stored `passed` fallback assessment
  whose outcome omits `findings`. `handoff` rejects with `fallback
  assessment differs from its focused lens assignment`, so the assessment
  does not satisfy its `<role>:review-evidence` gate. Direct unit
  assertion: `outcomeProblem({ status: "passed", evidence })` returns
  `findings must be a list`. Normalization is tested only through
  `parseReview`.
- Runner scenario. Use `withReviewOutcome`, with its `findings` parameter
  widened to optional, so one reviewer's reply leaves out `findings` on a
  `passed` lens. The tick records that review `complete`, not `degraded`. The
  stored outcome has `findings: []`. The round triages clean through
  `settled` and `clean`, and the next step is not `retry-launch`.
- Blocked runner scenario. One reviewer's reply leaves out `findings` on a
  `blocked` lens. The tick records that review `complete`, not `degraded`,
  and the stored outcome has `findings: []`. Triage then reports the
  unresolved `<role>:<lens>:blocked` gate exactly as today, so the round is
  not clean and the next step is not `retry-launch`.
- Consult. In the existing test, `{ options: undefined }` moves from the
  rejected list to the accepted list (normalized to `[]`). Add `options:
  null` and `options: "none"` to the rejected cases, and assert the named
  key.
- Plan. An absent `openQuestions` records `[]` and continues to `review`.
  `openQuestions: null` fails the author with `Malformed plan report:
  openQuestions`. The existing path, summary, fingerprint, and ENOENT cases
  keep failing.
- Implementer. A report without `commits`, `verification`, `deviations`, or
  `risks` records `complete` with `[]`. A null or nonstring list fails with
  the named key. A report with `risk: ["x"]` and no `risks` fails with
  `Malformed implementer report: risks is absent and unrecognized keys are
  present: risk` and is not recorded with `risks: []`. A report with every
  list present plus an unrelated extra key still records `complete`. The
  short-head, 41-character, and 63-character cases keep `Malformed
  implementer report` and name the head check.

Prompt alignment by real parsers. One test helper, `promptExample(prompt,
marker)`, returns the text between `<MARKER>_BEGIN followed by JSON ` and
` followed by <MARKER>_END`. It asserts that pair occurs exactly once and
`JSON.parse`s the result. It does not scan the prompt for other JSON. One
alignment check per role, `assertAligned(role, prompt)`, then asserts:

- Review. Wrapped in `AX_REVIEW_BEGIN`/`AX_REVIEW_END`, the example parses
  through `parseReview` with the round's real fingerprint and one lens whose
  id is the example's lens key (`lens-id`). Root keys equal
  `[...contract.required, ...contract.records]` of
  `envelopeContracts.review`; `records` already owns the `outcomes` key, so
  the test hardcodes no root key name. Each lens outcome's keys equal
  `outcomeContract.keys`, its list keys include every
  `outcomeContract.lists` entry, and its parsed outcome is `passed` with
  `findings: []`.
- Author. The example parses through `parsePlan` with the author's real
  fingerprint and a temporary cwd holding a nonempty
  `.agents/plans/<slug>.md`; the returned path equals the example's path.
  Keys equal `[...required, ...lists]` of `envelopeContracts.plan`.
- Consult. The example parses through `parseConsult` with the consult's
  real fingerprint. Keys equal `[...required, ...lists]` of
  `envelopeContracts.consult` (the optional `draft` is omitted).
- Handoff and repair. `parseReport` is called directly, because it does not
  check the worktree; the result's branch and head equal the example's
  placeholders. Keys equal `[...required, ...lists]` of
  `envelopeContracts.report`. The prompt still contains "prose report" before
  "exactly one final AX_REPORT envelope", and the envelope clause comes after
  the prose instruction.
- Every prompt contains the MUST-include sentence for its list keys (the
  review prompt for `outcomeContract.lists`) and no "Minimal example"
  clause. The author and consult examples hold `[]` for every list key. The
  review prompt states the
  three per-status rules, including that `blocked` accepts `[]` or valid
  findings, and no longer contains "Passed outcomes require empty findings".

These are narrow text assertions; no test scans the whole prompt for other
JSON.

RED demonstration. On `a58602e` the alignment test cannot load:
`outcomeContract` is not exported, and the implementer prompt has no
`AX_REPORT_BEGIN followed by JSON ` location. Drift RED: temporarily
changing the implementer example's `"risks":[]` to `"risk":[]` fails the
alignment test on its key check. In addition, a permanent drift test feeds
`assertAligned` three
mutated copies of a rendered prompt and asserts each throws: the implementer
example with `"risk":[]` in place of `"risks":[]` (missing and extra list
key), the consult example without `questions` (missing list key; the key
check fails even though the parser would normalize it), and the review
example with `outcomes` as a list (wrong shape; `parseReview` rejects it).

Nitro repairs (`tests/unit/workflow.test.ts`):

- List-kind sentence. Reuse the existing proof path: the GREEN alignment
  test ("every worker prompt's one example parses through its real parser
  and matches its contract keys", `tests/unit/workflow.test.ts` about
  L6277-6375) already renders the author, consult, review, handoff, and
  implementation-repair prompts through the runner and calls
  `assertAligned` on each. Add no second render path and no new test.
  The existing `listRuleText` helper loses its `strings` parameter, and
  `stringListRuleText(keys)` is `listRuleText(keys)` plus the
  nonempty-entry sentence. Inside `assertAligned`, the expectation follows
  the list kind, not a kind name: when `contract.lists` is nonempty (string
  lists: plan, consult, report), assert `stringListRuleText(contract.lists)`
  is present, the nonempty-entry sentence occurs exactly once, and it comes
  after the MUST-include sentence for those lists. The review branch asserts
  `listRuleText(outcomeContract.lists)` and that the prompt does not
  contain "Each list entry MUST be a nonempty string." No assertion applies
  `stringListRuleText` to the review kind, and the `kind !== "report"`
  exception is removed. Because the existing test already calls
  `assertAligned` on the handoff and repair prompts, these assertions prove
  the new sentence there.
- Missing outcome. The existing `Invalid outcome for diff-review: missing
  outcome` case keeps passing, and the same table covers a `null` and a
  string outcome with that exact message.

`tests/unit/skill-rule-eval-contract.test.ts`:

- The existing `parseReport` and `parseReview` cases still pass. Add one
  assertion that `references/workflow.md` states the absent-list rule for
  each envelope, its undeclared-key limit, the per-status review outcome
  rule including that `blocked` accepts `[]` or valid findings, and the
  misplaced root-key sentence.

Gates:

- Native pre-commit hooks run lint, format, charter and skill validation, and
  the full suite.
- Run `writing-skills` against the changed `herdr-orchestration` behavior.
  The prompts and the reference are shared agent behavior.
- Skip `doc-smith`: the reference change is a few sentences in existing
  sections.

## Delivery

- One atomic plan and its implementation in one final GitLab MR to `main` on
  the work profile, from branch `glad-marmot`, whose current head is
  `3db8fbc` against target base `e3ee0d6`. Nitro is the
  required hosted reviewer, and CI is not required. Publish Ready under the
  managed Pi workflow. Merge, deployment, and cleanup are not authorized.
- Commit `a58602eb12fe52a4a1280f9d0910883b86f75fe9` already implements the
  first revision of this plan. The review fixes and this revision land as a
  follow-up commit on the same branch and MR; no history rewrite.
- The two Nitro repairs land as one more ordinary commit on top of
  `3db8fbc`, in this plan, `scripts/workflow.ts`, and
  `tests/unit/workflow.test.ts` (already in the file list), about 20 to 40
  changed lines. MR !272 stays Ready; Finish pushes the repaired head
  normally and requests Nitro on it.
- Files (7): this plan, `scripts/workflow.ts`,
  `scripts/workflow-state.ts`, `scripts/workflow-io.ts`,
  `references/workflow.md`,
  `tests/unit/workflow.test.ts`, and
  `tests/unit/skill-rule-eval-contract.test.ts`.
- Follow-up delta on top of `a58602e`: about 150 to 300 changed lines.
  Parse-path split, near-miss helpers, named errors, and docs account for
  about 100 to 180. Dropping the `example` fields from `envelopeContracts`
  and the "Minimal example" from `listRule` removes about 50 lines, which
  the hand-written prompt examples mostly replace. The extraction helper,
  five role alignment checks, and the drift test add about 50 to 90; that is
  smaller than the dropped generator and scan design, which needed snapshot
  exclusions. Cumulative effective diff against `main`: about 480 to 900
  changed lines across 7 files, inside the 15-file and 1,500-line targets.
  [confidence: 0.7 - likely | reason: the delta is mostly moves and tests in known locations; the cumulative figure depends on `a58602e`'s measured size, which the implementer reports.]
- No dependency changes.
- After merge, fast-forward the clean `main` worktree, then run live
  `pnpm ax sync` and `pnpm ax validate`. This needs separate merge authority.

## Acceptance

- Parsing: a passed or blocked review outcome without `findings` no longer
  degrades the reviewer. It normalizes to `[]`, is stored that way, and the
  reviewer records `complete`.
- Gating: only a passed outcome then gates clean. A blocked outcome keeps
  its unresolved `<role>:<lens>:blocked` gate exactly as today.
- Per-status findings rules are unchanged: `passed` requires none,
  `finding` requires at least one, and `blocked` accepts `[]` or valid
  nonempty findings, which parse and are stored unchanged.
- An absent list key in `AX_PLAN`, `AX_CONSULT`, or `AX_REPORT` is stored as
  `[]`.
- An absent declared list key in an object that also carries an undeclared
  key fails with a named error listing both, and is never stored as `[]`.
  Without an absent list key, unknown keys are still ignored. This
  same-object near-miss rule lives once in `absentListProblem`.
- An AX_REVIEW lens outcome that omits `findings` while the envelope root
  carries any key other than `fingerprint` and `outcomes` fails with a named
  error from `parseReview`, which owns this root comparison. Root extras stay compatible when
  every lens outcome carries `findings`.
- Tolerance applies only to live replies at parse time. Completed review
  outcomes carry a `findings` array because `parseReview` stores normalized
  data, and `reviewGates` keeps sending them to `outcomeGates` exactly as
  before; no new stored-state validation is added. Only legacy fallback
  assessments are independently validated, by `validOutcomes`, which stays
  strict: a stored passed assessment without `findings` does not satisfy
  its gate.
- `outcomeContract` in `workflow-state.ts` is the only declaration of the
  per-outcome keys and list keys; `envelopeContracts.review` describes only
  the root. Neither table carries an example.
- Every wrong report described in the tables above still fails closed, and
  its error names the key or lens and the check.
- `parseReview` and legacy fallback assessment validation share one
  outcome check.
- Each prompt carries exactly one hand-written response example at its fixed
  location, includes every declared list key, and keeps its own framing.
  Each example parses through its role's real parser, and its keys equal the
  contract metadata; a drifted example fails a test.
- Each prompt, its parser, and `references/workflow.md` describe the same
  shape, and each prompt says every list key MUST be present.
- No change to roles, routes, gates, retries, rounds, or delivery.
- Nitro repairs: the nonempty-entry sentence comes from
  `listRule` versus `stringListRule` with no `strings` flag and no
  `kind !== "report"` test exception. The handoff and repair prompts now
  state "Each list entry MUST be a nonempty string.", as intended and
  tested. `parseReview` rejects a non-record
  outcome through `requireThat(isRecord(outcome), ...)` with the unchanged
  `Invalid outcome for <lens>: missing outcome` message and has no dead
  return. The full unit suite and native hooks pass.

[confidence: 0.85 - likely | reason: the defect class and every touched code path were inspected directly. The residual risk is only in wording the errors and prompts.]
