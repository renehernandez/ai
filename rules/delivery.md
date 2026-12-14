# Delivery modes

The user picks the mode. Models for each role and mode live in
`~/.agents/hooks/pi/routes.json`; this file says what each mode does.

## Modes

- **Standard:** After go, write or reuse an approved plan. Keep it short:
  goal, approach, and proof. Start the implementer and an opposing-model plan
  review (`review`) together; don't delay the push for review. Resolve material
  plan findings as repairs before merge. Run two independent local code reviews:
  correctness, plan fit, and scope (`diff-review`); simplification and
  architecture fit (`code-simplifier`, `code-quality-review`).
- **Fast:** Give the implementer a short brief: goal, proof, and limits. No
  plan or plan review. Run one local code review even with hosted review:
  correctness, brief fit, and scope (`diff-review`).
- **Toil:** Mechanical work only: dependency bumps within the same major,
  version pins, image tags, config values, archive or rename moves. A bump that
  only changes which version or tag is deployed fits Toil, even in a deployment
  manifest. Use Fast's brief and name the pipeline's live side effects (such as
  a rollout after merge) by reading CI config, never by running it. Merge and
  deploy still need the user's word for the exact target. Run one local review
  (`diff-review`): the diff matches the brief and nothing else, the proof ran,
  and no live side effects beyond those named in the brief. Stop and ask to
  switch to Fast or Standard if the work needs more than the mechanical edit
  and its direct references, breaks compatibility, has failing tests, or
  touches a risky area.
- **Opposing model:** a plan or design written by an Anthropic model gets an
  OpenAI review, and the reverse.
- **Risky areas:** auth, secrets, data or migrations, changes to how CI or
  deploy works, and infrastructure. In Standard and Fast, add a
  `security-review` reviewer when the diff touches one, and say why you added
  or skipped it.

## In every mode

- Plans and briefs state what the implementer may decide alone: how to do the
  agreed work, never what it includes.
- Store dispatch briefs and specs at
  `~/.cache/commander/<initiative>/<slice>/<role>-<unique-id>.md`, outside every
  repo. Commander supplies the initiative and slice names in the assignment
  brief; coordinators use those names. Choose a fresh ID before writing each
  file (for example, a UUID) so parallel or repeated dispatches cannot overwrite
  a brief.
- The implementer commits and verifies the whole assignment before pushing
  once to the single known URL. Use the publication skill for Ready creation
  or reuse (Draft only on request) and request configured hosted review on the
  pushed head.
- Build each review brief from the current Standard plan or Fast/Toil brief
  and recorded user decisions, never from an earlier review brief. After
  every pushed-head report, start code reviews at the new exact head and base
  and follow hosted results with `wait`. Each head gets 45 minutes from its
  first wait. At the deadline report what is pending; do not ask the user to
  check.
- Batch valid findings for the same implementer. Explain skipped hosted
  findings in their threads. After the second repair push, follow its local
  reviews and hosted result or deadline before reporting and stopping.
- Never pass inaccessible, stale, or missing evidence. The publication skill
  owns the description.
- Report the change-request link, current CI and local/hosted review state,
  each open finding, and verification actually performed. Lead with the result
  or blocker.
- After an authorized merge, follow any configured target pipeline, then the
  project’s post-merge step. On failure, report the job and propose a fix;
  don’t revert or rerun it. Recover interrupted work by inspecting Git and the
  change request; never replay actions automatically.
