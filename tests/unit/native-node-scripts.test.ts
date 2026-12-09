import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("the staged manifest runs the full and focused suites with native Node", () => {
  const { scripts, engines } = JSON.parse(
    execFileSync("git", ["show", ":package.json"], { encoding: "utf8" }),
  );
  for (const [name, command] of Object.entries({
    test: "node --test --test-concurrency=4 tests/unit/*.test.ts tests/integration/*.test.ts",
    "test:unit": "node --test tests/unit/*.test.ts",
    "test:integration": "node --test tests/integration/*.test.ts",
    ax: "node scripts/ax.ts",
    "charter:validate": "node scripts/charter-validate.ts",
    "pi:packages-install": "node scripts/pi-packages-install.ts",
    "skills:corpus-report": "node scripts/skill-corpus-report.ts",
    "skills:validate": "node scripts/skill-validate.ts",
  })) {
    assert.equal(scripts[name], command, name);
  }
  assert.equal(engines.node, "^22.18.0 || ^24.11.0 || >=26.0.0");
});

test("the launcher explains how to recover when native type stripping is disabled", () => {
  const launcher = fileURLToPath(new URL("../../bin/ax.mjs", import.meta.url));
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
  assert.match(result.stderr, /pinned Node\.js 26\.3\.0/);
  assert.match(result.stderr, /vp run ax shim install.*ax sync/s);
  assert.equal(result.stdout, "");
});
