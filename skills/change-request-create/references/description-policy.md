# Reviewer-Facing Description Policy

Load this reference when composing or updating a PR/MR title or body. The main skill owns the approved content; provider references only retrieve and mutate the hosted artifact.

## Structure and Meaning

Without a required project template, use these headings in this order:

- `## Summary`: explain the problem, the fix, and the reason in at most three
  sentences.
- `## What was asked for`: list the changes the user asked for.
- `## Extras the user approved`: list only changes the user approved separately.
  If there are none, say "No extras."
- `## Review focus`: name at most three specific decisions, risks, or behaviors
  worth inspecting. For a small change, identify its main correctness condition;
  do not invent risks or ask for generic review.

Use one bullet per behavior change in the two lists. Do not list files, function
names, or tests. Name a code identifier only when the reviewer needs it to find
or judge the change.

A required project template keeps its headings and order. Meet the same content
responsibilities within its editable sections, including both named lists.
Do not append duplicate default sections. Preserve human-owned content and
required Tracking sections separately. Do not invent content merely to fill a
heading.

Write for a reviewer who has not followed the task. Apply the plain-English
standard in `rules/communication.md`: name what changes and why, unpack dense
phrases, and explain necessary unfamiliar terms while retaining exact technical
identifiers when needed. Keep the reason for the change and leave implementation
narration to the diff.

Aim for 150 words or fewer of agent-written text in the managed sections.
Exclude project template boilerplate, human-owned sections, checklists, and
lines under `## Tracking`. Trim first. Go over the target only when a reviewer
needs the extra text to judge risk.

## Description Acceptance

Before creation or update, read the final effective diff and the current body.
Evaluate the actual proposed title and body against all of these criteria:

1. The default headings or required template are present, ordered, and useful.
   Every change in the diff belongs in one of the two lists.
2. A reviewer can understand the problem, resulting behavior, and reason without
   reading the conversation. Concrete statements replace compressed jargon.
3. Material changes and review focus match the current diff. Remove superseded
   plans, reverted approaches, unsupported claims, and unrelated observations.
4. Evidence explains a changed behavior or relevant gap. Routine green checks
   and private workflow narration do not stand in for review context.
5. Protected content, links, and checklist state remain intact.
6. Remove any line a reviewer would not miss after reading the diff. Stay
   within the word target unless the reviewer needs the extra text to judge risk.

Repair failures before publication. Correct headings alone do not pass this
content review. Reconcile after repairs change behavior, scope, approach, or
reviewer concerns, before requesting review and again before readiness.
When the diff changes what the body describes,
rebuild the managed sections from the final diff. Replace rather than append,
and remove superseded approaches and references to earlier review rounds.
Otherwise, leave the body untouched.

After mutation, read back the hosted title and body and apply the same criteria
to the saved content. A successful command or byte comparison alone does not
establish quality. Keep the acceptance result task-local; never add this
checklist or a compliance claim to the description. A failed or unverified
description acceptance blocks publication completion and readiness. Ownership
ambiguity follows the preservation rules below, not permission to overwrite.

## Evidence Selection

Start with reviewer focus, then include only evidence that proves changed behavior,
answers a reviewer request, or exposes an actionable gap. Useful evidence may include
targeted regression fixtures, reproduction steps, browser routes or console checks,
migrations, deployment checks, and failed, pending,
missing, unavailable, or stale hosted checks. Mention a test only when it proves
a specific risky behavior. Never mention the committed plan file.

Omit local skill or plan paths, subagent gates, fingerprints, ledgers, private
thread metadata, raw support artifacts, routine formatter/linter/typecheck or
hook commands, clean Nitro state, ordinary green CI, and operational
verification that does not assess a changed surface. When a support artifact is
relevant, use a summary, hash, thread reference, note/discussion ID, or stable
correlation ID instead of a local filesystem path.

Verification is reviewer-risk evidence, not a command inventory. Keep workflow
completion evidence in the task-local ledger or final report unless a reviewer
needs it to evaluate this diff.

## Templates and Updates

Prefer the project template and preserve its structure. For GitHub inspect:

- `.github/pull_request_template.md`
- `.github/PULL_REQUEST_TEMPLATE.md`
- `.github/PULL_REQUEST_TEMPLATE/*.md`

For GitLab, use surfaced provider/project templates and repository conventions
under `.gitlab/merge_request_templates`. Ask when several templates match and
no accepted choice or repository convention resolves them.

A section reserved for the author, MR owner, or a human is not AI-owned. Leave
it untouched, including a Testing section that says AI-generated descriptions
cannot replace manual verification.

When updating, fetch the current title/body and preserve reviewer notes, links,
resolved checklist state, and manual sections. Apply the rewrite only to
content bounded by managed markers:

```markdown
<!-- change-request-create:start -->
...
<!-- change-request-create:end -->
```

Ask before replacing ambiguous ownership. Never use a direct CLI/API body
update to bypass description review. After creation or update, read the hosted
body back. Restore safely when protected content was damaged; otherwise return
the exact recovery blocker.

## OpenSpec POCs

Use the normal reviewer-facing template. Prefix the title with `POC:` and state
that the artifact is review-only and must close unmerged. Do not add local
Review results, pipeline IDs, automated-review state, or lifecycle-ledger
content merely because the artifact is disposable. The description never
authorizes closure; Finish's exact POC-disposal authority remains required.

## Linear Relationships in GitLab MRs

Classify every relevant issue before approving the body:

- `closing`: this MR independently satisfies the accepted issue scope; write `Closes PAD-123`.
- `contributing`: this MR advances but does not independently complete the scope, including POCs and incomplete stack units; write `Related to PAD-123`.

Put one plain statement per issue under `## Tracking`. Do not Markdown-link the
key in the statement. Classify mixed issues separately. A URL, branch, title,
or commit may identify a candidate issue but does not establish completion
intent. If a relevant issue exists and the relationship is unclear, block
publication for clarification. Do not promise a literal provider status name.

Carry the finalized policy-compliant title/body plus each task-local relationship expectation, or
an explicit no-issue result, to the GitLab adapter. The adapter validates but
does not choose the relationship. With no relevant issue, add no relationship
or new Tracking section and preserve existing human-owned Tracking content.
