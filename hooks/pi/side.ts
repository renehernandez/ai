// `/side <question>` opens a disposable read-only side session in a new tab of the current Herdr space.
// The managed adapter registers it for every role; plain Pi loads this file as an extension.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { encodeSideQuestion, parseRoute, readRoutes } from "./launch.ts";

const directory = dirname(fileURLToPath(import.meta.url));

export type Exec = (
  command: string,
  args: string[],
) => Promise<{ stdout: string; stderr: string; code: number }>;
type Level = "info" | "warning" | "error";
type CommandContext = {
  cwd: string;
  ui: { notify(message: string, level?: Level): void };
};
type SidePi = {
  exec(
    command: string,
    args: string[],
    options?: { timeout?: number },
  ): Promise<{ stdout: string; stderr: string; code: number }>;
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

function tabName(question: string, used: Map<string, number>) {
  const slug = sideSlug(question);
  const base = slug ? `side: ${slug}` : "side";
  const count = (used.get(base) ?? 0) + 1;
  return { base, count, name: count === 1 ? base : `${base} ${count}` };
}

async function herdrSpace(
  exec: Exec,
  terminal: string,
): Promise<string | undefined> {
  const result = await exec("hc", ["get", terminal, "--json"]);
  if (result.code !== 0) return undefined;
  try {
    const space = JSON.parse(result.stdout)?.labels?.["herdr.space"];
    return typeof space === "string" && space ? space : undefined;
  } catch {
    return undefined;
  }
}

function firstErrorLine(stdout: string, stderr: string): string {
  try {
    const error = JSON.parse(stdout)?.error;
    if (typeof error === "string" && error.trim())
      return error.trim().split("\n")[0];
  } catch {}
  return (
    `${stderr}\n${stdout}`
      .split("\n")
      .map((line) => line.trim())
      .find(Boolean) ?? "herdr-app exited without output"
  );
}

export type SideRequest = {
  question: string;
  cwd: string;
  terminal: string | undefined;
  exec: Exec;
  used: Map<string, number>;
  hooks?: string;
};

export async function openSide(
  request: SideRequest,
): Promise<{ level: Level; message: string }> {
  const { cwd, exec, used, hooks = directory } = request;
  const terminal = request.terminal?.trim();
  const space = terminal ? await herdrSpace(exec, terminal) : undefined;
  if (!space)
    return {
      level: "error",
      message:
        "/side needs a Herdr desktop terminal: no HC_TERMINAL_ID or herdr.space label",
    };
  let spec: string | undefined;
  try {
    spec = readRoutes(join(hooks, "routes.json")).side?.routes[0];
  } catch {}
  if (!spec)
    return {
      level: "error",
      message:
        "/side found no side route in the installed routes.json; run `ax sync`",
    };
  const { provider, model, thinking } = parseRoute(spec);
  const question = request.question.trim();
  // The question rides in argv as base64 and reaches Pi through the adapter, never as typed text a shell could read.
  const argv = [
    "node",
    join(hooks, "launch.ts"),
    "side",
    provider,
    model,
    thinking,
    ...(question ? ["--side-question", encodeSideQuestion(question)] : []),
  ];
  const { base, count, name } = tabName(question, used);
  const result = await exec("herdr-app", [
    "do",
    "tab.new",
    JSON.stringify({ name, space, folder: cwd, argv }),
  ]);
  if (result.code !== 0)
    return {
      level: "error",
      message: `/side: ${firstErrorLine(result.stdout, result.stderr)}`,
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

export default function side(pi: SidePi): void {
  registerSide(pi);
}
