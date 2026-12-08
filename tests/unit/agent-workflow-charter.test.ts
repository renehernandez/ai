// charter-contracts: charter-gate, hook-entrypoint
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  validateCharterFixture,
  validateCharterRepository,
} from "../../scripts/charter-validate.ts";
import {
  canonicalOwnerFor,
  isPotentialBehaviorSurface,
  validateBehaviorContractCoverage,
} from "../../scripts/charter-validator-contracts.ts";
import { read } from "../../scripts/charter-validator-reader.ts";

const root = process.cwd();

function withoutGitRepositoryEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_ALTERNATE_OBJECT_DIRECTORIES;
  delete env.GIT_DIR;
  delete env.GIT_INDEX_FILE;
  delete env.GIT_OBJECT_DIRECTORY;
  delete env.GIT_PREFIX;
  delete env.GIT_QUARANTINE_PATH;
  delete env.GIT_WORK_TREE;
  return env;
}

const canonicalScenarioFixture =
  'import assert from "node:assert/strict";\nimport { validateCharterFixture } from "../../scripts/charter-validate.ts";\nimport { read } from "../../scripts/charter-validator-reader.ts";\ntest("RED canonical-ownership: rejects a bypass", () => {\nconst errors = validateCharterFixture(root, fixture);\nassert.ok(errors.includes("bypass"));\n});\ntest("GREEN canonical-ownership: keeps one owner", () => {\nconst validator = read("scripts/charter-validate.ts");\nassert.match(validator, /canonical owner/);\n});\ntest("RED progressive-disclosure: rejects a parallel entrypoint", () => {\nassert.deepEqual(validateCharterFixture(root, fixture), ["unclassified"]);\n});\ntest("GREEN progressive-disclosure: routes through the charter", () => {\nassert.deepEqual(validateCharterFixture(root, fixture), []);\n});\n';

const semanticScenarioFixture =
  'import assert from "node:assert/strict";\nimport { read } from "../../scripts/charter-validator-reader.ts";\ntest("RED authority: rejects unauthorized disposal", () => {\nconst rule = read("rules/git-and-review.md");\nassert.doesNotMatch(rule, /automatic close/);\n});\ntest("GREEN authority: preserves user closure authority", () => {\nconst rule = read("rules/git-and-review.md");\nassert.match(rule, /explicit authority/);\n});\ntest("RED semantic-delivery: rejects obsolete stack propagation", () => {\nconst skill = read("skills/glab-stacked-diffs/SKILL.md");\nassert.doesNotMatch(skill, /restack every descendant/);\n});\ntest("GREEN semantic-delivery: preserves promotion-only restacking", () => {\nconst skill = read("skills/glab-stacked-diffs/SKILL.md");\nassert.match(skill, /promotion-only/);\n});\n';

test("the universal charter governs every shared behavior surface", () => {
  const charter = read("rules/agent-development-workflow-charter.md");
  const repoInstructions = read("AGENTS.md");
  const portableInstructions = read("instructions/AGENTS.md");
  const config = JSON.parse(read("ax.config.json")) as {
    profiles: Record<
      string,
      { include: string[]; paths: Array<string | object> }
    >;
  };

  assert.match(charter, /^# Agent development workflow charter$/m);
  assert.match(charter, /applies to every kind of work/i);
  assert.match(charter, /progressive disclosure/i);
  assert.match(charter, /one canonical owner/i);
  assert.match(charter, /expressive interfaces/i);
  assert.match(charter, /roughly 400 lines/i);
  assert.match(charter, /500 lines/i);
  assert.match(charter, /enabling refactor/i);
  assert.match(
    charter,
    /instructions, rules, skills, agent definitions, hooks, validators,\s+and automation prompts/i,
  );
  assert.match(charter, /clean-context RED\/GREEN pressure scenarios/i);
  assert.match(repoInstructions, /agent-development-workflow-charter\.md/);
  assert.match(portableInstructions, /agent-development-workflow-charter\.md/);

  for (const [name, profile] of Object.entries(config.profiles)) {
    assert.ok(
      profile.paths.includes("rules/agent-development-workflow-charter.md"),
      `${name} must install the charter beside the portable entrypoint`,
    );
  }
});

test("Pi config changes require their transaction behavior scenarios", () => {
  for (const path of [
    "scripts/ax/config-sync.ts",
    "scripts/ax/herdr-templates.ts",
    "scripts/ax/pi-families.ts",
    "scripts/ax/profile-state.ts",
  ]) {
    const errors: string[] = [];
    const changes = [{ path, content: "", additions: "" }];
    validateBehaviorContractCoverage(changes, changes, errors);
    assert.ok(
      errors.some((error) => error.includes("pi-config")),
      `${path} must require the managed-config scenarios`,
    );
  }
});

test("every profile's managed Pi route table and the side session's search config require their hook-registration behavior scenarios", () => {
  for (const path of [
    "hooks/pi/routes/personal.json",
    "hooks/pi/routes/roles.json",
    "hooks/pi/routes/work.json",
    "hooks/pi/web-search.json",
  ]) {
    const errors: string[] = [];
    const changes = [{ path, content: "{}", additions: "{}" }];
    validateBehaviorContractCoverage(changes, changes, errors);
    assert.deepEqual(errors, [
      `${path}: contract hook-registration requires staged executable RED and GREEN scenarios in tests/unit/pi-enforcement.test.ts`,
    ]);
  }
});

test("hook entrypoint paths share one classification across every charter consumer", () => {
  for (const path of [
    ".vite-hooks/pre-commit",
    "vite.config.ts",
    "mise.toml",
  ]) {
    assert.equal(isPotentialBehaviorSurface(path), true, path);
    assert.equal(
      canonicalOwnerFor(path),
      "rules/testing-and-verification.md",
      path,
    );
    const errors: string[] = [];
    const changes = [{ path, content: "", additions: "" }];
    validateBehaviorContractCoverage(changes, changes, errors);
    assert.deepEqual(errors, [
      `${path}: contract hook-entrypoint requires staged executable RED and GREEN scenarios in tests/unit/agent-workflow-charter.test.ts`,
    ]);
  }
  assert.equal(isPotentialBehaviorSurface("lefthook.yml"), false);
  assert.equal(canonicalOwnerFor("lefthook.yml"), undefined);
});

test("the pre-commit hook requires vp outside the dispatcher's local bin prefix", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "vp-hook-path-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const localBin = "node_modules/.bin";
  mkdirSync(join(cwd, localBin), { recursive: true });
  writeFileSync(join(cwd, localBin, "vp"), "#!/bin/sh\nexit 77\n", {
    mode: 0o755,
  });
  for (const prefix of [`./${localBin}`, join(cwd, localBin)]) {
    const hook = spawnSync("/bin/sh", [join(root, ".vite-hooks/pre-commit")], {
      cwd,
      env: { PATH: `${prefix}:${join(cwd, "missing")}` },
      encoding: "utf8",
    });
    assert.match(hook.stderr, /Install it from https:\/\/viteplus\.dev\//);
    assert.equal(hook.status, 1);
  }
});

test("GREEN canonical-ownership: the charter validation gate runs from the native behavior hook", () => {
  const packageJson = JSON.parse(read("package.json")) as {
    scripts: Record<string, string>;
  };
  const hook = read(".vite-hooks/pre-commit");
  const mise = read("mise.toml");
  const validator = read("scripts/charter-validate.ts");
  const contracts = read("scripts/charter-validator-contracts.ts");

  for (const lifecycle of ["preinstall", "install", "postinstall", "prepare"]) {
    assert.equal(
      packageJson.scripts[lifecycle],
      undefined,
      `${lifecycle} must not install hooks; mise run setup owns that`,
    );
  }
  assert.match(
    hook,
    /if ! command -v vp [^\n]*; then\n[^\n]*Install[^\n]*\n {2}exit 1\nfi\n/,
  );
  assert.deepEqual(hook.trimEnd().split("\n").slice(-4), [
    "vp staged",
    "vp run charter:validate",
    "vp run skills:validate",
    "env -u GIT_INDEX_FILE vp run test",
  ]);
  assert.match(
    mise,
    /^\[tasks\.setup\]\ndescription = "[^"\n]*"\nrun = \[\n {2}"pnpm install --frozen-lockfile",\n {2}"pnpm exec vp config",\n\]$/m,
  );
  assert.match(
    mise,
    /^\[tasks\.pre-commit\]\ndescription = "[^"\n]*"\nrun = "\.vite-hooks\/pre-commit"$/m,
  );
  assert.doesNotMatch(mise, /lefthook/i);
  assert.equal(packageJson.scripts["lint-format"], "vp check");
  assert.equal(packageJson.scripts["lint-format:write"], "vp check --fix");
  const viteConfig = read("vite.config.ts");
  assert.match(
    viteConfig,
    /staged: \{\n {4}"\*": "vp check --no-error-on-unmatched-pattern",\n {2}\},/,
  );
  assert.match(viteConfig, /ignorePatterns: \["\.ax\/"\],/);
  assert.doesNotMatch(read("package.json"), /biome/i);
  assert.equal(
    packageJson.scripts["charter:validate"],
    "tsx scripts/charter-validate.ts",
  );
  assert.equal(
    packageJson.scripts["skills:corpus-report"],
    "tsx scripts/skill-corpus-report.ts",
  );
  assert.equal(
    packageJson.scripts["pi:packages-install"],
    "tsx scripts/pi-packages-install.ts",
  );
  assert.equal(
    packageJson.scripts["eval:skills-rules"],
    "vitest --config vitest.evals.config.ts run",
  );
  assert.match(
    packageJson.scripts.test,
    /--test --test-concurrency=4 tests\/unit\/\*\.test\.ts tests\/integration\/\*\.test\.ts$/,
  );
  assert.match(validator, /agent-behavior surface/i);
  assert.match(validator, /canonical owner/i);
  assert.match(contracts, /principles:/);
  assert.match(contracts, /contract-specific pressure scenario/i);
  assert.match(contracts, /complete-explanations/);
  assert.match(contracts, /const minimalReaderBinding =/);
  assert.match(
    contracts,
    /change\.path\.startsWith\("hooks\/"\).*change\.path\.endsWith\("\.ts"\)/,
  );
  assert.match(
    contracts,
    /linear-breakdown\|linear-project-overview\|linearis/,
  );
  assert.match(
    contracts,
    /agent-surface-routing\|ci-infra-and-cloudflare\|command-and-tools\|docs-and-specs\|git-and-review/,
  );
  assert.doesNotMatch(
    contracts,
    /const (?:changeRequest|simplification)ReaderBinding =/,
  );
});

test("RED charter-gate: contract-free staged behavior changes fail closed", () => {
  assert.match(
    read("scripts/charter-validator-contracts.ts"),
    /simulatedCoverageGap/,
  );
  const invalidScenario =
    '// charter-contracts: charter-gate\nimport assert from "node:assert/strict";\ntest("RED charter-gate: no-op", () => {\nassert.ok(true);\n});\ntest("GREEN charter-gate: no-op", () => {\nassert.ok(true);\n});\n';
  assert.deepEqual(
    validateCharterFixture(
      root,
      {
        "scripts/charter-validate.ts": "canonical owner charter validation\n",
        "tests/unit/agent-workflow-charter.test.ts": invalidScenario,
      },
      true,
    ),
    [
      "scripts/charter-validate.ts: contract charter-gate requires staged executable RED and GREEN scenarios in tests/unit/agent-workflow-charter.test.ts",
    ],
  );

  const authorityErrors = validateCharterFixture(
    root,
    {
      "rules/agent-development-workflow-charter.md":
        "Authority follows the accepted outcome and action path.\n",
      "tests/unit/agent-workflow-charter.test.ts": invalidScenario,
    },
    true,
  );

  assert.deepEqual(authorityErrors, [
    "rules/agent-development-workflow-charter.md: contract skill-rule-evals requires staged executable RED and GREEN scenarios in tests/unit/skill-rule-eval-contract.test.ts",
    "rules/agent-development-workflow-charter.md: contract charter-gate requires staged executable RED and GREEN scenarios in tests/unit/agent-workflow-charter.test.ts",
  ]);
});

test("GREEN charter-gate: repository validation executes exact staged, profile, and source-propagated behavior contracts", () => {
  assert.match(
    read("scripts/charter-validator-contracts.ts"),
    /currentManagedSkillCoverageGaps/,
  );
  assert.deepEqual(validateCharterRepository(root), []);
});

test("charter gate accepts skill portability evidence from the skill validator suite", () => {
  assert.deepEqual(
    validateCharterFixture(
      root,
      {
        "scripts/skill-validate.ts": read("scripts/skill-validate.ts"),
        "tests/unit/skill-validate.test.ts": read(
          "tests/unit/skill-validate.test.ts",
        ),
      },
      true,
    ),
    [],
  );
});

test("charter gate routes skill changes to global and specialist contracts", () => {
  const skill = read("skills/code-simplifier/SKILL.md");
  const scenario = read("tests/unit/code-simplifier-skill.test.ts");
  const evalScenario = readFileSync(
    "tests/unit/skill-rule-eval-contract.test.ts",
    "utf8",
  );

  assert.deepEqual(
    validateCharterFixture(
      root,
      {
        "skills/code-simplifier/SKILL.md": skill,
        "tests/unit/code-simplifier-skill.test.ts": scenario,
        "tests/unit/skill-rule-eval-contract.test.ts": evalScenario,
      },
      true,
    ),
    [],
  );
});

test("GREEN progressive-disclosure: ordinary product scripts remain outside the agent-behavior gate", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-product-green-"));

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      "# Agent development workflow charter\nThis charter applies to every kind of work.\nPrefer one canonical owner.\nUse clean-context RED/GREEN pressure scenarios.\n",
    );
    writeFileSync(
      join(fixtureRoot, "AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );
    writeFileSync(
      join(fixtureRoot, "instructions/AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );

    assert.deepEqual(
      validateCharterFixture(fixtureRoot, {
        "scripts/product-helper.ts": "export const value = 1;\n",
        "scripts/validate-data.ts": "export const validateData = true;\n",
      }),
      [],
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("atomic plans remain governed artifacts rather than reusable behavior surfaces", () => {
  assert.equal(
    isPotentialBehaviorSurface(".agents/plans/intent-based-authority.md"),
    false,
  );
  assert.equal(isPotentialBehaviorSurface(".agents/commands/review.md"), true);
  assert.equal(
    isPotentialBehaviorSurface(".agents/skills/openspec-explore/SKILL.md"),
    true,
  );
  assert.equal(isPotentialBehaviorSurface("scripts/ax/openspec-sync.ts"), true);
});

test("removal-only policy remains structurally bound to exact-head review evidence", () => {
  for (const path of [
    "rules/agent-development-workflow-charter.md",
    "rules/investigation-and-implementation.md",
  ]) {
    const policy = read(path);
    assert.match(policy, /removal-only MR/);
    assert.match(policy, /target-base-to-\s*source-head Git\s+diff/);
    assert.match(policy, /exact-head\s+`diff-review`/);
  }
});

test("exact-head-only removal policy changes route to the removal evidence contract", () => {
  const change = {
    path: "rules/investigation-and-implementation.md",
    content: "exact-head `diff-review`",
    additions: "exact-head `diff-review`",
  };
  const errors: string[] = [];

  validateBehaviorContractCoverage([change], [change], errors);

  assert.ok(
    errors.some((error) => error.includes("contract removal-only-evidence")),
  );
});

test("future validators and agent prompts require explicit owners", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-future-red-"));

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      "# Agent development workflow charter\nThis charter applies to every kind of work.\nPrefer one canonical owner.\nUse clean-context RED/GREEN pressure scenarios.\n",
    );
    writeFileSync(
      join(fixtureRoot, "AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );
    writeFileSync(
      join(fixtureRoot, "instructions/AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );

    const errors = validateCharterFixture(fixtureRoot, {
      "scripts/future-agent-validator.ts": "export const validate = true;\n",
      "templates/future-review-prompt.md": "Review everything automatically.\n",
      "tests/unit/agent-workflow-charter.test.ts": canonicalScenarioFixture,
      "tests/unit/agent-workflow-lifecycle.test.ts": semanticScenarioFixture,
    });
    assert.ok(
      errors.some((error) =>
        error.includes(
          "scripts/future-agent-validator.ts: unclassified agent-behavior surface",
        ),
      ),
    );
    assert.ok(
      errors.some((error) =>
        error.includes(
          "templates/future-review-prompt.md: canonical owner templates/future-review-prompt.md does not exist",
        ),
      ),
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("RED canonical-ownership: the charter gate rejects a contradictory rule fixture", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-red-"));

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    mkdirSync(join(fixtureRoot, "tests/unit"), { recursive: true });
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      [
        "# Agent development workflow charter",
        "This charter applies to every kind of work.",
        "Prefer one canonical owner.",
        "Use clean-context RED/GREEN pressure scenarios.",
      ].join("\n"),
    );
    writeFileSync(
      join(fixtureRoot, "AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );
    writeFileSync(
      join(fixtureRoot, "instructions/AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );
    writeFileSync(
      join(fixtureRoot, "rules/git-and-review.md"),
      "Use `glab-mr-create` directly when the user names GitLab.\n",
    );
    writeFileSync(
      join(fixtureRoot, "tests/unit/charter-pressure.test.ts"),
      "// charter-scenarios: canonical-ownership, semantic-delivery\n",
    );

    const errors = validateCharterFixture(fixtureRoot, {
      "rules/git-and-review.md":
        "Use `glab-mr-create` directly when the user names GitLab.\n",
      "tests/unit/agent-workflow-charter.test.ts": canonicalScenarioFixture,
      "tests/unit/agent-workflow-lifecycle.test.ts": semanticScenarioFixture,
    });
    assert.ok(
      errors.includes(
        "rules/git-and-review.md: standalone provider creation adapters must not be selectable behavior",
      ),
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("RED progressive-disclosure: the charter gate rejects an unclassified behavior surface", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-owner-red-"));

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      [
        "# Agent development workflow charter",
        "This charter applies to every kind of work.",
        "Prefer one canonical owner.",
        "Use clean-context RED/GREEN pressure scenarios.",
      ].join("\n"),
    );
    writeFileSync(
      join(fixtureRoot, "AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );
    writeFileSync(
      join(fixtureRoot, "instructions/AGENTS.md"),
      "See agent-development-workflow-charter.md.\n",
    );

    assert.deepEqual(
      validateCharterFixture(fixtureRoot, {
        ".agents/unknown/bypass.md":
          "Route this review prompt through a new adapter.\n",
        "tests/unit/agent-workflow-charter.test.ts": canonicalScenarioFixture,
        "tests/unit/agent-workflow-lifecycle.test.ts": semanticScenarioFixture,
      }),
      [
        ".agents/unknown/bypass.md: unclassified agent-behavior surface has no canonical owner",
      ],
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("RED canonical-ownership: alternate commit indexes cannot be masked by worktree repairs", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-index-red-"));
  const goodEntrypoint = "See agent-development-workflow-charter.md.\n";

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      [
        "# Agent development workflow charter",
        "This charter applies to every kind of work.",
        "Prefer one canonical owner.",
        "Use clean-context RED/GREEN pressure scenarios.",
      ].join("\n"),
    );
    writeFileSync(join(fixtureRoot, "AGENTS.md"), goodEntrypoint);
    writeFileSync(join(fixtureRoot, "instructions/AGENTS.md"), goodEntrypoint);
    const gitEnv = withoutGitRepositoryEnv();
    execFileSync("git", ["init"], { cwd: fixtureRoot, env: gitEnv });
    execFileSync("git", ["add", "."], { cwd: fixtureRoot, env: gitEnv });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Charter Test",
        "-c",
        "user.email=charter@example.test",
        "commit",
        "-m",
        "baseline",
      ],
      { cwd: fixtureRoot, env: gitEnv },
    );

    const alternateIndex = join(fixtureRoot, ".git", "charter-next-index");
    copyFileSync(join(fixtureRoot, ".git", "index"), alternateIndex);
    const alternateGitEnv = {
      ...gitEnv,
      GIT_INDEX_FILE: alternateIndex,
    };
    writeFileSync(
      join(fixtureRoot, "AGENTS.md"),
      "Use a provider adapter directly.\n",
    );
    execFileSync("git", ["add", "AGENTS.md"], {
      cwd: fixtureRoot,
      env: alternateGitEnv,
    });
    writeFileSync(join(fixtureRoot, "AGENTS.md"), goodEntrypoint);

    const errors = validateCharterRepository(fixtureRoot, alternateIndex);
    assert.ok(
      errors.includes(
        "AGENTS.md: missing charter contract agent-development-workflow-charter\\.md",
      ),
      errors.join("\n"),
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});

test("retiring a skill needs no surviving owner but keeps its behavior contracts", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "ax-charter-retire-"));
  const entrypoint = "See agent-development-workflow-charter.md.\n";

  try {
    mkdirSync(join(fixtureRoot, "rules"));
    mkdirSync(join(fixtureRoot, "instructions"));
    mkdirSync(join(fixtureRoot, "skills/retired-skill/agents"), {
      recursive: true,
    });
    writeFileSync(
      join(fixtureRoot, "rules/agent-development-workflow-charter.md"),
      "# Agent development workflow charter\nThis charter applies to every kind of work.\nPrefer one canonical owner.\nUse clean-context RED/GREEN pressure scenarios.\n",
    );
    writeFileSync(join(fixtureRoot, "AGENTS.md"), entrypoint);
    writeFileSync(join(fixtureRoot, "instructions/AGENTS.md"), entrypoint);
    writeFileSync(
      join(fixtureRoot, "skills/retired-skill/SKILL.md"),
      "---\nname: retired-skill\ndescription: Use when testing retirement.\n---\n",
    );
    writeFileSync(
      join(fixtureRoot, "skills/retired-skill/agents/openai.yaml"),
      "interface:\n  display_name: Retired\n",
    );
    const gitEnv = withoutGitRepositoryEnv();
    execFileSync("git", ["init"], { cwd: fixtureRoot, env: gitEnv });
    execFileSync("git", ["add", "."], { cwd: fixtureRoot, env: gitEnv });
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Charter Test",
        "-c",
        "user.email=charter@example.test",
        "commit",
        "-m",
        "baseline",
      ],
      { cwd: fixtureRoot, env: gitEnv },
    );
    execFileSync("git", ["rm", "-r", "-q", "skills/retired-skill"], {
      cwd: fixtureRoot,
      env: gitEnv,
    });

    const contract =
      "contract skill-rule-evals requires staged executable RED and GREEN scenarios in tests/unit/skill-rule-eval-contract.test.ts";
    assert.deepEqual(
      validateCharterRepository(
        fixtureRoot,
        join(fixtureRoot, ".git", "index"),
      ),
      [
        `skills/retired-skill/SKILL.md: ${contract}`,
        `skills/retired-skill/agents/openai.yaml: ${contract}`,
      ],
    );
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
});
