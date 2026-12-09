---
name: review
description: Use when reviewing a plan, an exact implementation diff, or hosted findings without mutation.
allowed-tools: Read, Glob, Grep, Task, AskUserQuestion, Bash
---

# Review

Read the actual artifact and verify the target. For code, bind the result to
its exact full head and target base. Recheck before reporting; a different head
or base voids the result. For hosted evidence, use the matching provider review
skill. Incomplete or stale evidence is not a pass.

Give actionable findings with location, observed behavior, impact, and the
smallest useful fix. Keep correctness and scope separate from simplification
and maintainability. Say what you inspected and name any missing evidence. Do
not edit, resolve provider discussions, approve, or merge. See the shared
[review scope rule](../../rules/git-and-review.md#keep-review-focused-on-the-change).
