# Git and review rules

These rules define native commits, exact-target Review evidence, Finish
publication, provider policy, and explicit terminal authority.

## Provider tools

- Use `gh` for GitHub PRs, issues, releases, and authenticated API calls.
- Use `glab` for GitLab MRs, discussions, pipelines, and authenticated API
  calls. Prefer a dedicated subcommand before `glab api`.
- Use provider-qualified commands when several repositories or hosts are
  available.
- Resolve provider behavior from direct user instruction, project policy, one
  workflow-policy profile, then remote inference. Ambiguous routing blocks
  provider writes without invalidating completed local work.
- For every PR/MR creation or description update, including provider-explicit
  requests, Finish uses `change-request-create`. Provider mechanics are
  internal references of that single selectable owner.

## Native commits and branch safety

- Use a native Git commit with repository hooks enabled. Never use `--no-verify`.
- Stage only the cohesive planning or implementation boundary owned by the
  current worktree. Fix and restage after a hook failure before retrying.
- Never commit or push a default branch without explicit user authorization.
- Never force-push from an agent workflow. This includes explicit force options,
  force-with-lease, and force refspecs; explicit user authority does not create
  an agent-side exception. When the target branch advances, fetch it,
  merge it into the feature branch, resolve conflicts, commit normally, and
  publish with an ordinary push so implementation and repair history remains
  visible. If additive reconciliation is genuinely insufficient, stop and
  report the repository, feature branch or detached state, matching PR/MR,
  target branch, local head, remote head, and why a human-owned history rewrite
  is required. Do not locally rebase a branch that the agent is expected to
  publish.
- Before pushing a non-default branch, inspect matching hosted artifacts. Do not
  push when the only matching PR/MR is closed or merged; ask whether to create a
  new branch, reopen or explicitly reuse the artifact, or take another path.
- Select the provider before pushing. If a remote has multiple push URLs, push
  only to the selected provider URL or a provider-specific remote.

## Review and Finish boundary

Review is read-only. It inspects one planning artifact fingerprint or one exact
target-base diff and HEAD, covers every phase-specific review type, and
normalizes hosted findings retrieved by Finish. A small coherent change may use
one integrated inline pass; use subagents only when delegation is faster.

Under Standard delivery, after a native hook-clean commit, Finish pushes and
creates or updates the draft PR/MR, requests configured hosted review, and
starts local Review against the same hosted head. Review and its subagents
consume the pre-commit hook's full-suite evidence instead of rerunning that
suite.

Under explicit Fast delivery, Finish instead creates or updates the one
eligible Fullscript GitLab MR as Ready on its first published head. It does not
dispatch completed-code local Review or reviewer subagents. It requests Nitro
after every source-head push, monitors the newest required pipeline graph and
the complete exact-head Nitro feedback surface, and returns actionable findings
to Execute until both gates pass on the current Ready head. The Fast profile is
the ready-state authority for this publication step only; it does not authorize
merge, deployment, cleanup, or force-push.

For a delegated Finish lane, bind provider mutation to its immutable publication
packet. A changed source HEAD or resolved target-base SHA invalidates the packet
and every dependent hosted gate. The coordinator must refresh the packet before
that lane pushes, creates or updates an artifact, or requests review.

For Standard delivery, Review then emits a task-local
`technical_readiness_checkpoint` containing:

- hosted artifact, target base, and exact HEAD;
- current target-base diff scope and repository-hook evidence;
- every phase-specific findings-only review outcome and affected-domain
  specialist;
- bounded closure for the enumerated repair findings and affected verification,
  when repairs occurred;
- confirmed patch equivalence, base-sensitive context, required coverage, and
  affected proof when discovery is reused after a rebase;
- resolved provider route;
- blocking findings.

If HEAD or the resolved target-base SHA changes, request refreshed hosted review
and emit a fresh exact-target checkpoint. Ordinary repairs receive one bounded
closure check for affected types; material contract or review-risk changes
receive one new discovery pass. A patch-
equivalent rebase may reuse discovery only with the evidence above. Missing
task-local evidence is recomputed; do not reconstruct or persist local gate
state through a repository or runtime tool.

Finish performs provider mutations and polling. Implementation or delivery
language alone authorizes publication and hosted feedback follow-through
without merge. Apply the accepted-proposal contract in
[`investigation-and-implementation.md`](investigation-and-implementation.md): a
terminal action requires one exact action and target, and any unambiguous
contextual acceptance authorizes only that proposal. No confirmation word has
special authority. Activated project policy may independently authorize only
the terminal action and artifact scope it enumerates. Generic merge authority
covers one unambiguous MR and
is consumed after it merges. A multi-MR sequence requires the user's aggregate
or sequential scope, which survives only patch-equivalent restacks. Hosted
findings do not expand authority.

Finish remains active after Standard draft or Fast Ready publication. It monitors the newest effective
pipeline graph and every configured required reviewer, routes in-scope failures
to the current Execute lane owner, and repeats the Review/push/provider cycle
without another user prompt, subject to the monitor stop conditions below.
MR creation, pending provider state, a green parent
pipeline, or a review request is not completion.

Required accessible jobs and downstream pipelines must pass. Allowed failures,
manual jobs, skipped jobs, and explicit no-pipeline state follow project policy.
Canceled or superseded older pipelines do not decide the current gate. Missing
credentials or inaccessible required provider state is a blocker; transient
provider delay remains under monitoring or a supported wakeup until a stop
condition applies.

### Keep review focused on the change

Planning authors leave unchanged operational steps out of plans. In planning and
implementation review, rely on evidence from configured CI, native hooks, and
hosted reviewers for what it already verifies. Do not ask for duplicate proof or
turn unchanged runbook steps, artifact handling or retention, or runtime
procedures into planning or merge gates. If an observation about unchanged
operations is useful, record it at most as a nonblocking `defer`.

When a change modifies a CI rule, hook, review gate, or operational procedure,
review the changed part and its consequences. For example, check whether a
changed shared CI path filter skips jobs for other consumers; do not turn
unchanged jobs or an unchanged post-merge step into new gates. Tie any new
blocking condition to a hazard introduced or materially worsened by the
proposal or exact diff.

Existing required gates and their evidence rules still hold. Configuration alone
does not prove coverage or success. Missing, failed, or stale required evidence
does not pass.

## Hosted feedback follow-through

This is the canonical policy for automated PR/MR feedback dispositions, proposed
replies, discussion resolution, and monitor termination. Review normalizes
feedback read-only; Execute owns repairs; Finish owns authorized provider actions.

Read the complete feedback from every configured automated action, including
nonblocking suggestions, top-level recommendations, and inline discussions.
Track each concern and its source links through current-head review. A clean
summary, resolved thread, or newer result does not erase an applicable concern.
Use these outcomes alongside Review's repair routing:

- **implemented:** identify the change and verification that address the concern;
- **rejected with evidence:** explain why the concern does not warrant change;
- **acknowledged/no change:** explain why an observation needs no action;
- **deferred:** name the remaining concern, reason, owner or follow-up, and any
  required scope decision; deferral is not an implemented fix;
- **unresolved:** identify the missing evidence, repair, or decision.

Rejecting a proposed implementation does not dismiss the underlying concern.
Assess a safe alternative separately; retain unresolved status if that concern
has not been settled. Private task-local evidence alone never justifies silently
resolving disputed hosted feedback.

Do not automatically post replies or resolve discussions. Complete relevant
repairs and wait for all configured automated actions on the current head to
finish, then present one proposed reply list for the open threads. Include the
exact destination, disposition, supporting change/test evidence, and exact
rendered reply for each entry. Include top-level feedback when it also needs a
response. If work is blocked or monitoring expires, report the incomplete state
and any prepared drafts without calling them a completed feedback batch.

Obtain explicit approval for the destination-bound reply list before posting;
apply the provider-message contract below, including required attribution.
Posting approval does not authorize resolution. Leave threads open unless the
user explicitly authorizes resolution of the named threads. Even then, first
post the approved rationale (or verify an existing adequate explanation), read
it back, and only then resolve. Approval may cover both actions when it expressly
names both. Re-read current head and thread context before acting; changed
content or destination requires renewed reply approval. Failed or unverified
posting leaves the thread open. Never substitute an MR-description edit for an
unapproved discussion reply.

Report technical findings addressed, configured automation completion, and
hosted threads awaiting explanation, posting approval, or resolution separately.
Do not report all feedback addressed or full hosted readiness while these remain.
An open thread is not permission to close it to make a structural gate pass.

### Monitor stop conditions

A task-scoped recurring feedback monitor stops when its work is complete, or
when automation and relevant repairs are complete and only user approval for
the proposed replies or resolution remains. Stop after authorized replies have
been posted and verified if no automated work remains; do not poll for approval
or to manufacture permission to resolve threads. First check for automation
actually triggered by the authorized action.

Also stop after 60 minutes without meaningful progress, unless the user sets
another inactivity window. Record the last meaningful change in task-local
monitor state: source/target changes, relevant CI/reviewer job transitions, new
feedback, or repair progress. Identical snapshots, timestamps from polling,
repeated errors, review-request retries, and heartbeat wakes do not reset it.
Initialize the window at monitor start; retain it across wakes. An inactivity
stop preserves pending or unknown results, including stalled jobs or inaccessible
provider state; it never proves completion or cancels CI/Nitro jobs.

Disable the exact recurring automation using its supported stop/pause operation
and verify it is inactive. Stop polling and scheduled wakeups too. Do not merely
announce completion while leaving the schedule enabled. For a shared monitor,
remove only the completed/stalled artifact; disable it when no watched work
remains. Report the reason, last progress time, unfinished work, and resume action
once. If disabling is unavailable or fails, report that concrete blocker without
claiming the automation stopped. Do not restart it automatically on a later wake
or replace it through lane recovery. User-authorized resumption starts a fresh
window and refreshes current provider state, respecting any unexpired rate-limit
cooldown. These stop conditions bound the continued-monitoring requirement and
do not authorize merge, deployment, cleanup, or provider-message submission.

### GitLab monitoring cadence and rate-limit recovery

A GitLab snapshot is one bounded collection of the MR, pipeline, notes,
discussions, and configured-reviewer state needed for the current decision.
Finish designates exactly one monitor owner per MR. Review and other agents
consume that owner's current evidence instead of establishing another repeat
poller.

Allow one immediate snapshot after a relevant push, review request, or provider
mutation. While state remains pending, the monitor may make one lightweight
MR read at most every 60 seconds. Take a full snapshot immediately when that
read shows a change in source head, head pipeline status, note count, or last
update time. Otherwise start the next full snapshot no sooner than
five minutes after the prior snapshot completes. A status request reports the
latest timestamped snapshot and its age; it does not force an early provider
read. Use a timer or supported wakeup for the delay. Do not poll the clock.
Apply the
task-local serialization rule in `investigation-and-implementation.md` when
several MRs share a GitLab host and credential.

On HTTP 429, abort the remaining reads in the current snapshot and suspend all
task-local GitLab reads and writes that share the host and credential. Compute
the resume deadline from the latest valid `RateLimit-ResetTime`,
`RateLimit-Reset`, or `Retry-After` value, add a 60-second safety buffer, and
never retry in less than five minutes. If no valid deadline is available, wait
15 minutes; consecutive recovery probes that also receive 429 use fallback
floors of 30 minutes and then 60 minutes. At the deadline, permit one monitor
owner to make one lightweight MR read as the recovery probe. Resume serialized
snapshots only after that probe succeeds, and reset fallback escalation after a
successful provider read. Never fan out recovery probes or treat a 429 as clean,
failed, or terminal feedback.

Monitoring ownership, cooldown, and cached evidence remain task-local. Do not
persist them in the repository, a machine-global lock, or a second provider
state system.

## Hosted artifact maintenance

- Before mutating an existing PR/MR, read its current head, target, state,
  description, discussions, approvals, and CI state needed by the action.
- After a commit changes scope, behavior, approach, deployment requirements, or
  reviewer-facing content, align the PR/MR description before requesting review.
- Describe the final diff. Do not narrate reverted approaches, local reviewer
  identities, private paths, fingerprints, ledgers, or author-only process.
- Verification sections contain behavior-specific reviewer evidence,
  reviewer-requested proof, or actionable gaps. Omit routine command logs,
  passing CI, and clean automated-review state unless they are the subject of
  the change or expose a gap.
- Preserve template instructions and human-owned sections. A Testing section
  that explicitly requires owner or human input is never auto-filled.
- Read the hosted body back after creation or update; restore or block when
  manual content, links, checklist state, or protected sections were damaged.

### Agent-authored provider messages

Before submitting a human-readable GitLab or Linear comment, discussion reply,
note, issue comment, or project update through the user's identity:

1. Show the exact provider destination and exact rendered draft, including this
   notice:

   > Automatically generated by `<active harness>`. Approved for submission by Rene Hernandez.

   Replace `<active harness>` with the actual generating harness name. Never claim a different generator.

2. Ask for explicit confirmation of that destination-bound draft. Do not submit
   it until the user confirms it.
3. Submit only the unchanged confirmed draft to the confirmed destination.

Implementation, delivery, Finish, or prior provider-write authority does not
replace this message-specific confirmation. Contract-preserving wording from an
approved outline is still an unconfirmed draft. If content or destination
changes, obtain a new confirmation for the new destination-bound draft before
submission.

This checkpoint does not apply to command-only review notes such as
`/request_review @nitro`, service-generated output posted through a distinct
service identity, commits, PR/MR titles or descriptions, issue bodies, or
historical messages. Do not add the notice to those exempt surfaces.

For a human-readable provider comment outside this GitLab and Linear
checkpoint, such as a GitHub comment, retain `Co-Authored by: <harness>`. Do
not use the GitLab/Linear approval notice there. Replace `<harness>` with the
active agent harness name. Do not add that footer to commits, PR/MR
descriptions, issue bodies, service-generated output, command-only review
notes, or historical
messages.

## GitLab review requests

Request or re-request GitLab review through a new top-level MR note containing
only the slash command:

```text
/request_review @alice @bob
```

Use one note for all reviewers in that request. Do not edit an old note, reply
inside a discussion, modify the MR description, or change the reviewer field as
a substitute.

When active Fullscript project policy selects Nitro, apply
[the Fullscript Nitro rule](fullscript/nitro-review.md) as the canonical owner
for request timing, command selection, duplicate suppression, latest-head
feedback closure, and human escalation.

Before publishing or requesting hosted review for a final implementation,
measure its complete effective diff. A non-removal MR targets at most 10 changed
files and 500 additions plus deletions. More than 15 files or 1,000 changed
lines returns to Plan unless the user approved a semantic exception bound to
the named artifact, accepted outcome, and unsafe-to-split rationale. Report
current identities and counts, but preserve the exception across
contract-preserving changes. Renew it only for a material outcome, ownership,
behavior, deployment, review-boundary, or split-rationale change. A
non-removal final MR with more than 50 changed files is prohibited.

A removal-only MR has no numeric file or line cap when it adds no replacement
behavior, new file, new dependency, migration, or unrelated refactoring.
Necessary retirement fallout in existing paths, including dependency removal,
remains eligible. Bind its
declared paths and counts to the authoritative target-base-to-source-head Git
diff and bind the semantic classification to the passed exact-head
`diff-review`. The complete disposable POC is also exempt.

GitHub PR review does not request, poll, normalize, or gate on Codex-authored
review feedback. `codex-review-feedback` remains retired.

## AI repository delivery

- Ship one coherent final MR for ordinary work. The AI repository's 15-file
  and 1,500-changed-line targets are advisory. The managed Pi light workflow
  overlaps one implementation review with Ready publication and allows up to
  three repair rounds without re-review; the [workflow contract](../skills/herdr-orchestration/references/workflow.md) owns its gates.

- For this repository, the selected `personal` profile uses GitHub `origin` with neither required hosted CI nor an automated hosted reviewer.
- The selected `work` profile uses GitLab `origin` with Nitro on Fullscript GitLab.
  These routes describe this repository on each machine, not every repository
  opened on that machine. Verify the selected AX profile and the actual origin
  push URL before publication. If profile and origin disagree, resolve the
  routing mismatch with the user; do not silently switch hosts or reviewers.
- A single or root MR targets
  `main`; each stacked descendant targets its immediate predecessor branch until
  that predecessor merges and the child is retargeted.
- Other remotes are not publication targets unless explicitly selected. When
  origin has multiple push URLs, publish only to the selected provider URL.
- Finish verifies open Ready artifact identity on the personal GitHub route without requesting or polling an absent reviewer or CI gate. On the work Fullscript GitLab route, retain the canonical Nitro request, CI, and feedback policy. Never apply Nitro policy to the personal GitHub route. A not-required gate is not reported as passed or waived.
- No planning-only MR is created. A POC is draft and closes unmerged. An atomic
  plan and its implementation form one change set in one final MR, with no POC
  phase; OpenSpec produces one final MR per top-level delivery unit.
- Under Standard delivery: Every final MR is created as draft and verified live
  as draft. Local Review, CI, approvals, hosted review, and technical readiness
  never remove draft status. Explicit eligible Fast delivery creates or updates
  its one final MR as Ready under the canonical profile contract.
- Once a PR/MR is marked ready, preserve that state through every later
  workflow step. A changed HEAD, restack, target-base movement, failed or
  pending CI, review feedback, revalidation, or follow-up repair never
  authorizes returning it to draft. Only a user request that names that exact
  PR/MR and specifically asks to return it to draft authorizes the transition.
  An agent-authored heartbeat or monitor prompt does not constitute user
  authorization to return a PR/MR to Draft. If live provider state is Ready,
  never issue `--draft` or another draft mutation; preserve Ready and repair
  any stale monitor instruction before continuing.
- Final implementation never uses POC commits or ancestry.

## Multi-unit final delivery

- Top-level delivery-unit order defines one total Git predecessor chain.
- Logical dependencies control semantic eligibility; the total chain controls
  branch ancestry and merge order.
- Seed every branch/worktree before implementation. Create the real-diff MRs
  one after another in total Git order: the root targets the normal branch and
  each descendant targets its immediate predecessor. Do not create empty
  placeholders.
- Implement semantically eligible units concurrently in singly owned
  worktrees. After initial publication, do not restack descendants when an open
  predecessor changes; their gates remain provisional.
- A descendant Finish lane may start as soon as its immutable packet is known,
  while provider mutation waits for the target branch to exist remotely and
  match the packet's expected target-base identity. CI and hosted review for
  already published units continue independently of that ordered mutation.
- Set formal GitLab blocking dependencies when the provider supports them.
- Merge only the explicitly authorized final unit. When the user authorizes a
  stack or sequence, merge those named units from the bottom of the chain to
  the top. Use each live source HEAD as the merge guard.
- After a predecessor squash-merges, refresh only its immediate child, verify
  its target changed to the default branch, and restack it with the verified
  merged commit and old predecessor head so predecessor commits are not
  replayed. Deeper descendants remain untouched until their predecessor merges.
- Restack pushes use an exact expected remote-head lease. On lease rejection,
  inspect external commits and re-establish ownership before integrating them;
  never retry by blindly accepting the new remote SHA.
- Every changed descendant effective diff reruns its delivery budget, local
  Review, CI, approvals, and configured hosted automated review before merge.
- Stop before the next merge when default-branch CI for the landed predecessor
  is failed, blocked, or unavailable under project policy.
- Under Standard delivery: Technical stack readiness leaves every MR draft until merge authority marks
  it ready. Single-MR authority marks only that MR ready, waits for any review
  triggered by that transition, and is consumed after merge. Restack and
  revalidate its immediate child while preserving that child's current draft or
  ready state. A child that has never been marked ready remains draft; an
  already-ready child returns to draft only on the exact user request defined
  above. User-authored stack or sequential scope may continue only across
  patch-equivalent restacks. A material effective-diff change stops the sequence
  before every affected MR
  and requires renewed authority.

## Commit and artifact titles

- Choose semantic prefixes from consumer impact and release behavior, not from
  the apparent file type.
- Inspect repository release configuration and recent history before choosing a
  prefix that may publish or version an artifact.
- Do not add AI co-author attribution to commit or PR/MR titles and
  descriptions.

## Linear

- Before repository implementation begins for a Linear-tracked issue, route one
  pre-implementation ownership step through Finish. Finish re-reads the issue
  and, when present, its project through the selected Linear provider route,
  then resolves the authenticated Linear user. An issue without a project
  skips only the project-lead branch. This invokes Finish as the sole
  provider-write owner, not as a transition into terminal Finish work.
- If the issue is unassigned, assign it to the authenticated Linear user. If it
  is already assigned to the authenticated Linear user, continue. If it is
  assigned to another user, stop before repository or provider mutation and ask
  the user for instructions.
- When the issue's project has no lead and its verified creator is the
  authenticated Linear user, assign that user as the project lead. Never infer
  project creation identity, and preserve an existing project lead. When
  project lead or creator metadata is unavailable, skip and report the
  project-lead update; do not block an otherwise verified issue assignment.
- Once start-work authority exists and no assignee conflict remains, apply the
  eligible start-work ownership mutations without another prompt. Change only
  the eligible assignee and project-lead fields, then verify the changed fields
  by readback before implementation starts. The accepted start-work policy is
  confirmation for these eligible scalar writes, including the conditional
  project-lead update; it does not confirm any other provider action.
- Block implementation and report the concrete failure when a required
  ownership read, authenticated-user resolution, write, or readback is
  unavailable, fails, or does not match. This pre-implementation Finish step
  grants no publication, merge, deployment, cleanup, or unrelated provider
  authority.
- Never assign an automated agent as a Linear delegate without explicit user
  confirmation.
- Create issues in the project's delivery-ready status required by active
  policy; never invent a fallback status.
- Scope, acceptance, and verification remain canonical in the Plan artifact.
  Linear remains canonical for assignment, priority, scheduling, and status.
