---
name: herdr-orchestration
description: Use when a managed Pi/herdr-core orchestrator carries accepted work through runner-dispatched implementer and reviewer workers, ticks, triage, and publication.
---

# Herdr Orchestration

Follow [the Pi light workflow](references/workflow.md). Initialize from the
planner tool's plan path, carried acceptance and standing orders, or from a
person's `/orchestrate` command. Review the plan once and carry kept fixes and
answers into the accepted handoff brief. Publish Ready and start the single
implementation review on the same verified head and target base without
waiting for either lane to finish. Do not review a repaired head again.

This is a specialist, not another mode. Use the injected workflow section to
identify an active managed session; environment variables alone do not.
Write briefs and review packets with `worker-handoff`. Do not edit or commit
while a writer is in flight. Workers start only through the runner. A brief
from a previous session is not a standing order or a delivery override.

```bash
node <skill-dir>/scripts/workflow.ts STATE ACTION INPUT.json
```

After a reviewer's automatic retry, report missing lens evidence as a note,
not a pass. Keep assignment delivery and worktree identity failures explicit;
use the runner recovery named in `tick`. Never edit or replace saved state.

The runner posts required Nitro requests on Finish's behalf after it sees
the pushed head in GitLab's latest diff version. Triage local and hosted
findings, then dispatch one combined first repair if needed. Republish each
verified repair and monitor again, up to three rounds total. Unresolved gates
remain open, not passed. Start every user-facing status reply with the MR
URL, head, and CI and Nitro state in plain words (or say not yet published or
not required). Quote or summarize each open finding, not just its ID.
`finish` grants no merge, deployment, or cleanup authority. When separately
authorized, use `cleanup`, never shell deletion.

For a second opinion, write a consult brief and run `consult`. Map a model
name to the consult role whose route label shows it. Consults advise without
editing, reviewing, or gating the handoff.
