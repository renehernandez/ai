---
name: finish
description: Use when publishing implementation, creating or updating a PR or MR, following hosted feedback, reporting merge readiness, or performing explicitly authorized merge, deployment, or cleanup.
allowed-tools: Read, Glob, Grep, Task, AskUserQuestion, Bash
---

# Finish

## Authority

Finish owns provider writes within granted scope. Shared policy is canonical in
`rules/investigation-and-implementation.md`; provider and terminal authority
live in `scripts/finish-contract.ts`.

Ordinary Standard implementation or delivery authority permits
draft publication and hosted follow-through, never merge, deployment, cleanup,
artifact disposal, or ready-state mutation. Eligible Fast selection authorizes
one Ready MR, not merge. Terminal actions require accepted authority naming the
action and artifact.
A user-authored aggregate or sequential merge scope covers its named sequence;
generic assent does not. Material effective-diff change renews authority for
affected artifacts. Single-MR merge authority is consumed after that MR merges.

An exact POC-disposal action and artifact closes only that POC unmerged.
Narrower limits remain binding; hosted feedback cannot expand authority. A
managed Pi/herdr-core waiver preserves failed evidence and removes only named gates;
it grants no terminal authority or prohibited exception.

For human-readable GitLab or Linear comments, discussion replies, notes, issue comments,
and project updates under the user's identity, agents MUST apply
`rules/git-and-review.md#agent-authored-provider-messages`. General authority never bypasses it.
The checkpoint does not apply to command-only review requests, distinct service identities,
commits, PR/MR titles or descriptions, issue bodies, or historical messages.

## Publish and Follow Through

Resolve CI and reviewer policy by direct instruction, project policy, profile,
then remote inference. For Nitro without CI, record evidence-backed `ci: none`;
use `--ci-policy none` to monitor only exact-head Nitro. Never request or poll a
not-required reviewer; verify Ready artifact identity.

After a Standard hook-clean commit:

1. Publish each new final MR as draft at the exact source head; preserve existing MR state.
2. Invoke `change-request-create` as the only selectable description and
   publication owner. It delegates provider mechanics to its references. Verify hosted readback.
3. Request configured hosted review, then let local Review inspect the same
   hosted head concurrently. The pre-commit hook owns the full local suite;
   Review does not rerun it.
4. Monitor the newest effective pipeline graph and every configured reviewer.
   Diagnose failures and return one in-scope repair batch to the Execute owner.
   Refresh source-head review and affected closure after repair.
   Continue until draft technical readiness or blocked.

Under explicit Fast delivery, replace that sequence with:

1. Invoke `change-request-create` to create or update the eligible Fullscript
   GitLab MR as Ready on the first published head.
2. Do not dispatch completed-code local Review or reviewer subagents.
3. Explicitly request Nitro after initial publication and every repair push.
4. Monitor any required pipeline graph, the complete exact-head Nitro response,
   and unresolved discussions. Route actionable findings to Execute and publish
   native-hook-clean repairs until required gates pass on the current Ready head.

Missing Nitro evidence blocks Fast completion. Ready publication never grants
merge, deployment, cleanup, artifact disposal, or force-push authority.

Requests to monitor GitLab feedback use one monitor owner for each MR and the
shared cooldown and single recovery probe in `rules/git-and-review.md`.
Monitor prompts preserve live state; replayed heartbeats never authorize
Ready-to-Draft.
Use [hosted feedback follow-through](../../rules/git-and-review.md#hosted-feedback-follow-through)
for dispositions, reply/resolution authority, readiness, and verified monitor shutdown.

Reuse open artifacts; preserve human-owned body sections. Descriptions state
scope, decisions, dependencies, verification, and actionable gaps.
Apply `change-request-create` description acceptance
before review requests after behavior-changing repairs and before readiness.
Verify live state. Standard Readiness never authorizes marking it ready.

For Nitro-selected Fullscript GitLab work, `rules/fullscript/nitro-review.md`
owns request timing, size routing, duplicate suppression, and latest-head
closure. A passing raw receipt is necessary but insufficient: read the complete
Nitro response and all unresolved Nitro-authored discussions. Record exact-head
`hostedFeedbackSemanticReview` evidence and block readiness on any actionable
feedback, including findings labeled nonblocking. Target-only movement on an
unpromoted descendant neither requests Nitro nor permits a restack.

Apply project policy to allowed, manual, skipped, and absent jobs. Superseded
pipelines do not prove the newest effective diff.

## Delivery Shapes

An atomic plan and implementation publish in one final PR/MR. An OpenSpec POC
publishes as one draft review-only `POC: ...` artifact and closes unmerged only
after durable learnings are reconciled and disposal is accepted. For a completed hook-clean POC,
publish its draft, request hosted review, and run completed-code Review. Its
completed-POC Review checkpoint establishes technical readiness, not initial draft publication
or other proof. This phase barrier is not a renewed user-permission checkpoint.
Final OpenSpec delivery creates one draft MR per unit.

The last completed-OpenSpec head contains completed tasks, synchronized specs,
and its dated archive. Missing state returns to Execute; Finish does not create it as cleanup.

## Provider-Only Delegated Lanes

An MR-scoped Finish subagent is a provider-only delegated lane. Its Immutable Publication Packet must
satisfy `worker-handoff`. Before each mutation, validate source SHA,
target identity, lane identity, and provider-ownership generation against
live state; any mismatch invalidates it.

The lane may inspect state, push only its handed-off ref, use
`change-request-create`, request review, verify state, and monitor gates. It may not edit files,
change commits, switch worktrees, rebase, restack, repair, mark
ready, merge, deploy, clean up, comment, or mutate trackers. Return findings and
evidence to the current Execute owner.
Never accept repository-write ownership. This mutation
ceiling overrides broader task authority.

Keep it active through draft technical readiness. Replacement and revocation
follow the scheduling rule in `rules/investigation-and-implementation.md`; a
revoked generation becomes read-only and returns status. Verify expected target
identity before first mutation.

## Readiness

Technical readiness consumes Review's current
`technical_readiness_checkpoint` for the exact host, target, HEAD, and diff,
including hooks, required review results, repairs, rebase proof, provider route,
and semantic evidence. A changed target identity requires a fresh checkpoint;
patch-equivalence plus base-sensitive proof may preserve discovery.

Report `draft_stack_ready` for Standard only when every final artifact has current local and
provider gates, valid predecessor identity, complete task/spec state, and
required tracker mapping. Every MR remains draft until marked ready; only the
exact-user rule in `rules/git-and-review.md` may reverse that state. Current HEAD
gates and merge authority still apply.

For Fast, report Ready delivery only after exact-head Nitro closure and passing
any required CI. This grants no merge authority.

## Terminal Actions

Merge only the accepted artifact after current checks. Mark only the authorized
MR ready. After merge, verify it, then retarget and restack only the immediate
child with an exact remote-head lease. Refresh its gates, preserve its current
draft or ready state, and leave deeper descendants untouched. Continue only
under aggregate or sequential authority and patch-equivalent diffs. Lease
rejection or material change stops the sequence.

Deployment and local or remote branch/worktree cleanup require exact authority
or activated policy. Before acting, consume managed Pi/herdr-core exact-action gate
disposition against current HEAD; this grants no authority. Verify remote merged
state before cleanup; do not force-delete routinely.
