// `/new-space [project]` creates a fresh worktree and a Herdr space for a project, as cmd-k cmd-s does.
// A person types it; the adapter runs the herdr-new-space skill's script through its own exec,
// which the managed policy denies to agent shell calls.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { isOrchestratorRole } from "./policy.ts";

const directory = dirname(fileURLToPath(import.meta.url));

type Level = "info" | "warning" | "error";
type ExecResult = {
  stdout: string;
  stderr: string;
  code: number;
  killed?: boolean;
};
type ExecOptions = { timeout?: number; cwd?: string };
type CommandContext = {
  cwd: string;
  ui: { notify(message: string, level?: Level): void };
};
export type NewSpacePi = {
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
type Notice = { message: string; level: Level };

const LIST_TIMEOUT = 30_000;
// A backstop strictly longer than the script's own end-to-end BUDGET.total plus its reserve and
// termination grace; Pi's timeout signals only the script, not the git it runs.
export const CREATE_TIMEOUT = 1_260_000;

// In the repository hooks/pi reaches skills/; installed, ~/.agents/hooks/pi reaches ~/.agents/skills/.
const defaultScript = () =>
  join(
    directory,
    "..",
    "..",
    "skills",
    "herdr-new-space",
    "scripts",
    "new-space.ts",
  );

type NewSpaceRequest = {
  args: string;
  cwd: string;
  exec: NewSpacePi["exec"];
  notify(message: string, level: Level): void;
  script?: string;
};

const unknown = (detail: string) =>
  `/new-space: outcome unknown: the script did not finish (${detail}). Inspect \`git -C <project dir> worktree list\` in the project and \`herdr-app ls\`. Nothing was retried.`;

function mapResult(result: ExecResult): Notice {
  const out = result.stdout.trim();
  const err = result.stderr.trim();
  if (result.killed)
    return { level: "error", message: unknown("stopped by the timeout") };
  if (result.code === 0) return { level: "info", message: out };
  if (result.code === 2) return { level: "warning", message: err };
  if (result.code === 1 || result.code === 3)
    return { level: "error", message: err };
  return {
    level: "error",
    message: unknown(`exit ${result.code}${err ? `: ${err}` : ""}`),
  };
}

// A listed project gains the type-the-command hint; an empty list shows the script's warning.
function listNotice(result: ExecResult): Notice {
  const notice = mapResult(result);
  if (notice.level !== "info") return notice;
  return notice.message
    ? {
        level: "info",
        message: `${notice.message}\nType /new-space <project> to create a worktree and space.`,
      }
    : { level: "warning", message: result.stderr.trim() };
}

// Runs the script once and notifies its outcome; it never retries.
export async function runNewSpace(request: NewSpaceRequest): Promise<void> {
  const { cwd, exec, notify } = request;
  const script = request.script ?? defaultScript();
  const project = request.args.trim();
  if (project.startsWith("-")) {
    notify("/new-space takes one project name or path", "warning");
    return;
  }
  if (!existsSync(script)) {
    notify(
      `/new-space: the herdr-new-space skill is not installed at ${script}; run \`ax sync\``,
      "error",
    );
    return;
  }
  if (!project) {
    const { message, level } = listNotice(
      await exec(process.execPath, [script, "--list"], {
        timeout: LIST_TIMEOUT,
        cwd,
      }),
    );
    notify(message, level);
    return;
  }
  notify(
    `Creating a worktree and space for ${project}; fetching can take minutes.`,
    "info",
  );
  const { message, level } = mapResult(
    await exec(process.execPath, [script, project], {
      timeout: CREATE_TIMEOUT,
      cwd,
    }),
  );
  notify(message, level);
}

// Only the orchestrator, the session a person talks to, gets the command.
export function registerNewSpace(pi: NewSpacePi, role: string): void {
  if (!isOrchestratorRole(role)) return;
  let running = false;
  pi.registerCommand("new-space", {
    description:
      "Create a fresh worktree and a Herdr space for a project, or list the projects",
    handler: async (args, ctx) => {
      if (running) {
        ctx.ui.notify("/new-space is already running", "warning");
        return;
      }
      running = true;
      try {
        await runNewSpace({
          args,
          cwd: ctx.cwd,
          exec: (command, argv, options) => pi.exec(command, argv, options),
          notify: (message, level) => ctx.ui.notify(message, level),
        });
      } catch (error) {
        ctx.ui.notify(`/new-space: ${(error as Error).message}`, "error");
      } finally {
        running = false;
      }
    },
  });
}
