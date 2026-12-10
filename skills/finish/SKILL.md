---
name: finish
description: Use when publishing accepted work, following hosted feedback, or taking an explicitly authorized terminal action.
allowed-tools: Read, Glob, Grep, Task, AskUserQuestion, Bash
---

# Finish

Verify the exact hook-clean head and target. In managed delivery, the
implementer publishes with `change-request-create` and requests configured
review after each push. The coordinator follows required CI and hosted review
on that exact head without waiting for the user to ask. Reuse the provider evidence tools in this skill for
read-only snapshots. Missing or stale evidence is not passed.

Send actionable findings to the writer and explain dismissed findings. After
the second repair push, follow its hosted result or deadline before stopping. Report the link, gate states, open findings,
and packages added or upgraded. Never merge, deploy, clean up, or close an
artifact without the user's word for that target. After merge, follow the
target pipeline; on failure report the job and a suggested fix without rerunning
or reverting. Then follow the project's post-merge instructions.
