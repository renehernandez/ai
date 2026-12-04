# Documentation and specification rules

## Documentation

- Follow [communication.md](communication.md). Keep durable prose focused on
  the reader's task, required evidence, and durable decisions rather than an
  execution diary.
- Give every durable document a reader outcome. Explain reader-relevant
  behavior, intent, decisions, ownership, constraints, and workflows. Do not
  duplicate or mirror source code that remains canonical in the implementation.
- Do not exhaustively restate transient CI jobs, dependencies, variables, or
  sequencing. Document the durable operator or contributor contract and link to
  the canonical configuration when detail would otherwise create a second
  source of truth.
- Tutorials, onboarding guides, executable runbooks, public reference material,
  and examples may include concrete code or CI details that the reader must use,
  learn, operate, or diagnose. Keep that detail scoped to the reader's task and
  explain its purpose rather than reproducing the implementation wholesale.
- Use [`doc-smith`](../skills/doc-smith/SKILL.md) for non-trivial user-facing or
  operational documentation creation, editing, review, or audit, including
  work under `docs/` and substantial Markdown guides, references,
  explanations, onboarding material, ADRs, or solution notes.
- Atomic plans and OpenSpec artifacts are planning contracts. Review them with
  the [`Review` planning baseline](../skills/review/SKILL.md). Do not run Doc Smith reader personas.
- Run Doc Smith reader personas once, in parallel, against final stable document
  text when audience comprehension is part of acceptance or a material
  comprehension risk remains. Do not rerun them after every intermediate edit.
- Trivial typo, stale-path, and one-line clarity fixes do not require the full
  documentation workflow.
- Verify commands, configuration keys, paths, and behavior against source.
- Prefer direct, imperative prose. Remove unexplained terms and steps that
  depend on unstated context.

## Machine-readable thread contracts

Before a machine-readable YAML or JSON block, include a concise
`## Readable Summary` with status, artifact or scope, verification, blockers,
and next action as applicable. Keep the structured block immediately after the
summary. Ordinary config snippets and scalar command output are exempt.

## OpenSpec routing

Ordinary language routes through the five modes. Generated `openspec-*`
adapters and Pi's `/opsx-*` commands are explicit developer commands; do not infer
them from ordinary requests to explore, plan, implement, review, finish, or
archive work.

- Explore clarifies an uncertain change without writing artifacts.
- Plan creates or reconciles the OpenSpec when the accepted contract requires
  it.
- Execute implements the reconciled tasks.
- Review inspects exact planning and implementation targets.
- Finish publishes artifacts and performs authorized completion actions.

Every OpenSpec receives one complete disposable implementation POC before final
implementation. The POC remains draft and review-only after current automated
review and personal exact-head acceptance. It closes unmerged only when the
user explicitly requests closure or states that the work is ready to proceed
to stack breakdown.

## OpenSpec task shape

An OpenSpec `tasks.md` top-level heading is a delivery unit. Each top-level
delivery unit maps to one final implementation PR/MR. Nested checkboxes are work
items delivered cohesively inside that PR/MR, usually as focused commits.

Keep the OpenSpec artifacts complementary. The proposal owns motivation,
outcomes, scope, and delivery shape. Design owns durable technical decisions,
boundaries, and tradeoffs. Specs own observable requirements and
boundary-defining scenarios. Tasks remain a high-level delivery queue with
end-to-end proof, not a duplicate specification or implementation log.

For multiple final units, the proposal includes a concise delivery-shape table
that identifies each unit as `groundwork`, `outcome`, or `hardening`, with its
local outcome, dependency or enabled successor, local proof, and stack objective
proof ownership. When prior implementation or POC evidence exists, include the
affected ownership or review domains and evidence-backed split rationale.
Proposal count, task headings, tracker units when required, and intended stack
order must agree; nested work items never declare themselves final PRs/MRs.

Derive top-level units from behavior, ownership, deployment, security,
migration, rollback, verification, and repository boundaries before mapping
tasks onto them. Existing headings are hypotheses, not accepted delivery
boundaries. When earlier implementation, POC, PR/MR, or incident evidence
exists, use its actual footprint and findings to challenge the proposed split.

Plan must establish one reviewable outcome, a safe merged intermediate state,
owned local proof, a coherent reviewer/risk/rollback/deployment boundary, and
predecessor output and integration hotspots for each unit. The artifact
records the outcome, dependency, proof, and only material rollback or deployment
decisions; detailed mechanics remain task-local. Split materially
different shared prerequisites, feature behavior, proof infrastructure,
activation, repositories or owners, security boundaries, rollback paths, and
deployment mechanisms. Combine candidates that would otherwise leave unused
plumbing, an unverifiable or unsafe intermediate state, or checkbox-only
PRs/MRs with the same review and rollback boundary. Numeric budgets constrain
the final shape but never justify an unsafe mechanical partition.

Plan targets at most 10 changed files and 500 additions plus deletions for each
non-removal atomic implementation MR and final OpenSpec unit. Above either
target, record an unsafe-to-split rationale. A forecast above 15 files or 1,000
changed lines blocks. A measured diff can exceed the cap only with user
approval bound to the named artifact, accepted outcome, and unsafe-to-split
rationale. Contract-preserving repairs and restacks preserve that authority;
material scope, ownership, behavior, deployment, review-boundary, or practical
split changes require renewal. A non-removal final MR may never exceed 50
changed files.

A removal-only MR has no numeric file or line cap when its sole outcome is
retirement or deletion plus necessary fallout in existing paths. A new file,
replacement behavior, a new dependency, a migration, or unrelated refactoring
restores ordinary budgets. The complete POC is exempt.
Final removal-only readiness binds the declared diff to Git and the semantic
classification to the passed exact-head `diff-review`; the agent does not treat
self-authored removal labels as proof.

Prefer stack objective proof in the first unit. Permit one or two groundwork
units first only when each safely improves the current system, owns local proof,
directly simplifies or enables a named successor, and reduces the size or risk
of the first outcome MR. Stack objective proof must appear by unit 3. A third
pre-outcome unit or speculative groundwork blocks readiness. When real footprint
evidence shows that the root unit dominates the stack or crosses independent
ownership, security, deployment, rollback, or review seams, replan it even if
it contains valid early proof.

- Use headings for reviewable implementation outcomes, never workflow phases.
- Keep work items at the outcome level. Do not add exact files, symbols,
  commands, exhaustive edge cases, or test matrices unless they express a
  material contract decision.
- Put documentation, linting, testing, review, validation, verification, proof,
  cleanup, and archival inside the work item that owns the behavior. They are
  separate units only when that surface is itself the feature.
- Put the first real stack objective confirmation by top-level delivery unit 3.
  Name the real entrypoint and visible pass/fail evidence; every earlier
  groundwork unit still owns local proof.
- Target 2-6 nested work items. More than 6 and at most 8 requires a concrete
  delivery-boundary justification. More than 8 blocks readiness and requires a
  new breakdown.
- One work item is acceptable only when risk, ownership, deployment, or
  reviewability explains the separate delivery boundary.
- In the last final unit, Execute completes task state, synchronizes delta specs
  into canonical specs, and moves the verified change into the dated archive
  before the final hook-clean commit and draft publication. Incomplete or
  unverified requirements block archival.
- Planning reviewers inspect the resulting canonical-spec/archive state on the
  exact implementation head. Finish requires that state for readiness and does
  not perform archival as merge follow-through or branch/worktree cleanup.
- Re-run delivery decomposition after the POC using its actual implementation
  and review evidence. A material top-level-unit change returns to the user
  before final implementation; do not silently rewrite the accepted shape.
- Treat the pre-POC topology as provisional. Post-POC planning Review is the
  authoritative final-topology gate and must bind complete per-unit
  delivery-shape evidence to the accepted POC head and reconciled OpenSpec
  fingerprint before final implementation. Account for every material POC
  footprint entry named by the authoritative post-POC identifiers through one
  owning unit or a declared integration hotspot, and keep exact footprint
  evidence task-local. The checkpoint must select `post_poc` explicitly, bind
  the footprint fingerprint derived from the accepted POC, and record material
  topology change independently of unit IDs; only atomic or pre-POC review may
  use the evidence-free fast path.
- Capture durable POC implementation and review learnings as they arise, then
  automatically reconcile one consolidated batch against the accepted POC head
  before closure and final implementation. Contract-preserving reconciliation
  needs no new prompt; materially unproved changes return to the user.

Do not publish a separate planning PR/MR or reconciliation-only PR/MR. The
initial locally reviewed OpenSpec enters the POC. Reconciled planning state then
ships with the owning final unit.

## Plan artifact boundary

Only primary atomic-plan Markdown files are allowed under `.agents/plans`.
Reviewer selections, requests, blueprints, handoffs, ledgers, fingerprints,
validation inputs, and other private evidence stay task-local. OpenSpec is the
only planning representation when Plan selects OpenSpec.

Every non-trivial primary plan or OpenSpec includes a concise reuse and
deviation contract: inspected precedents and canonical owners, reused or
extended elements, genuinely new mechanisms, justified deviations, and the
proof for the chosen ownership. `No applicable precedent found` requires
repository evidence. Do not create a separate reuse ledger or sidecar.

Planning artifacts preserve the objective, high-level approach, material
decisions and constraints, delivery shape, and the earliest real entrypoint
with visible success or failure evidence. Keep step-by-step instructions, file
inventories, exact commands, exhaustive test or edge-case matrices, provider
receipts, review chronology, and intermediate findings task-local unless they
change externally observable behavior, architecture or ownership, safety or
rollout policy, migration, delivery boundaries, or end-to-end acceptance.

## Diagrams

Use Mermaid for diagrams in Markdown documentation. Prefer `flowchart` for
architecture and request flow, `sequenceDiagram` for interactions over time,
`erDiagram` for data models, and `stateDiagram-v2` for lifecycles. Do not use
ASCII-art diagrams.
