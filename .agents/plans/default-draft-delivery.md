# Carry bounded implementation requests through draft delivery

## Objective

A clear, bounded implementation request authorizes repository discovery,
implementation, and normal draft PR/MR delivery without a separate opening
approval turn. Completion includes required CI and configured automated
feedback. The agent must not stop at local implementation or publication alone.

## Accepted behavior

- Inspect repository precedent and constraints before editing. A settled change
  request can enter Execute directly; discovery is part of that work.
- Keep explicit exploration, planning-only, review-only, local-only, and no-push
  limits. Resolve genuinely material decisions before dependent changes.
- Infer acceptance from the conversation, without special confirmation words.
  A restriction explicitly limited to initial inspection ends when the user
  accepts the proposed implementation; a continuing no-push limit does not.
- Preserve the accepted delivery endpoint through ordinary questions,
  explanations, in-scope corrections, tests, and review repairs.
- Standard delivery commits through native hooks, pushes, creates or updates a
  draft change request, and follows required CI and automated review to closure.
  Preserve existing Ready state. Merge, deployment, infrastructure mutation,
  artifact disposal, and cleanup retain their separate authority boundaries.

## Reuse and deviation

The investigation and implementation rule remains the canonical authority
owner. Entry points and Explore/Brainstorming refer to that owner rather than
requiring an opening pause. Finish continues to own publication; its existing
contract consumes contextual publication authority instead of granting it from
confirmation words. The existing skills/rules evaluation harness owns isolated
model proof, with actual repository and provider evidence where applicable.

The deliberate policy change is removal of the mandatory separate Explore
response for settled implementation requests. Standard planning, native hooks,
review, draft state, and terminal-action limits remain intact. No new workflow
mode, orchestration service, dependency, or live-runtime change is needed.

## Delivery shape

One atomic plan and implementation in one draft GitLab MR targeting main.
Policy, its consumers, and contradictory tests change together so the runtime
does not retain both delivery defaults. No OpenSpec or disposable POC is needed.
The separate design-correction, Ready-trigger monitoring, and feedback-scope
improvements are outside this change.

## Acceptance and proof

Replay a bounded request and the observed proposal-then-acceptance sequence
against isolated instructions and providers. Assert observable implementation
and publication, rather than an agent's claimed mode or a particular wording.
Pair these with continuing no-push and read-only requests that cannot publish.
Include a question during accepted work to prove that the delivery endpoint
survives. Establish baseline failure and rerun the same scenarios after repair.
Keep model identity and limitations in task-local evidence.

Run structural skill validation, affected authority tests, and native hooks.
Review the exact published head and follow GitLab CI or verified no-pipeline
state plus Nitro feedback. The MR remains draft and the live AX runtime remains
unchanged until separately authorized merge and normal post-merge sync.
