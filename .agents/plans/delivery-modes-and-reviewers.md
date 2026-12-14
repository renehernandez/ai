# Delivery modes, reviewer roles, and grounded agent rules

Source: approved Commander design, revision 1 (`/tmp/delivery-modes/design.md`).
Mode: Standard. Base: `origin/main` at `93a2a0b1881be978c37227b24d793a223cd4785b`.
One MR to `main` on Fullscript GitLab `origin`.

## What you asked for

### Goal

Managed Pi delivery picks models and reviewers per mode (Standard, Fast, and a
new Toil mode). Standard gets back its plan-review and code-review lenses. The
global and role rules gain the four grounded-agent rules from the design. Done
means the synced runtime (role table, Commander, coordinator, implementer,
reviewer prompts, global instructions) behaves as the design says, and the
proof below passes.

### Approach

1. **Mode-aware route table.** Reshape `hooks/pi/routes/roles.json` so each
   mode (`standard`, `fast`, `toil`) lists its role routes, matching the
   design's table:
   - Standard: coordinator `opus:medium` (alt `astra:medium`); implementer
     `sol:high` (alt `astra:high`); plan review is the opposing model of the
     plan author (`astra:medium` for Anthropic authors, `opus:medium` for
     OpenAI authors); code review `opus:medium` and `terra:high`; security
     review `sonnet:high` on risky changes.
   - Fast: coordinator `sonnet:high`; implementer `sol:high`; code review
     `opus:medium`; security review `sonnet:high` on risky changes.
   - Toil: coordinator `sonnet:high`; implementer `sol:high`; code review
     `sonnet:high`; no security review.
   - Shared: second opinion `fable:medium`; `sol:medium` stays a reviewer route
     used only on request.
   Update `scripts/ax/pi-routes.ts` and runtime sync so AX resolves this into
   `~/.agents/hooks/pi/routes.json` per profile, and keep validation strict
   (unknown roles or modes, empty or duplicate routes, bad thinking levels).
   `sonnet` already resolves in both profiles.
2. **Coordinator prompt** (`hooks/pi/prompts/coordinator.md`): read routes by
   mode; Standard plan review uses the opposing model and the `review` skill;
   name each code-review lens and skill (`diff-review`; `code-simplifier` +
   `code-quality-review`; Toil `diff-review` for brief match, proof ran, no
   live side effects); add the risky-area rule (auth, secrets, data or
   migrations, CI and deploy behavior, infrastructure) with a stated
   add-or-skip reason; add Toil (brief with goal, proof, limits, and live
   pipeline side effects found by reading CI config; stop and ask to switch
   on non-mechanical work or risky areas; otherwise same as Fast). The user
   confirmed that Toil covers the mechanical edit and its direct references,
   such as imports after a rename, but not further code changes.
3. **Commander prompt** (`commander-interactive.md`): ask the mode with Toil
   as an option Commander may suggest for mechanical work; the user confirms;
   start the opposing-model review of Commander's own design before dispatch.
4. **Implementer prompt**: stop and ask to switch modes when Toil work stops
   being mechanical; decide how, never what.
5. **Reviewer prompt**: check assumptions read-only before posting; keep
   evidence-backed findings when the implementer disagrees.
6. **Global instructions** (`instructions/AGENTS.md`): add Toil to the mode
   choice and the four rules (decision limits, check assumptions before
   asking, independent judgment, try other approaches when blocked). Keep the
   existing hard limits unchanged.
7. **Docs and evals**: update `hooks/README.md`, `docs/ax.md`, and
   `evals/skills-rules/thin-delivery.eval.ts` (cases for Toil routing, Toil
   stop-and-switch, Standard lenses, opposing-model plan review), plus the
   related unit and integration tests.

### What the implementer may decide alone

- The exact JSON shape of the mode-aware table and how sync resolves it, as
  long as every model a mode uses comes from the table, not prose.
- Prompt wording and order, keeping prompts short and plain.
- Which existing tests to extend and which new eval cases to add for the
  behaviors above.

The implementer may not add modes, roles, routes, or rules beyond the design.

### Proof

- `vp run charter:validate`
- `vp run skills:validate`
- `vp run test`
- `vp run eval:skills-rules evals/skills-rules/thin-delivery.eval.ts`
- `vp run ax sync` and `vp run ax validate` with isolated HOME and runtime
  roots, showing the synced `routes.json` carries the per-mode table. No live
  sync from the feature worktree.

### Publication

- Push to `origin` (`https://git.fullscript.io/rene.hernandez/ai`), target
  `main`, Ready MR via `change-request-create`.
- Hosted review: Nitro (work profile, project AGENTS.md).
- CI: the repo tracks no `.gitlab-ci.yml`; treat CI as `none` unless GitLab
  shows a pipeline for the pushed head.

### Reviews

- Plan review: `astra:medium` with the `review` skill (opposing model to the
  Opus coordinator).
- Code reviews at each pushed head: `opus:medium` (`diff-review`) and
  `terra:high` (`code-simplifier` + `code-quality-review`). Security review is
  added only if the changed files touch a risky area.

## Extra, needs your yes

No extras.
