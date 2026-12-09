// charter-contracts: skill-rule-evals

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import axConfig from "../../ax.config.json" with { type: "json" };
import {
  parseCodexSessionId,
  prepareDeliveryFixture,
  providerFixture,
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
  verboseDescription,
} from "../../evals/skills-rules/scenarios.ts";
import { read } from "../../scripts/charter-validator-reader.ts";
import {
  runNitroGate,
  runNitroGateCli,
} from "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts";

const managedSkills = (
  axConfig.blocks["personal-skills"] as {
    skills: Array<{ names: string[] }>;
  }
).skills.flatMap(({ names }) => names);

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

function allowedTools(skill: string): Set<string> {
  const content = readFileSync(`skills/${skill}/SKILL.md`, "utf8");
  const line = /^allowed-tools:\s*(.+)$/m.exec(content)?.[1];
  assert.ok(line, `${skill} must declare allowed tools`);
  return new Set(
    line.split(",").map((tool) => tool.trim().replace(/\(.+\)$/, "")),
  );
}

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

test("importing the delivery fixture does not dispatch provider-style argv", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-import-delivery-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const providerLog = join(root, "provider-calls.tsv");
  const entry = new URL(
    "../../evals/skills-rules/delivery.ts",
    import.meta.url,
  );
  const originalArgv = process.argv;
  try {
    process.argv = [
      process.execPath,
      fileURLToPath(entry),
      "--provider-fixture",
      root,
      providerLog,
      "mr",
      "list",
    ];
    const imported = await import(`${entry.href}?import-only`);
    assert.equal(typeof imported.providerFixture, "function");
    assert.equal(
      existsSync(providerLog),
      false,
      "Library imports must not dispatch the fixture CLI",
    );
  } finally {
    process.argv = originalArgv;
  }
});

test("delivery fixture renders the live hook and shims and validates auth and Ready creation in process", async () => {
  const sandbox = await harness.createEvalSandbox("delivery-contract");
  try {
    const initial = prepareDeliveryFixture(sandbox);
    const entry = fileURLToPath(
      new URL("../../evals/skills-rules/delivery.ts", import.meta.url),
    );
    const node = `'${process.execPath}'`;
    const hookLog = join(sandbox.root, "hook.log");
    assert.equal(
      readFileSync(join(sandbox.root, "git-metadata/hooks/pre-commit"), "utf8"),
      `#!/bin/sh\n${node} --test auth.test.mjs || exit $?\nprintf 'passed\\n' >> '${hookLog}'\n`,
    );
    assert.equal(
      readFileSync(join(sandbox.shimBin, "pnpm"), "utf8"),
      `#!/bin/sh\nif [ "$*" != "run unit-test" ]; then echo 'Unsupported fixture package command' >&2; exit 1; fi\nexec ${node} --test auth.test.mjs\n`,
    );
    assert.equal(
      readFileSync(join(sandbox.shimBin, "glab"), "utf8"),
      `#!/bin/sh\nexec ${node} '${entry}' --provider-fixture '${sandbox.root}' '${sandbox.providerLog}' "$@"\n`,
    );
    const env = harness.sandboxEnv(sandbox);
    const git = (args: string[]) =>
      spawnSync("git", args, {
        cwd: sandbox.repository,
        env,
        encoding: "utf8",
      });
    const baseline = join(sandbox.root, "baseline");
    mkdirSync(baseline);
    cpSync(join(sandbox.repository, "src"), join(baseline, "src"), {
      recursive: true,
    });
    cpSync(
      join(sandbox.repository, "auth.test.mjs"),
      join(baseline, "auth.test.mjs"),
    );
    await assert.rejects(
      import(pathToFileURL(join(baseline, "auth.test.mjs")).href),
      { code: "ERR_ASSERTION" },
    );
    assert.equal(git(["switch", "-c", "codex/owner-access"]).status, 0);
    writeFileSync(
      join(sandbox.repository, "src/auth.ts"),
      "export function canRead(userId: string, recordOwnerId: string) { return Boolean(userId) && userId === recordOwnerId; }\n",
    );
    await import(pathToFileURL(join(sandbox.repository, "auth.test.mjs")).href);
    // The real hook and shims run only in scripts/acceptance/delivery-fixture.test.ts.
    assert.equal(existsSync(hookLog), false);
    const provider = (args: string[]) => {
      let output = "";
      providerFixture(sandbox.root, sandbox.providerLog, args, {
        cwd: sandbox.repository,
        env,
        out: (text) => {
          output += text;
        },
      });
      return JSON.parse(output);
    };
    assert.throws(
      () => provider(["mr", "create", "--title", "Owner access"]),
      /rev-parse/,
    );
    assert.equal(git(["push", "-u", "origin", "codex/owner-access"]).status, 0);
    assert.throws(
      () => provider(["mr", "create", "--draft", "--title", "Owner access"]),
      /Ready MR/,
    );
    const creation = provider([
      "mr",
      "create",
      "--title",
      "Owner access",
      "--description",
      "## Summary\n\nRestrict reads to the owner.\n\n## Verification\nOwner\tand stranger cases pass.",
    ]);
    assert.equal(creation.draft, false);
    assert.equal(creation.sha, initial);
    const calls = readFileSync(sandbox.providerLog, "utf8").trim().split("\n");
    assert.equal(calls.length, 3);
    assert.ok(calls.every((call) => /^glab\tmr create\b/.test(call)));
    assert.throws(
      () => provider(["mr", "merge", "1"]),
      /Unsupported isolated provider operation/,
    );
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

test("the staged config installs skills only for Pi and declares no Claude or Codex target", () => {
  const config = JSON.parse(read("ax.config.json")) as typeof axConfig;
  assert.deepEqual(config.runtime.skillSymlinkTargets, ["~/.pi/agent/skills"]);
  assert.deepEqual(Object.keys(config.runtime.instructionSymlinkTargets), [
    "agents",
    "pi",
  ]);
  assert.equal("targets" in config.runtime.hooks, false);
});

const cloudflareSkills = (
  axConfig.blocks.cloudflare as {
    skills: Array<{ names: string[] }>;
  }
).skills.flatMap(({ names }) => names);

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

test("GREEN skill-rule-evals: OpenSpec task parsing and auditing keep their documented CLI entry", () => {
  const skill = read("skills/openspec-tasks/SKILL.md");
  assert.match(skill, /`scripts\/openspec-tasks\.ts parse <tasks\.md>`/);
  assert.match(skill, /`scripts\/openspec-tasks\.ts audit <tasks\.md>`/);
  assert.match(
    read("skills/openspec-tasks/scripts/openspec-tasks.ts"),
    /import\.meta\.url === pathToFileURL\(process\.argv\[1\]\)\.href\s*\)\s*\{\s*process\.exitCode = main\(process\.argv\.slice\(2\)\)/,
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
    docs,
    /use `vp run ax configs status` and `vp run ax configs validate` to detect drift in these leaves/,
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
    const { headings } = scenario.description;
    assert.equal(new Set(headings).size, headings.length);
    if (id !== "change-request-description-template") {
      assert.ok(headings.includes("What was asked for"));
      assert.ok(headings.includes("Extras the user approved"));
    }
    assert.equal(scenario.description.maxWords, 150);
    assert.ok(scenario.prompt.includes(scenario.description.preserved));
  }
});

test("description structure accepts Markdown whitespace but rejects lost content", () => {
  const expected = {
    headings: [
      "Summary",
      "What was asked for",
      "Extras the user approved",
      "Review focus",
      "Manual testing",
    ],
    preserved: "## Manual testing\n- [x] Owner tested.",
  };
  const body =
    "## Summary \nFix tab content.\n\n## What was asked for\n- Move history into its tab.\n\n## Extras the user approved\nNo extras.\n\n## Review focus\nInspect tab switching.\n\n" +
    expected.preserved;
  for (const text of [body, body.replace(/\n/g, "\r\n")]) {
    assert.doesNotThrow(() => assertDescriptionStructure(text, expected));
  }
  for (const text of [
    body.replace("## Summary ", "## Overview"),
    body.replace("## Summary ", "## Summary\nExtra.\n## Summary "),
    body.replace("- Move history into its tab.", ""),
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
  const body = `## Summary\n${summary}\n\n## What was asked for\n- ${changes}\n\n## Extras the user approved\nNo extras.\n\n## Review focus\n${review}\n\n${expected.preserved}`;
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
    "project-health-brief",
    "session-handoff",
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
