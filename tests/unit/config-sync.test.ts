import assert from "node:assert/strict";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  applyPreparedManagedConfigs,
  inspectManagedConfigs,
  prepareManagedConfigs,
  syncManagedConfigs,
  validateManagedConfigs,
} from "../../scripts/ax/config-sync.ts";
import type { AxRuntimeConfig } from "../../scripts/ax/runtime-sync.ts";
import { runMiseConfigValidator } from "../../scripts/ax/toml-config.ts";

function withTempDir(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "managed-config-sync-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const misePins = {
  node: "26.3.0",
  pnpm: "12.16.1",
  "npm:@earendil-works/pi-coding-agent": "1.5.0",
  "npm:@fission-ai/openspec": "1.15.0",
};

function miseOptions(root: string, tools: Record<string, string> = misePins) {
  const config: AxRuntimeConfig = {
    version: 1,
    runtime: {
      canonicalSkillsDir: "~/.agents/skills",
      skillSymlinkTargets: ["~/.codex/skills"],
      configs: {
        mise: { target: "~/.config/mise/config.toml", managed: { tools } },
      },
    },
    profiles: { personal: { include: [], paths: [] } },
    blocks: {},
  };
  return {
    sourceRoot: join(root, "source"),
    config,
    runtimeRoot: join(root, "isolated-runtime"),
    home: join(root, "isolated-home"),
    liveHome: join(root, "live-home"),
    sourceVerified: false,
    miseValidator: (candidateHome: string) => {
      assert.match(
        readFileSync(join(candidateHome, "config.toml"), "utf-8"),
        /^"npm:@earendil-works\/pi-coding-agent" = "1\.5\.0"$/m,
      );
      return { status: 0 };
    },
  };
}

function matchingToml(): string {
  return `[tools]\n${Object.entries(misePins)
    .map(
      ([name, version]) =>
        `${JSON.stringify(name)} = ${JSON.stringify(version)}\n`,
    )
    .join("")}`;
}

const userMiseConfig = `# personal tools
[tools]
"npm:ccmanager" = "latest"
ruby = "3.4.1"
"npm:@fission-ai/openspec" = "1.2.0" # pinned by hand
`;

function writeMiseConfig(home: string, content: string): string {
  const path = join(home, ".config", "mise", "config.toml");
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, content, "utf-8");
  return path;
}

test("status reports exact managed paths and path-specific drift", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(input.home, matchingToml());
    const matching = inspectManagedConfigs(input);

    assert.equal(matching.ok, true);
    assert.deepEqual(matching.tools.mise.managedPaths, [
      "tools.node",
      "tools.npm:@earendil-works/pi-coding-agent",
      "tools.npm:@fission-ai/openspec",
      "tools.pnpm",
    ]);

    writeFileSync(path, matchingToml().replace('"26.3.0"', '"26.0.0"'));
    const drifted = inspectManagedConfigs(input);
    assert.equal(drifted.ok, false);
    assert.deepEqual(drifted.tools.mise.drift, [
      {
        path: "tools.node",
        expected: "26.3.0",
        actual: "26.0.0",
        reason: "different",
      },
    ]);
    assert.match(drifted.findings[0], /mise\.tools\.node/);
  });
});

test("sync inserts managed keys before an array-of-tables boundary", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const original = `${matchingToml().replace(/^"node".*\n/m, "")}\n[[plugins]]\nname = "machine-plugin"\n`;
    const path = writeMiseConfig(input.home, original);

    syncManagedConfigs(input);

    assert.match(
      readFileSync(path, "utf-8"),
      /node = "26\.3\.0"\n\n\[\[plugins]]\nname = "machine-plugin"/,
    );
  });
});

test("sync creates a minimal private config when the target is absent", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = join(input.home, ".config", "mise", "config.toml");

    const result = syncManagedConfigs(input);

    assert.deepEqual(result.changedPaths, [path]);
    assert.equal(lstatSync(path).mode & 0o777, 0o600);
    assert.equal(inspectManagedConfigs(input).ok, true);
  });
});

test("matching sync validates but does not rewrite the target", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(input.home, matchingToml());
    chmodSync(path, 0o640);
    const prepared = prepareManagedConfigs(input);
    let applyCalled = false;

    const result = applyPreparedManagedConfigs(prepared, {
      beforeApply: () => {
        applyCalled = true;
      },
    });

    assert.deepEqual(result.changedPaths, []);
    assert.equal(applyCalled, false);
    assert.equal(lstatSync(path).mode & 0o777, 0o640);
    assert.equal(readFileSync(path, "utf-8"), matchingToml());
  });
});

test("concurrent target changes abort the atomic apply", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(
      input.home,
      matchingToml().replace('"26.3.0"', '"26.0.0"'),
    );
    const prepared = prepareManagedConfigs(input);
    const userUpdate = `${matchingToml()}\n# user update\n`;

    assert.throws(
      () =>
        applyPreparedManagedConfigs(prepared, {
          beforeApply: () => writeFileSync(path, userUpdate, "utf-8"),
        }),
      /managed_config_target_changed/,
    );
    assert.equal(readFileSync(path, "utf-8"), userUpdate);
  });
});

test("unverified source requires isolated HOME as well as runtime state", () => {
  withTempDir((root) => {
    const liveHome = join(root, "live-home");
    const input = { ...miseOptions(root), home: liveHome, liveHome };
    writeMiseConfig(liveHome, matchingToml());

    assert.throws(
      () => syncManagedConfigs(input),
      /config sync requires isolated HOME and runtime roots/,
    );
  });
});

test("physical HOME identity prevents a symlink alias from reaching live config", () => {
  withTempDir((root) => {
    const liveHome = join(root, "live-home");
    writeMiseConfig(liveHome, matchingToml());
    const homeAlias = join(root, "isolated-looking-home");
    symlinkSync(liveHome, homeAlias);
    const input = { ...miseOptions(root), home: homeAlias, liveHome };

    assert.throws(
      () => syncManagedConfigs(input),
      /config sync requires isolated HOME and runtime roots/,
    );
  });
});

test("symlinked targets and noncanonical managed paths fail closed", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const miseDir = join(input.home, ".config", "mise");
    mkdirSync(miseDir, { recursive: true });
    const path = join(miseDir, "config.toml");
    const external = join(root, "external.toml");
    writeFileSync(external, matchingToml());
    symlinkSync(external, path);

    assert.equal(inspectManagedConfigs(input).ok, false);
    assert.match(
      inspectManagedConfigs(input).findings[0],
      /managed_config_target_unsafe/,
    );

    rmSync(path);
    writeFileSync(path, 'tools.node = "26.0.0"\n');
    assert.throws(
      () => prepareManagedConfigs(miseOptions(root, { node: misePins.node })),
      /managed_config_path_uneditable: tools\.node/,
    );
  });
});

test("validate remains read-only and requires convergence plus mise config loading", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(input.home, matchingToml());

    const report = validateManagedConfigs(input);
    assert.equal(report.tools.mise.validator, "passed");
    assert.equal(readFileSync(path, "utf-8"), matchingToml());

    writeFileSync(path, matchingToml().replace('"26.3.0"', '"26.0.0"'));
    const drifted = validateManagedConfigs({
      ...input,
      miseValidator: () => {
        throw new Error("validator must not run for a drifted config");
      },
    });
    assert.equal(drifted.ok, false);
    assert.equal(drifted.tools.mise.validator, "not_run");
    assert.match(drifted.findings[0], /tools\.node/);
  });
});

test("mise pins use quoted npm keys, keep unowned tools and comments, and converge once", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(input.home, userMiseConfig);

    const first = syncManagedConfigs(input);
    assert.deepEqual(first.changedPaths, [path]);
    assert.equal(
      readFileSync(path, "utf-8"),
      `# personal tools
[tools]
"npm:ccmanager" = "latest"
ruby = "3.4.1"
"npm:@fission-ai/openspec" = "1.15.0" # pinned by hand
node = "26.3.0"
"npm:@earendil-works/pi-coding-agent" = "1.5.0"
pnpm = "12.16.1"
`,
    );
    assert.deepEqual(syncManagedConfigs(input).changedPaths, []);
    assert.equal(inspectManagedConfigs(input).ok, true);
  });
});

test("rejected mise candidates and unsafe keys leave the user config unchanged", () => {
  withTempDir((root) => {
    const input = miseOptions(root);
    const path = writeMiseConfig(input.home, userMiseConfig);
    assert.throws(
      () =>
        syncManagedConfigs({
          ...input,
          miseValidator: () => ({ status: 1, stderr: "invalid TOML" }),
        }),
      /managed_config_validator_failed: invalid TOML/,
    );
    assert.throws(
      () => syncManagedConfigs(miseOptions(root, { 'npm:"x': "1.0.0" })),
      /managed_config_key_invalid/,
    );
    assert.equal(readFileSync(path, "utf-8"), userMiseConfig);
  });
});

test("the mise validator fails closed on releases that ignore the candidate config", () => {
  withTempDir((root) => {
    const bin = join(root, "bin");
    mkdirSync(bin);
    writeFileSync(
      join(bin, "mise"),
      '#!/bin/sh\necho "2025.1.9 macos-arm64 (2025-01-17)"\n',
    );
    chmodSync(join(bin, "mise"), 0o755);
    const savedPath = process.env.PATH;
    process.env.PATH = `${bin}:/usr/bin:/bin`;
    try {
      const result = runMiseConfigValidator(root);
      assert.equal(result.status, 1);
      assert.match(result.error ?? "", /mise 2026\.11\.0 or newer.*2025\.1\.9/);
    } finally {
      process.env.PATH = savedPath;
    }
  });
});
