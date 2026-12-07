# Keep review focused on the change

## Rule

A plan or review is about what the change builds. In every project, planning authors leave unchanged operational steps out of plans. In planning and implementation review, rely on configured CI, native hooks, and hosted reviewers for what their evidence already verifies. Do not add duplicate proof or turn unchanged runbook, artifact handling or retention, or runtime procedures into planning or merge gates. If an unchanged operational observation is useful, record it at most as a nonblocking `defer`. [confidence: 0.98 - certain]

When the change modifies a CI rule, hook, review gate, or operational procedure, review the changed part and its consequences. For example, a changed path filter in shared CI deserves review for its effect on other consumers; unchanged jobs and an unchanged post-merge runbook step do not become new gates. Tie any new blocking condition to a hazard introduced or materially worsened by the proposal or exact diff. Existing required gates and their evidence rules still hold: configuration alone does not prove coverage or success, and missing, failed, or stale required evidence still does not pass. [confidence: 0.98 - certain]

## Ownership and wiring

Add one subsection, **Keep review focused on the change**, under **Review and Finish boundary** in `rules/git-and-review.md`. Both AX profiles already ship this owner. Follow the existing one-line rule link pattern in `skills/review/SKILL.md`. Add one shared pointer to every canonical lens's `evidenceQuestions` in `skills/review/scripts/review-contract.ts`; direct reviewers to the subsection in the active AX instructions, not the repository under review. The existing catalog CLI already carries these fields into managed reviewer snapshots. Keep the pointer with the lens definitions rather than splitting the catalog for this change. No new policy copy, runner changes, or gate logic. [confidence: 0.97 - certain]

## Proof

- First visible proof: the real catalog CLI exports the subsection pointer for every lens in both phases. Add the focused assertion in `tests/unit/review-workflow-contract.test.ts`, reusing its existing catalog test; verify the skill link reaches the same heading.
- `writing-skills` requires live RED/GREEN here because a link test cannot prove reviewer judgment or restraint. Use one task-local, clean-context scenario before and after the change: the same proposed or actual shared CI filter edit, with an unchanged job and post-merge step. The reviewer should flag the selector's consequence without inventing operational gates. Use an isolated runtime and no provider writes. Report unavailable RED before editing and never count unavailable model evidence as a pass. No committed scenario or new harness.
- Run `pnpm run skills:validate` and `pnpm run charter:validate` on the final staged change, then commit through native hooks. The registry requires staged `tests/unit/review-workflow-contract.test.ts` (`removal-only-evidence`), `tests/unit/agent-workflow-lifecycle.test.ts` (`lifecycle-authority`, `stack-delivery`), and `tests/unit/skill-rule-eval-contract.test.ts` (`skill-rule-evals`). Reuse their existing RED/GREEN pairs; limit supporting assertions to preserving existing gate authority and Review coverage. No registry or charter-gate test change is needed. [confidence: 0.97 - certain]

## Delivery and rollback

One atomic plan and one final MR to `main`, about seven files and below the normal delivery budget. Keep the rule, its consumers, and their proof together. Use exact-head review and Ready publication under the managed workflow, with only the hosted gates required by the verified route. No merge, deployment, cleanup, or live runtime sync is authorized. Roll back the change with one normal revert; no migration is needed. [confidence: 0.96 - certain]
