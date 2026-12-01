# Investigation and implementation rules

These rules define semantic routing, planning artifacts, implementation
ownership, and the mandatory OpenSpec rehearsal boundary.

## Inspect before editing

- A clear, bounded implementation request authorizes discovery, implementation,
  and the selected delivery shape's normal checkpoint. Inspect repository
  precedent and constraints first, inside Execute; do not require a separate
  Explore response or another approval merely because the request is new.
- Unsettled goals and requests to explore or brainstorm begin in read-only
  Explore, using `brainstorming` by default. New-effort intake uses
  `start-project`. Explicit read-only or planning-only limits remain binding;
  an instruction to inspect files as part of implementation is not such a limit.
- A materially different requested outcome needs its own scope and authority;
  apply the same request-based routing rather than inheriting the old task's
  permission. Answers to
  active exploration questions, refinements within the accepted outcome,
  review feedback, and CI failures inside an already authorized delivery do not
  reset the task by themselves.
- Standalone troubleshooting, investigation, debugging, research, project
  intake, and divergent design begin in Explore and remain read-only.
- When investigation is the requested outcome, present findings before fixing
  anything. When implementation is already authorized, continue after discovery
  unless a material decision or explicit limit blocks the next action.
- When the symptom may come from local runtime, hooks, plugins, or automation,
  inspect the relevant local state before assuming the repository is at fault.
- Every non-trivial design starts with a repository precedent scan. Reuse is
  the default even when the request does not mention an existing approach;
  similarity wording narrows the scan but never triggers it.
- If the user rejects a name, structure, taxonomy, folder layout, API shape, or
  other design choice, present alternatives and tradeoffs before changing it.

## Choose the delivery profile

- `standard` is the default. It preserves the existing planning artifact or
  OpenSpec route, mandatory OpenSpec POC, completed-code local Review, draft
  publication, and technical-readiness checkpoint.
- `fast` is an explicit-only delivery profile inside the existing Explore,
  Plan, Execute, Review, and Finish lifecycle, not a sixth mode. Select it only
  when the user clearly asks for Fast delivery; generic urgency such as
  `quick`, `ASAP`, `move fast`, or `one-shot` does not select it.
- Fast applies only to one concrete, settled, coherent final MR in a Fullscript
  GitLab project whose active policy selects Nitro. A clear Fast selection is
  acceptance of that bounded action path and may enter Execute without a
  separate brainstorming response or committed planning artifact.
- Fast is ineligible when work exposes an unsettled material decision, several
  independently reviewable delivery units, a durable cross-component
  contract, migration design, or required rehearsal. Freeze writes and return
  the work to Plan under project policy; never silently weaken the contract or
  fall back from an explicitly limited Fast request.
- Fast performs ordinary repository setup and precedent discovery inside
  Execute, runs affected project-native verification, and commits through
  native hooks. It has no separate preflight phase, report, checkpoint, or
  user pause, and skips the completed-code local Review wave and reviewer
  subagents.
- Finish creates or updates the Fast MR as Ready, explicitly requests Nitro
  after the initial publication and every source-head push, and monitors the
  newest required pipeline graph plus the complete exact-head Nitro response
  and unresolved discussions. It returns actionable findings to Execute,
  republishes each hook-clean repair, and repeats both gates until the current
  Ready head is clean.
- Fast delivery completes at current-head required-CI and Nitro closure. It
  never authorizes merge, deployment, cleanup, force-push, or another terminal
  mutation. Missing or unavailable required Nitro evidence remains a blocker.

## Resolve authority from accepted proposals

- Infer work authority from the request and the proposal the user accepts in
  context, not from prescribed confirmation words. An
  accepted proposal is the outcome and bounded action path established across
  the conversation. It need not be a labeled form, repeat policy defaults, or
  appear in one message.
- Agreement with a design decision remains read-only when mutation is not part
  of what the response accepts. When the accepted proposal includes work,
  semantic readiness selects Plan or Execute and the selected delivery shape
  supplies its normal checkpoint: direct and atomic work reaches draft
  technical readiness; pre-POC OpenSpec work reaches complete POC draft
  technical readiness and personal acceptance; accepted POC work reaches final
  delivery-unit draft technical readiness. Explicit Plan-only, Execute-only,
  Review-only, local-only, or equivalent limits cap that route.
- Apply the accepted scope and low-risk defaults. Ask one focused question when
  missing information materially changes the outcome or the next action exceeds
  authority. Do not reopen settled decisions because an affirmation is
  unfamiliar, abbreviated, or misspelled.
- A restriction explicitly limited to initial inspection (for example, "first
  propose the fix; do not implement or publish yet") ends when the user accepts
  that implementation. A continuing local-only or no-push limit remains until
  the user changes it. Preserve the accepted delivery endpoint across questions,
  explanations, in-scope corrections, tests, and review repairs. A question
  during implementation is not a cancellation or a new read-only task.
- Reclassify each new user message against the accepted proposal before acting.
  A later observation, correction, question, or diagnostic fact supplies only
  that information; it does not authorize a broader inferred action. Pause and
  present the exact proposed action before restacking or reconciling several
  MRs, moving work between delivery units, rewriting a plan or spec,
  closing, canceling, superseding, or abandoning an existing PR/MR, changing
  required CI or release behavior, mutating shared infrastructure, or assigning
  reviewers or agents outside the accepted path. Narrow investigation and
  direct contract-preserving fixes remain authorized.
- An agent never force-pushes. Reconcile upstream movement additively by merging
  the target branch into the feature branch and publishing a normal commit. If
  a linear-history rewrite is truly required, stop with the exact repository,
  branch and PR/MR identities, target branch, local and remote heads, and the
  reason the rewrite must be performed by the user.
- Planning, documenting, recommending, or accepting a plan that contains a live
  infrastructure mutation does not authorize executing it. This restriction
  does not apply to normal commit, push, draft publication, and hosted
  follow-through within accepted implementation authority.
  First-person user ownership such as `I will` or `I'll` perform the mutation
  reserves that action to the user and
  excludes the agent. Agent execution requires a separately presented exact
  live mutation, its target environment or workspace, and the agent as
  executor. A user-owned action remains outside the agent path unless an exact
  assignment names the agent as executor, whether in the same message or later.
- Work authority is task-scoped while modes own mutation surfaces. Continue
  across required Plan, Execute, Review, and Finish handoffs to the accepted
  checkpoint without renewed permission. Interrupt only when the next action
  exceeds that route, requires a human-only action, or changes a material
  behavior, architecture, migration, safety, ownership, ordering,
  cross-component, verification, delivery, or rollout decision.
  Contract-preserving wording, formatting, validation, test, CI, review, and
  schema repairs return automatically to the current owner. In the managed
  Pi/herdr-core workflow, failed or degraded non-absolute quality evidence remains
  visible but does not erase explicit user authority. A user may waive named
  gates only for one exact action and current artifact or head; the owner must
  record the failed evidence and waiver without broadening that action. Such a
  waiver never permits force-push, credential disclosure, hook bypass,
  destructive action without authority, or a provider/OS-denied operation.
  Immediately before an already-authorized terminal action, its owner consumes
  the exact-action gate disposition against the current head; that validation
  never supplies terminal authority.
- When a response clearly accepts a recommendation bundle, accept the bundle
  it refers to without inventing unstated scope or unrelated mutation. Merge,
  deployment, cleanup, destructive actions, and POC disposal require a
  separately presented exact action and target. Any unambiguous contextual
  acceptance authorizes only that terminal proposal; no confirmation word has
  special authority. Existing authenticated commands need no renewed approval,
  while credential entry or a new credential grant remains a human action.
- Treat closure, cancellation, supersession, or abandonment of any existing
  PR/MR as exact-scoped artifact disposal. Acceptance of replacement work does
  not authorize disposing of the artifacts it may replace.
- When accepted work itself becomes abandoned or superseded, return it to Plan
  for an explicit disposition. Do not silently mark it complete, archive it as
  completed, or discard its remaining obligations. Disposal of an existing
  provider artifact still belongs to Finish under the exact-scoped rule above.
- Generic merge authority covers one unambiguous current or named MR and is
  consumed when that MR merges. If several MRs are plausible and none is
  selected, ask before any ready-state or merge mutation. A multi-MR sequence
  requires the user's own aggregate or sequential scope; generic assent to an
  agent-proposed sequence does not create that scope. Preserve sequence
  authority only across patch-equivalent restacks. A material behavior, scope,
  contract, safety, or review-risk change invalidates authority for each MR
  whose effective diff changed. Required descendant repair may continue after
  an authorized predecessor merge, but it does not authorize the next merge.

## Schedule for user throughput

Within accepted authority and safety boundaries, optimize for the first useful
checkpoint and total user-visible completion latency. Maintain a task-local
dependency map and ready queue, start every safe, authorized, useful ready lane
that will reduce latency, and backfill available capacity as dependencies
resolve. This scheduling state is not a committed ledger or another lifecycle
owner.

Serialize only for a concrete constraint: an unresolved required input,
exclusive mutation ownership, ordered Git or provider mutation, an unstable
exact target, unavailable capacity, or an authority, safety, credential, or
external-state blocker. Coordination cost is valid only when it makes a
genuinely small coherent task faster inline. When ready work and capacity
remain, start it or state the specific constraint. Do not combine several
independent lanes into one nominal task to avoid starting them. One writer owns
each worktree; that never prevents independent writers in separately owned
worktrees or concurrent read-only lanes. A phase barrier is a join point for
work already launched, not a start gate.

Apply the same rule across modes: Explore overlaps independent evidence reads;
Plan fixes dependencies and ownership; Execute starts semantically eligible
units; Review fills ready reviewer capacity; and Finish overlaps stable local
and hosted gates. Preserve a small coherent task inline when delegation,
worktree setup, or handoff cost would increase latency.

GitLab rate limits are a concrete provider constraint. Serialize task-local
GitLab snapshots that share a host and credential, even when separate
MR-specific Finish lanes remain active. When credential identity is unknown,
treat snapshots to the same host as sharing a credential. Wait at least 30
seconds after one snapshot completes before starting a different MR's snapshot,
and apply the cadence and 429 recovery contract in `git-and-review.md`.
Repository mutation, local Review, and non-GitLab work remain eligible to
proceed concurrently while a GitLab snapshot or cooldown is pending.

One MR per unit is an artifact boundary, not a user approval checkpoint. Once
a multi-unit delivery is accepted, continue every eligible unit and publish
each hook-clean artifact. Do not wait for `continue`, user review, or approval
between units. Wording such as "update each MR separately" defines that
boundary, not a pause. Stop only when the user explicitly requests a staged
checkpoint or a normal authority, contract, ownership, safety, or provider
blocker requires it.

Each MR-specific Finish lane must remain active through draft technical
readiness, subject to the [monitor stop conditions](git-and-review.md#monitor-stop-conditions).
An intentional stop under that contract is not a stalled lane and must not
trigger automatic replacement. Otherwise, if it exits, errors, or stalls before then, the coordinator replaces
it with another provider-only subagent using a refreshed immutable packet that
preserves the delivery fields and advances the provider-ownership generation.
Before replacement, revoke the prior generation, confirm the prior lane exited
or explicitly interrupt it at a safe boundary, and confirm it is inactive.
Reinspect live provider state, revalidate source and target identities, and
designate exactly one replacement as the current provider owner before provider
mutation. A resumed lane holding the revoked generation is read-only and
returns status. Monitoring continuity does not require a user prompt.

A hook-clean, frozen multi-MR unit is `publication-ready`. Publication
authority, provider routing, credentials, and a known stable target-base identity
are launch prerequisites, not readiness conditions. Missing prerequisites do
not revoke publication readiness.

That transition creates a task-wide dispatch barrier. Before any agent begins
another repository mutation, the coordinator signals every active Execute
owner to pause. A repository mutation already in flight may finish, but its
owner pauses at the next safe tool boundary and acknowledges that it is paused
before its next mutation. The coordinator starts one MR-specific, provider-only
Finish subagent with the immutable publication packet. If capacity is unavailable,
free one worker slot for the Finish subagent by ending or interrupting other
non-Finish subagent work at a safe boundary. If no slot can be freed safely, the
barrier remains closed.

A credential, authority, provider-routing, target-base identity, or remaining
capacity blocker does not release the dispatch barrier. Only explicit
withdrawal or supersession of the unit may release it without starting the
lane. Successfully starting the Finish subagent releases the barrier; the
coordinator then signals the paused Execute owners to resume. Execute lanes
continue without waiting for MR creation, CI, or hosted review. Report the
launch or concrete blocker once in task commentary and rely on the subagent and
live Git/provider state afterward. The small coherent inline exception applies
to single-MR work with no useful overlap; a multi-unit or multi-MR delivery is
not eligible for that exception while descendant or other useful work is ready.

This task-wide hold is intentional when the MR-specific Finish lane for a
publication-ready unit cannot launch. It prioritizes publication correctness and
progressive MR visibility over temporary throughput so later mutation cannot
bypass the accepted publication boundary or consume the capacity reserved to
make that boundary visible. The cost is bounded: eligible mutation resumes
immediately after the lane starts, or after explicit withdrawal or supersession
releases the unit.

## Route semantically

With a clear request or accepted implementation proposal, Direct Execute is
eligible only when the accepted request fits one coherent final MR and has no
unresolved behavior, architecture, migration, safety, ownership, ordering,
cross-component contract, or verification decision. File count and line count
may inform risk but never select the workflow.

Enter Plan when any material implementation decision remains. Plan stays
conversational until scope, design, delivery shape, risk, acceptance, proof, and
policy are coherent. If direct Execute discovers a material unresolved
decision, freeze writes and return the decision plus worktree identity to Plan.

Plan selects one artifact:

- Use an atomic plan at `.agents/plans/<slug>.md` for one coherent
  implementation unit that needs no durable cross-component contract or
  mandatory full rehearsal. The plan and implementation are one change set in
  one final PR/MR.
- Use one OpenSpec change for independently reviewable delivery units, a durable
  cross-component contract, migration design, or work requiring the full POC.

The primary plan or OpenSpec records a reuse and deviation contract with
inspected precedents, canonical owners, direct reuse or extension, genuinely new
mechanisms, justified deviations, and their proof. Execute verifies that
contract before writing and pauses on sibling implementations, repeated
invariants, feature branches in shared infrastructure, or a second source of
truth.

Keep the primary artifact at the durable-contract level: objective, selected
high-level approach, material decisions and constraints, delivery shape, and
observable end-to-end proof. Exact files, symbols, commands, exhaustive test or
edge-case matrices, CI wiring mechanics, provider receipts, review chronology,
and intermediate findings remain task-local unless they change externally
observable behavior, architecture or canonical ownership, safety or rollout
policy, migration, a delivery-unit boundary, or end-to-end acceptance.

Before writing an OpenSpec, derive its top-level units from behavior, ownership,
deployment, security, migration, rollback, verification, and repository
boundaries. Treat existing headings as hypotheses and inspect prior
implementation or POC evidence when available. Each unit must be safe and
correct when merged before its successors, own local proof, and have a
coherent reviewer, risk, rollback, and deployment boundary. Split distinct
shared prerequisites, feature behavior, proof infrastructure, activation,
repositories or owners, security, rollback, and deployment seams. Combine
unused-foundation, unverifiable-intermediate, and checkbox-only candidates.
Prefer stack objective proof in unit 1, but allow one or two groundwork units
first when each safely improves the current system, directly enables a named
successor, and reduces the first outcome MR's size or risk. Proof after unit 3,
speculative groundwork, or contradictory proposal/task/MR topology returns to
Plan. Use actual implementation or POC footprint to stress-test a root unit
that dominates the stack.

Every non-removal atomic implementation MR and final OpenSpec unit plans for at
most 10 changed files and 500 additions plus deletions across its complete
effective diff. Above either target, record why another safe semantic split is
impractical. A forecast above 15 files or 1,000 changed lines returns to Plan.
After an effective diff exists, explicit user approval bound to the named
artifact, accepted outcome, and unsafe-to-split rationale may exceed that cap,
but a non-removal final MR may never exceed 50 changed files.

A removal-only MR has no numeric file or line cap when its sole outcome is
retirement or deletion plus necessary reference, test, configuration, and
documentation fallout in existing paths. A new file, replacement behavior, a
new dependency, a migration, or unrelated refactoring fails the classification
and restores normal budgets.
The declared paths and counts must equal the authoritative target-base-to-
source-head Git diff, and the semantic classification must match the passed
exact-head `diff-review`; removing an obsolete dependency remains eligible
fallout.

Report current HEAD, target base, and counts after repairs or restacks.
Contract-preserving rebases, base advancement, Review, Nitro, CI, validation,
and necessary path repairs preserve an accepted semantic exception. Renew
authority only when the accepted outcome, ownership, behavior, deployment or
review boundary, or practical split rationale changes. The complete POC is
exempt.

Only primary atomic-plan Markdown belongs under `.agents/plans`. Reviewer
requests, selections, blueprints, handoffs, ledgers, fingerprints, command
proof, and other private workflow evidence remain task-local. Do not commit a
second representation of an OpenSpec.

## Own one worktree

- Before the first Plan or Execute write, verify or create one dedicated branch
  and worktree with exactly one write owner.
- Parallel writers use disjoint branches/worktrees with one writer each. Prefer
  disjoint paths, but allow declared integration hotspots; the descendant owner
  resolves normal restack conflicts and material contract conflicts return to
  Plan.
- A transfer records branch, worktree, HEAD, changed paths, untracked paths, and
  diff fingerprint. The previous owner stops writing first.
- Dirty, shared, contradictory, or externally changed ownership blocks writes
  until reconciled or moved to a clean isolated worktree.
- Reviewers stay read-only. Plan owns planning fixes; Execute owns implementation
  fixes.

## Rehearse every OpenSpec completely

Every OpenSpec receives one full disposable implementation POC before final
implementation. An atomic plan has no POC phase or POC PR/MR. If the accepted
contract requires a rehearsal, select OpenSpec instead of adding a POC to an
atomic plan.

The POC:

1. Starts from the locally reviewed initial OpenSpec commit in its own
   branch/worktree.
2. Implements every task, requirement, scenario, acceptance criterion, and
   applicable production concern with direct success and failure proof.
3. Exercises real decision boundaries or fidelity-equivalent environments.
4. Uses isolated HOME and runtime roots for AX behavior and never mutates the
   live user runtime.
5. Opens one draft review-only PR/MR whose title starts with `POC:` and whose
   description says it must close unmerged.
6. Receives current local implementation review, configured CI,
   latest-effective-diff hosted automated review, and personal acceptance of
   the exact clean HEAD.
7. Runs bounded closure after repairs and emits a fresh exact-head technical-
   readiness checkpoint.
8. Freezes after acceptance and remains open until explicit user closure or
   contextual authority that the work is ready to proceed to stack breakdown.

At the POC's first stack objective proof, in unit 1, 2, or 3 after at most two
reviewed groundwork units, Execute reaches a phase barrier before broadening.
The first-objective phase barrier is not a user approval checkpoint. Review runs
the exact-diff checkpoint with a separate findings-only `code-simplifier` reviewer-run
identity and independent findings-only `code-quality-review` and `scrutinize`
reviewer runs plus targeted verification of the real entrypoint and visible
outcome. A passing checkpoint resumes the accepted POC in Execute
without renewed permission. Contract-preserving findings return automatically
to Execute; findings that change a material contract return to Plan and the
user. Any later architecture-affecting change invalidates that checkpoint.
Keep its evidence task-local. The completed stable POC publishes a hook-clean
draft, requests hosted review, then receives every completed-code review type
against that exact hosted head.

The POC rehearses task completion and archival in a disposable repository copy
without checking the source `tasks.md` or archiving the live change. POC commits
must never be merged, rebased, cherry-picked, or applied into final delivery.

Capture durable implementation and hosted-feedback learnings while the POC is
active. After acceptance, Plan automatically reconciles them in one batch
against the accepted POC head across proposal, design, delta specs, tasks, and
required tracker content. Contract-preserving reconciliation needs no new
prompt; materially unproved scope, architecture, safety, or delivery changes
return to the user. After reconciliation, Finish closes the POC unmerged only
when the user explicitly requests closure or states that the work is ready to
proceed to stack breakdown. Technical readiness and acceptance alone never
close it.

Plan also creates one task-local execution seed containing the frozen contract, final
units, dependency classification, total Git order, worktree ownership, and
required proof. The seed is a handoff, not a committed ledger. Local-only
implementation observations remain transient. A materially unproved
reconciliation delta returns to the user before another POC cycle.

Reconciliation also reruns top-level delivery decomposition against the POC's
actual footprint, owners, findings, proof, rollback needs, and deployment seams.
If a unit proved broader than planned, split it before final implementation.
Any material top-level-unit change returns to the user instead of silently
rewriting the accepted delivery contract.

The pre-POC topology is provisional. Post-POC planning Review is the
authoritative final-topology gate inside the existing parallel review barrier.
Require fingerprint-bound delivery-shape evidence for every final unit and
every material POC footprint entry. Assign each footprint entry to one owning
unit or a declared cross-unit integration hotspot, challenge plausible split
and merge alternatives, and block the final execution seed for missing, stale,
incomplete, unassigned, or non-cohesive evidence. Keep exact footprint evidence
task-local; only final topology decisions and concise rationale are durable.
The planning checkpoint must discriminate post-POC handoff from atomic or
pre-POC review, derive the accepted POC head and footprint fingerprint from the
accepted POC, and record material topology change independently of unit IDs.
The existing Plan-to-Execute barrier runs Review's planning-checkpoint command
against that task-local context; a library contract or prose-only pass is not
handoff evidence.

## Deliver final artifacts by top-level unit

- There is no separate planning MR and no reconciliation-only MR.
- An atomic plan and its implementation form one change set in one final MR.
  Do not split them into planning, POC, and implementation artifacts.
- OpenSpec produces one final implementation MR per top-level delivery unit.
  Nested work items become cohesive commits inside that unit.
- Final implementation starts independently from the reconciled OpenSpec, never
  from POC ancestry.
- Plan classifies each unit as independent, contract-dependent, or
  implementation-dependent and records one total Git predecessor order.
  Independent units need no predecessor output; contract-dependent units may
  start when their accepted interface is fixed in the stack seed;
  implementation-dependent units wait for predecessor code, generated output,
  runtime behavior, or verification evidence.
- The first unit contains the reconciled planning-base state. Each later unit
  branches from the previous unit in the total Git order. Semantically eligible
  units may implement and follow review concurrently in separately owned
  worktrees even though publication, restack propagation, and merge ancestry
  remain ordered.
- Create initial real-diff draft MRs sequentially in total Git order after each
  branch has a coherent implementation; empty placeholder MRs are prohibited.
  Once the initial stack exists, an open predecessor push never triggers
  descendant restacks. After a predecessor merges, restack only its immediate
  child onto the verified merged result. Deeper descendants remain untouched
  until their own predecessor merges.
- Each final unit carries its own task/spec changes. In the last unit, Execute
  completes task state, synchronizes delta specs into canonical specs, and
  moves the verified change into the dated archive before the final hook-clean
  commit and draft publication. Incomplete or unverified requirements block
  archival.
- Review inspects the resulting canonical-spec/archive state on the exact final
  head. Finish consumes that state as a readiness gate and does not perform
  archival as merge follow-through or branch/worktree cleanup.
- A material final-implementation contract delta returns to Plan; the user
  decides whether another POC is required.

## Review and publication boundary

Under Standard delivery, Review gives every planning artifact, completed POC,
and final implementation one discovery pass covering every phase-specific review type. Planning types
are implementation readiness, edge cases and risk, `code-simplifier`,
refactoring, and delivery shape. Completed-code types are `code-simplifier`,
`code-quality-review`, `deslop`, `diff-review`, and `scrutinize`. One integrated
inline pass may cover a small coherent change; use subagents only when
delegation is faster. Add affected-domain specialists when the exact target
exposes their domain. `code-simplifier` is a core reviewer with its own recorded
outcome for planning, first-objective-proof, completed POC, and final
implementation targets; another review type cannot substitute for it.
Planning Review requests an artifact repair only for a durable contract gap and
returns implementation mechanics and non-contract discoveries to Execute
task-locally.

Fast delivery intentionally omits planning and completed-code local Review.
Review still normalizes hosted CI and Nitro findings read-only after Finish
retrieves them; those hosted gates never grant merge or another terminal action.

Review evidence is task-local and bound to an artifact fingerprint or exact
target-base/HEAD pair. It returns one phase-barrier findings batch, then runs one
closure check limited to affected review types and verification. The native
pre-commit hook owns the full local suite. Finish publishes the hook-clean draft
and requests hosted review before local implementation Review starts on that
same head. Review then emits `technical_readiness_checkpoint` with artifact,
target-base diff, hook evidence, every required type, closure evidence when
needed, selected specialists, provider route, and blockers. A materially
changed contract or review risk requires new discovery. A patch-equivalent
rebase may preserve discovery only after base-sensitive validation and a fresh
exact-target checkpoint.

Finish follows hosted gates after Standard draft or Fast Ready publication.
Implementation and delivery requests permit publication but do not permit merge. Merge,
deployment, and cleanup remain separately scoped terminal actions under the
accepted-proposal contract above or activated project policy.

## Repository artifacts

Do not stage or commit reviewer scratch, readiness reports, reviewer reports,
delivery ledgers, screenshots, command proof, local paths, or private support
pointers. Reusable rules, mode packages, validators, runtime code, and regression
fixtures may be committed in the repository that owns them when they are the
feature being changed.

Portable shared skills keep executable helper logic inside the owning skill
folder or a real package dependency.
