# Commander bot

**Superseded by [Commander in regular Orca sessions](commander-not-bot.md).**
This plan is historical; do not follow its setup or schedule instructions.
The old `commander.md` entry only stops; it does not load the new interactive
prompt. This change does not verify or modify any deployed bot or automation.

## Goal

An Orca bot coordinates work across projects so the user stops doing it by
hand. Linear is the control center. The Commander only orchestrates. It never
changes code, merges, or approves.

## Approach

Commander behavior lives in `hooks/pi/prompts/commander.md`. Charter
validation enforces its 3,000-character cap. Use the Orca inbox as the wake
record, not Linear comments. Leave issue status changes to GitLab. A manual
inbox reset can repeat wakes for blockers that merged after workspace creation.

## Proof

- Before merge:
  - Run `vp run charter:validate`, `vp run skills:validate`, and the hooks'
    checks.
  - Run `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts`,
    because `AGENTS.md` changes.
  - Confirm that `ax sync` installs the new prompt. Isolate both HOME and the
    runtime root.
  - Do one report-only run of `commander.md` against the
    aws-terraform !5350 → helm-charts !4940 → hw-admin !127591 chain. It
    should give the right order and name no actions.
- After merge, each step needs the user's word:
  - In the clean `main` worktree, run `git pull --ff-only origin main` and
    verify that `HEAD` matches `origin/main`. Run `vp run ax sync` and
    `vp run ax validate` with isolated HOME and runtime roots.
  - Activate the live runtime separately. With the user's word, run
    `vp run ax sync` and `vp run ax validate` from that same clean worktree.
  - Offer the bot with `--agent pi`. Its `SOUL.md` says to read and follow
    `~/.agents/hooks/pi/prompts/commander.md`. The user accepts the card.
  - Add a schedule automation for the bot with the Opus 5.5 medium model and
    no precheck.
  - Do one live run with a blocker that merged after its workspace was
    created and has not been announced. Pi should run on Opus 5.5 and send
    one handoff that reaches the coordinator.
