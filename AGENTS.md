# AI repository

Use `vp run <script>`, `vp exec <tool>`, and `vp install` in this checkout. Run
repository setup with `mise run setup`; commit through the native Vite+ hooks.
See [project commands](rules/project-local.md).

Ship one coherent MR/PR to `main`. The `work` profile publishes to Fullscript
GitLab `origin` and uses Nitro; the `personal` profile publishes to GitHub
`origin` and requires neither hosted CI nor an automated reviewer. Confirm the
actual push URL and active project policy. Push directly to `main` only when the
user directly asks and confirms under the global instructions (for example, a
fast-forward mirror sync). Never force-push.

The user's direct request takes precedence as described in the global instructions.

Prove runtime changes before merge with isolated HOME and runtime roots. After
merge, locate the clean worktree on `main`, run `git pull --ff-only origin main`,
verify it matches `origin/main`, then run live `vp run ax sync` and
`vp run ax validate` from that worktree. Never sync live from a feature worktree.

Prompt changes use structural validation (`vp run charter:validate`,
`vp run skills:validate`) and focused on-demand behavioral evals. For managed
delivery prompts, run
`vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts`. Native hooks
run deterministic proof; live model evals are not a commit gate.
