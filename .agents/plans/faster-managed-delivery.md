# Faster managed delivery: planner hands off, steps overlap, hosted waits shrink

## Outcome

Recent managed sessions (witty-heron, glad-ibis, jolly-swan, steady-falcon,
shy-puffin) lose time in four places:

- **The planner does the work itself.** In glad-ibis it published a draft MR
  directly, never requested Nitro, never checked CI, and waited with
  `sleep 300` loops. When it does write a plan, the user has to type
  `/orchestrate`, and the orchestrator then asks for acceptance a second time
  after its planning review. The user answered that gate 5, 7, 11 and
  70 minutes later.
- **Steps that could overlap run one after another.** Local implementation
  review finishes before publication, so Nitro and CI start only after it. One
  hosted repair is the limit, so a second round of in-scope Nitro findings
  waits for the user.
- **Waits on hosted state take far longer than needed:**
  - The hosted probe prints nothing when launched through the
    `~/.pi/agent/skills` symlink, so a gate waited 20 minutes for its deadline
    after Nitro had already replied.
  - The 5-minute GitLab cadence, combined with the watcher's periodic-skip
    rule, produced 588-second gaps while Nitro usually replies in 4–6 minutes.
  - A Nitro request posted 80 ms before GitLab recorded the push stuck one
    workflow at `awaiting-user` for 11 hours.
- **Orchestrators spend time and make mistakes on runner mechanics.** Each run
  reads `workflow-state.ts` 8–18 times to learn triage IDs, policy shape and
  probe arguments. A hand-built review packet with only a `git diff` command
  blocked 4 of 5 shell-less reviewers.

The planner and orchestrator tabs also cannot be told apart. The planner's tab
shows `sunny-beaver / 1`, and the orchestrator's tab reads
`orchestrator: plan-agents-plans-worker`.

After this change, the planner never implements by default. It starts the
orchestrator itself and passes along the user's acceptance. Publication and
local review overlap. Hosted state is noticed within about a minute, and the
orchestrator no longer builds runner inputs by hand.

## Design

### 1. Planner hands off and is labelled

- **Prompt.** Replace the planner prompt's direct-ship and "tell the user to
  type `/orchestrate`" lines, in `hooks/pi/enforcement.ts`:
  - The planner never enters Execute or Finish by default.
  - Once a plan is written and the user authorizes delivery ("proceed", "ship
    it", "e2e" or similar), the planner calls the new `orchestrate` tool.
  - Doing the work in the planner session needs an explicit user request for
    exactly that, such as "do it here". Generic urgency or a small change size
    does not count.
- **Tool.** The planner gets an `orchestrate` tool that reuses the existing
  `openSide` path behind `/orchestrate`. Its inputs are:
  - the plan path under `.agents/plans/`;
  - optional standing orders;
  - the user's verbatim acceptance statement.

  `/orchestrate` keeps working for people. `policy.ts` adds the tool only to
  the planner role.
- **Acceptance carry-over.** The orchestrator's first prompt includes the
  acceptance statement. The runner records it, and `handoff` uses it as
  `planResolution` once planning triage has no `question` and the brief
  changes nothing material. Otherwise the existing acceptance gate stays.
- **Tab names:**
  - At session start, the planner renames its own tab to `planner`, using
    the terminal's `herdr.tab` label and `herdr-app do tab.rename`.
  - Orchestrator tabs are named `orchestrator: <plan slug>`.
  - A failed rename does not stop the session, the same way `/side` labelling
    works today.

### 2. Publication overlaps local review; one combined repair

- `publication` becomes valid as soon as the handoff report's head is
  verified, without waiting for an implementation verdict. The orchestrator
  publishes Ready, and the implementation review round runs at the same time
  on the same head.
- The first repair starts once implementation triage is recorded and the
  first hosted gate has settled. It carries both the local fixes and the
  hosted findings. If neither set has a fix, the workflow proceeds to
  `finish` as today.
- Hosted repairs repeat automatically for in-scope findings: up to three
  repair rounds in total, the combined first repair included. Each round
  pushes through native hooks, re-arms the hosted gate and requests Nitro
  again. After the third round, remaining findings stop at `awaiting-user`.
  There is still no local re-review of a repaired head.
- `workflow.md`, the `herdr-orchestration` skill, and the repo `AGENTS.md`
  managed-delivery lines describe the new order and the repair cap.

### 3. Hosted waits

- **Symlink-safe entrypoints.** Each script's "am I the main module" check
  resolves the real path of `argv[1]`. This covers `hosted-probe.ts`,
  `workflow.ts`, `watch.ts` and `new-space.ts`.
- **Runner-owned review request:**
  - After a publication or republication, the runner waits until the MR's
    latest diff version shows the published head, polling briefly up to a
    60-second cap.
  - It then posts the request note that `nitro-request-policy.ts` selects and
    records it.
  - If the head never appears, that is a hosted probe error, not a pass.
  - Orchestrators stop posting Nitro requests by hand.
- **Lightweight change detection:**
  - `hosted-probe.ts` gains a lightweight mode: one MR read returning the head
    commit, head-pipeline status, user note count and last update time.
  - While a hosted gate is waiting, the watcher runs this mode at most every
    60 seconds, skips it during `providerCooldown` or `providerProbe`, and
    requests a tick when the result changes.
  - The tick runs the full snapshot as today.
- **Cadence rule.** Change `rules/git-and-review.md` and
  `rules/fullscript/nitro-review.md` for all GitLab monitoring:
  - Allow one lightweight MR change read at most every 60 seconds while
    state is pending.
  - Take a full snapshot immediately when that read shows a change, and
    otherwise no sooner than 5 minutes after the previous one.
  - 429 handling and the single monitor owner stay unchanged.
- **Watcher period.** The periodic tick runs 5 minutes after the last tick,
  not 5 minutes after the last periodic attempt, so the worst-case gap drops
  from about 10 minutes to 5.

### 4. Less hand work for the orchestrator

- **Triage template.** A settled review round's tick and `status` output
  include a triage template with every finding's fully qualified
  `role:lens:id`. `triage` also accepts a bare ID when it is unique within
  the round.
- **Probe command.** `publication` builds the probe command from the
  installed finish script's real path and the recorded policy. The input
  field for it is removed.
- **Review packet.** An implementation `review` adds the
  target-base-to-head diff to the packet itself, so shell-less reviewers
  always have the artifact.
- **Reviewer ticks.** The watcher coalesces reviewer completions within a
  round. It ticks when the round settles or a worker degrades, fails or ends,
  not on each reviewer that finishes.
- **Status replies.** The skill says every user-facing status reply starts
  with the MR URL, its head, and the CI and Nitro state in plain words. It
  quotes or summarizes the text of each open finding instead of referring to
  "the note".

## Acceptance

1. A planner session's tab is named `planner`, and an orchestrator tab opened
   from `.agents/plans/foo.md` is named `orchestrator: foo`.
2. The planner prompt no longer allows direct shipping by default and names
   the `orchestrate` tool. Only the planner role sees that tool. Calling it
   opens an orchestrator whose first prompt carries the plan path, the
   standing orders and the acceptance statement.
3. With recorded acceptance and no planning `question`, `handoff` proceeds
   without a further user statement. With a `question`, it still waits.
4. `publication` succeeds right after a verified handoff head while the
   implementation round is in flight. The first repair waits for both local
   triage and a settled hosted gate, and carries both sets of findings.
5. A fourth hosted repair is refused with `awaiting-user`, and the first
   three run without user input.
6. `hosted-probe.ts` launched through a symlinked path prints its JSON result,
   and so do the other three entrypoints.
7. A Nitro request is never posted before the MR's latest diff version shows
   the published head.
8. With a hosted gate waiting, a change in the lightweight read produces a
   tick within about 65 seconds. No lightweight read runs during a cooldown.
   With no change, no full snapshot runs sooner than 5 minutes after the
   last one.
9. The watcher's worst-case periodic gap is 5 minutes.
10. A settled round's tick output contains the qualified triage template, a
    unique bare triage ID is accepted, and an implementation review packet
    contains the diff.

## Proof

- **Unit tests,** RED first where the behavior exists today:
  - `tests/unit/workflow.test.ts`: publication order, combined repair, repair
    cap, acceptance carry-over, triage template and bare IDs, packet diff,
    probe command and review request.
  - `tests/unit/herdr-contract.test.ts`: watcher period and reviewer
    coalescing.
  - `tests/unit/hosted-probe.test.ts`: symlink entrypoint and lightweight
    mode.
  - `tests/unit/pi-enforcement.test.ts` and `tests/unit/pi-side.test.ts`:
    planner prompt, tool exposure, tab names.
  - `tests/unit/finish-skill-contract.test.ts` and
    `tests/unit/review-workflow-contract.test.ts` where they pin the changed
    rule text.
- **Symlink check:** run each changed entrypoint once through a temporary
  symlink.
- **Isolated AX check:** `pnpm ax sync --profile work` and `pnpm ax validate`
  with an isolated HOME and runtime root, then confirm the installed planner
  prompt and tool list.
- **Skill review:** run `writing-skills` on the changed skills, rules and
  instructions.
- **Hooks:** native hooks, including the full suite.

## Reuse and deviation

| Owner | Use |
| --- | --- |
| `hooks/pi/side.ts` `openSide` and `/orchestrate` | Reused by the planner tool. Tab naming is extended there. |
| `hooks/pi/launch.ts` side labelling | The precedent for best-effort self-labelling. The planner tab rename follows it. |
| Runner `publication`, `repair`, `handoff`, `triage` and `review` actions | Extended in place. No new state system. |
| `skills/finish/scripts/hosted-probe.ts` | Stays the only hosted reader. It gains the lightweight mode. |
| `nitro-request-policy.ts` | Stays the only selector of the request note. The runner calls it. |
| Watcher in `watch.ts` | Stays the only scheduler. It gains the lightweight read and fixed periodic timing. |
| `rules/git-and-review.md` cadence section | Stays the cadence owner. The Nitro rule keeps deferring to it. |

New mechanisms:

- The planner `orchestrate` tool. A model cannot call a slash command, so a
  tool is the only way for the planner to start the orchestrator.
- The runner posting the Nitro request. Hand-posted requests were forgotten
  (glad-ibis) and raced the push (steady-falcon), and only the runner knows
  when the published head is visible.

## Risks

- **Unwanted orchestration.** The planner might start an orchestrator the user
  did not want. The tool needs a verbatim acceptance statement, and the
  orchestrator still stops on any planning `question` or material change.
- **Reviewing a head that will change.** Publishing before local review means
  Nitro may review a head that local fixes then change. The combined repair
  keeps that to one extra Nitro run, which costs less than waiting for review
  first.
- **GitLab rate limits.** Lightweight reads raise GitLab traffic. Each is one
  request at most every 60 seconds per MR, the shared 429 cooldown still
  applies, and the watcher never reads during a cooldown.
- **Runner size.** The runner already has more than 2,600 lines. Changes stay
  inside the existing actions, with tests for each changed gate.

## Left out

- Making the planner load matching skills more reliably. That needs its own
  look at the prompt.
- GitHub monitoring cadence. Only the GitLab rules change.
- Merge, deployment or cleanup automation.
- Changing the reviewer roster or the planning review round.

## Delivery shape

One atomic change and one MR from a fresh branch on `origin/main` (`318b491`)
to `main` on GitLab `rene.hernandez/ai`, delivered through `/orchestrate`.
Nitro runs through closure. No merge. The file count may pass the advisory
15-file target; the change stays one coherent MR.
