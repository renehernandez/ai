import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { main } from "../../scripts/ax.ts";
import {
  createRuntimeSource,
  gitInit,
  withoutGitRepositoryEnv,
} from "../fixtures/ax-cli.ts";
import { cliOutput } from "../fixtures/cli.ts";
import { withProcessScope } from "../fixtures/process-scope.ts";

const repoRoot = process.cwd();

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
  const io = cliOutput();
  io.result.status = withProcessScope(
    {
      cwd: input.cwd,
      env: {
        ...withoutGitRepositoryEnv(),
        AX_SOURCE_ROOT: input.sourceRoot,
        AX_ISOLATED_RUNTIME: "1",
        ...input.env,
      },
    },
    () => main(args, io),
  );
  return io.result;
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

test("shim install records the Node path and launcher independently of caller cwd", () => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const target = join(root, "target");
    const home = join(root, "home");
    gitInit(target);
    const result = runAx(["shim", "install"], {
      cwd: target,
      sourceRoot: fixture.sourceRoot,
      env: { HOME: home },
    });
    assert.equal(result.status, 0, result.stderr);
    const installed = JSON.parse(result.stdout);
    assert.equal(installed.executable, true);
    assert.equal(installed.sourceRoot, fixture.sourceRoot);
    assert.equal(installed.shimPath, join(home, ".local/bin/ax"));
    const script = readFileSync(installed.shimPath, "utf8");
    assert.ok(script.includes(`node='${process.execPath}'`));
    assert.ok(
      script.includes(
        `exec "$node" '${join(fixture.sourceRoot, "bin/ax.mjs")}' "$@"`,
      ),
    );
    assert.match(script, /vp run ax shim install, then ax sync/);
  });
});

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
    const config = JSON.parse(
      readFileSync(join(repoRoot, "ax.config.json"), "utf8"),
    );
    tracked.runtime.retireHerdrConfig = config.runtime.retireHerdrConfig;
    tracked.profiles.work = { ...tracked.profiles.personal };
    for (const profile of ["personal", "work"]) {
      tracked.profiles[profile].configs = {
        pi: config.profiles[profile].configs.pi,
      };
    }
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
      piWebSearch: config.runtime.configs.piWebSearch,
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
    const searchConfig = join(home, ".pi/agent/web-search.json");
    const userSearch = '{"provider":"custom-provider"}\n';
    const installedPi = join(fixture.installRoot, "agents/hooks/pi");
    const app = join(home, ".config/herdr-app");
    const templates = join(home, ".config/herdr-core/templates");
    const keys = join(app, "keys.json");
    const programs = join(app, "programs.json");
    const launch = [
      "sh",
      "-c",
      'exec node "$HOME/.agents/hooks/pi/launch.ts" planner',
    ];
    const retired = [
      join(templates, "ax-plan.md"),
      join(app, "mods/projects"),
      join(app, "mods/projects-edit/main.js"),
      join(app, "layouts/projects.json"),
    ];
    const kept = new Map([
      [join(templates, "reviewer.md"), "custom template\n"],
      [
        join(templates, "ax-review.md"),
        "custom template in the old AX namespace\n",
      ],
      [join(app, "mods/other/main.js"), "unrelated mod\n"],
      [join(app, "mods/projects-edit/notes.md"), "user-owned file\n"],
      [join(app, "layouts/my-projects.json"), "{}\n"],
    ]);
    const linkedTemplate = join(templates, "ax-linked.md");
    const original = new Map([
      [
        retired[0],
        "---\nname: ax-plan\ndescription: Planner on claude-bridge/claude-opus-5-5:medium. Generated by AX from the selected profile's Pi route table.\ncommand: node ~/.agents/hooks/pi/launch.ts planner --provider claude-bridge --model claude-opus-5-5 --thinking medium\n---\n",
      ],
      [join(retired[1], "main.js"), "old projects mod\n"],
      [retired[2], "old projects-edit mod\n"],
      [retired[3], "{}\n"],
      ...kept,
      [
        keys,
        JSON.stringify({
          global: {
            "cmd-k cmd-p": "mod.open:projects-edit",
            "cmd-k cmd-s": "custom-action",
            "cmd-n": { args: { argv: launch }, command: "space.new" },
            "cmd-b": "unrelated-action",
          },
          keep: true,
        }),
      ],
      [
        programs,
        JSON.stringify({
          programs: {
            pi: { run: launch },
            other: { run: ["other"] },
          },
        }),
      ],
    ]);
    for (const [path, content] of original) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    const generated = ["projects", "projects-edit"].flatMap((mod) =>
      ["jsconfig.json", "gpui-kit.d.ts", "herdr.d.ts"].map((name) =>
        join(app, "mods", mod, name),
      ),
    );
    for (const path of generated) writeFileSync(path, "app-generated\n");
    symlinkSync(join(templates, "reviewer.md"), linkedTemplate);
    mkdirSync(dirname(settings), { recursive: true });
    for (const profile of ["personal", "work"] as const) {
      if (profile === "work") {
        writeFileSync(searchConfig, userSearch);
        writeFileSync(
          programs,
          JSON.stringify({
            programs: {
              pi: { run: launch, label: "Custom Pi name" },
              other: { run: ["other"] },
            },
          }),
        );
      }
      writeFileSync(
        settings,
        JSON.stringify({
          defaultModel: "workstation",
          extensions: ["~/.agents/hooks/pi/side.ts", "~/my-own.ts"],
        }),
      );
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
      const syncedSettings = JSON.parse(readFileSync(settings, "utf-8"));
      assert.equal(
        syncedSettings.defaultModel,
        profile === "personal" ? "claude-opus-5-5" : "workstation",
      );
      assert.deepEqual(syncedSettings.extensions, [
        "~/my-own.ts",
        "~/.agents/hooks/pi/enforcement.ts",
      ]);
      assert.deepEqual(Object.keys(report.managedConfigs.tools).sort(), [
        "pi",
        "piModels",
        ...(profile === "personal" ? ["piWebSearch"] : []),
      ]);
      const search = readFileSync(searchConfig, "utf8");
      if (profile === "personal")
        assert.deepEqual(JSON.parse(search), {
          provider: "openai-codex",
          model: "gpt-6.1-terra",
        });
      else assert.equal(search, userSearch);
      assert.equal(
        report.changedPaths.includes(searchConfig),
        profile === "personal",
      );
      assert.ok(
        report.retirementNotes.includes(
          "Kept ~/.config/herdr-core/templates/ax-review.md: not an AX-generated template",
        ),
      );
      assert.deepEqual(JSON.parse(readFileSync(keys, "utf8")), {
        global: { "cmd-k cmd-s": "custom-action", "cmd-b": "unrelated-action" },
        keep: true,
      });
      assert.deepEqual(JSON.parse(readFileSync(programs, "utf8")), {
        programs: {
          ...(profile === "work" ? { pi: { label: "Custom Pi name" } } : {}),
          other: { run: ["other"] },
        },
      });
      assert.ok(report.changedPaths.includes(programs));
      assert.ok(
        report.retirementNotes.includes(
          "Kept ~/.config/herdr-app/keys.json global.cmd-k cmd-s: user-changed value",
        ),
      );
      assert.ok(
        report.retirementNotes.includes(
          "Kept ~/.config/herdr-app/mods/projects-edit: contains files AX did not install",
        ),
      );
      assert.ok(
        !report.retirementNotes.some((note: string) =>
          note.startsWith("Kept ~/.config/herdr-app/mods/projects:"),
        ),
      );
      for (const path of generated) assert.equal(existsSync(path), false, path);
      assert.ok(lstatSync(linkedTemplate).isSymbolicLink());
      for (const path of [keys, ...retired])
        assert.equal(
          report.changedPaths.includes(path),
          profile === "personal",
          path,
        );
      for (const path of retired) assert.equal(existsSync(path), false, path);
      for (const [path, content] of kept)
        assert.equal(readFileSync(path, "utf8"), content);
      assert.equal(
        JSON.parse(readFileSync(join(installedPi, "routes.json"), "utf-8"))[
          profileRole
        ].routes[0],
        expectedRoute[profile],
      );
      assert.equal(existsSync(join(installedPi, "routes")), false);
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
      mise: {
        target: "~/.config/mise/config.toml",
        managed: { tools: { node: "26.3.0" } },
      },
    };
    writeFileSync(
      fixture.configPath,
      `${JSON.stringify(tracked, null, 2)}\n`,
      "utf-8",
    );

    const home = join(root, "home");
    const miseConfigDir = join(home, ".config", "mise");
    mkdirSync(miseConfigDir, { recursive: true });
    const configPath = join(miseConfigDir, "config.toml");
    writeFileSync(configPath, '[tools]\nnode = "26.0.0"\n', "utf-8");

    const fakeBin = join(root, "bin");
    mkdirSync(fakeBin);
    const fakeMise = join(fakeBin, "mise");
    writeFileSync(
      fakeMise,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "2026.11.0"; exit 0; fi
echo "config loader rejected candidate" >&2
exit 23
`,
      "utf-8",
    );
    chmodSync(fakeMise, 0o755);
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
    assert.match(readFileSync(configPath, "utf-8"), /node = "26\.0\.0"/);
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
      fakeMise,
      `#!/bin/sh
if [ "$1" = "--version" ]; then echo "2026.11.0"; exit 0; fi
test "$*" = "ls --global --offline --json" || exit 20
grep -q 'node = "26.3.0"' "$MISE_GLOBAL_CONFIG_FILE" || exit 22
`,
      "utf-8",
    );
    chmodSync(fakeMise, 0o755);

    const status = runAx(
      ["--config", fixture.configPath, "configs", "status", "--json"],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(status.status, 1, status.stderr || status.stdout);
    const statusReport = JSON.parse(status.stdout) as {
      tools: { mise: { drift: Array<{ path: string; expected: string }> } };
    };
    assert.deepEqual(statusReport.tools.mise.drift, [
      {
        path: "tools.node",
        expected: "26.3.0",
        actual: "26.0.0",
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
    assert.match(readFileSync(configPath, "utf-8"), /node = "26\.3\.0"/);

    const validate = runAx(
      ["--config", fixture.configPath, "configs", "validate", "--json"],
      { cwd: root, sourceRoot: fixture.sourceRoot, env },
    );
    assert.equal(validate.status, 0, validate.stderr || validate.stdout);
    assert.equal(
      (
        JSON.parse(validate.stdout) as {
          tools: { mise: { validator: string } };
        }
      ).tools.mise.validator,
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
        'node = "26.3.0"',
        'node = "26.0.0"',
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
        tools: { mise: { validator: string; drift: unknown[] } };
      };
    };
    assert.equal(validationReport.ok, false);
    assert.equal(validationReport.managedConfigs.ok, false);
    assert.equal(
      validationReport.managedConfigs.tools.mise.validator,
      "not_run",
    );
    assert.equal(validationReport.managedConfigs.tools.mise.drift.length, 1);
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
