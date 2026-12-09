import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isEntrypoint, main } from "../../bin/ax.mjs";
import { cliOutput } from "../fixtures/cli.ts";

test("the staged manifest runs the full and focused suites with native Node", () => {
  const { scripts, engines } = JSON.parse(
    execFileSync("git", ["show", ":package.json"], { encoding: "utf8" }),
  );
  for (const [name, command] of Object.entries({
    test: "node --import ./tests/no-node-children.ts --test --test-concurrency=12 tests/unit/*.test.ts tests/integration/*.test.ts",
    "test:unit":
      "node --import ./tests/no-node-children.ts --test tests/unit/*.test.ts",
    "test:integration":
      "node --import ./tests/no-node-children.ts --test tests/integration/*.test.ts",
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
  const source = readFileSync(
    new URL("../../scripts/ax.ts", import.meta.url),
    "utf8",
  );
  assert.equal(source.split("\n", 1)[0], "#!/usr/bin/env node");
  const { engines } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  const io = cliOutput();
  const status = main(["--help"], {
    typescript: false,
    err: io.err,
    execute: () => assert.fail("must not hand off"),
  });
  const { result } = io;
  assert.equal(status, 1, result.stderr);
  assert.match(
    result.stderr,
    /native TypeScript type stripping is unavailable or disabled/,
  );
  assert.ok(result.stderr.includes(`AX supports Node.js ${engines.node}`));
  assert.match(result.stderr, /pinned Node\.js version/);
  assert.match(result.stderr, /vp run ax shim install.*ax sync/s);
  assert.equal(result.stdout, "");
});

test("the launcher recognizes its entrypoint when import.meta.main is absent", (t) => {
  const url = new URL("../../bin/ax.mjs", import.meta.url).href;
  const path = fileURLToPath(url);
  const root = mkdtempSync(join(tmpdir(), "ax-entrypoint-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const alias = join(root, "ax");
  symlinkSync(path, alias);
  assert.equal(isEntrypoint({ url }, path), true);
  assert.equal(isEntrypoint({ url }, alias), true);
  assert.equal(isEntrypoint({ url }, process.argv[1]), false);
  assert.equal(isEntrypoint({ url }, undefined), false);
  assert.equal(isEntrypoint({ url }, join(root, "missing")), false);
  assert.equal(isEntrypoint({ url, main: false }, path), false);
});

test("the launcher passes argv, cwd and executable identity to the AX entrypoint", () => {
  const status = main(["status", "--json"], {
    typescript: true,
    execute: (
      program: string,
      args: string[],
      options: { cwd: string; env: NodeJS.ProcessEnv; stdio: string },
    ) => {
      assert.equal(program, process.execPath);
      assert.deepEqual(args.slice(1), ["status", "--json"]);
      assert.match(args[0], /\/scripts\/ax\.ts$/u);
      assert.equal(options.cwd, process.cwd());
      assert.equal(options.env.AX_EXECUTABLE_PATH, process.argv[1]);
      assert.equal(options.stdio, "inherit");
      return { status: 3 };
    },
  });
  assert.equal(status, 3);
});
