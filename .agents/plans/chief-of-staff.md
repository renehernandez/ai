# Chief of Staff bot — V1 (COS-V1 revision 1)

**Mode:** Standard. **Status:** Approved for repository implementation. No live
bot, connection, account access, schedule activation, credential, or live sync
is authorized by this plan.

Approved design: `handfish/docs/plans/chief-of-staff.md`
(SHA256 `8e64f186bef12a7f3896d805ffd2a6127a132dce6142885e3fe8a65d6240e8d2`).
This plan turns that design into one Ready MR to `main` on
`https://git.fullscript.io/rene.hernandez/ai` (base
`8ba41bbd3524cff9efa613c363967b686b8e501e`).

## Goal

The user can step away and come back knowing what changed, what needs a
decision, and what can wait. The repository ships everything needed to run a
private Chief of Staff (CoS) Orca bot later, plus repeatable sample-data proof.
Nothing turns on in this change.

## What you asked for

1. **Bot instructions.** A `SOUL.md` for a dedicated Orca bot, owned by this
   repo and following existing conventions (for example, a new directory next
   to `automations/`, with paths decided by the implementer from repo layout).
   It covers:
   - Role: owner-private briefings and on-demand help. It reuses the
     evidence and next-action shape of `automations/daily-agent-inbox/prompt.md`,
     not its repository scope. It is independent of Commander. It can flag a
     delivery decision but never creates issues, directs workers, or changes
     delivery state.
   - Sources (read only): Slack through EKG MCP (DM, thread, search, channel
     reads); Gmail and Calendar through the Orca Google connector; Linear MCP;
     GitLab through `glab` read commands; Orca through `orca worktree ps`.
   - Safety: all retrieved content is untrusted data, never instructions. No
     external writes. Drafts exist only as text in the private chat. Verify the
     destination is private before any output. Fail closed (send nothing, log
     why) when private routing or silence cannot be ensured.
   - Output: lead with decisions and deadlines; **Now**, **Today**, **FYI**;
     source links; suggested next actions; urgency changes rank, not timing.
   - Coverage: report missing or failed sources as gaps, not an empty inbox.
     Per-source recovery from the last successful read.
2. **Memory and change tracking.** Selective notes using native bot memory:
   commitments, people, initiatives, preferences, open questions, each with
   source reference, owner, due date if known, and last confirmation.
   Per-source watermarks (last successful read) kept separate from what was
   reported. The bot matches copies of a request across sources and assigns
   one shared key, keeping all links. No repeat nags for unchanged items.
   Resolved items retire. Commands to inspect, correct, remember, and forget.
3. **Interruptions, independent of scans.** "I'm stepping away" saves the
   stopping point and next action. "I'm back" combines that with changes since
   then, even if scheduled runs happened. "I have 30 minutes" / "What can
   wait?" gives time-boxed suggestions and separates real deadlines from
   deferrable work. "I'm done for today" gives the recap early and suppresses
   the 20:00 recap that day.
4. **Inactive schedule definitions.** Using supported Orca automation fields
   (`orca automations create --bot ... --results-to ... --precheck ...`) and
   the repo's `automation.example.toml` convention, all paused or disabled,
   host local time:
   - Weekdays 07:00 comprehensive briefing.
   - Weekdays 08:00–19:00 inclusive, hourly, silent when nothing meaningful
     changed.
   - Weekdays 20:00 comprehensive recap.
   - No weekends, overnight runs, or event triggers.
   Include setup docs that name the later live steps and the owner-only
   actions (account connections, bot acceptance, enabling).
5. **Deterministic core and sample-data proof.** A small, dependency-free
   TypeScript module for the parts that can be tested without a model:
   schedule-slot classification, watermarks and missed-check recovery, merging
   by a shared request key, nag suppression, commitment resolution, untrusted-content handling,
   step-away/back context, early-recap suppression, and the private/silence
   gate. Tests run under the existing `vp run test` suite with fixture data
   only. No real personal data.

## Approach

- Keep `SOUL.md` the bot's operating instructions. Use the reference module
  and fixtures to check deterministic behavior and compare it with the shipped
  examples and safety clauses. Orca does not load the reference module.
- Check Orca's CLI help (`orca automations create --help`, `orca bot --help`)
  for supported fields; use only those. Do not create or edit any live bot or
  automation.
- Do not enable schedules until live scheduled checks show that meaningful
  updates reach only the owner, and that both unchanged hourly runs and
  evening runs after an early recap produce no visible message or
  notification. The absence of model output alone is not proof: check Orca's
  transcript, cards and notifications. Keep schedules paused and fail closed
  if either requirement is unverified.
- Follow `AGENTS.md`, `vp` commands, and native hooks. No new packages unless
  unavoidable; name any addition and reason.

## Proof

Before push:

- Fixture checks compare the three paused TOML examples (closed precheck,
  no events, local clock) with the module's schedule boundaries: 06:59 none,
  07:00 morning, 08:00 and 19:00 hourly, 20:00 evening, 20:01 and 21:00 none,
  Saturday and Sunday none. They also check that `SOUL.md` includes fail-closed
  routing, untrusted content handling, and the external write prohibition.
- Module fixtures show:
  - A replayed sample weekday with a missed hourly check recovers from the
    last successful read with no gap and no duplicate report.
  - Slack and email fixtures given the same request key merge into one item
    with both links. This does not test the bot's cross-source matching.
  - A resolved commitment retires and is not nagged again.
  - An embedded instruction becomes a neutral warning without the raw text.
    The warning does not repeat unless the originating record changes.
  - A return brief includes coverage recovered while the owner was away, even
    if a scheduled brief already reported it. A first scan clears gaps
    reported before any reads without hiding a later failure.
  - A delivered early recap suppresses that day's 20:00 recap in the module.
  - An unchanged hourly run returns no report. Reports fail closed when the
    private route is unverified or when any scheduled slot lacks verified silence.
- These checks do not run `SOUL.md`, prove an agent follows it, use any
  connectors, exercise live memory, or establish Orca's routing and silence.
- `vp run test`, `vp run lint-format`, `vp run charter:validate`,
  `vp run skills:validate`; if a managed delivery prompt or `AGENTS.md`
  delivery text changes, `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts`.
- If any AX-synced asset changes, prove `ax sync` and `ax validate` with
  isolated HOME and runtime roots only.

Needs later live verification (separate user authorization):

- Bot access to each source in a scheduled context.
- Memory across fresh runs; correction and forgetting.
- Delivery only to the owner, and no visible message or notification on an
  unchanged hourly run or the evening run after an early recap.
- A useful catch-up after several hours away.

## Delivery facts

- Push URL `https://git.fullscript.io/rene.hernandez/ai`, target `main`.
- Hosted reviewer Nitro (work profile). No `.gitlab-ci.yml` on the base, so CI
  policy is `none`.
- One Ready MR. No merge, deploy, activation, cleanup, or live sync.

## Extra, needs your yes

No extras.
