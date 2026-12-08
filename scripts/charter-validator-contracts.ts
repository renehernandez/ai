import {
  hasBoundEvidence,
  scenarioSyntax,
} from "./charter-validator-evidence.ts";

const charterPath = "rules/agent-development-workflow-charter.md";
const contractHeaderPattern = /^\/\/ charter-contracts: (.+)$/m;
const removalOnlyPolicyPattern =
  /(?:\bremoval-only\b|\btarget-base-to-\s*source-head\b|\bexact-head\s+`diff-review`)/i;
const lifecycleReaderBinding = {
  allowedModules: [
    "node:assert/strict",
    "node:fs",
    "node:path",
    "node:test",
    "../../scripts/charter-validator-reader.ts",
  ],
  forbidDynamicModuleAccess: true,
  kind: "import",
  module: "../../scripts/charter-validator-reader.ts",
  name: "read",
} as const;
const minimalReaderBinding = {
  allowedModules: [
    "node:assert/strict",
    "node:test",
    "../../scripts/charter-validator-reader.ts",
  ],
  forbidDynamicModuleAccess: true,
  kind: "import",
  module: "../../scripts/charter-validator-reader.ts",
  name: "read",
} as const;
const communicationReaderBinding = {
  allowedModules: [
    "node:assert/strict",
    "node:fs",
    "node:test",
    "../../scripts/charter-validator-reader.ts",
  ],
  forbidDynamicModuleAccess: true,
  kind: "import",
  module: "../../scripts/charter-validator-reader.ts",
  name: "read",
} as const;
const charterReaderBinding = {
  allowedModules: [
    "node:assert/strict",
    "node:child_process",
    "node:fs",
    "node:os",
    "node:path",
    "node:test",
    "../../scripts/charter-validate.ts",
    "../../scripts/charter-validator-contracts.ts",
    "../../scripts/charter-validator-reader.ts",
  ],
  forbidDynamicModuleAccess: true,
  kind: "import",
  module: "../../scripts/charter-validator-reader.ts",
  name: "read",
} as const;
const tempSkillValidation = {
  binding: {
    kind: "import",
    module: "../../scripts/skill-validate.ts",
    name: "validateSkillFolder",
  },
  callee: /^withTempSkill$/,
  text: /,\s*\(skillPath\) => validateSkillFolder\(skillPath\),?\s*\)$/,
} as const;
const canonicalRuleOwners = new Set([
  "rules/agent-development-workflow-charter.md",
  "rules/agent-surface-routing.md",
  "rules/ci-infra-and-cloudflare.md",
  "rules/command-and-tools.md",
  "rules/communication.md",
  "rules/confidence.md",
  "rules/dependency-security.md",
  "rules/docs-and-specs.md",
  "rules/fullscript/nitro-review.md",
  "rules/git-and-review.md",
  "rules/handoff-and-resume.md",
  "rules/investigation-and-implementation.md",
  "rules/project-local.md",
  "rules/session-startup.md",
  "rules/testing-and-verification.md",
]);

export type Change = {
  path: string;
  content: string;
  additions: string;
  deleted?: true;
};

const behaviorScenarioContracts = {
  "pi-workflow": {
    principles: ["authority", "canonical-ownership"],
    path: "tests/unit/workflow.test.ts",
    redName: "RED pi-workflow:",
    greenName: "GREEN pi-workflow:",
    owns: (change: Change) =>
      change.path.startsWith("skills/herdr-orchestration/"),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/herdr-orchestration/scripts/workflow.ts",
          name: "dispatchReview",
        },
        callee: /^dispatchReview$/,
      },
      assertion: { callee: /^assert\.rejects$/ },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/herdr-orchestration/scripts/workflow.ts",
          name: "transition",
        },
        callee: /^transition$/,
      },
      assertion: { callee: /^assert\.equal$/ },
    },
  },
  "pi-hosted": {
    principles: ["authority", "canonical-ownership"],
    path: "tests/unit/hosted-probe.test.ts",
    redName: "RED pi-hosted:",
    greenName: "GREEN pi-hosted:",
    owns: (change: Change) =>
      [
        "skills/finish/scripts/hosted-probe.ts",
        "skills/finish/scripts/github-feedback.ts",
      ].includes(change.path),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/finish/scripts/hosted-probe.ts",
          name: "probeHosted",
        },
        callee: /^probeHosted$/,
      },
      assertion: { callee: /^assert\.equal$/ },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/finish/scripts/hosted-probe.ts",
          name: "probeHosted",
        },
        callee: /^probeHosted$/,
      },
      assertion: { callee: /^assert\.equal$/ },
    },
  },
  "pi-config": {
    principles: ["canonical-ownership", "authority"],
    path: "tests/unit/json-config-sync.test.ts",
    redName: "RED pi-config:",
    greenName: "GREEN pi-config:",
    owns: (change: Change) =>
      [
        "scripts/ax.ts",
        "scripts/ax/config-sync.ts",
        "scripts/ax/herdr-templates.ts",
        "scripts/ax/pi-families.ts",
        "scripts/ax/pi-routes.ts",
        "scripts/ax/profile-state.ts",
        "scripts/ax/runtime-sync.ts",
        "scripts/ax/source-snapshot.ts",
        "scripts/ax/json-config.ts",
        "scripts/ax/toml-config.ts",
      ].includes(change.path),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/ax/config-sync.ts",
          name: "syncManagedConfigs",
        },
        callee: /^syncManagedConfigs$/,
      },
      assertion: { callee: /^assert\.throws$/ },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/ax/config-sync.ts",
          name: "syncManagedConfigs",
        },
        callee: /^syncManagedConfigs$/,
      },
      assertion: { callee: /^assert\.(?:equal|deepEqual)$/ },
    },
  },
  "openspec-lifecycle-overlay": {
    principles: ["authority", "canonical-ownership"],
    path: "tests/unit/openspec-lifecycle-overlay-contract.test.ts",
    redName: "RED openspec-lifecycle-overlay:",
    greenName: "GREEN openspec-lifecycle-overlay:",
    owns: (change: Change) =>
      change.path === "scripts/ax/openspec-sync.ts" ||
      /^\.agents\/(?:commands\/opsx\/(?:apply|archive|explore|propose)\.md|skills\/openspec-(?:apply-change|archive-change|explore|propose)\/SKILL\.md)$/.test(
        change.path,
      ),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/ax/openspec-sync.ts",
          name: "normalizeLifecycleOverlay",
        },
        callee: /^normalizeLifecycleOverlay$/,
      },
      assertion: { callee: /^assert\.doesNotMatch$/ },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/ax/openspec-sync.ts",
          name: "lifecycleOverlayValid",
        },
        callee: /^lifecycleOverlayValid$/,
      },
      assertion: { callee: /^assert\.equal$/ },
    },
  },
  "skill-rule-evals": {
    principles: ["authority", "canonical-ownership", "semantic-delivery"],
    path: "tests/unit/skill-rule-eval-contract.test.ts",
    redName: "RED skill-rule-evals:",
    greenName: "GREEN skill-rule-evals:",
    owns: (change: Change) =>
      change.path.startsWith("skills/") ||
      change.path === "ax.config.json" ||
      (change.path.startsWith("rules/") && change.path.endsWith(".md")),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../evals/skills-rules/scenarios.ts",
          name: "simulatedCoverageGap",
        },
        callee: /^simulatedCoverageGap$/,
      },
      assertion: { callee: /^assert\.deepEqual$/, directSourceValue: true },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../evals/skills-rules/scenarios.ts",
          name: "currentManagedSkillCoverageGaps",
        },
        callee: /^currentManagedSkillCoverageGaps$/,
      },
      assertion: { callee: /^assert\.deepEqual$/, directSourceValue: true },
    },
  },
  "skill-portability": {
    principles: ["canonical-ownership"],
    path: "tests/unit/skill-validate.test.ts",
    redName: "RED skill-portability:",
    greenName: "GREEN skill-portability:",
    owns: (change: Change) => change.path === "scripts/skill-validate.ts",
    redEvidence: {
      source: tempSkillValidation,
      assertion: { callee: /^assert\.match$/ },
    },
    greenEvidence: {
      source: tempSkillValidation,
      assertion: { callee: /^assert\.deepEqual$/ },
    },
  },
  "charter-gate": {
    principles: ["canonical-ownership", "progressive-disclosure"],
    path: "tests/unit/agent-workflow-charter.test.ts",
    redName: "RED charter-gate:",
    greenName: "GREEN charter-gate:",
    owns: (change: Change) =>
      change.path === "rules/agent-development-workflow-charter.md" ||
      change.path === "scripts/charter-validate.ts" ||
      change.path === "scripts/charter-range-validate.ts" ||
      change.path.startsWith("scripts/charter-validator-"),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/charter-validate.ts",
          name: "validateCharterFixture",
        },
        callee: /^validateCharterFixture$/,
      },
      assertion: {
        callee: /^assert\.deepEqual$/,
        directSourceValue: true,
        expectedText:
          /^\[\s*["']scripts\/charter-validate\.ts: contract charter-gate requires staged executable RED and GREEN scenarios in tests\/unit\/agent-workflow-charter\.test\.ts["']\s*,?\s*\]$/,
      },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/charter-validate.ts",
          name: "validateCharterRepository",
        },
        callee: /^validateCharterRepository$/,
      },
      assertion: { callee: /^assert\.(?:deepEqual|doesNotThrow)$/ },
    },
  },
  "removal-only-evidence": {
    principles: ["semantic-delivery", "authority"],
    path: "tests/unit/review-workflow-contract.test.ts",
    redName: "RED removal-only-evidence:",
    greenName: "GREEN removal-only-evidence:",
    owns: (change: Change) =>
      change.path.startsWith("skills/review/") ||
      (["rules/docs-and-specs.md", "rules/git-and-review.md"].includes(
        change.path,
      ) &&
        removalOnlyPolicyPattern.test(change.additions)) ||
      ([
        "rules/agent-development-workflow-charter.md",
        "rules/investigation-and-implementation.md",
      ].includes(change.path) &&
        removalOnlyPolicyPattern.test(change.additions)),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/review/scripts/review-contract.ts",
          name: "validateTechnicalReadinessCheckpoint",
        },
        callee: /^validateTechnicalReadinessCheckpoint$/,
      },
      assertion: { callee: /^assert\.throws$/ },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../skills/review/scripts/review-contract.ts",
          name: "validateTechnicalReadinessCheckpoint",
        },
        callee: /^validateTechnicalReadinessCheckpoint$/,
      },
      assertion: { callee: /^assert\.doesNotThrow$/ },
    },
  },
  "simplification-review": {
    principles: ["canonical-ownership", "semantic-delivery"],
    path: "tests/unit/code-simplifier-skill.test.ts",
    redName: "RED simplification-review:",
    greenName: "GREEN simplification-review:",
    owns: (change: Change) => change.path === "skills/code-simplifier/SKILL.md",
    redEvidence: {
      source: {
        binding: minimalReaderBinding,
        callee: /^read$/,
        text: /\(["']skills\/code-simplifier\/SKILL\.md["']\)/,
      },
      assertion: { callee: /^assert\.doesNotMatch$/ },
    },
    greenEvidence: {
      source: {
        binding: minimalReaderBinding,
        callee: /^read$/,
        text: /\(["']skills\/code-simplifier\/SKILL\.md["']\)/,
      },
      assertion: { callee: /^assert\.match$/ },
    },
  },
  "complete-explanations": {
    principles: ["progressive-disclosure", "semantic-delivery"],
    path: "tests/unit/communication-rules.test.ts",
    redName: "RED complete-explanations:",
    greenName: "GREEN complete-explanations:",
    owns: (change: Change) =>
      change.path === ".agents/plans/complete-first-pass-explanations.md" ||
      change.path === "rules/communication.md" ||
      change.path === "rules/confidence.md",
    redEvidence: {
      source: {
        binding: communicationReaderBinding,
        callee: /^read$/,
        text: /\(["']rules\/confidence\.md["']\)/,
      },
      assertion: { callee: /^assert\.doesNotMatch$/ },
    },
    greenEvidence: {
      source: {
        binding: communicationReaderBinding,
        callee: /^read$/,
        text: /\(["']rules\/communication\.md["']\)/,
      },
      assertion: { callee: /^assert\.match$/ },
    },
  },
  "nitro-raw-evidence": {
    principles: ["semantic-delivery", "canonical-ownership"],
    path: "tests/unit/nitro-feedback-gate-script.test.ts",
    redName: "RED nitro-raw-evidence:",
    greenName: "GREEN nitro-raw-evidence:",
    owns: (change: Change) =>
      change.path === "rules/fullscript/nitro-review.md" ||
      (change.path.startsWith("skills/nitro-review-feedback/") &&
        !(
          change.deleted === true &&
          change.path === "skills/nitro-review-feedback/agents/openai.yaml"
        )),
    redEvidence: {
      source: {
        binding: {
          allowedModules: [
            "node:assert/strict",
            "node:test",
            "../../skills/nitro-review-feedback/scripts/gitlab-evidence-collect.ts",
            "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts",
          ],
          forbidDynamicModuleAccess: true,
          kind: "import",
          module:
            "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts",
          name: "runNitroGate",
        },
        callee: /^runNitroGate$/,
        text: /\(\s*["']validate-gitlab-evidence["']/,
      },
      assertion: {
        callee: /^assert\.match$/,
        expectedText: /^\/"gate_outcome": "blocked"\/$/,
      },
    },
    greenEvidence: {
      source: {
        binding: {
          allowedModules: [
            "node:assert/strict",
            "node:test",
            "../../skills/nitro-review-feedback/scripts/gitlab-evidence-collect.ts",
            "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts",
          ],
          forbidDynamicModuleAccess: true,
          kind: "import",
          module:
            "../../skills/nitro-review-feedback/scripts/nitro-feedback-gate-runner.ts",
          name: "runNitroGate",
        },
        callee: /^runNitroGate$/,
        text: /\(\s*["']validate-gitlab-evidence["']/,
      },
      assertion: {
        callee: /^assert\.match$/,
        expectedText: /^\/"gate_outcome": "passed"\/$/,
      },
    },
  },
  "lifecycle-authority": {
    principles: ["authority", "semantic-delivery"],
    path: "tests/unit/agent-workflow-lifecycle.test.ts",
    redName: "RED authority:",
    greenName: "GREEN authority:",
    owns: (change: Change) =>
      [
        "AGENTS.md",
        "instructions/AGENTS.md",
        "rules/project-local.md",
        "automations/cross-repo-agent-docs-health-brief/automation.toml",
        "automations/fillario-bug-opportunities/automation.toml",
        "automations/fillario-refactoring-opportunities/automation.toml",
        "automations/fillario-repo-health-brief/automation.toml",
        "automations/monitor-ship-pr-threads/automation.toml",
      ].includes(change.path) ||
      /^(?:skills\/(?:brainstorming|execute|finish|linear-breakdown|linear-project-overview|linearis|plan)\/|rules\/(?:agent-surface-routing|ci-infra-and-cloudflare|command-and-tools|docs-and-specs|git-and-review|investigation-and-implementation)\.md$)/.test(
        change.path,
      ),
    redEvidence: {
      source: {
        binding: lifecycleReaderBinding,
        callee: /^read$/,
        text: /\(["'](?:rules|skills)\//,
      },
      assertion: { callee: /^assert\.doesNotMatch$/ },
    },
    greenEvidence: {
      source: {
        binding: lifecycleReaderBinding,
        callee: /^read$/,
        text: /\(["'](?:rules|skills)\//,
      },
      assertion: { callee: /^assert\.match$/ },
    },
  },
  "stack-delivery": {
    principles: ["semantic-delivery"],
    path: "tests/unit/agent-workflow-lifecycle.test.ts",
    redName: "RED semantic-delivery:",
    greenName: "GREEN semantic-delivery: stack publication",
    owns: (change: Change) =>
      change.path === "rules/git-and-review.md" ||
      change.path === "rules/investigation-and-implementation.md" ||
      change.path.startsWith("skills/glab-stacked-diffs/"),
    redEvidence: {
      source: {
        binding: lifecycleReaderBinding,
        callee: /^read$/,
        text: /\(["']skills\/glab-stacked-diffs\//,
      },
      assertion: { callee: /^assert\.doesNotMatch$/ },
    },
    greenEvidence: {
      source: {
        binding: lifecycleReaderBinding,
        callee: /^read$/,
        text: /\(["'](?:rules|skills)\//,
      },
      assertion: { callee: /^assert\.match$/ },
    },
  },
  "change-request-owner": {
    principles: ["canonical-ownership", "authority"],
    path: "tests/unit/change-request-create-skill.test.ts",
    redName: "RED change-request-owner:",
    greenName: "GREEN change-request-owner:",
    owns: (change: Change) =>
      (change.path === "ax.config.json" &&
        /(?:change-request-create|github-pr-create|glab-mr-create)/.test(
          change.additions,
        )) ||
      change.path.startsWith("skills/change-request-create/") ||
      change.path.startsWith("skills/github-pr-create/") ||
      change.path.startsWith("skills/glab-mr-create/"),
    redEvidence: {
      source: {
        callee: /\.includes$/,
        text: /(?:github|glab)-(?:pr|mr)-create/,
      },
      assertion: {
        callee: /^assert\.(?:ok|equal)$/,
      },
    },
    greenEvidence: {
      source: {
        binding: minimalReaderBinding,
        callee: /^read$/,
        text: /\(["']skills\/change-request-create\//,
      },
      assertion: { callee: /^assert\.match$/ },
    },
  },
  "hook-registration": {
    principles: ["canonical-ownership", "authority"],
    path: "tests/unit/pi-enforcement.test.ts",
    redName: "RED hook-registration:",
    greenName: "GREEN hook-registration:",
    owns: (change: Change) =>
      change.path === "hooks/README.md" ||
      /^hooks\/pi\/(?:routes\/[^/]+|web-search)\.json$/.test(change.path) ||
      (change.path.startsWith("hooks/") && change.path.endsWith(".ts")) ||
      (change.deleted === true &&
        change.path === "scripts/ax/hook-registration.ts"),
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../hooks/pi/policy.ts",
          name: "toolDenial",
        },
        callee: /^toolDenial$/,
        text: /["']bash["']/,
      },
      assertion: {
        callee: /^assert\.match$/,
        expectedText: /^\/\^(?:Force-push|Deletion) policy:\/u$/,
      },
    },
    greenEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../hooks/pi/policy.ts",
          name: "toolDenial",
        },
        callee: /^toolDenial$/,
        text: /["']bash["']/,
      },
      assertion: { callee: /^assert\.ok$/ },
    },
  },
  "hook-entrypoint": {
    principles: ["canonical-ownership"],
    path: "tests/unit/agent-workflow-charter.test.ts",
    redName: "RED charter-gate:",
    greenName: "GREEN canonical-ownership:",
    owns: (change: Change) =>
      isHookEntrypointSurface(change.path) || change.path === "package.json",
    redEvidence: {
      source: {
        binding: {
          kind: "import",
          module: "../../scripts/charter-validate.ts",
          name: "validateCharterFixture",
        },
        callee: /^validateCharterFixture$/,
      },
      assertion: { callee: /^assert\.(?:ok|deepEqual)$/ },
    },
    greenEvidence: {
      source: {
        binding: charterReaderBinding,
        callee: /^read$/,
        text: /\(["'](?:\.vite-hooks\/pre-commit|vite\.config\.ts|mise\.toml|package\.json)/,
      },
      assertion: { callee: /^assert\.(?:equal|match)$/ },
    },
  },
} as const;

const hookEntrypointSurfacePaths = new Set([
  ".vite-hooks/pre-commit",
  "vite.config.ts",
  "mise.toml",
]);

function isHookEntrypointSurface(path: string): boolean {
  return hookEntrypointSurfacePaths.has(path);
}

export function isPotentialBehaviorSurface(path: string): boolean {
  return (
    path === "AGENTS.md" ||
    path === "ax.config.json" ||
    isHookEntrypointSurface(path) ||
    path === "package.json" ||
    /^(?:instructions|rules|skills|hooks|automations)\//.test(path) ||
    (path.startsWith(".agents/") && !path.startsWith(".agents/plans/")) ||
    path.startsWith("scripts/charter-") ||
    path === "scripts/skill-validate.ts" ||
    /^scripts\/.*(?:(?:agent|skill).*(?:validate|validator)|(?:validate|validator).*(?:agent|skill)).*\.ts$/.test(
      path,
    ) ||
    path === "scripts/ax.ts" ||
    path.startsWith("scripts/ax/") ||
    /^templates\/.*(?:agent|prompt|rubric).*\.(?:md|txt|ya?ml)$/.test(path)
  );
}

export function canonicalOwnerFor(path: string): string | undefined {
  if (path === "AGENTS.md" || path === "instructions/AGENTS.md") {
    return charterPath;
  }
  if (
    path.startsWith("skills/github-pr-create/") ||
    path.startsWith("skills/glab-mr-create/")
  ) {
    return "skills/change-request-create/SKILL.md";
  }
  if (canonicalRuleOwners.has(path)) {
    return path;
  }
  if (path === ".agents/plans/complete-first-pass-explanations.md") {
    return "rules/communication.md";
  }
  if (path.startsWith("rules/")) {
    return undefined;
  }
  const skill = path.match(/^skills\/([^/]+)\//);
  if (skill) {
    return `skills/${skill[1]}/SKILL.md`;
  }
  const localSkill = path.match(/^\.agents\/skills\/([^/]+)\//);
  if (localSkill) {
    return `.agents/skills/${localSkill[1]}/SKILL.md`;
  }
  if (path.startsWith(".agents/commands/")) {
    return path;
  }
  if (path.startsWith(".agents/")) {
    return undefined;
  }
  if (path === "ax.config.json") {
    return "skills/ax-cli/SKILL.md";
  }
  if (isHookEntrypointSurface(path)) {
    return "rules/testing-and-verification.md";
  }
  if (path === "package.json") {
    return "rules/command-and-tools.md";
  }
  if (
    path === "scripts/charter-validate.ts" ||
    path === "scripts/charter-range-validate.ts" ||
    path.startsWith("scripts/charter-validator-")
  ) {
    return charterPath;
  }
  if (path === "scripts/skill-validate.ts") {
    return "skills/writing-skills/SKILL.md";
  }
  if (path === "scripts/ax.ts" || path.startsWith("scripts/ax/")) {
    return "skills/ax-cli/SKILL.md";
  }
  if (path.startsWith("hooks/")) {
    return "rules/command-and-tools.md";
  }
  if (path.startsWith("automations/") || path.startsWith("templates/")) {
    return path;
  }
  return undefined;
}

export function validateBehaviorContractCoverage(
  changes: Change[],
  behaviorChanges: Change[],
  errors: string[],
): void {
  for (const change of behaviorChanges) {
    const contracts = Object.entries(behaviorScenarioContracts).filter(
      ([, contract]) => contract.owns(change),
    );
    if (contracts.length === 0) {
      errors.push(
        `${change.path}: agent-behavior surface has no contract-specific pressure scenario`,
      );
      continue;
    }
    for (const [contractId, contract] of contracts) {
      if (contract.principles.length === 0) {
        errors.push(`${change.path}: contract ${contractId} has no principles`);
        continue;
      }
      const scenario = changes.find(
        (candidate) => candidate.path === contract.path,
      );
      const declared = new Set(
        contractHeaderPattern
          .exec(scenario?.content ?? "")?.[1]
          .split(",")
          .map((value) => value.trim()) ?? [],
      );
      const redScenario = scenarioSyntax(
        scenario?.content ?? "",
        contract.redName,
      );
      const greenScenario = scenarioSyntax(
        scenario?.content ?? "",
        contract.greenName,
      );
      if (
        !scenario ||
        !declared.has(contractId) ||
        !redScenario ||
        !greenScenario ||
        !hasBoundEvidence(redScenario, contract.redEvidence) ||
        !hasBoundEvidence(greenScenario, contract.greenEvidence)
      ) {
        errors.push(
          `${change.path}: contract ${contractId} requires staged executable RED and GREEN scenarios in ${contract.path}`,
        );
      }
    }
  }
}
