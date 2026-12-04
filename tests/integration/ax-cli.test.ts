import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

const repoRoot = process.cwd();
const runtimeScript = join(repoRoot, "scripts", "ax.ts");
const tsxLoader = pathToFileURL(
  join(repoRoot, "node_modules", "tsx", "dist", "loader.mjs"),
).href;

function withTempDir(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "ax-cli-integration-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function runAx(
  args: string[],
  input: { cwd: string; sourceRoot: string; env?: NodeJS.ProcessEnv },
): { status: number | null; stdout: string; stderr: string } {
  const result = spawnSync(
    process.execPath,
    ["--import", tsxLoader, runtimeScript, ...args],
    {
      cwd: input.cwd,
      encoding: "utf-8",
      env: {
        ...process.env,
        AX_SOURCE_ROOT: input.sourceRoot,
        AX_ISOLATED_RUNTIME: "1",
        ...input.env,
      },
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

function createRuntimeSource(root: string): {
  sourceRoot: string;
  configPath: string;
  runtimeRoot: string;
  installRoot: string;
} {
  const sourceRoot = join(root, "source");
  const runtimeRoot = join(root, "runtime");
  const installRoot = join(root, "installed");
  for (const name of ["explore", "plan", "execute", "review", "finish"]) {
    const skill = join(sourceRoot, "skills", name);
    mkdirSync(skill, { recursive: true });
    writeFileSync(
      join(skill, "SKILL.md"),
      `---\nname: ${name}\ndescription: ${name}\n---\n# ${name}\n`,
      "utf-8",
    );
  }
  mkdirSync(join(sourceRoot, "instructions"), { recursive: true });
  writeFileSync(
    join(sourceRoot, "instructions", "AGENTS.md"),
    "# Agents\n",
    "utf-8",
  );
  mkdirSync(join(sourceRoot, "rules"), { recursive: true });
  writeFileSync(join(sourceRoot, "rules", "base.md"), "# Rule\n", "utf-8");
  mkdirSync(join(sourceRoot, "hooks"), { recursive: true });
  writeFileSync(
    join(sourceRoot, "hooks", "startup.ts"),
    "export {};\n",
    "utf-8",
  );
  const configPath = join(sourceRoot, "ax.config.json");
  writeFileSync(
    configPath,
    `${JSON.stringify(
      {
        version: 1,
        runtime: {
          retiredSkills: [],
          canonicalSkillsDir: join(installRoot, "agents", "skills"),
          skillSymlinkTargets: [
            join(installRoot, "codex", "skills"),
            join(installRoot, "claude", "skills"),
          ],
          instructionSymlinkTargets: {
            agents: join(installRoot, "agents"),
            codex: join(installRoot, "codex"),
            claude: join(installRoot, "claude"),
          },
          hooks: {
            sourceDir: "hooks",
            canonicalDir: join(installRoot, "agents", "hooks"),
            targets: {
              codex: join(installRoot, "codex", "hooks"),
              claude: join(installRoot, "claude", "hooks"),
            },
          },
          openspec: {
            tools: ["pi"],
            canonicalSkillsDir: ".agents/skills",
            canonicalCommandsDir: ".agents/commands",
            skillTargets: { pi: ".pi/skills" },
            commandTargets: { pi: ".pi/prompts" },
          },
        },
        profiles: {
          personal: {
            include: ["modes"],
            paths: [
              { sourcePath: "instructions/AGENTS.md", targetPath: "AGENTS.md" },
              "rules/base.md",
            ],
          },
          work: {
            include: ["modes", "fullscript"],
            paths: [
              { sourcePath: "instructions/AGENTS.md", targetPath: "AGENTS.md" },
              "rules/base.md",
            ],
          },
        },
        blocks: {
          modes: {
            skills: [
              {
                localPath: "skills",
                names: ["explore", "plan", "execute", "review", "finish"],
              },
            ],
          },
          fullscript: {
            skills: [
              {
                url: "https://git.fullscript.invalid/ai/skills.git",
                ref: "main",
                basePath: ".",
                names: ["private-skill"],
              },
            ],
          },
        },
      },
      null,
      2,
    )}\n`,
    "utf-8",
  );
  return { sourceRoot, configPath, runtimeRoot, installRoot };
}

function gitInit(root: string): void {
  mkdirSync(root, { recursive: true });
  const result = spawnSync("git", ["init"], {
    cwd: root,
    encoding: "utf-8",
    env: withoutGitRepositoryEnv(),
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

function createWorkSkillRemote(root: string): string {
  const remoteRoot = join(root, "work-skills");
  mkdirSync(join(remoteRoot, "private-skill"), { recursive: true });
  writeFileSync(
    join(remoteRoot, "private-skill", "SKILL.md"),
    "---\nname: private-skill\ndescription: Work-only fixture\n---\n# Private skill\n",
    "utf-8",
  );
  const env = {
    ...withoutGitRepositoryEnv(),
    GIT_AUTHOR_NAME: "AX Test",
    GIT_AUTHOR_EMAIL: "ax-test@example.invalid",
    GIT_COMMITTER_NAME: "AX Test",
    GIT_COMMITTER_EMAIL: "ax-test@example.invalid",
  };
  for (const args of [
    ["init", "--initial-branch", "main"],
    ["add", "."],
    ["commit", "-m", "fixture: add work skill"],
  ]) {
    const result = spawnSync("git", args, {
      cwd: remoteRoot,
      encoding: "utf-8",
      env,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
  return pathToFileURL(remoteRoot).href;
}

test("CLI synchronizes an isolated runtime and reports offline local state", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const target = join(root, "target");
    gitInit(target);
    const first = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--profile",
        "personal",
        "--json",
      ],
      { cwd: target, sourceRoot: fixture.sourceRoot },
    );
    assert.equal(first.status, 0, first.stderr || first.stdout);
    const result = JSON.parse(first.stdout) as { status: string };
    assert.equal(result.status, "synchronized");
    assert.equal(
      JSON.parse(
        readFileSync(
          join(fixture.runtimeRoot, "selected-profile.json"),
          "utf-8",
        ),
      ).selectedProfile,
      "personal",
    );
    assert.equal(existsSync(join(fixture.sourceRoot, "ax.lock.json")), false);
    assert.equal(existsSync(join(fixture.sourceRoot, ".ax", "cache")), false);
    assert.equal(
      lstatSync(
        join(fixture.installRoot, "codex", "skills", "explore"),
      ).isSymbolicLink(),
      true,
    );

    const status = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "status",
        "--json",
      ],
      {
        cwd: target,
        sourceRoot: fixture.sourceRoot,
        env: { PATH: "/usr/bin:/bin" },
      },
    );
    assert.equal(status.status, 0, status.stderr || status.stdout);
    assert.equal((JSON.parse(status.stdout) as { ok: boolean }).ok, true);

    const repeated = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--json",
      ],
      { cwd: target, sourceRoot: fixture.sourceRoot },
    );
    assert.equal(repeated.status, 0, repeated.stderr || repeated.stdout);
    assert.equal(
      (JSON.parse(repeated.stdout) as { selectedProfile: string })
        .selectedProfile,
      "personal",
    );
    assert.equal(
      existsSync(
        join(fixture.installRoot, "agents", "skills", "private-skill"),
      ),
      false,
    );

    const tracked = JSON.parse(readFileSync(fixture.configPath, "utf-8"));
    tracked.blocks.fullscript.skills[0].url = createWorkSkillRemote(root);
    writeFileSync(
      fixture.configPath,
      `${JSON.stringify(tracked, null, 2)}\n`,
      "utf-8",
    );
    const work = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--profile",
        "work",
        "--json",
      ],
      { cwd: target, sourceRoot: fixture.sourceRoot },
    );
    assert.equal(work.status, 0, work.stderr || work.stdout);
    assert.equal(
      (JSON.parse(work.stdout) as { selectedProfile: string }).selectedProfile,
      "work",
    );
    assert.equal(
      lstatSync(
        join(fixture.installRoot, "codex", "skills", "private-skill"),
      ).isSymbolicLink(),
      true,
    );
  });
});

test("top-level sync applies the selected profile's configs and Pi route table", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const tracked = JSON.parse(readFileSync(fixture.configPath, "utf-8"));
    tracked.profiles.work = { ...tracked.profiles.personal };
    tracked.profiles.personal.configs = {
      pi: {
        target: "~/.pi/agent/settings.json",
        managedPaths: [{ path: ["defaultModel"], value: "gpt-6.1-sol" }],
      },
    };
    const personalRoutes = readFileSync(
      join(repoRoot, "hooks/pi/routes/personal.json"),
      "utf-8",
    );
    const maps = {
      personal: personalRoutes,
      work: personalRoutes.replaceAll("claude-bridge/", "work-gateway/"),
    };
    mkdirSync(join(fixture.sourceRoot, "hooks/pi/routes"), { recursive: true });
    writeFileSync(
      join(fixture.sourceRoot, "hooks/pi/routes/roles.json"),
      readFileSync(join(repoRoot, "hooks/pi/routes/roles.json")),
    );
    for (const [profile, table] of Object.entries(maps))
      writeFileSync(
        join(fixture.sourceRoot, "hooks/pi/routes", `${profile}.json`),
        table,
      );
    const families: Record<string, Record<string, string>> = {
      personal: JSON.parse(maps.personal),
      work: JSON.parse(maps.work),
    };
    const roleTable: Record<string, { routes: string[] }> = JSON.parse(
      readFileSync(
        join(fixture.sourceRoot, "hooks/pi/routes/roles.json"),
        "utf-8",
      ),
    );
    // A role whose personal model uses the bridge resolves differently per profile.
    const profileEntry = Object.entries(roleTable).find(([, entry]) =>
      families.personal[entry.routes[0].split(":")[0]]?.startsWith(
        "claude-bridge/",
      ),
    );
    assert.ok(profileEntry, "a role routes through the bridge on personal");
    const [profileRole, { routes: profileRoutes }] = profileEntry;
    const [family, effort] = profileRoutes[0].split(":");
    const expectedRoute = {
      personal: `${families.personal[family]}:${effort}`,
      work: `${families.work[family]}:${effort}`,
    };
    assert.notEqual(expectedRoute.personal, expectedRoute.work);
    tracked.runtime.configs = {
      herdrTemplates: { target: "~/.config/herdr-core/templates" },
      piModels: {
        target: "~/.pi/agent/models.json",
        managedPaths: [
          {
            path: ["providers", "pi-ax"],
            value: {
              extends: "pi",
              command: ["pi", "--extension", "~/.agents/hooks/pi/index.ts"],
            },
            expandHome: true,
          },
        ],
      },
    };
    writeFileSync(fixture.configPath, JSON.stringify(tracked));
    const home = join(root, "home");
    const env = { HOME: home };
    const settings = join(home, ".pi/agent/settings.json");
    const installedPi = join(fixture.installRoot, "agents/hooks/pi");
    const templates = join(home, ".config/herdr-core/templates");
    mkdirSync(templates, { recursive: true });
    writeFileSync(join(templates, "reviewer.md"), "person-owned\n");
    for (const profile of ["personal", "work"] as const) {
      if (profile === "work")
        writeFileSync(settings, '{"defaultModel":"workstation"}');
      writeFileSync(join(templates, "ax-orchestrator-retired.md"), "stale\n");
      const result = runAx(
        [
          "--config",
          fixture.configPath,
          "--runtime-root",
          fixture.runtimeRoot,
          "sync",
          "--profile",
          profile,
          "--json",
        ],
        { cwd: root, sourceRoot: fixture.sourceRoot, env },
      );
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const report = JSON.parse(result.stdout);
      assert.equal(report.selectedProfile, profile);
      assert.equal(report.managedConfigs.status, "synchronized");
      assert.equal(
        JSON.parse(
          readFileSync(
            join(fixture.runtimeRoot, "selected-profile.json"),
            "utf-8",
          ),
        ).selectedProfile,
        profile,
      );
      assert.equal(
        JSON.parse(readFileSync(settings, "utf-8")).defaultModel,
        profile === "personal" ? "gpt-6.1-sol" : "workstation",
      );
      assert.equal(
        JSON.parse(readFileSync(join(installedPi, "routes.json"), "utf-8"))[
          profileRole
        ].routes[0],
        expectedRoute[profile],
      );
      assert.equal(existsSync(join(installedPi, "routes")), false);
      assert.deepEqual(readdirSync(templates).sort(), [
        "ax-consult-primary.md",
        "ax-consult-secondary.md",
        "ax-orchestrator.md",
        "reviewer.md",
      ]);
      assert.match(
        readFileSync(join(templates, "ax-consult-secondary.md"), "utf-8"),
        profile === "personal"
          ? / claude-bridge claude-fable-/
          : / work-gateway claude-fable-/,
      );
      assert.equal(
        JSON.parse(readFileSync(join(home, ".pi/agent/models.json"), "utf-8"))
          .providers["pi-ax"].command[2],
        join(home, ".agents/hooks/pi/index.ts"),
      );
    }
  });
});

test("configs status identifies exact drift before sync and validate converge it", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const tracked = JSON.parse(readFileSync(fixture.configPath, "utf-8"));
    tracked.runtime.configs = {
      codex: {
        target: "~/.codex/config.toml",
        managed: {
          features: {
            memories: true,
            multi_agent_v2: {
              enabled: true,
              max_concurrent_threads_per_session: 10,
            },
          },
          agents: { max_depth: 1 },
          memories: { generate_memories: true, use_memories: true },
        },
      },
    };
    writeFileSync(
      fixture.configPath,
      `${JSON.stringify(tracked, null, 2)}\n`,
      "utf-8",
    );

    const home = join(root, "home");
    const codexHome = join(home, ".codex");
    mkdirSync(codexHome, { recursive: true });
    const configPath = join(codexHome, "config.toml");
    writeFileSync(
      configPath,
      `[features]\nmemories = true\n\n[features.multi_agent_v2]\nenabled = true\nmax_concurrent_threads_per_session = 4\n\n[agents]\nmax_depth = 1\n\n[memories]\ngenerate_memories = true\nuse_memories = true\n`,
      "utf-8",
    );

    const fakeBin = join(root, "bin");
    mkdirSync(fakeBin);
    const fakeCodex = join(fakeBin, "codex");
    writeFileSync(
      fakeCodex,
      `#!/bin/sh
echo "config loader rejected candidate" >&2
exit 23
`,
      "utf-8",
    );
    chmodSync(fakeCodex, 0o755);
    const env = { HOME: home, PATH: `${fakeBin}:/usr/bin:/bin` };

    const uninitializedTopLevelSync = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--json",
      ],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.notEqual(uninitializedTopLevelSync.status, 0);
    assert.match(
      uninitializedTopLevelSync.stderr,
      /runtime_profile_uninitialized.*ax sync --profile <name>/,
    );
    assert.match(
      readFileSync(configPath, "utf-8"),
      /max_concurrent_threads_per_session = 4/,
    );
    assert.equal(existsSync(fixture.runtimeRoot), false);

    const rejectedTopLevelSync = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--profile",
        "personal",
        "--json",
      ],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.notEqual(rejectedTopLevelSync.status, 0);
    assert.match(
      rejectedTopLevelSync.stderr,
      /managed_config_validator_failed: config loader rejected candidate/,
    );
    assert.equal(
      existsSync(join(fixture.installRoot, "agents", "skills", "explore")),
      false,
    );

    writeFileSync(
      fakeCodex,
      `#!/bin/sh
test "$1" = "features" || exit 20
test "$2" = "list" || exit 21
grep -q "max_concurrent_threads_per_session = 10" "$CODEX_HOME/config.toml" || exit 22
exit 0
`,
      "utf-8",
    );
    chmodSync(fakeCodex, 0o755);

    const status = runAx(
      ["--config", fixture.configPath, "configs", "status", "--json"],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(status.status, 1, status.stderr || status.stdout);
    const statusReport = JSON.parse(status.stdout) as {
      tools: { codex: { drift: Array<{ path: string; expected: number }> } };
    };
    assert.deepEqual(statusReport.tools.codex.drift, [
      {
        path: "features.multi_agent_v2.max_concurrent_threads_per_session",
        expected: 10,
        actual: 4,
        reason: "different",
      },
    ]);

    const sync = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "configs",
        "sync",
        "--json",
      ],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(sync.status, 0, sync.stderr || sync.stdout);
    assert.match(
      readFileSync(configPath, "utf-8"),
      /max_concurrent_threads_per_session = 10/,
    );

    const validate = runAx(
      ["--config", fixture.configPath, "configs", "validate", "--json"],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(validate.status, 0, validate.stderr || validate.stdout);
    assert.equal(
      (
        JSON.parse(validate.stdout) as {
          tools: { codex: { validator: string } };
        }
      ).tools.codex.validator,
      "passed",
    );

    const topLevelSync = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "sync",
        "--profile",
        "personal",
        "--json",
      ],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(
      topLevelSync.status,
      0,
      topLevelSync.stderr || topLevelSync.stdout,
    );
    assert.deepEqual(
      (
        JSON.parse(topLevelSync.stdout) as {
          managedConfigs: { changedPaths: string[] };
        }
      ).managedConfigs.changedPaths,
      [],
    );

    const target = join(root, "target");
    gitInit(target);
    const topLevelStatus = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "status",
        "--json",
      ],
      { cwd: target, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(
      topLevelStatus.status,
      0,
      topLevelStatus.stderr || topLevelStatus.stdout,
    );
    assert.equal(
      (
        JSON.parse(topLevelStatus.stdout) as {
          managedConfigs: { ok: boolean };
        }
      ).managedConfigs.ok,
      true,
    );

    writeFileSync(
      configPath,
      readFileSync(configPath, "utf-8").replace(
        "max_concurrent_threads_per_session = 10",
        "max_concurrent_threads_per_session = 4",
      ),
    );
    const topLevelValidate = runAx(
      [
        "--config",
        fixture.configPath,
        "--runtime-root",
        fixture.runtimeRoot,
        "validate",
        "--json",
      ],
      { cwd: target, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(topLevelValidate.status, 1, topLevelValidate.stderr);
    const validationReport = JSON.parse(topLevelValidate.stdout) as {
      ok: boolean;
      managedConfigs: {
        ok: boolean;
        tools: { codex: { validator: string; drift: unknown[] } };
      };
    };
    assert.equal(validationReport.ok, false);
    assert.equal(validationReport.managedConfigs.ok, false);
    assert.equal(
      validationReport.managedConfigs.tools.codex.validator,
      "not_run",
    );
    assert.equal(validationReport.managedConfigs.tools.codex.drift.length, 1);
  });
});

test("legacy mutation commands fail without creating runtime state", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const result = runAx(["--config", fixture.configPath, "install"], {
      cwd: root,
      sourceRoot: fixture.sourceRoot,
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Use ax sync/);
    assert.equal(existsSync(fixture.runtimeRoot), false);
  });
});

test("OpenSpec sync diagnoses PATH CLI and converges missing setup transactionally", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const target = join(root, "project");
    gitInit(target);
    const fakeBin = join(root, "bin");
    mkdirSync(fakeBin);
    const fakeOpenSpec = join(fakeBin, "openspec");
    writeFileSync(
      fakeOpenSpec,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "openspec-test 1.0"; exit 0; fi
write_skill() {
  mkdir -p ".pi/skills/$1"
  cat > ".pi/skills/$1/SKILL.md" <<EOF
---
name: $1
description: Use when implementing a change
---
# $1
EOF
}
write_skill openspec-apply-change
write_skill openspec-explore
write_skill openspec-propose
mkdir -p .pi/skills/openspec-archive-change .pi/prompts
cat > .pi/skills/openspec-archive-change/SKILL.md <<'EOF'
${readFileSync(new URL("../fixtures/openspec-1.15.0/archive-skill.txt", import.meta.url), "utf-8")}EOF
cat > .pi/prompts/opsx-archive.md <<'EOF'
${readFileSync(new URL("../fixtures/openspec-1.15.0/archive-prompt.txt", import.meta.url), "utf-8")}EOF
for command in apply explore propose; do
  printf '# %s command\n' "$command" > ".pi/prompts/opsx-$command.md"
done
printf '\\n   **Handle states:**\\n   - Otherwise: proceed to implementation\\n' >> .pi/skills/openspec-apply-change/SKILL.md
printf '\\n   **Handle states:**\\n   - Otherwise: proceed to implementation\\n' >> .pi/prompts/opsx-apply.md
exit 0
`,
      "utf-8",
    );
    chmodSync(fakeOpenSpec, 0o755);
    const contextFile = join(root, "context.md");
    writeFileSync(contextFile, "Test project context\n", "utf-8");
    const result = runAx(
      [
        "--config",
        fixture.configPath,
        "openspec",
        "sync",
        "--context-file",
        contextFile,
        "--json",
      ],
      {
        cwd: target,
        sourceRoot: fixture.sourceRoot,
        env: { PATH: `${fakeBin}:/usr/bin:/bin` },
      },
    );
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const output = JSON.parse(result.stdout) as {
      state: string;
      cliPath: string;
      cliVersion: string;
    };
    assert.equal(output.state, "configured");
    assert.equal(output.cliPath, fakeOpenSpec);
    assert.equal(output.cliVersion, "openspec-test 1.0");
    const canonicalSkill = join(
      target,
      ".agents",
      "skills",
      "openspec-apply-change",
      "SKILL.md",
    );
    assert.match(
      readFileSync(canonicalSkill, "utf-8"),
      /Explicit-only developer command/,
    );
    const skillLink = join(target, ".pi/skills/openspec-apply-change");
    assert.equal(lstatSync(skillLink).isSymbolicLink(), true);
    assert.equal(
      readlinkSync(skillLink),
      relative(dirname(skillLink), dirname(canonicalSkill)),
    );
    const promptLink = join(target, ".pi/prompts/opsx-apply.md");
    assert.equal(lstatSync(promptLink).isSymbolicLink(), true);
    assert.equal(
      readlinkSync(promptLink),
      "../../.agents/commands/opsx/apply.md",
    );
    assert.match(
      readFileSync(promptLink, "utf-8"),
      /Invoke only as \/opsx-apply/,
    );
    for (const path of [
      ".pi/skills/openspec-archive-change/SKILL.md",
      ".pi/prompts/opsx-archive.md",
    ]) {
      const archive = readFileSync(join(target, path), "utf-8");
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

    const validate = runAx(
      ["--config", fixture.configPath, "openspec", "validate", "--json"],
      {
        cwd: target,
        sourceRoot: fixture.sourceRoot,
        env: { PATH: `${fakeBin}:/usr/bin:/bin` },
      },
    );
    assert.equal(validate.status, 0, validate.stderr || validate.stdout);
  });
});

test("OpenSpec sync fails before mutation when the PATH CLI is unavailable", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const target = join(root, "project");
    gitInit(target);
    const contextFile = join(root, "context.md");
    writeFileSync(contextFile, "Context\n", "utf-8");
    const result = runAx(
      [
        "--config",
        fixture.configPath,
        "openspec",
        "sync",
        "--context-file",
        contextFile,
      ],
      {
        cwd: target,
        sourceRoot: fixture.sourceRoot,
        env: { PATH: "/usr/bin:/bin" },
      },
    );
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /openspec_cli_unavailable/);
    assert.equal(existsSync(join(target, "openspec")), false);
  });
});

function withoutGitRepositoryEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}
