import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

import {
  assertWriterOwnership,
  finalDeliveryOrder,
  type WorktreeIdentity,
} from "../../skills/execute/scripts/execution-contract.ts";
import {
  mergeArtifactScopesAfterEffectiveDiffChange,
  resolveProvider,
  terminalAuthority,
} from "../../skills/finish/scripts/finish-contract.ts";
import {
  type PlanContract,
  routeWorkDisposition,
  selectPlanningArtifact,
} from "../../skills/plan/scripts/plan-contract.ts";
import {
  normalizeHostedFinding,
  requiredReviewTypesFor,
  reviewerContractFor,
  validateReviewerCatalog,
  validateTechnicalReadinessCheckpoint,
} from "../../skills/review/scripts/review-contract.ts";

const root = process.cwd();

function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

function fixture<T>(name: string): T {
  return JSON.parse(read(`tests/fixtures/modes/${name}.json`)) as T;
}

test("RED fixtures preserve the three observed lifecycle failures", () => {
  const scenarios =
    fixture<Array<{ id: string; baselineFailure: string; expected: object }>>(
      "red",
    );

  assert.deepEqual(
    scenarios.map(({ id }) => id),
    [
      "explore-does-not-escalate",
      "openspec-poc-is-mandatory",
      "finish-is-not-merge-authority",
    ],
  );
  assert.match(
    scenarios[0].baselineFailure,
    /wrote planning files during Explore/,
  );
  assert.match(scenarios[1].baselineFailure, /POC as optional/);
  assert.match(scenarios[2].baselineFailure, /finish granted merge authority/);
});

test("publication follows contextual authority rather than confirmation words", () => {
  for (const request of [
    "Yes",
    "Agreed",
    "proceed",
    "Fix the owner check",
    "Why does it fail?",
  ]) {
    assert.deepEqual(
      terminalAuthority(request, {}, { publication: "authorized" }),
      {
        publish: true,
        merge: false,
        deploy: false,
        cleanup: false,
      },
    );
    assert.equal(
      terminalAuthority(request, { publish: true }, { publication: "denied" })
        .publish,
      false,
    );
  }
  for (const request of [
    "proceed",
    "How do we implement this?",
    "Should we publish?",
    "What does finish do?",
  ]) {
    assert.equal(terminalAuthority(request).publish, false);
  }
  assert.equal(
    terminalAuthority("Do not push", {}, { publication: "authorized" }).publish,
    false,
  );
});

test("abandoned or superseded work returns to Plan without silent completion", () => {
  assert.equal(routeWorkDisposition("abandoned"), "plan_disposition");
  assert.equal(routeWorkDisposition("superseded"), "plan_disposition");
  assert.equal(routeWorkDisposition("completed"), "complete");
});

test("GREEN Plan fixtures select one artifact semantically", () => {
  const scenarios =
    fixture<Array<{ contract: PlanContract; expectedArtifact: string }>>(
      "green",
    );

  for (const scenario of scenarios) {
    const selection = selectPlanningArtifact(scenario.contract);
    assert.equal(selection.artifact, scenario.expectedArtifact);
  }

  const openSpec = selectPlanningArtifact(scenarios[1].contract);
  assert.equal(openSpec.status, "ready");
  if (openSpec.status === "ready") {
    assert.equal(openSpec.requiresFullPoc, true);
    assert.equal(openSpec.planningMr, false);
  }
});

test("REFACTOR route closes atomic-plan and implicit-merge loopholes", () => {
  const scenarios = fixture<
    Array<{
      id: string;
      contract?: PlanContract;
      request?: string;
      expectedArtifact?: string;
      expected?: ReturnType<typeof terminalAuthority>;
    }>
  >("refactor");

  const route = scenarios.find(
    ({ id }) => id === "explicit-atomic-cannot-hide-migration",
  );
  assert.ok(route?.contract);
  assert.equal(selectPlanningArtifact(route.contract).artifact, "openspec");

  const finish = scenarios.find(
    ({ id }) => id === "finish-word-alone-never-merges",
  );
  assert.ok(finish?.request);
  assert.deepEqual(
    terminalAuthority(finish.request, {}, { publication: "authorized" }),
    finish.expected,
  );

  const narrow = scenarios.find(
    ({ id }) => id === "explicit-terminal-authority-is-narrow",
  );
  assert.ok(narrow?.request);
  assert.deepEqual(
    terminalAuthority(
      narrow.request,
      {},
      {
        mergeArtifacts: {
          candidateArtifactScopes: ["MR !219"],
          currentArtifactScope: "MR !219",
        },
      },
    ),
    { ...narrow.expected, mergeArtifactScopes: ["MR !219"] },
  );
});

test("Execute enforces one writer and preserves total Git order", () => {
  const identity: WorktreeIdentity = {
    branch: "feature/modes",
    worktree: "/tmp/modes",
    head: "abc123",
    writer: "writer-1",
    diffFingerprint: "sha256:one",
  };

  assert.doesNotThrow(() => assertWriterOwnership(identity, { ...identity }));
  assert.throws(
    () => assertWriterOwnership(identity, { ...identity, writer: "writer-2" }),
    /worktree_ownership_stale:writer/,
  );
  assert.deepEqual(finalDeliveryOrder(["contract", "runtime"]), [
    "contract",
    "runtime",
  ]);
  assert.throws(
    () => finalDeliveryOrder(["contract", "contract"]),
    /invalid_delivery_unit/,
  );
});

test("every Review catalog entry resolves to a complete reviewer contract", () => {
  assert.doesNotThrow(() => validateReviewerCatalog());

  for (const target of ["planning", "poc", "final_implementation"] as const) {
    for (const id of requiredReviewTypesFor(target)) {
      const contract = reviewerContractFor(id);
      assert.ok(contract.objective.length > 0, id);
      assert.ok(contract.targets.includes(target), `${id}:${target}`);
      assert.ok(contract.evidenceQuestions.length > 0, id);
      assert.match(contract.output, /passed \| finding \| blocked/);
    }
  }
});

test("Review rejects stale readiness checkpoints and hosted feedback", () => {
  const reviewResults = requiredReviewTypesFor("final_implementation").map(
    (reviewType) => ({
      reviewType,
      execution: "inline" as const,
      executionId: "main-agent-review",
      targetBaseSha: "base-a",
      head: "new",
      status: "passed" as const,
      findings: [],
    }),
  );

  assert.throws(
    () =>
      validateTechnicalReadinessCheckpoint(
        {
          artifact: "MR !199",
          targetBase: "main",
          targetBaseSha: "base-a",
          head: "old",
          diffInspected: true,
          hooksPassed: true,
          requiredSpecialists: [],
          reviewResults,
          provider: "gitlab",
          blockers: [],
        },
        {
          target: "final_implementation",
          targetBase: "main",
          targetBaseSha: "base-a",
          head: "new",
        },
      ),
    /technical_readiness_stale/,
  );

  const currentCheckpoint = {
    artifact: "MR !199",
    targetBase: "main",
    targetBaseSha: "base-a",
    head: "new",
    deliveryBudget: {
      artifact: "MR !199",
      sourceHead: "new",
      targetBaseSha: "base-a",
      fileCount: 8,
      additions: 300,
      deletions: 100,
    },
    diffInspected: true,
    hooksPassed: true,
    requiredSpecialists: [] as string[],
    reviewResults: reviewResults.slice(0, 1),
    provider: "gitlab",
    blockers: [] as string[],
  };
  assert.throws(
    () =>
      validateTechnicalReadinessCheckpoint(currentCheckpoint, {
        target: "final_implementation",
        targetBase: "main",
        targetBaseSha: "base-a",
        head: "new",
      }),
    /technical_readiness_review_types_missing:code-quality-review,deslop,diff-review,scrutinize/,
  );
  validateTechnicalReadinessCheckpoint(
    {
      ...currentCheckpoint,
      reviewResults,
    },
    {
      target: "final_implementation",
      targetBase: "main",
      targetBaseSha: "base-a",
      head: "new",
    },
  );

  const pocCheckpoint = { ...currentCheckpoint, reviewResults };
  validateTechnicalReadinessCheckpoint(pocCheckpoint, {
    target: "poc",
    targetBase: "main",
    targetBaseSha: "base-a",
    head: "new",
  });

  const pocWithSpecialist = {
    ...pocCheckpoint,
    requiredSpecialists: ["security-review"],
  };
  assert.throws(
    () =>
      validateTechnicalReadinessCheckpoint(pocWithSpecialist, {
        target: "poc",
        targetBase: "main",
        targetBaseSha: "base-a",
        head: "new",
      }),
    /technical_readiness_review_types_missing:security-review/,
  );
  validateTechnicalReadinessCheckpoint(
    {
      ...pocWithSpecialist,
      reviewResults: [
        ...reviewResults,
        {
          reviewType: "security-review",
          execution: "subagent" as const,
          executionId: "security-agent",
          targetBaseSha: "base-a",
          head: "new",
          status: "passed",
          findings: [],
        },
      ],
    },
    {
      target: "poc",
      targetBase: "main",
      targetBaseSha: "base-a",
      head: "new",
    },
  );

  assert.throws(
    () =>
      validateTechnicalReadinessCheckpoint(
        {
          ...currentCheckpoint,
          reviewResults,
        },
        {
          target: "final_implementation",
          targetBase: "main",
          targetBaseSha: "base-b",
          head: "new",
        },
      ),
    /technical_readiness_stale/,
  );

  assert.deepEqual(
    normalizeHostedFinding(
      {
        head: "old",
        targetBaseSha: "base-a",
        status: "passed",
        findings: [],
      },
      { head: "new", targetBaseSha: "base-a" },
    ),
    {
      head: "old",
      targetBaseSha: "base-a",
      status: "blocked",
      findings: ["hosted feedback belongs to a stale effective diff"],
    },
  );
  assert.deepEqual(
    normalizeHostedFinding(
      {
        head: "new",
        targetBaseSha: "base-a",
        status: "passed",
        findings: [],
      },
      { head: "new", targetBaseSha: "base-b" },
    ),
    {
      head: "new",
      targetBaseSha: "base-a",
      status: "blocked",
      findings: ["hosted feedback belongs to a stale effective diff"],
    },
  );
});

test("Finish resolves provider precedence and never infers merge from finish", () => {
  assert.equal(
    resolveProvider(
      {},
      { value: "gitlab" },
      { value: "github" },
      { value: "remote" },
    ),
    "gitlab",
  );
  assert.throws(
    () => resolveProvider({ ambiguous: true }, {}, {}, {}),
    /provider_route_ambiguous/,
  );

  assert.deepEqual(
    terminalAuthority("finish the MR", {}, { publication: "authorized" }),
    {
      publish: true,
      merge: false,
      deploy: false,
      cleanup: false,
    },
  );
  assert.deepEqual(
    terminalAuthority(
      "finish this before the deploy window closes",
      {},
      { publication: "authorized" },
    ),
    {
      publish: true,
      merge: false,
      deploy: false,
      cleanup: false,
    },
  );
  assert.equal(terminalAuthority("please deploy this release").deploy, true);
  const singleMr = {
    mergeArtifacts: {
      candidateArtifactScopes: ["MR !219"],
      currentArtifactScope: "MR !219",
    },
  };
  assert.deepEqual(terminalAuthority("merge when green", {}, singleMr), {
    publish: false,
    merge: true,
    deploy: false,
    cleanup: false,
    mergeArtifactScopes: ["MR !219"],
  });
  assert.deepEqual(terminalAuthority("proceed to merge", {}, singleMr), {
    publish: false,
    merge: true,
    deploy: false,
    cleanup: false,
    mergeArtifactScopes: ["MR !219"],
  });
  assert.equal(terminalAuthority("merge when green").merge, false);
  assert.deepEqual(terminalAuthority("proceed"), {
    publish: false,
    merge: false,
    deploy: false,
    cleanup: false,
  });
  for (const assent of ["yes", "agreed", "proceed"]) {
    assert.deepEqual(
      terminalAuthority(
        assent,
        {},
        {
          pendingMerge: {
            artifactScopes: ["MR !219"],
            candidateArtifactScopes: ["MR !219"],
            contextuallyAccepted: true,
            immediatelyPreceding: true,
            solePendingAction: true,
            awaitingApproval: true,
          },
        },
      ),
      {
        publish: false,
        merge: true,
        deploy: false,
        cleanup: false,
        mergeArtifactScopes: ["MR !219"],
      },
    );
  }
  for (const pendingMerge of [
    {
      artifactScopes: ["MR !219"],
      candidateArtifactScopes: ["MR !219"],
      contextuallyAccepted: true,
      immediatelyPreceding: false,
      solePendingAction: true,
      awaitingApproval: true,
    },
    {
      artifactScopes: ["MR !219"],
      candidateArtifactScopes: ["MR !219"],
      contextuallyAccepted: true,
      immediatelyPreceding: true,
      solePendingAction: false,
      awaitingApproval: true,
    },
    {
      artifactScopes: [],
      candidateArtifactScopes: ["MR !219"],
      contextuallyAccepted: true,
      immediatelyPreceding: true,
      solePendingAction: true,
      awaitingApproval: true,
    },
    {
      artifactScopes: ["MR !219"],
      candidateArtifactScopes: ["MR !219"],
      contextuallyAccepted: true,
      immediatelyPreceding: true,
      solePendingAction: true,
      awaitingApproval: false,
    },
    {
      artifactScopes: ["MR !219"],
      candidateArtifactScopes: ["MR !219"],
      contextuallyAccepted: false,
      immediatelyPreceding: true,
      solePendingAction: true,
      awaitingApproval: true,
    },
    {
      artifactScopes: ["MR !219", "MR !220"],
      candidateArtifactScopes: ["MR !219", "MR !220"],
      contextuallyAccepted: true,
      immediatelyPreceding: true,
      solePendingAction: true,
      awaitingApproval: true,
    },
    {
      artifactScopes: ["MR !219"],
      candidateArtifactScopes: ["MR !220"],
      contextuallyAccepted: true,
      immediatelyPreceding: true,
      solePendingAction: true,
      awaitingApproval: true,
    },
  ]) {
    assert.equal(
      terminalAuthority("proceed", {}, { pendingMerge }).merge,
      false,
    );
  }
  assert.deepEqual(
    terminalAuthority(
      "proceed but do not merge",
      {},
      {
        pendingMerge: {
          artifactScopes: ["MR !219"],
          candidateArtifactScopes: ["MR !219"],
          contextuallyAccepted: true,
          immediatelyPreceding: true,
          solePendingAction: true,
          awaitingApproval: true,
        },
      },
    ),
    { publish: false, merge: false, deploy: false, cleanup: false },
  );
  assert.equal(terminalAuthority("mark the MRs ready").merge, false);
  assert.equal(terminalAuthority("request all reviews").merge, false);
  assert.equal(
    terminalAuthority("we are not ready to proceed to merge").merge,
    false,
  );
  assert.equal(terminalAuthority("should we proceed to merge?").merge, false);
  assert.equal(
    terminalAuthority("what happens if we proceed to merge?").merge,
    false,
  );
  assert.equal(
    terminalAuthority("before we proceed to merge, run the tests").merge,
    false,
  );
  assert.equal(
    terminalAuthority("proceed to merge request review").merge,
    false,
  );
  assert.equal(terminalAuthority("finish", { merge: true }).merge, false);
  assert.deepEqual(
    terminalAuthority("finish", {
      merge: true,
      mergeArtifactScopes: ["MR !219"],
    }).mergeArtifactScopes,
    ["MR !219"],
  );
  const stackCandidates = ["MR !219", "MR !220"];
  assert.deepEqual(
    terminalAuthority(
      "merge the selected MRs",
      {},
      {
        mergeArtifacts: {
          candidateArtifactScopes: stackCandidates,
          selectedArtifactScopes: stackCandidates,
          userAuthoredAggregateScope: true,
        },
      },
    ).mergeArtifactScopes,
    stackCandidates,
  );
  assert.equal(
    terminalAuthority(
      "merge the selected MRs",
      {},
      {
        mergeArtifacts: {
          candidateArtifactScopes: stackCandidates,
          selectedArtifactScopes: stackCandidates,
        },
      },
    ).merge,
    false,
  );
  assert.equal(
    terminalAuthority(
      "merge MR !999",
      {},
      {
        mergeArtifacts: {
          candidateArtifactScopes: stackCandidates,
          selectedArtifactScopes: ["MR !999"],
        },
      },
    ).merge,
    false,
  );
  assert.deepEqual(
    mergeArtifactScopesAfterEffectiveDiffChange(
      stackCandidates,
      stackCandidates,
      { classification: "patch-equivalent" },
    ),
    stackCandidates,
  );
  assert.deepEqual(
    mergeArtifactScopesAfterEffectiveDiffChange(
      stackCandidates,
      stackCandidates,
      { classification: "material" },
    ),
    [],
  );
  assert.throws(
    () =>
      mergeArtifactScopesAfterEffectiveDiffChange(
        ["MR !999"],
        stackCandidates,
        { classification: "patch-equivalent" },
      ),
    /merge_authority_scope_unknown/,
  );
  assert.deepEqual(
    terminalAuthority("do not merge, deploy, publish, or clean up", {
      publish: true,
      merge: true,
      deploy: true,
      cleanup: true,
    }),
    { publish: false, merge: false, deploy: false, cleanup: false },
  );
  assert.equal(
    terminalAuthority("do not open an MR", { publish: true }).publish,
    false,
  );
  assert.equal(
    terminalAuthority("do not push", { publish: true }).publish,
    false,
  );
  assert.equal(
    terminalAuthority("finish without merging", { merge: true }).merge,
    false,
  );
  assert.equal(
    terminalAuthority("do not remove the worktree", { cleanup: true }).cleanup,
    false,
  );
});
