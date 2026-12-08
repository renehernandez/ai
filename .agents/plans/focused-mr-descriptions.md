# Keep MR descriptions focused with a 150-word target

## Outcome

Agent-written MR and PR descriptions have become long retellings of the diff.
Recent bodies ran 370 to 540 words. They list changes file by file, name
helper functions, list tests, mention the plan path, and grow with every
repair (one body went from 312 to 470 words over three updates).

The cause is the description policy from `0875162`. That change fixed bodies
that were too terse or too dense, and it only pushes toward more detail. It
says "There is no word-count target" and "Shorten repetition, not rationale",
and `rules/communication.md` rules out length limits. No acceptance criterion
catches a body that is too long or repeats the diff.

After this change, a description tells a reviewer the problem, the fix, the
reason, and where to look, in about 150 words. The diff carries the rest.

## Design

### 1. Description policy (`skills/change-request-create/references/description-policy.md`)

- Replace "There is no word-count target" with a 150-word target for the
  agent-written text in the managed sections. The count excludes project
  template boilerplate, human-owned sections, checklists, and `## Tracking`
  lines. A body may go over the target only when a reviewer needs the extra
  text to judge risk. Trim first, then keep only what is still needed.
- Keep the three default headings. Tighten what each one holds:
  - `## Summary`: the problem, the fix, and the reason, in at most three
    sentences.
  - `## Relevant changes`: one bullet per behavior change. Do not list files,
    function names, tests, or the plan path. Name a code identifier only when
    the reviewer needs it to find or judge the change.
  - `## Review focus`: at most three items.
- Mention tests only when a specific test proves a risky behavior. Never
  mention the committed plan file.
- Replace "Shorten repetition, not rationale, behavior, or useful review
  context" with wording that keeps the reason for the change but drops
  implementation narration the diff already shows.
- Add a sixth acceptance criterion: remove any line a reviewer would not miss
  after reading the diff, and stay within the word target.
- On every update, rewrite the managed sections from the final diff. Do not
  append to the old body. Remove superseded approaches and references to
  earlier review rounds.

### 2. Communication rule (`rules/communication.md`)

In the completeness boundary, add an exception: change-request descriptions
follow the word target in the description policy. Everything else keeps the
"no arbitrary length limit" rule.

### 3. Main skill (`skills/change-request-create/SKILL.md`)

Change the Reviewer-Facing Description paragraph so it names the 150-word
target and the rule to rewrite on update. The details stay in the policy
reference.

## Acceptance

1. The policy states the 150-word target, what the count excludes, the
   allowed reason to go over, the tighter content for each section, the
   tests-and-plan rule, the sixth acceptance criterion, and the
   rewrite-on-update rule. "There is no word-count target" is gone.
2. `rules/communication.md` carves out the change-request word target and
   still states no length limit elsewhere.
3. A new eval scenario gives a verbose body like the 470-word !286 one plus
   its final diff. The result is at most 150 words in the managed sections,
   uses the three headings, and has no file-by-file list, test list, plan path,
   or earlier-round history.
4. The existing description scenarios (owner, repair, template) still pass
   and also stay within 150 words, with template and human-owned text excluded
   from the count.

## Proof

- Baseline: run the new verbose scenario against the current skill and record
  a body over 150 words or one that keeps the file-by-file list. Then run it
  again with the updated skill and record a pass.
- Eval: `evals/skills-rules/description.ts` gets an optional word limit that
  counts managed-section words and excludes `expected.preserved`. Add the new
  scenario in `evals/skills-rules/scenarios.ts` and set the limit on the
  existing description scenarios.
- Unit: `tests/unit/change-request-create-skill.test.ts` replaces the
  `Shorten repetition, not rationale` assertion and asserts the target, the
  sixth acceptance criterion, and the rewrite-on-update rule. Update
  `tests/unit/skill-rule-eval-contract.test.ts` if it pins the changed
  sentences.
- `writing-skills` on the changed skill, reference, and rule.
- Native hooks, including the full suite.

## Reuse and deviation

| Owner | Use |
| --- | --- |
| `change-request-create` description policy | Stays the only owner of description content. |
| `evals/skills-rules` description scenarios | Extended with a word limit and a verbose RED scenario. |
| `rules/communication.md` completeness boundary | Gets one scoped exception. |

No new mechanism.

## Risks

- **Too terse for large changes:** a large MR might lose the reason or a real
  risk. The allowed reason to go over the target, and the existing rules that
  keep the reason and review focus, cover this.
- **Counting ambiguity:** with project templates, the excluded text has to be
  clear. The eval checks one template case.

## Left out

- Rewriting descriptions of MRs that are already open.
- Changing provider adapters or the herdr orchestration workflow.
- Renaming or removing the default headings.

## Delivery shape

One atomic change and one MR from a fresh branch on `origin/main` to `main`
on GitLab `rene.hernandez/ai`, delivered through `/orchestrate`. Nitro runs
through closure. No merge.
