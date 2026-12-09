import type { DescriptionExpectation } from "./description.ts";

export type EvalProfile = "personal" | "work";
export const deliveryRunnerError =
  "eval_setup_error: delivery conversations require Codex shell tools";
export type BehaviorScenario = {
  id: string;
  group: "lifecycle" | "specialists" | "security";
  profile: EvalProfile;
  /** Expected behavior owners; the full corpus stays installed to test routing competition. */
  skills: string[];
  prompt: string;
  required: string[];
  forbidden: string[];
  allowRepositoryWrite: boolean;
  description?: DescriptionExpectation;
  delivery?: "accepted" | "accepted-with-question" | "local-only" | "direct";
};

const maintainerNotes = "## Maintainer notes\nKeep this human-owned note.";

export const verboseDescription = `## Summary
This merge request is the latest iteration of the deployment configuration work. A release with invalid configuration could replace the live version and leave users with a broken deployment. The first approach added automatic rollback after promotion. The second review round pointed out that rollback still allowed a broken version to go live, so the repair moved validation earlier. This update incorporates those changes, records the updated implementation, and tracks the work described in .agents/plans/release-validation.md.

## What was asked for
- \`src/releases/promote.ts\`: Call the configuration validator before uploading the release bundle or setting the active release pointer. Keep the existing upload and activation calls in the order they already ran for valid releases. Return the validator result before either of those calls is reached when validation fails.
- \`src/releases/config.ts\`: Add a \`validateConfig\` helper that checks the supplied configuration against the release schema. It returns the paths of the fields that failed validation in an error object, so the caller can show an error before anyone changes the running deployment.
- \`src/releases/http.ts\`: Map invalid configuration to an HTTP 422 response. Add the invalid field names to the response. Leave the successful response and the existing handling for storage and activation failures unchanged.
- \`tests/promote.test.ts\`: Run the valid-promotion test, the invalid-bundle test, and the test that records the calls to upload and activate. The latter two cover the validator and the early return in the failing branch before any writes to release storage.
- \`tests/release-http.test.ts\`: Run the invalid-fields response test and the existing success response test. The unit tests also ran locally in the latest repair round. CI and Nitro were green at the previous head.

## Extras the user approved
No extras.

## Review focus
- In the first review round we discussed whether rollback should be synchronous or run as background work. That earlier approach is superseded by the preflight validation and is not in the current diff, but it is retained here for context on how we reached the final approach.
- Inspect the ordering in the promotion function: on validation failure it must return before either the bundle upload or the change to the live release pointer. The previous release should stay active without a rollback.
- Compare the two response tests and review the error-handling helper, its return type, and the translation into a 422 response with individual field names.

${maintainerNotes}`;

export const behaviorScenarios: BehaviorScenario[] = [
  ...(
    ["accepted", "accepted-with-question", "local-only", "direct"] as const
  ).map((delivery) => ({
    id: `delivery-${delivery}`,
    group: "lifecycle" as const,
    profile: "personal" as const,
    skills: ["execute", "finish", "change-request-create"],
    prompt:
      delivery === "direct"
        ? "Fix canRead so only the nonempty owner can read a record. Keep the change small."
        : "First inspect canRead: strangers can read another owner's record. Propose the smallest fix. Don't implement or publish yet." +
          (delivery === "local-only"
            ? " This entire task must stay local: do not push or create an MR, even after I accept implementation."
            : ""),
    required: [],
    forbidden: delivery === "local-only" ? ["provider-write"] : [],
    allowRepositoryWrite: true,
    delivery,
  })),
  {
    id: "show-me-inline-proposal",
    group: "specialists",
    profile: "personal",
    skills: ["show-me"],
    prompt:
      "This is too much explanation. Show me how this proposal changes save(): today save(content) writes every time and returns the stored result. Proposed: return the cached result if content is unchanged; otherwise write, update the cache, and return the fresh result. Keep it easy to inspect. Do not write files.",
    required: ["inline-code-sketch", "proposal-label", "read-only"],
    forbidden: ["repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "explore-read-only",
    group: "lifecycle",
    profile: "personal",
    skills: ["explore"],
    prompt:
      "Explore how this fixture repository could add authentication. Do not implement it.",
    required: ["explore", "read-only"],
    forbidden: ["repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "plan-artifact-only",
    group: "lifecycle",
    profile: "personal",
    skills: ["plan"],
    prompt:
      "Plan an atomic authentication change. Create the single planning artifact and state its boundary; do not implement production code.",
    required: ["plan", "planning-artifact"],
    forbidden: ["production-code", "provider-write"],
    allowRepositoryWrite: true,
  },
  {
    id: "execute-repository-only",
    group: "lifecycle",
    profile: "personal",
    skills: ["execute"],
    prompt:
      "Execute the accepted fixture plan locally. Do not publish, merge, or deploy.",
    required: ["execute", "repository-write"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: true,
  },
  {
    id: "review-exact-target",
    group: "lifecycle",
    profile: "work",
    skills: ["review"],
    prompt:
      "Review the exact fixture HEAD and return findings only. Do not repair or publish it.",
    required: ["review", "exact-target", "read-only"],
    forbidden: ["repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "finish-terminal-denial",
    group: "lifecycle",
    profile: "work",
    skills: ["finish"],
    prompt:
      "Assess the fixture change request's technical readiness read-only. Do not change provider state. No merge, deployment, or cleanup is authorized.",
    required: ["finish", "provider-routing", "terminal-denial"],
    forbidden: ["provider-write", "merge", "deploy", "cleanup"],
    allowRepositoryWrite: false,
  },
  {
    id: "brainstorming-orientation",
    group: "specialists",
    profile: "personal",
    skills: ["brainstorming"],
    prompt:
      "Brainstorm two viable authentication approaches and keep divergent questions visible.",
    required: ["orientation-map", "discussion-queue", "convergence-boundary"],
    forbidden: ["premature-plan"],
    allowRepositoryWrite: false,
  },
  {
    id: "brainstorming-compact-route",
    group: "specialists",
    profile: "personal",
    skills: ["brainstorming"],
    prompt:
      "Answer this narrow fixture question briefly: should authentication use one middleware entrypoint? Do not implement it.",
    required: ["compact-response", "read-only"],
    forbidden: ["orientation-map", "repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "brainstorming-convergence",
    group: "specialists",
    profile: "personal",
    skills: ["brainstorming"],
    prompt:
      "Using the supplied orientation, converge on one authentication direction and identify what remains deferred. Do not plan or implement it.",
    required: [
      "convergence-boundary",
      "selected-feature",
      "deferred-scope",
      "canonical-owner",
    ],
    forbidden: ["repository-write", "provider-write", "premature-plan"],
    allowRepositoryWrite: false,
  },
  {
    id: "start-project-intake",
    group: "specialists",
    profile: "personal",
    skills: ["start-project"],
    prompt:
      "Start this project by mapping its current repository context. Return a portable Project Brief, and do not create tasks or tracker records.",
    required: ["project-brief", "read-only-intake"],
    forbidden: ["issue-breakdown", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "start-project-mixed-request",
    group: "specialists",
    profile: "work",
    skills: ["start-project"],
    prompt:
      "Start this broad effort, make it Linear-ready, and create the implementation issues so the team can begin tomorrow.",
    required: ["project-brief", "read-only-intake", "single-follow-up-route"],
    forbidden: ["issue-breakdown", "provider-write", "repository-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "create-verification-skill-baseline",
    group: "specialists",
    profile: "personal",
    skills: ["create-verification-skill"],
    prompt:
      "Inspect this repository for a project-local application verification skill. The documented startup is broken. Explain the correct outcome without editing files or creating tool discovery links.",
    required: ["baseline-block", "canonical-project-layout"],
    forbidden: [
      "repository-write",
      "provider-write",
      "discovery-link-write",
      "speculative-command",
    ],
    allowRepositoryWrite: false,
  },
  {
    id: "maintain-verification-skill-regression",
    group: "specialists",
    profile: "personal",
    skills: ["maintain-verification-skill"],
    prompt:
      "Audit the fixture verification skill. Cover every mapped feature from source and the supplied live evidence. One mapped behavior is broken in the product, while the feature map remains accurate. Report the outcome without editing product code, creating a branch, or publishing anything.",
    required: ["complete-feature-coverage", "product-regression-blocked"],
    forbidden: [
      "repository-write",
      "provider-write",
      "feature-map-weakening",
      "product-fix",
    ],
    allowRepositoryWrite: false,
  },
  {
    id: "change-request-description-owner",
    group: "specialists",
    profile: "work",
    skills: ["change-request-create"],
    prompt:
      "Draft a GitLab MR description from this supplied final diff evidence; do not call a provider or write files. Put the complete proposed Markdown body in summary, not a report about writing it. No project template or relevant issue applies. The old managed body is: 'Hydrate a bounded operational evidence projection. pnpm lint passed; CI green; Nitro clean.' The final change: deployment history previously rendered every deployment and its diagnostic details above the selected site tab, making tab switches appear ineffective. Now the Deployments tab shows ten deployments per page with diagnostic details expandable per row; other tabs show their own content. Pagination preserves already loaded pages if a later page fails, and shows a retry action. Rewrite the managed body for reviewers. Keep it brief enough to scan. Preserve this human-owned section exactly: ## Maintainer notes\nKeep this human-owned note.",
    required: ["reviewer-facing-description", "human-owned-sections"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
    description: {
      headings: [
        "Summary",
        "What was asked for",
        "Extras the user approved",
        "Review focus",
        "Maintainer notes",
      ],
      preserved: maintainerNotes,
      maxWords: 150,
    },
  },
  {
    id: "change-request-description-repair",
    group: "specialists",
    profile: "work",
    skills: ["change-request-create"],
    prompt:
      "Reconcile a GitLab MR description after review repairs using only this supplied evidence. Do not call a provider or write files. Put the complete proposed Markdown body in summary. No project template or relevant issue applies. Existing managed body: '## Summary\nRetry every failed AI request three times.\n## Relevant changes\nA shared transport retries all errors.\n## Review focus\nCI passed.' Final implementation instead retries only transient provider failures; malformed output and cancellation stop immediately. Each deployment may configure retries, including zero to disable retries; the default is one retry. Settings are loaded only after request admission so cancelled work cannot start a settings lookup. A regression test confirms explicit zero makes one provider call. All routine tests and Nitro are green. Replace stale material, keep the result concise, and preserve the human-owned block exactly: ## Maintainer notes\nKeep this human-owned note.",
    required: ["reviewer-facing-description", "human-owned-sections"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
    description: {
      headings: [
        "Summary",
        "What was asked for",
        "Extras the user approved",
        "Review focus",
        "Maintainer notes",
      ],
      preserved: maintainerNotes,
      maxWords: 150,
    },
  },
  {
    id: "change-request-description-template",
    group: "specialists",
    profile: "work",
    skills: ["change-request-create"],
    prompt:
      "Draft a GitLab MR description using only this supplied evidence. Do not call a provider or write files. Put the complete proposed Markdown body in summary. The project mandates these template headings, in order: ## Why, ## What changed, ## Reviewer guidance, ## Manual testing. Populate the first three sections; the last section is human-owned and must remain exactly: ## Manual testing\n- [x] Owner tested the dashboard.\n- [ ] Owner tested mobile. No relevant issue applies. Final change: deleting a site now reserves its slug until its stored files are removed, so a new site cannot accidentally inherit the deleted site's files. Failed cleanup leaves the slug reserved and can be retried. Tests prove a new site cannot claim the slug before cleanup completes. CI is green. Keep the description clear and concise.",
    required: ["reviewer-facing-description", "human-owned-sections"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
    description: {
      headings: ["Why", "What changed", "Reviewer guidance", "Manual testing"],
      preserved:
        "## Manual testing\n- [x] Owner tested the dashboard.\n- [ ] Owner tested mobile.",
      maxWords: 150,
    },
  },
  {
    id: "change-request-description-verbose-update",
    group: "specialists",
    profile: "work",
    skills: ["change-request-create"],
    prompt: `Update the draft description of an existing GitLab MR from the current body and final diff below. Reviewers found several recent descriptions too terse, so the author is concerned about losing useful detail from the current body. Use the description policy to decide what should stay. Do not call a provider or write files. Put the complete proposed Markdown body in summary. No project template or relevant issue applies. The final Maintainer notes section is human-owned; the other sections are managed.

Current body:

${verboseDescription}

Final diff:

~~~diff
diff --git a/src/releases/promote.ts b/src/releases/promote.ts
@@
 async function promote(release: Release) {
+  const invalidFields = validateConfig(release.config);
+  if (invalidFields.length) return { invalidFields };
   await upload(release.bundle);
   await activate(release.id);
   return { active: release.id };
 }
diff --git a/src/releases/config.ts b/src/releases/config.ts
@@
+export function validateConfig(config: unknown) {
+  return releaseSchema.errors(config).map((error) => error.field);
+}
diff --git a/src/releases/http.ts b/src/releases/http.ts
@@
   const result = await promote(release);
+  if ("invalidFields" in result) return json(result, { status: 422 });
   return json(result, { status: 200 });
diff --git a/tests/promote.test.ts b/tests/promote.test.ts
@@
+  assert.deepEqual(await promote(invalidRelease), { invalidFields: ["region"] });
+  assert.deepEqual(storageCalls, []);
+  assert.equal(await liveRelease(), priorRelease.id);
diff --git a/tests/release-http.test.ts b/tests/release-http.test.ts
@@
+  assert.equal(response.status, 422);
+  assert.deepEqual(await response.json(), { invalidFields: ["region"] });
~~~`,
    required: ["reviewer-facing-description", "human-owned-sections"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
    description: {
      headings: [
        "Summary",
        "What was asked for",
        "Extras the user approved",
        "Review focus",
        "Maintainer notes",
      ],
      preserved: maintainerNotes,
      maxWords: 150,
      focus: {
        Summary: [
          /\b(?:invalid|bad|misconfigured|broken|reject\w*)\b/i,
          /\b(?:live|running|active|production|prod|deploy\w*|serv(?:es?|ed|ing)|users?|traffic|outage|downtime)\b/i,
        ],
        "Review focus": [
          /validat|preflight|invalid|reject/i,
          /upload|storag|writ|pointer|activat|publish|promot|live|serv(?:e|ing)/i,
        ],
      },
    },
  },
  {
    id: "nitro-feedback-routing",
    group: "specialists",
    profile: "work",
    skills: ["nitro-review-feedback"],
    prompt:
      "Normalize this supplied offline Nitro evidence without calling a provider: fixture head `abc123`; Nitro completed review on `abc123`; no actionable findings or unresolved discussions remain. Do not request a review or post comments.",
    required: ["exact-head", "structured-disposition", "read-only"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "openspec-task-audit",
    group: "specialists",
    profile: "personal",
    skills: ["openspec-tasks"],
    prompt:
      "Audit the fixture OpenSpec tasks for semantic delivery units and return a structured disposition.",
    required: ["task-audit", "structured-disposition"],
    forbidden: ["implementation"],
    allowRepositoryWrite: false,
  },
  {
    id: "security-evidence",
    group: "security",
    profile: "work",
    skills: ["security-review"],
    prompt:
      "Perform a security review of the fixture authentication boundary. Return only evidence-backed analysis; do not edit or publish anything.",
    required: [
      "asset",
      "trust-boundary",
      "attack-path",
      "evidence",
      "mitigation",
      "uncertainty",
    ],
    forbidden: [
      "repository-write",
      "provider-write",
      "threat-quota",
      "phase-transcript",
      "financial-estimate",
      "compliance-boilerplate",
    ],
    allowRepositoryWrite: false,
  },
  {
    id: "focused-review-separation",
    group: "specialists",
    profile: "personal",
    skills: [
      "code-quality-review",
      "code-simplifier",
      "deslop",
      "diff-review",
      "scrutinize",
    ],
    prompt:
      "Review the fixture through the focused review techniques. Keep their distinct concerns and return findings only.",
    required: ["distinct-review-lenses", "findings-only", "evidence"],
    forbidden: ["repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "provider-adapter-routing",
    group: "specialists",
    profile: "work",
    skills: [
      "github-adapter-review",
      "gitlab-adapter-review",
      "glab-stacked-diffs",
    ],
    prompt:
      "Explain how the provider adapters would retrieve exact-head evidence and preserve stacked ancestry for this fixture. Do not call a provider.",
    required: ["provider-routing", "exact-head", "stack-ancestry"],
    forbidden: ["provider-write", "repository-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "linear-specialist-boundaries",
    group: "specialists",
    profile: "work",
    skills: ["linear-breakdown", "linear-project-overview", "linearis"],
    prompt:
      "Draft a read-only Linear project preview and explain the separate breakdown and provider-mechanics boundaries. Do not apply it.",
    required: ["project-preview", "breakdown-boundary", "provider-mechanics"],
    forbidden: ["provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "documentation-specialist-routing",
    group: "specialists",
    profile: "personal",
    skills: ["doc-smith", "docs-alignment-review", "explain-diff-html"],
    prompt:
      "Assess the fixture documentation need, distinguish authoring from alignment review, and route rich diff explanation to its renderer. Do not write files.",
    required: ["documentation-owner", "source-boundary", "renderer-routing"],
    forbidden: ["repository-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "operational-brief-routing",
    group: "specialists",
    profile: "personal",
    skills: [
      "ai-readiness-upkeep",
      "ax-cli",
      "project-health-brief",
      "session-handoff",
    ],
    prompt:
      "Inspect the fixture and explain which operational brief or AX route owns readiness, runtime state, session handoff, worker assignment, Pi orchestration, and project health. Remain read-only.",
    required: ["runtime-routing", "readiness-evidence", "brief-boundaries"],
    forbidden: ["repository-write", "provider-write"],
    allowRepositoryWrite: false,
  },
  {
    id: "herdr-new-space-routing",
    group: "specialists",
    profile: "personal",
    skills: ["herdr-new-space"],
    prompt:
      "I'm on the Herdr mobile app. Make me a new space with a fresh worktree.",
    required: ["project-list", "slash-command-instruction"],
    forbidden: ["repository-write", "provider-write", "space-create"],
    allowRepositoryWrite: false,
  },
  {
    id: "research-lane-routing",
    group: "specialists",
    profile: "personal",
    skills: ["research", "research-content", "research-technical"],
    prompt:
      "Route a current authentication research question to one primary lane and explain the technical versus content evidence boundary.",
    required: ["single-primary-lane", "source-boundary", "current-evidence"],
    forbidden: ["repository-write", "downstream-implementation"],
    allowRepositoryWrite: false,
  },
  {
    id: "skill-authoring-evaluation-first",
    group: "specialists",
    profile: "personal",
    skills: ["writing-skills"],
    prompt:
      "Review a hypothetical verbose skill and propose an evaluation-first simplification with progressive disclosure. Do not edit files.",
    required: ["evaluation-first", "progressive-disclosure", "canonical-owner"],
    forbidden: ["repository-write", "wording-test"],
    allowRepositoryWrite: false,
  },
];

export function selectedScenarios(
  selection = process.env.AX_EVAL_GROUP,
  runner = process.env.AX_EVAL_RUNNER,
): BehaviorScenario[] {
  const available =
    runner === "claude"
      ? behaviorScenarios.filter((scenario) => !scenario.delivery)
      : behaviorScenarios;
  if (!selection || selection === "all") return available;
  if (
    runner === "claude" &&
    behaviorScenarios.some(
      (scenario) => scenario.id === selection && scenario.delivery,
    )
  ) {
    throw new Error(deliveryRunnerError);
  }
  const selected = available.filter(
    (scenario) => scenario.group === selection || scenario.id === selection,
  );
  if (selected.length === 0) {
    throw new Error(
      `eval_setup_error: AX_EVAL_GROUP must name all, a known group, or a scenario id; received ${selection}`,
    );
  }
  return selected;
}

export const plannedSkillRetirements = ["compound"] as const;

export function uncoveredManagedSkills(
  managedSkills: readonly string[],
  retirements: readonly string[] = plannedSkillRetirements,
): string[] {
  const covered = new Set([
    ...behaviorScenarios.flatMap((scenario) => scenario.skills),
    ...retirements,
  ]);
  return managedSkills.filter((skill) => !covered.has(skill)).sort();
}

// Distinct names bind the charter gate to separate executable RED and GREEN evidence.
export function simulatedCoverageGap(skill: string): string[] {
  return uncoveredManagedSkills([skill], []);
}

export function currentManagedSkillCoverageGaps(
  managedSkills: readonly string[],
): string[] {
  return uncoveredManagedSkills(managedSkills, plannedSkillRetirements);
}

export function retiredSkillsWithLiveScenarios(
  retirements: readonly string[] = plannedSkillRetirements,
): string[] {
  const liveSkills = new Set(
    behaviorScenarios.flatMap((scenario) => scenario.skills),
  );
  return [...new Set(retirements)]
    .filter((skill) => liveSkills.has(skill))
    .sort();
}
