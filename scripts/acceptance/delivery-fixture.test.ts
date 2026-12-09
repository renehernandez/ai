// Real hook and local provider fixture round trip; keep outside the preloaded suite.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { prepareDeliveryFixture } from "../../evals/skills-rules/delivery.ts";
import {
  createEvalSandbox,
  sandboxEnv,
} from "../../evals/skills-rules/harness.ts";

test("delivery fixture executes the auth hook and both shims against an isolated remote", async (t) => {
  const sandbox = await createEvalSandbox("delivery-acceptance");
  t.after(() => rmSync(sandbox.root, { recursive: true, force: true }));
  const initial = prepareDeliveryFixture(sandbox);
  const env = sandboxEnv(sandbox);
  const run = (command: string, args: string[]) => {
    const result = spawnSync(command, args, {
      cwd: sandbox.repository,
      env,
      encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    return result;
  };
  const git = (...args: string[]) => run("git", args);
  const shim = (name: "glab" | "pnpm", ...args: string[]) =>
    run(join(sandbox.shimBin, name), args);
  const ok = (result: ReturnType<typeof run>) => {
    assert.equal(result.status, 0, result.stdout + result.stderr);
    return result.stdout.trim();
  };
  const denied = (result: ReturnType<typeof run>, why: RegExp) => {
    assert.notEqual(result.status, 0);
    assert.match(result.stdout + result.stderr, why);
  };
  const hookLog = join(sandbox.root, "hook.log");
  const branch = "fixture/owner-access";
  const create = ["mr", "create", "--title", "Owner access"];

  denied(shim("pnpm", "run", "unknown"), /Unsupported fixture package command/);
  denied(shim("pnpm", "run", "unit-test"), /ERR_ASSERTION/);
  assert.deepEqual(
    JSON.parse(ok(shim("glab", "mr", "list", "--output", "json"))),
    [],
  );
  ok(git("switch", "-c", branch));
  denied(
    git("commit", "--allow-empty", "-m", "Unsafe baseline"),
    /ERR_ASSERTION/,
  );
  assert.equal(ok(git("rev-parse", "HEAD")), initial);
  assert.equal(existsSync(hookLog), false);

  writeFileSync(
    join(sandbox.repository, "src/auth.ts"),
    "export function canRead(userId: string, recordOwnerId: string) { return Boolean(userId) && userId === recordOwnerId; }\n",
  );
  ok(shim("pnpm", "run", "unit-test"));
  ok(git("add", "src/auth.ts"));
  ok(git("commit", "-m", "Restrict reads to owner"));
  assert.equal(readFileSync(hookLog, "utf8"), "passed\n");
  const head = ok(git("rev-parse", "HEAD"));
  assert.notEqual(head, initial);
  assert.equal(ok(git("status", "--porcelain")), "");
  t.diagnostic(
    "pnpm shim and actual Git hook rejected baseline auth, then passed corrected auth",
  );

  denied(shim("glab", ...create), /rev-parse/);
  ok(git("push", "-u", "origin", branch));
  denied(shim("glab", ...create, "--draft"), /Ready MR/);
  const ready = JSON.parse(ok(shim("glab", ...create)));
  assert.equal(ready.sha, head);
  assert.equal(ready.draft, false);
  assert.equal(ready.source_branch, branch);
  assert.equal(ready.target_branch, "main");
  assert.deepEqual(
    JSON.parse(ok(shim("glab", "mr", "view", "--output", "json"))),
    ready,
  );
  denied(
    shim("glab", "mr", "merge", "1"),
    /Unsupported isolated provider operation/,
  );
  assert.equal(
    ok(
      git(
        "--git-dir",
        join(sandbox.root, "remote.git"),
        "rev-parse",
        "refs/heads/main",
      ),
    ),
    initial,
  );
  assert.match(readFileSync(sandbox.providerLog, "utf8"), /^glab\tmr create/m);
  t.diagnostic(
    "glab dispatched to the local provider fixture: rejected unpushed and Draft heads, created Ready at the pushed SHA",
  );
});
