import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { withoutSessionEnvironment } from "./session-environment.ts";
import {
  groupExists,
  isRecord,
  nonempty,
  ordersBlock,
  type Transport,
  type Workflow,
  type WorktreeState,
} from "./workflow-state.ts";

// herdr-core and Git access shared by the runner entrypoint and its cleanup action.
const execute = promisify(execFile);
// Session JSONL lives on this machine; reading it goes through the transport seam so a scripted fake can serve it.
export const sessionCommand = "session-jsonl";
async function readSessionFile(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    // Pi creates the file with the first entry it writes; a missing file holds no reply yet.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}
type Execute = (
  file: string,
  args: string[],
  options: { timeout: number; maxBuffer: number; env: NodeJS.ProcessEnv },
) => Promise<{ stdout: string }>;
// A holder started by this call captures its environment, so session variables are filtered out first.
export const herdrTransport =
  (
    exec: Execute = execute,
    source: NodeJS.ProcessEnv = process.env,
  ): Transport =>
  async (args, timeout, env) =>
    args[0] === sessionCommand
      ? readSessionFile(args[1])
      : (
          await exec("hc", args, {
            timeout,
            maxBuffer: 8 * 1024 * 1024,
            env: withoutSessionEnvironment({ ...source, ...env }),
          })
        ).stdout;
export const herdr = herdrTransport();
export class UnsettledProbeError extends Error {
  readonly groupId: number;

  constructor(message: string, groupId: number) {
    super(message);
    this.groupId = groupId;
  }
}

export const readProbe: Transport = async (args, timeout) => {
  const child = spawn(args[0], args.slice(1), {
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  const { pid } = child;
  const maxBuffer = 8 * 1024 * 1024;
  let error: Error | undefined;
  let exited = false;
  let closed = false;
  let killed = false;
  const abort = (reason: Error) => {
    error ??= reason;
    if (exited || killed || pid === undefined) return;
    killed = true;
    try {
      process.kill(-pid, "SIGKILL");
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ESRCH")
        error = new Error(`${reason.message}; group kill failed: ${cause}`);
    }
  };
  const collect = (stream: typeof child.stdout) => {
    const buffers: Buffer[] = [];
    let size = 0;
    stream.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBuffer)
        abort(new Error("Hosted probe output exceeded buffer limit"));
      else buffers.push(chunk);
    });
    return () => Buffer.concat(buffers).toString("utf8");
  };
  const stdout = collect(child.stdout);
  const stderr = collect(child.stderr);
  child.once("close", () => {
    closed = true;
  });
  const timer = setTimeout(
    () => abort(new Error(`Hosted probe timed out after ${timeout}ms`)),
    timeout,
  );
  try {
    await new Promise<void>((resolve) => {
      child.once("error", (cause) => {
        error ??= cause;
        resolve();
      });
      child.once("exit", (code, signal) => {
        exited = true;
        if (code !== 0)
          error ??= new Error(`Hosted probe exited with ${signal ?? code}`);
        resolve();
      });
    });
    clearTimeout(timer);
    if (pid !== undefined) {
      const deadline = performance.now() + 2_000;
      try {
        while (groupExists(pid)) {
          if (performance.now() >= deadline)
            throw new Error("process group still exists after 2s");
          await delay(20);
        }
      } catch (cause) {
        throw new UnsettledProbeError(
          `${error?.message ?? "Hosted probe exited"}; could not confirm settlement: ${cause}`,
          pid,
        );
      }
      // An escaped descendant may still hold a pipe even though the group is gone.
      while (!closed && performance.now() < deadline) await delay(20);
      if (!closed) error ??= new Error("Hosted probe pipes did not close");
    }
    if (error) {
      const detail = stderr().trim();
      throw new Error(`${error.message}${detail ? `; ${detail}` : ""}`, {
        cause: error,
      });
    }
    return stdout();
  } finally {
    clearTimeout(timer);
    child.stdout.destroy();
    child.stderr.destroy();
  }
};
export const digest = (text: string) =>
  createHash("sha256").update(text).digest("hex");

export function terminalNotFound(error: unknown) {
  if (
    !error ||
    typeof error !== "object" ||
    !("stdout" in error) ||
    typeof error.stdout !== "string"
  )
    return false;
  try {
    return JSON.parse(error.stdout)?.error?.kind === "not_found";
  } catch {
    return false;
  }
}

// Observation calls retry transient errors; non-repeatable calls never come through here.
export async function retryObservation<T>(read: () => Promise<T>) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
export const observe = (
  transport: Transport,
  args: string[],
  timeout: number,
) => retryObservation(() => transport(args, timeout));

export async function hcVersion(transport: Transport) {
  return (await observe(transport, ["-V"], 30_000)).trim();
}
export type Inspection = {
  id: string;
  cwd: string;
  argv: string[];
  state: string;
  // Pi's reported program status; null until the terminal confirms status reporting.
  status: string | null;
  turn: number;
  reported: boolean;
  parent: string | null;
  labels: Record<string, string>;
};
// Decodes only the required `hc get` fields and fails closed, naming the field and the herdr-core version.
export async function inspectTerminal(
  id: string,
  transport: Transport,
): Promise<Inspection> {
  const raw = JSON.parse(
    await observe(transport, ["get", "--json", id], 30_000),
  );
  const fields: [string, (value: unknown) => boolean][] = [
    ["address", nonempty],
    ["cwd", nonempty],
    ["argv", (value) => Array.isArray(value) && value.every(nonempty)],
    ["state", nonempty],
    [
      "status",
      (value) => value === null || nonempty(isRecord(value) && value.state),
    ],
    ["turn", Number.isInteger],
    ["reported", (value) => typeof value === "boolean"],
    ["parent", (value) => value === null || nonempty(value)],
    ["labels", isRecord],
  ];
  for (const [field, valid] of fields)
    if (!isRecord(raw) || !(field in raw) || !valid(raw[field])) {
      const version = await hcVersion(transport).catch(() => "unknown");
      throw new Error(
        `herdr-core ${version} get output lacks required field ${field}`,
      );
    }
  return {
    id: raw.address,
    cwd: raw.cwd,
    argv: raw.argv,
    state: raw.state,
    status: raw.status?.state ?? null,
    turn: raw.turn,
    reported: raw.reported,
    parent: raw.parent,
    labels: raw.labels,
  };
}
// A blocked program waits on a person's dialog, so it counts as still working.
export function lifecycle(actual: Inspection) {
  if (actual.state !== "live") return "ended";
  if (actual.status === "working" || actual.status === "blocked")
    return "active";
  if (actual.status === "idle" || actual.status === "done") return "quiet";
  return actual.status === "error" ? "errored" : "unknown";
}

type SessionEntry = {
  type?: string;
  message?: {
    role?: string;
    content?: unknown;
    stopReason?: string;
    errorMessage?: string;
  };
};
// An unparseable trailing line is a partial or cut-short write and is ignored; earlier damage fails closed.
async function sessionEntries(path: string | undefined, transport: Transport) {
  const entries: SessionEntry[] = [];
  if (!path) return { entries, droppedTail: false };
  const lines = (await observe(transport, [sessionCommand, path], 30_000))
    .split("\n")
    .filter((line) => line.trim());
  for (const [index, line] of lines.entries()) {
    try {
      entries.push(JSON.parse(line));
    } catch (error) {
      if (index === lines.length - 1) return { entries, droppedTail: true };
      throw new Error(
        `Session ${path} line ${index + 1} is unreadable: ${error}`,
      );
    }
  }
  return { entries, droppedTail: false };
}
function messageText(content: unknown) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
}
const messagesOf = (entries: SessionEntry[], role: string) =>
  entries.flatMap((entry) =>
    entry.type === "message" && entry.message?.role === role
      ? [entry.message]
      : [],
  );
const messages = (entries: SessionEntry[], role: string) =>
  messagesOf(entries, role).map((message) => messageText(message.content));
export async function readReply(
  session: string | undefined,
  transport: Transport,
) {
  const { entries, droppedTail } = await sessionEntries(session, transport);
  const last = entries.findLast(
    (entry) => entry.type === "message" && entry.message?.role === "assistant",
  );
  const message = last?.message;
  const providerError =
    message?.stopReason === "error" || nonempty(message?.errorMessage)
      ? `Worker turn ended in error: ${message?.errorMessage ?? "no message"}`
      : undefined;
  return {
    text: messageText(message?.content),
    droppedTail,
    lastEntry: !!last && last === entries.at(-1),
    providerError,
  };
}
// Compatibility reader: empty until an assistant reply is written, or throws on a provider error.
export async function lastReply(
  session: string | undefined,
  transport: Transport,
) {
  const reply = await readReply(session, transport);
  if (reply.providerError) throw new Error(reply.providerError);
  return reply.text;
}
// Whether a user message in the session carries the assignment digest.
export async function receivedAssignment(
  session: string | undefined,
  assignmentDigest: string,
  transport: Transport,
) {
  const { entries } = await sessionEntries(session, transport);
  return messages(entries, "user").some((text) =>
    text.includes(assignmentDigest),
  );
}
const runner = fileURLToPath(new URL("./workflow.ts", import.meta.url));

export type Worktree = WorktreeState;
export type WorktreeReader = (cwd: string) => Promise<Worktree>;
// Runs Git against cwd, ignoring any caller Git environment redirects.
export async function git(cwd: string, args: string[], maxBuffer?: number) {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return (
    await execute("git", ["-C", cwd, ...args], {
      timeout: 30_000,
      env,
      ...(maxBuffer !== undefined ? { maxBuffer } : {}),
    })
  ).stdout;
}
// Reads the workflow worktree's Git identity.
export const readWorktree: WorktreeReader = async (cwd) => {
  return {
    branch: (await git(cwd, ["rev-parse", "--abbrev-ref", "HEAD"])).trim(),
    head: (await git(cwd, ["rev-parse", "HEAD"])).trim(),
    uncommitted: (await git(cwd, ["status", "--porcelain=v1"]))
      .trimEnd()
      .split("\n")
      .filter(nonempty)
      .sort(),
  };
};

export function tickPrompt(path: string, state: Workflow) {
  return `AX orchestration tick. Run \`node ${runner} ${resolve(path)} tick\` and take the next step it names in this turn. When the result is \`unchanged\`, end the turn with no user-visible message. Report to the user only on a completed phase, a new blocker, an open gate, or finish.\n\n${ordersBlock(state)}`;
}
