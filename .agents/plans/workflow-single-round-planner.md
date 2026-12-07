# Light Pi/herdr-core workflow: planner session, one review round, fewer gates

## Outcome

One MR makes the managed Pi workflow fast and lets the user step in at any
time. Only real invariants block; everything else is a note.

- A new space starts a permissive **planner** (`plan`). It does discovery,
  writes the plan, and may ship a small change itself.
- `/orchestrate` opens the **orchestrator** in a new tab with the plan path.
- The runner's `light` mode runs one review round per phase, one repair, and
  no local re-review. Hosted CI and Nitro close the work where policy
  requires them.
- The orchestrator loses its edit, git, dependency, `hc`, and
  compound-command denials. The user's word wins.
- Plan authors and the round bound are deleted.

Evidence: 48 Pi sessions (2026-12-01 to 2026-12-07) ran about 30 workflows
with 1,879 ticks, 328 five-reviewer rounds, 243 repairs, 106 continuations,
103 `retry-launch` calls, and 53 waivers. The median MR took 5 to 12 hours.
The top denial was shell discipline (77). The orchestrator refused the user's
direct instructions, and waited on hosted gates for CI that did not exist.

## In scope

The seven design items below, their tests, and their documentation.

## Design

### 1. Roles

`hooks/pi/routes/roles.json` is the source; documentation links to it and
does not restate models.

| Role | Routes |
| --- | --- |
| `plan` | `opus:medium` (default), `fable:medium` |
| `orchestrator` | `sonnet:high` |
| `implementer` | `sol:high` |
| `review-correctness` | `opus:medium` |
| `review-quality` | `sol:medium` |
| `review-architecture` | `sol:medium` |
| `review-simplification` | `terra:high` |
| `review-contract` | `sonnet:high` |
| `consult-primary` | `astra:medium` |
| `consult-secondary` | `fable:medium` |
| `side` | unchanged |

Removed: `author-default`, `author-deep`, the `planner` alias, and the stale
`review-astra` policy role. `policy.ts` `roles` and the table stay equal.
`validateRoutes` allows several routes for `plan` only.

### 2. Planner

- Managed: the launcher starts `plan` on its first route. The contract
  carries both routes, so `/model` may switch between exactly those two;
  any other model or thinking level fails closed as today.
- Permissive: the write tool list, with no orchestrator denials and no
  `hc`/`herdr-app` allow-list. Kept: force-push policy, deletion policy, MCP
  configuration and agent-creation denials.
- It gets a short `ax-plan` prompt section, patched like `ax-side`, and does
  not receive `workflow.md`. The section says: do discovery, write the plan
  at `.agents/plans/<slug>.md`, ship a small Fast-style MR directly when
  asked, and tell the user to type `/orchestrate` for orchestrated delivery.
- Entry points start `plan` instead of the orchestrator: the two managed
  leaves in `ax.config.json`, the argv constant in
  `herdr-app/mods/projects-edit/edit.js` (used by `new-space.ts`), and the
  generated templates (`ax-plan` per route, no `ax-orchestrator`).
- `/side`, `/new-space`, the copy-message package, and the automatic space
  rename apply to `plan`. Only the orchestrator receives ticks.

### 3. `/orchestrate`

A slash command registered for `plan`, built on `/side`: the same
`herdr-app do tab.new` call and the same first-prompt path through the
launcher (base64 in argv, sent once after the handshake), which the launcher
now also accepts for `orchestrator`.

- Input: a plan path, then optional text with the user's standing orders.
- Effect: opens `orchestrator` in a new tab of the same space and cwd. The
  first prompt holds the plan path and that text. Nothing more.
- Residual, documented and not engineered: anyone who can type in a
  terminal can start an orchestrator.

### 4. Orchestrator policy

- Deleted: the orchestrator write denial, the git-mutation and dependency
  denials, the `hc`/`herdr-app` allow-list for the orchestrator, and the
  compound-command deny for every role, with its helpers.
  `rules/command-and-tools.md` stays as guidance.
- Kept for every role: force-push policy, deletion policy, fixed model
  (`runtimeDenial`), MCP configuration and authentication denial,
  agent-creation denial, and the agent new-space denial.
- The implementer keeps the `hc`/`herdr-app` allow-list. A person's `!`
  command skips it in every role.
- The orchestrator prompt gains one rule: do not edit or commit while an
  implementer or repair is in flight; otherwise the user's explicit word
  wins. Runner actions still require the `orchestrator` role.

### 5. Runner `light` mode

New states carry the marker `light-v1`. A `planner-v2` or older state stays
readable through `status`; `tick` and every dispatch refuse it. `cleanup` is
unchanged for those states. No new action is added.

Flow:

1. `init` takes `planPath`, a Markdown file inside `.agents/plans/` of
   `cwd`. There is no author step. Handoff verifies the digest of that file
   against the planning review's `planSha`.
2. Planning: one round of five reviewers on that file, then triage. Kept
   fixes go to the implementer through the handoff brief. A `question`
   still stops for the user's answer in conversation. The orchestrator carries
   the answer in the handoff brief and proceeds through `handoff`; there is no
   additional runner action.
3. Implementation: one round on the worktree head, triage, one repair. The
   repaired head is not reviewed again. The next step is `publication`.
4. Hosted: the required gate is probed as today. Findings get triage and
   one repair. Push a changed repair head through native hooks, request Nitro
   on every push when required, and use `publication` to re-arm the probe.
   There is no local review round after the hosted repair. Required CI or
   Nitro failure on the final head is a note; `finish` records the observed head.

Implementation: the `planner-v2` branches are deleted, so the remaining
pre-orchestration branches in `workflow-state.ts` become the light path
(`verdict()`, the publication and finish head choices, the no-author
`phaseStep` path). Two `phaseStep` steps change: kept planning fixes lead
to `handoff`, and a completed implementation repair leads to `publication`.
One helper tests the marker where a gate becomes a note.

Notes instead of gates. `status` and each tick line carry a `notes` list;
none of these stops the workflow or refuses an action:

- a degraded or missing reviewer, after its one automatic retry; the note
  names the lenses without evidence, and triage proceeds;
- a hosted deadline, timeout, failure, or input status; `finish` records it;
- a repair that reports no new head;
- a project with no CI and no reviewer has no hosted gate at all;
- `triage` may dismiss a hosted status gate or a blocked lens;
- `cleanup` and `continuation` may proceed with read-only work in flight
  and name it. Keep their existing live/unresolved writer checks and the
  provider-claim protection.

Invariants that still block:

- one writer per workflow, with the implementer baseline snapshot;
- `AX_REPORT` branch and head verified through `git rev-parse`;
- a review round bound to the worktree head;
- publication bound to the worktree head, which the runner reads; an
  external commit before review is reviewed normally; after review, only
  the reviewed head or the verified repair head can be published;
- Ready publication with the exact target-base SHA;
- the hosted 429 cooldown and the live probe claim;
- `finish` never merges; `cleanup` never forces.

### 6. Deletions

- `dispatchAuthor`, `authoredPlan`, `parsePlan`, the `AX_PLAN` envelope, the
  `author` action, `authorRoles`, `riskFlags`, `authored`, and the author
  gates;
- the round bound: `roundAdmission`, `requireRoundAdmission`,
  `boundRemedies`, `gates.bound`, `defaultReviewRounds`, `roundLimit`, the
  `severity` and `scope` fix fields, and the hosted cap of three;
- prior-round archiving, `implementationCycle`, and `Round.cycle`;
- fallback assessments, `gates.degradedReview`, and the
  `<role>:review-evidence` gate;
- every `planner-v2` branch;
- in `policy.ts`: `authorTools`, `authorWriteDenial`, the author roles,
  `review-astra`, the `planner` alias, and the helpers item 4 leaves unused.

`continuation` and `retry-handoff` stay, adjusted only where deleted fields
require it.

### 7. Documentation and rules

- `skills/herdr-orchestration/references/workflow.md` is rewritten for light
  mode. The sentence that publication "needs a clean verdict for the
  published head" becomes the one-round contract.
- `skills/herdr-orchestration/SKILL.md`, `skills/herdr-new-space/SKILL.md`,
  `docs/ax.md`, and `hooks/README.md` follow, with role and model facts
  linked to `roles.json`.
- Repo `AGENTS.md`, `instructions/AGENTS.md`, and the "AI repository
  delivery" section of `rules/git-and-review.md`: this repository ships one
  final MR fast, and its size numbers are advisory. The managed-workflow
  wording there follows the one-round contract.

## Acceptance

1. The route table matches item 1 in both profiles, `validateRoutes` passes,
   and the launcher refuses the removed roles.
2. A new space, the managed leaves, and the templates start `plan` on
   `opus:medium`. `/model` accepts the `fable:medium` route and back, and
   any other model fails closed.
3. A `plan` agent call may edit, commit, and run `hc run`.
4. `plan` and `orchestrator` are still refused a force-push and an
   out-of-cwd deletion.
5. An orchestrator agent call may edit inside the worktree, `git commit`,
   run `a && b | c`, and run `hc send`, with no user present.
6. A user `!` `hc send` runs in the implementer role; an implementer agent
   `hc send` is refused.
7. `/orchestrate <plan>` opens one orchestrator tab in the same space and
   cwd whose first prompt holds the plan path and the user's text.
8. A light workflow goes `init` with `planPath`, one planning round,
   handoff, one implementation round, one repair, publication, and
   `finish`, with one degraded reviewer, no CI, and no hosted reviewer. It
   uses no `continuation` and no `waiver`. The degraded lens appears in
   `notes`. The runner names no second round on the repaired head.
9. A `planner-v2` state answers `status` and refuses `tick` and every
   dispatch, naming the new marker.
10. The item 5 invariants hold: a report whose branch or head differs from
    the worktree fails; a publication head that differs from the worktree
    head, or without a target-base SHA, is refused; a live probe claim or
    cooldown still stops host calls and `cleanup`; `finish` does not merge.
11. No code, test, or current document refers to the items deleted in
    item 6.
12. The documents in item 7 are updated, and `ax sync` and `ax validate`
    pass in an isolated HOME.

## Proof

- **Unit tests, policy and adapter:** `pi-enforcement.test.ts`,
  `pi-routes.test.ts`, `pi-side.test.ts`, `herdr-new-space.test.ts`,
  `herdr-templates.test.ts`, `json-config-sync.test.ts`, and
  `herdr-projects-edit.test.ts` cover criteria 1 to 7. Tests that pin the
  removed denials and roles are rewritten or deleted.
- **Unit tests, runner:** `workflow.test.ts` covers criteria 8 to 10. Tests
  for authors, the bound, archiving, and `planner-v2` paths are deleted.
- **Runner dry-run:** one test drives the runner's `main` with the test
  transport from `init` to `finish` for criterion 8.
- **Contract-text tests:** `skill-rule-eval-contract.test.ts`,
  `agent-workflow-lifecycle.test.ts`, and `agent-instructions.test.ts`
  change with the sentences they pin (criteria 11 and 12).
- **Isolated-HOME `ax sync` and `ax validate`** with an isolated runtime
  root. The live runtime is not refreshed before merge.
- **`writing-skills`** on the changed skills, rules, and instructions.
- **Native hooks** on every commit, including the charter gate and the full
  suite.

Not proven before merge: a live `/orchestrate` and `/model` switch in Herdr.
The user tries them after the post-merge sync.

## Reuse and deviation

| Owner | Use |
| --- | --- |
| `hooks/pi/routes/roles.json` | The roster. Profile family maps are unchanged. |
| `hooks/pi/policy.ts` | Role list, tool lists, `shellDenial`, `toolDenial`, `runtimeDenial` (extended to the contract's routes). Mostly deletions. |
| `hooks/pi/enforcement.ts` | Section patching (`ax-side` precedent), command registration, first-prompt delivery, space naming. |
| `hooks/pi/side.ts` | `openSide` tab mechanism, shared with `/orchestrate`. |
| `hooks/pi/launch.ts` | Route validation and selection, the first-prompt flag, copy-message roles. |
| `hooks/pi/new-space.ts`, `scripts/ax/herdr-templates.ts`, `ax.config.json`, `edit.js` | Entry points, repointed to `plan`. |
| `skills/herdr-orchestration/scripts/workflow-state.ts` | The pre-orchestration branches become the light path. |
| `skills/herdr-orchestration/scripts/workflow.ts` | Verified launch, `AX_REPORT`, delivery evidence, `adopt`, `retry-launch`, hosted probe, and the worktree reader, reused at publication. |

New: the `/orchestrate` command, the `ax-plan` section, and the `notes`
list. Deviations from these owners: none.

## Risks

- **In-flight workflows become status-only** after the post-merge sync. The
  user lets them finish first, or finishes their MR by hand.
- **An unrestricted orchestrator can write while a worker is in flight.**
  Only the prompt rule mitigates it. The user accepts this. The worker's
  reported head must still equal the worktree.
- **Repaired heads get no local review.** The runner re-arms required hosted
  probes after a hosted-repaired head is republished.
- **Pinned sentences.** Contract-text tests change in the same commits.

## Left out

No replacement is added for any of these:

- authenticated acceptance records; fail-closed label checks;
- cross-workflow worktree ownership or a live-owner check in `/orchestrate`;
- `/unlock` and `/lock`; a runner `override` action; head adoption;
- repair-scope diff-stat or name-status guards;
- a new hosted-settlement transition;
- structured `planResolution` validation;
- a plan-digest handshake between `/orchestrate` and `init`;
- tick-locked turns; a planner read-only state after `/orchestrate`;
- a reviewer floor; `answers` on `order`;
- deleting `continuation` and `retry-handoff`, which waits for real data;
- migrating `planner-v2` states;
- changes to lenses, the hosted probe, Nitro policy, the watcher, the
  general size rule, or the charter.

## Delivery shape

One final MR targeting `main`, under standing order `single-mr-ai-speed`;
size caps do not apply and the work is not split. Every commit passes native
hooks. The diff is mostly deletions in the two runner scripts, `policy.ts`,
and `tests/unit/workflow.test.ts`. Merge needs the user's separate
authority; after merge, the main worktree runs `pnpm ax sync` and
`pnpm ax validate`.
