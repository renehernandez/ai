---
name: herdr-orchestration
description: Use when a managed Pi/herdr-core orchestrator carries accepted work through runner-dispatched implementer and reviewer workers, ticks, triage, and publication.
---

# Herdr Orchestration

Follow [the Pi light workflow](references/workflow.md). Start from the plan
path supplied by the user in `/orchestrate`. Initialize the runner with that
`planPath`, review it once, and carry kept fixes and any answers into the
accepted handoff brief. Review the implementation once, run one targeted
repair if needed, and publish Ready. Do not review a repaired head again.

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

Request required hosted review after every source-head push. If the single
hosted repair changes the head, republish through `publication` to monitor it.
Treat settled hosted failures as notes, not passes. `finish` grants no merge,
deployment, or cleanup authority. When the user authorizes cleanup, use
`cleanup`, never shell deletion.

For a second opinion, write a consult brief and run `consult`. Map a model
name to the consult role whose route label shows it. Consults advise without
editing, reviewing, or gating the handoff.
