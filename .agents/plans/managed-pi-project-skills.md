# Managed Pi sessions follow saved project trust

## Objective

Every managed Pi session (orchestrator, planners, implementer, reviewers)
loads the user's skills, both `AGENTS.md` files, and, in a project the person
trusts, the project's skills and other trust-gated resources. Today the
launcher always passes `--no-approve`, which overrides the person's saved
`/trust` decisions; in this repository that hides the four `openspec-*`
adapters from managed sessions.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person authorized merge after Review and repairs.

User decisions (this session):

- Managed sessions load all repository and user skills and `AGENTS.md`.
- The person runs agents only in projects they trust; Pi's saved trust list
  is the pre-approved folder list.
- Every managed role follows the same trust decision.

## Behavior

- `projectTrusted(cwd)` reads Pi's `trust.json` (under `PI_CODING_AGENT_DIR`,
  else `~/.pi/agent`) and returns the closest saved decision for the
  canonical working directory, as Pi does. No decision, a missing file, or an
  unreadable file means untrusted.
- `launchArguments` passes `--approve` for a trusted project and
  `--no-approve` otherwise, so Pi never shows its trust prompt, which a worker
  could not answer before the 60-second handshake deadline.
- `--no-extensions` stays: Pi drops project and package extensions even in a
  trusted project, so enforcement keeps owning tool and write policy.
- A trusted project loads its skills, settings, prompt templates, and
  `SYSTEM.md`/`APPEND_SYSTEM.md`, and Pi installs packages its settings list.

## Reuse and deviation

- `hooks/pi/launch.ts` stays the only owner of managed Pi arguments.
- Pi's `trust.json` and `/trust` stay the only trust list; AX adds no config.
- Deviation: the launcher reimplements Pi 1.7.0's nearest-decision lookup
  (`trust-manager.js`) because Pi exports no CLI for it and leaving the
  decision to Pi would prompt.

## Acceptance and proof

First visible proof: Pi 1.7.0's `DefaultResourceLoader` with `noExtensions`
and the launcher's decision loads the `openspec-*` adapters in this trusted
worktree, loads a trusted fixture's skill and `APPEND_SYSTEM.md` but not its
`.pi/extensions` file, and loads none of them under a closer `false` entry.

- Unit test: closest decision wins, symlinked paths resolve, missing or
  malformed files are untrusted, and every role type gets `--approve` or
  `--no-approve` with `--no-extensions`.
- Docs: `docs/ax.md` states how managed sessions follow saved trust.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`.

Unverified until the person's next use: a new Herdr space's startup screen
listing the `openspec-*` skills without the untrusted-project notice.

## Delivery boundary and risk

Five files, under 250 changed lines.

Risks: a trusted project's settings can make Pi install packages (npm
lifecycle scripts run as the person) and its system-prompt files change the
session's prompt; that is the trust the person granted. In a trusted project
the MCP adapter asks before starting an unapproved project `.mcp.json` server;
approvals are per repository, so the person answers in the orchestrator, and a
worker that meets the question fails its launch at the 60-second deadline.
A first launch that installs a trusted project's packages may also approach
that deadline. Worktrees outside a trusted folder stay untrusted until the
person trusts them. Rollback: revert through a normal PR and sync.
