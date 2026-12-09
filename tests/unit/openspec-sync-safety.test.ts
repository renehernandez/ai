import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import test, { after } from "node:test";

import {
  gitDirtyPaths,
  inspectOpenSpec,
  normalizeLifecycleOverlay,
  type OpenSpecConfig,
  openspecPaths,
  parseGitPorcelainZ,
  syncOpenSpec,
  validateOpenSpec,
} from "../../scripts/ax/openspec-sync.ts";
import {
  ABSENT_HASH,
  HASH_VERSION,
  hashPath,
  sha256Bytes,
} from "../../scripts/ax/source-snapshot.ts";
import {
  applyTransaction,
  inspectTransactions,
  RECOVERY_SCHEMA_VERSION,
  TransactionInterruption,
} from "../../scripts/ax/transaction-engine.ts";

const workflows = ["propose", "explore", "apply", "archive"];
const skillNames = [
  "openspec-apply-change",
  "openspec-archive-change",
  "openspec-explore",
  "openspec-propose",
];
const commandNames = ["apply.md", "archive.md", "explore.md", "propose.md"];
const applyStates =
  "   **Handle states:**\n   - Otherwise: proceed to implementation\n";
const lifecycleOverlays = {
  "openspec-apply-change": [
    "Execute",
    "after the OpenSpec proposal and POC checkpoint are accepted",
  ],
  "openspec-archive-change": [
    "Execute",
    "Incomplete artifacts or tasks hard-block archival",
  ],
  "openspec-explore": [
    "Explore",
    "It is read-only and must not create or update OpenSpec artifacts",
  ],
  "openspec-propose": [
    "Plan",
    "It may create the selected OpenSpec planning artifacts",
  ],
} as const;

const defaultConfig: OpenSpecConfig = {
  tools: ["pi"],
  schema: "spec-driven",
  profile: "custom",
  delivery: "both",
  workflows,
  canonicalSkillsDir: ".agents/skills",
  canonicalCommandsDir: ".agents/commands",
  skillTargets: { pi: ".pi/skills" },
  commandTargets: { pi: ".pi/prompts" },
};

function withRepository(
  callback: (root: string) => void,
  seed?: "configured",
): void {
  const root = createRepository(seed);
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const fixtures = mkdtempSync(join(tmpdir(), "openspec-sync-fixtures-"));
after(() => rmSync(fixtures, { force: true, recursive: true }));

function createRepository(seed?: "configured"): string {
  const template = join(fixtures, seed ?? "empty");
  if (!existsSync(template)) {
    mkdirSync(template);
    git(template, ["init", "--template="]);
    if (seed === "configured") {
      writeConfiguredInventory(template);
      commitFixture(template);
    }
  }
  const root = mkdtempSync(join(tmpdir(), "openspec-sync-safety-"));
  cpSync(template, root, { recursive: true, verbatimSymlinks: true });
  return root;
}

function git(root: string, args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf-8",
    env: withoutGitRepositoryEnv(),
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function writeProjectConfig(
  root: string,
  content = "schema: spec-driven\n",
): void {
  mkdirSync(join(root, "openspec"), { recursive: true });
  writeFileSync(join(root, "openspec", "config.yaml"), content, "utf-8");
}

function writeConfiguredInventory(root: string): void {
  writeProjectConfig(root);
  const canonicalSkills = join(root, ".agents", "skills");
  for (const name of skillNames) {
    const skillRoot = join(canonicalSkills, name);
    mkdirSync(skillRoot, { recursive: true });
    writeFileSync(
      join(skillRoot, "SKILL.md"),
      managedContent(
        normalizeLifecycleOverlay(
          `---\nname: ${name}\ndescription: Explicit-only developer command. Invoke only when the user explicitly names this OpenSpec adapter or its /opsx command.\n---\n# ${name}\n\n## Explicit Invocation Boundary\n\nDo not infer this adapter from ordinary language. Route ordinary work through the owning lifecycle mode.\n\n<!-- ax-openspec-skill: ${name}; explicit-only -->\n\n${upstreamBody(name)}`,
          name,
        ),
      ),
      "utf-8",
    );
    const linkPath = join(root, ".pi/skills", name);
    mkdirSync(dirname(linkPath), { recursive: true });
    symlinkSync(relative(dirname(linkPath), skillRoot), linkPath);
  }
  const canonicalCommands = join(root, ".agents", "commands", "opsx");
  mkdirSync(canonicalCommands, { recursive: true });
  for (const name of commandNames) {
    const command = name.replace(/\.md$/, "");
    writeFileSync(
      join(canonicalCommands, name),
      managedContent(
        normalizeLifecycleOverlay(
          `# ${name}\n\n<!-- ax-openspec-command: ${name}; explicit-only -->\n<!-- Invoke only as /opsx-${command}; do not infer from ordinary language. -->\n\n${upstreamBody(name)}`,
          name,
        ),
      ),
      "utf-8",
    );
    const commandLink = join(root, ".pi/prompts", `opsx-${name}`);
    mkdirSync(dirname(commandLink), { recursive: true });
    symlinkSync(
      relative(dirname(commandLink), join(canonicalCommands, name)),
      commandLink,
    );
  }
}

function upstreamBody(assetName: string): string {
  if (assetName === "apply.md" || assetName === "openspec-apply-change") {
    return applyStates;
  }
  if (assetName !== "archive.md" && assetName !== "openspec-archive-change") {
    return "";
  }
  return archiveFixture(
    assetName === "archive.md" ? "prompt" : "skill",
  ).replace(/^---\n[\s\S]*?\n---\n/, "");
}

function archiveFixture(form: "skill" | "prompt"): string {
  return readFileSync(
    new URL(`../fixtures/openspec-1.15.0/archive-${form}.txt`, import.meta.url),
    "utf-8",
  );
}

function managedContent(content: string): string {
  const base = `${content.trimEnd()}\n`;
  return `${base}\n<!-- ax-openspec-content-sha256: ${sha256Bytes(base)} -->\n`;
}

test("classifies missing, configured, and partial OpenSpec setup exactly", () => {
  withRepository((root) => {
    mkdirSync(join(root, "openspec"));
    assert.equal(
      inspectOpenSpec({ targetRoot: root, config: defaultConfig }).state,
      "missing",
    );

    writeConfiguredInventory(root);
    const configured = inspectOpenSpec({
      targetRoot: root,
      config: defaultConfig,
    });
    assert.equal(
      configured.state,
      "configured",
      configured.findings.join("\n"),
    );

    rmSync(join(root, ".agents", "skills", "openspec-archive-change"), {
      recursive: true,
    });
    const incomplete = inspectOpenSpec({
      targetRoot: root,
      config: defaultConfig,
    });
    assert.equal(incomplete.state, "partial_repairable");
    assert.match(
      incomplete.findings.join("\n"),
      /openspec_skill_missing:.*openspec-archive-change/,
    );
  });
});

test("requires context for generated inventory without valid config", () => {
  withRepository((root) => {
    mkdirSync(join(root, ".agents", "skills", "openspec-apply-change"), {
      recursive: true,
    });
    const report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_context_required");
    assert.match(report.findings.join("\n"), /missing_openspec_config/);
  });
});

test("reports stale content and harness links as repairable partial state", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const skillRoot = join(root, ".agents", "skills", "openspec-apply-change");
    writeFileSync(
      join(skillRoot, "SKILL.md"),
      "---\nname: openspec-apply-change\ndescription: stale\n---\n",
      "utf-8",
    );
    const skillLink = join(root, ".pi", "skills", "openspec-archive-change");
    rmSync(skillLink);
    mkdirSync(skillLink);

    const report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_repairable");
    assert.match(
      report.findings.join("\n"),
      /openspec_adapter_not_explicit_only:.*openspec-apply-change/,
    );
    assert.match(
      report.findings.join("\n"),
      /openspec_link_not_symlink:.*openspec-archive-change/,
    );
  });
});

test("rejects unknown project schemas and artifact rules", () => {
  withRepository((root) => {
    writeProjectConfig(root, "schema: future-driven\n");
    let report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_context_required");
    assert.match(
      report.findings.join("\n"),
      /openspec_config_unknown_schema: future-driven/,
    );

    writeProjectConfig(
      root,
      "schema: spec-driven\nrules:\n  deployment:\n    - Require rollback\n",
    );
    report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_context_required");
    assert.match(
      report.findings.join("\n"),
      /openspec_config_unknown_rule_artifact: deployment/,
    );
  });
});

test("accepts the documented fail-closed YAML subset", () => {
  withRepository((root) => {
    writeProjectConfig(
      root,
      `"schema": "spec-driven"
'context': >-
  First context line
  continues here
"rules": {}
`,
    );
    let report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_repairable");
    assert.doesNotMatch(
      report.findings.join("\n"),
      /openspec_config_(?:invalid|unknown_field)/,
    );

    writeProjectConfig(
      root,
      `schema: spec-driven
rules:
  "proposal":
    - "Keep the proposal concise"
`,
    );
    report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.doesNotMatch(
      report.findings.join("\n"),
      /openspec_config_(?:invalid|unknown_rule_artifact)/,
    );
  });
});

test("interactive setup previews every resolved configuration field", () => {
  withRepository((root) => {
    const fakeRoot = mkdtempSync(join(tmpdir(), "openspec-preview-bin-"));
    const fakeOpenSpec = join(fakeRoot, "openspec");
    writeFileSync(
      fakeOpenSpec,
      '#!/bin/sh\nif [ "$1" = "--version" ]; then echo "openspec-test 1.0"; fi\n',
      "utf-8",
    );
    chmodSync(fakeOpenSpec, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeRoot}:/usr/bin:/bin`;
    let preview = "";
    try {
      assert.throws(
        () =>
          syncOpenSpec({
            targetRoot: root,
            config: defaultConfig,
            interactive: true,
            confirm: (message) => {
              preview = message;
              return false;
            },
          }),
        /openspec_context_not_confirmed/,
      );
      assert.match(preview, /tools: pi/);
      assert.match(preview, /schema: spec-driven/);
      assert.match(preview, /workflow profile: custom/);
      assert.match(preview, /delivery: both/);
      assert.match(preview, /workflows: propose, explore, apply, archive/);
      assert.match(preview, /project context:/);
      assert.equal(existsSync(join(root, "openspec")), false);
    } finally {
      process.env.PATH = previousPath;
      rmSync(fakeRoot, { force: true, recursive: true });
    }
  });
});

test("config review preserves project context and rules unless explicitly changed", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const configPath = join(root, "openspec", "config.yaml");
    const current = `schema: spec-driven
context: |
  Existing project context
rules:
  proposal:
    - "Keep the proposal concise"
`;
    writeFileSync(configPath, current, "utf-8");
    git(root, ["add", "."]);
    git(root, [
      "-c",
      "user.name=AX Test",
      "-c",
      "user.email=ax@example.test",
      "commit",
      "-m",
      "fixture",
    ]);
    const fakeRoot = mkdtempSync(join(tmpdir(), "openspec-review-bin-"));
    const fakeOpenSpec = join(fakeRoot, "openspec");
    writeFileSync(fakeOpenSpec, generatorScript(), "utf-8");
    chmodSync(fakeOpenSpec, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeRoot}:/usr/bin:/bin`;
    try {
      syncOpenSpec({
        targetRoot: root,
        config: defaultConfig,
        reviewConfig: true,
        acceptConfigChanges: true,
        interactive: false,
      });
      assert.equal(readFileSync(configPath, "utf-8"), current);

      const preview = syncOpenSpec({
        targetRoot: root,
        config: { ...defaultConfig, context: "Reviewed project context" },
        reviewConfig: true,
        interactive: false,
      });
      assert.equal(preview.configReview?.applied, false);
      assert.match(
        preview.configReview?.proposed ?? "",
        /Reviewed project context/,
      );
      assert.match(preview.configReview?.proposed ?? "", /proposal:/);
      assert.equal(readFileSync(configPath, "utf-8"), current);

      const applied = syncOpenSpec({
        targetRoot: root,
        config: { ...defaultConfig, context: "Reviewed project context" },
        reviewConfig: true,
        acceptConfigChanges: true,
        interactive: false,
      });
      assert.equal(applied.configReview?.applied, true);
      const reviewed = readFileSync(configPath, "utf-8");
      assert.match(reviewed, /Reviewed project context/);
      assert.match(reviewed, /proposal:/);
      assert.match(reviewed, /Keep the proposal concise/);
    } finally {
      process.env.PATH = previousPath;
      rmSync(fakeRoot, { force: true, recursive: true });
    }
  });
});

test("detects altered generated bodies and contradictory trigger metadata", () => {
  const root = createRepository();
  try {
    writeConfiguredInventory(root);
    const exploreSkillPath = join(
      root,
      ".agents",
      "skills",
      "openspec-explore",
      "SKILL.md",
    );
    const exploreSkill = readFileSync(exploreSkillPath, "utf-8").replace(
      /\n?<!-- ax-openspec-content-sha256: sha256:[a-f0-9]{64} -->\s*$/,
      "\nUse this flow when the explicitly invoked adapter needs exploration.\n",
    );
    writeFileSync(exploreSkillPath, managedContent(exploreSkill), "utf-8");
    assert.equal(
      inspectOpenSpec({ targetRoot: root, config: defaultConfig }).state,
      "configured",
    );

    const commandPath = join(root, ".agents", "commands", "opsx", "apply.md");
    writeFileSync(
      commandPath,
      readFileSync(commandPath, "utf-8").replace("# apply.md", "# altered"),
      "utf-8",
    );
    let report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_repairable");
    assert.match(
      report.findings.join("\n"),
      /openspec_generated_content_stale:.*apply\.md/,
    );

    const skillPath = join(
      root,
      ".agents",
      "skills",
      "openspec-apply-change",
      "SKILL.md",
    );
    const skill = readFileSync(skillPath, "utf-8")
      .replace(
        /\n?<!-- ax-openspec-content-sha256: sha256:[a-f0-9]{64} -->\s*$/,
        "",
      )
      .replace("description:", "triggers: ordinary language\ndescription:");
    writeFileSync(skillPath, managedContent(skill), "utf-8");
    report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.match(
      report.findings.join("\n"),
      /openspec_adapter_contradictory_trigger:.*openspec-apply-change/,
    );
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("generated lifecycle overlays converge twice and hard-block archive bypasses", () => {
  const root = createRepository("configured");
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const fakeOpenSpec = join(bin, "openspec");
    writeFileSync(fakeOpenSpec, generatorScript(), "utf-8");
    chmodSync(fakeOpenSpec, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    try {
      const first = syncOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.equal(first.status, "synchronized");
      for (const [name, [mode, requiredText]] of Object.entries(
        lifecycleOverlays,
      )) {
        const content = readFileSync(
          join(root, ".agents", "skills", name, "SKILL.md"),
          "utf-8",
        );
        assert.match(content, new RegExp(`ax-openspec-lifecycle: ${mode}`));
        assert.ok(content.includes(requiredText));
      }
      for (const path of [
        ".agents/skills/openspec-archive-change/SKILL.md",
        ".agents/commands/opsx/archive.md",
      ]) {
        const archive = readFileSync(join(root, path), "utf-8");
        assert.doesNotMatch(
          archive,
          /confirm they want to proceed|confirmation to continue|Proceed if user confirms|Archive without syncing|"Cancel".*(?:proceed|"Cancel")|""Cancel""|with warnings|archived with \d+ incomplete|sync (?:was )?skipped/i,
        );
        assert.equal(
          archive.match(/\n {3}- STOP; incomplete work blocks archival\n/g)
            ?.length,
          2,
        );
        assert.match(
          archive,
          /Do not archive unless required delta specs are synchronized\./,
        );
      }
      const second = syncOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.equal(second.status, "current");
      assert.deepEqual(second.changedPaths, []);
      assert.equal(
        validateOpenSpec({ targetRoot: root, config: defaultConfig }).state,
        "configured",
      );
    } finally {
      process.env.PATH = previousPath;
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("rejects unsupported AX tools, delivery, and workflows", () => {
  withRepository((root) => {
    const cases: Array<[OpenSpecConfig, RegExp]> = [
      [{ ...defaultConfig, tools: ["unknown"] }, /unknown_tool: unknown/],
      [{ ...defaultConfig, delivery: "remote" }, /unknown_delivery: remote/],
      [
        { ...defaultConfig, workflows: ["teleport"] },
        /unknown_workflow: teleport/,
      ],
    ];
    for (const [config, expected] of cases) {
      const report = inspectOpenSpec({ targetRoot: root, config });
      assert.equal(report.state, "partial_context_required");
      assert.match(report.findings.join("\n"), expected);
    }
  });
});

test("rejects configured path escapes and symlink-parent escapes", () => {
  withRepository((root) => {
    const escapedConfigs: OpenSpecConfig[] = [
      { ...defaultConfig, canonicalSkillsDir: "../outside" },
      { ...defaultConfig, canonicalCommandsDir: "../outside" },
      {
        ...defaultConfig,
        skillTargets: { ...defaultConfig.skillTargets, codex: "../outside" },
      },
      {
        ...defaultConfig,
        commandTargets: {
          ...defaultConfig.commandTargets,
          claude: "../outside",
        },
      },
    ];
    for (const config of escapedConfigs) {
      const escaped = inspectOpenSpec({ targetRoot: root, config });
      assert.equal(escaped.state, "partial_context_required");
      assert.match(escaped.findings.join("\n"), /openspec_path_escape/);
    }
    const rootTarget = inspectOpenSpec({
      targetRoot: root,
      config: { ...defaultConfig, canonicalSkillsDir: "." },
    });
    assert.match(rootTarget.findings.join("\n"), /openspec_path_invalid/);
    const collision = inspectOpenSpec({
      targetRoot: root,
      config: {
        ...defaultConfig,
        skillTargets: {
          ...defaultConfig.skillTargets,
          codex: ".agents/skills",
        },
      },
    });
    assert.match(collision.findings.join("\n"), /openspec_path_collision/);

    const outside = mkdtempSync(join(tmpdir(), "openspec-outside-"));
    try {
      symlinkSync(outside, join(root, ".agents"));
      const linked = inspectOpenSpec({
        targetRoot: root,
        config: defaultConfig,
      });
      assert.equal(linked.state, "partial_context_required");
      assert.match(
        linked.findings.join("\n"),
        /openspec_symlink_parent_escape/,
      );
      rmSync(join(root, ".agents"));
      mkdirSync(join(root, ".pi"));
      symlinkSync(outside, join(root, ".pi/prompts"));
      assert.throws(
        () => syncOpenSpec({ targetRoot: root, config: defaultConfig }),
        /openspec_symlink_parent_escape:.*\.pi\/prompts/,
      );
    } finally {
      rmSync(outside, { force: true, recursive: true });
    }
  });
});

test("rejects unsafe OpenSpec config parents and non-regular config nodes", () => {
  withRepository((root) => {
    const outside = mkdtempSync(join(tmpdir(), "openspec-config-outside-"));
    try {
      writeFileSync(
        join(outside, "config.yaml"),
        "schema: spec-driven\ncontext: external\n",
        "utf-8",
      );
      symlinkSync(outside, join(root, "openspec"));
      let report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.equal(report.state, "partial_context_required");
      assert.match(report.findings.join("\n"), /openspec_path_parent_symlink/);
      assert.throws(
        () => syncOpenSpec({ targetRoot: root, config: defaultConfig }),
        /openspec_project_paths_invalid/,
      );
      assert.match(
        readFileSync(join(outside, "config.yaml"), "utf-8"),
        /context: external/,
      );

      rmSync(join(root, "openspec"));
      mkdirSync(join(root, "openspec"));
      symlinkSync(
        join(outside, "config.yaml"),
        join(root, "openspec", "config.yaml"),
      );
      report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.match(report.findings.join("\n"), /openspec_path_config_symlink/);

      rmSync(join(root, "openspec", "config.yaml"));
      mkdirSync(join(root, "openspec", "config.yaml"));
      report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.match(
        report.findings.join("\n"),
        /openspec_path_config_not_regular_file/,
      );
    } finally {
      rmSync(outside, { force: true, recursive: true });
    }
  });
});

test("status and validate locate OpenSpec without executing it", () => {
  withRepository((root) => {
    const bin = join(root, "bin");
    const invocationLog = join(root, "openspec-invocations.log");
    mkdirSync(bin);
    const fakeOpenSpec = join(bin, "openspec");
    writeFileSync(
      fakeOpenSpec,
      generatorScript({ argvLog: invocationLog }),
      "utf-8",
    );
    chmodSync(fakeOpenSpec, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    try {
      const status = inspectOpenSpec({
        targetRoot: root,
        config: defaultConfig,
      });
      assert.equal(status.cli.path, fakeOpenSpec);
      assert.equal(status.cli.version, undefined);
      validateOpenSpec({ targetRoot: root, config: defaultConfig });
      assert.equal(existsSync(invocationLog), false);

      const synchronized = syncOpenSpec({
        targetRoot: root,
        config: defaultConfig,
      });
      assert.equal(synchronized.cliVersion, "openspec-test 1.0");
      assert.match(readFileSync(invocationLog, "utf-8"), /^--version$/m);
    } finally {
      process.env.PATH = previousPath;
    }
  }, "configured");
});

test("OpenSpec planning refuses a touched-path edit before transaction preparation", () => {
  withRepository((root) => {
    const fakeRoot = mkdtempSync(join(tmpdir(), "openspec-concurrent-bin-"));
    const fakeOpenSpec = join(fakeRoot, "openspec");
    writeFileSync(fakeOpenSpec, generatorScript(), "utf-8");
    chmodSync(fakeOpenSpec, 0o755);
    const target = join(
      root,
      ".agents",
      "skills",
      "openspec-apply-change",
      "SKILL.md",
    );
    const concurrentContent = "concurrent user edit\n";
    const previousPath = process.env.PATH;
    process.env.PATH = `${fakeRoot}:/usr/bin:/bin`;
    try {
      assert.throws(
        () =>
          syncOpenSpec({
            targetRoot: root,
            config: defaultConfig,
            beforeTransactionApply: () => {
              writeFileSync(target, concurrentContent, "utf-8");
            },
          }),
        /transaction_previous_hash_mismatch/,
      );
      assert.equal(readFileSync(target, "utf-8"), concurrentContent);
    } finally {
      process.env.PATH = previousPath;
      rmSync(fakeRoot, { force: true, recursive: true });
    }
  }, "configured");
});

test("OpenSpec recovery preserves unmanaged drift and later status reports it", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const paths = openspecPaths(root);
    const target = join(
      root,
      ".agents",
      "skills",
      "openspec-apply-change",
      "SKILL.md",
    );
    const candidate = join(root, "candidate-skill.md");
    writeFileSync(
      candidate,
      managedContent("# transaction candidate\n"),
      "utf-8",
    );
    assert.throws(
      () =>
        applyTransaction({
          domain: `openspec:${resolve(root)}`,
          root,
          lockPath: paths.lockPath,
          transactionsRoot: paths.transactionsRoot,
          backupsRoot: paths.backupsRoot,
          targetRoots: [root],
          operations: [
            {
              path: target,
              asset: "openspec/apply-skill",
              candidatePath: candidate,
            },
          ],
          fault: (point) => {
            if (point.startsWith("after-target:")) {
              throw new TransactionInterruption();
            }
          },
        }),
      TransactionInterruption,
    );
    const unmanagedContent = "external noncanonical content\n";
    writeFileSync(target, unmanagedContent, "utf-8");
    const [transaction] = inspectTransactions(paths.transactionsRoot);
    assert.ok(transaction);
    const recoveryFile = join(root, "openspec-recovery.json");
    writeFileSync(
      recoveryFile,
      `${JSON.stringify({
        schemaVersion: RECOVERY_SCHEMA_VERSION,
        hashVersion: HASH_VERSION,
        transactionId: transaction.transactionId,
        domain: transaction.domain,
        currentManifestHash: ABSENT_HASH,
        currentTargetHashes: { [target]: hashPath(target) },
        actions: { [target]: "preserve-unmanaged" },
      })}\n`,
      "utf-8",
    );

    const recovered = syncOpenSpec({
      targetRoot: root,
      config: defaultConfig,
      recoveryFile,
    });
    assert.equal(recovered.status, "recovered");
    assert.equal(readFileSync(target, "utf-8"), unmanagedContent);
    assert.deepEqual(inspectTransactions(paths.transactionsRoot), []);
    const report = inspectOpenSpec({ targetRoot: root, config: defaultConfig });
    assert.equal(report.state, "partial_repairable");
    assert.match(
      report.findings.join("\n"),
      /openspec_adapter_not_explicit_only/,
    );
  });
});

test("fails closed outside Git and parses porcelain-z paths literally", () => {
  const plain = mkdtempSync(join(tmpdir(), "openspec-non-git-"));
  try {
    assert.throws(
      () => openspecPaths(plain),
      /openspec_git_identity_unavailable/,
    );
  } finally {
    rmSync(plain, { force: true, recursive: true });
  }

  withRepository((root) => {
    const unusual = "notes -> retained\nname.md";
    writeFileSync(join(root, unusual), "dirty\n", "utf-8");
    assert.deepEqual(gitDirtyPaths(root), [unusual]);
    assert.deepEqual(
      parseGitPorcelainZ("R  destination -> literal\nname\0source name\0"),
      ["destination -> literal\nname", "source name"],
    );
  });
});

test("sync refuses to overwrite a dirty managed OpenSpec path", () => {
  withRepository((root) => {
    const dirtySkill = join(
      root,
      ".agents",
      "skills",
      "openspec-apply-change",
      "SKILL.md",
    );
    const dirtyContent = `${readFileSync(dirtySkill, "utf-8")}\nLocal edit\n`;
    writeFileSync(dirtySkill, dirtyContent, "utf-8");

    const bin = join(root, "bin");
    mkdirSync(bin);
    const fakeOpenSpec = join(bin, "openspec");
    writeFileSync(fakeOpenSpec, generatorScript(), "utf-8");
    chmodSync(fakeOpenSpec, 0o755);
    const previousPath = process.env.PATH;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    try {
      assert.throws(
        () => syncOpenSpec({ targetRoot: root, config: defaultConfig }),
        /openspec_dirty_path:.*openspec-apply-change/,
      );
    } finally {
      process.env.PATH = previousPath;
    }
    assert.equal(readFileSync(dirtySkill, "utf-8"), dirtyContent);
  }, "configured");
});

function generatorScript(
  options: {
    omitArchive?: boolean;
    extras?: boolean;
    noOutput?: boolean;
    argvLog?: string;
  } = {},
): string {
  const template = join(
    fixtures,
    `generated-${Boolean(options.extras)}-${Boolean(options.omitArchive)}`,
  );
  if (!options.noOutput && !existsSync(template)) {
    const skills = options.extras
      ? [...skillNames, "openspec-sync-specs", "openspec-unknown"]
      : skillNames;
    for (const name of skills) {
      const skill = join(template, ".pi/skills", name);
      mkdirSync(skill, { recursive: true });
      writeFileSync(
        join(skill, "SKILL.md"),
        name === "openspec-archive-change"
          ? archiveFixture("skill")
          : `---\nname: ${name}\ndescription: upstream\n---\n# Generated ${name}\n${upstreamBody(name)}`,
      );
    }
    const prompts = options.extras
      ? [...commandNames, "sync.md", "unknown.md"]
      : commandNames;
    const promptDir = join(template, ".pi/prompts");
    mkdirSync(promptDir, { recursive: true });
    for (const name of prompts) {
      if (options.omitArchive && name === "archive.md") continue;
      writeFileSync(
        join(promptDir, `opsx-${name}`),
        name === "archive.md"
          ? archiveFixture("prompt")
          : `---\ndescription: upstream\n---\n$@\n# Generated ${name}\n${upstreamBody(name)}`,
      );
    }
  }
  return [
    "#!/bin/sh",
    "set -eu",
    options.argvLog ? `printf '%s\\n' "$@" >> '${options.argvLog}'` : "",
    'if [ "$1" = "--version" ]; then echo "openspec-test 1.0"; exit 0; fi',
    options.noOutput ? "" : `cp -R '${template}/.' .`,
    "",
  ].join("\n");
}

function withGenerator(script: string, callback: () => void): void {
  const bin = mkdtempSync(join(tmpdir(), "openspec-pi-bin-"));
  const exe = join(bin, "openspec");
  const previousPath = process.env.PATH;
  try {
    writeFileSync(exe, script, { mode: 0o755 });
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    callback();
  } finally {
    process.env.PATH = previousPath;
    rmSync(bin, { force: true, recursive: true });
  }
}

function commitFixture(root: string): void {
  git(root, ["add", "."]);
  git(root, [
    "-c",
    "user.name=AX Test",
    "-c",
    "user.email=ax@example.test",
    "commit",
    "-m",
    "fixture",
  ]);
}

test("Pi-only config defaults and inactive target retirement", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const legacySkill = join(root, ".codex/skills", skillNames[0]);
    const legacyCommand = join(root, ".claude/commands/opsx");
    for (const [link, canonical] of [
      [legacySkill, join(root, ".agents/skills", skillNames[0])],
      [legacyCommand, join(root, ".agents/commands/opsx")],
    ]) {
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(relative(dirname(link), canonical), link);
    }
    commitFixture(root);
    const log = join(root, "argv.log");
    withGenerator(generatorScript({ argvLog: log }), () => {
      assert.equal(
        inspectOpenSpec({ targetRoot: root, config: {} }).state,
        "configured",
      );
      assert.throws(
        () =>
          syncOpenSpec({ targetRoot: root, config: { commandTargets: {} } }),
        /openspec_config_command_targets_empty/,
      );
      for (const tool of ["codex", "claude"]) {
        assert.throws(
          () =>
            syncOpenSpec({
              targetRoot: root,
              config: {
                tools: [tool],
                skillTargets: { [tool]: `.${tool}/skills` },
                commandTargets: { [tool]: `.${tool}/commands` },
              },
            }),
          new RegExp(
            `openspec_config_invalid:[\\s\\S]*openspec_config_unknown_tool: ${tool}`,
          ),
        );
      }
      assert.throws(
        () =>
          syncOpenSpec({
            targetRoot: root,
            config: { skillTargets: { pi: ".pi/skills", codex: ".pi/skills" } },
          }),
        /openspec_config_invalid:[\s\S]*openspec_path_collision: \.pi\/skills overlaps \.pi\/skills/,
      );
      mkdirSync(join(root, ".alias"));
      symlinkSync("../.pi", join(root, ".alias", "pi"));
      assert.throws(
        () =>
          syncOpenSpec({
            targetRoot: root,
            config: {
              skillTargets: { pi: ".pi/skills", codex: ".alias/pi/skills" },
            },
          }),
        /openspec_path_collision: \.alias\/pi\/skills overlaps \.pi\/skills/,
      );
      assert.equal(existsSync(log), false);
      assert.ok(readlinkSync(legacySkill));
      assert.ok(readlinkSync(legacyCommand));
      const result = syncOpenSpec({
        targetRoot: root,
        config: {
          skillTargets: { pi: ".pi/skills", codex: ".codex/skills" },
          commandTargets: { pi: ".pi/prompts", claude: ".claude/commands" },
        },
      });
      assert.equal(result.status, "synchronized");
      assert.ok(result.changedPaths.includes(legacySkill));
      assert.ok(result.changedPaths.includes(legacyCommand));
      assert.equal(existsSync(legacySkill), false);
      assert.equal(existsSync(legacyCommand), false);
    });
  });
});

test("configured Pi generation imports the exact requested assets and retires owned links only", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const log = join(root, "argv.log");
    const unrelated = join(root, ".pi/prompts/opsx-verify.md");
    writeFileSync(unrelated, "unmanaged prompt");
    commitFixture(root);
    withGenerator(generatorScript({ extras: true, argvLog: log }), () => {
      const first = syncOpenSpec({ targetRoot: root, config: {} });
      assert.equal(first.status, "synchronized");
      assert.deepEqual(readFileSync(log, "utf-8").trim().split("\n"), [
        "--version",
        "init",
        ".",
        "--tools",
        "pi",
        "--profile",
        "custom",
      ]);
      assert.deepEqual(
        readdirSync(join(root, ".pi/skills")).sort(),
        skillNames,
      );
      assert.deepEqual(
        readdirSync(join(root, ".agents/skills")).sort(),
        skillNames,
      );
      assert.deepEqual(
        readdirSync(join(root, ".agents/commands/opsx")).sort(),
        commandNames,
      );
      assert.deepEqual(readdirSync(join(root, ".pi/prompts")).sort(), [
        ...commandNames.map((name) => `opsx-${name}`),
        "opsx-verify.md",
      ]);
      for (const name of commandNames) {
        const canonical = join(root, ".agents/commands/opsx", name);
        assert.match(
          readFileSync(canonical, "utf-8"),
          name === "archive.md" ? /Archive a completed change/ : /# Generated/,
        );
        assert.equal(
          readlinkSync(join(root, ".pi/prompts", `opsx-${name}`)),
          `../../.agents/commands/opsx/${name}`,
        );
      }
      assert.equal(
        syncOpenSpec({ targetRoot: root, config: {} }).status,
        "current",
      );
      commitFixture(root);
      const config = { workflows: ["sync"] };
      assert.equal(
        syncOpenSpec({ targetRoot: root, config }).status,
        "synchronized",
      );
      assert.deepEqual(readdirSync(join(root, ".agents/skills")), [
        "openspec-sync-specs",
      ]);
      assert.deepEqual(readdirSync(join(root, ".agents/commands/opsx")), [
        "sync.md",
      ]);
      assert.deepEqual(readdirSync(join(root, ".pi/prompts")).sort(), [
        "opsx-sync.md",
        "opsx-verify.md",
      ]);
      assert.equal(
        readlinkSync(join(root, ".pi/skills/openspec-sync-specs")),
        "../../.agents/skills/openspec-sync-specs",
      );
      assert.equal(
        readlinkSync(join(root, ".pi/prompts/opsx-sync.md")),
        "../../.agents/commands/opsx/sync.md",
      );
      assert.equal(readFileSync(unrelated, "utf-8"), "unmanaged prompt");
      assert.equal(
        inspectOpenSpec({ targetRoot: root, config }).state,
        "configured",
      );
    });
  });
});

test("retires an owned dangling prompt without exposing unrelated links to generation", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const owned = join(root, ".pi/prompts/opsx-sync.md");
    symlinkSync("../../.agents/commands/opsx/sync.md", owned);
    const unrelated = join(root, ".pi/prompts/opsx-unknown.md");
    const anchor = join(root, "notes.md");
    writeFileSync(anchor, "unchanged");
    symlinkSync(anchor, unrelated);
    commitFixture(root);
    assert.match(
      inspectOpenSpec({ targetRoot: root, config: {} }).findings.join("\n"),
      /openspec_command_target_unexpected:.*opsx-sync\.md/,
    );
    withGenerator(generatorScript({ extras: true }), () => {
      const result = syncOpenSpec({ targetRoot: root, config: {} });
      assert.ok(result.changedPaths.includes(owned));
      assert.throws(() => readlinkSync(owned), { code: "ENOENT" });
      assert.equal(readlinkSync(unrelated), anchor);
      assert.equal(readFileSync(anchor, "utf-8"), "unchanged");
    });
  });
});

test("retires owned Pi prompt links with skills-only delivery and an empty command map", () => {
  withRepository((root) => {
    writeConfiguredInventory(root);
    const owned = commandNames.map((name) =>
      join(root, ".pi/prompts", `opsx-${name}`),
    );
    rmSync(join(root, ".agents/commands/opsx/archive.md"));
    const lookalike = join(root, ".pi/prompts/opsx-sync.md");
    writeFileSync(lookalike, "unmanaged prompt");
    const unrelated = join(root, ".pi/prompts/opsx-verify.md");
    symlinkSync("opsx-sync.md", unrelated);
    commitFixture(root);
    const options = {
      targetRoot: root,
      config: { ...defaultConfig, delivery: "skills", commandTargets: {} },
    };
    const before = inspectOpenSpec(options);
    for (const path of owned)
      assert.ok(
        before.findings.includes(`openspec_command_target_unexpected: ${path}`),
      );
    withGenerator(generatorScript({ extras: true }), () => {
      const result = syncOpenSpec(options);
      assert.equal(result.status, "synchronized");
      for (const path of owned) {
        assert.ok(result.changedPaths.includes(path));
        assert.throws(() => lstatSync(path), { code: "ENOENT" });
      }
      assert.equal(readFileSync(lookalike, "utf-8"), "unmanaged prompt");
      assert.equal(readlinkSync(unrelated), "opsx-sync.md");
      assert.equal(inspectOpenSpec(options).state, "configured");
      const repeat = syncOpenSpec(options);
      assert.equal(repeat.status, "current");
      assert.deepEqual(repeat.changedPaths, []);
    });
  });
});

test("refuses clean prompt collisions, dirty prompt leaves, and incomplete fresh output", () => {
  for (const seed of [
    "regular",
    "symlink",
    "directory",
    "dirty",
    "stale",
    "no output",
  ]) {
    withRepository((root) => {
      writeConfiguredInventory(root);
      const leaf = join(root, ".pi/prompts/opsx-archive.md");
      if (seed === "dirty") commitFixture(root);
      if (seed !== "no output") {
        rmSync(leaf);
        if (seed === "symlink" || seed === "dirty")
          symlinkSync("./unrelated.md", leaf);
        else if (seed === "directory") {
          mkdirSync(leaf);
          writeFileSync(join(leaf, "keep"), "keep directory");
        } else writeFileSync(leaf, "keep regular prompt");
      }
      if (seed !== "dirty") commitFixture(root);
      const previous = hashPath(leaf);
      const tree = gitDirtyPaths(root);
      const expected = {
        regular: /openspec_prompt_collision:.*opsx-archive\.md/,
        symlink: /openspec_prompt_collision:.*opsx-archive\.md/,
        directory:
          /openspec_candidate_invalid: openspec_prompt_not_file:.*opsx-archive\.md/,
        dirty: /openspec_dirty_path:.*\.pi\/prompts\/opsx-archive\.md/,
        stale:
          /openspec_candidate_invalid:[\s\S]*openspec_command_missing:.*archive\.md/,
        "no output": /openspec_candidate_invalid/,
      }[seed];
      assert.ok(expected);
      withGenerator(
        generatorScript({
          omitArchive: seed === "stale",
          noOutput: seed === "no output",
        }),
        () => {
          assert.throws(
            () => syncOpenSpec({ targetRoot: root, config: {} }),
            expected,
          );
        },
      );
      assert.equal(hashPath(leaf), previous);
      assert.deepEqual(gitDirtyPaths(root), tree);
    });
  }
});

function withoutGitRepositoryEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}
