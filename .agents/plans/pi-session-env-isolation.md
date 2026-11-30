# Keep Pi session variables out of herdr-core and managed workers

## Objective

A Pi session is managed only when the managed launcher starts it. Session
variables from one Pi process must never be captured by the long-lived
herdr-core holder or passed through to managed workers, and an agent must not
infer managed status from its environment.

## Evidence

- The live default holder (started Nov 22) was started by an `hc` call from
  inside a Paseo-era Pi orchestrator session. Its environment carries that
  session's `AX_PI_CONTRACT` (orchestrator role, stale nonce),
  `AX_PI_WORKFLOW_FILE` (deleted Paseo path), `PASEO_*`, `PI_SESSION_FILE`,
  `PI_SESSION_ID`, `PI_PROVIDER`, `PI_MODEL`, `PI_REASONING_LEVEL`,
  `PI_CODING_AGENT`, and `AI_AGENT`.
- A probe run with `env AXPROBE=caller hc run …` printed `probe=unset`,
  `PASEO_HOME` set, and `AX_PI_CONTRACT` set. This shows that `hc run`
  terminals take the holder's environment, not the caller's. Stale variables
  therefore enter only through whichever `hc` call starts the holder, and they
  then persist into every terminal.
- A plain `pi` started in such a terminal looked like a managed orchestrator.
  `requireOrchestratorCaller` (`workflow.ts`) accepted the inherited contract,
  and the agent treated that contract as proof of a managed session. The
  enforcement extension never loaded, so there was no workflow-file check and
  no wake delivery.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`, published Ready under the managed Pi/herdr-core
workflow. The personal profile requires no hosted CI or hosted reviewer.
Merge needs separate user authority.

User decisions (this session):

- Close both leak points: runner `hc` calls and the launcher's worker
  environment.
- Keep `requireOrchestratorCaller` as is. Do not add nonce attestation.
- Add one agent-side rule to `herdr-orchestration`: a session is a managed
  orchestrator only when the workflow contract is in its system prompt, never
  because of environment variables.

Out of scope: restarting the live holder (a manual user step after merge);
herdr-core's own environment handling; Paseo artifacts other than these
variables.

## Behavior

- One canonical list of session-scoped variables: the prefixes `AX_PI_`,
  `PASEO_`, and `PI_SESSION_`, and the exact names `PI_PROVIDER`, `PI_MODEL`,
  `PI_REASONING_LEVEL`, `PI_CODING_AGENT`, and `AI_AGENT`. A single pure
  function returns a copy of an environment without them. `HC_*`, `HOME`,
  `XDG_STATE_HOME`, `PATH`, credentials, and every other variable pass through
  unchanged.
- Every `hc` invocation the runner makes uses the filtered environment. That
  covers the `herdr` transport, including its explicit `env` overlay, plus the
  watcher's `hc` calls and its `hc events` stream. A holder started by the
  runner therefore captures no session variables. The runner's own
  `requireOrchestratorCaller` still reads the unfiltered caller environment.
- `launchEnvironment` applies the same filter before its existing billing
  removal. `prepare` then sets the fresh `AX_PI_CONTRACT` and
  `AX_PI_WORKFLOW_FILE`. A worker therefore never sees stale `PASEO_*` or
  `PI_SESSION_*` values, even from a dirty holder.
- `skills/herdr-orchestration/SKILL.md` states the agent-side rule in one
  sentence.

## Reuse and deviation

- The runner skill owns the list and the function, in its scripts folder.
  `hooks/pi/launch.ts` imports it, following the existing hooks-to-skill
  dependency (`launch.ts` already resolves the skill's `workflow.md`). This
  keeps the portable skill self-contained. The implementer picks the smallest
  owning module; a new file is justified only if importing an existing runner
  module would pull runner state into the launcher.
- `launchEnvironment`'s `alternateBillingEnvironment` removal is the
  precedent for name-based filtering and stays as it is.
- No new hook, config, or runtime mechanism.

## Acceptance and proof

First visible proof: a unit test drives the `herdr` transport with a fake
`execFile` (or an equivalent seam). The caller environment contains
`AX_PI_CONTRACT`, `PASEO_HOME`, and `PI_SESSION_FILE`, and the `hc` call
receives none of them while keeping `HC_TERMINAL_ID` and `HOME`.

- Unit tests:
  - the filter removes every listed prefix and name and keeps everything else
  - `launchEnvironment` output has no stale `PASEO_*` or `PI_SESSION_*` and
    still removes billing variables
  - `prepare` still sets the fresh contract and workflow file
  - the watcher's `hc` invocations use the filtered environment
- Contract text: `SKILL.md` contains the managed-status rule, pinned by the
  owning eval or contract test.
- Native hooks (biome, `charter:validate`, `skills:validate`, full
  `pnpm test`), plus `writing-skills` for the `SKILL.md` change.
- After authorized merge: fast-forward the clean `main` worktree, then run
  live `pnpm ax sync` and `pnpm ax validate`. The user then restarts the
  herdr-core holder from a clean login shell.

## Delivery boundary and risk

About 6 to 8 files and under 300 changed lines. Above 15 files or 1,500 lines,
return to Plan.

Risks:

- Filtering a variable a managed worker needs. Mitigation: the list is
  explicit, and tests assert that `HC_*`, `HOME`, `XDG_STATE_HOME`, and
  `PATH` pass through.
- `hc` relying on a removed variable. Mitigation: no `hc` flag or behavior
  reads `AX_PI_*`, `PASEO_*`, or `PI_*`, and the runner passes `--parent`
  explicitly.

Rollback: revert through a normal PR and rerun sync from `main`.
