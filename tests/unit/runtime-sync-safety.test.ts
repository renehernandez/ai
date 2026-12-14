import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  lstatSync,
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
import { prepareManagedConfigs } from "../../scripts/ax/config-sync.ts";
import { defaultRuntimeRoot } from "../../scripts/ax/profile-state.ts";
import {
  assertVerifiedLiveSource,
  type AxRuntimeConfig,
  sourceIsVerifiedForLiveMutation,
  syncRuntime,
} from "../../scripts/ax/runtime-sync.ts";

type Fixture = {
  sourceRoot: string;
  runtimeRoot: string;
  installRoot: string;
  config: AxRuntimeConfig;
};

function withTempDir(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "runtime-sync-safety-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

function runGit(args: string[], cwd: string): string {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")),
  );
  const result = spawnSync(
    "git",
    [
      "-c",
      "user.email=ax@example.test",
      "-c",
      "user.name=AX Test",
      "-c",
      "commit.gpgsign=false",
      "-c",
      "core.hooksPath=/dev/null",
      ...args,
    ],
    { cwd, encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] },
  );
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed\n${result.error?.message ?? ""}\n${result.stderr}\n${result.stdout}`,
  );
  return result.stdout.trim();
}

function commitFile(
  cwd: string,
  path: string,
  content: string,
  message: string,
): void {
  writeFileSync(join(cwd, path), content, "utf8");
  runGit(["add", path], cwd);
  runGit(["commit", "-m", message], cwd);
}

function withGitFixture(
  callback: (root: string, plain: string, disposable: string) => void,
): void {
  withTempDir((root) => {
    const remote = join(root, "remote.git");
    const seed = join(root, "seed");
    const plain = join(root, "plain", "source");
    const disposable = join(root, ".codex", "worktrees", "fixture", "source");
    runGit(["init", "--bare", "-b", "main", remote], root);
    runGit(["init", "-b", "main", seed], root);
    commitFile(seed, "README.md", "base\n", "base");
    runGit(["remote", "add", "origin", remote], seed);
    runGit(["push", "origin", "main"], seed);
    runGit(["clone", remote, plain], root);
    runGit(["clone", remote, disposable], root);
    callback(root, plain, disposable);
  });
}

test("a clean default-branch worktree under .codex/worktrees is refused as a live-runtime source", () => {
  withGitFixture((root, plain, disposable) => {
    assert.equal(sourceIsVerifiedForLiveMutation(plain), true);
    assert.equal(sourceIsVerifiedForLiveMutation(disposable), false);
    const { HOME, AX_ISOLATED_RUNTIME } = process.env;
    try {
      process.env.HOME = join(root, "home");
      delete process.env.AX_ISOLATED_RUNTIME;
      assert.throws(
        () => assertVerifiedLiveSource(disposable, defaultRuntimeRoot()),
        /disposable worktree requires an isolated runtime root/u,
      );
    } finally {
      if (HOME === undefined) delete process.env.HOME;
      else process.env.HOME = HOME;
      if (AX_ISOLATED_RUNTIME === undefined)
        delete process.env.AX_ISOLATED_RUNTIME;
      else process.env.AX_ISOLATED_RUNTIME = AX_ISOLATED_RUNTIME;
    }
  });
});

function fixture(root: string): Fixture {
  const sourceRoot = join(root, "source");
  const runtimeRoot = join(root, "runtime");
  const installRoot = join(root, "installed");
  for (const name of ["explore", "plan", "execute", "review", "finish"]) {
    const skill = join(sourceRoot, "skills", name);
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, "SKILL.md"), `# ${name}\n`, "utf-8");
  }
  mkdirSync(join(sourceRoot, "instructions"), { recursive: true });
  writeFileSync(join(sourceRoot, "instructions", "AGENTS.md"), "# Agents\n");

  return {
    sourceRoot,
    runtimeRoot,
    installRoot,
    config: {
      version: 1,
      runtime: {
        retiredSkills: [],
        canonicalSkillsDir: join(installRoot, "agents", "skills"),
        skillSymlinkTargets: [join(installRoot, "codex", "skills")],
        instructionSymlinkTargets: {
          agents: join(installRoot, "agents"),
          codex: join(installRoot, "codex"),
        },
      },
      profiles: {
        personal: {
          include: ["modes"],
          paths: [
            {
              sourcePath: "instructions/AGENTS.md",
              targetPath: "AGENTS.md",
            },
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
      },
    },
  };
}

test("candidate validation completes before existing targets are replaced", () => {
  withTempDir((root) => {
    const input = fixture(root);
    const target = join(
      input.installRoot,
      "agents",
      "skills",
      "explore",
      "SKILL.md",
    );
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, "# Existing\n", "utf-8");
    rmSync(join(input.sourceRoot, "skills", "finish", "SKILL.md"));

    assert.throws(
      () => syncRuntime({ ...input, profile: "personal" }),
      /skill_missing/,
    );
    assert.equal(readFileSync(target, "utf-8"), "# Existing\n");
  });
});

test("runtime configuration rejects escapes and overlapping target roots", () => {
  const scenarios: Array<{
    mutate: (input: Fixture, root: string) => void;
    expected: RegExp;
  }> = [
    {
      mutate: (input) => {
        const source = input.config.blocks.modes.skills?.[0];
        if (source) source.names = ["../escape"];
      },
      expected: /skill_name_invalid/,
    },
    {
      mutate: (input) => {
        input.config.profiles.personal.paths = [
          {
            sourcePath: "instructions/AGENTS.md",
            targetPath: "../AGENTS.md",
          },
        ];
      },
      expected: /instruction_target_path_invalid/,
    },
    {
      mutate: (input) => {
        input.config.runtime.skillSymlinkTargets = [
          input.config.runtime.canonicalSkillsDir,
        ];
      },
      expected: /runtime_root_overlap/,
    },
  ];

  for (const scenario of scenarios) {
    withTempDir((root) => {
      const input = fixture(root);
      scenario.mutate(input, root);
      assert.throws(
        () => syncRuntime({ ...input, profile: "personal" }),
        scenario.expected,
      );
    });
  }
});

test("runtime profile selection is explicit and locally persisted", () => {
  withTempDir((root) => {
    const input = fixture(root);
    assert.throws(
      () => syncRuntime({ ...input, profile: "missing" }),
      /selected_profile_unknown.*missing.*personal/,
    );
    // Inherited object names are never profiles.
    for (const profile of ["constructor", "toString"])
      assert.throws(
        () => syncRuntime({ ...input, profile }),
        /selected_profile_unknown/,
        profile,
      );

    const first = syncRuntime({ ...input, profile: "personal" });
    assert.equal(first.selectedProfile, "personal");
    assert.equal(syncRuntime(input).selectedProfile, "personal");
    assert.throws(
      () => syncRuntime({ ...input, surface: "skills", profile: "personal" }),
      /profile_selection_scoped/,
    );
  });
});

test("hook sync installs only the selected profile's Pi route table as routes.json", () => {
  withTempDir((root) => {
    const input = fixture(root);
    input.config.profiles.work = { ...input.config.profiles.personal };
    input.config.runtime.hooks = {
      canonicalDir: join(input.installRoot, "agents", "hooks"),
    };
    const routes = join(input.sourceRoot, "hooks/pi/routes");
    mkdirSync(routes, { recursive: true });
    const roles = readFileSync("hooks/pi/routes/roles.json", "utf8");
    const personal = readFileSync("hooks/pi/routes/personal.json", "utf8");
    const work = readFileSync("hooks/pi/routes/work.json", "utf8");
    writeFileSync(join(routes, "roles.json"), roles);
    writeFileSync(join(routes, "personal.json"), personal);
    assert.throws(
      () => syncRuntime({ ...input, profile: "work" }),
      /pi_routes_missing: pi\/routes\/work.json/,
    );
    writeFileSync(join(routes, "work.json"), "{}");
    assert.throws(
      () => syncRuntime({ ...input, profile: "work" }),
      /Invalid Pi model mapping: work\/opus/,
    );
    writeFileSync(join(routes, "work.json"), work);
    const malformed = [
      [roles.replace('"fast"', '"turbo"'), /unknown roles\.turbo/u],
      [
        roles.replace('"implementer"', '"builder"'),
        /unknown standard\.builder/u,
      ],
      [
        roles.replace(
          '"default": "opus:medium", "alternate": "astra:medium"',
          "",
        ),
        /missing standard\.coordinator\.default/u,
      ],
      [
        roles.replace('"opus:medium"', '""'),
        /Invalid Pi family assignment: standard\.coordinator\.default/u,
      ],
      [
        roles.replace('"opus:medium"', '"opus:extreme"'),
        /Invalid Pi family assignment: standard\.coordinator\.default/u,
      ],
      [
        roles.replace(
          '"alternate": "astra:medium"',
          '"alternate": "opus:medium"',
        ),
        /Duplicate Pi route: standard\.coordinator\.alternate/u,
      ],
    ] as const;
    for (const [table, error] of malformed) {
      writeFileSync(join(routes, "roles.json"), table);
      assert.throws(() => syncRuntime({ ...input, profile: "work" }), error);
    }
    writeFileSync(join(routes, "roles.json"), roles);
    const installed = join(input.installRoot, "agents/hooks/pi");
    mkdirSync(installed, { recursive: true });
    writeFileSync(
      join(installed, "provider-route.ts"),
      "// Old synced helper.\n",
    );
    for (const [profile, models] of [
      ["personal", personal],
      ["work", work],
    ]) {
      syncRuntime({ ...input, profile });
      const table = JSON.parse(
        readFileSync(join(installed, "routes.json"), "utf-8"),
      );
      assert.deepEqual(Object.keys(table).sort(), [
        "fast",
        "shared",
        "standard",
        "toil",
      ]);
      assert.equal(
        table.toil["code-review"].diff.route,
        `${JSON.parse(models).sonnet}:high`,
      );
      assert.deepEqual(readdirSync(installed), ["routes.json"]);
    }
  });
});

test("config, assets and profile switch commit together and roll back with private permissions", () => {
  withTempDir((root) => {
    const input = fixture(root);
    input.config.profiles.work = { ...input.config.profiles.personal };
    syncRuntime({ ...input, profile: "personal" });
    const home = join(root, "config-home");
    const target = join(home, ".pi/agent/settings.json");
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, '{"defaultModel":"old"}');
    chmodSync(target, 0o600);
    input.config.runtime.configs = {
      pi: {
        target: "~/.pi/agent/settings.json",
        managedPaths: [{ path: ["defaultModel"], value: "new" }],
      },
    };
    const configOptions = {
      ...input,
      home,
      liveHome: join(root, "live"),
      sourceVerified: false,
    };
    writeFileSync(
      join(input.sourceRoot, "instructions/AGENTS.md"),
      "# Changed\n",
    );
    assert.throws(
      () =>
        syncRuntime({
          ...input,
          profile: "work",
          preparedConfigs: prepareManagedConfigs(configOptions),
          transactionFault: (point) => {
            if (point === `after-target:${target}`)
              throw new Error("injected config failure");
          },
        }),
      /injected config failure/,
    );
    assert.equal(readFileSync(target, "utf-8"), '{"defaultModel":"old"}');
    assert.equal(lstatSync(target).mode & 0o777, 0o600);
    assert.equal(
      readFileSync(join(input.installRoot, "agents/AGENTS.md"), "utf-8"),
      "# Agents\n",
    );
    assert.equal(
      JSON.parse(
        readFileSync(join(input.runtimeRoot, "selected-profile.json"), "utf-8"),
      ).selectedProfile,
      "personal",
    );
    syncRuntime({
      ...input,
      profile: "work",
      preparedConfigs: prepareManagedConfigs(configOptions),
    });
    assert.equal(JSON.parse(readFileSync(target, "utf-8")).defaultModel, "new");
    assert.equal(lstatSync(target).mode & 0o777, 0o600);
    assert.equal(
      readFileSync(join(input.installRoot, "agents/AGENTS.md"), "utf-8"),
      "# Changed\n",
    );
    assert.equal(
      JSON.parse(
        readFileSync(join(input.runtimeRoot, "selected-profile.json"), "utf-8"),
      ).selectedProfile,
      "work",
    );
  });
});

test("concurrent config modification aborts combined sync before replacing assets", () => {
  withTempDir((root) => {
    const input = fixture(root);
    const home = join(root, "config-home");
    input.config.runtime.configs = {
      pi: {
        target: "~/.pi/agent/settings.json",
        managedPaths: [{ path: ["defaultModel"], value: "new" }],
      },
    };
    const preparedConfigs = prepareManagedConfigs({
      ...input,
      home,
      liveHome: join(root, "live"),
      sourceVerified: false,
    });
    const target = join(home, ".pi/agent/settings.json");
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, '{"concurrent":true}');
    assert.throws(
      () => syncRuntime({ ...input, profile: "personal", preparedConfigs }),
      /target_changed/,
    );
    assert.equal(readFileSync(target, "utf-8"), '{"concurrent":true}');
    assert.throws(
      () => lstatSync(join(input.installRoot, "agents/AGENTS.md")),
      /ENOENT/,
    );
  });
});
