# Pi and herdr-core workflow

This contract applies to AX-managed Pi sessions in herdr-core terminals. It is the
explicitly accepted Pi workflow: a fresh review round for every new head or
revised plan, three local rounds by default, a fixed cap of three hosted repair
batches, and Ready publication. It takes precedence over older generic
draft-until-merge and review-loop guidance in these sessions. Explore, Plan,
Execute, Review and Finish retain their authority. Merge requires separate
user authority.

## Roles

The orchestrator is the session the user talks to. It carries accepted work
from Plan through Finish: it owns the planning artifact, every worker
dispatch, triage, gate decisions, Finish provider actions, and the user
conversation. It never edits implementation files and never dispatches outside
the runner. When the accepted-proposal contract in
`rules/investigation-and-implementation.md` selects Execute, the orchestrator
hands the work to a fresh implementer through the runner `handoff`, whatever the
wording of the acceptance and however small the change. Merging a moved target
base, resolving conflicts, and every other change to branch content are
implementer tasks too. `planner` is the orchestrator's earlier role name; it
keeps identical policy and runner access so sessions launched under it keep
working.

Workers are fresh sessions that keep no context between assignments. An
implementer assignment ends at its report: it implements one accepted handoff
or one repair, verifies, commits through native hooks, reports branch,
head, commits, verification, deviations and open risks, then stops. It issues
one shell command per tool call and never issues git mutations as parallel tool
calls. It does not dispatch reviewers, start workers, push, publish, or merge.
Reviewers read one exact artifact for their assigned lenses and do nothing else.

The implementer's report ends with exactly one machine-readable envelope,
following the reviewer envelope precedent. Prose may precede it:

```text
AX_REPORT_BEGIN
{"branch":"...","head":"<full object ID>","commits":["..."],
 "verification":["..."],"deviations":[],"risks":[]}
AX_REPORT_END
```

`head` is the full object ID: 40 hex characters, or 64 in SHA-256
repositories. Any other length is malformed. The four lists hold nonempty strings and may be empty.
Every list key is expected. An absent list is recorded as `[]`, unless the
same object also carries an undeclared key; then the report is malformed and
the error names the absent key and the undeclared keys. A present but wrong
value is malformed, and the error names the key and the check. Other unknown
keys are ignored. When a tick records the
completion, the runner compares `branch` and `head` with the workflow worktree
through `git rev-parse`. It records the parsed report with the worktree's
uncommitted files as evidence; uncommitted files do not fail the report. A
missing, duplicate, or malformed envelope, or a branch or head that differs from
the worktree, marks the session failed, and the next step becomes
`awaiting-user` until a later `tick` records a corrected report for `adopt`.
The runner never guesses a head and never retries a malformed report.

## Work without model selection

Use the orchestrator for brainstorming, research and the initial plan.
Role model and effort come from the installed route table,
`~/.agents/hooks/pi/routes.json`, which AX installs from the selected profile's
`hooks/pi/routes/<profile>.json` and the launcher reads. Never ask the user to select a worker model, override
it, or substitute another model. The orchestrator runs on its single route in
that table, started by a person from a new Herdr space, Herdr's Pi menu entry,
or the `ax-orchestrator` herdr-core template.
The launcher refuses any other model or thinking, and the route stays fixed
for the session. Templates exist for people only; the runner
never starts one.
Unavailable reviewer models and incomplete reviewer responses are degraded evidence, never passing reviews. The orchestrator never assesses a
missing reviewer's lenses itself; after the reviewer's one automatic retry,
the workflow stops for the user. Uncertain implementer launch, missing session identity, corrupt state,
snapshot failure, or ownership-transfer failure remains a hard blocker.

Each review round uses five fresh reviewer sessions on two model families.
Reviewer models and effort are set in
[`roles.json`](../../../hooks/pi/routes/roles.json). The orchestrator starts
each planning review round with those five sessions, on the latest authored
plan only. Each session reads the whole plan but reports only its immutable lens
assignment. Keep all five reports and the
simplification group's distinct code-simplifier outcome. Deduplicate findings only after preserving each report.
When triage keeps a `fix`, the next step is a fresh `author` with a revision
brief, and the changed plan receives a fresh round. Handoff requires a clean
planning verdict: no open question and no unwaived fix. The runner refuses a
round on an unchanged plan.

## Plan authors

The orchestrator never writes the plan. After `init`, the next step is
`author`: the orchestrator writes an author brief with `worker-handoff` and the
runner launches one fresh author session through the normal launch path.
`author-default` writes by default. `author-deep` writes
when the input names `author: "deep"`, or names no author and carries a
nonempty `riskFlags` list drawn from `migration`, `cross-component-contract`,
and `rehearsal`. A named author wins over risk flags. The state records the
role, the flags, and the reason (`requested`, `risk-flags`, or `default`).
A chosen author whose model is unavailable stops the workflow; the runner
never substitutes the other author.

Authors read, search, and use MCP. They have no shell, and they edit or write
only inside `.agents/plans/` in the workflow cwd, so they cannot commit; the
implementer commits the accepted plan. Each author returns exactly one
envelope:

```text
AX_PLAN_BEGIN
{"fingerprint":"...","path":".agents/plans/<slug>.md","summary":"...",
 "openQuestions":["..."]}
AX_PLAN_END
```

`tick` checks the fingerprint, requires a relative Markdown path inside
`.agents/plans/`, reads the file, and records its sha256. Every list key is
expected: an absent `openQuestions` is recorded as `[]`, unless the report also
carries an undeclared key; then it is malformed and the error names the absent
key and the undeclared keys. A present but wrong value is malformed, and the
error names the key and the check. A malformed or
mismatched report, or a missing plan, records the author `failed` and stops at
`awaiting-user`; authors get no automatic retry and `adopt` refuses them. Open
questions also stop at `awaiting-user` until a fresh `author` runs with the
answers. A planning `review` needs that complete report, the reported plan as
its `artifactPath`, and an unchanged digest; the round records it. Every later
change, including consult advice or a person's request after a clean round,
goes through a fresh `author`, which archives the previous one to
`priorAuthors`, and then a fresh round. `handoff` refuses unless the clean
planning round reviewed the latest authored plan and the file still matches
its digest. `author` refuses after handoff, while
another author or implementer is in flight, or before the current planning
round is triaged. A state initialized before author routes existed refuses
`author` and planning `review`, naming `init`.

Every managed route uses exact model identity. On personal, Claude routes use
the pinned subscription bridge with alternate billing redirects, paid
long-context fallback, and AskClaude delegation disabled. On work, Claude
routes use the Fullscript Bedrock gateway. OpenAI routes use `openai-codex` in
both profiles. Authentication and account billing controls remain
operator-owned. Quota, authentication, and model-availability failures stop the
workflow instead of changing provider or model.

## Hand off to implementation

The orchestrator writes the implementer brief with `worker-handoff`, directly
from the reviewed plan; it is a worker assignment, not a session handoff. Keep
the brief and workflow state task-local.

When implementation is accepted, the orchestrator uses the runner to start a
new implementer session with that brief. The orchestrator runs in a
herdr-core terminal, and its `HC_TERMINAL_ID` is its identity; the runner
refuses a dispatching caller without it. Every worker starts with explicit argv,
not a template, through `hc run --bg` in the canonical workflow cwd, as a child of
the orchestrator's terminal. It carries the labels
`ax.workflow=<id>` and `ax.role=<role>` and its own session file
`<scratch>/sessions/<name>.jsonl`. A worker carries no `herdr.*` label, so it
has no Herdr pane; the person can open it on demand. Workers launch with
`--outlive-parent`, so in-flight workers survive a closed or crashed
orchestrator. A new orchestrator in the same cwd resumes with an ordinary tick.
Workers also launch with `--no-notify`, so herdr-core types no blocked, error,
or exit note into the orchestrator. The terminal's cwd is the binding; ambient
caller state, project-name similarity, and repository containment are never
routing evidence.

A launch begins with an inert start. The runner records the returned terminal
address, waits for the startup turn to become idle, then verifies with
`hc get --json` the exact cwd, argv equal to the fixed route, the workflow and
role labels, live state, status reporting, and that the terminal is an idle
child of the orchestrator. Only after that verification does it send the
immutable task assignment and transfer write ownership. A wrong cwd, route,
label, or parent, an unreported status, or an unknown identity blocks release. Delivery of the sent assignment
follows [delivery evidence](#delivery-evidence-and-recovery). Dispatch returns
after the send; it does not wait for the worker. The orchestrator never writes the
implementation worktree. Do not fork accumulated conversation or reuse a
previous worker session. Independent concurrent tasks use separate singly owned
worktrees.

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
  or repair and `degraded` for a reviewer or planner. A structured `not_found`
  row is ended with no turn advance: if the digest was received, record
  `failed` for an implementer or author, or `degraded` for a reviewer or consult
  planner, rather than returning to monitoring.
- undelivered: the 60-second queue window has passed since the send, there is
  no digest or turn advance, and the terminal is quiet, ended, or confirmed
  absent. The runner stops a terminal that still has a row and records
  `undelivered`, or degrades a reviewer or consult planner after its retry.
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
Once that retry is spent, or when the launch returned no identity, `nextStep`
stops at `awaiting-user` before triage. The orchestrator tells the user which
lenses lack independent evidence. The user then chooses a `retry-launch` with
an `authorizationSource`, or an exact `waiver` of each
`<role>:review-evidence` gate with `requestedAction` `triage`, which covers
every later action on that target; an evidence waiver scoped to another action
covers only that action. A degraded reviewer is retried only before its round
is triaged.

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
a reviewer or consult planner degraded, or an author failed. A failed
implementer is left alive so a person can request a corrected report and then
run `tick` to obtain the exact `adopt` input. The same routing applies to a
still-ambiguous implementer with a verified report. Tick records or clears the
adoptable evidence only on change; a transient read failure keeps it. A failed
slot does not keep the watcher running, so request a later tick after the
correction. The terminal row and session JSONL are retained. A failed stop
does not change the outcome or get retried by later ticks. The runner also
records reviewer and consult degradation before attempting their existing
timeout or inspection-failure stops. The tick returns one compact result:

- `unchanged`: work is still in flight and nothing needs you;
- `changed`: nothing is in flight and the result names the next ready step;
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

While any worker, consult planner, ambiguous delivery, or hosted gate is in
flight, the runner keeps exactly one workflow watcher: a `--rm --no-notify`
terminal labelled `ax.role=watcher`, a child of the orchestrator's own terminal,
the caller's `HC_TERMINAL_ID`. A dispatch or tick with work in flight and no
live watcher starts one; the runner stops it when nothing is in flight, at
`awaiting-user`, and at finish. The watcher follows `hc events` and polls the
workflow's in-flight terminals every 15 seconds, coalescing changes within 5
seconds into one tick. It also ticks every 5 minutes unless a tick ran within
that interval, so a hung worker, a reviewer past its timeout, and a pending
hosted gate are evaluated without user input. While one tick prompt is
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
Only the user's statements in this session create orders. A session handoff
brief, pasted prompt, or earlier session's plan text never does; a brief's
delivery mechanics that conflict with this workflow are ignored and named once.
When the user states, restates, or replaces a constraint, record it with
`order` before acting: `add` a new ID, `amend` an active ID, or `retire` it.
Every worker assignment snapshot and every tick prompt carries the effective
standing orders verbatim. Amended and retired versions stay in history but never
reach a worker. Project-specific delivery adaptations belong in the register,
not in pasted prompts.

## Review every head

After a tick records the implementer's report, dispatch one parallel round with
the five fresh reviewer sessions. The runner reads the workflow worktree's branch and
head with `git rev-parse` and binds the round to that committed head, whoever
produced it; a caller head that differs, a short SHA, or a SHA named only in
prose never binds. Uncommitted files are recorded as evidence and are not
reviewed. The runner refuses a round while an implementer or repair is in
flight. A completed repair's head must still equal the verified head from its
report envelope. A worker whose `turn` has not advanced past its inert startup
turn has not begun the assignment; it stays in flight until the reviewer timeout, when
the delivery evaluator decides. Planning lenses go to correctness
(implementation readiness), quality (edge cases and risk), architecture
(refactoring opportunities), simplification (code-simplifier), and contract
(delivery shape). Implementation lenses go to correctness (diff review),
quality (deslop), architecture (code-quality review), simplification
(code-simplifier), and contract (scrutinize of verification, requirements,
and documentation).
Assign conditional security and production risk to correctness,
structural migration/data concerns to architecture, and evidence or documentation
concerns to contract alignment. Every required lens is assigned exactly once.
Thermonuclear review is the architecture reviewer's code-quality-review depth, not an extra worker.

Bind reports to the inspected source and base. Require a complete nonempty
report from every model when available. A reviewer timeout, provider error,
malformed report, truncated response, or unavailable reviewer records degraded
evidence; it never becomes a pass. Each reviewer gets one automatic fresh
retry. The orchestrator never assesses a missing lens inline: degraded
evidence stops for the user until an authorized `retry-launch` completes the
reviewer or an exact scoped waiver covers its review-evidence gate. `triage`
refuses fallback assessments. Incomplete lens coverage is rejected. Each lens
outcome follows one rule: `passed` requires empty findings, `finding` requires
one or more findings, and `blocked` accepts `[]` or valid findings. Absent
`findings` on `passed` or `blocked` is recorded as `[]`, unless the outcome also
carries an undeclared key, and a `blocked` outcome still keeps its unresolved
gate. An outcome that omits `findings` while the review root carries any key
other than `fingerprint` and `outcomes` is malformed, and the error names the
lens. A valid `blocked` outcome remains unresolved until repaired, answered,
or covered by an exact scoped user waiver; `triage` refuses `dismiss` for its
blocked-lens gate. Never treat an exit code alone as review evidence.

The orchestrator evaluates the combined findings and records rejected findings
with reasons. Applicable fixes go to one fresh implementer session with a repair
brief the orchestrator writes from the triaged findings; never send a repair to
an earlier session. A repaired head has no verdict, so the next tick names a
fresh round on it, with fresh reviewers, until a round is clean. A repair that
reports no new head stops at `awaiting-user`. A clean round
has no open question and no unwaived fix; publication needs a clean verdict for
the published head.

Planning and each implementation cycle default to three rounds. Additional
local rounds beyond three require an effective `roundLimit` order (4 or 5)
and at least one unwaived `fix`, with every such fix classified `critical`
and `in`. A fix is `critical` if it addresses a defect in the accepted change,
correctness, security, or required proof; `in` means within the accepted scope.
The runner reads the typed order field, never constraint prose, and uses the
highest effective limit. It checks again before dispatching a repair or a
fresh round. An open question, a repair reporting no new head, or the fixed cap
of three hosted repair batches is not cleared by an order. At the bound the
runner stops at `awaiting-user` with the open findings. It never repairs past
the bound, starts another round, or downgrades findings to pass. Report the
findings, reviewed heads, and repairs. Only a user-authorized `continuation`
opens a new batch. Its scope selects what is reset, not which phase may run next.

## Consult planners

Two deep planners give advice, named by their place in the workflow so a model
swap only edits the route table: `consult-primary` and `consult-secondary`.
They read, search, and list files. They have no shell, no
edits, and launch no workers; the generic agent-creation tool denial applies to
them as to every managed role. MCP servers from the user's own MCP
configuration stay available; research-only use is an instruction, not an
enforced read-only boundary.
The orchestrator dispatches a consult when it chooses or when the user asks, for
example "ask the primary consult", "get both planners' take", or a model
name such as "ask Fable", which maps to the role whose route label shows that
model. Planners do
not review and do not write plans. Advice, including an optional `draft`, reaches
the plan only through an author brief, and that revision still needs a fresh
planning round. A person can also start either planner as a standalone
consultant from its `ax-consult-primary` or `ax-consult-secondary` herdr-core
template.

The orchestrator writes a consult brief that holds the question, the
constraints, and the repository paths to read. `consult` snapshots the brief and
records a fingerprint over the brief and the sorted planner list. It then
launches one fresh session per named planner, concurrently, through the normal
launch path: inert start, route verification, assignment digest, a send that
never repeats, and standing orders. Each planner returns exactly one envelope:

```text
AX_CONSULT_BEGIN
{"fingerprint":"...","summary":"...","recommendation":"...",
 "options":["..."],"risks":["..."],"questions":["..."],"draft":"optional"}
AX_CONSULT_END
```

`summary` and `recommendation` are nonempty strings. `options`, `risks`, and
`questions` are lists of nonempty strings and may be empty. An optional `draft`
is a nonempty string. The fingerprint must match the consult. Every list key is
expected: an absent list is recorded as `[]`, unless the advice also carries an
undeclared key; then it is malformed and the error names the absent key and the
undeclared keys. A present but wrong value is malformed, and the error names
the key and the check.

Consults are advisory and create no gates. A tick records a valid envelope as
`complete` with its advice, such as `consult:consult-secondary: complete`. A
malformed envelope, fingerprint mismatch, timeout, or provider error records
`degraded (advice unavailable)`; the orchestrator reports it to the user in the
same turn. Running consults never block `review`, `handoff`, or `repair`, and
never require triage or a waiver. When only consults are
in flight, `nextStep` names the ready phase step and lists them as
`consulting`. They still count as monitored work: the watcher stays live
until each is recorded, and `finish` and `cleanup` refuse while one runs.
`consult`, `finish`, and `cleanup` also refuse until every current planner is
`complete` or `degraded`, naming `tick` for an ambiguous planner and
`retry-launch` for an undelivered one. An
undelivered planner gets the one automatic `retry-launch`, and a second
non-delivery degrades it. An ambiguous planner past the reviewer timeout is not
a gate: the runner stops it and records `degraded`. `adopt` refuses planners.
A consult recorded under a retired planner name still settles through `tick`,
`finish`, and `cleanup`; a new `consult` on a state whose route snapshot
predates the current planner names refuses until `init` starts a new state.

There is one current consult. A new `consult` refuses while a current planner
is in flight; otherwise it archives the previous consult to `priorConsults`.
Consults do not count against review rounds or bounds and are allowed in any
phase before `finish`. A state initialized before planner routes existed
refuses `consult`, naming `init`; every other action on it is unchanged.

## Publish and follow hosted feedback

The orchestrator uses Finish and Change Request Create to publish the
hook-clean implementation as a Ready PR or MR. It requests and monitors only
hosted gates that the resolved repository policy requires. A not-required gate
is not passed or waived, and an absent reviewer is never fabricated or polled.
Record `ci: none` only through `policy` with evidence; never infer it. With a
required Nitro reviewer, the gate still monitors feedback without a pipeline;
a head pipeline under `none` stops at `awaiting-user`.
This managed Pi/herdr-core Ready-publication contract takes precedence over generic
Standard draft publication rules. Respect the provider-specific review request
mechanism. Publication never authorizes merge, deployment or cleanup.

Publication records the Finish probe and a deadline, 30 minutes by default.
A transient read failure keeps the gate `waiting` and surfaces the error in
subsequent ticks. At the deadline the gate times out with the last error, if
any; a late result cannot complete the gate. Report missing reviewer evidence
explicitly. A completed review is evidence to triage, not a verdict.

An HTTP 429 sets a host cooldown that outlives the deadline, continuation, and
republication. A live probe claim survives timeout, and a known surviving
probe group holds the claim past `expires`. While a result line
carries `providerCooldown` or `providerProbe`, the orchestrator makes no read
or write on that host. Wait until the later of `until` and `expires`, then take
a fresh result line with `tick`, even if the watcher stopped. Only when that
line carries neither field and no hosted gate is waiting, make one lightweight
MR read as the first call on that host. The runner does not block shell calls
or record a 429 on the orchestrator's own command; stop provider calls and tell
the user if that occurs. A GitHub rate limit reported as HTTP 403 stops at
`awaiting-user`.

In-scope corrections authorized by the user can start a repair without a
reviewer finding, either before or after publication.

The orchestrator triages each hosted findings batch. Applicable fixes go to one
fresh implementer repair session. A moved target base is reconciled the same
way: a hosted repair started with the new `targetBase` and no findings.
The repaired head then receives fresh local rounds, which count against that hosted
batch rather than the implementation rounds. After a clean local verdict,
Finish pushes the head through native hooks, keeps the artifact Ready, and
records the republication, which re-arms the hosted probe for the next batch.
Hosted feedback allows three repair batches; open fixes after that stop at
`awaiting-user`. Finish needs a completed hosted gate with no unwaived fix on
the published head. Stop with the open PR/MR URL, reviewed and current heads,
repairs, rejected findings and remaining gaps.

## User gates

This workflow adds no new autonomy and no new gates. Stop for the user only
when existing authority rules require it: plan acceptance; findings that change
the plan's contract, or material questions; merge, deployment, cleanup, and any
action outside the accepted proposal; and human-only credential steps. Ordinary
findings, repairs, reviewer outages, and CI diagnosis continue without a prompt.
The runner's `cleanup` action is the mechanism for authorized cleanup, not its
authority. Delivery recovery asks the user only for a spent retry or a
conflict, as [delivery evidence](#delivery-evidence-and-recovery) describes.

## Enforced boundary

herdr-core hosts every session, and the runner is its only dispatcher for
managed roles; the herdr-core skill's sub-agent advice does not apply to them.
Use the runner for every workflow launch; do not call generic create-agent
tools, recursive delegation or another orchestration package. Its state records each dispatch before launch, archives
superseded rounds with their triage and repairs, and refuses a duplicate round
for the same head or plan and a second repair for the same round.

For agent tool calls in the `orchestrator` role and its `planner` alias, the
Pi policy denies `edit` and
`write` everywhere except private task files outside every Git work tree,
including `.agents/plans`, which only plan authors write. It denies git commands that change branch
content: `add`, `am`, `apply`, `checkout`, `cherry-pick`, `commit`, `merge`,
`mv`, `rebase`, `reset`, `restore`, `revert`, `rm`, `stash`, `switch`, the
`commit-tree`, `update-ref`, `read-tree`, and `checkout-index` plumbing, and a
`pull` without `--ff-only`, including nested shell payloads. Read-only git,
`push`, and `gh`/`glab` publication stay available for Finish. It also denies
`pnpm` and `npm` commands that change dependencies: `install`, `add`,
`remove`, `uninstall`, `update`, `ci`, and their aliases such as `i`, `rm`,
and `up`. It finds the subcommand after leading global options, including
value options such as `npm --prefix <dir>` and `pnpm --dir`, `-C`, or
`--filter`; an unrecognized option or dynamic word before the subcommand is
denied. `pnpm run`, `pnpm exec`, `pnpm dlx`, `npm run`, and `npx` stay
available. The implementer commits the plan with the implementation. A shell
redirection or in-place edit stays outside what the policy can prove; the
commit denial keeps it from becoming an orchestrator-authored head.

For every managed role, `hc` and `herdr-app` are default-deny allow-lists. `hc`
allows `ls`, `get`, `read`, `wait`, `events`, `templates`, `schema`,
`machine ls`, `file read`, `server status`, `--help`, `--skill`, and `-V`;
`herdr-app` allows `ls`, `status`, `commands`, `shot`, `--help`, `--skill`,
and `--version`. Every other form is denied, including `hc run`, `send`,
`kill`, `rm`, and `label`, an unknown subcommand, and an unrecognized option
before the subcommand. Invocation through `herdr-core`, a path, a variable, or
a nested shell payload gets the same check, and a dynamic executable that
cannot be resolved is denied. The runner and its watcher are runner-owned
processes, not agent tool calls, so the allow-list does not apply to them.
Every managed role, the orchestrator included, stays denied `herdr-app do
space.rename` and every other `herdr-app do` form. The adapter's automatic
orchestrator space rename, after the first substantive prompt and then every
5 user prompts, runs through the extension's own exec and is not an agent tool
call.
Runner actions other than `status` refuse a caller whose managed role contract
is not `orchestrator` or `planner`.

For agent shell calls in the `orchestrator`, `planner`, and `implementer`
roles, the Pi shell
policy also enforces the one-command rule in `rules/command-and-tools.md`. A
person's own `!` commands in those sessions skip this check but keep the
force-push, deletion, and herdr-core policies. It denies any agent command with
more than one shell segment: `&&`, `||`, `;`, pipes, background `&`, subshells,
command substitution, and newline-separated commands. Payloads of `sh -c`,
`bash -lc`, and `env -S` get the same check, and a dynamic payload that cannot
be inspected is denied. Quoted operators and redirections such as `2>&1` stay
allowed. The force-push and deletion policies run first and keep their
messages. Heredocs are split at each newline and denied, so commit with `-m` or
`-F <file>`. The policy cannot see parallel tool calls; the assignment rule
against parallel git mutations covers them.

The managed Pi wrapper fixes role/model/effort, selecting the orchestrator's
route from its allowlist at launch, and waits for the mandatory
adapter before forwarding the first prompt. The adapter enforces role identity
and tool policy during work. Reviewers can only read, search and list files.
Consult planners can read, search, and list files, and use MCP.
Existing force-push and deletion policies govern supported shell calls.
MCP is available to nonreview roles other than `side` through the pinned
adapter; unrestricted script dispatch and direct agent-creation operations are
excluded.

`side` is a managed role that a person's `/side` command starts in a new tab of
the current Herdr space, outside the runner. It runs the fixed `side` route
through the same launcher and adapter, reads only inside the worktree, searches
the web, and has no shell, edits, or MCP. Its terminal carries `ax.role=side`
and no `ax.workflow` label, so the runner, its watcher, and `cleanup` never
treat it as a worker, and the runner never launches it.

A person's `/new-space <project>`, registered only for the `orchestrator` role
and its `planner` alias, runs the `herdr-new-space` script through the
adapter's own exec, outside the runner, to create a fresh worktree and a Herdr
space that starts the orchestrator, as `cmd-k cmd-s` does. The policy denies
agent shell calls in every role that execute `new-space.ts` with anything but
`--list`, `--help`, or `-h`. Behind `npx`, `npm exec`, or `pnpm exec` or `dlx`
it skips the runner's own known options, and a dynamic or unknown option before
the program fails closed when a later word names `new-space.ts`. It inspects
command text only, so a renamed copy,
a dynamic path such as `node "$S" ai`, an unknown runner, or inline
interpreter code remains a residual gap, as it already is for any interpreter
that calls `herdr-app do`.

These controls govern managed launches and tools. They are not an operating
system sandbox, and direct unmanaged Pi sessions do not acquire these guarantees.
Do not change live runtime configuration to work around a failed control.

## Runner interface for the orchestrator

Drive the runner from the orchestrator session; the user does not operate these
transitions manually. Use Node 26 and private files outside the repository for
state and input. The installed Review skill supplies the canonical lens catalog.

```bash
node ~/.agents/skills/herdr-orchestration/scripts/workflow.ts STATE ACTION INPUT.json
```

Each input is one JSON object. The following table is the readable input
contract; omit optional fields unless needed.

Every action except `status` prints one compact JSON line: the `action`, the
state fields it `recorded`, any new `ids` (worker agents, review round
fingerprints, continuation batch, standing order), and the `nextStep` result.
A `tick` line lists its recorded completions instead, and a `cleanup` line is
its removal receipt because cleanup deletes the state. The line omits the lens
catalog and review outcomes. Errors go to stderr with a nonzero exit. `status`
is the only full-state read.

| Action | Input fields |
| --- | --- |
| `init` | `cwd`; optional `configPath`, `timeoutSeconds`, and `additionalLenses` keyed by planning/implementation. Put STATE in a new temporary folder dedicated to this workflow; `init` records that folder as its scratch folder. |
| `policy` | `deliveryPolicy` with provider/repository identity, CI status (`required`, `not-required`, `none`, or `unknown`), independent reviewer status, source, and source fingerprint. CI `none` is only for GitLab with required Nitro. Unknown policy blocks handoff. |
| `order` | `op` (add/amend/retire), stable `id`, `constraint` except on retire, and `authorizationSource`. Add or amend may include integer `roundLimit` (4 or 5). Amend replaces the order, including its limit; retire removes it. |
| `review` | `phase` and `artifactPath`; optional implementation `head`, which must equal the worktree head the runner reads. The artifact includes the exact diff/base or complete plan and original evidence references. Dispatches one round and returns; a later round needs a revised plan or a repaired head. |
| `author` | `briefPath`; optional `author` (`default` or `deep`) and `riskFlags` (distinct values from `migration`, `cross-component-contract`, `rehearsal`). Launches one fresh plan author and returns; `tick` records its plan report. Refuses on a finished workflow, a state without author routes, after handoff, while an author or implementer is in flight, or before the current planning round is triaged. |
| `consult` | `briefPath` and optional `planners` (`consult-primary`, `consult-secondary`; default both, distinct, nonempty). Launches one fresh planner per name and returns; advice is recorded by `tick` and never gates. Refuses on a finished workflow, a state without planner routes, or a current consult with a planner not yet `complete` or `degraded`. |
| `tick` | No input. Records completions, verifies adoption and conflict evidence without adopting or dispatching, records at most one hosted probe, and manages the watcher. Its compact result includes any exact adoption input, hosted probe errors, cooldown or live claim. |
| `triage` | `phase`, `decisions` containing each finding's `id`, `action` (fix/dismiss/question) and `reason`. Only `fix` accepts optional `severity` (`critical` or `noncritical`) and `scope` (`in` or `out`). Refuses `dismiss` for hosted status and blocked-lens gates. Refuses `assessments`, and refuses while a degraded or failed reviewer has no waiver of its `<role>:review-evidence` gate. |
| `waiver` | `phase`, exact current `target`, exact `requestedAction`, nonempty `failedGates`, and `reason`. Records failed evidence without granting the action itself. |
| `handoff` | `briefPath`, `planResolution`; launches the fresh implementer and returns. |
| `adopt` | `worker` (`handoff`, `implementation-repair`, or `hosted-repair`), its recorded `agentId` (the terminal address), expected `branch` and full `head`, and an `authorizationSource` when multiple conflicted sessions reported the head. Use the exact `next.input` from `changed: adopt` when supplied. Records a verified report from a failed, ambiguous, undelivered, or conflicted attempt. |
| `retry-launch` | `worker` (a name from `status`, such as `handoff` or `planning:review-contract`), its recorded `agentId`, and an `authorizationSource` once the automatic retry is spent or for a conflict with no matching report. A conflict relaunch requires unchanged recorded roster, report, and worktree evidence from `tick`. Relaunches established non-delivery, a conflict with no matching report, or a degraded or failed reviewer before triage in one fresh session. A degraded reviewer whose launch returned no identity omits `agentId` and needs an `authorizationSource`. |
| `retry-handoff` | Exact `previousAgentId`, immutable authorization source, target `branch` and `head`, exact porcelain `dirtyStatus`, and `noWritesEvidence`. Recovers only an inactive known wrong-cwd implementation handoff with unused implementation/review phases. |
| `repair` | `phase` (implementation/hosted) and `stage`. `start` needs `briefPath` and launches one fresh implementer for the current round or hosted batch; a hosted `start` with a new `targetBase` reconciles a moved base. Instead of `targetBase`, `start` can take `userFeedback` with two nonblank strings: `statement` (the user's verbatim feedback) and `authorizationSource` (the user's authorization reference). Use feedback in `implementation` before publication with recorded triage, or in `hosted` after publication with settled hosted evidence and recorded implementation triage. `complete` needs the exact verified `head` from the tick-recorded repair report and named `verification`. |
| `publication` | Observed `artifactUrl`, `head`, exact `targetBase` SHA, optional policy-required `reviewer`, `ready: true`, `evidence`, and the unchanged policy-source fingerprint. When a hosted gate is required, also the Finish `probeCommand` argv and optional `deadlineMs`. After a hosted repair's clean local round, the same action records the republication of that head. |
| `finish` | Current observed publication fields and final evidence; does not merge. |
| `continuation` | Explicit `batchId`, authorization source, purpose, `allowedPhases` (reset scope), `expectedHead`, and `artifactUrl` if published. Archives prior evidence and opens one bounded batch after the recovery checks below. |
| `cleanup` | `authorizationSource` (the user's cleanup statement, or the ID of the active standing order that carries it), the expected worktree `head`, and a `reason` when the workflow is not finished. Removes only this workflow's labelled terminals, wake request, linked worktree when safe, and scratch folder. |
| `status` | No input required; any role may read it. Prints the full state: phase, reports, unresolved gaps, watcher state, and stored cooldown and probe claim even if expired. |

For hosted probes, use the installed Finish probe with the resolved `--ci-policy`
(`required`, `not-required`, or `none`), `--reviewer` (`none`, `genie`, or
`nitro`), and `--policy-evidence`; include `--bot-login` only for a configured
reviewer. Publication requires both flags to match the recorded CI policy
and reviewer kind (`none` when no reviewer is required). Expand paths before
building argv; no shell interpolation is involved.
An empty required-check response remains failed evidence. When both gates are
not required, publication records them as not required after exact open Ready
artifact readback.

For a known wrong-cwd implementation handoff, `retry-handoff` verifies
the original exact terminal is quiet, route-matched, and outside the accepted
cwd. It verifies both immutable snapshots plus the target branch, head,
and dirty inventory, and requires explicit no-write evidence. The runner then
archives the failed identity, inspection, authorization, and target in
`Workflow.history`, reserves one replacement, and uses the normal verified
launch. Repeating the same completed request is idempotent. An active or
unknown old terminal, used implementation phase, target drift, missing
snapshot, or reserved replacement stops recovery; do not hand-edit state, kill
the old terminal, or create another attempt.

After the user authorizes cleanup, use `cleanup` instead of shell deletion.
Cleanup refuses while a probe claim is live, even after hosted timeout.
Before removing anything, the runner requires that nothing is in flight,
validates the scratch folder, and saves the cleanup reservation in state. It
then stops the watcher, deletes this
workflow's wake request, and removes every terminal carrying the workflow
label, children before parents. It lists with `hc ls --all`, so finished
workers and timed-out reviewers are removed too; only live terminals are
killed first. A kill or removal that reports `not_found` counts as success,
because a `--rm` terminal is removed as it dies. A just-killed terminal's row
is eventually consistent, so the final check re-reads a residual before
reporting it remaining.
The caller's own `HC_TERMINAL_ID` is always excluded, even when it carries the
workflow label. Once cleanup starts, every action except `status` refuses. The
runner removes a linked worktree with plain `git worktree remove` only when it
is clean at `head`, no live terminal other than the caller works inside it,
and the caller's own cwd is outside it; otherwise it skips the worktree and
reports why. A main checkout is always skipped. Last, it deletes the scratch folder
recorded at `init`, only when its real path is strictly below the system
temporary directory or `/tmp`, it still holds this state file, and it contains
no Git metadata or other workflow state. States without that record skip the
folder. Any failed check refuses the action with nothing removed. A failure
after removal starts stops without retry and reports each target as removed,
skipped, or remaining; the surviving state keeps that receipt. Cleanup never forces removal and never deletes a
branch.

Every `awaiting-user` result names the action that clears it. Use `adopt`,
`retry-launch`, `retry-handoff`, or `continuation` as named. For other
recovery, the orchestrator inspects immutable authorization
evidence, sole writer ownership, live artifact URL/head/base/Ready state, and a
copy of the old state. Preview and test the `continuation` input against that
isolated copy, then apply the identical transition to the original under the
runner lock only when identities still match. Never hand-edit or replace state.
A moved head, mismatched artifact, unsupported format, or uncertain ownership
stops recovery; bookkeeping reconciliation neither launches reviewers nor
grants terminal authority.

An exact repeat of an applied `continuation` is a no-op. Otherwise the first
applicable refusal wins, before the input and head checks:

1. **Blocking work:** run `tick` for the named workers or pending hosted
   probe. A consult alone does not block.
2. **Implementer delivery:** follow the recorded delivery gate: `tick` for
   ambiguity, `adopt` for the verified conflict report, or `retry-launch`
   after non-delivery is established. Supply user authorization when required.
3. **Unconsumed work:** first record a completed worker's repair report via
   `repair` with stage `complete`. For a failed slot the reset would remove,
   run `adopt` for the named verified attempt, or `tick` for unresolved
   evidence. If a hosted repair head is not republished, take the next
   named step (review, triage, repair, or republication). If that loop stops
   at a user gate, only a scope including `implementation` can reset it.
4. **Completed handoff:** continue without `planning`. Replanning needs a
   new accepted plan in a new workflow.

Under the state lock, the runner checks earlier attempts before recommending
`adopt` and reads receipt after observing terminal end or absence. Late receipt
by an undelivered attempt needs `tick` even without a report. An ended,
adjudicated report does not block. `adoptable` preserves a verified report.
`unobservable` preserves the slot if evidence is unreadable or a live terminal
prevents reset. `none` permits reset only when no attempt still needs recovery.
The verifier neither writes evidence nor stops terminals.

Before discarding a repair slot, the runner checks unresolved earlier attempts
even after the replacement report is consumed. It also checks that adjudicated
attempts have ended or are confirmed absent; a quiet live attempt blocks reset.
A mismatched terminal address is not evidence that the recorded attempt ended.

A scope without `planning` keeps the planning review and handoff.
An `implementation` reset archives publication so the worktree head gets
another review. Republication must use the same Ready artifact and the
reconciled target-base SHA, if one was recorded. Supply the same `artifactUrl`
on further resets before republication. A hosted-only reset keeps the
implementation review, triage, waivers, repair, and publication, and restarts
hosted batch numbering. Use the
latest implementation head first, then the carried head from the previous
non-planning reset if it archived a completed handoff, then the handoff report
head. Use the planning fingerprint only if no handoff has completed; a carried
head equal to that fingerprint does not override the handoff report.

States written by the earlier Paseo runner carry no herdr-core transport
marker. They stay readable through `status`, and every other action, including
`cleanup`, refuses them and names the manual steps: archive the old workspace,
remove its linked worktree with plain `git worktree remove`, and delete its
scratch folder.

New runner states carry the head-keyed planner orchestration marker, identify
the five-reviewer roster (`focused-v3`), and store one immutable lens snapshot
per review group. States written under the earlier three-Sol roster
(`sol-focused-v1`) or four-reviewer roster (`focused-v2`) stay readable through `status`; `tick` and every dispatch
refuse them with a message naming the current roster.
States written with the earlier single-round planner marker stay readable
through `status`; `tick` and every dispatch refuse them, and nothing migrates
them. States created before orchestration remain readable through `status` and
keep their recorded `collect`, `monitor`, and transition actions, but `tick`
and every dispatch refuse them explicitly; `collect` and `monitor` refuse orchestrated
states. States created by the former mixed-model roster remain read-only and are
never reinterpreted as current-roster evidence.

The runner stores review artifacts, lens definitions and handoff content in
private read-only snapshots beside its state. Launch prompts carry snapshot paths
and digests instead of full documents. Preserve these snapshots with the task;
editing an original document does not change an already-dispatched assignment.
A `retry-launch` relaunch renders a fresh assignment with the current wording
from the same input snapshots; the earlier sent text and digest stay unchanged.

Continue past degraded reviewer evidence only after an authorized retry
completes the reviewer or an exact scoped waiver covers its review-evidence
gate; an assessment recorded by an earlier runner still counts. Failed, timed-out,
awaiting-user, waiting, and missing hosted gates remain explicit failed evidence
that can receive an exact-action waiver; no waiver changes their recorded status
to passed. `triage` refuses `dismiss` for those gates. An exact `finish` waiver
for `hosted:awaiting-user` clears the hosted input gate. A probe finding may not
use a hosted status gate id.
Terminal owners consume the gate disposition against the current
exact target immediately before an already-authorized action such as deployment;
the consumer supplies no terminal authority. Stop on any hard-failed orchestration phase
and report the saved error. A reserved launch with no returned identity needs
`hc ls` inspection before human-directed recovery; never delete state to bypass
the round bound. Before acting on a waiver, the runner compares its interpreted
target with the current artifact or head. A waiver preserves failed evidence,
does not grant its requested terminal action, and never permits force-push,
credential disclosure, hook bypass, destructive action without authority, or a
provider/OS-denied operation. After hosted repair, inspect
and report later feedback through Finish without restarting hosted probes.
