import { findForcePush } from "../block-agent-force-push.ts";
import { evaluateCommand } from "../block-delete-outside-cwd.ts";

type Context = { cwd: string };
type Pi = {
  on(
    name: "tool_call",
    handler: (
      event: { toolName: string; input: Record<string, unknown> },
      ctx: Context,
    ) => unknown,
  ): void;
  on(
    name: "user_bash",
    handler: (event: { command: string }, ctx: Context) => unknown,
  ): void;
};

function shellDenial(command: unknown, cwd: string): string | undefined {
  if (typeof command !== "string") return "Shell command must be a string";
  const force = findForcePush(command);
  if (force) return `Force-push policy: ${force.detail}`;
  const deletion = evaluateCommand(command, cwd);
  if (deletion) return `Deletion policy: ${deletion.detail}`;
}

export default function enforcement(pi: Pi): void {
  pi.on("tool_call", (event, ctx) => {
    if (event.toolName !== "bash") return;
    const reason = shellDenial(event.input.command, ctx.cwd);
    if (reason) return { block: true, reason };
  });
  pi.on("user_bash", (event, ctx) => {
    const reason = shellDenial(event.command, ctx.cwd);
    if (reason)
      return {
        result: {
          output: reason,
          exitCode: 1,
          cancelled: false,
          truncated: false,
        },
      };
  });
}
