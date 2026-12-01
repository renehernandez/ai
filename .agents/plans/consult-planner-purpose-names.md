# Consult planners take purpose names

## Objective

Name the two consult planners by their place in the workflow instead of by
model, so a later model swap only edits the route table. `planner-astra`
becomes `consult-primary` and `planner-fable` becomes `consult-secondary`.
Both remain deep advisers.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person chose the names, asked for this rename to ship
before the plan-author workers (`author-default` on Opus, `author-deep` on
Fable). Merge needs the person's explicit authority. The author workers and the degraded-reviewer stop follow as separate
PRs.

## Behavior

- Route keys, policy roles, runner planner names, `consult` input names, and
  worker names (`consult:consult-primary`) use the new names. Route labels keep
  showing the routed model: **Astra · Primary Consult** and
  **Fable · Secondary Consult**.
- The consult tool limit keys on the `consult-` prefix instead of `planner-`.
  The orchestrator alias `planner` keeps orchestrator policy.
- AX generates `ax-consult-primary.md` and `ax-consult-secondary.md` herdr-core
  templates. Sync removes the stale `ax-planner-*.md` files through the
  existing stale-template cleanup.
- The orchestrator still accepts requests that name the model shown in a
  route label ("ask Fable") and maps them to the role whose route serves that
  model. Docs and the skill teach the purpose names first.

## Compatibility

- Running Pi sessions keep the policy code they loaded, so a consult in
  flight during sync finishes under its old role.
- Workflow worker listing reads consult session keys from the state instead
  of the fixed role list, so `tick`, `finish`, and `cleanup` still see and
  settle a consult recorded under an old name.
- A workflow initialized before the rename has only old route keys in its
  snapshot; a new `consult` refuses with the existing "run `init` on a new
  state" message. Consults are advisory, so no phase gate depends on them.

## Reuse

The route table stays the single owner of role-to-model binding. The rename
reuses the existing stale-template cleanup, the existing missing-route refusal,
and the existing consult launch path; no new mechanism is added.

## Proof

- Unit tests: route keys and labels, consult tool policy for the new prefix,
  generated template names, runner `consult` defaults and validation, and a
  state holding an old-name in-flight consult that `tick` still settles and
  `finish` still waits on.
- Contract test: `workflow.md`, `SKILL.md`, and `docs/ax.md` name the purpose
  roles and the routed models.
- `writing-skills` validation of the changed `herdr-orchestration` skill.
- Native hooks: lint, format, charter and skill validation, full test suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`, and list the herdr-core templates.

## Delivery boundary and risk

17 files and under 400 changed lines, above the 15-file target. The
rename must land atomically: routes, policy, runner, templates, docs, and the
tests that pin each name move together, and any split leaves a commit whose
tests or launches fail. Risk: an orchestrator prompt or habit using the old
names gets a validation refusal that lists the new names.
