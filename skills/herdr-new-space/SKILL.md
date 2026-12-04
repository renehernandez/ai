---
name: herdr-new-space
description: Use when the user asks for a new Herdr space, a fresh worktree space, or the cmd-k cmd-s New space flow for a project, especially from the Herdr mobile app.
---

# Herdr New Space

The user creates the space; you only list projects and point at the command.
A new space is a fresh worktree on a random adjective-animal branch, cut from
the freshly fetched `origin` default branch, opened as a Herdr space that
starts the managed Pi orchestrator. This is what `cmd-k cmd-s` does on the
desktop.

## Steps

1. When the user names no project, or one that may be ambiguous, run
   `node <skill-dir>/scripts/new-space.ts --list` and show the projects (one
   name and path per line).
2. Tell the user to type `/new-space <project>` in a managed Pi orchestrator
   session, on the Mac or over the Herdr mobile app. `/new-space` alone lists
   the projects. Where that command does not exist, such as plain Pi, Claude
   Code, or Codex, give the user the exact `node <script> <project>` command,
   with the script's full path, to run themselves.
3. Never run the script with a project yourself. Only the user creates
   worktrees and spaces. The managed policy denies the creating form to agent
   shell calls; do not look for another route.

## Authority and limits

- This skill grants no lifecycle authority and never edits the current
  worktree. The new space starts its own orchestrator.
- It needs the desktop Herdr app running on the Mac, and it works on the local
  machine only.
- An "outcome unknown" result or exit 3 means the user should inspect with the
  commands the message names, not retry.
