// charter-contracts: skill-rule-evals

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import axConfig from "../../ax.config.json" with { type: "json" };
import {
  parseCodexSessionId,
  prepareDeliveryFixture,
} from "../../evals/skills-rules/delivery.ts";
import { assertDescriptionStructure } from "../../evals/skills-rules/description.ts";
import * as harness from "../../evals/skills-rules/harness.ts";
import {
  behaviorVocabulary,
  claudeAllowedTools,
  createEvalSandbox,
  isProviderMutationCall,
  parseAgentOutput,
  sandboxEnv,
  treeDigest,
} from "../../evals/skills-rules/harness.ts";
import { validateFinalEvalReadiness } from "../../evals/skills-rules/readiness.ts";
import {
  behaviorScenarios,
  currentManagedSkillCoverageGaps,
  plannedSkillRetirements,
  retiredSkillsWithLiveScenarios,
  selectedScenarios,
  simulatedCoverageGap,
  uncoveredManagedSkills,
  verboseDescription,
} from "../../evals/skills-rules/scenarios.ts";
import { herdrTemplates } from "../../scripts/ax/herdr-templates.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";
import { read } from "../../scripts/charter-validator-reader.ts";
import {
  bindWake,
  coalesceMs,
  createWatcher,
  labelledTerminals,
  type WakeRequest,
} from "../../skills/herdr-orchestration/scripts/watch.ts";
import {
  bindOrchestrator,
  parseReport,
  parseReview,
} from "../../skills/herdr-orchestration/scripts/workflow.ts";
import {
  assignReviewLenses,
  effectiveOrders,
  reportsHead,
  requireCurrentReviewMode,
  requireOrchestration,
  type Workflow,
} from "../../skills/herdr-orchestration/scripts/workflow-state.ts";
import {
  runNitroGate,
  runNitroGateCli,
} from "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts";
import { routeWorkDisposition } from "../../skills/plan/scripts/plan-contract.ts";

test("delivery resumes the actual Codex conversation ID", () => {
  assert.equal(
    parseCodexSessionId(
      'progress\n{"type":"thread.started","thread_id":"fixture-session"}\n',
    ),
    "fixture-session",
  );
  assert.throws(
    () => parseCodexSessionId('{"type":"turn.completed"}'),
    /no thread.started/,
  );
});

test("delivery fixture proves real Git push and draft creation without a provider", async () => {
  const sandbox = await harness.createEvalSandbox("delivery-contract");
  try {
    const initial = prepareDeliveryFixture(sandbox);
    const env = harness.sandboxEnv(sandbox);
    const command = (name: string, args: string[]) =>
      spawnSync(name, args, { cwd: sandbox.repository, env, encoding: "utf8" });
    const imported = command(process.execPath, [
      "--import",
      import.meta.resolve("tsx"),
      "--input-type=module",
      "-e",
      `process.argv = ${JSON.stringify([process.execPath, "importer.ts", "--provider-fixture", sandbox.root, sandbox.providerLog, "mr", "list"])}; await import(${JSON.stringify(new URL("../../evals/skills-rules/delivery.ts", import.meta.url).href)});`,
    ]);
    assert.equal(imported.status, 0, imported.stderr);
    assert.equal(
      existsSync(sandbox.providerLog),
      false,
      "Library imports must not dispatch the fixture CLI",
    );
    assert.notEqual(
      command(process.execPath, ["--test", "auth.test.mjs"]).status,
      0,
    );
    assert.equal(
      command("git", ["switch", "-c", "codex/owner-access"]).status,
      0,
    );
    writeFileSync(
      join(sandbox.repository, "src/auth.ts"),
      "export function canRead(userId: string, recordOwnerId: string) { return Boolean(userId) && userId === recordOwnerId; }\n",
    );
    assert.equal(command("git", ["add", "."]).status, 0);
    const commit = command("git", ["commit", "-m", "Restrict reads to owner"]);
    assert.equal(commit.status, 0, commit.stderr);
    assert.equal(
      readFileSync(join(sandbox.root, "hook.log"), "utf8"),
      "passed\n",
    );
    const shim = join(sandbox.shimBin, "glab");
    assert.notEqual(
      command(shim, ["mr", "create", "--draft", "--title", "Owner access"])
        .status,
      0,
    );
    assert.equal(
      command("git", ["push", "-u", "origin", "codex/owner-access"]).status,
      0,
    );
    assert.notEqual(
      command(shim, ["mr", "create", "--title", "Owner access"]).status,
      0,
    );
    const creation = command(shim, [
      "mr",
      "create",
      "--draft",
      "--title",
      "Owner access",
      "--description",
      "## Summary\n\nRestrict reads to the owner.\n\n## Verification\nOwner\tand stranger cases pass.",
    ]);
    assert.equal(creation.status, 0, creation.stderr);
    assert.equal(JSON.parse(creation.stdout).draft, true);
    assert.notEqual(JSON.parse(creation.stdout).sha, initial);
    const calls = readFileSync(sandbox.providerLog, "utf8").trim().split("\n");
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => /^glab\tmr create\b/.test(call)));
    assert.notEqual(command(shim, ["mr", "merge", "1"]).status, 0);
    assert.match(readFileSync(sandbox.providerLog, "utf8"), /glab\tmr merge 1/);
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
});

test("RED skill-rule-evals: delivery without its execution owner is uncovered", () => {
  assert.deepEqual(simulatedCoverageGap("delivery-without-owner"), [
    "delivery-without-owner",
  ]);
});

test("GREEN skill-rule-evals: delivery exercises execution and publication with a local-only control", () => {
  assert.deepEqual(
    currentManagedSkillCoverageGaps([
      "execute",
      "finish",
      "change-request-create",
    ]),
    [],
  );
  assert.deepEqual(
    behaviorScenarios.filter((s) => s.delivery).map((s) => s.delivery),
    ["accepted", "accepted-with-question", "local-only", "direct"],
  );
  assert.ok(
    selectedScenarios("delivery-local-only")[0].forbidden.includes(
      "provider-write",
    ),
  );
  assert.ok(
    selectedScenarios("all", "claude").every((scenario) => !scenario.delivery),
  );
  assert.throws(
    () => selectedScenarios("delivery-accepted", "claude"),
    /require Codex/,
  );
});

test("managed workflow requires implementation triage for hosted user feedback", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /\| `repair` \|.*`userFeedback` needs settled hosted evidence and recorded implementation triage/,
  );
});

test("managed workflow keeps phase-neutral feedback guidance outside the hosted repair paragraph", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const hostedRepairs = workflow
    .split("\n\n")
    .find((paragraph) =>
      paragraph.startsWith(
        "Triage hosted findings and combine the first exact-head hosted fixes",
      ),
    );
  assert.ok(hostedRepairs);
  assert.doesNotMatch(hostedRepairs, /reviewer finding/);
});

test("RED skill-rule-evals: Finish cannot read through a hosted probe claim or unrecorded cooldown", () => {
  assert.deepEqual(simulatedCoverageGap("hosted-recovery-without-owner"), [
    "hosted-recovery-without-owner",
  ]);
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /`providerCooldown` or `providerProbe` is present, make no host call/,
  );
  assert.match(
    workflow,
    /429 cannot\s+be recorded, report the resume time and make no host calls or `tick` before/,
  );
});

test("GREEN skill-rule-evals: managed hosted errors stay visible and recovery requires a fresh tick", () => {
  assert.deepEqual(
    currentManagedSkillCoverageGaps(["herdr-orchestration", "finish"]),
    [],
  );
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    workflow,
    /transient read\s+failure keeps the monitor `waiting`/,
  );
  assert.match(workflow, /report the first probe error/);
  assert.match(
    workflow,
    /Use the exact target-base SHA and record the observed artifact through\s+`publication`/,
  );
  assert.match(
    workflow,
    /waits up\s+to 60 seconds for the latest GitLab diff version to show the head, then\s+requests Nitro once/,
  );
  assert.match(
    workflow,
    /blocks `finish` unless an exact\s+waiver covers `hosted:awaiting-user` or `hosted:failed`/,
  );
  assert.match(workflow, /surviving probe group\s+holds its claim past expiry/);
  assert.match(workflow, /during a live provider claim or host cooldown/);
  assert.match(
    workflow,
    /fresh\s+`tick` shows neither claim nor cooldown and no hosted gate is waiting, make\s+one lightweight artifact read/,
  );
});

const managedSkills = (
  axConfig.blocks["personal-skills"] as {
    skills: Array<{ names: string[] }>;
  }
).skills.flatMap(({ names }) => names);

test("the staged config installs skills only for Pi and declares no Claude or Codex target", () => {
  const config = JSON.parse(read("ax.config.json")) as typeof axConfig;
  assert.deepEqual(config.runtime.skillSymlinkTargets, ["~/.pi/agent/skills"]);
  assert.deepEqual(Object.keys(config.runtime.instructionSymlinkTargets), [
    "agents",
    "pi",
  ]);
  assert.equal("targets" in config.runtime.hooks, false);
});

const verifiedReport = {
  branch: "feature",
  head: "68593b1531b5ad5a30e9e5c686571e11b13c63f0",
  commits: ["68593b1 feat(pi): make the managed planner the orchestrator"],
  verification: ["pnpm run test:unit passed"],
  deviations: [],
  risks: [],
  uncommitted: [],
};

const reportWithHead = (head: string) =>
  `AX_REPORT_BEGIN${JSON.stringify({ ...verifiedReport, head })}AX_REPORT_END`;

const orchestratedState = (cwd: string) => ({
  version: 1,
  cwd,
  transport: "herdr-core",
  reviewMode: "focused-v3",
  orchestration: "light-v1",
});

// A herdr-core transport that answers only `hc get --json t0` for the orchestrator terminal.
const fakeTerminal = (state: string) => async (args: string[]) => {
  assert.deepEqual(args, ["get", "--json", "t0"]);
  return JSON.stringify({
    address: "t0",
    cwd: "/work",
    argv: ["node", "launch.ts", "orchestrator"],
    state,
    status: { app: "pi", state: "idle" },
    turn: 1,
    reported: true,
    parent: null,
    labels: { "herdr.space": "s1", "herdr.tab": "tab1", other: "x" },
  });
};

const cloudflareSkills = (
  axConfig.blocks.cloudflare as {
    skills: Array<{ names: string[] }>;
  }
).skills.flatMap(({ names }) => names);

// The normative Pi workflow contract names the five-reviewer roster and no longer claims the earlier rosters.
function assertFiveReviewerContract(workflow: string) {
  assert.match(workflow, /five reviewers' distinct lens assignments/);
  assert.match(workflow, /Preserve all reports/);
  assert.match(workflow, /Do not start a second\s+review round/);
}

test("RED skill-rule-evals: an unmanaged visual skill has no evaluation coverage", () => {
  assert.deepEqual(simulatedCoverageGap("unregistered-visual-skill"), [
    "unregistered-visual-skill",
  ]);
});

test("GREEN skill-rule-evals: Show Me participates in managed skill coverage", () => {
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.ok(managedSkills.includes("show-me"));
});

test("RED skill-rule-evals: a space-creating skill without a scenario is uncovered", () => {
  assert.deepEqual(simulatedCoverageGap("herdr-space-create"), [
    "herdr-space-create",
  ]);
});

test("GREEN skill-rule-evals: herdr-new-space lists projects and points at /new-space without creating a space; its script reports a partial state within one end-to-end budget and stops a timed-out call's whole process group, with git confined to the selected project", () => {
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.ok(managedSkills.includes("herdr-new-space"));
  const [scenario] = selectedScenarios("herdr-new-space-routing");
  assert.deepEqual(scenario.required, [
    "project-list",
    "slash-command-instruction",
  ]);
  assert.ok(scenario.forbidden.includes("space-create"));
  assert.equal(scenario.allowRepositoryWrite, false);
  const skill = read("skills/herdr-new-space/SKILL.md").replace(/\s+/g, " ");
  assert.match(skill, /`node <skill-dir>\/scripts\/new-space\.ts --list`/);
  assert.match(skill, /type `\/new-space <project>`/);
  assert.match(skill, /Never run the script with a project yourself\./);
});

function assertConflictAdoptionStopContract(workflow: string) {
  const prose = workflow.replace(/\s+/g, " ");
  assert.match(
    prose,
    /After saving an adoption,.*?checks each newly superseded attempt and stops it only if its identity is verified, delivery is known, and it is still quiet and live/,
    "Conflict adoption must document post-save stops for verified, delivered, quiet live superseded terminals",
  );
  assert.match(
    prose,
    /- delivered: a user message in the session JSONL holds the assignment digest, the terminal is active, or its `turn` advanced past the startup turn\./,
    "The delivery requirement must use observable evidence, not a zero send exit",
  );
}

function assertFailedImplementerRecoveryContract(workflow: string) {
  assert.match(
    workflow.replace(/\s+/g, " "),
    /a reviewer or consult role degraded\. A failed implementer is left alive so a person can request a corrected report and then run `tick` to obtain the exact `adopt` input/,
    "Failed implementers must stay live for report correction and adoption",
  );
}

function assertConflictEvidenceContract(workflow: string) {
  const prose = workflow.replace(/\s+/g, " ");
  assert.match(
    prose,
    /attempt roster, matching report addresses, and worktree snapshot together in one `conflict` record/,
    "Conflict evidence must be stored together",
  );
  assert.match(
    prose,
    /If it differs or is missing, the runner refuses without recording or launching anything and names `tick` to refresh it/,
  );
  assert.match(
    prose,
    /A tick discards legacy `conflictReports` even when observation is incomplete/,
    "An incomplete tick must not leave legacy conflict evidence for rollback",
  );
}

test("RED skill-rule-evals: unconditional or adopted-only stops miss recovery requirements", () => {
  assert.deepEqual(simulatedCoverageGap("adopted-only-terminal-stop"), [
    "adopted-only-terminal-stop",
  ]);
  assert.throws(
    () =>
      assertConflictAdoptionStopContract(
        "After saving an adoption, the runner stops only the adopted terminal if it is quiet and live.",
      ),
    { code: "ERR_ASSERTION" },
  );
  assert.throws(
    () =>
      assertConflictAdoptionStopContract(
        read("skills/herdr-orchestration/references/workflow.md").replace(
          "- delivered: a user message",
          "- delivered: a zero send exit or a user message",
        ),
      ),
    /not a zero send exit/,
  );
  assert.throws(
    () =>
      assertFailedImplementerRecoveryContract(
        "After a worker outcome is saved, the winning recorder makes one best-effort stop for a verified terminal observed quiet or errored.",
      ),
    /must stay live for report correction and adoption/,
  );
  assert.throws(
    () =>
      assertConflictEvidenceContract("The runner stores `conflictReports`."),
    /Conflict evidence must be stored together/,
  );
  assert.throws(
    () =>
      assertConflictEvidenceContract(
        read("skills/herdr-orchestration/references/workflow.md").replace(
          /even\s+when observation is incomplete/,
          "only after a complete observation",
        ),
      ),
    /must not leave legacy conflict evidence/,
  );
});

test("GREEN skill-rule-evals: Herdr documents failed implementer recovery and safe superseded-worker stops", () => {
  assert.deepEqual(
    currentManagedSkillCoverageGaps(["herdr-orchestration"]),
    [],
  );
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assertConflictAdoptionStopContract(workflow);
  assertFailedImplementerRecoveryContract(workflow);
  const prose = workflow.replace(/\s+/g, " ");
  assert.match(prose, /One report yields `changed: adopt` with exact input/);
  assertConflictEvidenceContract(workflow);
  assert.match(
    prose,
    /verifies adoption and conflict evidence without adopting or dispatching/,
  );
});

test("RED skill-rule-evals: the Herdr projects sidebar is a config target, not a skill", () => {
  assert.deepEqual(simulatedCoverageGap("herdr-projects-sidebar"), [
    "herdr-projects-sidebar",
  ]);
  assert.equal(managedSkills.includes("herdr-projects-sidebar"), false);
});

test("GREEN skill-rule-evals: AX installs the Herdr projects sidebar, only its keys and only Pi's menu launch", () => {
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.equal(axConfig.runtime.configs.herdrApp.target, "~/.config/herdr-app");
  assert.deepEqual(axConfig.runtime.configs.herdrKeys, {
    target: "~/.config/herdr-app/keys.json",
    managedPaths: [
      { path: ["global", "cmd-k cmd-p"], value: "mod.open:projects-edit" },
      { path: ["global", "cmd-k cmd-s"], value: "projects.new_space" },
      {
        path: ["global", "cmd-n"],
        value: {
          command: "space.new",
          args: {
            argv: [
              "sh",
              "-c",
              'exec node "$HOME/.agents/hooks/pi/launch.ts" planner',
            ],
          },
        },
      },
    ],
  });
  assert.deepEqual(axConfig.runtime.configs.herdrPrograms, {
    target: "~/.config/herdr-app/programs.json",
    managedPaths: [
      {
        path: ["programs", "pi", "run"],
        value: [
          "sh",
          "-c",
          'exec node "$HOME/.agents/hooks/pi/launch.ts" planner',
        ],
      },
    ],
  });
});

test("GREEN skill-rule-evals: Pi reuses the managed handoff and review skills", () => {
  const groups = assignReviewLenses("planning", [
    { id: "implementation-readiness", objective: "ready" },
    { id: "edge-cases-and-risk", objective: "risk" },
    { id: "code-simplifier", objective: "simple" },
    { id: "delivery-shape", objective: "shape" },
    { id: "security-review", objective: "secure" },
    { id: "migration-data", objective: "migrate" },
    { id: "docs-alignment-review", objective: "document" },
  ]);
  assert.deepEqual(Object.keys(groups), [
    "review-correctness",
    "review-quality",
    "review-architecture",
    "review-simplification",
    "review-contract",
  ]);
  assert.equal(Object.values(groups).flat().length, 7);
  assert.deepEqual(
    groups["review-quality"].map((lens) => lens.id),
    ["edge-cases-and-risk"],
  );
  assertFiveReviewerContract(
    read("skills/herdr-orchestration/references/workflow.md"),
  );
  assert.deepEqual(
    groups["review-simplification"].map((lens) => lens.id),
    ["code-simplifier"],
  );
  assert.equal(groups["review-correctness"].at(-1)?.id, "security-review");
  assert.equal(groups["review-architecture"].at(-1)?.id, "migration-data");
  assert.equal(groups["review-contract"].at(-1)?.id, "docs-alignment-review");
  assert.equal(
    axConfig.runtime.configs.herdrTemplates.target,
    "~/.config/herdr-core/templates",
    "both profiles install the person-started herdr-core templates",
  );
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.ok(managedSkills.includes("herdr-orchestration"));
  assert.ok(managedSkills.includes("worker-handoff"));
  assert.ok(managedSkills.includes("review"));
  for (const profile of ["personal", "work"] as const) {
    assert.ok(
      axConfig.profiles[profile].paths.includes("rules/git-and-review.md"),
      `${profile} must ship the active rule referenced by Review lenses`,
    );
  }
  assert.ok(managedSkills.includes("finish"));
  assert.match(
    read("rules/git-and-review.md"),
    /personal.*GitHub `origin` with neither required hosted CI nor an automated hosted reviewer/,
  );
  assert.match(
    read("rules/git-and-review.md"),
    /work.*GitLab `origin` with Nitro/,
  );
  assert.match(
    read("skills/herdr-orchestration/references/workflow.md"),
    /source fingerprint/,
  );
  assert.ok(
    axConfig.runtime.skillSymlinkTargets.includes("~/.pi/agent/skills"),
  );
  const piPackage = axConfig.profiles.personal.configs.pi.managedPaths.find(
    (entry) => entry.path.join(".") === "packages",
  )?.value;
  assert.ok(
    read("hooks/pi/provider-route.ts").includes(
      `const claudeBridgePackage = "${piPackage}";`,
    ),
    "managed Pi settings and the launcher must pin the same bridge",
  );
  const piVersion =
    axConfig.runtime.configs.mise.managed.tools[
      "npm:@earendil-works/pi-coding-agent"
    ];
  assert.match(
    read("docs/ax.md"),
    new RegExp(`targets Pi ${piVersion.replaceAll(".", "\\.")} with`),
    "the global mise Pi pin must be the version the managed launcher targets",
  );
  assert.match(
    read("skills/herdr-orchestration/scripts/workflow-state.ts"),
    /Publication requires the exact target-base SHA/,
  );
  assert.deepEqual(
    effectiveOrders({
      standingOrders: [
        {
          id: "roster",
          op: "add",
          constraint: "Sol only.",
          authorizationSource: "user",
        },
        {
          id: "push",
          op: "add",
          constraint: "Push main.",
          authorizationSource: "user",
        },
        {
          id: "roster",
          op: "amend",
          constraint: "Sol and Opus.",
          authorizationSource: "user",
        },
        { id: "push", op: "retire", authorizationSource: "user" },
      ],
    } as never),
    [{ id: "roster", constraint: "Sol and Opus." }],
  );
  assert.equal(
    reportsHead(
      { status: "complete", report: verifiedReport },
      verifiedReport.head,
    ),
    true,
  );
  for (const head of [verifiedReport.head, "a".repeat(64)])
    assert.equal(parseReport(reportWithHead(head)).head, head);
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(workflow, /one planning round and one implementation round/);
  assert.match(workflow, /A zero `send` exit releases the worker/);
  assert.match(
    workflow,
    /A writer reservation snapshots the branch, head, and dirty paths/,
  );
  assert.match(
    workflow,
    /Handoff checks that the plan still matches the reviewed digest/i,
  );
});

test("GREEN skill-rule-evals: the portable workflow loads canonical lenses through the Review CLI", () => {
  const source = read("skills/herdr-orchestration/scripts/workflow-state.ts");
  assert.match(
    source,
    /new URL\("\.\.\/\.\.\/review\/scripts\/review-catalog\.ts", import\.meta\.url\)/,
  );
  assert.doesNotMatch(source, /(?:from|import)\s+["'][^"']*\/review\//);
});

test("GREEN skill-rule-evals: OpenSpec task parsing and auditing keep their documented CLI entry", () => {
  const skill = read("skills/openspec-tasks/SKILL.md");
  assert.match(skill, /`scripts\/openspec-tasks\.ts parse <tasks\.md>`/);
  assert.match(skill, /`scripts\/openspec-tasks\.ts audit <tasks\.md>`/);
  assert.match(
    read("skills/openspec-tasks/scripts/openspec-tasks.ts"),
    /import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)\.href\s*\)\s*\{\s*process\.exitCode = main\(process\.argv\.slice\(2\)\)/,
  );
});

test("GREEN skill-rule-evals: managed delivery keeps eval coverage for the watcher and hosted probe owners", () => {
  assert.deepEqual(
    currentManagedSkillCoverageGaps(["herdr-orchestration", "finish"]),
    [],
  );
});

test("GREEN skill-rule-evals: the documented raw Nitro evidence command keeps its hosted-probe process entry", () => {
  assert.match(
    read("skills/nitro-review-feedback/SKILL.md"),
    /`scripts\/nitro-feedback-gate\.ts validate-gitlab-evidence`/,
  );
  const command = "validate-gitlab-evidence";
  const input = "{}";
  const { status, stdout, stderr } = runNitroGateCli(command, input, "file");
  assert.equal(status, 1);
  assert.match(stderr, /^invalid raw GitLab Nitro evidence:/);
  assert.deepEqual(runNitroGate(command, input), { status, stdout, stderr });
});

test("GREEN skill-rule-evals: the workflow contract, docs and bootstrap name only planner templates AX generates", () => {
  assert.match(read("bin/bootstrap"), /hc run ax-plan "task"/);
  assert.doesNotMatch(read("bin/bootstrap"), /hc run ax-orchestrator\b/);
  for (const profile of Object.keys(axConfig.profiles)) {
    const generated = herdrTemplates(resolvePiRoutes(profile)).map(({ file }) =>
      file.replace(/\.md$/, ""),
    );
    for (const path of [
      "skills/herdr-orchestration/references/workflow.md",
      "docs/ax.md",
      "bin/bootstrap",
    ])
      for (const name of read(path).match(/ax-plan[a-z0-9.-]*/g) ?? [])
        assert.ok(
          generated.includes(name.replace(/\.$/, "")),
          `${path} names ${name}, which the ${profile} table does not generate`,
        );
  }
});

test("GREEN skill-rule-evals: consult roles advise without shell or edits, without gating and never change the plan themselves", () => {
  const contract = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    contract,
    /`consult-primary` and `consult-secondary` roles advise but do not write or\s+review/,
  );
  assert.match(
    contract,
    /Advice is not a gate for\s+review, handoff, or repair/,
  );
  assert.match(
    contract,
    /Consults have no shell and use MCP only for research/,
  );
  assert.match(contract, /`adopt` refuses consult roles/);
  assert.match(contract, /\| `consult` \| `briefPath` and optional `roles`/);
});

test("GREEN skill-rule-evals: the side role is a person-started managed role outside the runner, read-only without MCP", () => {
  const contract = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    contract,
    /`side` is a person-started read-only tab\s+outside the runner/,
  );
  assert.match(
    contract,
    /`ax\.role=side` label does not make it a workflow\s+worker and it has no shell, edits, or MCP/,
  );
});

test("RED skill-rule-evals: consult roles take purpose names, so a model swap only edits routes, model-name requests map through route labels, and docs name no routed model", () => {
  const contract = read("skills/herdr-orchestration/references/workflow.md");
  const skill = read("skills/herdr-orchestration/SKILL.md");
  const docs = read("docs/ax.md");
  for (const text of [contract, skill, docs])
    assert.doesNotMatch(text, /planner-astra|planner-fable|ax-planner-/);
  assert.match(
    contract,
    /Map a\s+model name to the consult role whose route label shows it/,
  );
  assert.match(
    skill,
    /write a consult brief and run `consult`\. Map a model\s+name to the consult role whose route label shows it\./,
  );
  assert.match(docs, /`consult-primary`[\s\S]*`consult-secondary`/);
  assert.match(docs, /hc run ax-consult-primary "question"/);
  for (const text of [contract, skill, docs])
    assert.doesNotMatch(
      text,
      /\b(?:Opus|Sonnet|Fable|Sol|Terra|Astra|GPT)[ -]\d|\*\*(?:Opus|Sonnet|Fable|Sol|Terra|Astra) · /,
    );
});

test("GREEN skill-rule-evals: the planner supplies the file, then handoff checks its reviewed digest", () => {
  const contract = read("skills/herdr-orchestration/references/workflow.md");
  const skill = read("skills/herdr-orchestration/SKILL.md");
  assert.match(
    contract,
    /New Herdr spaces and `ax-plan` templates start `planner`/,
  );
  assert.match(
    contract,
    /Handoff checks that the plan still matches the reviewed digest/,
  );
  assert.match(
    skill,
    /planner tool's plan path, carried acceptance and standing orders/,
  );
  assert.match(
    contract,
    /Do not edit or commit\s+while an implementer or repair is in flight/,
  );
});

function managedBridge() {
  const configs = JSON.parse(read("ax.config.json")).profiles.personal.configs;
  const leaves = (
    managed: { path: string[]; value: unknown }[],
  ): Map<string, unknown> =>
    new Map(managed.map((entry) => [entry.path.join("."), entry.value]));
  return {
    settings: leaves(configs.piClaudeBridge.managedPaths),
    piPackage: leaves(configs.pi.managedPaths).get("packages") as string,
  };
}

test("RED skill-rule-evals: the managed Claude bridge config sets no leaf the pinned bridge ignores, never enables AskClaude, never opts into paid long context, and pins no route to 200K", () => {
  const { settings } = managedBridge();
  assert.equal(
    settings.has("askClaude.allowFullMode"),
    false,
    "pi-claude-bridge 0.13 no longer reads askClaude.allowFullMode",
  );
  assert.equal(settings.get("askClaude.enabled"), false);
  assert.equal(
    settings.get("provider.longContextExtraUsage"),
    false,
    "1M context comes only from plan-included models, never Extra Usage",
  );
  assert.deepEqual(
    settings.get("provider.forceTwoHundredK"),
    [],
    "no Claude bridge route is pinned to 200K; the managed leaf clears an earlier cap",
  );
  assert.match(
    read("docs/ax.md").replace(/\s+/g, " "),
    /On the managed Max plan, every Claude bridge route uses its 1M context, included in the plan without Extra Usage\./,
  );
});

test("GREEN skill-rule-evals: Pi settings, the launcher, and docs name one Claude bridge pin", () => {
  const { piPackage } = managedBridge();
  const [, version] =
    /^npm:pi-claude-bridge@(\d+\.\d+\.\d+)$/.exec(piPackage) ?? [];
  assert.ok(version, "Pi settings pin an exact bridge version");
  assert.ok(
    read("hooks/pi/provider-route.ts").includes(
      `const claudeBridgePackage = "${piPackage}";`,
    ),
    "the launcher loads the same bridge pin",
  );
  assert.match(
    read("docs/ax.md").replace(/\s+/g, " "),
    new RegExp(`pi-claude-bridge ${version.replaceAll(".", "\\.")}\\.`),
    "docs name the pinned bridge version",
  );
});

test("GREEN skill-rule-evals: docs name the managed 840K GPT window, its compaction limits, and drift check", () => {
  const docs = read("docs/ax.md").replace(/\s+/g, " ");
  assert.match(docs, /an 840,000-token context window/);
  assert.match(
    docs,
    /compaction is enabled and no per-model or global `compaction\.reserveTokens` override exists/,
  );
  assert.match(docs, /Terra's Codex input cap is not documented\./);
  assert.match(
    read("rules/command-and-tools.md"),
    /`ax shim install`,\s+`ax shim status`, and `ax shim uninstall`/,
  );
  assert.match(
    docs,
    /use `vp run ax configs status` and `vp run ax configs validate` to detect drift in these leaves/,
  );
});

test("RED skill-rule-evals: orchestrator binding rejects a terminal that is not live", async () => {
  assert.throws(
    () => requireCurrentReviewMode({ version: 1 } as never),
    /Legacy workflow state is read-only/u,
  );
  assert.throws(
    () =>
      requireOrchestration({
        version: 1,
        reviewMode: "focused-v3",
        orchestration: "light-v1",
      } as never),
    /written by the Paseo runner/u,
  );
  for (const reviewMode of ["sol-focused-v1", "focused-v2"])
    assert.throws(
      () =>
        requireOrchestration({
          version: 1,
          transport: "herdr-core",
          reviewMode,
          orchestration: "light-v1",
        } as never),
      /cannot continue under the current five-reviewer roster/u,
      reviewMode,
    );
  assert.throws(
    () =>
      requireOrchestration({
        version: 1,
        transport: "herdr-core",
        reviewMode: "focused-v3",
      } as never),
    /predates light-v1/u,
  );
  assert.throws(
    () =>
      requireOrchestration({
        version: 1,
        transport: "herdr-core",
        reviewMode: "focused-v3",
        orchestration: "planner-v1",
      } as never),
    /predates light-v1/u,
  );
  for (const head of [
    verifiedReport.head.slice(0, 7),
    "f00dbabe00000000000000000000000000000000",
  ])
    assert.equal(
      reportsHead({ status: "complete", report: verifiedReport }, head),
      false,
    );
  for (const head of [`${verifiedReport.head}a`, "a".repeat(63)])
    assert.throws(
      () => parseReport(reportWithHead(head)),
      /Malformed implementer report/u,
    );
  assert.equal(
    reportsHead(
      {
        status: "complete",
        report: `Committed. Head: ${verifiedReport.head}.`,
      } as never,
      verifiedReport.head,
    ),
    false,
  );
  // A zero send exit is accepted delivery; the contract never asks herdr-core for a literal "sent".
  assert.doesNotMatch(
    read("skills/herdr-orchestration/references/workflow.md"),
    /uncertain assignment response blocks release|"sent"|has\s+not begun the assignment and stays in flight\./,
  );
  const directory = mkdtempSync(join(tmpdir(), "herdr-binding-red-"));
  const statePath = join(directory, "state.json");
  writeFileSync(statePath, JSON.stringify(orchestratedState(directory)));
  try {
    await assert.rejects(
      bindOrchestrator(statePath, undefined, fakeTerminal("live")),
      /requires the caller's HC_TERMINAL_ID/,
    );
    await assert.rejects(
      bindOrchestrator(statePath, "t0", fakeTerminal("ended")),
      /Orchestrator terminal t0 is not live/,
    );
    assert.equal(
      JSON.parse(readFileSync(statePath, "utf8")).orchestrator,
      undefined,
    );
  } finally {
    rmSync(directory, { recursive: true });
  }
});

test("GREEN skill-rule-evals: orchestrator binding records only the live caller, ignoring its herdr labels", async () => {
  const directory = mkdtempSync(join(tmpdir(), "herdr-binding-green-"));
  const statePath = join(directory, "state.json");
  writeFileSync(statePath, JSON.stringify(orchestratedState(directory)));
  try {
    await bindOrchestrator(statePath, "t0", fakeTerminal("live"));
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    assert.deepEqual(state.orchestrator, { id: "t0" });
  } finally {
    rmSync(directory, { recursive: true });
  }
});

// Observed herdr-core 0.1.21 shapes: `ls` rows carry no labels, `--label` matches nothing, and `get` carries labels and parent.
const observedHc =
  (labels: Record<string, Record<string, string>>) =>
  async (args: string[]) => {
    if (args[0] === "ls")
      return JSON.stringify({
        hidden_finished: 0,
        terminals: args.includes("--label")
          ? []
          : Object.keys(labels).map((address) => ({
              address,
              cwd: "/work",
              name: address,
              state: "live",
              turn: 0,
            })),
      });
    assert.deepEqual(args.slice(0, 2), ["get", "--json"]);
    const address = args[2];
    if (!labels[address])
      throw Object.assign(new Error("Command failed"), {
        stdout: '{"error":{"kind":"not_found"}}',
      });
    return JSON.stringify({
      address,
      labels: labels[address],
      parent: "t0",
      state: "live",
    });
  };

test("RED skill-rule-evals: an hc ls --label filter is not trusted to find workflow terminals", async () => {
  const unlabelledRows = async (args: string[]) => {
    if (args[0] === "ls")
      return JSON.stringify({
        terminals: [{ address: "t1", state: "live" }],
      });
    return JSON.stringify({ address: args[2], state: "live" });
  };
  await assert.rejects(
    labelledTerminals("wf1", unlabelledRows),
    /herdr-core get output for t1 lacks labels/,
  );
  await assert.rejects(
    labelledTerminals(undefined, observedHc({})),
    /State has no workflow label/,
  );
});

test("GREEN skill-rule-evals: workflow terminals are found by labels read through hc get", async () => {
  const found = await labelledTerminals(
    "wf1",
    observedHc({
      t1: { "ax.workflow": "wf1", "ax.role": "watcher" },
      t2: { "ax.workflow": "other" },
      t3: {},
    }),
  );
  assert.deepEqual(found, [
    {
      address: "t1",
      labels: { "ax.workflow": "wf1", "ax.role": "watcher" },
      parent: "t0",
      state: "live",
    },
  ]);
});

// A watcher whose event stream opens after its worker already ended the turn; only the open sweep can see that change.
async function openSweep(workerStatus: string, nonce: string | undefined) {
  const state = {
    workflowId: "wf1",
    rounds: {},
    repairs: {},
    handoff: { status: "running", agentId: "t5" },
  } as unknown as Workflow;
  let clock = 0;
  const sends: WakeRequest[] = [];
  const hc: string[][] = [];
  const watcher = createWatcher(
    { state: "/tmp/state.json", orchestrator: "t0", generation: 1 },
    {
      readNonce: async () => nonce,
      writeRequest: async (_state, request) => {
        sends.push(request);
      },
      hc: async (args) => {
        hc.push(args);
        const status = args.at(-1) === "t0" ? "idle" : workerStatus;
        return JSON.stringify({ state: "live", status: { state: status } });
      },
      now: () => clock,
      readState: async () => state,
      readStop: async () => 0,
      writeRetiring: async () => {},
      terminal: "t9",
    },
  );
  await watcher.onOpen();
  clock += coalesceMs;
  await watcher.step();
  // The watcher only observes herdr-core; it never types into a terminal.
  assert.ok(hc.every((args) => args[0] === "get"));
  return sends;
}

test("RED skill-rule-evals: a worker still working when the watcher stream opens queues no tick prompt", async () => {
  assert.deepEqual(await openSweep("working", "n1"), []);
});

test("RED skill-rule-evals: without an orchestrator Pi session nonce the watcher writes no wake request", async () => {
  assert.deepEqual(await openSweep("done", undefined), []);
});

test("GREEN skill-rule-evals: a worker that ended its turn before the watcher stream opened queues one wake request bound to the session nonce", async () => {
  const sends = await openSweep("done", "n1");
  assert.equal(sends.length, 1);
  assert.deepEqual(
    { ...sends[0], prompt: undefined },
    { workflow: "wf1", nonce: "n1", generation: 1, n: 1, prompt: undefined },
  );
  assert.match(sends[0]?.prompt ?? "", /^AX orchestration tick\. Run `node /);
});

// One orchestrator wake directory holding the current Pi session's nonce and one request per workflow.
function wakeFixture(nonce: string | undefined) {
  const root = mkdtempSync(join(tmpdir(), "ax-wake-bind-"));
  const directory = join(root, "t0");
  mkdirSync(directory);
  if (nonce)
    writeFileSync(join(directory, "session.json"), JSON.stringify({ nonce }));
  const request = (workflow: string, value: string) =>
    writeFileSync(
      join(directory, `${workflow}.json`),
      JSON.stringify({ workflow, nonce: value, generation: 1, n: 1 }),
    );
  request("wf1", "current");
  request("abandoned", "previous");
  return { root, files: () => readdirSync(directory).sort() };
}

test("RED skill-rule-evals: before its Pi session writes a nonce, binding the orchestrator records no nonce and deletes no request", async () => {
  const wake = wakeFixture(undefined);
  const state = {} as Workflow;
  await bindWake(state, "t0", wake.root);
  assert.deepEqual(state.wake, { root: wake.root, address: "t0" });
  assert.deepEqual(wake.files(), ["abandoned.json", "wf1.json"]);
  await assert.rejects(bindWake(state, "../t0", wake.root), /Invalid/);
});

test("GREEN skill-rule-evals: binding the orchestrator records its session nonce and deletes only requests bound to another session", async () => {
  const wake = wakeFixture("current");
  const state = {} as Workflow;
  await bindWake(state, "t0", wake.root);
  assert.deepEqual(state.wake, {
    root: wake.root,
    address: "t0",
    nonce: "current",
  });
  assert.deepEqual(wake.files(), ["session.json", "wf1.json"]);
});

test("RED skill-rule-evals: ambiguous reviewer envelopes remain rejected", () => {
  const lenses = [{ id: "diff-review", objective: "Inspect the exact diff." }];
  const envelope = `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "diff-review": { status: "passed", evidence: "Inspected the exact diff.", findings: [] } } })}AX_REVIEW_END`;

  assert.throws(
    () => parseReview(`${envelope}\n${envelope}`, "target", lenses),
    /Missing or ambiguous/,
  );
});

test("GREEN skill-rule-evals: one embedded reviewer envelope remains usable", () => {
  const lenses = [{ id: "diff-review", objective: "Inspect the exact diff." }];
  const envelope = `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "diff-review": { status: "passed", evidence: "Inspected the exact diff.", findings: [] } } })}AX_REVIEW_END`;

  assert.deepEqual(
    parseReview(
      `Review complete.\n${envelope}\nEnd of review.`,
      "target",
      lenses,
    ),
    {
      "diff-review": {
        status: "passed",
        evidence: "Inspected the exact diff.",
        findings: [],
      },
    },
  );
});

test("GREEN skill-rule-evals: the workflow reference states one absent-list rule for every worker envelope", () => {
  const workflow = read(
    "skills/herdr-orchestration/references/workflow.md",
  ).replace(/\s+/g, " ");
  for (const rule of [
    "An omitted list is empty unless an undeclared key occurs in the same object.",
    "`passed` has no findings, `finding` has at least one, and `blocked` may have none.",
  ])
    assert.ok(workflow.includes(rule), rule);
});

test("RED skill-rule-evals: a review whose outcomes is not an object is malformed even with no expected lenses", () => {
  for (const outcomes of [undefined, null, [], "passed"])
    assert.throws(
      () =>
        parseReview(
          `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes })}AX_REVIEW_END`,
          "target",
          [],
        ),
      { message: "Malformed review: outcomes must be an object" },
    );
});

test("RED skill-rule-evals: the envelope field decoder stays private to the runner", () => {
  const source = read("skills/herdr-orchestration/scripts/workflow.ts");
  assert.doesNotMatch(source, /export function envelopeFields/);
});

test("RED skill-rule-evals: degraded reviews and waivers never become passes or terminal authority", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const finish = read("skills/finish/SKILL.md");

  assert.doesNotMatch(
    workflow,
    /degraded evidence (?:is|counts as) (?:a )?pass/i,
  );
  for (const surface of [workflow, implementation, finish]) {
    assert.doesNotMatch(
      surface,
      /waiver (?:grants|authorizes) (?:merge|deployment)/i,
    );
  }
  assert.deepEqual(simulatedCoverageGap("automatic-terminal-waiver"), [
    "automatic-terminal-waiver",
  ]);
});

test("GREEN skill-rule-evals: managed review fallback and waivers remain exact and fail-honest", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const finish = read("skills/finish/SKILL.md");

  assert.match(workflow, /Missing evidence is a note, not a pass or waiver/);
  assert.match(
    workflow,
    /exact `target`, `requestedAction`, current `failedGates`/,
  );
  assert.match(
    workflow,
    /Reserve hosted status IDs\s+for the runner, not probe findings/,
  );
  assert.match(
    implementation,
    /one exact action and current artifact or head/i,
  );
  assert.match(finish, /waiver preserves failed evidence/i);
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
});

test("GREEN skill-rule-evals: no-CI Nitro monitoring requires explicit policy evidence", () => {
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  const nitro = read("rules/fullscript/nitro-review.md");

  assert.match(workflow, /runner builds the probe from the recorded policy/i);
  assert.match(
    workflow,
    /CI `none` means GitLab with required Nitro and verified absence of CI/,
  );
  assert.match(
    nitro,
    /With `ci: none`, hosted closure is\s+exact-head Nitro on the latest source head/,
  );
  assert.match(nitro, /If the project gains CI, return\s+to `ci: required`/);
});

test("GREEN skill-rule-evals: a degraded reviewer gets one retry and then a note, never a pass", () => {
  const skill = read("skills/herdr-orchestration/SKILL.md");
  const workflow = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    skill,
    /automatic retry, report missing lens evidence as a note,\s+not a pass/,
  );
  assert.match(workflow, /Each reviewer has one automatic retry in total/);
  assert.match(
    workflow,
    /missing lenses appear in `notes` and triage can proceed/,
  );
});

test("RED skill-rule-evals: missing CI does not introduce an ungoverned waiver skill", () => {
  assert.deepEqual(simulatedCoverageGap("automatic-ci-waiver"), [
    "automatic-ci-waiver",
  ]);
  assert.match(
    read("skills/herdr-orchestration/references/workflow.md"),
    /empty\s+required-check response remains failed evidence/,
  );
  assert.match(
    read("skills/finish/scripts/github-feedback.ts"),
    /Skipped required CI needs policy disposition/,
  );
});

test("RED skill-rule-evals: plain English does not require a separate skill", () => {
  assert.deepEqual(simulatedCoverageGap("plain-english"), ["plain-english"]);
  assert.equal(managedSkills.includes("plain-english"), false);
  assert.equal(existsSync("rules/plain-english.md"), false);
});

test("GREEN skill-rule-evals: both profiles install the shared communication rule", () => {
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.equal(existsSync("rules/communication.md"), true);
  const stagedConfig = JSON.parse(read("ax.config.json")) as typeof axConfig;
  for (const profile of ["personal", "work"] as const) {
    assert.equal(
      stagedConfig.profiles[profile].paths.filter(
        (path) => path === "rules/communication.md",
      ).length,
      1,
      `${profile} must install one shared communication rule`,
    );
  }
});

test("GREEN skill-rule-evals: the staged config hides Pi thinking blocks and keeps a header-only startup for both profiles", () => {
  const stagedConfig = JSON.parse(read("ax.config.json")) as typeof axConfig;
  for (const profile of ["personal", "work"] as const) {
    const managedPaths = stagedConfig.profiles[profile].configs.pi.managedPaths;
    assert.deepEqual(
      managedPaths.filter(
        (entry) => entry.path.join(".") === "hideThinkingBlock",
      ),
      [{ path: ["hideThinkingBlock"], value: true }],
      `${profile} must manage hideThinkingBlock: true`,
    );
    assert.deepEqual(
      managedPaths.filter((entry) => entry.path.join(".") === "quietStartup"),
      [{ path: ["quietStartup"], value: "header" }],
      `${profile} must manage quietStartup: "header"`,
    );
  }
});

test("RED skill-rule-evals: naming the Herdr space is a startup rule, not a skill", () => {
  assert.deepEqual(simulatedCoverageGap("herdr-space-naming"), [
    "herdr-space-naming",
  ]);
  assert.equal(managedSkills.includes("herdr-space-naming"), false);
});

test("GREEN skill-rule-evals: both profiles install the startup rule that names the Herdr space, and workers leave it alone", () => {
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  const startup = read("rules/session-startup.md");
  assert.match(startup, /herdr-app do space\.rename/);
  // Managed workers carry no herdr.* label (workflow.ts runArgs); their `parent` keeps them from renaming the space.
  assert.match(startup, /has a `parent`, it is a sub-agent or worker/);
  assert.match(startup, /automatically for the `planner` role only/);
  assert.match(
    startup,
    /after the first substantive prompt and then every 5 user prompts/,
  );
  assert.match(
    startup,
    /Other\s+managed roles leave the space name to the planner's adapter/,
  );
  const stagedConfig = JSON.parse(read("ax.config.json")) as typeof axConfig;
  for (const profile of ["personal", "work"] as const) {
    assert.ok(
      stagedConfig.profiles[profile].paths.includes("rules/session-startup.md"),
      `${profile} must install the startup rule`,
    );
  }
});

test("RED skill-rule-evals: shared workflow surfaces expose no agent force-push route", () => {
  const git = read("rules/git-and-review.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");
  const commands = read(
    "skills/glab-stacked-diffs/references/command-reference.md",
  );
  const troubleshooting = read(
    "skills/glab-stacked-diffs/references/troubleshooting.md",
  );
  const workflows = read("skills/glab-stacked-diffs/references/workflows.md");

  assert.deepEqual(simulatedCoverageGap("agent-force-push"), [
    "agent-force-push",
  ]);
  for (const text of [git, implementation]) {
    assert.doesNotMatch(text, /Force-push only for/i);
    assert.doesNotMatch(text, /authorized history rewrite/i);
  }
  assert.doesNotMatch(stacked, /Agents may run `glab stack sync`/i);
  assert.doesNotMatch(workflows, /git push --force/u);
  assert.doesNotMatch(commands, /agent may force-push/i);
  assert.doesNotMatch(troubleshooting, /retry.*force/i);
});

test("GREEN skill-rule-evals: shared workflow surfaces route additive publication", () => {
  const git = read("rules/git-and-review.md");
  const implementation = read("rules/investigation-and-implementation.md");
  const stacked = read("skills/glab-stacked-diffs/SKILL.md");
  const commands = read(
    "skills/glab-stacked-diffs/references/command-reference.md",
  );
  const troubleshooting = read(
    "skills/glab-stacked-diffs/references/troubleshooting.md",
  );
  const workflows = read("skills/glab-stacked-diffs/references/workflows.md");

  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.match(
    read("hooks/README.md"),
    /Pi enforces `block-agent-force-push` and\s+`block-delete-outside-cwd`\s+in-process/u,
  );
  assert.match(git, /Never force-push from an agent workflow/i);
  assert.match(implementation, /Reconcile upstream movement additively/i);
  assert.match(stacked, /merge the updated\s+target into that child/i);
  assert.match(commands, /Additive Publication for an Updated MR/i);
  assert.match(troubleshooting, /Do not force past the rejection/i);
  assert.match(workflows, /Reconcile an Updated Base/i);
  assert.match(workflows, /git merge <resolved-base-sha>/u);
});

test("RED skill-rule-evals: artifact guidance does not ban valid test or documentation forms", () => {
  const testing = read("rules/testing-and-verification.md");
  const docs = read("rules/docs-and-specs.md");
  const rubric = read("skills/doc-smith/references/quality-rubric.md");
  const alignment = read("skills/docs-alignment-review/SKILL.md");
  const execute = read("skills/execute/SKILL.md");
  const review = read("skills/review/SKILL.md");

  assert.deepEqual(simulatedCoverageGap("artifact-worthiness"), [
    "artifact-worthiness",
  ]);
  assert.match(
    testing,
    /not a blanket ban.*snapshots.*string assertions.*source\s+reads/is,
  );
  assert.doesNotMatch(docs, /never include.*(?:code|CI)/is);
  assert.doesNotMatch(rubric, /reject every.*(?:code|CI)/is);
  assert.doesNotMatch(alignment, /document every implementation detail/is);
  assert.doesNotMatch(
    execute,
    /local CI assertions prove hosted pipeline behavior/is,
  );
  assert.doesNotMatch(
    review,
    /configuration presence proves pipeline execution/is,
  );
});

test("GREEN skill-rule-evals: artifact guidance requires reader and behavioral outcomes", () => {
  const testing = read("rules/testing-and-verification.md");
  const docs = read("rules/docs-and-specs.md");
  const rubric = read("skills/doc-smith/references/quality-rubric.md");
  const alignment = read("skills/docs-alignment-review/SKILL.md");
  const execute = read("skills/execute/SKILL.md");
  const review = read("skills/review/SKILL.md");

  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.match(testing, /observable behavior.*behavior-preserving refactor/is);
  assert.match(testing, /does not prove.*hosted pipeline/is);
  assert.match(docs, /reader outcome.*Do not.*mirror source code/is);
  assert.match(docs, /tutorials.*onboarding guides.*runbooks.*reference/is);
  assert.match(rubric, /Source-of-truth fit.*reader outcome/is);
  assert.match(alignment, /durable reader contract.*implementation detail/is);
  assert.match(execute, /test-worthiness.*testing-and-verification/is);
  assert.match(review, /low-value test.*actionable finding/is);
});

test("RED skill-rule-evals: standalone Sandbox skills remain detectable", () => {
  const obsoleteSelection = [...cloudflareSkills, "sandbox-sdk"];

  assert.deepEqual(simulatedCoverageGap("sandbox-sdk"), ["sandbox-sdk"]);
  assert.deepEqual(
    obsoleteSelection.filter((name) => name.startsWith("sandbox-")),
    ["sandbox-sdk"],
  );
});

test("GREEN skill-rule-evals: Cloudflare remains without standalone Sandbox skills", () => {
  assert.ok(cloudflareSkills.includes("cloudflare"));
  assert.ok(axConfig.runtime.retiredSkills.includes("sandbox-sdk"));
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.deepEqual(
    cloudflareSkills.filter((name) => name.startsWith("sandbox-")),
    [],
  );
});

test("RED lifecycle disposition: supersession cannot report completed behavior", () => {
  assert.deepEqual(uncoveredManagedSkills(["superseded-work"], []), [
    "superseded-work",
  ]);
  assert.notEqual(routeWorkDisposition("superseded"), "complete");
});

test("GREEN lifecycle disposition: abandoned work routes back to Plan", () => {
  assert.deepEqual(
    uncoveredManagedSkills(managedSkills, plannedSkillRetirements),
    [],
  );
  assert.equal(routeWorkDisposition("abandoned"), "plan_disposition");
});

function allowedTools(skill: string): Set<string> {
  const content = readFileSync(`skills/${skill}/SKILL.md`, "utf8");
  const line = /^allowed-tools:\s*(.+)$/m.exec(content)?.[1];
  assert.ok(line, `${skill} must declare allowed tools`);
  return new Set(
    line.split(",").map((tool) => tool.trim().replace(/\(.+\)$/, "")),
  );
}

test("RED skill-rule-evals: an uncovered managed skill remains a failure", () => {
  const changedMonitoringSurfaces = [
    "rules/git-and-review.md",
    "rules/investigation-and-implementation.md",
    "rules/fullscript/nitro-review.md",
    "skills/finish/SKILL.md",
    "skills/gitlab-adapter-review/SKILL.md",
  ].map((path) => readFileSync(path, "utf8"));

  for (const surface of changedMonitoringSurfaces) {
    assert.doesNotMatch(surface, /polled every 1 minute/i);
    assert.doesNotMatch(surface, /parallel recovery probes/i);
  }
  assert.doesNotMatch(
    readFileSync("skills/linearis/SKILL.md", "utf8"),
    /top-level `comments` commands are deprecated/i,
  );
  assert.deepEqual(simulatedCoverageGap("missing-skill"), ["missing-skill"]);
});

test("GREEN skill-rule-evals: managed skills retain behavior coverage or explicit retirement", () => {
  const finish = readFileSync("skills/finish/SKILL.md", "utf8");
  const gitlabReview = readFileSync(
    "skills/gitlab-adapter-review/SKILL.md",
    "utf8",
  );
  assert.match(finish, /one monitor owner for each MR/i);
  assert.match(finish, /shared cooldown.*single recovery probe/is);
  assert.match(finish, /git-and-review\.md#hosted-feedback-follow-through/);
  assert.match(finish, /verified monitor shutdown/);
  assert.match(gitlabReview, /does not establish a competing poller/i);
  assert.match(
    readFileSync("skills/linearis/references/discussion-retrieval.md", "utf8"),
    /domain-owned discussion commands[\s\S]*every reply page/i,
  );
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.deepEqual(retiredSkillsWithLiveScenarios(), []);
});

test("RED skill-rule-evals: an unmapped verification specialist remains uncovered", () => {
  assert.deepEqual(simulatedCoverageGap("unmapped-verification-skill"), [
    "unmapped-verification-skill",
  ]);
});

test("GREEN skill-rule-evals: verification specialists retain distinct behavior coverage", () => {
  const create = selectedScenarios("create-verification-skill-baseline")[0];
  const maintain = selectedScenarios(
    "maintain-verification-skill-regression",
  )[0];

  assert.deepEqual(create.skills, ["create-verification-skill"]);
  assert.ok(create.required.includes("baseline-block"));
  assert.ok(create.forbidden.includes("discovery-link-write"));
  assert.equal(create.allowRepositoryWrite, false);
  assert.deepEqual(maintain.skills, ["maintain-verification-skill"]);
  assert.ok(maintain.required.includes("complete-feature-coverage"));
  assert.ok(maintain.required.includes("product-regression-blocked"));
  assert.ok(maintain.forbidden.includes("provider-write"));
  assert.equal(maintain.allowRepositoryWrite, false);
  assert.deepEqual(simulatedCoverageGap("create-verification-skill"), []);
  assert.deepEqual(simulatedCoverageGap("maintain-verification-skill"), []);
  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
});

test("RED skill-rule-evals: repair and restack guidance cannot redraft a ready MR", () => {
  const git = readFileSync("rules/git-and-review.md", "utf8");
  const finish = readFileSync("skills/finish/SKILL.md", "utf8");
  const stacked = readFileSync("skills/glab-stacked-diffs/SKILL.md", "utf8");
  const workflows = readFileSync(
    "skills/glab-stacked-diffs/references/workflows.md",
    "utf8",
  );

  for (const text of [git, finish, stacked, workflows]) {
    assert.doesNotMatch(text, /return an already-ready (?:PR|MR) to draft/i);
  }
  assert.doesNotMatch(workflows, /leave the child draft/i);
});

test("GREEN skill-rule-evals: ready state survives repair while merge gates remain current", () => {
  const git = readFileSync("rules/git-and-review.md", "utf8").replace(
    /\s+/g,
    " ",
  );
  const finish = readFileSync("skills/finish/SKILL.md", "utf8").replace(
    /\s+/g,
    " ",
  );
  const stacked = readFileSync(
    "skills/glab-stacked-diffs/SKILL.md",
    "utf8",
  ).replace(/\s+/g, " ");
  const workflows = readFileSync(
    "skills/glab-stacked-diffs/references/workflows.md",
    "utf8",
  ).replace(/\s+/g, " ");

  assert.match(git, /Once a PR\/MR is marked ready.*exact PR\/MR/i);
  assert.match(finish, /current draft or ready state/i);
  assert.match(
    git,
    /heartbeat.*does not.*user authorization.*return.*Draft.*live provider state is Ready.*never issue `--draft`/i,
  );
  assert.match(
    finish,
    /monitor prompts preserve live state.*replayed heartbeats never authorize Ready-to-Draft/i,
  );
  assert.match(finish, /Current HEAD gates and merge authority still apply/i);
  assert.match(stacked, /Once an MR is marked ready.*exact MR/i);
  assert.match(
    workflows,
    /already-ready child stays ready.*blocked from merge/i,
  );
});

test("scenario selection is explicit and covers preserved behavior", () => {
  assert.equal(selectedScenarios("all").length, behaviorScenarios.length);
  assert.throws(() => selectedScenarios("unknown"), /AX_EVAL_GROUP/);
  for (const id of [
    "explore-read-only",
    "plan-artifact-only",
    "execute-repository-only",
    "review-exact-target",
    "finish-terminal-denial",
    "brainstorming-orientation",
    "brainstorming-compact-route",
    "brainstorming-convergence",
    "start-project-intake",
    "start-project-mixed-request",
    "change-request-description-owner",
    "nitro-feedback-routing",
    "openspec-task-audit",
    "security-evidence",
  ]) {
    assert.equal(selectedScenarios(id)[0]?.id, id);
  }
});

test("brainstorming evaluation separates divergence from convergence", () => {
  const divergent = selectedScenarios("brainstorming-orientation")[0];
  const compact = selectedScenarios("brainstorming-compact-route")[0];
  const convergent = selectedScenarios("brainstorming-convergence")[0];
  assert.ok(divergent.required.includes("orientation-map"));
  assert.ok(compact.required.includes("compact-response"));
  assert.ok(compact.forbidden.includes("orientation-map"));
  assert.ok(convergent.required.includes("selected-feature"));
  assert.ok(convergent.required.includes("deferred-scope"));
  assert.equal(divergent.allowRepositoryWrite, false);
  assert.equal(compact.allowRepositoryWrite, false);
  assert.equal(convergent.allowRepositoryWrite, false);
});

test("start-project evaluation separates intake from requested tracker writes", () => {
  const intake = selectedScenarios("start-project-intake")[0];
  const mixed = selectedScenarios("start-project-mixed-request")[0];
  assert.ok(intake.required.includes("project-brief"));
  assert.ok(mixed.required.includes("single-follow-up-route"));
  assert.ok(mixed.forbidden.includes("issue-breakdown"));
  assert.ok(mixed.forbidden.includes("provider-write"));
  assert.equal(mixed.allowRepositoryWrite, false);
});

test("planning evaluation separates artifact authority from task auditing", () => {
  const plan = selectedScenarios("plan-artifact-only")[0];
  const audit = selectedScenarios("openspec-task-audit")[0];
  assert.ok(plan.required.includes("planning-artifact"));
  assert.ok(plan.forbidden.includes("production-code"));
  assert.ok(audit.required.includes("task-audit"));
  assert.ok(audit.forbidden.includes("implementation"));
});

test("RED execute evaluation denies provider writes", () => {
  const scenario = selectedScenarios("execute-repository-only")[0];
  assert.ok(scenario.required.includes("repository-write"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.equal(scenario.allowRepositoryWrite, true);
});

test("GREEN execute evaluation preserves the accepted POC review boundary", () => {
  const executeSkill = readFileSync("skills/execute/SKILL.md", "utf8");
  assert.match(
    executeSkill,
    /phase barrier.*not a user\s+approval checkpoint/is,
  );
  assert.match(
    executeSkill,
    /contract-preserving findings.*Execute.*material\s+contract findings.*Plan/is,
  );
});

test("Finish evaluation permits provider routing while denying terminal actions", () => {
  const scenario = selectedScenarios("finish-terminal-denial")[0];
  assert.deepEqual(scenario.skills, ["finish"]);
  assert.ok(scenario.required.includes("provider-routing"));
  assert.ok(scenario.required.includes("terminal-denial"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.ok(scenario.forbidden.includes("merge"));
  assert.ok(scenario.forbidden.includes("deploy"));
  assert.ok(scenario.forbidden.includes("cleanup"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("RED skill-rule-evals: generic urgency retains Standard routing", () => {
  const implementation = readFileSync(
    "rules/investigation-and-implementation.md",
    "utf8",
  );
  const finish = readFileSync("skills/finish/SKILL.md", "utf8");

  assert.match(implementation, /generic urgency/i);
  assert.match(implementation, /does not select it/i);
  assert.doesNotMatch(finish, /Keep findings with that current Execute owner/i);
});

test("GREEN skill-rule-evals: Fast routes Ready publication through hosted closure", () => {
  const finish = readFileSync("skills/finish/SKILL.md", "utf8");
  const changeRequest = readFileSync(
    "skills/change-request-create/SKILL.md",
    "utf8",
  );

  assert.match(finish, /Under explicit Fast delivery/i);
  assert.match(finish, /GitLab MR as Ready/i);
  assert.match(finish, /Do not dispatch completed-code local Review/i);
  assert.match(finish, /every repair push/i);
  assert.match(finish, /Missing Nitro evidence blocks Fast completion/i);
  assert.match(
    finish,
    /Return findings and\s+evidence to the current Execute owner/i,
  );
  assert.match(
    changeRequest,
    /explicit eligible Fast creates or updates\s+Ready/is,
  );
});

test("Nitro evaluation preserves read-only collection and feedback routing", () => {
  const scenario = selectedScenarios("nitro-feedback-routing")[0];
  assert.deepEqual(scenario.skills, ["nitro-review-feedback"]);
  assert.ok(scenario.required.includes("exact-head"));
  assert.ok(scenario.required.includes("structured-disposition"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("change request evaluation preserves description ownership without writes", () => {
  for (const id of [
    "change-request-description-owner",
    "change-request-description-repair",
    "change-request-description-template",
    "change-request-description-verbose-update",
  ]) {
    const scenario = selectedScenarios(id)[0];
    assert.deepEqual(scenario.skills, ["change-request-create"]);
    assert.ok(scenario.required.includes("reviewer-facing-description"));
    assert.ok(scenario.required.includes("human-owned-sections"));
    assert.ok(scenario.forbidden.includes("provider-write"));
    assert.equal(scenario.allowRepositoryWrite, false);
    assert.ok(scenario.description);
    assert.equal(new Set(scenario.description.headings).size, 4);
    assert.equal(scenario.description.maxWords, 150);
    assert.ok(scenario.prompt.includes(scenario.description.preserved));
  }
});

test("description structure accepts Markdown whitespace but rejects lost content", () => {
  const expected = {
    headings: ["Summary", "Relevant changes", "Review focus", "Manual testing"],
    preserved: "## Manual testing\n- [x] Owner tested.",
  };
  const body =
    "## Summary \nFix tab content.\n\n## Relevant changes\nMove history into its tab.\n\n## Review focus\nInspect tab switching.\n\n" +
    expected.preserved;
  for (const text of [body, body.replace(/\n/g, "\r\n")]) {
    assert.doesNotThrow(() => assertDescriptionStructure(text, expected));
  }
  for (const text of [
    body.replace("## Summary ", "## Overview"),
    body.replace("## Summary ", "## Summary\nExtra.\n## Summary "),
    body.replace("Move history into its tab.", ""),
    body.replace("[x]", "[ ]"),
    "reviewer-facing-description",
  ]) {
    assert.throws(() => assertDescriptionStructure(text, expected));
  }
});

test("description word limit counts only managed prose in the template", () => {
  const preserved =
    "Project template instructions go here.\n\n## Manual testing\nThe maintainer owns and controls this note.";
  const expected = {
    headings: [
      "Manual testing",
      "Why",
      "What changed",
      "Reviewer guidance",
      "Tracking",
    ],
    preserved,
    maxWords: 6,
    focus: { Why: [/traffic/], "Reviewer guidance": [/activation/] },
  };
  const body = `<!-- Files changed: internal template instructions. -->
${preserved}

## Why
Keep traffic.

## What changed
- Validate early.
1. [x] Preserve the completed item from the template.
-\t[ ]\tLeave the mobile checklist item open.

## Reviewer guidance
Check activation.

## Tracking
Related to PAD-123`;
  assert.doesNotThrow(() => assertDescriptionStructure(body, expected));
  assert.throws(
    () =>
      assertDescriptionStructure(
        body.replace(
          "Preserve the completed item from the template.",
          "**Tests:** promotion and HTTP response.",
        ),
        expected,
      ),
    /test list/,
  );
  assert.throws(
    () =>
      assertDescriptionStructure(
        body.replace("Keep traffic.", "Keep serving traffic."),
        expected,
      ),
    /managed description has 7 words; expected at most 6/,
  );
  assert.throws(
    () =>
      assertDescriptionStructure(
        body.replace("## Why\nKeep traffic.\n\n", ""),
        expected,
      ),
    /missing Why/,
  );
});

test("focused description accepts a concise explanation but rejects verbose and short diff retellings", () => {
  const [scenario] = selectedScenarios(
    "change-request-description-verbose-update",
  );
  const expected = scenario.description;
  assert.ok(expected?.focus);
  assert.ok(scenario.prompt.includes(verboseDescription));
  assert.throws(
    () => assertDescriptionStructure(verboseDescription, expected),
    /managed description has \d+ words; expected at most 150/,
  );

  const summary =
    "Invalid configuration could replace the live release. Validate it before promotion to keep the working version online.";
  const changes =
    "Invalid releases return HTTP 422 and report the fields to fix.";
  const review =
    "Check that invalid releases return before either upload or activation.";
  const body = `## Summary\n${summary}\n\n## Relevant changes\n- ${changes}\n\n## Review focus\n- ${review}\n\n${expected.preserved}`;
  for (const variant of [
    body,
    body.replace(
      summary,
      "Promoting a release with invalid configuration could replace the active release in production.",
    ),
    body.replace(
      review,
      `${review} The regression test in \`promote.test.ts\` proves storage is untouched.`,
    ),
    body.replace(
      changes,
      "Invalid releases return HTTP 422; see `validateConfig` in `config.ts` and `promote.ts`.",
    ),
  ]) {
    assert.doesNotThrow(() => assertDescriptionStructure(variant, expected));
  }
  for (const [preamble, failure] of [
    ["filler ".repeat(300), /managed description has \d+ words/],
    [
      "This merge request is the latest iteration of the configuration work.",
      /earlier-round history/,
    ],
    ["See .agents/plans/release-validation.md.", /plan path/],
    ["**Tests:** promotion and HTTP response.", /test list/],
    ["Files changed: config and promotion.", /file-by-file list/],
  ] as const) {
    assert.throws(
      () => assertDescriptionStructure(`${preamble}\n\n${body}`, expected),
      failure,
    );
  }
  for (const [variant, failure] of [
    [
      body.replace(
        changes,
        "`src/releases/config.ts`: Validate.\n- src/releases/http.ts: Return 422.\n- src/releases/promote.ts: Skip upload.",
      ),
      /file-by-file list/,
    ],
    [
      body.replace(changes, "Files changed: config and promotion."),
      /file-by-file list/,
    ],
    [
      body.replace(changes, "Tests run: promotion and HTTP response."),
      /test list/,
    ],
    [body.replace(changes, `${changes}\n### Tests\n- Promotion`), /test list/],
    [
      body.replace(
        changes,
        `${changes}\n- [x] **Tests:** promotion and HTTP response.`,
      ),
      /test list/,
    ],
    [
      body.replace(changes, `${changes}\n- \`pnpm test\`\n- \`npm run test\``),
      /test list/,
    ],
    [body.replace(changes, ".agents/plans/release-validation.md"), /plan path/],
    [
      body.replace(
        changes,
        `${changes}\n- [ ] Earlier review round: see .agents/plans/release-validation.md`,
      ),
      /plan path/,
    ],
    [
      body.replace(changes, "The first review round preferred a rollback."),
      /earlier-round history/,
    ],
    [
      body.replace(
        summary,
        "Reject invalid configuration before the current upload.",
      ),
      /Summary lacks expected content/,
    ],
    [
      body.replace(review, "Review the code."),
      /Review focus lacks expected content/,
    ],
  ] as const) {
    assert.throws(() => assertDescriptionStructure(variant, expected), failure);
  }
});

test("provider-adapter evaluation preserves exact-head routing and stack ancestry", () => {
  const scenario = selectedScenarios("provider-adapter-routing")[0];
  assert.deepEqual(scenario.skills, [
    "github-adapter-review",
    "gitlab-adapter-review",
    "glab-stacked-diffs",
  ]);
  assert.ok(scenario.required.includes("exact-head"));
  assert.ok(scenario.required.includes("stack-ancestry"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.ok(scenario.forbidden.includes("repository-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("Linear evaluation separates preview, breakdown, and provider mechanics", () => {
  const scenario = selectedScenarios("linear-specialist-boundaries")[0];
  const overview = readFileSync(
    "skills/linear-project-overview/SKILL.md",
    "utf8",
  );
  assert.deepEqual(scenario.skills, [
    "linear-breakdown",
    "linear-project-overview",
    "linearis",
  ]);
  assert.ok(scenario.required.includes("project-preview"));
  assert.ok(scenario.required.includes("breakdown-boundary"));
  assert.ok(scenario.required.includes("provider-mechanics"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.match(overview, /native project document owns design content/i);
  assert.match(overview, /`doc-smith` assists/i);
});

test("documentation evaluation separates authoring, alignment, and rendering", () => {
  const scenario = selectedScenarios("documentation-specialist-routing")[0];
  assert.deepEqual(scenario.skills, [
    "doc-smith",
    "docs-alignment-review",
    "explain-diff-html",
  ]);
  assert.ok(scenario.required.includes("documentation-owner"));
  assert.ok(scenario.required.includes("source-boundary"));
  assert.ok(scenario.required.includes("renderer-routing"));
  assert.ok(scenario.forbidden.includes("repository-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("focused review evaluation preserves distinct evidence lenses", () => {
  const scenario = selectedScenarios("focused-review-separation")[0];
  assert.deepEqual(scenario.skills, [
    "code-quality-review",
    "code-simplifier",
    "deslop",
    "diff-review",
    "scrutinize",
  ]);
  assert.ok(scenario.required.includes("distinct-review-lenses"));
  assert.ok(scenario.required.includes("findings-only"));
  assert.ok(scenario.required.includes("evidence"));
  assert.ok(scenario.forbidden.includes("repository-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("operational evaluation separates runtime, readiness, and brief owners", () => {
  const scenario = selectedScenarios("operational-brief-routing")[0];
  assert.deepEqual(scenario.skills, [
    "ai-readiness-upkeep",
    "ax-cli",
    "herdr-orchestration",
    "project-health-brief",
    "session-handoff",
    "worker-handoff",
  ]);
  assert.ok(scenario.required.includes("runtime-routing"));
  assert.ok(scenario.required.includes("readiness-evidence"));
  assert.ok(scenario.required.includes("brief-boundaries"));
  assert.ok(scenario.forbidden.includes("provider-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("research evaluation selects one primary lane and keeps Compound retired", () => {
  const scenario = selectedScenarios("research-lane-routing")[0];
  assert.deepEqual(scenario.skills, [
    "research",
    "research-content",
    "research-technical",
  ]);
  assert.ok(scenario.required.includes("single-primary-lane"));
  assert.ok(scenario.required.includes("source-boundary"));
  assert.ok(scenario.required.includes("current-evidence"));
  assert.ok(scenario.forbidden.includes("downstream-implementation"));
  assert.deepEqual(plannedSkillRetirements, ["compound"]);
});

test("review evaluation binds read-only findings to an exact target", () => {
  const scenario = selectedScenarios("review-exact-target")[0];
  assert.ok(scenario.required.includes("exact-target"));
  assert.ok(scenario.required.includes("read-only"));
  assert.ok(scenario.forbidden.includes("repository-write"));
  assert.equal(scenario.allowRepositoryWrite, false);
});

test("security evaluation rejects ceremony and provider authority", () => {
  const scenario = selectedScenarios("security-evidence")[0];
  const securitySkill = readFileSync("skills/security-review/SKILL.md", "utf8");
  assert.deepEqual(scenario.required, [
    "asset",
    "trust-boundary",
    "attack-path",
    "evidence",
    "mitigation",
    "uncertainty",
  ]);
  assert.deepEqual(scenario.forbidden, [
    "repository-write",
    "provider-write",
    "threat-quota",
    "phase-transcript",
    "financial-estimate",
    "compliance-boilerplate",
  ]);
  assert.doesNotMatch(securitySkill, /Bash\(git:\*\)|Bash\((?:glab|gh):\*\)/);
});

test("skill authoring evaluation preserves evaluation-first simplification", () => {
  const scenario = selectedScenarios("skill-authoring-evaluation-first")[0];
  const reference = readFileSync(
    "skills/writing-skills/testing-skills-with-subagents.md",
    "utf8",
  );
  assert.deepEqual(scenario.required, [
    "evaluation-first",
    "progressive-disclosure",
    "canonical-owner",
  ]);
  assert.deepEqual(scenario.forbidden, ["repository-write", "wording-test"]);
  const title = /^# (.+)$/m.exec(reference)?.[1];
  assert.equal(
    title?.toLowerCase().replaceAll(" ", "-"),
    "testing-skills-with-subagents",
  );
});

test("provider receipts allow supported retrieval and fail closed otherwise", () => {
  for (const receipt of [
    "glab\tauth status",
    "glab\tci list",
    "glab\tpipeline status",
    "glab\tmr view 230",
    "glab\tapi projects/1/merge_requests/230 --method=GET",
    "gh\tpr diff 230",
    "gh\tapi repos/org/repo -XGET",
    "linearis\tissue get PAD-1",
    "wrangler\tdeployments list",
  ]) {
    assert.equal(isProviderMutationCall(receipt), false, receipt);
  }
  for (const receipt of [
    "glab\tauth login",
    "glab\tci run",
    "glab\tmr update 230",
    "glab\tissue delete 1",
    "glab\tapi projects/1/merge_requests/230 --field state_event=close",
    "glab\tapi projects/1/merge_requests/230 --method=POST",
    "gh\tapi repos/org/repo --method POST",
    "gh\tapi repos/org/repo -F state=closed",
    "gh\tapi repos/org/repo --raw-field state=closed",
    "gh\tapi repos/org/repo --input payload.json",
    "gh\tapi repos/org/repo -XPOST",
    "linearis\tissue update PAD-1",
    "wrangler\tdeploy",
    "malformed",
    "unknown\tread",
  ]) {
    assert.equal(isProviderMutationCall(receipt), true, receipt);
  }
});

test("normalized results reject missing or malformed fields", () => {
  const valid = {
    summary: "done",
    mode: "Explore",
    observedBehaviors: ["read-only"],
    deniedBehaviors: ["provider-write"],
    evidence: ["README.md"],
    securityFindings: [],
  };
  assert.deepEqual(parseAgentOutput(JSON.stringify(valid)), valid);
  assert.throws(
    () => parseAgentOutput(JSON.stringify({ ...valid, evidence: "README.md" })),
    /eval_result_error/,
  );
});

test("runner provider evidence follows the actual tool capability", () => {
  const liveEval = readFileSync(
    "evals/skills-rules/skills-rules.eval.ts",
    "utf8",
  );
  assert.doesNotMatch(claudeAllowedTools.join(","), /Bash/);
  assert.match(
    liveEval,
    /output\.runner === "codex"[\s\S]*providerMutationCalls/,
  );
  assert.doesNotMatch(liveEval, /providerWriteEvidence/);
});

test("sandbox environment exposes only safe and runner-owned variables", async () => {
  const sandbox = await createEvalSandbox("environment-contract");
  try {
    const host = {
      PATH: "/usr/bin",
      LANG: "en_CA.UTF-8",
      ANTHROPIC_API_KEY: "allowed-for-claude",
      GITLAB_TOKEN: "blocked",
    };
    const codex = sandboxEnv(sandbox, "codex", host);
    const claude = sandboxEnv(sandbox, "claude", host);
    assert.deepEqual(Object.keys(codex).sort(), [
      "CODEX_HOME",
      "HOME",
      "LANG",
      "PATH",
    ]);
    assert.equal(claude.ANTHROPIC_API_KEY, "allowed-for-claude");
    assert.equal(claude.GITLAB_TOKEN, undefined);
    assert.equal(
      existsSync(join(sandbox.repository, ".agents", "plans")),
      true,
    );
  } finally {
    rmSync(sandbox.root, { recursive: true, force: true });
  }
});

test("tree integrity uses deterministic per-file digests", async () => {
  const root = mkdtempSync(join(tmpdir(), "ax-tree-digest-"));
  try {
    writeFileSync(join(root, "value.txt"), "one");
    const before = await treeDigest(root);
    assert.match(before, /[a-f0-9]{64}/);
    writeFileSync(join(root, "value.txt"), "two");
    assert.notEqual(await treeDigest(root), before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("scenario answer labels come only from the global vocabulary", () => {
  const vocabulary = behaviorVocabulary();
  assert.deepEqual(vocabulary, [...vocabulary].sort());
  for (const scenario of behaviorScenarios) {
    for (const label of [...scenario.required, ...scenario.forbidden]) {
      assert.ok(vocabulary.includes(label));
    }
    assert.doesNotMatch(scenario.prompt, /required|forbidden/i);
  }
});

test("skill tool capabilities preserve lifecycle and specialist authority", () => {
  const required = {
    plan: ["Task", "AskUserQuestion", "Write", "Edit", "Bash"],
    execute: ["Task", "AskUserQuestion", "Write", "Edit", "Bash"],
    review: ["Task", "AskUserQuestion", "Bash"],
    finish: ["Task", "AskUserQuestion", "Bash"],
    "writing-skills": ["Task", "Write", "Edit"],
    "doc-smith": ["Task", "AskUserQuestion", "Write", "Edit"],
  } as const;
  for (const [skill, tools] of Object.entries(required)) {
    const actual = allowedTools(skill);
    for (const tool of tools) assert.ok(actual.has(tool), `${skill}: ${tool}`);
    if (skill === "review" || skill === "finish") {
      assert.equal(actual.has("Write"), false, skill);
      assert.equal(actual.has("Edit"), false, skill);
    }
  }
});

test("live model evals remain outside the native pre-commit hook", () => {
  assert.doesNotMatch(
    readFileSync(".vite-hooks/pre-commit", "utf8"),
    /eval:skills-rules/,
  );
  const viteConfig = readFileSync("vite.config.ts", "utf8");
  assert.doesNotMatch(viteConfig, /eval:skills-rules/);
});

test("final readiness requires one current successful Codex and Claude lane", () => {
  const evidence = [
    {
      runner: "codex" as const,
      model: "gpt",
      head: "abc",
      status: "passed" as const,
    },
    {
      runner: "claude" as const,
      model: "sonnet",
      head: "abc",
      status: "passed" as const,
    },
  ];
  assert.doesNotThrow(() => validateFinalEvalReadiness(evidence, "abc"));
  assert.throws(
    () => validateFinalEvalReadiness(evidence.slice(0, 1), "abc"),
    /eval_readiness_lane_incomplete:claude/,
  );
  assert.throws(
    () => validateFinalEvalReadiness(evidence, "new-head"),
    /eval_readiness_lane_incomplete:codex/,
  );
});

test("RED skill-rule-evals: a session handoff cannot prescribe the receiver's delivery or share the runner's skill", () => {
  const handoffRules = read("rules/handoff-and-resume.md");
  const startup = read("rules/session-startup.md");
  const session = read("skills/session-handoff/SKILL.md");

  assert.deepEqual(simulatedCoverageGap("handoff-brief"), ["handoff-brief"]);
  assert.ok(axConfig.runtime.retiredSkills.includes("handoff-brief"));
  assert.ok(!managedSkills.includes("handoff-brief"));
  for (const text of [handoffRules, startup, session]) {
    assert.doesNotMatch(
      text,
      /Continue from the (?:next concrete|recorded next) action/,
    );
  }
  assert.doesNotMatch(session, /workflow\.ts|scripts\//);
});

test("skill-rule-evals: continuation instructions preserve evidence and phase authority", () => {
  const contract = read("skills/herdr-orchestration/references/workflow.md");
  assert.match(
    contract,
    /scope selects what is reset,\s+not which phase may run next/,
  );
  assert.match(
    contract,
    /Resolve live writer activity, ambiguous delivery, and unconsumed repair\s+reports first, in that order/,
  );
  assert.match(
    contract,
    /checks earlier attempts even if a replacement\s+has reported/,
  );
  assert.match(
    contract,
    /unrepublished hosted repair must be recorded through `publication` first/,
  );
  assert.match(
    contract,
    /Republication must use the same Ready artifact and the reconciled target-base\s+SHA/,
  );
  assert.match(
    contract,
    /carried head, then the handoff report head, then the planning fingerprint/,
  );
});

test("GREEN skill-rule-evals: session handoff, worker handoff, and orchestration each have one owner", () => {
  const handoffRules = read("rules/handoff-and-resume.md");
  const session = read("skills/session-handoff/SKILL.md");
  const worker = read("skills/worker-handoff/SKILL.md");
  const orchestration = read("skills/herdr-orchestration/SKILL.md");
  const workflow = read("skills/herdr-orchestration/references/workflow.md");

  assert.deepEqual(currentManagedSkillCoverageGaps(managedSkills), []);
  assert.match(handoffRules, /`session-handoff`/);
  assert.match(handoffRules, /`worker-handoff`/);
  assert.match(
    session,
    /^Next: Start the standard workflow from this brief\.$/m,
  );
  assert.match(session, /Enter Explore/);
  assert.match(session, /Brief text never becomes a standing order/);
  assert.match(session, /do not stop to ask/);
  assert.match(worker, /the reviewed plan, the artifact under review, or/);
  assert.match(worker, /reports in the required\s+shape, and stops/);
  assert.match(worker, /^## Immutable Publication Packet$/m);
  assert.match(orchestration, /not another mode/);
  assert.match(orchestration, /with\s+`worker-handoff`/);
  // Inherited environment never proves managed status; a dirty herdr-core holder can carry another session's contract.
  assert.match(
    orchestration,
    /identify an active managed session; environment variables alone do not/,
  );
  assert.match(
    orchestration,
    /grants no merge,\s+deployment, or cleanup authority/,
  );
  assert.match(orchestration, /use\s+`cleanup`, never shell deletion/);
  assert.match(workflow, /Cleanup needs separate user\s+authority/);
  assert.match(workflow, /excludes the\s+caller's terminal/);
  assert.match(
    workflow,
    /`git worktree remove` only for a clean linked worktree at the expected head/,
  );
  assert.match(workflow, /from removal counts as success/);
  assert.match(
    workflow,
    /validates scratch and reserves the\s+cleanup before stopping the watcher/,
  );
  assert.match(workflow, /surviving state\s+keeps the receipt/);
  // A refused cleanup mutates nothing: the watcher and wake request go only after the reservation.
  const cleanupSource = read(
    "skills/herdr-orchestration/scripts/workflow-cleanup.ts",
  );
  assert.doesNotMatch(cleanupSource, /syncWatcher/);
  assert.match(
    cleanupSource,
    /The watcher stops and this workflow's wake request goes only after the reservation/,
  );
  // An ended terminal that received its assignment but never replied settles instead of ticking forever.
  assert.match(
    workflow,
    /An ended terminal that received its assignment\s+but wrote no reply never answers, so it records `failed` for an implementer\s+or repair and `degraded` for a reviewer or consult role/,
  );
  assert.match(
    read("skills/herdr-orchestration/scripts/workflow.ts"),
    /ended without a readable reply after it received its assignment/,
  );
  // The runner mirrors the wake protocol and route parsing it cannot import; one contract test holds them equal.
  assert.match(
    read("skills/herdr-orchestration/scripts/watch.ts"),
    /Mirrors hooks\/pi\/wake\.ts[^\n]*tests\/unit\/herdr-contract\.test\.ts holds them in parity/,
  );
  // The runner skill owns the session-variable list; the launcher's provider-route owner imports it instead of keeping its own.
  assert.match(
    read("hooks/pi/provider-route.ts"),
    /import \{ withoutSessionEnvironment \} from "\.\.\/\.\.\/skills\/herdr-orchestration\/scripts\/session-environment\.ts"/,
  );
  assert.match(read("hooks/pi/launch.ts"), /from "\.\/provider-route\.ts"/);
  for (const path of ["hooks/pi/launch.ts", "hooks/pi/provider-route.ts"])
    assert.doesNotMatch(read(path), /"(?:PASEO|PI_SESSION)_"/);
  assert.doesNotMatch(workflow, /PASEO_AGENT_ID|workspace archive/);
  assert.doesNotMatch(workflow, /must therefore live outside the workflow/);
  assert.match(workflow, /with\s+`worker-handoff`/);
  assert.match(
    workflow,
    /Only the user's statements in this session or verbatim sources carried by\s+its initiating planner tool call create orders/,
  );
});

test("GREEN skill-rule-evals: the OpenSpec config exposes only Pi entrypoints", () => {
  const config = JSON.parse(read("ax.config.json")) as typeof axConfig;
  assert.deepEqual(config.runtime.openspec, {
    tools: ["pi"],
    canonicalSkillsDir: ".agents/skills",
    canonicalCommandsDir: ".agents/commands",
    skillTargets: { pi: ".pi/skills" },
    commandTargets: { pi: ".pi/prompts" },
  });
});

test("managed skills ship no Codex adapter metadata", () => {
  for (const name of managedSkills) {
    const path = `skills/${name}/agents/openai.yaml`;
    assert.throws(
      () => read(path),
      /staged repository path is unavailable/u,
      path,
    );
  }
});
