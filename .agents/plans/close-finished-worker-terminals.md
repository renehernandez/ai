# Close finished worker terminals

## Objective

Release the PTY held by a finished Pi worker without waiting for workflow
cleanup. The observed PTY pressure came from live, idle workers, not from
ended terminal rows. End the worker with `hc kill`; keep its terminal row and
session JSONL available for recovery. [confidence: 0.94 - certain]

## Accepted scope

One atomic change to the herdr-orchestration runner, its workflow contract,
and regression tests. Cover authors, planning and implementation reviewers,
consult planners, handoff implementers, implementation repairs, and hosted
repairs. Do not change launch flags, retry policy, the watcher protocol, or
explicit `cleanup`. Do not sweep old terminal rows or include the separate
new-space change.

## Behavior and reuse

- `workflow.ts` owns worker completion. Extend `recordCompletion`, including
  its `recordReview` wrapper and the existing author, consult, and implementer
  interpretations. Stop completed workers, degraded reviewers or consult
  planners, and failed authors after `locked` saves the outcome for the same
  `running` attempt (match the terminal address as well as the status). Keep a
  failed implementer alive so a person can request a corrected report and use
  `adopt`. The winning recorder calls `stopQuietly` outside the lock. Reuse the
  address from that attempt, not a reread of its slot. Remove the pre-save kill
  from the report-error path. Stop only an identity-verified terminal that was
  observed quiet or errored; an already ended terminal needs no kill. Never
  target the current caller or recorded orchestrator. A failed kill, including
  `not_found`, does not alter the outcome, evidence, or next step, and later
  ticks do not retry it. No `hc rm`, state field, or background process is
  needed.
- In `tick`, keep the separate reviewer/consult degradation path for existing
  inspection failures and timeouts. Move its existing best-effort stop after
  the same-attempt degradation record commits, so only the winning recorder
  stops the worker. Do not add stops to active workers before timeout, unknown
  lifecycle states, no-reply or not-begun observations, or unresolved ambiguous
  delivery. Existing delivery recovery in `settleDelivery`, including
  established non-delivery and the consult-specific ambiguity timeout, keeps
  its current policy; it is not report completion or a new reason to stop a
  worker.
- `adopt` is the other owner that records an implementer completion. After a
  successful locked adoption, best-effort stop the adopted terminal if it was
  quiet and live. For each attempt newly superseded by conflict adoption,
  recheck terminal identity, quiet lifecycle, and delivery evidence before
  stopping it. Use the same caller and orchestrator exclusions as worker
  completion. Ended attempts need no stop; refused and identical repeat
  adoptions stop nothing. Keep the existing report and worktree verification,
  adoption history, and conflict rules.
- Leave `watch.ts` unchanged. `watchedAddresses` uses persisted `inFlight`
  slots, so a newly ended terminal is already out of the watch set when its
  finish event arrives. Later ticks skip settled slots for report completion;
  implementer conflict monitoring continues to read superseded attempt evidence
  as before. Keep `--outlive-parent` for workers that have not settled.
- Update the canonical `skills/herdr-orchestration/references/workflow.md`
  launch, tick, and adoption wording: in-flight workers survive a parent exit,
  and after recording completion the runner makes one best-effort stop while
  retaining the terminal row and JSONL. Keep explicit cleanup authority and
  the existing delivery recovery exceptions intact. Use the existing contract
  assertions to cover the distinction; no duplicate instruction source.

[confidence: 0.91 - certain]

## Proof

- First RED/GREEN proof in `tests/unit/workflow.test.ts`: complete a live
  implementer through `tick` using the existing fake herdr transport. At the
  `kill` call, read the state and assert that the verified head and completion
  are already persisted. Then verify an ended row, an unchanged reply, and no
  worker `rm`. Race two ticks on the same report and tick again after completion:
  one completion, one stop of that address, and the same next action as before.
- Extend the existing author, reviewer, consult, implementation-repair, and
  hosted-repair scenarios to assert one post-record stop per live completed
  worker. Cover failed authors and degraded reports, the existing degradation
  timeout, and a throwing or `not_found` kill. Drive a malformed handoff report
  through `tick`: verify it records failure without stopping the worker, then
  verify that `adopt` accepts the corrected report and stops the terminal.
  Assert no completion stop for working, unresolved ambiguous, or unflushed
  workers; no call targets the orchestrator.
- Extend the ended-adoption precedent to use a killed terminal retaining its
  JSONL. Also verify live quiet adoption stops only once after the state commit,
  and refusals do not stop a terminal. Verify conflict adoption stops a quiet
  superseded terminal once, after the save. Use the watcher fixture to feed a
  finish event after the worker leaves `watchedAddresses` and verify it does
  not queue a wake or cause a worker retry while other work remains in flight.
- Run the focused workflow unit suite and contract assertions, `writing-skills`
  validation, and the native pre-commit hook suite. Use fake terminals for the
  regression tests; no live runtime or PTY exhaustion test is required.

[confidence: 0.89 - high]

## Delivery boundary and risk

One plan and implementation in one Ready PR/MR targeting `main`, after the
required head-keyed reviews. Resolve the active AX profile and actual `origin`
through repository policy; only the selected route's hosted gates apply. No
POC, merge, deployment, or cleanup authority is implied. Forecast: five files
or fewer and fewer than 500 changed lines, within the 15-file / 1,500-line
target. A kill failure, an interruption after the save, or an unsafe or
inconclusive superseded-terminal inspection can leave a PTY in use. This keeps
completion durable and leaves existing authorized cleanup as the fallback.
A live failed implementer intentionally retains its PTY for report correction
and adoption. Adoption does not sweep previously settled attempts.
[confidence: 0.87 - high]
