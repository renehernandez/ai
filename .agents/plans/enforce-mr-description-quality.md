# Enforce reviewer-facing change descriptions

## Objective

Create and maintain PR/MR descriptions that explain the current change clearly
without requiring the user to request structure, rationale, or wording repairs.

## Accepted approach

Extend `change-request-create`, the existing description owner. Without a
required project template, use `Summary`, `Relevant changes`, and `Review focus`
as the three default headings. Required templates retain their headings while
meeting the same content responsibilities. Preserve human-owned sections and
existing tracking relationships.

The summary explains the problem and resulting behavior. Relevant changes
explain material changes and their reasons. Review focus names concrete
decisions, risks, or behavior a reviewer should inspect. Use plain English,
retain necessary technical names, and preserve useful rationale when shortening
text. Include behavior-specific evidence only when it helps assess the change;
omit routine CI inventories and private workflow narration.

Before publication, compare the proposed body with the current effective diff.
After repairs change the described behavior, reconcile the description before
requesting review and reporting readiness. Read back the saved body and assess
its content, not just whether the write succeeded. Existing provider and human
ownership boundaries remain in force.

## Reuse and deviations

The inspected description policy already owns template preservation, evidence
selection, and hosted readback. Finish already invokes that owner, and the
skills/rules evaluation harness already runs isolated authoring scenarios.
Extend those owners and reuse the communication rule's plain-English standard.
Do not add a second description skill or a parallel publication mechanism.

The existing description evaluation mostly observes declared behavior labels.
Extend proof to inspect the actual generated description. Structure assertions
cannot prove comprehensibility; use live authoring scenarios and independent
semantic review for clarity and preservation of meaning.

## Acceptance and proof

Descriptions use the default structure or the required project's structure,
explain the final behavior and its rationale, and preserve protected content.
Exercise previously observed failures: missing headings, dense wording, lost
rationale, routine pipeline inventories, and stale descriptions after repairs.
Show failing baseline evidence, then repeat the same scenarios with the updated
skill. Verify required-template and human-content preservation as countercases.

## Delivery and limits

Deliver one atomic plan and implementation in one draft GitLab MR. Keep review
receipts task-local. Run native hooks and the required local and hosted review
before technical readiness. No dependency changes, merge, or live runtime
activation are included. Activate the managed skill only after an authorized
merge through the existing default-branch AX workflow.
