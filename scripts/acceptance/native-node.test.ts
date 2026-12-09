// Real process-boundary proof: run outside the preloaded hook suite.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { createRuntimeSource, gitInit } from "../../tests/fixtures/ax-cli.ts";

const repoRoot = process.cwd();
const launcher = join(repoRoot, "bin", "ax.mjs");
// Opt in with AX_ACCEPTANCE_LEGACY_NODE=/absolute/path/to/node20.
const legacyNode = process.env.AX_ACCEPTANCE_LEGACY_NODE;

function withTempDir(callback: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "ax-cli-integration-"));
  try {
    callback(root);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

test("the launcher, installed shim and package command agree on isolated runtime state", (t) => {
  withTempDir((root) => {
    const fixture = createRuntimeSource(root);
    const target = join(root, "target");
    const home = join(root, "home");
    gitInit(target);
    mkdirSync(home);
    const env = {
      HOME: home,
      PATH: `${dirname(process.execPath)}:${process.env.PATH}`,
      AX_ISOLATED_RUNTIME: "1",
    };
    const run = (
      command: string,
      args: string[],
      cwd: string,
      childEnv = env,
    ) => {
      const result = spawnSync(command, args, {
        cwd,
        env: childEnv,
        encoding: "utf8",
      });
      assert.equal(
        result.status,
        0,
        result.stderr || result.stdout || result.error?.message,
      );
      const json =
        command === "vp"
          ? result.stdout.replace(/^\$ [^\n]*\n/u, "")
          : result.stdout;
      return JSON.parse(json);
    };
    const installed = run("vp", ["run", "ax", "shim", "install"], repoRoot);
    assert.equal(installed.sourceRoot, repoRoot);
    assert.equal(installed.shimPath, join(home, ".local/bin/ax"));
    assert.equal(installed.executable, true);

    const staleBin = join(root, "stale-bin");
    mkdirSync(staleBin);
    writeFileSync(
      join(staleBin, "node"),
      "#!/bin/sh\necho stale-node >&2\nexit 99\n",
      { mode: 0o755 },
    );
    const staleEnv = { ...env, PATH: `${staleBin}:${env.PATH}` };
    // These sources exist only in the durable checkout, not in the fixture
    // config directory or the empty caller repository.
    writeFileSync(
      fixture.configPath,
      readFileSync(fixture.configPath, "utf8").replaceAll(
        "rules/base.md",
        "rules/confidence.md",
      ),
    );
    const args = [
      "--config",
      fixture.configPath,
      "--runtime-root",
      fixture.runtimeRoot,
    ];
    const synced = run(
      installed.shimPath,
      [...args, "sync", "--profile", "personal", "--json"],
      target,
      staleEnv,
    );
    assert.equal(synced.status, "synchronized");
    const inventory = () => readdirSync(root, { recursive: true }).sort();
    const before = inventory();
    for (const command of ["status", "validate"]) {
      const offline = [...args, command, "--json"];
      const shim = run(installed.shimPath, offline, target, staleEnv);
      const direct = run(process.execPath, [launcher, ...offline], target);
      const pkg = run("vp", ["run", "ax", ...offline], repoRoot);
      assert.equal(shim.ok, true);
      assert.deepEqual(shim, direct);
      // The package command runs in the checkout, but describes the same runtime.
      const { targetOpenSpec: callerOpenSpec, ...callerRuntime } = shim;
      const { targetOpenSpec: packageOpenSpec, ...packageRuntime } = pkg;
      assert.equal(callerOpenSpec.state, "missing");
      assert.ok(packageOpenSpec);
      assert.deepEqual(callerRuntime, packageRuntime);
      t.diagnostic(
        `${command}: launcher, cross-directory shim with stale PATH Node, and vp run ax all reported ok=true`,
      );
    }
    assert.deepEqual(inventory(), before);

    const shim = readFileSync(installed.shimPath, "utf8");
    if (legacyNode) {
      const quoted = `'${legacyNode.replaceAll("'", `'"'"'`)}'`;
      writeFileSync(
        installed.shimPath,
        shim.replace(/^node=.*$/m, () => `node=${quoted}`),
      );
      const legacy = spawnSync(installed.shimPath, ["--help"], {
        cwd: target,
        env: staleEnv,
        encoding: "utf8",
      });
      assert.equal(legacy.status, 1, legacy.stderr);
      assert.match(
        legacy.stderr,
        /native TypeScript type stripping is unavailable or disabled/,
      );
      t.diagnostic(
        "shim with a recorded legacy Node: exit 1 with recovery guidance",
      );
    }

    const missingNode = join(root, "missing-node");
    writeFileSync(
      installed.shimPath,
      shim.replace(/^node=.*$/m, () => `node="${missingNode}"`),
    );
    const missing = spawnSync(installed.shimPath, ["--help"], {
      cwd: target,
      env: staleEnv,
      encoding: "utf8",
    });
    assert.equal(missing.status, 1, missing.stderr);
    assert.ok(missing.stderr.includes(missingNode));
    assert.match(missing.stderr, /vp run ax shim install, then ax sync/);
    t.diagnostic("missing recorded Node: exit 1 with shim reinstall guidance");
  });
});

test("the hosted probe still runs as a symlinked entrypoint", () => {
  withTempDir((root) => {
    const link = join(root, "probe.ts");
    symlinkSync(join(repoRoot, "skills/finish/scripts/hosted-probe.ts"), link);
    const result = spawnSync(
      process.execPath,
      [
        link,
        "--artifact-url",
        "https://example.invalid/pull/1",
        "--head",
        "a".repeat(40),
        "--ci-policy",
        "required",
        "--reviewer",
        "none",
        "--policy-evidence",
        "fixture",
      ],
      { cwd: root, env: { HOME: root, PATH: "" }, encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).status, "awaiting-user");
  });
});

test("the launcher explains how to recover when native type stripping is disabled", (t) => {
  const source = readFileSync(
    new URL("../../scripts/ax.ts", import.meta.url),
    "utf8",
  );
  assert.equal(source.split("\n", 1)[0], "#!/usr/bin/env node");
  const { engines } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  const result = spawnSync(
    process.execPath,
    ["--no-experimental-strip-types", launcher, "--help"],
    { encoding: "utf8" },
  );
  assert.equal(result.status, 1, result.stderr);
  assert.match(
    result.stderr,
    /native TypeScript type stripping is unavailable or disabled/,
  );
  assert.ok(result.stderr.includes(`AX supports Node.js ${engines.node}`));
  assert.match(result.stderr, /pinned Node\.js version/);
  assert.match(result.stderr, /vp run ax shim install.*ax sync/s);
  assert.equal(result.stdout, "");
  t.diagnostic(
    "type stripping disabled: exit 1 with pinned Node and reinstall guidance",
  );
});

if (legacyNode) {
  test("an older Node without import.meta.main gets launcher recovery guidance", (t) => {
    withTempDir((root) => {
      const env = { HOME: root, PATH: "", AX_ISOLATED_RUNTIME: "1" };
      const version = spawnSync(legacyNode, ["--version"], {
        cwd: root,
        env,
        encoding: "utf8",
      });
      assert.equal(version.status, 0, version.stderr);
      const alias = join(root, "ax.mjs");
      symlinkSync(launcher, alias);
      for (const entry of [launcher, alias]) {
        const result = spawnSync(legacyNode, [entry, "--help"], {
          cwd: root,
          env,
          encoding: "utf8",
        });
        assert.equal(result.status, 1, result.stderr);
        assert.equal(result.stdout, "");
        assert.match(
          result.stderr,
          /native TypeScript type stripping is unavailable or disabled/,
        );
        assert.match(result.stderr, /vp run ax shim install, then ax sync/);
      }
      t.diagnostic(
        `${version.stdout.trim()} direct and symlinked launcher: exit 1 with recovery guidance`,
      );
    });
  });
}
