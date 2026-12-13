# Confirmed Agent Provider Messages

The original attribution wording in this plan has been superseded. See
[Agent-authored provider messages](../../rules/git-and-review.md#agent-authored-provider-messages)
for the current footer and marker. The exact-draft confirmation still applies.

## Goal

Require every human-readable GitLab or Linear message written by an agent under
Rene Hernandez's identity to be shown as an exact destination-bound draft and
explicitly confirmed before submission. The footer discloses that the message
was automatically generated on Rene's behalf without stating his approval.

## Accepted Decisions

- Cover agent-written GitLab and Linear comments, discussion replies, notes,
  issue comments, and project updates submitted through Rene's identity.
  [confidence: 0.98 - certain | reason: these are the accepted human-readable
  provider-message surfaces]
- Before each submission, show the exact draft, including its footer and marker,
  and identify the exact provider destination. Only Rene's explicit
  confirmation of that draft authorizes submission. General implementation,
  delivery, or Finish authority does not satisfy this checkpoint. [confidence:
  0.99 - certain | reason: the accepted behavior requires drafting and
  confirmation before submission]
- Require a new confirmation when either the approved message content or its
  destination changes. [confidence: 0.97 - certain | reason: otherwise the
  submitted message would differ from what Rene reviewed]
- End each covered message with the attribution required by the canonical rule.

- Exempt command-only review notes such as `/request_review @nitro` and
  service-generated bot output with a distinct service identity. Preserve the
  existing exclusions for commits and PR/MR descriptions. [confidence: 0.97 -
  certain | reason: Rene accepted these exclusions and these artifacts are not
  human-readable replies submitted as Rene]
- Replace the existing `Co-Authored by: <harness>` comment footer for covered
  GitLab and Linear messages. It identifies a collaborator but does not disclose
  automatic generation.

## Scope

### In Scope

- Update the footer and session marker in `rules/git-and-review.md` and keep
  the exact-draft confirmation for GitLab and Linear.

### Out Of Scope

- Changes to Finish or provider skills, and new tests.
- Changes to Nitro's own bot-authored messages or another service's provider
  identity.
- Disclosure in commits, commit metadata, PR/MR descriptions, issue bodies, or
  other non-message artifacts.
- Confirmation for command-only review notes.
- Changes to provider permissions, authentication, APIs, or UI behavior.
- Retrofitting or editing already-submitted GitLab or Linear messages.
- Merge, deployment, or cleanup.

## Reuse And Deviation Contract

`rules/git-and-review.md` remains the canonical rule. Its existing GitLab and
Linear confirmation gate binds the exact draft and destination to Rene's
confirmation without stating approval in the message. Command-only and
distinct-service messages keep their existing automatic path.

## Atomic Implementation Unit

Deliver one AI-repo MR containing the rule update and this plan.

## Acceptance Criteria

- An agent cannot submit a covered GitLab or Linear message until Rene confirms
  the exact draft and destination shown in the task.
- General implementation, delivery, Finish, or prior provider-write authority
  never substitutes for message-specific confirmation.
- Covered messages include the attribution required by the canonical rule.
- Any content or destination change invalidates the earlier confirmation.
- Command-only review notes and distinct-service bot output remain automatic.
- Commits, PR/MR descriptions, issue bodies, and historical messages remain
  unchanged.

## Verification Strategy

- Run `vp run charter:validate` and `vp run skills:validate`.
- Run `vp run ax sync` with an isolated HOME and runtime root. Check the synced
  rule for the footer, hidden marker, and visible Linear metadata guidance.
- Commit through the native hooks.

## Risks And Controls

| Risk | Control |
| --- | --- |
| Normal Finish authority bypasses confirmation | Keep the explicit confirmation gate in the canonical rule. |
| A message is changed after confirmation | Bind approval to the exact body and invalidate it after any content change. |
| Approval is reused for the wrong record | Include the exact provider destination in the confirmation boundary. |
| Machine commands become unnecessarily interactive | Preserve the narrow command-only exemption. |
| Service output is attributed to Rene | Exempt messages produced under a distinct service identity. |
| Similar rules drift across GitLab and Linear skills | Keep the detailed contract in the canonical rule. |
