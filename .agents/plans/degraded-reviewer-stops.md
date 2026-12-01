# A degraded reviewer stops the workflow

## Objective

Stop recording inline fallback assessments. When a reviewer degrades or fails,
the orchestrator no longer assesses that reviewer's lenses itself. The reviewer
gets one automatic fresh retry. If that retry degrades or fails too, the runner
stops at `awaiting-user`, and the person chooses either an authorized
`retry-launch` of that reviewer or an exact scoped `waiver` of its missing
evidence. The orchestrator stays out of review work.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person decided that missing review lenses stop the
workflow and ask the user rather than being assessed inline, after one
automatic retry of the reviewer. Merge needs the
person's explicit authority. This follows plan-author workers (PR #52).

## Behavior

### Gate

- After a round settles, a reviewer whose status is `degraded` or `failed`,
  whose `<role>:review-evidence` gate has no waiver, and whose one automatic
  retry is spent produces `awaiting-user` with a new `degradedReview` gate
  before `triage`. The gate
  lists the reviewers. It names an authorized `retry-launch` for each, or an
  exact `waiver` of `<role>:review-evidence`, and asks the orchestrator to tell
  the person which lenses lack independent evidence.
- When every degraded reviewer is retried to `complete` or waived, the next
  step is `triage` as today.
- Consults are unaffected; they stay advisory and never gate.

### Retry

- A degraded or failed reviewer with a recorded session and no earlier
  attempt gets the one automatic
  retry the same way an undelivered reviewer does today: `nextStep` returns
  `retry-launch` for it as a `changed` step, and the orchestrator runs it
  without asking. Each reviewer has one automatic retry in total, whatever the
  cause; an undelivered retry spends it too.
- `retry-launch` also accepts a review worker whose status is `degraded` or
  `failed`. It needs an `authorizationSource` carrying the person's statement
  once the automatic retry is spent. It archives the attempt the same way as an
  undelivered relaunch and launches one fresh reviewer session in the same
  round with the same lens assignment and artifact snapshot. No delivery
  re-evaluation is needed, because the attempt already reached a terminal
  status.
- A reviewer whose launch returned no identity gets no automatic retry. Its
  `retry-launch` omits `agentId` and needs an `authorizationSource`, given
  after the person inspects `hc ls`.
- A degraded reviewer is retried only before its round is triaged.
- The round count and bounds are unchanged; a retry is not a new round.
- Implementers, authors, and consults keep their current `retry-launch` rules.

### Triage

- `triage` no longer accepts `assessments`. Input that carries them is refused
  with a message naming `retry-launch` and `waiver`.
- `triage` refuses while any degraded or failed reviewer lacks a waiver of its
  `<role>:review-evidence` gate. The gate text asks for `requestedAction`
  `triage`. A `triage`-scoped evidence waiver counts for every later action on
  the same target, so it never collides with a later finding waiver for
  `handoff`; an evidence waiver scoped to another action stays exact.
- `settled` keeps honoring assessments already recorded in a state, so a
  workflow that triaged with an assessment before this change still advances.
  [confidence: 0.8 - likely]

### Contract and docs

- `references/workflow.md`: replace the inline fallback assessment text in the
  model-route, reviewer-evidence, and waiver sections, and the `triage` and
  `retry-launch` rows in the runner table.
- `SKILL.md`: no current fallback wording; add one sentence that a degraded
  reviewer stops for the person.

## Reuse

Gate text lives in the existing `gates` table, so the "every gate names its
action" test covers it. Waivers reuse the existing `<role>:review-evidence`
gate id and `waiverFor`. The relaunch reuses `retryLaunch`, `supersede`,
`assignmentPrompt`, and `launch`. No new state fields are added; the
`FallbackAssessment` type stays only so old states stay readable.

## Proof

- RED/GREEN unit tests in `tests/unit/workflow.test.ts`:
  - A degraded reviewer yields one automatic `retry-launch` step; a complete
    retry leads to `triage`.
  - A degraded retry yields the `degradedReview` gate, not `triage`, and
    an undelivered reviewer whose retry then degrades also stops there.
  - `triage` with `assessments` refuses; `triage` without a waiver refuses.
  - An authorized `retry-launch` relaunches the degraded reviewer in the same
    round, and its complete report leads to `triage`; without
    `authorizationSource` it refuses.
  - A waiver of `<role>:review-evidence` leads to `triage` and handoff.
  - A state with a recorded legacy assessment still settles.
  - Existing tests that triage with `assessments` move to the waiver or retry
    route.
- `tests/unit/skill-rule-eval-contract.test.ts`: the contract has no inline
  fallback assessment wording and names the stop, the retry, and the waiver.
- `writing-skills` validation of the changed `herdr-orchestration` skill.
- Native hooks: lint, format, charter and skill validation, full suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`.

## Delivery boundary and risk

Files: this plan; `skills/herdr-orchestration/scripts/workflow-state.ts` and
`workflow.ts`; `skills/herdr-orchestration/SKILL.md` and
`references/workflow.md`; `tests/unit/workflow.test.ts` and
`tests/unit/skill-rule-eval-contract.test.ts`. That is 7 files and an
estimated 300 to 600 changed lines, inside the 15-file and 1,500-line targets.
[confidence: 0.7 - likely]

Risk: a reviewer model that fails twice now costs a user prompt instead of an
inline assessment. That is the intended trade: missing lenses are visible to the
person instead of silently covered by the orchestrator. A running orchestrator
session keeps the old skill text until restart; its runner refuses
`assessments` immediately after sync, and the error names the replacement
actions.
