# Reviewer-Facing Description Policy

The change-request skill owns the title and body. Provider adapters use the
finalized text unchanged.

## Default body

Without a required project template, start with these headings in order:

- `## Summary`: state the problem and why this change addresses it in at most
  three sentences. If packages were added or upgraded, give their names and
  reasons on one line here. Otherwise, omit the package line.
- `## Review focus`: give at most three concrete points worth checking.

Add `## Implementation details` only for a design decision with trade-offs.
State the decision and its trade-off. Add `## Tracking` only for an issue
relationship. Do not enumerate the changes; the diff shows them. The asked-for
and extras lists belong in chat and plans, not descriptions.

Write in plain English for a reviewer who has not followed the task. Never add
CI state, merge or rollout steps, approvals, testing or verification notes,
the plan file, local filesystem paths, or private workflow details. Aim for 150 words or fewer of agent-written text in
managed sections. Exclude template boilerplate, human-owned content, checklists,
and Tracking. Go over the target only if a reviewer needs the text to judge risk.

## Templates and updates

A required project template keeps its headings and order. Use its editable
sections; do not append duplicate default sections. Never change human-owned
content, including manual verification fields, links, and checklist state.
Look for GitHub templates in `.github/pull_request_template.md`,
`.github/PULL_REQUEST_TEMPLATE.md`, and `.github/PULL_REQUEST_TEMPLATE/*.md`.
For GitLab, check project/provider templates and `.gitlab/merge_request_templates`.
Ask when no accepted choice or convention resolves multiple matches.

Before creating or updating, read the final diff and current body. Check that
headings or the template are correct, the problem and review focus match the
diff, and protected content survives. Correct headings alone do not pass.
When repairs make the description stale, rewrite its managed text from the
final diff before requesting review and before readiness. Replace, don't append
review history. Otherwise leave the body untouched.

Update only content bounded by managed markers. Ask before replacing ambiguous
ownership.

```markdown
<!-- change-request-create:start -->
...
<!-- change-request-create:end -->
```

After mutation, read back the hosted title and body and apply the same criteria.
Command success or a byte comparison alone does not pass. Restore protected
content if safe; otherwise report the blocker. Failed or unverified description
acceptance blocks publication completion and readiness. Keep that result out of
the description.

## OpenSpec POCs

Prefix the title with `POC:` and state that the artifact is review-only and must
close unmerged. The description never authorizes closure; Finish still requires
exact POC-disposal authority.

## Linear relationships in GitLab MRs

Classify each relevant issue before publication:

- `closing`: the MR independently satisfies the issue; write `Closes PAD-123`.
- `contributing`: it advances the issue without completing it, including POCs
  and incomplete stack units; write `Related to PAD-123`.

Put one plain, unlinked statement per issue under `## Tracking`. Classify mixed
issues separately. A URL, branch, title, or commit can identify an issue but
cannot prove completion intent. Block publication for unclear relationships.
Do not promise a provider status name. Pass the finalized title/body and each
relationship (or an explicit no-issue result) to the GitLab adapter. It validates
but does not choose. With no relationship, add no Tracking section or statement;
preserve existing human-owned Tracking.
