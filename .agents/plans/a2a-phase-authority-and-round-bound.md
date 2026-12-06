# A2a-1: phase authority from state and a safe `continuation`

## Objective

Plan A2a-1 for the managed Pi/herdr-core runner. Today a phase-scoped
`continuation` refuses the next phase's `review` or `repair`, and a
`continuation` can archive a completed handoff, a live worker, a verified
report that no action has consumed, or an unrepublished hosted repair head.

- **D1.** Phase order comes from state; the three `allowedPhases` refusals go.
- **D3.** A `continuation` never clears a completed handoff, live work, an
  unconsumed verified report, or a hosted repair head that is not yet
  republished. It clears a failed implementer slot only when its attempts have ended and no
  report or unresolved delivery conflict still needs recovery.

## Scope

The a2-scope standing order (amended): D1 and D3 here; five reviewers and
head-keyed rounds unchanged; a missing or degraded reviewer never passes.

Safe intermediate state: the round bound stays 3 for every phase and hosted
batch, and extending a loop still needs a user-authorized `continuation`. No
order field, triage field, bound text, or gate text changes.

Follow-ups, each its own plan and change request: **A2a-2 (D2)**, an order's
typed `roundLimit` that extends a local loop without `continuation` while
every unwaived `fix` is critical and in scope; and **A2b (D4)**, gate routing
for the one-report conflict, quiet failed worker, and ambiguous implementer.

Non-goals: a new action, state field, or migration; dispatch from `tick`; the
roster, waiver matching, and delivery recovery; merge, deployment, cleanup.

## Behavior

### D1. Phase order comes from state

- The `review` dispatch, the repair dispatch, and the legacy `repair`
  transition stop reading `allowedPhases`. Their other checks stay.
- `allowedPhases` only selects what a `continuation` resets.
  `currentAuthorization` stays as the batch record with its other uses.

### D3. `continuation` refusals

An exact repeat of an applied `continuation` stays a no-op and is checked
first. The four rules below run next, before the input and head checks, in
this order; the first that applies wins. Each leaves state unchanged,
`history` included. `transition` owns the order and every refusal text.

1. **Blocking work in flight, any scope.** `blockingInFlight(state)` is
   nonempty. The refusal lists the names and names `tick`. A running consult
   alone does not refuse.
2. **Implementer delivery gate, any scope.** An implementer slot (`handoff`,
   `implementation-repair`, `hosted-repair`) that rule 1 left `ambiguous`,
   `undelivered`, or `conflict`. The refusal reuses `gates.ambiguous`, the
   `retry-launch` detail from `deliveryStep` or `gates.spent`, and
   `gates.conflict(name, conflictReports)`.
3. **Work not consumed.** Three cases, in this order:
   - **Repair report, any scope.** A repair slot whose session is `complete`
     while the slot is `started`: names `repair` with stage `complete` for
     the reported head.
   - **Failed implementer slot that the reset removes.** `handoff` under a
     `planning` scope, `implementation-repair` under a scope with
     `implementation`, and `hosted-repair` under every scope. The
     [slot verifier](#d3-slot-verifier) decides. `adoptable` names `adopt`
     with the worker, terminal address, branch, and head. `unobservable`
     names `tick` and carries the verifier's reason. Only `none` proceeds.
   - **Hosted repair head not republished.** `repairs.hosted` is `complete`
     with a head other than `publication.head`. While `nextStep(state)` is
     `changed`, every scope is refused and the refusal names that step:
     local `review` of the head first, then the loop's triage, repair, and
     republication. Once the local loop stops at an `awaiting-user` gate
     such as the bound, only a scope without `implementation` is refused,
     naming an `implementation`-scoped `continuation`, which drops
     `publication` and the round so the worktree head is reviewed again.
4. **Planning scope after a completed handoff.** The refusal says the handoff
   is kept, that a scope without `planning` continues this workflow, and
   that replanning needs a new accepted plan in a new workflow.

Not refused: a `failed` slot whose verifier outcome is `none`, or that has no
recorded terminal address, deleted as today; a `failed` slot the scope keeps;
a completed implementation repair whose head is not yet reviewed; a repair
that reported no new head; the local bound; hosted batch exhaustion; a
planning scope with no handoff slot. Existing gate texts are unchanged.

### D3. Slot verifier

One fail-closed verifier in `workflow.ts` owns "adoptable". `adopt`'s
read-only verification moves into it with its checks and texts unchanged, and
`adopt` calls it, so `adopt` behaves as before. For one failed or ambiguous
implementer attempt it returns exactly one of:

- `adoptable`, with branch and head: every `adopt` check passed.
- `none`: no late receipt needs recovery and `adopt` cannot record a report.
  The row is `not_found`, the ended attempt was already adjudicated, or the
  terminal has ended and readable session and worktree evidence rules out adoption.
- `unobservable`, with the failing check's text: everything else. Any live
  terminal that is not `adoptable`, quiet ones included, and any terminal,
  session, or worktree read that fails after three attempts.

A quiet live attempt is never `none`: it can still write a report or touch
the worktree. The refusal gives reply completeness and requires terminal
end; the orchestrator escalates to the user, and A2b may route it.

`workflow-io.ts` keeps one reply reader under `lastReply`, whose signature,
texts, and errors stay unchanged. For `continuation`, a reply is complete
when no tail was dropped, the reply is the final entry, and any report
begin marker has its end marker. A predicate recognizes `hc get` `not_found`.

`continuation` binds transport and worktree readers to `transition`'s optional
async verifier (not JSON input). Under `locked`, after earlier checks pass,
`transition` verifies each failed slot with an address that the reset removes,
then refuses or resets in the same lock hold. Without a verifier, it refuses.
The lock protects state, not terminals: check earlier attempts before offering
adoption, and read late receipt after observing terminal end or absence.
`syncWatcher` and `cleanup` also observe under `locked`. The verifier neither
writes nor stops terminals.

### D3. Kept state and head continuity

- An `implementation` or `hosted` scope keeps the planning round, verdict,
  and handoff slot in any status, as today. A scope with `implementation`
  still removes the implementation round with its triage and repair, so the
  next review binds the worktree head and needs no fresh-target evidence.
- A hosted-only scope preserves what admits the next implementation review:
  the round, its decisions, assessments, and waivers, and
  `repairs.implementation`. It resets only the hosted triage,
  `repairs.hosted`, `hosted`, `hostedMonitor`, and `priorRounds.hosted`.
  That restarts batch numbering at 1, so it also sets the kept round's
  existing `cycle` to 0 and drops `priorRounds.implementation` entries with
  a nonzero cycle; the archived batch keeps both. A later hosted repair head
  then satisfies `freshTarget`, `latestHead` returns it, `nextStep` names
  its `review`, and the round count starts at 1. [confidence: 0.8 - likely]
- No state field is added. The expected head of a `planner-v2` state is the
  first defined of:
  1. `latestHead(state)`, unchanged.
  2. The carried head: `currentAuthorization.expectedHead`, when the current
     batch's scope excludes `planning`, the batch it archived (the last
     `history` entry) holds a `complete` handoff, and the value differs from
     the kept planning fingerprint.
  3. A `complete` handoff's report head.
  4. The planning fingerprint, only when no `complete` handoff exists.

### Contract text

Update the managed workflow reference's continuation scope and recovery rules.
Keep "three rounds" and "three hosted repair batches".

## Reuse and deviations

Reuse the existing gate and next-step helpers, head selection, report parser,
terminal lifecycle, and reply reader. Share report verification with `adopt`
and late receipt detection with `tick`; ended adjudicated reports do not
block another reset.

## Proof

Unit tests in `tests/unit/workflow.test.ts` through the real entrypoints and
the existing fixture. Each refusal case also compares state before and after.

1. Reported failure (fails on current source): planning-only `continuation`,
   clean planning round, accepted handoff, then implementation `review` is
   accepted.
2. D1: a planning-scoped authorization starts an implementation repair; an
   implementation-scoped one starts a hosted repair.
3. Rule 1: a `running` handoff and both repairs, an `ambiguous` handoff
   within the timeout, a `running` reviewer, and a pending hosted probe each
   name `tick`. A `running` consult alone does not refuse.
4. Rule 2: each `gates.conflict` text, `gates.ambiguous` past the timeout,
   and `retry-launch` then `gates.spent` for an `undelivered` repair.
5. Rule 3, repair report: for both repair kinds a tick-recorded report with
   the slot `started` names `repair` `complete`; afterwards it is accepted.
6. Rule 3, verifier, each for a failed handoff under a planning scope, a
   failed implementation repair under an implementation scope, and a failed
   hosted repair:
   - `adoptable`: refused naming `adopt` with worker, address, branch, and
     head; state unchanged; `adopt` with those values then succeeds.
   - `unobservable`: a live terminal with unknown status and a transport
     failure on `hc get` each name `tick`; state unchanged.
   - `none`: on an ended terminal, a complete malformed reply, a report at
     another head, and a provider-error turn each archive the slot, as
     does a `not_found` row. On a quiet live terminal the same three
     replies each name `tick` with the must-end reason; state unchanged.
   - Handoff only, quiet terminal: a partial report (a dropped last line,
     and `AX_REPORT_BEGIN` with no end), a delayed report, no reply, a
     session-read failure, and a wrong cwd each name `tick`; partial and
     no-reply are accepted once ended. A slot with no address is accepted.
   - Resume: a quiet handoff with a complete malformed reply is refused;
     its worker then appends a valid report, and `continuation` names `adopt`.
   - Kept without verifying: a failed handoff under an implementation
     scope; a failed implementation repair under a hosted-only scope.
   - Freshness: for one failed terminal, the fake transport serves a
     malformed reply until `<state>.lock` exists and a valid report
     afterward. The `continuation` names `adopt`, state is unchanged, and
     `adopt` then succeeds. `transition` with no callback is refused.
7. Hosted repair head: refuse until review and republication. At the local
   bound, only an implementation scope applies and carries the repair head.
8. Hosted-only reset: cover batch exhaustion, a no-new-head repair at cycle
   1, and a repeated reset bound to the published head. A new hosted repair
   head admits review at round 1. Before publication, preserve an unreviewed
   implementation repair and the review and triage that admit its next round.
9. Completed handoff: refuse planning reset but admit implementation review.
10. Implementation reset: at an unreviewed repair head, a no-new-head repair,
    or the round bound, accept `latestHead` and admit a new review.
11. Head selection: accept the handoff head or successive carried head until
    a newer round supersedes it; never prefer the planning fingerprint.
12. Preserve existing refusal, `adopt`, and `lastReply` tests. Regress late
    receipt without a report and an ended, adjudicated report at a later head.
13. Run contract assertions, `writing-skills`, and native pre-commit hooks.
    After merge with separate authority, fast-forward clean `main`, then run
    live `pnpm ax sync` and `pnpm ax validate`.

## Delivery

One Ready change request to `main` with this plan. No OpenSpec, POC, dependency
change, runtime sync before merge, or new source file. Cap: 15 files, 1,500 lines.

## Risks

- A live failed slot can need user intervention to end; unreadable evidence
  can require terminal-row removal. A2b may route failed-slot gates.
- Verification holds the state lock; concurrent calls may time out and retry.

## Rollback

A revert is not state-safe. The earlier runner reads every state this one
writes, but it refuses work this runner admitted and again discards what
this runner keeps. Affected states, found with `status`: `allowedPhases`
lacks `implementation` while `handoff` exists, or lacks `hosted` while
`publication` exists. On the earlier runner, never run a planning-scoped
`continuation` once a handoff exists, any `continuation` over a failed
repair, or a hosted-only one after publication; escalate to the user.

Procedure: before reverting, run `status` on each live workflow. Finish each
affected one on this runner or run `cleanup` under the user's cleanup
authority; otherwise escalate it first. Then revert the merge commit on
`main` and run `pnpm ax sync` and `pnpm ax validate` from clean `main`.
