import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("the preload blocks direct Node targets but allows a shell stub named openspec", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-child-guard-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "openspec"), "#!/bin/sh\nprintf '%s' \"$1\"\n", {
    mode: 0o755,
  });
  writeFileSync(join(root, "helper"), "#!/usr/bin/env node\n", { mode: 0o755 });
  const env = { PATH: root };
  assert.equal(
    execFileSync("openspec", ["--version"], { env, encoding: "utf8" }),
    "--version",
  );
  assert.throws(
    () => spawnSync(process.execPath, ["--version"]),
    /Node child process forbidden/,
  );
  assert.throws(
    () => spawnSync("helper", [], { env }),
    /Node child process forbidden/,
  );
  t.diagnostic(
    "0 Node child processes spawned (both direct targets were blocked)",
  );
});

test("the preload blocks a node alias before resolving its symlink", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-child-alias-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const renamed = join(root, "renamed-executable");
  writeFileSync(renamed, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  symlinkSync(renamed, join(root, "node"));
  assert.throws(
    () => spawnSync("node", ["--version"], { env: { PATH: root } }),
    /Node child process forbidden/,
  );
});

test("the preload blocks Node-backed commands exposed by launcher multiplexers", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-child-mux-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const mise = join(root, "mise");
  const volta = join(root, "volta-shim");
  for (const file of [mise, volta])
    writeFileSync(file, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  for (const [command, launcher] of [
    ["pnpm", volta],
    ["openspec", mise],
    ["vp", mise],
    ["pi", mise],
    ["npx", volta],
    ["node", mise],
  ]) {
    symlinkSync(launcher, join(root, command));
    assert.throws(
      () => execFileSync(command, ["--version"], { env: { PATH: root } }),
      /Node child process forbidden/,
      command,
    );
  }
});
