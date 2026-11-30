# Managed Pi sessions load project skills

## Objective

Every managed Pi session (orchestrator, planners, implementer, reviewers)
loads the user's skills, the project's skills, and both `AGENTS.md` files.
Today the launcher's `--no-approve` keeps the project untrusted, and Pi skips
project `.agents/skills` and `.pi/skills` for untrusted projects. In this
repository that hides the four `openspec-*` adapters from managed sessions.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person authorized merge after Review and repairs.

User decisions (this session):

- The orchestrator loads all repository and user skills and `AGENTS.md`.
- Every managed role gets the same project skills.
- Project trust stays off; Pi's untrusted-project notice may remain.

## Behavior

- `projectSkillPaths(cwd)` returns, in Pi's discovery order, the working
  directory's `.pi/skills` and every `.agents/skills` from the working
  directory up to the Git root (the filesystem root outside Git). It skips
  `~/.agents/skills`, which Pi already loads as user skills, and missing
  folders.
- `launchArguments` adds `--skill <dir>` for each path, unless the caller
  passed `--no-skills`. `--no-approve` and `--no-extensions` stay, so project
  extensions, settings, MCP servers, prompt templates, and system-prompt
  files still never load.
- Pi loads user skills before `--skill` paths and keeps the first skill of a
  name, so a user skill wins a name collision. A trusted Pi session would
  prefer the project skill; managed sessions do not.
- `AGENTS.md` files already load without trust; no change.

## Reuse and deviation

- `hooks/pi/launch.ts` stays the only owner of managed Pi arguments.
- The walk mirrors Pi 1.7.0's `collectAncestorAgentsSkillDirs` and project
  `.pi/skills` lookup, so managed sessions see what a trusted session would.
- Deviation: the launcher reimplements that walk instead of calling Pi,
  because Pi exports no discovery helper and only loads project skills after
  trust, which managed sessions must not grant.

## Acceptance and proof

First visible proof: Pi 1.7.0's `DefaultResourceLoader`, with project trust
declined and the launcher's paths as `additionalSkillPaths`, loads the four
`openspec-*` adapters in this worktree without collision diagnostics.

- Unit test: nested project folders, the Git-root stop, a `.pi/skills` above
  the working directory being ignored, the user-folder skip outside Git,
  every role type receiving the paths, and `--no-skills` dropping them.
- Docs: `docs/ax.md` states what untrusted managed sessions load.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`.

Unverified until the person's next use: a new Herdr space's startup screen
listing the `openspec-*` skills.

## Delivery boundary and risk

Four files, under 200 changed lines.

Risk: a hostile repository's skill text now reaches managed sessions. Skills
are instructions like `AGENTS.md`, which already loads; enforcement still owns
tool and write policy. Rollback: revert through a normal PR and sync.
