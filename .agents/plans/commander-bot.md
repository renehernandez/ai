# Commander bot

## Goal

An Orca bot coordinates work across projects so the user stops doing it by
hand. Linear is the control center. The Commander only orchestrates. It never
changes code, merges, or approves.

## Approach

1. Add `hooks/pi/prompts/commander.md`, short and under the prompt budget. Each
   run, the Commander:
   - Rebuilds its view from live sources and ignores its memory. Sources are:
     - Linear issues assigned to the user or created by the Commander, with
       their blocked-by links.
     - The GitLab state and blockers of each linked MR, identified by full
       project URL.
     - `orca worktree ps` and `orca reference find`.
   - Creates and updates Linear issues for new work, follow-ups, and blocked-by
     links. Issues follow
     `skills/change-request-create/references/description-policy.md`: a title,
     a one-line goal, what done means, and links.
   - Starts unblocked issues that have no workspace. It runs
     `orca worktree create --agent pi --prompt <issue link and goal>`, then
     `orca reference add`. If a workspace exists, it messages that workspace
     instead.
   - Wakes a coordinator with a handoff when a blocker in another project
     merges.
   - Stops and reports when Linear, GitLab, and Orca disagree.
   - Reports briefly what it did and what waits on the user.
2. In `instructions/AGENTS.md`, add one line saying the Commander follows
   `commander.md` instead of the coordinator delivery flow.

There is no `roles.json` change, no script, and no new state. The bot and its
automation set the model to Opus 5.5 at medium effort.

## Proof

- Before merge:
  - Run `vp run charter:validate`, `vp run skills:validate`, and the hooks'
    checks.
  - Run `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts`,
    because `AGENTS.md` changes.
  - Confirm that `ax sync` installs the new prompt. Use an isolated HOME.
  - Do one report-only run of `commander.md` against the
    aws-terraform !5350 → helm-charts !4940 → hw-admin !127591 chain. It
    should give the right order and name no actions.
- After merge, each step needs the user's word:
  - Run `ax sync` from the clean `main` worktree.
  - Offer the bot with `--agent pi`. Its `SOUL.md` says to read and follow
    `~/.agents/hooks/pi/prompts/commander.md`. The user accepts the card.
  - Add a schedule automation for the bot with the Opus 5.5 medium model and
    no precheck.
  - Do one live run. It should run Pi on Opus 5.5 and send one handoff that
    reaches a coordinator.
