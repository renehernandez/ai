# Documentation

Follow the [communication rule](communication.md). Give every durable document a reader outcome; keep execution diaries task-local. Explain what to do, why, and how
to tell it worked. Verify commands, links, configuration keys, and behavior
against source. Link to canonical config rather than mirroring transient CI or
implementation details. Use `doc-smith` for substantial engineering prose and
`review` for planning contracts. Run reader tests only when comprehension is an
acceptance criterion or a material risk. Use Markdown Mermaid diagrams when
they make a relationship or sequence easier to understand.

Before a machine-readable YAML or JSON contract, include a concise
`## Readable Summary` with status, scope, evidence, blockers, and the next action.
Config examples and scalar command output do not need that summary.

Put only primary atomic plans under `.agents/plans`. Name the goal, shared
approach, material constraints, reusable precedent, and earliest observable
proof. Keep private evidence and transient decisions with the task. Use an
explicitly invoked OpenSpec adapter for OpenSpec work; it owns the artifact,
rehearsal, and archival instructions.
