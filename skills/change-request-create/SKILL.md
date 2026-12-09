---
name: change-request-create
description: Use when creating or updating any GitHub pull request or GitLab merge request, including provider-explicit requests, mixed-host repositories, existing PR/MR URLs, or review-routing policy.
---

# Change Request Create

## Select one destination

This skill owns provider choice, open-artifact reuse, titles and descriptions.
It uses existing publication authority; it does not grant merge or other
terminal authority. Resolve the route in order: explicit user instruction
(including a named artifact), project policy if present, selected runtime
profile, then Git remote evidence. Confirm that an existing artifact matches
this route; do not silently switch. Missing project instructions are normal.
Unknown or inaccessible CI/reviewer configuration is not verified absence.

From the repository, run this skill’s `scripts/push-destination.ts <remote>`
with Node (use the script’s absolute path). If several push URLs exist, pass
the single policy-selected exact URL as the second argument. If none is selected,
stop before pushing. Push to that URL only, never to a multi-URL remote name.
Read hosted state before pushing, reuse the matching open artifact, and do not
reuse a branch whose only artifact is closed or merged without direction.

## Publish

Require an exact, clean branch head that passed native hooks. Standard and Fast
publish Ready; create or change to Draft only on explicit request for that
artifact. Observe the live head and state after mutation. Use only the selected
provider mechanics:

- [GitHub](references/github-provider.md)
- [GitLab](references/gitlab-provider.md)

## Reviewer-Facing Description

Load [description policy](references/description-policy.md) before composing or
updating a body. Its description acceptance gates publication and readiness:
validate structure and meaning against the current diff, then recheck the saved
body. Aim for the 150-word target. Preserve project templates, human-owned
content, checklist state, and ambiguous sections. Command success without safe
readback does not pass.

Describe what changed, why, reviewer focus, and only evidence or gaps that
materially change review confidence. Keep private workflow state, local support
paths, routine green checks, and author-facing gate narration out of the body.
Provider adapters must consume the finalized policy-compliant title and body
unchanged.

For GitLab work with relevant Linear issues, classify each relationship before
mutation as closing or contributing. Ambiguous completion intent blocks for a
contract decision. An explicit no-issue result adds no relationship statement
and does not remove a human-owned Tracking section. Detailed body, template,
POC, and relationship rules live in the description-policy reference.

## Output

Return the artifact URL, provider, source and target branches, exact source
head, draft/readiness state, whether an existing artifact was reused, targeted
review evidence included, each package added/upgraded and why, relationship disposition or explicit no-issue result,
hosted readback result, and any reviewer-facing or recovery gap.
