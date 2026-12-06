# Hosted and blocked gate integrity

## Objective

A hosted status gate or a blocked-lens gate must not be cleared by a `dismiss`
decision. Today `triage` accepts `dismiss` on any gate id, and a dismissed
`hosted:failed` or `<role>:<lens>:blocked` gate then passes `handoff`,
`publication`, and `finish`. This plan closes that hole:

- `triage` refuses `dismiss` on a protected gate.
- A `dismiss` already recorded on a protected gate counts as an open question,
  so every final gate refuses it until an exact scoped waiver covers it.
- One classification marks protected gates where they are built, and one
  predicate in `workflow-state.ts` decides "open question" for every reader.
- A matching waiver clears the `hostedInput` stop, which no runner action
  clears today.
- A probe finding cannot take the id of a hosted status gate.

This is plan A1a. It replaces section 5 of the earlier combined plan
`.agents/plans/hosted-probe-resilience-and-gate-integrity.md`, which the user
split into two atomic plans. The other half is A1b,
`.agents/plans/hosted-probe-resilience.md` (transient hosted reads and the
rate-limit cooldown). See [Relationship to A1b](#relationship-to-a1b).

## Accepted scope

One atomic plan plus implementation in one final change request targeting
`main`. The user accepted these decisions; they are not reopened here:

- The review contract is unchanged: three rounds, five reviewers, head-keyed
  rounds. A missing or degraded reviewer never becomes a silent pass.
- `triage` stops accepting `dismiss` for the synthetic `hosted:<status>` and
  `hosted:missing` gates and for `<role>:<lens>:blocked` gates. Only a real
  fix or an exact scoped waiver clears them.
- No new waiver kind, hosted status, runner action, or tracker.

Not in this plan: every hosted probe change (A1b), routing of recoverable
`awaiting-user` gates (A2), the scope ledger (B), the gate log, and the
bounded-closure sentences. See [Follow-up plans](#follow-up-plans).

Merge, deployment, and cleanup need separate user authority.

## Current behavior, re-checked against source

All line numbers are in `skills/herdr-orchestration/scripts/` unless a path is
given.

- `outcomeGates` (`workflow-state.ts:1299-1306`) emits
  `<role>:<lens>:blocked` for a `blocked` outcome and
  `<role>:<lens>:<finding id>` for each finding. It returns plain id strings.
- `reviewGates` (`workflow-state.ts:1316-1355`) emits `hosted:missing` when
  there is no hosted record (`:1323`), `hosted:<status>` for every status
  other than `completed` (`:1324-1325`), and then each hosted finding's own id
  unchanged (`:1326`). It also returns plain id strings.
- The hosted statuses are `waiting`, `completed`, `awaiting-user`, `failed`,
  and `timed-out` (`workflow-state.ts:192`).
- `transition('triage')` (`workflow-state.ts:1676-1720`) accepts `fix`,
  `dismiss`, or `question` on any actionable id (`:1711-1716`). It requires
  one decision per id and distinct ids (`:1707-1710`).
- Open questions are computed in two places. `openQuestions`
  (`workflow-state.ts:745-755`) is read by `phaseStep` at `:890` and `:988`.
  `settled` (`:1386-1426`) has an inline copy of the same filter
  (`:1417-1424`). Both count only `question` decisions with no waiver for the
  requested action.
- `clean` (`:1443-1453`), `verdict` (`:1428-1441`), and
  `assertActionGateDisposition` (`:1454-1476`) reach the filter only through
  `settled`. So do the repair transition (`workflow-state.ts:1767`), the
  handoff checks (`workflow.ts:542`, `:1178`), and the repair dispatch
  (`workflow.ts:1666`). A dismissed protected gate therefore passes all of
  them.
- `phaseStep` returns the `hostedInput` gate for
  `hosted.status === "awaiting-user"` without checking waivers
  (`workflow-state.ts:984-985`). The gate text is "resolve it through Finish"
  (`:805`). No runner action clears it. `finish` already accepts a waived
  `hosted:awaiting-user` question: the test "failed, awaiting-user, and
  waiting hosted evidence expose exact waivable gates without passing"
  (`tests/unit/workflow.test.ts:2752-2785`) proves it through
  `assertActionGateDisposition`.
- `waiverFor` (`workflow-state.ts:1371-1385`) matches phase, current target,
  requested action, and gate id. The `waiver` transition accepts only ids that
  `reviewGates` currently returns (`:1721-1737`).
- A new round or a republication deletes the phase's decisions
  (`workflow-state.ts:503`, `:1856`), so recorded decisions always belong to
  the current round or hosted batch.
- Review finding ids cannot contain `:` (`workflow-state.ts:1049-1050`), so a
  lens gate id has exactly three parts. A lens has one outcome, which is
  either `blocked` or `finding`. A finding whose own id is `blocked` therefore
  produces the text `<role>:<lens>:blocked` as an ordinary finding gate.
- Hosted finding ids have no such rule. `hostedOutput`
  (`workflow.ts:1710-1740`) requires only nonempty, distinct ids
  (`:1731-1736`). A probe finding named `hosted:failed` on a `failed` result
  gives `reviewGates` the same id twice. `triage` then refuses every input,
  because the id count and the distinct-id count differ, and `settled`
  refuses for the same reason. The workflow cannot be triaged or waived.
- The Finish probe builds finding ids as `<kind>:<id>:<index>`
  (`skills/finish/scripts/hosted-probe.ts:91-94`), so it does not produce a
  two-part `hosted:<status>` id today. The collision is reachable only from
  other probe output.
- `hostedOutput` is the only place hosted findings enter state
  (`workflow.ts:1758`, committed at `:1777`). The `publication` transition
  writes hosted records with empty findings (`workflow-state.ts:1878`,
  `:1882-1887`).
- A `hostedOutput` refusal is recorded as `status: "failed"` with the error as
  evidence and no findings (`workflow.ts:1765-1773`).
- Existing tests: one test dismisses an ordinary finding
  (`tests/unit/workflow.test.ts:2831`) and stays valid. Blocked gates are
  triaged as `question` at `:1409-1416` and `:2604-2612`. Hosted gates are
  triaged as `question` at `:2726-2734` and `:2762-2771`. None dismisses a
  protected gate.

## Behavior

### 1. One protected-gate classification, at construction

Protected gates are:

- the hosted status gate: `hosted:missing`, and `hosted:<status>` for every
  status other than `completed`;
- each blocked-lens gate, `<role>:<lens>:blocked`.

The two branches that build these gates mark them: the `blocked` branch of
`outcomeGates` and the hosted status branch of `reviewGates`. The gate
constructor returns each id with a `protected` flag. `reviewGates` keeps
returning ids for its existing callers. One new helper returns the protected
ids of a phase from the same constructor.

Nothing classifies a gate by matching id text. A lens finding whose own id is
`blocked` stays an ordinary finding, and so does a hosted finding whose id
starts with `hosted:`.

### 2. One open-question predicate

`openQuestions` in `workflow-state.ts` becomes the only definition of an open
question. A decision is open when no waiver covers it for the requested action
and it is either:

- a `question`; or
- a `dismiss` on a protected gate.

It looks up the protected ids only when the phase has a `dismiss` decision.
Phases without decisions, and phases whose decisions hold no `dismiss`, run
exactly the code they run today.

Callers:

| Caller | Change |
| --- | --- |
| `settled` | Its inline question filter (`:1417-1424`) is replaced by a call to `openQuestions`. |
| `phaseStep`, and `nextStep` through it | None. It already calls `openQuestions` (`:890`, `:988`). |
| `clean`, `verdict`, `assertActionGateDisposition` | None. They reach it through `settled`. |
| Repair transition, handoff checks, repair dispatch | None. They call `settled` or `clean`. |
| `transition('triage')` | Uses the protected-id helper for the refusal in section 3. |

No caller gets its own protected-gate check.

### 3. Triage and the final gates

- `triage` refuses a `dismiss` decision on a protected gate. A recorded waiver
  does not change this: the waiver covers a `fix` or `question` decision, so
  `dismiss` is never needed. The error names the gate and the valid choices:
  `fix`, `question`, and `waiver`.
- `fix` and `question` stay valid on a protected gate and behave as today. A
  `fix` leads to a repair or a plan revision and then a fresh round or a
  republication, which deletes the old decisions. A `question` stops at the
  existing questions gate until a waiver covers it.
- The existing waiver matching is reused unchanged. A waiver that lists the
  gate for the requested action on the current target covers its decision.
- Ordinary findings keep `fix`, `dismiss`, and `question`.

### 4. A `dismiss` recorded before this change

A state triaged by the earlier runner can hold a `dismiss` on a protected
gate. Under the predicate in section 2 that decision is an open question:

- `nextStep` returns `awaiting-user` with the existing questions gate, whose
  text already names `triage` and `waiver`.
- `handoff`, `publication`, `finish`, a repair, and
  `assertActionGateDisposition` refuse until the decision changes or a waiver
  covers it.
- While the phase's triage is not yet consumed, a new `triage` replaces the
  decision. Once it is consumed by the next phase, the waiver is the only
  route.

This fails closed on purpose. No state is migrated or rewritten.
[confidence: 0.8 - likely]

### 5. The hosted input gate honors a waiver

`phaseStep` skips the `hostedInput` gate when a waiver for `finish` on the
current hosted target lists `hosted:awaiting-user`. It uses the existing
`waiverFor`. The next step is then `triage`, where the gate takes a `question`
decision that the waiver covers, and then `finish`.

The `hostedInput` gate text names that waiver as its clearing action, next to
Finish. Without the waiver the gate stays as today.

### 6. Hosted status gate ids are reserved

`hostedOutput` refuses probe output that has a finding whose id equals a
hosted status gate id: `hosted:missing`, or `hosted:` followed by one of the
five hosted statuses. The reserved ids come from one exported list in
`workflow-state.ts`, which the hosted status branch of `reviewGates` also
uses. The refusal message names the reserved id.

- Only the exact ids are reserved. A finding id such as `hosted:note-12` is
  accepted and stays an ordinary, dismissible finding.
- The refusal follows the existing path for invalid probe output: the hosted
  record becomes `failed`, with the message as evidence and no findings. The
  only gate is then the protected `hosted:failed`, which appears once and can
  be triaged and waived.
- A state that already holds a colliding finding is not repaired. It cannot
  be triaged today and still cannot. The protected-id lookup treats the
  shared id as protected, so it never passes a final gate. The Finish probe
  cannot produce such an id, so this needs no migration.
  [confidence: 0.8 - likely]

Reserving the ids is smaller than giving the two gate types separate
identities, which would change the id format that `triage`, `waiver`, recorded
decisions, and existing tests all use.

### 7. Contract and docs

Only `skills/herdr-orchestration/references/workflow.md` changes, and only
where these behaviors need it:

- "Review every head", the sentence on a valid `blocked` outcome: `triage`
  refuses `dismiss` for it.
- The closing paragraph that says failed, timed-out, awaiting-user, waiting,
  and missing hosted gates remain explicit failed evidence: `triage` refuses
  `dismiss` for them, a matching `finish` waiver clears the hosted input gate,
  and a probe finding may not use a hosted status gate id. The existing
  sentence is kept.
- Runner table, `triage` row: `dismiss` is refused for hosted status and
  blocked-lens gates.

The review contract text is not rewritten. This file is injected into every
managed role's prompt, so the additions are three or four sentences.
`writing-skills` applies to this change before committing.

## Relationship to A1b

A1a and A1b are independent. Neither needs the other, and they may merge in
either order. A1a is useful alone because the dismiss hole exists today.

Both edit nearby code, so the second one to merge reconciles by merging
`main` into its branch:

- `workflow.ts` `hostedOutput`: A1a adds the reserved-id check; A1b changes
  the readiness check and what a refusal records. If A1b merges first, the
  reserved-id refusal follows A1b's rule for invalid probe output (the gate
  stays `waiting` with the error and ends at `timed-out`), and A1a's collision
  test expects that status instead of `failed`. If A1a merges first, A1b makes
  the same change to that test. Either way the reserved id never reaches
  state.
- `workflow-state.ts`: A1a edits the gate and question functions and
  `transition('triage')`; A1b edits the `Workflow` type, `nextStep` output,
  and the `publication` transition. The regions do not overlap.
- `references/workflow.md` and `tests/unit/workflow.test.ts`: both add text
  and cases, in different paragraphs and tests, except the runner table.

## Reuse and deviation contract

### Canonical owners reused

- `skills/herdr-orchestration/scripts/workflow-state.ts` owns gates:
  `reviewGates`, `outcomeGates`, `waiverFor`, `openQuestions`, `settled`,
  `clean`, the `gates` text table, and `phaseStep`. The dismiss rule, the
  legacy-dismiss handling, and the hosted input waiver all reuse them.
- The existing questions gate (`gates.questions`) is the stop for a recorded
  protected `dismiss`. No new gate is added.
- The existing `waiver` transition and `waiverFor` matching clear a protected
  gate. No new waiver kind or scope is added.
- `hostedOutput` in `workflow.ts` owns validation of probe output, and its
  existing refusal path records the reserved-id refusal.
- `.agents/plans/degraded-reviewer-stops.md` is the precedent: a gate that
  only a retry or an exact waiver clears, and a `triage` shortcut that is
  refused with an error naming the valid actions.

### Justified deviations

- The gate constructor returns a `protected` flag beside each id, and one
  helper returns the protected ids. Without it, the dismiss rule would have to
  match id text, which a finding id can imitate.
- `openQuestions` counts a `dismiss` on a protected gate as open. This is the
  one place that can fail closed for states triaged before the change without
  a migration.
- `hostedOutput` gains a reserved-id check. Review findings already have an id
  rule (`workflow-state.ts:1049-1050`); hosted findings had none.
- The `hostedInput` gate text names a waiver. A stop that no runner action
  clears contradicts the rule that every `awaiting-user` gate names its
  clearing action.

## Proof

All tests use real transitions with the existing fixture, fake clock, and fake
transport in `tests/unit/workflow.test.ts`.

- Unit, `triage` refusal:
  - `dismiss` is refused on `hosted:failed`, `hosted:timed-out`,
    `hosted:awaiting-user`, `hosted:waiting`, and `hosted:missing`, and on a
    blocked-lens gate in the planning phase and in the implementation phase;
  - each refusal is repeated with a waiver recorded for that gate, and is
    still refused;
  - the error names `fix`, `question`, and `waiver`;
  - `fix` and `question` on the same gates are accepted.
- Unit, ordinary findings stay dismissible:
  - a lens finding whose own id is `blocked`, under a `finding` outcome;
  - a hosted finding whose id is `hosted:note-12`;
  - the existing ordinary dismiss at `tests/unit/workflow.test.ts:2831`.
- Unit, reserved ids:
  - the exact collision: a probe result with status `failed` and a finding
    whose id is `hosted:failed`. The hosted record is `failed` with no
    findings, the evidence names the reserved id, `reviewGates` yields
    `hosted:failed` once, `dismiss` is refused, and a `question` with a
    `finish` waiver passes `assertActionGateDisposition`;
  - one case for each other reserved id on a `completed` result: refused the
    same way;
  - a `completed` result with a finding id `hosted:note-12` is recorded with
    that finding.
- Unit, a recorded `dismiss` on a protected gate. Two states are seeded by
  writing the decision into the state file: one with a blocked planning gate,
  one with `hosted:failed`. For each seeded state:
  - `nextStep` is `awaiting-user` with the questions gate;
  - `settled`, `clean`, and `assertActionGateDisposition` throw, and the
    matching transition (`handoff` for planning; `finish` and a hosted repair
    for hosted) is refused;
  - after an exact scoped waiver, all of them pass.
  The same seeded state is used for every reader, which proves they share one
  predicate. One more seeded state, with a dismissed blocked implementation
  gate, proves `publication` refuses and then passes with a waiver.
- Unit, hosted input waiver: with `hosted.status` `awaiting-user` and a
  `finish` waiver listing `hosted:awaiting-user`, the next step is `triage`; a
  `question` decision is accepted and `finish` succeeds. Without the waiver
  the next step is the `hostedInput` gate. A waiver for another gate or
  another target does not clear it.
- Unit, a seeded state holding a hosted finding with a reserved id never
  passes `assertActionGateDisposition`.
- Existing tests updated, and listed in the change request:
  - "failed, awaiting-user, and waiting hosted evidence expose exact waivable
    gates without passing": add the next-step assertion for the waived
    `awaiting-user` case;
  - "every awaiting-user gate names the supported action that clears it":
    `hostedInput` now names `waiver`.
  Execute lists any further test it has to change, with the reason.
- Contract text, in the existing workflow-reference assertions of
  `tests/unit/workflow.test.ts` or `tests/unit/agent-workflow-lifecycle.test.ts`:
  the reference names the dismiss refusal for hosted status and blocked-lens
  gates and the waiver that clears the hosted input gate.
- `writing-skills` validation of the changed `herdr-orchestration` reference,
  before committing.
- Native hooks on commit: lint and format, charter and skill validation, and
  the full unit and integration suite. No `--no-verify`.
- After merge, under separate merge authority: fast-forward the clean `main`
  worktree, then run live `pnpm ax sync` and `pnpm ax validate`.

## Delivery boundary

One final change request to `main`, published Ready by the managed
Pi/herdr-core workflow. No OpenSpec, POC, dependency change, or live runtime
sync before merge.

Forecast: 5 or 6 files and 500 to 750 changed lines, well inside the 15-file
and 1,500-line targets. [confidence: 0.7 - likely]

| File | Forecast lines |
| --- | --- |
| this plan | about 290 |
| `skills/herdr-orchestration/scripts/workflow-state.ts` | 50 to 90 |
| `skills/herdr-orchestration/scripts/workflow.ts` | 10 to 20 |
| `skills/herdr-orchestration/references/workflow.md` | 8 to 15 |
| `tests/unit/workflow.test.ts` | 150 to 320 |
| `tests/unit/agent-workflow-lifecycle.test.ts`, only if the contract-text assertion lives there | 0 to 15 |

The commit holds this plan and no other plan file. The superseded combined
plan and the A1b draft are untracked files in the worktree; Execute leaves
both untouched and does not commit them. If the measured diff exceeds 1,500
changed lines, Execute reports the size and reason as a deviation. Above 30
files or 3,000 lines the work returns to Plan.

## Follow-up plans

None is part of this change request. Each needs its own accepted plan.

- **A1b, hosted probe resilience.** `.agents/plans/hosted-probe-resilience.md`
  is a draft and has not been reviewed.
- **Gate log.** A small append-only log in workflow state: the gate key, when
  it opened, and when and how it cleared, shown in `status`. Reason: measure
  how often each `awaiting-user` gate opens, to size plan A2 and to measure
  the extra stops this plan causes.
- **Bounded-closure docs alignment.** One sentence in `AGENTS.md`,
  `instructions/AGENTS.md`, and `rules/git-and-review.md`, saying that in a
  managed Pi/herdr-core session the workflow contract's fresh head-keyed round
  replaces bounded closure. Reason: it documents existing behavior and does
  not depend on this change.

## Risks

- **Refusing `dismiss` raises user stops.** A blocked lens or a failed hosted
  gate that was dismissed before now needs a fix or a waiver. That is the
  intended trade. This plan does not measure how often it happens; the gate
  log follow-up does.
- **A hosted gate with nothing to repair has one exit.** A `timed-out` or
  `failed` hosted gate with no code defect clears only through a waiver. A
  `fix` decision there leads to a repair with no new head and the existing
  `noNewHead` stop. Re-arming a hosted gate belongs to A2.
- **In-flight workflows.** A state with a recorded `dismiss` on a protected
  gate stops at the questions gate after the runtime sync. `status` shows the
  decision, and a waiver clears it. A running orchestrator keeps the old
  contract text until restart, while the runner refuses the dismissal at once
  and names the valid actions.
- **The protected-id lookup runs `reviewGates`.** For a review phase that
  function requires a complete round. The lookup runs only when a `dismiss`
  decision exists, and decisions exist only for a triaged round, so no new
  refusal appears mid-round. The seeded-state tests cover both phase kinds.
  [confidence: 0.8 - likely]
- **Merge order with A1b.** Both plans edit `hostedOutput` and the same test
  file. The second to merge reconciles as
  [Relationship to A1b](#relationship-to-a1b) describes.
- **Prompt wording.** The workflow reference is installed into every managed
  session's prompt. Wording changes go through `writing-skills`, and the
  existing contract-text tests pin the sentences that must survive.

## Out of scope

- Every change to the Finish probe, `probeHosted`, the hosted deadline, tick
  output, and rate limits (A1b).
- A runner action that re-arms a `timed-out`, `failed`, or `awaiting-user`
  hosted gate (A2), routing of other recoverable `awaiting-user` gates (A2),
  and the scope ledger (B).
- The gate log and the bounded-closure sentences.
- Repairing a state that already holds a hosted finding with a reserved id.
- Any change to review rounds, reviewer roster, waiver matching, worker
  retries, or the watcher.
- Merge, deployment, and cleanup.
