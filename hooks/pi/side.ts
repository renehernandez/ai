// `/side <question>` opens a disposable read-only side session in a new tab of the current Herdr space.
// The managed adapter registers it for every role; plain Pi loads this file as an extension.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Exec,
  type ExecOptions,
  herdrTerminal,
} from "./herdr-terminal.ts";
import { encodeSideQuestion, readRoutes } from "./launch.ts";
import { parseRoute } from "./provider-route.ts";

const directory = dirname(fileURLToPath(import.meta.url));

type ExecResult = Awaited<ReturnType<Exec>>;
type Level = "info" | "warning" | "error";
type CommandContext = {
  cwd: string;
  ui: { notify(message: string, level?: Level): void };
};
export type SidePi = {
  exec(
    command: string,
    args: string[],
    options?: ExecOptions,
  ): Promise<ExecResult>;
  registerCommand(
    name: string,
    options: {
      description: string;
      handler(args: string, ctx: CommandContext): Promise<void>;
    },
  ): void;
};

// Lowercase words joined by `-`, cut to 24 characters, without leading or trailing `-`.
export function sideSlug(question: string): string {
  return question
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, 24)
    .replace(/^-+|-+$/gu, "");
}

function tabName(question: string, used: Map<string, number>, role: string) {
  const slug = sideSlug(question);
  const base = slug ? `${role}: ${slug}` : role;
  const count = (used.get(base) ?? 0) + 1;
  return { base, count, name: count === 1 ? base : `${base} ${count}` };
}

const firstLine = (text: string) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .find(Boolean);

// herdr-app prints `{ "error": ... }` on failure.
function jsonError(stdout: string): string | undefined {
  try {
    const error = JSON.parse(stdout)?.error;
    return typeof error === "string" ? firstLine(error) : undefined;
  } catch {
    // Output that is not JSON is reported as raw text by the caller.
    return undefined;
  }
}

function firstErrorLine(stdout: string, stderr: string): string {
  return (
    jsonError(stdout) ??
    firstLine(`${stderr}\n${stdout}`) ??
    "herdr-app exited without output"
  );
}

type SideRequest = {
  question: string;
  cwd: string;
  terminal: string | undefined;
  exec: Exec;
  used: Map<string, number>;
  hooks?: string;
  role?: "side" | "orchestrator";
};

export async function openSide(
  request: SideRequest,
): Promise<{ level: Level; message: string }> {
  const { cwd, exec, used, hooks = directory, role = "side" } = request;
  const command = role === "side" ? "/side" : "/orchestrate";
  const terminal = request.terminal?.trim();
  const space = terminal
    ? (await herdrTerminal(exec, terminal))?.space
    : undefined;
  if (!space)
    return {
      level: "error",
      message: `${command} needs a Herdr desktop terminal: no HC_TERMINAL_ID or herdr.space label`,
    };
  let spec: string | undefined;
  try {
    spec = readRoutes(join(hooks, "routes.json"))[role]?.routes[0];
  } catch (error) {
    return {
      level: "error",
      message: `${command} cannot read the installed routes.json: ${firstLine((error as Error).message) ?? "unknown error"}; run \`ax sync\``,
    };
  }
  if (!spec)
    return {
      level: "error",
      message: `${command} found no ${role} route in the installed routes.json; run \`ax sync\``,
    };
  const { provider, model, thinking } = parseRoute(spec);
  const question = request.question.trim();
  // The question rides in argv as base64 and reaches Pi through the adapter, never as typed text a shell could read.
  const argv = [
    "node",
    join(hooks, "launch.ts"),
    role,
    provider,
    model,
    thinking,
    ...(question ? ["--side-question", encodeSideQuestion(question)] : []),
  ];
  const { base, count, name } = tabName(question, used, role);
  const result = await exec("herdr-app", [
    "do",
    "tab.new",
    JSON.stringify({ name, space, folder: cwd, argv }),
  ]);
  if (result.code !== 0)
    return {
      level: "error",
      message: `${command}: ${firstErrorLine(result.stdout, result.stderr)}`,
    };
  used.set(base, count);
  // Herdr has created the tab; the launcher inside it may still fail and reports there.
  return { level: "info", message: `Opened tab "${name}"` };
}

export function registerSide(pi: SidePi, role?: string): void {
  const used = new Map<string, number>();
  pi.registerCommand("side", {
    description:
      "Open a read-only side session in a new tab of this Herdr space",
    handler: async (args, ctx) => {
      if (role === "side") {
        ctx.ui.notify("/side is unavailable inside a side session", "warning");
        return;
      }
      try {
        const { level, message } = await openSide({
          question: args,
          cwd: ctx.cwd,
          terminal: process.env.HC_TERMINAL_ID,
          exec: (command, argv) => pi.exec(command, argv, { timeout: 30_000 }),
          used,
        });
        ctx.ui.notify(message, level);
      } catch (error) {
        ctx.ui.notify(`/side: ${(error as Error).message}`, "error");
      }
    },
  });
}

export function registerOrchestrate(
  pi: SidePi,
  role: string,
  hooks = directory,
): void {
  if (role !== "planner") return;
  const used = new Map<string, number>();
  pi.registerCommand("orchestrate", {
    description: "Open an orchestrator tab for a plan",
    handler: async (args, ctx) => {
      const [path, orders] = args.trim().split(/\s+([\s\S]+)/u, 2);
      if (!/^\.agents\/plans\/[\w.-]+\.md$/u.test(path)) {
        ctx.ui.notify(
          "Usage: /orchestrate .agents/plans/<slug>.md [standing orders]",
          "warning",
        );
        return;
      }
      try {
        const { message, level } = await openSide({
          role: "orchestrator",
          hooks,
          question: `Plan: ${path}${orders ? `\nStanding orders: ${orders}` : ""}`,
          cwd: ctx.cwd,
          terminal: process.env.HC_TERMINAL_ID,
          exec: (command, argv) => pi.exec(command, argv, { timeout: 30_000 }),
          used,
        });
        ctx.ui.notify(message, level);
      } catch (error) {
        ctx.ui.notify(`/orchestrate: ${(error as Error).message}`, "error");
      }
    },
  });
}

export default function side(pi: SidePi): void {
  registerSide(pi);
}
