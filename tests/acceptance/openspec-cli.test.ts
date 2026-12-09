// Run with OpenSpec 1.15.0 on PATH: node --test tests/acceptance/openspec-cli.test.ts
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  syncOpenSpec,
  validateOpenSpec,
} from "../../scripts/ax/openspec-sync.ts";

test("AX sync runs real OpenSpec init and installs valid Pi adapters", (t) => {
  const targetRoot = mkdtempSync(join(tmpdir(), "ax-openspec-cli-"));
  t.after(() => rmSync(targetRoot, { recursive: true, force: true }));
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  execFileSync("git", ["init", "-q"], { cwd: targetRoot, env });
  const contextFile = join(targetRoot, "context.md");
  writeFileSync(contextFile, "Isolated AX OpenSpec CLI acceptance fixture\n");
  const config = {};
  const result = syncOpenSpec({ targetRoot, config, contextFile });
  assert.equal(result.status, "synchronized");
  assert.match(result.cliVersion ?? "", /\d+\.\d+\.\d+/);
  assert.equal(validateOpenSpec({ targetRoot, config }).state, "configured");
  assert.equal(
    readlinkSync(join(targetRoot, ".pi/skills/openspec-propose")),
    "../../.agents/skills/openspec-propose",
  );
});
