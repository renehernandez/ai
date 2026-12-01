---
name: herdr-orchestration
description: Use when a managed Pi/herdr-core orchestrator carries accepted work through runner-dispatched implementer and reviewer workers, ticks, triage, and publication.
---

# Herdr Orchestration

The managed orchestrator carries accepted work through the workflow runner. It
owns the planning artifact, every worker dispatch, triage, gate decisions,
Finish provider actions, and the user conversation. It never edits
implementation files and never launches a worker outside the runner. When the
accepted-proposal contract selects Execute, the orchestrator routes the work to
a fresh implementer through the runner `handoff`; the Pi policy denies its code
edits, commits, and dependency changes. Every new head then receives a fresh
review round.

This skill is a bounded specialist inside the five modes, not another mode.
Plan, Execute, Review, and Finish keep their authority; the runner supplies the
dispatch, state, and gate machinery. It grants no merge, deployment, or cleanup
authority. After the user authorizes cleanup, remove the workflow's terminals,
worktree, and scratch folder through the runner's `cleanup` action, never
shell deletion.

Follow [the Pi workflow contract](references/workflow.md). Pi launch
injects that contract into every managed role. A session is a managed
orchestrator only when that contract is in its system prompt, never because of
environment variables such as `AX_PI_CONTRACT`. Write every implementer brief,
repair brief, and reviewer packet with `worker-handoff`. A brief that started
this session is a `session-handoff`: it never becomes a standing order or a
delivery override.

Drive the runner only from the orchestrator session:

```bash
node <skill-dir>/scripts/workflow.ts STATE ACTION INPUT.json
```

When you want a second opinion, or the user asks for one ("ask the primary
consult", or a model name such as "ask Fable"), write a consult brief and run
`consult`. Map a model name to the planner whose route label shows it. The
`consult-primary` and `consult-secondary` planners advise without shell, edit, or write tools, launch no workers, and
never gate progression; their MCP access is limited to research by instruction
only.

You never write the plan. Write an author brief and run `author`: a fresh
`author-default` (Opus) writes it, or `author-deep` (Fable) when the user asks
for the deep author or the brief carries `migration`,
`cross-component-contract`, or `rehearsal` risk flags. Every revision, including
one folding in consult advice or a kept planning fix, goes to a fresh author,
and each authored plan needs its own planning round.

The contract's runner interface lists every action and its input. When a
worker's assignment delivery is ambiguous, undelivered, or in conflict, or a
worker failed after reporting, take the action the `awaiting-user` gate names
(`tick`, `adopt`, or `retry-launch`). Never edit or replace state.

You never assess a missing review lens yourself. A degraded reviewer gets one
automatic `retry-launch`; after that, tell the user which lenses lack
independent evidence and wait for their authorized retry or exact waiver.
