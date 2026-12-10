// charter-contracts: hook-registration
import assert from "node:assert/strict";
import test from "node:test";
import enforcement from "../../hooks/pi/enforcement.ts";

test("launcher-free Pi extension guards agent and user Bash without restricting other tools", () => {
  const handlers = new Map<
    string,
    (event: never, ctx: { cwd: string }) => unknown
  >();
  enforcement({
    on: (name, handler) => {
      handlers.set(name, handler);
    },
  });
  const cwd = process.cwd();
  const agent = handlers.get("tool_call") as
    | ((
        event: { toolName: string; input: { command: string } },
        ctx: { cwd: string },
      ) => unknown)
    | undefined;
  const user = handlers.get("user_bash") as
    | ((event: { command: string }, ctx: { cwd: string }) => unknown)
    | undefined;
  assert.ok(agent);
  assert.ok(user);
  for (const [command, policy] of [
    ["git push --force origin HEAD", /^Force-push policy:/u],
    ["rm ../outside", /^Deletion policy:/u],
  ] as const) {
    const result = agent({ toolName: "bash", input: { command } }, { cwd }) as {
      block: boolean;
      reason: string;
    };
    assert.equal(result.block, true);
    assert.match(result.reason, policy);
    assert.deepEqual(user({ command }, { cwd }), {
      result: {
        output: result.reason,
        exitCode: 1,
        cancelled: false,
        truncated: false,
      },
    });
  }
  assert.equal(
    agent({ toolName: "bash", input: { command: "git status" } }, { cwd }),
    undefined,
  );
  assert.equal(
    agent({ toolName: "edit", input: { command: "rm ../outside" } }, { cwd }),
    undefined,
  );
  assert.equal(user({ command: "git status" }, { cwd }), undefined);
});
