---
name: finish
description: Use when publishing accepted work, following hosted feedback, or taking an explicitly authorized terminal action.
allowed-tools: Read, Glob, Grep, Task, AskUserQuestion, Bash
---

# Finish

Verify the exact hook-clean head and target. Use `change-request-create` to
resolve provider policy and create or update the artifact. Request the
configured reviewer after each source push and follow required CI and hosted
review on that exact head. Reuse the provider evidence tools in this skill for
read-only snapshots. Missing or stale evidence is not passed.

Send actionable findings to the writer, explain dismissed findings, and stop
after at most two repair pushes. Report the link, gate states, open findings,
and packages added or upgraded. Never merge, deploy, clean up, or close an
artifact without the user's word for that target. After merge, follow the
target pipeline; on failure report the job and a suggested fix without rerunning
or reverting. Then follow the project's post-merge instructions.
