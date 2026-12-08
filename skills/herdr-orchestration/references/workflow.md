# Pi and herdr-core light workflow

The managed workflow runs one planning round and one implementation round.
It publishes Ready; generic draft and local re-review defaults do not apply.
The five lifecycle modes retain their authority. Merge requires separate
user authority, as do deployment and cleanup.

## Roles

New Herdr spaces and `ax-plan` templates start `planner`, a session role, not
a lifecycle mode. It loads the skills that match the request. In Explore it
reports findings in chat without writing, and can use `web_search` for current
external evidence. It writes `.agents/plans/<slug>.md` only in Plan, after
settling material decisions in conversation. It does not enter Execute or
Finish unless the user specifically asks to do the work in the planner tab
and project policy allows it. `/model` may switch between the planner's
listed routes. [`roles.json`](../../../hooks/pi/routes/roles.json) is authoritative.
AX resolves those roles and the selected profile's `hooks/pi/routes/<profile>.json`
into `~/.agents/hooks/pi/routes.json`. Workers keep the exact route set at
launch; never substitute a model.

After the user authorizes delivery, the planner calls `orchestrate` with the
plan path, verbatim acceptance, and standing orders with verbatim sources.
The tool opens `orchestrator: <plan slug>` beside `planner` in the same space
and worktree. It passes the acceptance, plan digest and orders once after the
adapter handshake. A person can still type `/orchestrate .agents/plans/<slug>.md`
with optional standing orders; that command does not carry plan acceptance.
Neither path authenticates who typed the user message.

The orchestrator owns dispatch, triage, and Finish. **Do not edit or commit
while an implementer or repair is in flight.** Otherwise the user's explicit
word wins within the lifecycle and tool boundaries. Only the orchestrator
receives workflow ticks or runs mutating runner actions. Reviewers read one
exact artifact for their assigned lenses. An implementer completes one
handoff or repair, verifies, commits through native hooks, reports, then
stops. Workers do not dispatch, push, publish, or merge.

`planner` and `orchestrator` use the regular write tools and may run Herdr
commands. The planner also has web search.
Implementer agent calls still use the read-only Herdr allow-list; a person's
`!` commands do not. Force-push, deletion, new-space creation,
MCP configuration/authentication, and generic agent-creation policy stay in
force. Shell discipline in `rules/command-and-tools.md` is guidance. These
controls are not an OS sandbox and do not apply to direct unmanaged Pi sessions.

## Plan, review, and handoff

1. Initialize private state with `cwd` and `planPath`. If launched by the
   tool, include `carriedAcceptance` and `standingOrders` from its prompt in
   `init`. Review the plan in one parallel round. The runner snapshots it and
   the five reviewers' distinct lens assignments, including `code-simplifier`.
2. Triage every finding. Put kept fixes and answers in the handoff brief.
   Omit `planResolution` to reuse the carried acceptance only when its digest
   matches the reviewed plan, no triage decision is `question`, and the fixes
   do not change scope, acceptance criteria, or contracts. Set `materialChange`
   for those changes and obtain fresh user acceptance. A planning `question`,
   missing acceptance, or mismatched digest also requires fresh acceptance.
   Handoff checks that the plan still matches the reviewed digest.
3. Once the handoff head is verified, publish Ready and start the one local
   implementation review without waiting for either lane to finish. Provide
   the same exact target-base SHA to both. The runner includes the effective
   diff in the review packet. Do not start a second review round. Preserve all reports
   and tell the user which lenses lack independent evidence.
   Missing evidence is a note, not a pass or waiver.

Write briefs and review packets with `worker-handoff`. Do not hand-edit state or
private snapshots. An implementer report ends with exactly one envelope:

```text
AX_REPORT_BEGIN
{"branch":"feature","head":"<full object ID>","commits":[],"verification":[],"deviations":[],"risks":[]}
AX_REPORT_END
```

The runner verifies branch and full head against Git and records any dirty
paths as evidence. It never guesses a head. The report's four lists hold
nonempty strings. An omitted list is empty unless an undeclared key occurs
in the same object. Review outcomes cover each assigned lens exactly once;
`passed` has no findings, `finding` has at least one, and `blocked` may have
none. Launches are fresh child terminals
in the exact workflow cwd, with an inert startup and checked role, route,
identity, and parent before delivery. They are hidden from Herdr panes by
default. The runner launches with `--outlive-parent`, so in-flight workers survive
an orchestrator exit. A writer reservation snapshots the branch, head, and dirty paths.

## Delivery evidence and recovery

The runner depends only on stable herdr-core facts: `hc run --json` returns a
terminal address; `hc get --json` exposes the address, `cwd`, `argv`, `state`,
`status.state`, `turn`, `reported`, `parent`, and `labels`; `hc send --if idle`
exits zero when herdr-core types the line into the idle terminal; and the
worker's own session JSONL holds its received prompts and replies. A missing
`hc get` field stops the launch before any send, naming the field and the
`hc -V` output. Lifecycle is ended (terminal not live), active (`working`, or
`blocked` on a person's dialog), quiet (`idle`, `done`), errored (`error`), or
unknown; an unknown status never decides anything. Each dispatch records
`hc -V` for diagnostics only, and the worker stores the raw send output,
truncated, so `status` shows what herdr-core returned. Observation calls
(`get`, `wait`, `ls`, `-V`, and session reads) retry transient errors up to
three attempts; `run` and `send` never repeat.

The last reply is the last assistant message in the worker's session JSONL. The
reader ignores an unparseable trailing line, so a partial write, an unflushed
reply, or a file cut short by `hc kill` means no reply yet, never a malformed
report; earlier damage fails closed. A turn that ended in a provider error
reads as an error, not a reply.

Every assignment starts with its digest line, so the session JSONL proves
receipt. A zero `send` exit releases the worker; the send body is never
interpreted. A non-zero exit or timeout records the worker `ambiguous`,
because herdr-core may still have typed the line. One evaluator decides from
evidence:

- delivered: a user message in the session JSONL holds the assignment digest,
  the terminal is active, or its `turn` advanced past the startup turn. The
  worker returns to monitoring. An ended terminal that received its assignment
  but wrote no reply never answers, so it records `failed` for an implementer
  or repair and `degraded` for a reviewer or consult role. A structured `not_found`
  row is ended with no turn advance: if the digest was received, record
  `failed` for an implementer, or `degraded` for a reviewer or consult role,
  rather than returning to monitoring.
- undelivered: the 60-second queue window has passed since the send, there is
  no digest or turn advance, and the terminal is quiet, ended, or confirmed
  absent. The runner stops a terminal that still has a row and records
  `undelivered`, or degrades a reviewer or consult role after its retry.
- otherwise, nothing is decided.

Each tick evaluates ambiguous workers, and released workers whose `turn` has
not advanced past the startup turn by the reviewer timeout. An ambiguous worker
without a verified report stays in flight until the reviewer timeout. If an
errored or unknown lifecycle or a transport error leaves it undecided, the gate
names `tick`, or `retry-launch` once non-delivery is established. No worker is
ever sent its assignment twice.

A retry needs established non-delivery. A reviewer whose launch fails after
its identity is known, but before send, retries once inside the same dispatch.
An implementer launch failure before send stays `failed`. An undelivered
worker gets one automatic `retry-launch` in a fresh session. That action
re-runs the evaluator on the old session, and, for implementers, requires the
worktree branch, head, and uncommitted files to equal the baseline recorded at
the original reservation. Ticks never dispatch. A spent retry stops at
`awaiting-user`; each further `retry-launch` needs an `authorizationSource`
carrying the user's statement. A reviewer whose retry is also undelivered, or
whose report is degraded, is degraded evidence, and the tick line names its
reduced independence. Each reviewer has one automatic retry in total,
whatever the cause: a degraded or failed reviewer with a recorded session and
no earlier attempt makes `nextStep` return `retry-launch`, which relaunches
it in the same round with the same lens assignment and artifact snapshot.
After the automatic retry, or if no identity was returned, the missing lenses appear in `notes` and triage can proceed. A degraded reviewer is retried only before its round is triaged.

The replacement alone owns the worktree; every earlier attempt stays in the
worker's attempt history. Until the workflow finishes, each tick checks
superseded implementer sessions' timelines. If one received its assignment,
both attempts become `conflict` and new dispatch stops. They stay in flight
until each terminal is quiet, ended, or confirmed absent by `hc get` returning
structured `not_found`. Absent terminals do not count toward adoption, even
if their session logs remain. Each `tick` checks the conflicted attempts against
one worktree snapshot. A report counts only if `adopt` could accept it; a repair
report naming the unchanged reviewed head does not count. One report yields
`changed: adopt` with exact input. Two or more need `adopt` with an
`authorizationSource` naming the user's choice. Zero need `retry-launch` with
an `authorizationSource`. The relaunch uses the observed worktree as its new
baseline and includes it alongside the original brief.

The runner stores the attempt roster, matching report addresses, and worktree
snapshot together in one `conflict` record. A late-receiving peer or incomplete
observation clears it. Before `adopt` or `retry-launch`, the runner reobserves
the evidence and compares it again when saving. If it differs or is missing,
the runner refuses without recording or launching anything and names `tick`
to refresh it. An older slot with only `conflictReports` stays in flight
until a complete observation. A tick discards legacy `conflictReports` even
when observation is incomplete, so an earlier runner can reobserve after
rollback.

`adopt` records a completion for a handoff, implementation repair, or hosted
repair whose exact session produced a valid report after the runner lost track
of it. It accepts the current attempt when that attempt is `failed`,
`ambiguous`, `undelivered`, or `conflict`, and a superseded attempt only under
a conflict. It reads the recorded session JSONL and worktree, never a live
terminal alone, so a finished worker terminal can still be adopted. It verifies
everything a tick verifies: the recorded terminal address, route and cwd, a
terminal that is quiet or ended, a session reply holding exactly one valid
`AX_REPORT`, a branch and
head equal to the input and the worktree, and, for a repair, a head other than
the reviewed head. A mismatch refuses with nothing recorded. On success the
worker becomes `complete`, the prior attempt is archived in `Workflow.history`,
the other conflicted attempt becomes superseded, and an identical repeat is a
no-op. After saving an adoption, the runner makes one best-effort stop for the
quiet, live adopted terminal. It also checks each newly superseded attempt and
stops it only if its identity is verified, delivery is known, and it is still
quiet and live. The runner never stops the caller or orchestrator. A failed
stop does not change the recorded adoption, and the terminal row and session
log are retained. Outside a conflict with multiple eligible reports, adoption
needs no user authorization. It grants no review round, repair, or terminal
authority.

## Advance with ticks

For orchestrated workflows, `tick` is the only way to record ordinary worker
completions; `adopt` alone records recovered completions. A tick inspects in-flight workers
and any pending hosted gate
without blocking, records each completion once, and never dispatches. After a
worker outcome is saved, the winning recorder makes one best-effort `hc kill`
for a verified terminal observed quiet or errored if the worker completed,
a reviewer or consult role degraded. A failed implementer is left alive so a
person can request a corrected report and then run `tick` to obtain the exact
`adopt` input. The same routing applies to a still-ambiguous implementer with a
verified report. Tick records or clears the adoptable evidence only on change;
a transient read failure keeps it. A failed
slot does not keep the watcher running, so request a later tick after the
correction. The terminal row and session JSONL are retained. A failed stop
does not change the outcome or get retried by later ticks. The runner also
records reviewer and consult degradation before attempting their existing
timeout or inspection-failure stops. The tick returns one compact result:

- `unchanged`: work is still in flight and nothing needs you;
- `changed`: the result names a ready step, even if another lane is in flight;
- `awaiting-user`: an existing user gate is open;
- `finished`: the workflow is finished.

A tick that records an implementer or repair completion names the verified
head in its entry, such as `handoff: complete at <head>`, so the next dispatch
or repair completion needs no `status` read.

Take the named step in the same turn; a dispatch needs a brief or artifact that
only the orchestrator writes. When the result is `unchanged`, end the turn with
no user-visible message except to report the first hosted probe error and
again only if its text changes. Otherwise report only a completed phase, a new
blocker, an open gate, or finish. Only one tick probes at a time. If a tick
fails because a 429 could not be recorded, tell the user in the same turn.
The orchestrator makes no call on the named host and runs no `tick` before
the named resume time.

While any worker, consult role, ambiguous delivery, or hosted gate is in
flight, the runner keeps exactly one workflow watcher: a `--rm --no-notify`
terminal labelled `ax.role=watcher`, a child of the orchestrator's own terminal,
the caller's `HC_TERMINAL_ID`. A dispatch or tick with work in flight and no
live watcher starts one; the runner stops it when nothing is in flight, at
`awaiting-user`, and at finish. The watcher follows `hc events` and polls the
workflow's in-flight terminals every 15 seconds when the event stream is down.
It coalesces normal reviewer completions until the round settles; an ended,
blocked, or errored terminal can wake it earlier. Changes coalesce for 5
seconds. A periodic tick is due 5 minutes after the last tick, even if a
previous periodic wake was skipped. While GitLab is pending, the watcher can
make one lightweight MR read per minute through the runner's hosted probe.
A changed result wakes a full snapshot; an unchanged result does not shorten
the five-minute cooldown between full snapshots. While one tick prompt is
unconsumed it sends no other; after 15 minutes it treats that prompt as
dropped and sends one again. It writes nothing while the orchestrator is
`blocked`, for example at a permission prompt, and retries at the next change
or interval.

Nothing is typed into the orchestrator terminal, because typing joins and
submits a person's unsent draft. To tick, the watcher atomically writes a wake
request for its workflow under `$XDG_STATE_HOME/ax/wake/<orchestrator
address>/`, bound to the nonce the orchestrator's managed extension recorded at
session start. The extension delivers the fixed tick prompt inside the
orchestrator's Pi: as a new turn while idle, or as a queued follow-up while a
turn streams. It ignores a request carrying another session's nonce, and each
runner call that binds the orchestrator deletes such stale requests. A watcher
exits after 24 hours, and a tick that finds it older than 12 hours replaces it.
A terminated watcher writes a retiring marker and one last request; the next
tick starts exactly one replacement. `status` and every tick line report a
missing watcher, and the next tick from the user or Herdr Mobile starts one.

Ticks run under the state lock and are idempotent. A tick prompt that arrives
while the orchestrator is mid-turn runs after that turn, and a duplicate or late
tick changes nothing. A tick cannot duplicate a dispatch or a recorded
completion.

## Standing orders

The runner keeps a standing-orders register. Each order has a stable ID, one
constraint, and its authorization source, such as a reviewer roster limit,
direct-to-default-branch delivery, repository visibility, or forbidden paths.
Only the user's statements in this session or verbatim sources carried by
its initiating planner tool call create orders. A session handoff
brief, pasted prompt, or earlier session's plan text never does; a brief's
delivery mechanics that conflict with this workflow are ignored and named once.
When the user states, restates, or replaces a constraint, record it with
`order` before acting: `add` a new ID, `amend` an active ID, or `retire` it.
Every worker assignment snapshot and every tick prompt carries the effective
standing orders verbatim. Amended and retired versions stay in history but never
reach a worker. Project-specific delivery adaptations belong in the register,
not in pasted prompts.

## Consult roles

The `consult-primary` and `consult-secondary` roles advise but do not write or
review. Use `consult` with a brief and optionally select one or both. Map a
model name to the consult role whose route label shows it. Advice is not a gate for
review, handoff, or repair. Consults have no shell and use MCP only for research.
The watcher records advice or degradation; finish waits for the consult to
settle. `adopt` refuses consult roles. `side` is a person-started read-only tab
outside the runner. Its `ax.role=side` label does not make it a workflow
worker and it has no shell, edits, or MCP.

## Publish and follow hosted feedback

Finish publishes Ready at the verified handoff head or a verified repair
head. Use the exact target-base SHA and record the observed artifact through
`publication`. The runner builds the probe from the recorded policy and posts
Nitro requests on Finish's behalf. Do not post by hand: the runner waits up
to 60 seconds for the latest GitLab diff version to show the head, then
requests Nitro once. A failed or unknown request needs user disposition.
Probe only the gates policy requires. With a required Nitro reviewer, the gate
still monitors feedback when GitLab has `ci: none`.
An empty required-check response remains failed evidence. Reserve hosted status IDs
for the runner, not probe findings.

Triage hosted findings and combine the first exact-head hosted fixes with any
local fixes in a single `hosted` repair. Wait for both local triage and a
settled hosted gate before dispatch. Publish each verified repair head to
re-arm the gate, without another local review. Repair up to three times total,
including a first round that has only local or only hosted fixes. After round
three, remaining fixes require explicit `userFeedback` or an exact
`hosted:awaiting-user` waiver for `finish`. Timeouts, missing or stale evidence,
and failures without an applicable fix do not authorize automatic repair or
completion. `finish` records the actual Ready artifact, head and base, never merges it.
Start status replies with the MR URL, head, and CI and Nitro
state in plain words. Quote or summarize each open finding.

While `providerCooldown` or `providerProbe` is present, make no host call.
Wait until the later indicated time and run `tick` to refresh. A 429 cooldown
survives deadlines, continuation, and republication. A surviving probe group
holds its claim past expiry. Do not fan out recovery probes. If a 429 cannot
be recorded, report the resume time and make no host calls or `tick` before
then. A GitHub rate-limit 403 is an `awaiting-user` probe result, not a pass.
An `awaiting-user` or `failed` probe result blocks `finish` unless an exact
waiver covers `hosted:awaiting-user` or `hosted:failed`, respectively.
A late result cannot complete the gate after its deadline. A transient read
failure keeps the monitor `waiting` until the deadline;
report the first probe error and again only when it changes. After a fresh
`tick` shows neither claim nor cooldown and no hosted gate is waiting, make
one lightweight artifact read before resuming normal Finish calls.

## Runner interface for the orchestrator

Use Node 26 and private input/state files outside Git worktrees.

```bash
node ~/.agents/skills/herdr-orchestration/scripts/workflow.ts STATE ACTION INPUT.json
```

| Action | Input and effect |
| --- | --- |
| `init` | `cwd`, `planPath` under `.agents/plans/`, optional `routesPath`, `timeoutSeconds`, `additionalLenses`. From the planner tool, also pass `carriedAcceptance` (`statement`, `planSha`) and `standingOrders` (`id`, `constraint`, `authorizationSource`). Use a dedicated scratch folder. |
| `policy` | `deliveryPolicy` with provider, repository, CI and reviewer requirements, source and source fingerprint, and `botLogin` for a required reviewer. CI `none` means GitLab with required Nitro and verified absence of CI. |
| `order` | `op` (`add`, `amend`, `retire`), stable `id`, `constraint` except on retire, and `authorizationSource`. |
| `review` | `phase`, `artifactPath`; implementation also takes exact `targetBase` (or uses the recorded publication base) and optional full `head`. The runner appends the effective diff. |
| `triage` | `phase` and one `decisions` item (`id`, `action`, `reason`) per finding. Use `fix`, `dismiss`, or `question`. `tick` and `status` include a template for settled rounds. Use qualified IDs or unique bare local IDs. |
| `handoff` | `briefPath`, optional `planResolution` if carried acceptance applies, and `materialChange: true` if kept fixes changed scope, acceptance, or contracts. |
| `repair` | `phase: hosted`, `stage`. `start` needs `briefPath`, optionally `targetBase` or `userFeedback` for a base move or authorized correction. `userFeedback` needs settled hosted evidence and recorded implementation triage. `complete` needs the worker's verified `head` and named `verification`. |
| `publication` | Observed `artifactUrl`, `head`, `targetBase`, `ready: true`, `evidence`, `policySourceFingerprint` and policy-required `reviewer`; optional `deadlineMs` and `classification`. The runner builds the probe command. |
| `finish` | Final observed publication fields and evidence. No merge. |
| `tick` | No input. Record outcomes, one hosted probe when allowed, and the next step with `notes`. It verifies adoption and conflict evidence without adopting or dispatching. |
| `consult` | `briefPath` and optional `roles`. |
| `adopt`, `retry-launch`, `retry-handoff` | Use the exact worker identity and recovery evidence in the saved state and tick output. See [delivery evidence](#delivery-evidence-and-recovery). |
| `waiver` | `phase`, exact `target`, `requestedAction`, current `failedGates`, and `reason`. Records only the scoped disposition. |
| `continuation` | `batchId`, `authorizationSource`, `purpose`, `allowedPhases`, exact `expectedHead` and `artifactUrl` when published. Resets only the named scope and never discards unresolved writers. |
| `cleanup` | `authorizationSource`, exact worktree `head`, and `reason` when unfinished. Removes only this workflow's labelled terminals, safe linked worktree, and scratch folder. Never forces or deletes a branch. |
| `status` | No input. Reads full state with notes. Existing `light-v1` states without `deliveryOrder: overlap` retain their earlier publication and repair order. Pre-`light-v1` states remain inspectable only. |

## Continuation and cleanup

Continuation scope selects what is reset, not which phase may run next.
The runner binds it to the latest implementation or published head, then the
carried head, then the handoff report head, then the planning fingerprint.
Resolve live writer activity, ambiguous delivery, and unconsumed repair
reports first, in that order. It checks earlier attempts even if a replacement
has reported: if an attempt is live or unobservable, do not reset it. An
unrepublished hosted repair must be recorded through `publication` first.
Republication must use the same Ready artifact and the reconciled target-base
SHA, if one was recorded. Continuation does not replace a completed handoff;
a different plan needs a new accepted workflow.

Cleanup and continuation refuse live or unresolved writers. Continuation
waits for reviewer launches to settle before resetting a round. Released
reviewers or hosted monitors may be left behind with a note. Cleanup still refuses
during a live provider claim or host cooldown. Cleanup needs separate user
authority and the exact worktree head. It validates scratch and reserves the
cleanup before stopping the watcher or touching targets. It excludes the
caller's terminal, stops only labelled workflow workers, and uses plain
`git worktree remove` only for a clean linked worktree at the expected head,
with caller cwd outside it and no other live terminal inside. A `not_found`
from removal counts as success. If cleanup stops partway, the surviving state
keeps the receipt and refuses transitions other than `status`.
