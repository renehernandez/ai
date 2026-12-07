# Hosted gates for projects with no CI

## Objective

A Fullscript GitLab project that requires Nitro and has no CI delivers Nitro
findings to `hosted.findings` through the ordinary hosted gate. It needs no
waiver, no `fix` decision on a protected `hosted:<status>` gate, and no extra
continuation.

This is plan A1c. Plans A1a (`.agents/plans/hosted-gate-integrity.md`) and A1b
(`.agents/plans/hosted-probe-resilience.md`) are merged; their code is present
behavior here. A1b listed this work as its follow-up "Nitro probe and projects
with no CI".

## Accepted scope

One atomic plan plus implementation in one change request targeting `main`.
The user settled these decisions; they are not reopened here:

1. **Policy.** `GatePolicy` gains a fourth value, `none`, meaning "no CI is
   configured". It is recorded only through the explicit `policy` action, with
   evidence in the policy `source` and `sourceFingerprint`. It is never
   inferred. `not-required` keeps its meaning. `unmonitored` stays "both
   `not-required`". `none` is only for GitLab with required Nitro and is monitored.
2. **Probe.** For Nitro the probe accepts `--ci-policy none`. It skips the
   head-pipeline check and the pipeline graph and keeps every other read. A
   head pipeline under `none` is a policy contradiction and stops at
   `awaiting-user`. With `required`, behavior and read order are exactly as on
   `main`.
3. **Runner.** Publication checks that the probe argv matches the recorded CI
   policy and reviewer kind. No other state-machine change beyond the policy
   value.
4. **Docs.** A short no-CI paragraph in the Nitro rule and matching updates in
   three skill files.

The review contract is unchanged. Merge, deployment, and cleanup need separate
user authority.

### Non-goals

- Continuation or repair-slot gaps, a gate log, the `:review-evidence` suffix
  gap, and a `workflow-hosted.ts` extraction.
- Any retry engine, circuit breaker, tick-side dispatch, new watcher, or
  second tracker.
- Any change to A1b's cooldown, probe claim, pagination, `artifactRead`, or
  snapshot budget code, and any added provider read.
- Inferring `none` from a missing pipeline, from repository contents, or from
  a provider response.
- No-CI policy for GitHub. The runner and probe reject it.
- Rewording "required CI" in `AGENTS.md`, `instructions/AGENTS.md`,
  `rules/git-and-review.md`, `skills/execute/SKILL.md`, or
  `skills/review/SKILL.md`. Those sentences stay true: with `none`, no CI is
  required.
- Changing this repository's own recorded policy. See
  [Follow-up](#follow-up).

## Current behavior, checked against `main` at 4b06ce0

Execute cites functions, not these line numbers, if they have moved.

- `skills/finish/scripts/hosted-probe.ts` `gitlab()`:
  1. The identity check refuses unless the URL is a Fullscript MR,
     `botLogin === "nitro"`, and `ciPolicy === "required"` (`:244-252`).
  2. The first MR read sets `artifactRead` and runs `assertArtifact` (`:303`).
  3. It throws transient `pipeline-missing` when `mr.head_pipeline` is absent
     or is for another head (`:305-310`).
  4. Only then does it read notes, discussions, and versions, run
     `nitro-feedback-gate.ts validate-gitlab-evidence`, walk the pipeline
     graph, re-read the MR, and throw transient `pipeline-changed` when the
     head pipeline differs (`:311-389`).
- With no CI, step 3 fires on every snapshot. `probeHosted` clears `findings`
  on any transient error (`:226-230`), so Nitro feedback never reaches the
  runner. The gate ends at `timed-out` and needs a waiver.
- `ProbeOptions.ciPolicy` is `"required" | "not-required"` (`:11`). `main()`
  accepts only those two values for `--ci-policy` (`:478`, usage at `:486`).
- `github-feedback.ts` reads required checks only when
  `ciPolicy === "required"` (`:119`) and records `ciPolicy` in evidence
  (`:162`). Any other value skips the checks.
- `skills/herdr-orchestration/scripts/workflow-state.ts`:
  `GatePolicy = "required" | "not-required" | "unknown"` (`:172`), used for
  both `DeliveryPolicy.ci` and `DeliveryPolicy.reviewer` (`:176-177`).
  `validatedPolicy` lists the three values for each field (`:1597-1598`).
  `publication` refuses `unknown` and sets
  `unmonitored = ci === "not-required" && reviewer === "not-required"`
  (`:2136`); every other policy needs a `probeCommand` and starts a `waiting`
  gate. `workflow.ts` `handoff` refuses `unknown` (`:1195`). Nothing else
  branches on `ci`.
- The Nitro evidence validator takes the MR, notes, discussions, and versions.
  A search of `skills/nitro-review-feedback/` finds no use of a pipeline, so
  the validator runs unchanged without one. [confidence: 0.8 - likely]
- `rules/fullscript/nitro-review.md` has no no-CI case. Its last Fast-delivery
  sentence (`:66-68`) says Fast "still requires native hooks, required CI, and
  this rule's complete exact-head Nitro closure".
- A comment in `classifyRead` (`hosted-probe.ts:128-129`) describes call
  sites: "Only reads that print headers (currently paged GitLab reads) can
  supply a reset time. Other reads use the runner's 15/30/60-minute fallback."

## Behavior

### 1. Policy value `none`

In `workflow-state.ts`:

- `GatePolicy` becomes `"required" | "not-required" | "none" | "unknown"`.
- `DeliveryPolicy.reviewer` becomes `Exclude<GatePolicy, "none">`. `none`
  describes CI only.
- `validatedPolicy` accepts `none` for `ci`. It still refuses it for
  `reviewer`, because the reviewer list is not widened.
- `validatedPolicy` accepts `ci: "none"` only for GitLab with required
  Nitro (`reviewer: "required"`, `reviewerKind: "nitro"`). Without a required
  reviewer the probe has nothing to return, and GitHub retains
  `not-required` for CI that does not gate delivery.

- `policy` records the value through `validatedPolicy`.
- `publication` keeps `unmonitored` unchanged, so `none` with a required
  reviewer needs a `probeCommand` and starts a `waiting` gate. For monitored
  publication, `--ci-policy` and `--reviewer` must match the recorded policy.
- `handoff` already refuses only `unknown`.

**Evidence.** `none` is a statement by the person or policy that resolves
delivery policy. Its `source` names what was observed, for example "no
`.gitlab-ci.yml` at head `<sha>` and no project pipelines", and
`sourceFingerprint` is that source's digest, as for every policy today. The
runner does not verify the statement and never derives it.

### 2. Probe under `none`

In `hosted-probe.ts`:

- `ProbeOptions.ciPolicy` becomes `"required" | "not-required" | "none"`.
- `main()` accepts `none` for `--ci-policy`, and its usage text reads
  `--ci-policy required|not-required|none`.
- The probe refuses `none` outside Fullscript GitLab with Nitro before any
  provider call. The `gitlab()` identity check still refuses `not-required`.

`gitlab()` under `none`, in read order:

| Step | `required` (unchanged) | `none` |
| --- | --- | --- |
| Identity check | as today | as today, `none` accepted |
| First MR read, `assertArtifact` | as today | same |
| Head pipeline | absent or other head: transient `pipeline-missing` | present: plain `Error`, policy contradiction; absent: continue |
| Notes, discussions, versions | as today | same |
| `validate-gitlab-evidence` | as today | same |
| Pipeline graph | walked from the head pipeline | skipped; no pipeline, job, or bridge read |
| Final MR re-read, `assertArtifact` | as today | same |
| Head pipeline on the re-read | differs: transient `pipeline-changed` | present: the same policy contradiction |
| Findings | Nitro notes and threads, failed or canceled CI | Nitro notes and threads only |
| Status | `waiting` without a completion receipt or with running CI | `waiting` without a completion receipt, otherwise `completed` |
| Evidence | `ci` is the pipeline entry list | `ci` is the string `"none"` |

Details:

- **Contradiction.** Under `none`, any non-null `mr.head_pipeline` is a
  contradiction, whatever its head. The error is a plain `Error`, not a
  `ProbeError` with `transient`, so `probeHosted` returns `awaiting-user` with
  empty findings. The message names both facts and the remedy, for example:
  "CI policy is `none` but the MR has a head pipeline; re-resolve policy as
  `required`". The check runs after the first MR read, so a contradiction
  costs one provider read. It runs again on the final re-read, which already
  exists, so a pipeline that appears during the snapshot is also caught.
- **No added read.** The `none` path makes a strict subset of today's reads.
  The pipeline walk is the only part skipped.
- **Head stability.** The final re-read and its `assertArtifact` stay, so a
  head that moved during the snapshot still stops at `awaiting-user`.
- **`required` behavior and read order are unchanged.** A missing or
  mismatched pipeline on the first read is `pipeline-missing`. A missing or
  different pipeline on the final read is `pipeline-changed`.
- **Shape.** One local helper validates the head pipeline on both MR reads.
  The graph walk runs only when the first read returns a pipeline. The empty
  `ci` list gives the `none` result without branching in findings or status.

**Stale comment.** Delete the two-line call-site comment in `classifyRead`.
Keep at most one line that states the reason without naming call sites, for
example: "A reset time exists only when the failed read printed response
headers."

### 3. Runner flow under `none`

Once publication validates the probe argv, the existing gate and `nextStep`
rules apply. Under `none` the probe returns real `completed` or `waiting`
status with findings, as for a project with CI:

- `tick` records the probe result. `completed` with findings puts each finding
  in `hosted.findings` as its own gate from `classifiedReviewGates`. There is
  no `hosted:<status>` gate to work around.
- `triage` takes one decision per finding. `repair` starts one hosted repair
  for the batch. The repaired head gets a fresh local round and
  republication.
- A probe contradiction is an ordinary `awaiting-user` probe result. It opens
  the existing protected `hosted:awaiting-user` gate, and the user decides.

### 4. Docs

Exact locations are found by search at Execute time. Each addition is short.

- `rules/fullscript/nitro-review.md`:
  - One new bullet, the no-CI case. For a project with no CI, hosted closure
    is exact-head Nitro on the latest source head. No-CI is an explicit,
    evidence-backed policy statement (`ci: none`), never inferred from a
    missing pipeline. If the project gains CI, policy returns to `required`.
  - The Fast sentence at `:66-68`: required CI applies where the project has
    CI; a project recorded as no-CI needs native hooks and this rule's
    exact-head Nitro closure.
- `skills/nitro-review-feedback/SKILL.md`: one sentence that the evidence
  validator needs no pipeline, and that for a project recorded as no-CI the
  rule above owns closure.
- `skills/finish/SKILL.md`: in "Publish and Follow Through", one or two
  sentences. A project with no CI is recorded as CI policy `none` with
  evidence, the probe takes `--ci-policy none`, and Finish then monitors only
  exact-head Nitro. Adjust the Fast step 4 and Fast readiness wording only
  where it would otherwise demand a pipeline that cannot exist.
- `skills/herdr-orchestration/references/workflow.md`:
  - "Publish and follow hosted feedback": one sentence on `none`: recorded
    only through `policy` with evidence, never inferred; with required
    Nitro the gate monitors review feedback without a pipeline; a head
    pipeline under `none` stops at `awaiting-user`.
  - The `policy` row: CI status is `required`, `not-required`, `none`, or
    `unknown`; `none` is only for GitLab with required Nitro.
  - The hosted-probe paragraph: `--ci-policy` (`required`, `not-required`, or
    `none`), and both policy flags must match the recorded policy.

`workflow.md` is injected into every managed role's prompt, so additions stay
to the sentences above. Execute runs `writing-skills` on the changed rule and
skill sources before committing.

## File list

| File | Change | Forecast lines |
| --- | --- | --- |
| `.agents/plans/hosted-no-ci.md` | this plan | about 380 |
| `skills/finish/scripts/hosted-probe.ts` | `none` in the type, CLI, identity check, and `gitlab()`; stale comment | 30 to 50 |
| `skills/herdr-orchestration/scripts/workflow-state.ts` | `GatePolicy`, `DeliveryPolicy.reviewer`, `validatedPolicy` | 8 to 15 |
| `tests/unit/hosted-probe.test.ts` | probe tests for `none` | 90 to 150 |
| `tests/unit/workflow.test.ts` | runner test for `none`; fixture gate type | 80 to 130 |
| `tests/unit/skill-rule-eval-contract.test.ts` | contract-text assertions | 10 to 20 |
| `rules/fullscript/nitro-review.md` | no-CI bullet; Fast sentence | 8 to 14 |
| `skills/nitro-review-feedback/SKILL.md` | one sentence | 2 to 5 |
| `skills/finish/SKILL.md` | no-CI sentences | 4 to 10 |
| `skills/herdr-orchestration/references/workflow.md` | three edits | 6 to 12 |

Ten files and roughly 620 to 790 changed lines, inside this repository's
15-file and 1,500-line target. [confidence: 0.7 - likely]

`github-feedback.ts`, `workflow.ts`, `workflow-io.ts`, and `watch.ts` are not
edited. If a hook or test shows that another file must change, Execute makes
the smallest change and reports it as a deviation with the reason.

## Reuse and deviation contract

### Canonical owners reused

- `validatedPolicy` owns policy validation, and the `policy` action owns
  recording. `none` is one more accepted value there. A1b's plan named this
  gap and left the cause to this follow-up.
- `gitlab()` owns the Nitro snapshot and its read order. The `none` path is
  the same function with the pipeline parts skipped.
- `nitro-feedback-gate.ts validate-gitlab-evidence` owns request, identity,
  chronology, and completion. It is called unchanged.
- `assertArtifact` and the final MR re-read own head stability.
- `probeHosted` owns the transient and `awaiting-user` split. A contradiction
  uses the existing plain-`Error` path, as "Manual, skipped, or unknown GitLab
  CI state needs policy disposition" does.
- `classifiedReviewGates`, `triage`, `repair`, and republication own hosted
  findings. They are unchanged.
- `rules/fullscript/nitro-review.md` owns Nitro closure policy; the skills
  point to it.
- Test precedent: the Nitro fake command in "Nitro delegates chronology to
  canonical evidence validator and retrieves all CI graph pages"
  (`hosted-probe.test.ts`), and "a hosted repair head gets a fresh local round
  and republication before finish" with `fixture`, `probeReturning`, and
  `hostedReceipt` (`workflow.test.ts`).

### Justified deviations

- `DeliveryPolicy.reviewer` narrows to `Exclude<GatePolicy, "none">` and
  `validatedPolicy` restricts `ci: "none"` to GitLab with required Nitro.
- Under `none` the evidence field `ci` holds the string `"none"` where
  `required` holds a list. The brief asks for `ci: none` in evidence, and the
  `required` evidence shape must not change.
- The contradiction is checked on both MR reads. The second check reuses the
  existing re-read and adds no provider call.
- Hosted review found that mismatched probe options could skip required CI.
  Publication checks the effective CI and reviewer options before recording
  the probe. It changes no hosted state transitions or provider reads.

## Proof

All tests use the real probe function and real runner transitions, with the
existing fixtures and fake commands.

### Unit, `tests/unit/hosted-probe.test.ts`

Follow the file's naming and its `// charter-contracts: pi-hosted` header.
Reuse or extend the existing Nitro fake command; do not add a second fixture
style.

- **Findings with no pipeline.** `ciPolicy: "none"`, MR with
  `head_pipeline: null`, two note pages from `nitro`, completion receipt
  `true`. Assert `status: "completed"`, `artifactRead: true`, `ready: true`,
  two findings, no `transient`, parsed evidence `ci === "none"`, no call whose
  path contains `/pipelines/`, and exactly two MR endpoint reads.
- **Waiting without a receipt.** Same, with `completion_received: false`:
  `status: "waiting"`, no `transient`.
- **Contradiction on the first read.** `none` with a head pipeline, once at
  the exact head and once at another head. Assert `status: "awaiting-user"`,
  no `transient`, `findings` empty, `artifactRead: true`, evidence naming the
  policy contradiction, and exactly one provider call.
- **Contradiction on the re-read.** The head pipeline appears only on the
  final MR read: `awaiting-user`, no `transient`, `findings` empty.
- **Head moved under `none`.** The final read returns another `sha`:
  `awaiting-user`.
- **`required` unchanged.** The existing Nitro test stays as written and
  passes: a missing pipeline is `waiting` with `pipeline-missing`, a changed
  one is `pipeline-changed`, and the graph pages are read. Do not edit its
  assertions.
- **Identity.** Nitro with `ciPolicy: "not-required"` is refused with no
  provider call. Nitro with `none` and a non-Fullscript host is refused with
  no provider call.
- **GitHub.** `required` and `not-required` remain independent of reviewer
  policy. `none` is refused with or without Genie, before any provider read.
- **CLI.** `--ci-policy none --reviewer none` prints a structured rejection
  before any provider read. An unlisted CI value exits nonzero with the usage
  text naming `required|not-required|none`.

### Unit, `tests/unit/workflow.test.ts`

Widen the `fixture` gate type to include `none` for `ci`. One test, modeled on
the hosted-repair test, with `fixture({ ci: "none", reviewer: "required" })`:

- **`policy`.** The recorded policy holds `ci: "none"`. Separately,
  `validatedPolicy` through the `policy` action refuses `reviewer: "none"`,
  and refuses `ci: "none"` with `reviewer: "not-required"` or with GitHub and
  required Genie, each with "Invalid delivery policy".
- **`publication`.** Without `probeCommand` it is refused ("read-only probe
  argv"), which proves `none` is monitored. With it, `hosted.status` is
  `waiting`. A separate regression rejects both directions of the CI policy
  mismatch, a missing CI flag, and a mismatched reviewer; matching argv is
  accepted for both CI policies.
- **`tick`.** A probe returning `completed` with one finding records it in
  `hosted.findings`. The open gates are that finding only: no
  `hosted:<status>` gate, and the next step is `triage`.
- **`triage` and `repair`.** One `fix` decision on the finding, no waiver.
  The hosted repair completes, the repaired head gets its local round, and
  republication returns the gate to `waiting`. A clean `completed` probe then
  gives next step `finish`.
- **No waiver or continuation.** Assert the state holds no waiver and no
  `currentAuthorization` at the end.

A second short case: a probe returning `awaiting-user` under `none` opens
`hosted:awaiting-user`, as it does under `required`. Skip it if an existing
test already covers this path independently of policy; say so in the report.

### Contract text, `tests/unit/skill-rule-eval-contract.test.ts`

Pin the sentences that must survive, beside the existing hosted assertions:
`workflow.md` names `none` for `--ci-policy` and says it is never inferred;
`rules/fullscript/nitro-review.md` states the no-CI closure and the return to
`required` when the project gains CI.

### Other layers

- **Docs lint and format.** The repository's Markdown lint and format hooks on
  the five changed Markdown files.
- **`writing-skills`.** Validation of the changed rule and the three changed
  skill sources, before committing.
- **Full pre-commit hook suite.** Native hooks on commit: lint, format,
  typecheck, charter and skill validation, and the full unit and integration
  suite. No `--no-verify`. Fix failures and restage.
- **Size.** Execute measures the complete diff against `main` (files and
  changed lines) and reports it.

### End-to-end validation

The goal is proved in two steps, because the live runner cannot record `none`
until this change is merged and synced.

1. **Before merge, real provider read.** This change's own MR is a Fullscript
   GitLab MR in a project with no CI. After Nitro has answered on the
   published head and the workflow's own hosted gate is no longer `waiting`,
   and only when a fresh result line carries neither `providerCooldown` nor
   `providerProbe`, the orchestrator runs the worktree's probe once per
   published head,
   read-only:
   `node skills/finish/scripts/hosted-probe.ts --artifact-url <MR> --head
   <published head> --ci-policy none --reviewer nitro --bot-login nitro
   --policy-evidence "<no-CI evidence>"`.
   Expected: `status` is `completed`, `findings` holds the Nitro notes and
   threads, parsed evidence has `ci: "none"`, and no `transient`. Record the
   output summary in the change request. A 429 stops provider calls under the
   existing rule.
2. **After merge, full runner path.** Under separate merge authority and
   after live `pnpm ax sync`, the next managed workflow in a no-CI Fullscript
   project records `ci: none` through `policy`. Its hosted gate must reach
   `completed` with Nitro findings in `hosted.findings`, with no waiver, no
   `fix` on a `hosted:<status>` gate, and no continuation. This is recorded as
   the follow-up below, not as part of this change request's gates.

Before merge, the runner path is proved by the unit test above, which drives
`policy`, `publication`, `tick`, `triage`, and `repair` through real
transitions.

## Delivery notes

- GitLab `origin`, work profile, Nitro selected. One Ready MR targeting
  `main`, published by the managed Pi/herdr-core workflow through
  `change-request-create`. Verify the actual origin before publication.
- Finish posts `/request_review @nitro` as a new top-level note after initial
  publication and after every source-head push. The diff is far below 50
  files.
- This change's own delivery uses the A1b precedent: recorded policy
  `ci: required`, reviewer required (`nitro`), because the live runner has no
  `none` yet. Its hosted gate therefore waits on `pipeline-missing` and ends
  at `timed-out`, as A1b's did. That is expected and is the last delivery
  that needs it. [Self-delivery closure](#self-delivery-closure) states how
  this MR is closed.
- No merge, deployment, or cleanup without separate user authority. No
  dependency change. No live runtime sync from this branch.
- After merge, under merge authority: fast-forward the clean `main` worktree,
  then run live `pnpm ax sync` and `pnpm ax validate`.

### Self-delivery closure

This MR is the bootstrap delivery: the live runner that delivers it has no
`none`. It is closed with existing actions only. Nothing here adds a
mechanism, and none of it is part of the implementation diff.

1. **The runner's hosted gate is failed evidence.** Under the live runner's
   `ci: required`, every snapshot stops at `pipeline-missing` before the
   Nitro reads, so the gate cannot reach Nitro evidence. It ends at
   `timed-out` with "no pass inferred". It is never recorded, reported, or
   treated as passed. Publication's existing `deadlineMs` input may shorten
   the wait.
2. **Nitro findings come from the worktree's probe.** For each published
   head, the orchestrator runs step 1 of
   [End-to-end validation](#end-to-end-validation): the worktree's probe,
   read-only and out of band, with `--ci-policy none`, under that step's
   cooldown and claim rule. It reads the result for the exact published head.
   This command is never recorded as the workflow's `probeCommand`; that
   command uses `--ci-policy required` to match the recorded policy.
   - The orchestrator triages the actionable findings and writes one fresh
     implementer repair brief from them.
   - The live runner starts a hosted repair only for a `fix` decision, and
     the only hosted gate it holds is the protected `hosted:<status>` gate.
     So the `fix` decision is recorded on that gate, with a reason that names
     the Nitro findings. This is the workaround this plan removes for later
     deliveries. [confidence: 0.8 - likely]
   - The repaired head receives fresh local rounds and is pushed through
     native hooks. Republication is recorded, and Finish posts
     `/request_review @nitro` again.
   - This repeats within the existing three hosted repair batches. Open
     fixes after the third stop at `awaiting-user`.
3. **Only a user waiver disposes the gate.** At the final head, when the
   step 1 probe shows exact-head Nitro `completed` with no actionable
   finding left, the orchestrator triages the `hosted:timed-out` gate as
   `question` and asks the user once for one exact `waiver`: phase `hosted`,
   target the current published head, requested action `finish`, failed gate
   `hosted:timed-out` (the status gate id the runner reports for that head).
   The waiver keeps the gate as failed evidence and grants no merge.
   Without it the workflow stays at `awaiting-user`. This is an acceptance
   limitation of the bootstrap delivery: the runner path with no waiver is
   proved before merge only by the unit test, and live only by step 2 of the
   end-to-end validation.
4. **Closure evidence.** The step 1 probe output summary and the exact-head
   Nitro result (head, status, finding count, and each finding's
   disposition) are recorded in the MR description or an MR note. The waiver
   reason cites that record.

## Follow-up

Not part of this change request.

- **This repository's policy becomes `ci: none`.** After merge and sync,
  workflows in this repository on the work profile record `ci: none` with
  evidence (no `.gitlab-ci.yml` at the head and no project pipelines) and
  reviewer required (`nitro`). This is a policy statement made at each
  workflow's `policy` action, not a code change. The first such workflow is
  step 2 of the end-to-end validation.

## Risks

- **A wrong `none` statement hides real CI.** If a person records `none` for
  a project that has CI, the probe stops at `awaiting-user` as soon as the MR
  shows a head pipeline. It does not stop if the project has CI but this MR
  has no pipeline, for example a pipeline that has not started yet or
  workflow rules that skip the MR. Then failed CI is not collected. The
  mitigation is the evidence requirement and the rule that `none` is never
  inferred. [confidence: 0.7 - likely]
- **A pipeline can appear without a CI file.** Auto DevOps, a compliance
  pipeline, or an external pipeline gives the MR a head pipeline. The probe
  then reports a contradiction. That is correct: the project has CI, and
  policy returns to `required`.
- **A contradiction after publication stops for the user.** `policy` refuses
  once a publication is recorded, so the workflow cannot re-resolve policy by
  itself. The gate is `hosted:awaiting-user` and the user decides. Recovery
  paths are out of scope.
- **The validator may depend on a pipeline field.** A search found none. If
  `validate-gitlab-evidence` does need one, Execute stops and reports it; the
  plan then returns to the orchestrator. [confidence: 0.8 - likely]
- **`none` appears twice on the probe command line.** `--reviewer none` means
  no reviewer and `--ci-policy none` means no CI. The usage text and the docs
  name both.
- **The `ci` evidence field has two shapes.** A list under `required`, a
  string under `none`. Evidence is read by people and by semantic triage, not
  parsed by the runner.
- **Prompt wording.** `workflow.md` is installed into every managed session's
  prompt. Changes go through `writing-skills`, and contract-text tests pin the
  new sentences.
- **This change's own hosted gate still times out.** It is delivered under
  `ci: required` by the settled precedent. The gate stays failed evidence,
  Nitro findings are read with the worktree's probe, and the user is asked
  once for an exact `finish` waiver at the final head. See
  [Self-delivery closure](#self-delivery-closure).

## Out of scope

- Everything under [Non-goals](#non-goals).
- A runner action that re-records policy after publication or re-arms a
  stopped hosted gate.
- Verifying a `none` statement against the provider.
- Merge, deployment, and cleanup.
