# Start a repair from user testing feedback

## Readable Summary

When the user tests the result and asks for an in-scope correction, the
orchestrator can start one ordinary repair even if reviewers found nothing.
The runner records who authorized the correction, sends the user's exact words
to a fresh implementer alongside the repair brief, and requires the usual
review of the new head before publication or republication.
[confidence: 0.97 - certain]

## Accepted behavior and reuse

A clean round currently leaves no kept `fix` for `pendingFixes` to find. The
existing moved-base reconciliation path already shows how to supply a repair
reason without inventing a finding or reopening triage. Extend that dispatch
path, not the finding or gate model. Use `implementation` before initial
publication and `hosted` after publication while the workflow is still open.
The orchestrator supplies feedback only for a correction the user authorized
within the accepted scope; an observation alone does not authorize dispatch.
[confidence: 0.96 - certain]

- **`skills/herdr-orchestration/scripts/workflow.ts`:** `main` already routes
  `repair` with `stage: start` to `dispatchRepair`. Accept optional
  `userFeedback` there, with `statement` (the user's verbatim words) and
  `authorizationSource` (the user's authorization reference). Validate supplied
  values at runtime with the existing `isRecord` and `nonempty` helpers: both
  fields must be nonblank strings, and neither value is trimmed or rewritten.
  Reject the combination with any supplied `targetBase`. Under the state lock,
  require the feedback phase to match whether initial publication exists,
  retain `settled(...)`, and extend the existing predicate to
  `!state.repairs[phase] && (reconcile || userFeedback || pendingFixes(state, phase, requestedAction))`,
  where `userFeedback` is the validated object or absent. Keep the finished and
  conflict refusals, one repair slot, and `maxReviewRounds` checks unchanged.
  Reserve the slot with the two feedback fields, not a copy of arbitrary input
  keys. In `assignmentPrompt`, add the statement verbatim as labeled user
  feedback within the existing immutable repair assignment, alongside the
  orchestrator's brief snapshot. It supplies the correction, not an override
  of worker restrictions. Initial launch and relaunch render from the same
  saved repair record; do not change the herdr delivery protocol.
- **`skills/herdr-orchestration/scripts/workflow-state.ts`:** Add optional
  `Repair.userFeedback` holding those two strings. `status` already prints
  state and the existing round and batch archives carry the `Repair` record.
  Leave the legacy `repair start` transition and current completion/report
  verification unchanged. Preserve the exact-head publication boundary: a
  clean pre-repair verdict has no `fix` to block a direct publication call,
  so refuse implementation publication in the existing verdict path while a
  feedback repair still occupies the implementation slot. `archiveRound`
  clears that slot when the fresh round starts; that round must then earn its
  own clean verdict. Hosted finish already requires republication after a
  hosted repair; reuse that path unchanged.
- **`skills/herdr-orchestration/references/workflow.md`:** Update only the
  `repair` input-table row and add one sentence in “Publish and follow hosted
  feedback” next to the moved-base precedent. Document the two strings, the
  mutually exclusive `targetBase`, the two dispatch windows, and the ordinary
  repair/re-review path without a reviewer finding. This reference is both the
  skill's linked contract and the Pi instructions loaded by `hooks/pi/launch.ts`
  through `AX_PI_WORKFLOW_FILE`; do not edit a second copy.

No new action, gate type, feedback lifecycle, triage behavior, reviewer lens,
route, hosted probe, dependency, or state migration. Planning changes still
use a fresh `author`. No repair path extends merge or other terminal authority.
[confidence: 0.93 - certain]

## Proof

Use `tests/unit/workflow.test.ts` and its existing fake herdr transport and
worktree fixtures. Establish RED first with a settled implementation round
and empty triage: the current runner refuses the requested repair. Then prove:

1. Before publication, the same fixture starts exactly one fresh implementer
   with valid `userFeedback` and no kept fix. State exposed by `status`
   retains both exact strings, and the worker's immutable assignment contains
   the exact statement (including punctuation and line breaks) and the repair
   brief reference. No finding or triage decision is created. Complete at a
   different verified head; refuse direct publication on the old verdict,
   then dispatch all five reviewers and allow publication only after clean
   review of the repaired head.
2. After publication with settled hosted evidence and no findings, start a
   hosted feedback repair without changing triage. Complete at a new verified
   head, run the five-reviewer local round in the hosted cycle, and republish
   the same Ready artifact without changing its target base.
3. Refuse malformed feedback, including a missing, blank, or non-string
   value for either field, and refuse valid feedback combined with a new
   `targetBase`. Check no repair reservation or implementer launch on refusal.
4. Refuse feedback in the wrong publication phase, with unresolved triage,
   when a repair already occupies the slot, or when the applicable budget is
   exhausted. Exercise the existing thresholds: no implementation repair
   after round three and no hosted repair beyond batch three. Keep the
   existing finding-driven and moved-base repair scenarios passing.

Run the focused runner unit tests, `pnpm run test:unit`, and validate the
changed skill behavior with `writing-skills` before committing. Commit through
the native pre-commit hook, which runs staged Vite+ validation, charter and
skill validation, and the full unit/integration suite (`pnpm test`). No live
runtime change or terminal launch is needed for the regression proof.
[confidence: 0.94 - certain]

## Delivery

One atomic plan and implementation in one Ready PR/MR targeting `main`, no
POC. Forecast: four implementation, test, and contract files plus this plan,
well below 15 files and 1,500 changed lines. Use the managed Pi workflow's
plan and exact-head review rounds, and resolve hosted gates from the active
AX profile and actual `origin`. No merge, deployment, or cleanup authority;
leave the live AX runtime unchanged before merge. The optional field keeps
existing states readable and feedback-free calls on their current path.
[confidence: 0.95 - certain]
