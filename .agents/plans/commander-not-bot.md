# Commander in regular Orca sessions

## What you asked for

Make Commander the interactive default for user-started Pi sessions in Orca. Reuse the existing role prompts, routes and native supervision. Explicitly dispatched coordinators (orchestrators), implementers and reviewers retain their assigned roles. No bot, floating workspace or Linear prerequisite.

- Commander owns design artifacts only in the original workspace, never implementation. Use OpenSpec when applicable, otherwise the agreed design. Record decisions, dependencies and delivery references so a fresh session can reconcile them with Git, Orca and provider state without relying on chat or duplicating work.
- Keep each throwaway POC local in its own worktree with a disposable implementer; use a disposable coordinator when independent validation is needed. Carry validated findings, not experimental code or agent history, into production.
- Ask Fast or Standard once per initiative. Start each authorized, actionable MR in a dedicated worktree with a fresh supervised coordinator, even for one MR. Support same and different repositories. Pass the approved design slice, dependencies, mode and relevant project constraints. Preserve existing delivery, review, single-writer and authority boundaries.
- Coordinators own local plans and revisions from independent feedback. Escalate shared design, scope or dependency impacts and report ready/blocked, not routine repairs. Commander reconciles changes, seeks user decisions where required and updates affected coordinators. For a Ready delivery, Commander forwards exact user merge authorization to its coordinator, which reports the merge and post-merge outcome. For an external merge, the user resumes Commander and it verifies the merge before releasing dependents.

Proof: align directly affected structural expectations and focused behavioral cases. Run `vp run charter:validate`, `vp run skills:validate`, `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts` and native hooks. Use isolated roots for runtime proof; no live sync or infrastructure changes. One Ready GitLab MR to main.

## Extra, needs your yes

No extras.
