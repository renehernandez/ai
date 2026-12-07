# A2c: round-limit orders and adoption gate routing

## Readable Summary

After the user accepts a plan, the managed Pi/herdr-core runner still stops
for things that need no new human decision. This plan removes two groups of
those stops, in one MR, in this order:

- **D2.** A standing order may carry a typed `roundLimit` of 4 or 5. A local
  review loop then runs past round 3 without `continuation`, but only while
  every open fix of the current round is triaged critical and in scope.
- **D4.** When the runner can already verify which implementer session to
  adopt, the next step names `adopt` with its exact input instead of stopping
  at a user gate. An ambiguous implementer whose terminal row is gone is
  decided at once instead of waiting for the timeout.

The review contract is unchanged: five reviewers, head-keyed rounds, three
rounds by default, three hosted repair batches. `tick` still only observes.
No runner action, watcher, retry layer, or state migration is added.

## Outcome: stops removed and kept

Criterion: after acceptance, the user is needed only for a new human
decision, a credential, a risk acceptance, or ownership or evidence that
stays uncertain past the bounded recovery budget.

| Today | After |
| --- | --- |
| Round 3 with open fixes always stops for `continuation` | Rounds 4 and 5 run under a `roundLimit` order while all open fixes are critical and in scope |
| Failed implementer with a later valid report: read `status`, assemble `adopt` input by hand | A later `tick` records the verified report; next step is `adopt` with worker, address, branch, head |
| Conflict with exactly one matching report: `awaiting-user` | `changed: adopt` with the same four values |
| Conflict gate can name an `adopt` that then refuses (unchanged reviewed head, wrong route, stale result) | Gate counts only reports `adopt` would accept, and a stale result is cleared |
| Ambiguous worker whose row is `not_found`: undecided until the timeout | Undelivered (automatic `retry-launch`) or failed on the first evaluation past the queue window |

Kept user stops: plan acceptance; a conflict with two or zero matching
reports; a spent retry; the review bound with a non-critical, out-of-scope,
or unclassified open fix, or at the ceiling of 5; a repair with no new head;
the hosted batch cap; a degraded reviewer past its retry; real questions;
hosted input; a failed implementer with no verified report.

Honest limit: a `failed` slot is not in flight (`workflow-state.ts:722-731`),
so the watcher stops and the stored report appears only on a later tick. D4
removes the `status` read and manual `adopt` input, not that stop.

## Evidence and reuse contract

All paths are under `skills/herdr-orchestration/scripts/`.

| Concern | Canonical owner today | Use |
| --- | --- | --- |
| Effective orders | `effectiveOrders`, `workflow-state.ts:547-554`; `order`, `:1915-1936` | Extend with the typed field |
| Round count, bound constant | `roundCount` `:501-509`; `maxReviewRounds` `:492` | Reuse; add a separate hosted constant |
| Open fixes | `pendingFixes` `:797-807` | Derive from the new list |
| Bound sites | `phaseStep` `:982-992`, `:1010-1014`, `:1027-1031`, `:1038-1040`; `dispatchReview` `workflow.ts:452-455`; `dispatchRepair` `workflow.ts:1801-1806` | Route through one admission function |
| Gate texts | `gates`, `workflow-state.ts:809-838` | Edit in place |
| Delivery routing | `deliveryStep` `:840-869`; `gates.failed` sites `:994`, `:1052` | Add the `adopt` route |
| Adoptability | `verifyImplementerAttempt`, `workflow.ts:1390-1489`; `adopt`, `:1523-1658` | Reuse; one additive discriminator |
| Conflict observation | `observeConflict`, `workflow.ts:2421-2468` | Rebuild on the verifier; delete its pre-pass |
| Worktree comparison | `sameTree`, `workflow.ts:1384-1387`; `WorktreeState` | Reuse for the conflict evidence |
| Conflict relaunch | `retryLaunch`, `workflow.ts:1661-1756` | Admit and commit on the conflict evidence |
| Delivery verdict | `deliveryVerdict` `workflow-state.ts:693-712`; `evaluateDelivery`, `settleDelivery` `workflow.ts:2287-2377` | Map an absent row to `ended` |
| Absent row | `terminalNotFound`, `workflow-io.ts:153-166` | Reuse |
| Attempt archive | `supersede`, `workflow.ts:356-374` | Reuse unchanged |

Verified facts the design depends on:

- `tick` does nothing for a `failed` slot today (`workflow.ts:2161`), and a
  failed implementer's terminal is left alive (`workflow.ts:1110`).
- For a quiet live terminal whose reply does not verify, the verifier
  returns `unobservable` (`workflow.ts:1470-1487`), the same kind it returns
  for a read failure. Callers cannot tell them apart today.
- The verifier inspects the terminal itself, returns `none` for a
  `not_found` row when no expected head is given, and rejects a terminal
  that is not quiet or ended (`workflow.ts:1403-1436`). It therefore covers
  everything the `observeConflict` pre-pass (`:2437-2449`) decides.
- `conflictReports` is routing state: its presence ends monitoring
  (`workflow-state.ts:729`), `deliveryStep` reads it (`:846-850`), `adopt`
  requires the address in it (`workflow.ts:1572`), and `retry-launch` admits
  an empty list (`:1693`). The locked writes of `adopt` (`:1597-1601`) and
  `retry-launch` (`:1725-1737`) re-check only status and address.
- The verifier memoizes its worktree read per call (`:1446-1447`), so two
  sessions of one conflict can be judged against different heads, and
  `retry-launch` takes its conflict baseline from a further read (`:1717`).
- The authored-plan branch (`workflow-state.ts:1027-1031`) names `review`
  with no bound check, while `dispatchReview` refuses at the bound. The
  planning decisions still exist then; `archiveRound` runs in
  `dispatchReview`.
- `tick` prints its own `recorded` lines (`workflow.ts:2591-2596`), and
  `supersede` archives every field outside `slotFields`, so the new slot
  field needs no key filter or archive change.
- `requireContinuationSafe` rethrows a `changed` delivery step as
  ``Run `<action>`: <detail>`` (`workflow-state.ts:1683-1686`) and still
  verifies failed slots live (`:1699-1733`). Both stay.
- The watcher ticks every 5 minutes unless a tick ran within that interval
  (`watch.ts:23`), so the first evaluation past the 60-second queue window
  needs no watcher change. [confidence: 0.8 - likely]

Deviations from pure reuse: the verifier's `unobservable` result gains one
optional `cause` (D4.3), which `adopt` and `continuation` ignore; and the
slot gains one `conflict` record (D4.2).

## D2 behavior

### Order field

- `order` `add` and `amend` accept optional `roundLimit`. It must be the
  integer 4 or 5; any other value refuses with state unchanged. `retire`
  refuses a `roundLimit`.
- The value is stored on the `StandingOrderChange`; `effectiveOrders` returns
  it. An `amend` replaces the whole order, so an `amend` without `roundLimit`
  removes it. `retire` removes it.
- The limit in force is the highest `roundLimit` among effective orders, or 3
  with none. The runner never reads `constraint` prose. `ordersBlock` and
  worker prompts are unchanged.

### Triage classification

- A `fix` decision may carry `severity` (`critical` or `noncritical`) and
  `scope` (`in` or `out`). `triage` refuses any other value, and refuses
  either field on a `dismiss` or `question`. Input without them stays valid.
- Hosted triage accepts the fields; they do not affect the hosted cap.
- The runner cannot verify criticality. The controls are the ceiling of 5,
  reviewer-issued finding IDs only, and visibility (below).

### One admission function

`workflow-state.ts` owns both:

- `unwaivedFixes(state, phase, requestedAction)`: the `fix` decisions with no
  matching waiver. `pendingFixes` becomes its `.length > 0`.
- `roundAdmission(state, phase)` for `planning` and `implementation`, with
  the requested action `handoff` or `publication`. It returns `limit`,
  `exhausted`, `reason`, and diagnostic detail naming the order that supplied
  the limit.
  - The limit is the order limit only when the current round's unwaived fixes
    are nonempty and every one is exactly `critical` and `in`. Otherwise it
    is 3. A missing or malformed classification fails closed to 3.
  - `exhausted` is `roundCount(state, phase) >= limit`.
  - `reason` is `default` (no order), `extended`, `not-critical` (an order
    exists but a fix does not qualify), or `ceiling`.

Every local bound site reads it; none compares with `maxReviewRounds`:

1. `phaseStep` implementation repair (`:982-992`) and planning revision
   (`:1038-1040`).
2. `phaseStep` repaired-head review (`:1010-1014`) and authored-plan review
   (`:1027-1031`, only when a planning round already exists). When exhausted,
   each returns the bound gate instead of a `review` the dispatch would
   refuse. This covers an order retired, or a fix reclassified, after the
   repair or the author started.
3. `dispatchReview` for a later round, before `archiveRound`, through
   `requireRoundAdmission`.
4. `dispatchRepair` for `implementation`, through the same helper.

`dispatchAuthor` still gets no bound check. Local rounds on a hosted repair
head use the same function, because `roundCount` counts per cycle. The hosted
batch cap moves to its own constant with value 3 at `workflow-state.ts:986`
and `workflow.ts:1804`; no order changes it.

### Gate and step texts

- `gates.bound` takes the admission and states the limit and reason.
  `not-critical` lists each open fix with its classification and names
  `triage` again, an exact `waiver`, or a user-authorized `continuation`.
  `ceiling` and `default` name `continuation`; `default` adds that a
  `roundLimit` order can extend the loop. The hosted text states the fixed
  cap of 3 batches.
- `gates.noNewHead` says a round limit does not apply and names
  `continuation`.
- A step admitted past round 3, and each refusal in `dispatchReview` and
  `dispatchRepair`, names the round, limit, order ID, and classifications.

## D4 behavior

### D4.3 Verifier discriminator (owner of each attempt's observation)

`verifyImplementerAttempt` stays the only reader of an attempt's terminal,
session, and worktree: one terminal snapshot per attempt per call. Its
`unobservable` result gains optional `cause`:

| `cause` | Set when |
| --- | --- |
| `not-quiet` | The terminal was read and its lifecycle is not quiet or ended |
| `no-report` | The terminal is quiet and live, and either its route check failed, or the session and worktree were read and the reply holds no adoptable report |
| absent | Anything else: a failed terminal, session, or worktree read, an address mismatch, an unrecognized state, late receipt by an undelivered attempt |

`no-report` requires a successful worktree read, as the ended branch already
does. A quiet terminal with a partial reply is `no-report`; every tick
recomputes, so a completed reply is picked up later.

### D4.1 Stored adoptable record

- Implementer slots gain optional `adoptable: {agentId, branch, head}`.
- On each `tick`, for an implementer slot that is `failed` with a terminal
  address, or still `ambiguous` after `settleDelivery`, the runner calls the
  verifier without an expected head. One rule decides the record:
  - `adoptable`: store it; one line, only when the stored value changes.
  - `none`, or `unobservable` with any `cause`: delete it; one line, only
    when one existed. The step returns to the current gate.
  - `unobservable` without `cause`: leave it and print nothing, so a
    transient read failure does not flap.
- The write happens under the state lock and only if the slot's status and
  address still equal the observed ones, as `adopt` guards its write.
- `settleDelivery` and `adopt` delete the record when they change the slot.
  Relaunch archives the live attempt without restoring a cleared record.
- Routing: `deliveryStep` for an `ambiguous` implementer, and the two
  `gates.failed` sites, return `changed: adopt` naming worker, address,
  branch, and head while a record with the slot's address exists. Otherwise
  the current gate stays. `gates.failed` adds that a `tick` after the worker
  corrects its report records it.
- `adopt` re-verifies everything and remains the only recorder of a
  completion.

### D4.2 Conflict evidence: one observation, one comparison

`observeConflict` becomes a read-only function over the slot and its
`conflict` attempts. It has no terminal inspection of its own and no
first-result cache. Each evaluation creates one memoized worktree reader,
reads it once itself, and passes it to every verifier call, so all sessions
are judged against one branch and head. It calls the verifier once per
session and classifies:

| Verifier result | Class |
| --- | --- |
| `adoptable` | report |
| `none` (includes a `not_found` row) | ineligible |
| `unobservable`, `cause: no-report` | ineligible |
| `unobservable`, `cause: not-quiet` or absent | waiting |

The observation is complete when the worktree read succeeded and no session
is waiting. The route checks and the rule that a repair report must name a
new head now apply, so a counted report is one `adopt` would accept.

A complete observation yields one comparable value: the sorted report
addresses, the observed `WorktreeState`, and the sorted addresses of all
conflict participants. The slot stores it as one `conflict` record with
`reports`, `tree`, and `roster`. `sameConflict(slot, evidence)` compares the
stored record and checks that the current participant addresses still match
the observed roster. Missing evidence never matches.

Only `tick` writes the evidence, on every tick while the slot is `conflict`:

- Complete: write `conflict` and set `adoptable` only when exactly one
  report exists. Record a change only when `sameConflict` is false or
  `adoptable` changed.
- Incomplete: delete the evidence and record. The slot is in flight again,
  so no step names a stale `adopt` or `retry-launch`. One line when something
  was cleared; an absent-`cause` reason is printed as today's inspect failure is.

Routing: with exactly one report and a record for that address,
`deliveryStep` returns `changed: adopt` with the four values. Two or zero
reports keep `gates.conflict`. An earlier-runner slot with only
`conflictReports` stays in flight until the next tick reobserves it.

`adopt` and `retry-launch` on a conflict share one fail-closed rule and no
other conflict guard:

1. Admission: compute the evidence once, outside the lock. Require it
   complete and `sameConflict` with the slot in the state the action read.
2. Commit: inside the existing locked callback, beside the status and
   address check, require `sameConflict(target, evidence)` for the same
   value.

A failure at either point refuses with nothing recorded and no launch, and
names `tick`, which rewrites or clears the evidence. No user stop is added:
the step after that tick is whatever the fresh evidence routes to.

- `adopt` requires the named address in the evidence, and an
  `authorizationSource` for two or more reports. Its expected-head verifier
  call (`:1580-1588`) receives the observation's reader, so it checks the
  same head.
- `retry-launch` requires zero reports. Its baseline and the "Observed
  worktree" prompt line use `conflict.tree`; there is no separate conflict
  worktree read. The non-conflict baseline check is unchanged.
- `adopt` deletes the conflict and adoptable records; `supersede` archives
  the conflict evidence with the attempt.

### D4.4 Removed-row regression

One conflicted terminal is `not_found`; the remaining repair session is quiet
and reports the unchanged reviewed head. Result: zero reports and
`awaiting-user` naming `retry-launch` with an `authorizationSource`. That
action reserves a fresh attempt whose baseline is the recorded
`conflict.tree`. Covered for `implementation-repair` and `hosted-repair`.
`continuation` is not substituted and the relaunch is not automated.

### D4.5 Ambiguous worker with an absent row

- `evaluateDelivery` treats structured `not_found` as lifecycle `ended` with
  no turn advance; receipt still comes from the session JSONL.
- No digest past the queue window: `undelivered`, then the existing automatic
  `retry-launch` or `gates.spent`.
- Digest received: the slot records `failed` (implementer, author) or
  `degraded` (reviewer, consult) per `capabilities`, never `running`.
- An errored or unknown lifecycle and a transport error stay undecided and
  reach `gates.ambiguous` after the timeout. Its text names those causes and
  no longer names `adopt`; the record route does.

## Out of scope and later cleanup

- Splitting `verifyImplementerAttempt` into observation, adopt, and reset
  policies, and moving the continuation branch into `applyContinuation` (the
  Nitro structural findings). Execute returns to Plan if conflict reuse needs
  more than the one `cause` field.
- `publicationIdentity` and other hosted-probe cleanups.
- A bound refusal inside `dispatchAuthor`.
- A `running` implementer whose row is removed stays in flight
  (`workflow.ts:2175-2181`).
- Tick-side dispatch or adoption, a new action, watcher changes, the roster,
  waiver matching, merge, deployment, cleanup.

## Delivery shape

One atomic plan and one Ready MR to `main` on GitLab `origin` (never the
`github` remote). No OpenSpec, POC, dependency change, or new source file.

Size exception (standing order `a2c-size-exception`): up to 15 files and
3,000 changed lines, above the 1,500-line repository target. Splitting is
unsafe because D2 and D4 both edit `gates`, `deliveryStep`, `phaseStep`, and
the same test fixture; two MRs would conflict or ship a half-edited gate
table. Forecast: 2,500 to 3,000 lines, mostly tests. The round-3 evidence rule
adds about 40 source and 120 test lines; it replaces the round-2 guards and
their tests rather than adding to them, and the pre-pass, the cache, and the
extra conflict read are deleted. The top of the range is the limit, so the
stop rule below, not this forecast, is the control.
[confidence: 0.5 - plausible]

Expected files (7, at most 9):
`skills/herdr-orchestration/scripts/workflow-state.ts`, `workflow.ts`,
`skills/herdr-orchestration/references/workflow.md`,
`tests/unit/workflow.test.ts`, `tests/unit/skill-rule-eval-contract.test.ts`,
`tests/unit/pi-enforcement.test.ts`, this plan, and possibly
`skills/herdr-orchestration/SKILL.md` and `workflow-io.ts`.

Seam: implement and commit D2 first, then D4. Stop rule: Execute measures the
effective diff after D2, after the D4 source change, and before the final
commit. It returns to Plan, without trimming required tests, if the diff
would pass 3,000 lines or 15 files.

Hosted gates (standing order `a2c-nitro-ci-precedent`): this project has no
CI config, so the Nitro probe runs with `ci-policy required`, and `finish`
needs the user's exact waiver of `hosted:awaiting-user` on the exact head, as
for MR !287 and !289. Merge needs separate authority.

## Verification

Unit tests in `tests/unit/workflow.test.ts` drive the real entrypoints with
the existing fixture and fake transport. Each refusal compares state before
and after.

D2 (`order`, `triage`, `review`, `repair`, `author`, `tick`):

1. With a `roundLimit: 5` order and all fixes `critical`/`in`, rounds 4 and 5
   dispatch with no `continuation`. The same for planning with an author,
   and for a hosted repair cycle.
2. Round 4 is refused, and the step is the bound gate, for each of: no order;
   a `noncritical` fix; an `out` fix; an unclassified fix; a retired order;
   an `amend` that dropped the field. Round 6 is refused at the ceiling. With
   limit 4, round 5 is refused.
3. Two orders: the higher limit wins. Waiving the only non-critical fix
   admits the round.
4. `order` refuses 3, 6, `"5"`, and a `roundLimit` on `retire`; `triage`
   refuses an invalid value and a classified `dismiss`.
5. The hosted batch cap stays 3 under a `roundLimit: 5` order.
6. Gate and step texts name the reason, order ID, and classifications.
7. A repair completed before its order is retired gets the bound gate, not a
   `review` step.
8. Planning revision at round 3 under an order: the order is retired while
   the author runs, and again after its plan is recorded. In both cases the
   step is the bound gate, not `review`, and `dispatchReview` refuses.

D4 (`tick`, `adopt`, `retry-launch`, `continuation`):

9. Two-step failed slot, for handoff and both repairs: a tick records
   `failed`; the worker appends a valid report; the next tick prints one line
   and the step is `adopt` with the four values; `adopt` with exactly those
   values succeeds. A third tick prints nothing.
10. Record lifecycle: after it is stored, the worktree head moves; the next
    tick removes it with one line and the step is the failed gate. It is also
    removed on `none` and on a non-quiet terminal, kept on a transport
    failure, and removed by `adopt`. `retry-launch` does not restore a record
    cleared when non-delivery was established. `continuation` still refuses
    naming `adopt`.
11. One-report conflict: `changed: adopt`; adoption succeeds. A second valid
    report appearing before `adopt` refuses it naming `tick`. An
    earlier-runner state with only `conflictReports` stays in flight and
    refuses `adopt` and `retry-launch` until a tick records `conflict`.
12. Stale result at admission: the peer becomes non-quiet. `adopt` (one
    report) and `retry-launch` (zero reports, also with an unreadable
    session) refuse with state unchanged and no launch. The next tick clears
    `conflict` and `adoptable`; the slot is in flight and no step names
    `adopt`.
13. Evidence changed between admission and the locked commit, for `adopt`
    and for `retry-launch`: the injected fake changes a terminal and runs a
    real `tick` during the action's last admission read. Admission passes on
    the state it read; the commit refuses naming `tick`; state equals the
    tick's result, with no completion, history entry, supersede, or launch.
    A changed head or a late-receiving peer joining the conflict between
    admission and commit also makes both actions refuse naming `tick`, even
    with unchanged report addresses. Neither action records or launches
    anything. No production test hook is added.
14. One head per evaluation: the fake worktree returns head A, then head B;
    one session reports A and the other B. The reader is called once, only
    the A report counts, and `conflict.tree` holds A. Wrong route and
    unchanged reviewed head are not counted. The fake transport records one
    terminal inspection per session per observation.
15. After a conflict `retry-launch`, the new baseline and the prompt line
    equal the recorded `conflict.tree`, with one worktree read in the action.
16. D4.4 for both repair kinds, ending with a reserved fresh attempt.
17. D4.5: absent row without digest becomes `undelivered` and the step is
    `retry-launch`; with digest, `failed` for an implementer and `degraded`
    for a reviewer; an errored terminal still reaches `gates.ambiguous`.
18. Existing `adopt`, conflict, delivery, and `continuation` tests pass with
    only the intended text changes.

Contract and tooling:

19. Update `references/workflow.md`: the bound paragraphs, the `order`,
    `triage`, `adopt`, `retry-launch`, and `tick` descriptions, and delivery
    recovery. Update the assertions in `skill-rule-eval-contract.test.ts` and
    `pi-enforcement.test.ts`.
20. Run `pnpm run test:unit` and `pnpm run lint-format`, then
    `writing-skills` on the changed reference, then commit through native
    pre-commit hooks.
21. After merge under separate authority: fast-forward clean `main`, then
    live `pnpm ax sync` and `pnpm ax validate`.

## Risks

- The orchestrator can misclassify a fix as critical. The cost is capped at
  two extra rounds of five reviewers, and every extended step shows the
  classifications.
- A cleared conflict result puts the slot back in flight. A peer that never
  becomes quiet keeps it there, as a never-quiet conflict does today; no new
  user stop is added, and none is removed for that case.
- A report flushed, or a worktree moved, after a conflict gate is seen only
  on the next tick; `adopt` and `retry-launch` then refuse naming `tick`.
  Because `sameTree` includes uncommitted files, a worktree that keeps
  changing keeps refusing; that is the intended fail-closed result.
- The evidence check is optimistic, not a lock across reads: a change after
  the locked commit is not seen. `adopt` then holds a report verified at the
  recorded head, and the next review binds the head `git rev-parse` reads.
- `tick` makes one verifier read per failed or conflicted implementer
  attempt. Reads run outside the state lock; only guarded writes hold it.
- The forecast reaches the 3,000-line limit; the three measurements in the
  stop rule are the control, and a breach returns to Plan.
- Absent-row resolution can take up to about five minutes.

## Rollback

Before reverting, run `status` on live workflows and finish or escalate any
that are in round 4 or 5. Run `tick` with the current runner on any live
workflow with a conflict to discard legacy `conflictReports`, so the earlier
runner can reobserve the conflict on a tick.

Revert the merge commit, then run `pnpm ax sync` and `pnpm ax validate` from
clean `main`. The earlier runner reads every state this one writes and
ignores `roundLimit`, the classification fields, `adoptable`, and
`conflict`. A workflow already past round 3 stops at the bound gate and
needs a `continuation`.

## Open questions

None.
