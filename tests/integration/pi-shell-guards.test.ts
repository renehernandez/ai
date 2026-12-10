// charter-contracts: hook-registration
import assert from "node:assert/strict";
import test from "node:test";
import enforcement from "../../hooks/pi/enforcement.ts";

test("launcher-free Pi extension guards Bash and restricts MCP agent and configuration actions", () => {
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
        event: { toolName: string; input: Record<string, unknown> },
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

  assert.deepEqual(
    agent({ toolName: "mcp", input: { action: "configure" } }, { cwd }),
    {
      block: true,
      reason:
        "MCP configuration and authentication actions require explicit operator handling",
    },
  );
  for (const tool of [
    "create_agent",
    "update_agent",
    "respond_to_permission",
  ]) {
    const denial = {
      block: true,
      reason: "Use the managed session commands for agent launches",
    };
    assert.deepEqual(
      agent({ toolName: "mcp", input: { tool: `server.${tool}` } }, { cwd }),
      denial,
    );
    assert.deepEqual(
      agent({ toolName: `mcp__server__${tool}`, input: {} }, { cwd }),
      denial,
    );
  }
  assert.equal(
    agent({ toolName: "mcp", input: { tool: "read_agent" } }, { cwd }),
    undefined,
  );
  assert.equal(
    agent({ toolName: "mcp__server__list_agents", input: {} }, { cwd }),
    undefined,
  );
});
