# Plan-author workers write the plan

## Objective

Move plan authoring out of the orchestrator. A fresh author worker writes
every plan and every revision. The orchestrator keeps the user conversation,
briefs, dispatch, triage, gate decisions, and Finish. `author-default` runs on
Opus. `author-deep` runs on Fable and is used when the person asks for it or
the brief carries a risk flag.

## Accepted scope

One atomic plan plus implementation in one AI-repository PR on GitHub
`origin`, targeting `main`. The personal profile requires no hosted CI or
hosted reviewer. The person accepted the role names, the deep author on
request or by risk flag, and the risk-flag input shape. Merge needs the
person's explicit authority. The degraded-reviewer stop (replacing inline
fallback assessments) follows as a separate PR.

## Behavior

### Roles and routes

- New route keys in `hooks/pi/routes/personal.json` and `work.json`:
  `author-default` → `claude-bridge/claude-opus-5-5:medium`
  (**Opus · Default Author**) and `author-deep` →
  `claude-bridge/claude-fable-5-2:medium` (**Fable · Deep Author**). Each
  lists exactly one route. The route table stays the only place that names
  models.
- Authors are runner-only workers. AX generates no herdr-core template for
  them.
- Policy: author roles get `read`, `grep`, `find`, `ls`, `mcp`, `edit`, and
  `write`, with no `bash`. `edit` and `write` are allowed only for a path
  strictly inside `<cwd>/.agents/plans/`. Every other path is denied with a
  message naming the plan folder. Authors cannot commit; the implementer
  commits the plan with the implementation, as today.
- The orchestrator and its `planner` alias lose the `.agents/plans`
  exception. They keep writes to private task files outside every Git work
  tree, which is where briefs, review artifacts, and runner input live.

### Runner `author` action

- Input: `briefPath`, optional `author` (`default` or `deep`), and optional
  `riskFlags`, a list of distinct values from `migration`,
  `cross-component-contract`, and `rehearsal`.
- Selection: an explicit `author` wins. Otherwise a nonempty `riskFlags`
  selects `deep`, and an empty or missing list selects `default`. State
  records the selected role, the flags, and the reason (`requested`,
  `risk-flags`, or `default`), and `status` shows them.
- Refusals: finished workflow, delivery conflict, a state whose orchestration
  marker predates authors, missing author routes, an author or implementer in
  flight, an existing implementation handoff, or a planning round in flight.
- Each call snapshots the brief, archives any earlier author attempt in
  `priorAuthors`, and launches one fresh session through the existing verified
  launch path. No author session is reused.
- New worker kind `author`. It blocks progression like an implementer. A
  launch, inspection, timeout, or report failure records `failed`, and the
  next step is `awaiting-user` naming a new `author` call after the
  orchestrator inspects the saved error. Authors are not adoptable and get no
  automatic relaunch; a fresh `author` call is the recovery.

### Author report

- The author ends with one envelope:

  ```text
  AX_PLAN_BEGIN
  {"fingerprint":"<brief fingerprint>","path":".agents/plans/<slug>.md",
   "sha256":"<hex>","summary":"...","openQuestions":[]}
  AX_PLAN_END
  ```

- `tick` parses it through the shared envelope reader, requires the
  assignment fingerprint, a relative `.md` path strictly inside
  `.agents/plans/`, and a nonempty summary. It reads the file from the
  workflow cwd and requires its SHA-256 to equal `sha256`. Any mismatch
  records `failed`.

### Planning gate

- The next step after `init` becomes `author` instead of a planning review.
- A complete author report with open questions stops at `awaiting-user`:
  answer them with the person, then call `author` again with the answers in
  the brief.
- A planning `review` requires a complete current author report. Its
  `artifactPath` must resolve to the reported plan path, and the file's
  digest must still equal the reported `sha256`. An orchestrator-edited plan
  or a plan from an earlier author attempt is refused.
- After triage keeps a planning `fix`, the next step names `author` with a
  revision brief built from the triaged findings. The changed plan then gets
  a fresh round through the existing fresh-target rule.
- Consults keep their advisory role and optional `draft`. A draft reaches the
  plan only through an author brief.

## Compatibility

- A state whose route snapshot lacks the author roles is a legacy state; no
  new orchestration marker is needed because `init` already snapshots routes.
  Legacy states keep `tick`, implementation review, repair, publication,
  hosted follow-up, `finish`, and `cleanup`. They refuse `author` and planning
  `review` with a message to run `init` on a new state. A v2 workflow still in planning
  restarts; the orchestrator can no longer write plans in any case.
  [confidence: 0.75 - established]
- Running Pi sessions keep the policy they loaded until restart.

## Reuse

The `author` action reuses the consult launch path, snapshot helpers, envelope
parser, `recordCompletion`, the capability table, and the existing
fresh-target and round-bound rules. Policy reuses the orchestrator path
resolution for the plan-folder check. No new transport, state store, or
template mechanism is added.

## Proof

- RED/GREEN unit tests in `tests/unit/workflow.test.ts`: author selection
  (explicit, risk flags, default), input validation, refusals, envelope
  parsing and hash mismatch, open-question gate, next-step `author` before
  the first planning round and after kept fixes, planning-review refusal for
  missing, stale, or mismatched plans, and v2 refusals with continuing
  implementation-phase actions.
- `tests/unit/pi-enforcement.test.ts`: author tool list, plan-folder writes
  allowed, other writes and `bash` denied, orchestrator `.agents/plans`
  writes denied, private task files still allowed.
- `tests/unit/pi-routes.test.ts`: both author routes and labels in each
  profile.
- `tests/unit/skill-rule-eval-contract.test.ts`: the skill and workflow
  contract describe author workers, selection, and the orchestrator's lost
  plan writes.
- `writing-skills` validation of the changed `herdr-orchestration` skill.
- Native hooks: lint, format, charter and skill validation, full suite.
- After merge: fast-forward the clean `main` worktree, run live
  `pnpm ax sync` and `pnpm ax validate`, and confirm the installed
  `routes.json` lists both author roles.

## Delivery boundary and risk

Files: this plan; `hooks/pi/policy.ts`; both route tables;
`skills/herdr-orchestration/scripts/workflow.ts` and `workflow-state.ts`;
`skills/herdr-orchestration/SKILL.md` and `references/workflow.md`;
`docs/ax.md`; the four test files above; and
`tests/unit/hook-registration-contract.test.ts`, which the charter gate requires
for policy and route changes. That is 14 files and an estimated 900 to 1,300
changed lines, inside the
15-file and 1,500-line targets. If the measured diff passes 1,500 lines,
stop and split policy plus routes from the runner change.
[confidence: 0.65 - likely]

Risks:

- An author could write a plan outside its brief's slug. The runner binds the
  reported path, and planning review reads only that file.
- `edit` and `write` path checks do not cover MCP servers that write files.
  This matches the existing consult MCP limit, which is instruction only.
- Fable availability failures stop at `awaiting-user`; the runner never
  substitutes Opus for a selected deep author.
