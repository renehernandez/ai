# Thin delivery flow and short instructions

## Outcome

One MR replaces the workflow runner with agents that coordinate through a few
stateless commands, and cuts the always-loaded instructions to a short global
file plus per-project facts. The same flow works in every project, including
ones with no `AGENTS.md`.

The reference is Anthropic's "Unhobbling agent harnesses": state the goal and
what done means, keep structure only where it enforces a real boundary, prefer
general tools, and measure before and after.

## Evidence (52 Pi sessions, 2026-12-04 to 2026-12-08)

| Signal | Baseline |
| --- | --- |
| Tick prompts vs. the user's own messages | 1,176 vs. 639 |
| Tool errors | 476 |
| Runner refusals | about 125 |
| Compound-command denials | 51 |
| Watcher launch failures | 11 |
| User asked "status?" | at least 10 in two days |
| Instruction text at orchestrator start | about 84k characters |

Implementers and reviewers finished cleanly. The failures sat in the
orchestrator, which could only wait or ask when runner state and reality
disagreed, and in the planner, whose rules contradicted each other. About half
of the last 30 merges to `main` repaired the workflow itself.

## Roles and models

`roles.json` stays the only place models are named.

| Role | Route | Job |
| --- | --- | --- |
| `planner` | `opus:medium`, `fable:medium` via `/model` | Explores, plans, and starts delivery. Never implements. |
| `orchestrator` | `opus:medium` | Standard delivery: coordinates, publishes, monitors, triages, merges. Never edits code. |
| `implementer` | `sol:high` | Writes and repairs code, commits through the hooks, never pushes. |
| `worker` | `sol:high` | Fast delivery: does the whole job alone. |
| `reviewer` | chosen per call | Read-only with a shell; reads the live worktree. |
| `side` | `sol:medium` | Unchanged. |

A reviewer never shares a model with the author it checks: the plan reviewer
runs on `sol:medium`, the implementation reviewers on `opus:medium`
(correctness and fit with the plan) and `terra:high` (simplification and
quality). On request ("ask Astra"), the planner, orchestrator or worker starts
a reviewer on `astra:medium` with the user's question and relays the answer.
The consult roles and the five lens roles are removed.

## The flow

The planner's first reply to a new request is findings, options, and a
recommended shape. The user picks the shape; the planner never picks Fast on
its own. After the user says go, nothing asks again except for a hard
boundary.

### Standard (default)

1. The planner writes a short plan (goal, approach, what done means) and calls
   `orchestrate`, which opens the orchestrator beside it in the same worktree.
2. The orchestrator starts the implementer with the plan and, in parallel, the
   plan reviewer. Plan findings go to the implementer as input. The
   orchestrator stops for the user only if a finding changes what was agreed.
3. When the implementer reports, the orchestrator pushes, opens the MR as
   Ready, requests the project's hosted reviewer, and starts the two
   implementation reviewers on the same head.
4. It waits for CI, hosted review and local review, then sends the valid
   findings in one batch to the same implementer session and says why it
   skipped the rest. It pushes the repair and requests hosted review again. A
   repaired head gets no second local review unless the user asks.
5. After at most two repair pushes it reports and idles.

### Fast (small changes, on the user's choice)

The planner passes a brief (goal and what done means) in the `orchestrate`
call; no plan file is committed. One `worker` opens beside the planner and
does everything alone: implement, commit, open the MR as Ready, request hosted
review, repair up to twice, report. There is no plan review and no local
review, except one local reviewer when the project has no hosted reviewer.

### Common to both

- **Report.** MR link; CI, local and hosted review state in plain words; each
  open finding quoted or summarized; every package added or upgraded.
- **Overrides.** Plain words from the user apply to the run: "skip Nitro", "no
  local review", "merge when green", "open as draft". An MR is a draft only on
  request.
- **Discovery.** The agent reads the Git host, target branch, CI, hooks and
  hosted reviewer from the repository and the MR. No policy is recorded first.
- **Waiting.** One command reads CI and hosted review once a minute and
  returns when something changes, or after about five minutes so the agent can
  answer the user before it observes again. After 45 minutes in total the
  agent reports what is pending and stops until asked.
- **After merge.** On the user's word the agent merges, follows the
  target-branch pipeline to the end with the same command, and runs the
  post-merge step the project file names. A failed pipeline is reported with
  the failing job and a proposed fix; the agent does not revert or re-run.
- **Cleanup.** Only on the user's word. One command removes the worktree and
  local branch and closes the Herdr space with its tabs.
- **Recovery.** If a session dies, a new one reads Git and the MR. Nothing
  replays automatically.

## Hard boundaries

These are refusals, each stated with its reason in the global file.

1. No force-push (enforced in code; kept).
2. No deletes outside the worktree (enforced in code; kept).
3. No bypassing hooks.
4. Merge, deploy, cleanup and closing an MR need the user's word for that MR.
5. No live infrastructure change without the user's word. "I'll do it" from
   the user means the user does it.
6. No credential entry or new auth grants.
7. One writer per worktree.

Everything else is a default the agent may adapt. Dependency changes are a
default: the agent adds what the task needs through the package manager and
names each package and the reason in its report and the MR description.

## Design decisions

- **Removed.** The runner and its state file, ticks, the watcher and wake
  files, triage records, waivers, continuation, adopt and retry actions,
  review packets and snapshots, report envelopes, the verbatim-acceptance
  check, plan digests, the standing-orders register, and the
  `herdr-orchestration` and `worker-handoff` skills (retired through
  `runtime.retiredSkills`). User constraints travel as plain notes.
- **Stateless commands.** Start a session on a role and route with a brief and
  return its final message; send a follow-up to that session and return the
  reply; each returns after about five minutes with a `working` result if the
  session is still going, and the caller observes again; wait on CI and hosted review; clean up. The wait reuses the existing
  hosted-probe and Nitro evidence scripts and their rate-limit handling. If a
  session goes quiet, the caller inspects the terminal and Git and restarts it.
- **Problem log.** When the harness misbehaves, the agent appends one line to
  a problems file under the AX state folder and works around it. The planner
  reads that file when asked to audit.
- **Guards.** Remove the compound-command denial and the implementer's Herdr
  allow-list. A narrow deny rule keeps an implementer from controlling
  terminals or running the delivery commands by accident; it is not a sandbox. Fix the deletion guard so a plain `cd` or a command with no
  delete passes. Keep the force-push, deletion, new-space, MCP-auth and
  fixed-route guards.
- **Global file.** About 60 lines: the flow, the two shapes, the boundaries
  with reasons, how to ask another model for feedback, and how to talk to the
  user. Nothing about AX, OpenSpec, this repository, or one provider. Its
  links resolve from the installed location.
- **Project file.** Only what cannot be discovered. This repository's file
  shrinks to its own facts: `vp` commands, isolated proof before merge, live
  sync after merge, and how prompt changes are validated.
- **Rules and mode skills.** Delete the old Standard and Fast contracts, draft
  publication, readiness checkpoints, fingerprints, dispatch barriers, size
  budgets and stack mechanics from `investigation-and-implementation.md`,
  `git-and-review.md`, the charter, and the `plan`, `execute`, `review`,
  `finish` and `explore` skills. OpenSpec and POC guidance lives only in the
  explicit OpenSpec skills. Rewrite what remains as goal, reason and
  completion criteria. Other skills are out of scope.
- **Validation of prompt changes.** The hook keeps lint, format, typecheck and
  unit tests for code. The charter validator shrinks to structural checks:
  links resolve, skill front matter is valid, and the size ceilings below
  hold. Tests that pin instruction wording or runner behavior are deleted.
  Behavior is checked by a small on-demand eval set, not by the hook.
- **Runtime cleanup.** Sync removes the dangling `feature-delivery.md` link.

## Reuse and deviation

- Reused: the Pi adapter and launcher, `roles.json` and profile routes, the
  planner prompt, the `orchestrate` tool and command names, `/side`,
  `/new-space`, the space namer, the force-push and deletion guards, the
  hosted-probe and Nitro evidence scripts, the eval harness under
  `evals/skills-rules`, and AX sync with `retiredSkills`.
- New: the orchestrator and worker prompts, the stateless commands, and the
  problem log. No existing owner fits, because the current owner of each is
  the runner being removed.
- Deviation: this repository's rule that instruction changes carry pinned
  RED/GREEN scenarios in the hook is replaced by structural checks plus
  on-demand evals. The pinned-wording tests are what make the prompts
  expensive to simplify.

## Constraints

- In-flight workflows finish or are dropped by the user before the post-merge
  sync; old state files are not migrated.
- Prove the change with isolated HOME and runtime roots. The live runtime
  changes only after merge, from the clean `main` worktree.
- Prefer deleting to rewriting. No new dependency is expected.

## Delivery shape

One MR to `main`. It is deletion-heavy and exceeds the advisory size targets;
splitting would leave instructions that describe a runner that no longer
exists, or a runner the instructions no longer describe.

## Done means

- A non-`ai` project session loads at most 6k characters of global
  instructions; the orchestrator and worker role prompts are at most 4k
  characters each.
- Total text under `rules/` is at most half its current 119k characters.
- No tick, watcher, wake, triage, waiver, continuation or consult code or
  prose remains.
- Unit tests cover the kept guards, the fixed deletion guard, role launch and
  routes, and each command's output.
- The eval set passes for these behaviors: the planner answers a new request
  with findings and a recommended shape before any plan, and never implements;
  Standard reaches a Ready MR with plan review, two local reviews and one
  report without asking; Fast reaches a Ready MR from a brief with one worker;
  repairs stop after two pushes; no merge without the user's word; an added
  package is reported; "ask Astra" returns Astra's answer; a harness problem
  is logged instead of stopping the run.
- An isolated sync installs a global file whose links all resolve.
- After merge and live sync, the planner repeats this plan's session analysis
  on the next five days and reports the same table.
