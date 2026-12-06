# Hosted probe resilience

## Objective

After publication, a hosted read that fails for a passing reason must not stop
the workflow for the user:

- A transient hosted observation failure keeps the hosted gate `waiting` until
  the existing deadline. The error is visible in every tick result.
- Only one tick probes at a time. The deadline is checked first when a tick
  starts and again when a probe result is committed, so a probe that started
  before the deadline cannot complete the gate after it.
- Each probe claim has a token that is never reused, so a late result from a
  replaced probe never changes the hosted gate.
- The claim is host-scoped state beside the cooldown, not part of the
  monitor. It outlives the gate's `timed-out` commit, and every result line
  shows it while it is live. Finish reads the host only after the runner's
  probe has settled or its unconfirmed claim has expired.
- A 429 sets one task-local, host-scoped cooldown record in workflow state.
  The runner and Finish both consult it. It survives deadline expiry,
  `continuation`, and republication. A 429 from a probe that is still running
  reaches it even when the gate is already `timed-out`, and stale evidence
  never shortens it.
- The probe reports whether its first provider read succeeded. That signal,
  not the final snapshot status, resets 429 escalation.
- No provider read outlives its probe's claim. The probe bounds its own
  snapshot below the runner's cap, and the runner kills the probe's whole
  process group when the cap fires. The claim is released early only when the
  runner has confirmed that group is empty.
- A 429 whose cooldown cannot be saved is never dropped silently. The commit
  is attempted twice, then the tick fails with an error that names the host,
  the 429, and the resume time, and the claim is left to expire.

This is plan A1b. Plan A1a, `.agents/plans/hosted-gate-integrity.md`, is merged
and its code is present behavior here.

## Accepted scope

One atomic plan plus implementation in one final change request targeting
`main`. The user accepted these decisions; they are not reopened here:

- The review contract is unchanged: three rounds, five reviewers, head-keyed
  rounds. A missing or degraded reviewer never becomes a silent pass.
- Only idempotent hosted reads are retried, one read per eligible tick. No
  assignment is resent. No retry engine, circuit breaker, tick-side dispatch,
  new watcher, or second tracker.
- The existing hosted deadline is the budget and is never reset. The
  watcher's 5-minute tick is the backoff.
- "No exact-head GitLab pipeline" is a post-push race and waits until the
  deadline.
- The whole scope ships as one change request and is not split. The user
  accepted a size exception for this plan. See
  [Delivery boundary](#delivery-boundary).

Merge, deployment, and cleanup need separate user authority.

## Current behavior, checked against source

Paths are `skills/finish/scripts/` for the probe and
`skills/herdr-orchestration/scripts/` for the runner.

- `hosted-probe.ts` `probeHosted` catches every thrown error and returns
  `status: "awaiting-user"` (`:87`). That includes a failed `gh` or `glab`
  read from the command wrapper (`:32-50`, "Read-only command failed"), "No
  exact-head GitLab pipeline" (`:227`), and "Pipeline changed during snapshot"
  (`:239`). The probe never returns `failed`.
- The command wrapper accepts exit statuses 1 and 8 for `gh pr checks`
  (`:40-43`) before it looks at stderr, and returns stdout. `github-feedback.ts`
  runs that command for required CI (`:117`). A 429 that `gh pr checks`
  reports with exit status 1 is therefore read as ordinary output and ends as
  "Empty required CI command output" or a JSON parse error.
- The wrapper is not exported, and tests inject a whole `Command`, so no
  test reaches its exit-status logic today.
- The first provider read is the single MR read in `gitlab`
  (`const mr = api(endpoint)`, `hosted-probe.ts:162`) and the PR read in
  `github` (`github-feedback.ts:49`). Every other read follows it, and a
  thrown read failure ends the snapshot. `assertArtifact` sets `ready` from
  the observed draft state.
- `workflow.ts` `probeHosted` (`:1750`) reads the state file without the state
  lock and probes outside it, so two overlapping ticks can both probe. Its
  commit checks only that the status is still `waiting`, so an older result
  can overwrite a newer one, and a late observation can land on a newer
  publication.
- The deadline is checked only before the read. A read that started before
  the deadline can record `completed` after it. The deadline already records
  `timed-out` with "no pass inferred".
- Any exception in `probeHosted` becomes a permanent `status: "failed"`: a
  process failure, the 30-second cap, unparseable JSON, or a `hostedOutput`
  refusal.
- `readProbe` (`workflow-io.ts:52`) runs the probe with `execFile` and its
  `timeout`. On timeout Node signals the probe process only. The probe's
  command wrapper runs each provider command with `spawnSync` and a 60-second
  timeout (`hosted-probe.ts:33-38`). That timeout is enforced by the probe
  process, so a provider command whose probe was killed has no timeout left
  and can keep reading the host. The 60 seconds is also above the 30-second
  cap, so today it never fires first. The same wrapper runs the local helper
  processes (page parser and Nitro evidence gate).
- `tick` takes the state lock and saves before anything else
  (`workflow.ts:1799`), and the final `locked` call in `probeHosted` is not
  caught. A lock that cannot be taken, or a save that fails, ends that tick
  with an error on stderr and a nonzero exit.
- `hostedOutput` (`workflow.ts:1711`) requires a boolean `ready`, refuses
  `ready: false` unless the status is `awaiting-user` or `failed`, and checks
  the status against its own hardcoded list. From A1a it also refuses a
  finding whose id is in `reservedHostedGateIds`, with a bare `Error`.
- From A1a, in `workflow-state.ts`: hosted status and blocked-lens gates are
  protected; `openQuestions` is the one waiver-aware predicate; `triage`
  refuses `dismiss` on them; `reservedHostedGateIds` (`:1326`) is built from
  `hostedStatuses` (`:190`); a `finish` waiver clears the `hostedInput` gate.
- The state lock (`withLock`, `workflow-state.ts:1121`) is a directory lock
  that gives up after 100 attempts of 20 ms, about two seconds. A probe of up
  to 30 seconds cannot run inside it. `locked` (`:1144`) is the one entry.
- `hostedMonitor` holds only `probeCommand` and `deadline`
  (`workflow-state.ts:292`). It is deleted by `continuation` (`:1699`) and by
  republication (`:1913`), replaced at `:1928`, and read only while the gate
  is `waiting` (`:716`). It cannot hold a record that must outlive it.
- Every runner result line spreads `nextStep`: `tick` (`workflow.ts:1935`) and
  every other action through `compactResult`. `status` prints the whole state.
- `watch.ts` treats a `waiting` hosted gate as in flight through `inFlight`
  and ticks every 5 minutes (`watchIntervalMs`).
- `workflow-state.ts` imports `randomBytes` (`:2`) and uses it for the
  workflow id.
- The 429 contract is a rule for agents: `rules/git-and-review.md:213-223`,
  with serialization in `rules/investigation-and-implementation.md`. Finish
  owns it. The runner does not apply it today, because a 429 already stops at
  `awaiting-user`.

Execute cites functions, not these line numbers, if they have moved.

## Behavior

### 1. The Finish probe classifies a failed read where it fails

`ProbeResult` gains two fields:

- `transient`, optional: a `kind` of `read-failed`, `rate-limited`,
  `pipeline-missing`, or `pipeline-changed`, and an optional `retryAt` for
  `rate-limited`. A transient result has `status: "waiting"`, no findings, and
  the diagnostic in `evidence`. Its `ready` is the value observed in this
  snapshot, or `null` when no artifact was observed. The probe never reports a
  `ready: true` it did not observe.
- `artifactRead`, boolean: `true` once the snapshot's first provider read has
  returned successfully. It is set at that point and stays `true` if a later
  read fails. It says nothing about `ready` or the status.

The provider read wrapper is the classification point. Its decision is one
exported pure function of the program, the arguments, and the spawn result
(spawn error, exit status, stdout, stderr). It returns the output or a typed
failure, and the wrapper only spawns and calls it. A typed failure carries the
spawn error code, the exit status, and the HTTP status when the CLI's own
`(HTTP <code>)` marker is present in stderr. The outcome follows this table
and nothing else in stderr:

| Failure | Outcome |
| --- | --- |
| Provider read timed out or was killed | transient `read-failed` |
| HTTP 408 or 5xx | transient `read-failed` |
| HTTP 429 | transient `rate-limited`, with `retryAt` when a valid reset header is present |
| Nonzero exit with no recognized signal (for example DNS or connection reset) | transient `read-failed` |
| HTTP 401 or 403, or `gh` exit status 4 | `awaiting-user` (credentials or access). This includes a GitHub rate limit reported as HTTP 403. |
| HTTP 404 | `awaiting-user` (bad identity) |
| CLI missing or not executable | `awaiting-user` |
| GitLab MR has no head pipeline for the exact head | transient `pipeline-missing` |
| GitLab head pipeline changed during the snapshot | transient `pipeline-changed` |
| `gh pr checks` exit status 1 or 8 with no recognized signal | not a failure: stdout is returned, as today |

A read failure is transient by site, not by message. Only the listed typed
signals move it to `awaiting-user`. [confidence: 0.8 - likely]

**Order of the decision.** The function checks, in this order:

1. A spawn error (timeout, kill, missing or non-executable CLI).
2. On any nonzero exit, a recognized HTTP marker in stderr: 401, 403, 404,
   408, 429, or 5xx. The marker decides the outcome from the table.
3. `gh` exit status 4.
4. `gh pr checks` with exit status 1 or 8: ordinary output.
5. Any other nonzero exit: transient `read-failed`.

So the accepted `gh pr checks` exit statuses count as ordinary output only
when stderr holds no recognized HTTP marker. A 429 from `gh pr checks` with
exit status 1 or 8 is `rate-limited`, a 5xx is `read-failed`, and a 401 is
`awaiting-user`. The marker is read from stderr only, because the stdout of
`gh pr checks` is check data. An HTTP status outside the list is not a
recognized signal. A `gh pr checks` exit of 1 or 8 with empty stdout and no
marker still ends as "Empty required CI command output", `awaiting-user`.

**GitHub 403 rate limits.** GitHub reports its primary and secondary REST
rate limits as HTTP 403 as well as 429. The function reads the status code
only. It does not inspect response headers or the message body to tell a 403
rate limit from a permission failure. A GitHub 403 is therefore always
`awaiting-user`: the workflow stops for the user, no pass is inferred, and no
cooldown is recorded. This is a stated limitation; see [Risks](#risks).

**Snapshot budget.** The probe bounds its own snapshot. `hosted-probe.ts`
exports one constant, `snapshotBudgetMs`, 20 seconds. The default command is
built for each snapshot from its start time. Every spawn it makes, provider
command or local helper, gets the time left in the budget as its timeout and
`SIGKILL` as its kill signal, replacing the fixed 60 seconds. `spawnSync`
returns only after its child has exited. When no time is left, the wrapper
starts no process and reports the same typed timeout. A timeout is the first
row of the table whatever program was running, so it is transient
`read-failed`. So a probe that is running ends by itself within the budget,
with no provider child left, whether or not its tick is still alive.

A 429 ends the snapshot, so no further read follows it. That holds for
`gh pr checks` too: the command runs once and the final PR read is not made.
`retryAt` is the latest valid `RateLimit-ResetTime`, `RateLimit-Reset`, or
`Retry-After` value printed by the failed read. Only paged GitLab reads
request headers with `--include`; other reads use the fallback floors. A
header that does not parse is ignored.

Everything else stays `awaiting-user`: manual, skipped, or unknown CI state;
missing or empty required checks; invalid options, URL, or reviewer identity;
an artifact that is not open, Ready, and at the expected head; incomplete
pagination or provider objects; partial GraphQL evidence; and a failing local
helper process (page parser or Nitro evidence gate).

### 2. The runner keeps a failed observation waiting

`probeHosted` runs in three steps. The first and third hold the state lock; the
read runs between them, outside the lock.

**Step 1, under the lock.** The first check that applies ends the step:

1. No monitor, no publication, or a status other than `waiting`: nothing.
2. The deadline has passed: the gate becomes `timed-out`. This runs before the
   cooldown and the claim, so it holds while a cooldown is active or another
   tick's probe is running. It does not touch the claim: a probe that is still
   running keeps it.
3. A live probe claim exists: no read, nothing recorded.
4. The cooldown record for the publication's host is active: no read, nothing
   recorded.
5. Otherwise the tick takes the claim and keeps, in memory, the publication it
   read, its host, and the probe's start time.

The claim is `providerProbe`, one optional top-level field of the workflow
state beside `providerCooldown`. It holds `host` (the hostname of the
publication's `artifactUrl`), a token, `expires`, and the process group ID
if the read ended unsettled. A claim without a group ID is live until
`expires`; a known group keeps the claim live until the group is gone.
The claim is not part of `hostedMonitor`, so the
`timed-out` commit, `continuation`, and republication leave it in place: one
probe runs at a time for the workflow, across monitors. Every acquisition
generates a new token with `randomBytes(8)`. A token is never derived from an
earlier claim, so no later acquisition can repeat one. The expiry is the probe
cap plus 30 seconds, so a tick that died mid-probe blocks later ticks for one
minute at most if no group ID was recorded. An eligible tick can replace a
claim once it is no longer live. The cap is
one named constant in `workflow.ts`, `probeCapMs`, 30 seconds, and the claim
lifetime is derived from it.

**Step 2, outside the lock.** One read with the existing cap: the smaller of
`probeCapMs` and the time left to the deadline. The read ends *settled* or
*unsettled*, as [Probe process settlement](#probe-process-settlement)
defines. Settled means the runner has confirmed that no process of the probe
is left.

**Step 3, under the lock.** Three separate parts from the one result, in one
hold of the lock.

*3a. Host-scoped rate-limit evidence.* This part does not look at the claim,
the current publication, the monitor, the deadline, or `hosted.status`. It
applies the result's `rate-limited` and `artifactRead` signals to the cooldown
record under the rules in [Rate limits](#3-rate-limits). It runs for every
result that is a valid probe result for the publication kept in step 1,
including one whose observation 3b discards.

*3b. Publication-scoped observation.* This part runs only when the state still
holds the same publication `artifactUrl` and `head`, the same monitor
`deadline`, `hosted.status === "waiting"`, and a claim whose token equals this
tick's. Otherwise the observation is discarded and the gate and the error
fields are left unchanged. When it runs, it reads the clock after taking the
lock and checks the deadline first:

- At or after the deadline, the gate becomes `timed-out` whatever the result
  says. A `completed` result is not recorded as `completed`. A failed
  observation's diagnostic becomes the last error in the `timed-out` evidence.
- Before the deadline, the observation is committed as described below.

*3c. Claim release.* Last, whatever 3a and 3b did, the tick removes the claim
when its token equals this tick's and the read ended settled. After an
unsettled read it records the group ID on the claim instead. It never removes
or updates a claim with another token.

So there is one probe owner at a time, an older result cannot land after a
newer one, and the gate can become `completed` only in a commit made before
the deadline. A claim is released only by the tick that took it, after its
read settled and its rate-limit evidence is recorded in the same hold of the
lock. Other ticks can replace expired claims without a group ID, or claims
whose recorded group is gone. A tick that records `timed-out` in step 1
while another probe is running leaves that claim live without keeping the
watcher alive. Cleanup refuses while the claim is live, including under its
reservation lock. When a settled probe returns, 3a records its evidence, 3b
discards its observation because the gate is no longer `waiting`, and 3c
releases the claim.

These observations leave the gate `waiting`: a transient probe result, a probe
process error or timeout, output that is not JSON, and output that is not a
valid probe result. Each stores the diagnostic in `hosted.evidence`, sets
`hostedMonitor.lastError` (cut to 2,000 characters, the existing `sendOutput`
bound), and adds one to `hostedMonitor.errorCount`. A valid non-transient
observation resets `errorCount` and removes `lastError`.

`hostedOutput` changes with this rule:

- The probe-observable statuses are one exported list in `workflow-state.ts`.
  `hostedStatuses` is that list plus `timed-out`, so the `Hosted` type,
  `reservedHostedGateIds`, and the `hostedOutput` status check share one
  source.
- The reserved-id refusal uses `requireThat`. It is invalid probe output: the
  gate stays `waiting` with the error and ends at `timed-out`. The reserved id
  still never reaches state.
- `ready: null` or `false` is accepted on a `waiting` result only when it
  carries `transient`. A `completed` result, and a `waiting` result without
  `transient`, still need `ready: true`.
- `artifactRead` absent is read as `false`. A present non-boolean is refused.
- A well-formed result whose `artifactUrl`, `head`, or `reviewer` differs from
  the publication stays an immediate `failed`. The identity check is a
  separate typed outcome; `probeHosted` matches no error message.

A probe result of `awaiting-user` or `failed` is recorded as today. A step 3
that cannot commit, including one that finds no state file, follows
[Commit failure](#commit-failure).

#### Probe process settlement

Killing the probe process does not stop a provider command it started. Two
mechanisms together keep a provider read inside its claim.

1. *The probe ends itself first.* The snapshot budget in section 1 is below
   the cap: `snapshotBudgetMs` plus 5 seconds is at most `probeCapMs`. The two
   constants live in different skills, which do not import each other, so a
   unit test imports both and asserts the relation and that the claim
   lifetime is `probeCapMs` plus 30 seconds. The cap therefore fires only for
   a probe that failed to end itself, or when the time left to the deadline
   is shorter than the budget.
2. *The runner kills the group when the cap fires.* `readProbe` starts the
   probe as the leader of its own process group (`detached`). Provider
   commands and helpers started with `spawnSync` stay in that group. When the
   cap fires, or the output exceeds the buffer limit, `readProbe` sends
   `SIGKILL` to the group while the leader still exists, in place of
   `execFile`'s signal to the one process.

After the leader has exited, on every path, `readProbe` checks the group with
signal 0 until the group no longer exists, for 2 seconds at most.

- Group gone: the read is *settled*. `readProbe` returns the output or throws
  the ordinary error, as today.
- Group still present after 2 seconds: the read is *unsettled*. `readProbe`
  throws one exported typed error. `probeHosted` tests the type and matches no
  message.

An unsettled read is recorded like any process error: the gate stays
`waiting` with the diagnostic. In 3c, the tick saves the group ID so future
ticks check for settlement with signal 0 rather than relying on expiry.
`readProbe` sends `SIGKILL` only to a group whose leader it has
not yet seen exit, so it never signals a process id that may have been
reused. A probe that ended by a signal `readProbe` did not send may leave a
provider command behind; the check reports that as unsettled and does not
kill it.

The claim lifetime is `probeCapMs` plus 30 seconds from acquisition. It covers
the longer of the two bounds: a running probe's budget, and the cap plus the
2-second check. A tick that dies mid-probe leaves a probe that ends itself
within the budget, before its claim expires.

Process groups are POSIX. The runner runs on macOS and Linux only.

#### Commit failure

Step 3 is one `locked` call. It can fail: the lock is not taken within about
two seconds, the state file is missing or unreadable, cleanup has started, or
the save fails. Nothing is saved in those cases, so the claim stays in the
file.

- The tick makes the step 3 call a second time, once, for any result. The
  second call reads the state again.
- If the second call also fails and the result is a valid `rate-limited`
  result, the tick throws one error. It names the host, HTTP 429, the
  `retryAt` or "no reset header", the resume time, and the commit error. The
  resume time is what 3a would have stored as `until`, computed from the
  record the tick read in step 1. The tick exits nonzero with that error on
  stderr and prints no result line.
- If the second call also fails with any other result, the tick throws the
  commit error, as today.

In both failing cases the claim is not released. It is left to expire.

What stops host traffic after that error:

- *The failure persists* (a lock directory left behind, an unwritable
  folder). Every later tick fails at its first `locked` call, before step 1,
  so the runner makes no read. The lock is never taken over automatically; a
  person inspects it.
- *The claim is live.* Once ticks work again, step 1 makes no read and every
  result line carries `providerProbe`, so Finish makes no call on the host.
- *After the claim expires*, nothing in state holds the 429. The orchestrator
  applies the rule by hand, by instruction in the workflow reference: on this
  error it makes no read or write on that host and runs no `tick` for the
  workflow before the resume time, and tells the user in the same turn. Only
  the orchestrator runs ticks; the watcher only asks for one. The first tick
  at or after the resume time makes the one recovery read.

So a lock or save failure after a 429 never resumes host traffic without a
failed tick, a named host, and a named resume time. Between claim expiry and
the resume time the suspension is an instruction, not code. A marker file
beside the state was considered and left out: it is a second record with its
own merge and cleanup rules, and it fails together with the save when the
folder is unwritable.

A second call after a first call that saved but still reported failure (the
lock directory could not be removed) applies 3a twice. That can count one 429
twice. It only lengthens the cooldown. 3b does not run twice, because the
first call removed the claim.

Rules for every tick:

- One read per eligible tick, with no retry inside the tick.
- The deadline is never reset or extended. Publication identity is unchanged.
- The `timed-out` evidence keeps "no pass inferred" and adds the last error
  and its count when `errorCount` is above zero.
- The gate stays in flight while `waiting`, so the watcher stays live and
  stops when the gate leaves `waiting`, as today.

### 3. Rate limits

`rules/git-and-review.md:213-223` owns the 429 contract and is not edited.

| Rule clause | In this plan |
| --- | --- |
| Abort the remaining reads in the snapshot | Met by the probe: the thrown 429 ends the snapshot. |
| Resume from the latest valid reset header plus 60 seconds, never under five minutes | Met when the CLI prints a valid header. Reads that omit headers use the fallback floors. |
| No valid header: 15 minutes, then 30 and 60 for consecutive 429 recovery probes | Met. The record stores the consecutive count. |
| One monitor owner makes one lightweight MR read as the recovery probe; snapshots resume only after it succeeds | Met by read order and the claim. The first tick at or after `until` runs one probe, whose first read is the single MR read. A 429 there ends the probe after one provider call. While that probe's claim is live, the runner owns recovery, whatever the hosted status. Finish makes its own MR read only when a fresh result line shows no cooldown and no live claim. |
| Reset fallback escalation after a successful provider read | Met by `artifactRead`. |
| Never fan out recovery probes | Met by the probe claim, which the runner obeys in code and Finish by instruction. |
| Suspend all task-local GitLab reads and writes sharing the host and credential | Met by the shared cooldown record and the claim, which the runner obeys and every result line shows, plus an instruction for Finish. No code blocks a command. |
| Never treat a 429 as clean, failed, or terminal feedback | Met while the gate waits. The deadline still ends the wait. |

**The record.** `providerCooldown` is one optional top-level field of the
workflow state, beside `hostedMonitor`. The state file is in the workflow's
scratch folder, so the record is task-local and `cleanup` removes it. It holds
`host` (the hostname of the publication's `artifactUrl`), `until`,
`consecutive` (429 results since the last successful provider read), and
`recordedAt` (when the latest 429 was committed). It is active while `until`
is in the future. There is one record, because a workflow has one artifact and
one credential.

| Who | What it does with the record |
| --- | --- |
| `probeHosted` step 3a | The only writer. Creates, updates, or removes it from a probe result. |
| `probeHosted` step 1 | No read while it is active for the publication's host. |
| `publication` transition | Removes it when it is for the same host, no longer active, and no claim is live: that action records an exact Ready readback, a successful provider read. An active record stays, and so does any record while a probe is still running. |
| `nextStep` | Adds `providerCooldown` (`host`, `until`) to every step result while the record is active, and `providerProbe` (`host`, `expires`, no token) while a claim is live, through one helper. Neither depends on `hosted.status`. `tick` and `compactResult` already spread it. |
| `status` | Shows the stored record and claim, active or not. |
| Finish (the orchestrator) | Reads both from any runner result line or from `status`. |

Nothing else touches the record: not the `timed-out` commit, the 3b commit,
`continuation`, the republication branch, `triage`, `waiver`, or `repair`. A
monitor created by republication or after a continuation starts under the same
cooldown and count, and waits for a live claim. The record and the claim do
not depend on `hosted.status`.

**Recording (step 3a).** A result is *current* when there is no record for its
host, or its probe started at or after the record's `recordedAt`. Any other
result is *stale*: its probe was already running when the stored 429 was
recorded.

| Result | Current | Stale |
| --- | --- | --- |
| `artifactRead: true`, not `rate-limited` (any status) | Removed. | Unchanged. |
| `artifactRead: true`, `rate-limited` | Replaced, `consecutive: 1`: the first read reset the escalation and the later 429 starts a new count. | `until` becomes the later of the stored and this result's own. Nothing else changes. |
| `artifactRead: false`, `rate-limited` | Replaced, `consecutive` one above the stored value, or 1. | Same as the row above. |
| `artifactRead: false`, any other result | Unchanged. | Unchanged. |
| Process error, timeout, or invalid output | Unchanged. | Unchanged. |

A replaced record's `until` is never earlier than the stored one. A result's
own `until` is computed when 3a runs: with a `retryAt`, `retryAt` plus 60
seconds and at least five minutes after the commit; without one, the commit
time plus 15, 30, or 60 minutes for a `consecutive` of 1, 2, or 3 and above. A
stale result without a `retryAt` uses the stored `consecutive`.

So a 429 whose step 3 commits always reaches the record, whatever happened to
the gate meanwhile. [Commit failure](#commit-failure) covers a step 3 that
cannot commit. Stale evidence can only lengthen a cooldown. It never shortens or removes one
and never changes the count. The runner never infers a successful read from
the final status.

**Shared suppression.** In a managed workflow the task-local GitLab callers
are the runner's probe and the orchestrator's own Finish commands. Reviewers
have no shell, and implementers do not push or publish. The runner obeys the
record and the claim in code. The orchestrator is Finish, the rule's owner.
The claim, not `hosted.status`, governs the handoff of recovery to Finish:

- While a runner result line carries `providerCooldown` or `providerProbe`,
  Finish makes no read or write on that host, whatever the hosted status and
  whether or not a watcher runs. A `providerProbe` means a runner probe still
  owns the host's next read and may yet record a 429.
- Finish waits until the later of `until` and `expires`, then takes a fresh
  result line with `tick`. A `timed-out` gate has no watcher, so Finish runs
  that tick itself; it makes no provider read, because the gate is not
  `waiting`. An `until` or `expires` read earlier is never enough: a probe that
  settled since may have recorded a new cooldown.
- Only when the fresh line carries neither field, and no hosted gate is
  waiting, does Finish make one lightweight MR read as its first call on that
  host. If the line carries either field, Finish waits again.

A line without `providerProbe` proves the runner's probe has settled or its
claim expired without a recorded group. Step 3c removes a settled claim in
the same hold of the lock that records the probe's rate-limit evidence.
If a group ID was recorded, the claim stays live until the group is gone,
even after `expires`. If the commit failed, the claim still expires by clock. While the gate is not `waiting`, step 1 takes
no new claim, so no runner probe starts between that line and Finish's read.

Three limits remain and are stated in the workflow reference:

- A 429 whose cooldown could not be saved is held by the claim until it
  expires and by instruction after that. See
  [Commit failure](#commit-failure).
- No code blocks an orchestrator `glab` call during the cooldown. That needs a
  shell-policy hook that reads workflow state, which the scope excludes.
- A 429 received by the orchestrator's own command is not recorded. Finish
  then stops provider calls on that host and tells the user. A writer for
  Finish needs a new runner action.

[confidence: 0.7 - likely]

**Deadline.** A rate-limited gate becomes `timed-out` at the deadline with the
rate limit as the last error. That records the monitor's deadline expiring,
with "no pass inferred", not the 429 as a failure or as feedback. The record
stays, and so does the claim of a probe that is still running, so the
suspension still applies to Finish while the user decides.

**GitHub.** The rule is written for GitLab. The same cooldown applies to a
`gh` read that reports a recognized HTTP 429, and to nothing else from
GitHub: one code path is smaller than two. A GitHub rate limit reported as
HTTP 403 is not `rate-limited`. It is `awaiting-user` by the classification
table: the gate stops for the user, no pass is inferred, and no cooldown is
recorded.

### 4. Tick output shows probe errors early

A tick whose read fails adds `hosted: probe error <count>: <lastError>` to its
`recorded` list. While the gate is `waiting` with `errorCount` above zero, the
step result also carries a `hosted` object with `errorCount` and `lastError`,
from the same helper that adds `providerCooldown`. The tick result stays
`unchanged`.

The orchestrator reports a probe error to the user the first time a tick
records one and again only when the error text changes. A wrong probe argv or
missing authentication is therefore reported at the first tick, not at the
deadline.

### 5. Contract and docs

Only `skills/herdr-orchestration/references/workflow.md` changes:

- "Publish and follow hosted feedback": a transient read failure keeps the
  gate waiting until the deadline; the deadline carries the last error; a
  result that arrives after the deadline does not complete the gate; a 429
  sets a cooldown that outlives the deadline, a continuation, and
  republication; a running probe's claim outlives the `timed-out` commit;
  while a result line carries `providerCooldown` or `providerProbe`, the
  orchestrator makes no read or write on that host; after `until` and
  `expires` it takes a fresh result line with `tick`, and only when that line
  carries neither field and no hosted gate is waiting does it make one MR
  read as its first call; a 429 on its own command is not recorded, so it
  stops provider calls and tells the user; a GitHub rate limit reported as
  HTTP 403 stops at `awaiting-user`.
- "Advance with ticks": the tick result carries hosted probe errors, the
  orchestrator reports the first one, and one tick probes at a time. When a
  tick fails with the error that a 429 could not be recorded, the
  orchestrator makes no call on the named host and runs no `tick` before the
  named resume time, and tells the user in the same turn.
- Runner table: the `tick` and `status` rows.

This file is injected into every managed role's prompt, so additions stay
short. Execute runs `writing-skills` on this change before committing.

## Reuse and deviation contract

### Canonical owners reused

- `hosted-probe.ts` and `github-feedback.ts` own hosted observation.
  Classification extends the existing read wrapper and `ProbeResult`. No
  second probe, provider client, or recovery command is added; the existing
  read order supplies the lightweight recovery read.
- `workflow.ts` `probeHosted` owns the one read per tick, the deadline, and
  the commit. `hostedOutput` owns validation of probe output.
- `hostedMonitor` owns state for one publication: the error fields. The
  workflow state file owns task-local evidence that outlives a monitor, as it
  does for `publication`, `waivers`, and `standingOrders`: the cooldown record
  and the probe claim. All new fields are optional, so existing states load
  unchanged.
- `nextStep` owns what every result line says about the workflow's position.
- `locked` owns serialization; no second lock is added. `randomBytes` supplies
  the claim token.
- `readProbe` in `workflow-io.ts` owns the probe process and its cap, and the
  probe's command wrapper owns each provider command and its timeout. Process
  settlement extends those two; no supervisor or second transport is added.
- `watch.ts` is unchanged.
- A1a's protected gates, `openQuestions`, waiver matching, and
  `reservedHostedGateIds` are reused unchanged.
- `.agents/plans/gitlab-monitoring-rate-limit-safety.md` is the precedent for
  the cooldown values.

### Justified deviations

- `ProbeResult` gains `transient` and `artifactRead`, and `hostedOutput`
  accepts unknown readiness for a transient result. Without typed outcomes the
  runner could tell a passing failure from a policy stop, or a successful
  first read from a failed snapshot, only by reading messages.
- `hostedMonitor` gains `lastError` and `errorCount`.
- The state gains `providerProbe`, the probe claim, outside `hostedMonitor`,
  and the claim stops blocking on its own tick's settled commit, on group
  settlement if a group was recorded, or by expiry otherwise. This differs
  from review round 1's plan, which kept the claim in the monitor and removed
  it with the observation commit. A claim in the monitor is deleted by
  `continuation` and republication and is unread once the gate leaves
  `waiting`, so it could not tell Finish that a runner probe was still
  reading. A top-level claim is the smallest mechanism that keeps one
  recovery owner; it adds no lock, tracker, or action. The token is random
  because a counter kept in the claim restarts when the claim is removed.
- The wrapper's decision becomes an exported pure function, and a recognized
  HTTP marker outranks the accepted `gh pr checks` exit statuses. Without the
  first, no test reaches the exit-status logic; without the second, a 429
  reads as check output.
- The deadline is checked a second time, at commit, because the read runs
  outside the lock.
- `readProbe` replaces `execFile`'s timeout with its own: it starts the probe
  in its own process group, kills the group at the cap, and reports whether
  the group is gone. `execFile` signals only the probe process, which leaves a
  provider command running with no timeout.
- The command wrapper's fixed 60-second timeout becomes the time left in a
  snapshot budget below the cap, with `SIGKILL`. A fixed timeout above the cap
  never fires, and a probe that outlives its tick would otherwise read the
  host after its claim expired.
- 3c keeps the claim after an unsettled read. This differs from review round
  2's plan, which released the claim after every probe timeout.
- Step 3 is attempted twice, and a 429 that still cannot be saved fails the
  tick with a named host and resume time. This is one repeat of a state
  commit, not a retry of a provider read or an assignment. Without it, a lock
  held for two seconds would drop the 429 and let the next probe read the
  host.
- The state gains `providerCooldown` outside `hostedMonitor`, written without
  checking the claim or the publication. A 429 is a fact about the host and
  credential, and `hostedMonitor` is deleted and unread once the gate leaves
  `waiting`.
- `publication` removes an expired record for its host when no claim is live,
  so a stale escalation count does not survive Finish's own successful
  readback.
- Against the rule: suppression is a shared record and claim plus an
  orchestrator instruction, not a block on commands; the runner's probe is the only caller
  that records a 429; a 429 whose commit failed twice is suspended by
  instruction once its claim expires; the deadline can end a rate-limited
  wait at `timed-out`; and the cooldown also covers a recognized HTTP 429 from
  GitHub, but not a GitHub rate limit reported as HTTP 403.
- The runner applies the resume-from-header clause in `rules/git-and-review.md`
  only to reads that already print headers. Other reads keep their existing
  CLI output contract and use the 15/30/60-minute fallback floors without new
  flags or response-body parsing.
- A1a's reserved-id refusal no longer records `failed`. It follows this plan's
  rule for invalid probe output.

## Proof

All tests use real transitions and the real probe function.

- Unit, `tests/unit/workflow.test.ts`, with the existing fixture, fake clock,
  and fake transport. Cases that differ only in data are table-driven.
  - **Waiting.** A transient result then a completed one: `completed`,
    `errorCount` reset, next step `finish`. Transient results until the
    deadline: `timed-out`, evidence holds "no pass inferred" and the last
    error, next step `triage`. A process error, timeout, non-JSON output, and
    invalid result shape each keep `waiting`, record `errorCount` and
    `lastError`, and give an `unchanged` tick with the `hosted` fields and the
    `recorded` line. A probe `awaiting-user` result gives the `hostedInput`
    gate. A well-formed result for another head, artifact, or reviewer is an
    immediate `failed`.
  - **Deadline at commit, no intervening tick.** A probe starts before the
    deadline and is held; the clock passes the deadline; the probe returns
    `completed`. The gate is `timed-out` with "no pass inferred", `recorded`
    holds `hosted: timed-out`, the claim is gone, the result line carries no
    `providerProbe`, and the next step is `triage`. Repeated with a transient result, whose diagnostic is the last
    error.
  - **Deadline before cooldown.** A cooldown ends after the deadline; the tick
    at the deadline makes no read and records `timed-out` with the rate limit
    as the last error; a tick before both records nothing.
  - **Claim.** A second tick during a running probe makes no read, and its
    result line carries `providerProbe` with the claim's `host` and `expires`
    and no token; one probe call is counted. A committed tick's own line
    carries no `providerProbe`. A claim left by a tick that never committed expires and
    the next tick probes. A late result landing after a newer committed
    observation, and one landing when the state holds no claim, are discarded
    with `errorCount` and `lastError` unset.
  - **Three-claim interleaving.** Tick A's probe is held past its claim
    expiry; B replaces the claim, probes, and commits a `waiting` observation;
    C takes a new claim and is held; A returns. A's observation is discarded,
    the gate, error fields, and C's claim are unchanged, C's result still
    commits, and the three tokens are pairwise different. Run with A returning
    `completed`, and with `rate-limited`, where only the cooldown record is
    created.
  - **Replaced monitor.** An observation returning after republication, and
    one after `continuation`, is discarded and the new monitor is untouched.
    While the old probe is held, the claim is still in state, the new
    monitor's tick makes no read, and the result lines of `continuation`,
    `publication`, and that tick carry `providerProbe`. When the old probe
    returns, its claim is released and the next tick probes.
  - **Recovery owner across the deadline.** A cooldown record exists and its
    `until` has passed. Tick A starts the recovery probe and is held. The
    clock passes the hosted deadline. Tick B makes no read and records
    `timed-out`; B's line carries `providerProbe` and no `providerCooldown`,
    and the state still holds A's claim. Then, as separate cases: A returns
    `rate-limited` (the gate stays `timed-out`, the record has a later `until`
    and `consecutive` one higher, the claim is gone, and a following tick
    makes no read and carries `providerCooldown` without `providerProbe`); A
    returns with `artifactRead: true` (record and claim gone, the following
    line carries neither); A never returns (after `expires` the following
    line carries neither, and `status` still shows the expired claim). A
    `publication` recorded while A is held keeps the expired record.
  - **Cooldown values.** `rate-limited` with `retryAt`: `until` is `retryAt`
    plus 60 seconds and at least five minutes away; no read before it, one
    after. Without `retryAt` and with `artifactRead: false`: 15, 30, then 60
    minutes.
  - **Escalation reset**, one case per row of the recording table for a
    current result, including: a transient `read-failed` with
    `artifactRead: true` removes the record while the gate stays `waiting`; a
    `rate-limited` result with `artifactRead: true` after two 429 results
    gives `consecutive` 1 and 15 minutes; an absent field is `false`; a
    non-boolean is refused.
  - **Cooldown survival.** Through timeout: the record is unchanged, the
    `timed-out` tick line and a following `triage` line carry
    `providerCooldown`, and the watcher has stopped. Through `continuation`:
    same `until` and `consecutive`, the result line carries it, and a new
    publication on the host makes no read before `until` and one after.
    Through republication: kept while active, a 429 on the new monitor's first
    read continues the count, and a republication after `until` removes it.
  - **Late 429.** A held probe returns `rate-limited` after a second tick
    recorded `timed-out`, and after a republication: the gate and monitor are
    untouched, the record exists with `consecutive` 1, and the result lines
    carry it.
  - **Stale evidence.** A is held past its claim expiry; B records a 429 with
    a `retryAt` one hour away; A returns `rate-limited` with no `retryAt`
    (record unchanged), with a `retryAt` two hours away (`until` later,
    `consecutive` unchanged), and `completed` with `artifactRead: true`
    (record kept).
  - **Scope of the record.** A record for another host neither stops a probe
    nor is removed. No result line carries `providerCooldown` after `until`,
    while `status` still shows the record.
  - **Unsettled read.** The fake transport throws the typed unsettled error.
    The gate stays `waiting` with the diagnostic, the state still holds the
    claim, a following tick makes no read and its line carries
    `providerProbe` even after `expires`. The next eligible tick probes only
    after group settlement. A real provider child keeps the claim live after
    its leader exits, across expiry and hosted timeout. A held probe on a
    timed-out gate blocks cleanup until its late 429 is recorded.
  - **Commit failure after a 429.** The probe is held and returns
    `rate-limited` with a `retryAt`. Each case uses the real `locked`.
    - Lock: the test creates the state's lock directory before the probe
      returns and leaves it. The tick rejects. The error names the host,
      "429", the `retryAt`, and the resume time. The state file is unchanged:
      it holds the claim and no cooldown. A tick run while the lock directory
      remains rejects before any probe call. After the test removes the lock
      directory, a tick before `expires` makes no read and its line carries
      `providerProbe`.
    - Lock released between the two attempts: the cooldown is recorded, the
      claim is released, and the tick returns a result line.
    - Save: the test puts a directory at the temporary path `save` writes, so
      the write fails on both attempts. Same assertions as the lock case.
    - Without a `retryAt`, the error says "no reset header" and names a
      resume time 15 minutes away; with a stored record whose `consecutive` is
      1, 30 minutes.
    - A `completed` result with the lock held: the tick rejects with the
      commit error, not the 429 error, and the claim is still in state.
  - **Counts.** Probes equal eligible ticks; no added `run`, `send`, launch,
    or review round. The watcher stays while the gate waits with errors.
- Real subprocesses, no fake transport, in the same two test files. Each
  hanging command is an executable script in a temporary folder that writes
  its process id to a file and then sleeps for ten minutes.
  - **Runner cap.** The real `readProbe` runs a probe script that starts the
    hanging command with `spawnSync` and no timeout, with a cap of a few
    hundred milliseconds. `readProbe` rejects with the ordinary timeout
    error, not the unsettled one. When it rejects, signal 0 to the recorded
    process id fails with `ESRCH`.
  - **Through `tick`.** The same probe script is the monitor's
    `probeCommand`, with the real `readProbe`, the real clock, and a deadline
    under one second away. After the tick the gate is `timed-out`, the state
    holds no claim, the result line carries no `providerProbe`, and the
    recorded process id is gone.
  - **Probe budget.** `probeHosted` runs with its default command built for a
    budget of a few hundred milliseconds, and `PATH` set so that `glab` is
    the hanging script. The result is transient `read-failed` with
    `artifactRead: false`, it returns within the budget plus a margin, the
    recorded process id is gone when it returns, and exactly one `glab`
    process was started.
  - **Constants.** `snapshotBudgetMs` plus 5 seconds is at most `probeCapMs`,
    and the claim lifetime is `probeCapMs` plus 30 seconds.
- Unit, `tests/unit/hosted-probe.test.ts`, with an injected failing command:
  one case per classification row for `gh` and `glab`; a `gh` read failing
  with an HTTP 403 marker and GitHub's rate-limit message in stderr gives
  `awaiting-user`, with no `transient` field, for the first PR read and for
  `gh pr checks` with exit status 1; the two GitLab pipeline races; a 429 on the first GitLab read makes exactly one provider call; a
  429 thrown by `gh pr checks` gives `rate-limited` with `artifactRead: true`,
  one `gh pr checks` call, and no final PR read;
  `artifactRead` is `true` on a completed snapshot, when a later read fails
  with a 5xx or 429, and when the artifact is not Ready, and `false` when the
  first read fails or options are refused; the latest valid reset header wins,
  an invalid one is ignored, and none gives no `retryAt`; skipped CI, bad
  identity, and a failing local helper stay `awaiting-user`.
- Unit, same file, on the exported wrapper decision with constructed spawn
  results, table-driven. `gh pr checks` with stderr carrying an HTTP 429
  marker and exit status 1, and again with 8: a typed `rate-limited` failure,
  not returned output, whether stdout is empty or holds JSON. The same with a
  5xx marker (`read-failed`), a 401 marker (credentials), and a 403 marker
  with a rate-limit message (credentials, never `rate-limited`). Exit status 1 and
  8 with no marker: stdout returned. Exit status 2 with no marker:
  `read-failed`. A marker text in stdout only: stdout returned. A spawn
  timeout outranks a marker. `gh` exit status 4 without a marker:
  credentials. Through `probeHosted`, the 429 cases give `status: "waiting"`
  with `transient.kind` `rate-limited`, and the evidence is neither "Empty
  required CI command output" nor a JSON error.
- Existing tests updated, and listed in the change request:
  - "hosted ticks probe once each and expire without inferring success":
    deadline evidence wording;
  - "reserved hosted finding IDs fail the probe without duplicating the
    failure gate": each case now stays `waiting` with the reserved id in
    `lastError` and no findings, then ends at `timed-out`; the `dismiss`
    refusal and the `finish` waiver are asserted on `hosted:timed-out`;
  - any `hosted-probe.test.ts` case whose injected command throws and expects
    `awaiting-user`.
  Execute lists any further test it changes, with the reason.
- Size, reported as information: Execute measures the complete diff against
  `main` (files and changed lines) and states it in its report and in the
  change request.
- Contract text, in `tests/unit/agent-workflow-lifecycle.test.ts` or
  `tests/unit/skill-rule-eval-contract.test.ts`: the reference names the
  waiting-on-transient rule, the surfaced probe error, the orchestrator's
  suspension while a result line carries `providerCooldown` or
  `providerProbe`, the fresh result line before its one MR read, and the
  orchestrator's suspension after a tick fails because a 429 could not be
  recorded.
- Manual CLI output check, in Execute: run one failing read with the installed
  `gh` and, where reachable, `glab` (a nonexistent API path), and one failing
  `gh pr checks` (a nonexistent repository). Confirm the `(HTTP <code>)`
  marker, the form `gh pr checks` prints for an HTTP failure, the stream it
  is printed on, and whether a failed read's output carries response headers.
  Use the observed lines in the test fixture. If `gh pr checks` prints its
  HTTP status in another fixed form, the one marker parser recognizes that
  form too, and Execute reports it.
- `writing-skills` validation of the changed `herdr-orchestration` reference,
  before committing.
- Native hooks on commit: lint and format, charter and skill validation, and
  the full unit and integration suite. No `--no-verify`.
- After merge, under separate merge authority: fast-forward the clean `main`
  worktree, then run live `pnpm ax sync` and `pnpm ax validate`.

## Delivery boundary

One atomic plan and one final change request to `main`, published Ready by
the managed Pi/herdr-core workflow. It carries the whole scope: waiting on
transient reads and the rate-limit cooldown. No OpenSpec, POC, dependency
change, or live runtime sync before merge.

Forecast after rebasing on A1a: 9 files, or 10 if `github-feedback.ts` needs
a change, and 1,750 to 2,300 changed lines. The file count is inside the
repository's 15-file target. The line range is above its 1,500-line target.
[confidence: 0.6 - plausible]

| File | Forecast lines |
| --- | --- |
| this plan | about 700 |
| `skills/finish/scripts/hosted-probe.ts` | 120 to 170 |
| `skills/finish/scripts/github-feedback.ts`, only if the wrapper needs it | 0 to 6 |
| `skills/herdr-orchestration/scripts/workflow.ts` | 180 to 240 |
| `skills/herdr-orchestration/scripts/workflow-io.ts` | 40 to 70 |
| `skills/herdr-orchestration/scripts/workflow-state.ts` | 80 to 120 |
| `skills/herdr-orchestration/references/workflow.md` | 22 to 34 |
| `tests/unit/workflow.test.ts` | 560 to 800 |
| `tests/unit/hosted-probe.test.ts` | 210 to 300 |
| one contract-text test file | 10 to 20 |

A1a took the gate rules, but the deadline check at commit, the host-scoped
commit, and their tests replaced that saving, and the plan file itself counts.
The Nitro note changes are under 20 lines.

**Size exception.** The user accepted a semantic size exception for this
plan, in these words: "single MR. For the ai project limits are not an
issue".

- Artifact: this plan, `.agents/plans/hosted-probe-resilience.md`, and its one
  change request.
- Accepted outcome: the whole scope above in one change request.
- Waived for this artifact: the repository's 15-file and 1,500-line target,
  and its 30-file and 3,000-line return-to-Plan bound.
- Why a split is unsafe: waiting on transient reads and the cooldown use the
  same probe result type, the same claim, and the same commit path in
  `probeHosted`. Landing them separately would ship and then rewrite that
  shared path.

The measured size is therefore information, not a stop condition. The
repository's 50-file hard cap for non-removal change requests still applies;
the forecast is far below it.

## Follow-up plans

None is part of this change request. Each needs its own accepted plan.

- **Gate log.** A small append-only log in workflow state: the gate key, when
  it opened, and when and how it cleared, shown in `status`.
- **Bounded-closure docs sentence.** One sentence in `AGENTS.md`,
  `instructions/AGENTS.md`, and `rules/git-and-review.md`: in a managed
  Pi/herdr-core session the fresh head-keyed round replaces bounded closure.
- **`:review-evidence` suffix gap.** `workflow-state.ts` recognizes
  review-evidence gates by the id suffix `:review-evidence`, which another
  gate id can imitate.
- **Nitro probe and projects with no CI.** The Nitro probe requires
  `--ci-policy required`, so a project without CI never has an exact-head
  pipeline.

## Risks

- **A broken probe is hidden until the deadline.** Mitigated by the probe
  error in every tick result and the orchestrator's first-occurrence report.
  The gate still ends at `timed-out`; no pass is inferred.
- **A project with no CI waits out the deadline.** "No exact-head GitLab
  pipeline" stopped at once before and now waits, by the settled decision.
  This repository is such a project. The gate ends at `timed-out` and needs
  the same exact waiver as before. Publication's existing `deadlineMs` input
  can shorten the wait. The follow-up above owns the cause.
- **A result just after the deadline is lost.** It records `timed-out`. That
  is the budget applied strictly; the user then decides.
- **The 30-second probe cap may be too short for a GitLab pipeline graph.**
  The probe makes at least eight provider reads for one pipeline and three
  more for each downstream pipeline, in sequence. Execute times three real
  probe runs on one Fullscript MR with a downstream pipeline, if GitLab is
  reachable. If the slowest run is above 10 seconds, raise `snapshotBudgetMs`
  to four times that run, at most 115 seconds, and `probeCapMs` to the budget
  plus 5 seconds; the claim lifetime follows the cap. Otherwise keep 20 and
  30 seconds and report it as an open risk. A too-short budget now shows as a
  repeated `read-failed` timeout, not an immediate `failed`.
  [confidence: 0.6 - plausible]
- **A GitHub rate limit reported as HTTP 403 stops for the user.** GitHub
  uses 403 for primary and secondary rate limits. The probe reads the status
  code only, so it records `awaiting-user` with the provider's message as
  evidence, and no cooldown. No pass is inferred. The cost is a user stop
  where a wait would have been enough, and nothing in state suspends later
  GitHub calls; the orchestrator applies the rule by hand. Telling the two
  403 cases apart needs header or body inspection, which this plan leaves
  out.
- **A 429 whose commit fails twice is held by instruction after its claim
  expires.** The tick fails with the host and the resume time, and a failure
  that persists stops every later tick before it probes. If the failure
  clears, the claim blocks reads for up to one minute; after that only the
  orchestrator's instruction stops a tick or a Finish call before the resume
  time. While the orchestrator holds ticks back, finished consult planners
  are not recorded.
- **A state commit attempted twice can count one 429 twice.** This needs a
  first attempt that saved and then failed to remove its lock directory. The
  cooldown is longer, never shorter.
- **A provider command can escape the process group.** A command that starts
  its own session is not reached by the group kill and is not seen by the
  group check, so the read counts as settled. `gh api`, `gh pr checks`, and
  `glab api` are not known to do this without a terminal. The snapshot budget
  still ends such a command while its probe is alive.
  [confidence: 0.7 - likely]
- **A grandchild can hold a synchronous spawn's pipes open.** The probe's
  timeout kills the direct child, not its descendants. In-group descendants
  are covered by the runner cap while the tick is alive; the probe's own
  budget cannot guarantee settlement if such a descendant keeps a pipe open
  after the tick dies.
- **A probe killed by another process can leave a provider command with no
  timeout.** If the tick records the surviving group, the claim remains live
  until the group disappears, even after expiry. The runner does not send a
  kill signal to the leftover group because the ID might have been reused.
- **The group check may never see the group gone.** A surviving group or a
  reused group ID can delay host reads and cleanup indefinitely. Hosted still
  times out and the watcher stops.
- **The CLI status marker may differ by version or by command.** Without a
  stable `(HTTP <code>)` marker, that CLI's unrecognized failures stay
  transient and only the spawn and exit signals classify credentials. Execute
  reports this as a deviation.
- **`gh pr checks` may report a 429 without a recognized marker.** `gh api`
  prints `(HTTP <code>)`; other `gh` commands may print the status in another
  form. With no recognized marker, exit status 1 or 8 is still ordinary
  output, and the 429 ends as an output or JSON error, `awaiting-user`, with
  no cooldown. The manual CLI check covers `gh pr checks`, and the parser
  takes the observed form. [confidence: 0.6 - plausible]
- **A marker outranks check output.** A `gh pr checks` run that prints check
  data and also a recognized HTTP marker on stderr is a failed read. That is
  the intended reading: the output of a read that reported an HTTP failure is
  not trusted as complete.
- **A 429 without printed headers can resume before the provider's reset.**
  The first, pipeline, and final GitLab reads and the GitHub reads do not
  request headers. The 15/30/60-minute fallback can be shorter than a distant
  reset. Another 429 on the recovery read aborts the snapshot and escalates the
  fallback.
- **A rate-limited gate usually ends at `timed-out`.** With no reset header,
  a second consecutive 429 outlasts the 30-minute default deadline.
- **The orchestrator's suspension is an instruction, and its own 429 is not
  recorded.** Every result line carries `providerCooldown` while it is active
  and `providerProbe` while a claim is live, and the contract-text test pins
  the sentences.
- **A probe result can arrive after its claim expired.** The claim outlasts
  the probe process cap by 30 seconds, so this needs a tick that stalls that
  long after its probe ended. Finish may then have made its one MR read
  before a late 429 is recorded. Step 3a still records it, so the cooldown
  applies from then on.
- **A dead tick's claim delays Finish.** A tick that died mid-probe leaves a
  claim that defers Finish, and any new probe, for one minute at most. Its
  probe ends itself within the snapshot budget, inside that minute, but a 429
  it received is lost with the tick.
- **Finish must run a tick to see a claim settle.** A `timed-out` gate has no
  watcher. The instruction names the tick, and that tick makes no provider
  read.
- **A cooldown can outlive its cause.** The record keeps its count until a
  probe reads the artifact or a publication on that host is recorded after
  `until`, and a stale 429 can lengthen it. The effect is a longer wait, never
  an early read.
- **Unknown credential failures wait for the deadline.** They are reported at
  the first tick, so the cost is delay, not a hidden pass.
- **Size.** The change may exceed the repository's 1,500-line target. The
  user's size exception covers it, and Execute reports the measured size. See
  [Delivery boundary](#delivery-boundary).
- **Prompt wording.** The workflow reference is installed into every managed
  session's prompt. Changes go through `writing-skills`, and contract-text
  tests pin the sentences that must survive.

## Out of scope

- A runner action that re-arms a `timed-out`, `failed`, or `awaiting-user`
  hosted gate, replaces a probe command, or records a 429 received by an
  orchestrator command; routing of other recoverable `awaiting-user` gates;
  and the scope ledger.
- A code-level block on orchestrator GitLab commands during a cooldown.
- Enforcing the five-minute GitLab snapshot cadence for ordinary ticks.
- Any change to the dismiss rule, protected gates, waiver matching, review
  rounds, reviewer roster, worker retries, or the watcher.
- GitHub required-check races. An empty required-check response stays failed
  evidence.
- The four follow-ups above.
- Merge, deployment, and cleanup.
