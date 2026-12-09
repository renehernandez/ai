import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { readRoutes } from "./launch.ts";
import {
  managedLauncherPath,
  parseRoute,
  withoutSessionEnvironment,
} from "./provider-route.ts";

const exec = promisify(execFile);
export const hooks = import.meta.dirname;
export const stateRoot = () =>
  join(process.env.XDG_STATE_HOME || join(homedir(), ".local/state"), "ax");
export const isOid = (value: unknown): value is string =>
  typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(value);
export function requireThat(value: unknown, reason: string): asserts value {
  if (!value) throw new Error(reason);
}
export const within = (root: string, path: string) => {
  const rest = relative(root, path);
  return !isAbsolute(rest) && rest !== ".." && !rest.startsWith("../");
};
export type Run = (
  program: string,
  args: string[],
  timeout?: number,
) => Promise<string>;
export const run: Run = async (program, args, timeout = 30_000) => {
  const env = withoutSessionEnvironment(process.env);
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
  ])
    delete env[key];
  return (
    await exec(program, args, {
      encoding: "utf8",
      timeout,
      env,
      maxBuffer: 8 * 1024 * 1024,
    })
  ).stdout;
};
export const git = async (run: Run, cwd: string, ...args: string[]) =>
  (await run("git", ["-C", cwd, ...args])).trim();

type Terminal = {
  address: string;
  cwd: string;
  state: "live" | "finished";
  argv: string[];
  foreground?: { argv?: string[]; cwd?: string | null } | null;
  status?: { state: string; app?: string } | null;
  labels: Record<string, string>;
  parent: string | null;
  reported: boolean;
  turn: number;
};
export async function terminal(run: Run, id: string): Promise<Terminal> {
  requireThat(
    /^t[\w-]+$/u.test(id),
    "Expected an exact herdr-core terminal address",
  );
  const row = JSON.parse(await run("hc", ["get", id, "--json"]));
  requireThat(
    row?.address === id &&
      isAbsolute(row.cwd ?? "") &&
      Array.isArray(row.argv) &&
      ["live", "finished"].includes(row.state) &&
      Number.isInteger(row.turn) &&
      row.labels,
    `Cannot establish terminal ${id} state; stop and tell the user`,
  );
  return row;
}
export async function liveTerminals(run: Run, cwd: string) {
  const list = JSON.parse(await run("hc", ["ls", "--json"]));
  requireThat(
    Array.isArray(list?.terminals),
    "Cannot establish which Herdr terminals are live",
  );
  const matches: Terminal[] = [];
  for (const row of list.terminals) {
    requireThat(
      isAbsolute(row?.cwd ?? "") &&
        row.state === "live" &&
        typeof row.address === "string",
      "Incomplete live Herdr terminal listing",
    );
    const current = await terminal(run, row.address);
    if (current.state === "live" && (await occupiesWorktree(current, cwd)))
      matches.push(current);
  }
  return matches;
}

export async function occupiesWorktree(row: Terminal, cwd: string) {
  const pathIsInside = async (path: string) => {
    try {
      return within(cwd, await realpath(path));
    } catch (error) {
      // A deleted path still occupies the worktree if it was lexically inside it.
      if ((error as NodeJS.ErrnoException).code === "ENOENT")
        return within(cwd, path);
      throw new Error(
        `Cannot establish terminal ${row.address} occupancy for ${path}: ${String(error)}`,
        { cause: error },
      );
    }
  };
  if (await pathIsInside(row.cwd)) return true;
  const foreground = row.foreground?.cwd;
  if (
    row.state === "finished" ||
    foreground === undefined ||
    foreground === null
  )
    return false;
  requireThat(
    typeof foreground === "string" && isAbsolute(foreground),
    `Cannot establish terminal ${row.address} occupancy: foreground cwd is not an absolute path`,
  );
  return pathIsInside(foreground);
}

export const quiet = (row: Terminal) =>
  row.reported && ["idle", "done"].includes(row.status?.state ?? "");
export const idleShell = (row: Terminal) => {
  const [program, ...args] = row.foreground?.argv ?? [];
  return (
    !row.reported &&
    /(?:^|\/)(?:zsh|bash|fish|sh)$/u.test(program ?? "") &&
    args.every((arg) => /^-[il]+$/u.test(arg))
  );
};
const roleOf = (row: Terminal, launcher: string) => {
  // `hc get` exposes the expanded Node argv as the foreground of shell-wrapped launches.
  for (const argv of [row.foreground?.argv ?? [], row.argv]) {
    if (argv[1] === launcher) return argv[2];
    if (
      argv[2] === "planner" &&
      [managedLauncherPath, homedir() + managedLauncherPath.slice(1)].includes(
        argv[1],
      )
    )
      return "planner";
  }
  if (row.labels["ax.role"] === "planner") return "planner";
};

// This short-lived exclusion protects simultaneous launches; the terminal, not a saved workflow record,
// owns the writer slot after launch. A crashed lock holder is deliberately not reclaimed automatically.
export async function withWorktreeLock<T>(
  cwd: string,
  root: string,
  action: () => Promise<T>,
): Promise<T> {
  await mkdir(root, { recursive: true, mode: 0o700 });
  const lock = join(
    root,
    `launch-${createHash("sha256").update(cwd).digest("hex")}.lock`,
  );
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch (error) {
    throw new Error(
      `Cannot acquire ${lock}; confirm the previous launch or cleanup is settled. If uncertain, stop and tell the user`,
      { cause: error },
    );
  }
  try {
    return await action();
  } finally {
    await rmdir(lock);
  }
}

export async function requireWriterSlot(
  run: Run,
  cwd: string,
  launcher: string,
  except?: string,
) {
  for (const row of await liveTerminals(run, cwd)) {
    if (row.address === except) continue;
    const role = roleOf(row, launcher);
    if (["planner", "orchestrator", "reviewer", "side"].includes(role ?? ""))
      continue;
    if (role || row.labels["ax.role"] || !idleShell(row))
      throw new Error(
        `Existing writer or unknown terminal ${row.address} in ${cwd}; inspect it and Git. Do not replace it until confirmed ended or unable to act`,
      );
  }
}

type Context = {
  run: Run;
  cwd: string;
  caller: string;
  directory: string;
  state: string;
  line: (text: string) => void;
  sleep?: (ms: number) => Promise<unknown>;
  now?: () => number;
};
const launcherFor = (context: Context) => join(context.directory, "launch.ts");
const sessionFile = (row: Terminal, context: Context) => {
  const session = row.argv.at(-1);
  requireThat(
    row.argv.at(-2) === "--session" &&
      session &&
      isAbsolute(session) &&
      within(join(context.state, "delivery-sessions"), session),
    `No managed session log for ${row.address}`,
  );
  return session;
};

type Binding = { head: string; base: string };
type Assignment = { id: string; binding?: Binding };
type Message = {
  role: string;
  content?: string | { type: string; text?: string }[];
  stopReason?: string;
  errorMessage?: string;
};
const assignmentId = "[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}";
const marker = new RegExp(
  `^(?:<hc from="[\\w-]+">\\s*)?AX assignment: (${assignmentId})(?: (\\S+) (\\S+))?\\r?\\n`,
  "u",
);
const messageText = (message: Message) =>
  typeof message.content === "string"
    ? message.content
    : (message.content ?? [])
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("");
function messages(text: string): Message[] {
  // Pi JSONL is an append-only tree; a later entry may branch away from the assignment.
  type Entry = {
    type: string;
    id: string;
    parentId: string | null;
    message?: Message;
  };
  const entries = new Map<string, Entry>();
  let leaf: Entry | undefined;
  for (const line of text.trimEnd().split("\n").filter(Boolean)) {
    const entry: Entry = JSON.parse(line);
    if (entry.type === "session") continue;
    requireThat(
      typeof entry.id === "string" && !entries.has(entry.id),
      "Invalid Pi session entry",
    );
    entries.set(entry.id, entry);
    leaf = entry;
  }
  const branch: Message[] = [];
  while (leaf) {
    if (leaf.type === "message" && leaf.message) branch.push(leaf.message);
    if (leaf.parentId === null) break;
    entries.delete(leaf.id);
    leaf = entries.get(leaf.parentId);
    requireThat(leaf, "Incomplete Pi session ancestry");
  }
  return branch.reverse();
}
function assignmentOf(message?: Message): Assignment | undefined {
  if (message?.role !== "user") return undefined;
  const match = marker.exec(messageText(message));
  if (!match) return undefined;
  const [, id, head, base] = match;
  if (!head) return { id };
  requireThat(
    isOid(head) && isOid(base),
    "Invalid exact-review assignment binding",
  );
  return { id, binding: { head, base } };
}

export function finalReply(text: string, id: string) {
  if (!text.endsWith("\n")) return undefined;
  const log = messages(text);
  const assignment = assignmentOf(
    log.findLast((entry) => entry.role === "user"),
  );
  const message = log.at(-1);
  if (assignment?.id !== id || message?.role !== "assistant") return undefined;
  if (["error", "aborted"].includes(message.stopReason) || message.errorMessage)
    throw new Error(
      `Session did not complete: ${message.errorMessage ?? message.stopReason}`,
    );
  if (message.stopReason !== "stop") return undefined;
  const reply = messageText(message).trim();
  return reply ? { reply, binding: assignment.binding } : undefined;
}

const readSession = async (row: Terminal, context: Context) =>
  readFile(sessionFile(row, context), "utf8").catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return "";
      throw error;
    },
  );

async function verifyBinding({ run, cwd }: Context, binding?: Binding) {
  if (!binding) return;
  const { head, base } = binding;
  requireThat(
    (await git(run, cwd, "rev-parse", "HEAD")) === head &&
      (await git(run, cwd, "rev-parse", "--verify", `${base}^{commit}`)) ===
        base,
    `Void review: the live worktree does not match ${head} and base ${base}`,
  );
}

// A caller's tool call stays blocked while it observes, so each observation is one short slice.
export const observeSlice = 15_000;

async function awaitTerminal(context: Context, bound: Terminal, id?: string) {
  const { run, cwd, sleep = delay, now = Date.now } = context;
  const deadline = now() + (id ? observeSlice : 60_000);
  while (id || now() < deadline) {
    const row = await terminal(run, bound.address);
    requireThat(
      row.cwd === bound.cwd &&
        JSON.stringify(row.argv) === JSON.stringify(bound.argv),
      `Terminal ${row.address} identity changed`,
    );
    if (!id && row.state === "live" && quiet(row)) return;
    if (id && (quiet(row) || row.state === "finished")) {
      const text = await readSession(row, context);
      const result = finalReply(text, id);
      if (result) {
        await verifyBinding(context, result.binding);
        return {
          terminal: row.address,
          assignment: id,
          reply: result.reply,
          ...result.binding,
        };
      }
      if (now() >= deadline && quiet(row)) {
        const notDelivered =
          (!text || text.endsWith("\n")) &&
          !messages(text).some((entry) => assignmentOf(entry)?.id === id);
        return {
          terminal: row.address,
          assignment: id,
          working: false,
          next: notDelivered
            ? "Assignment not delivered. Inspect the terminal and Git."
            : "Terminal is quiet with no final reply. Inspect the terminal and Git.",
        };
      }
    }
    requireThat(
      row.state === "live" &&
        !["error", "blocked"].includes(row.status?.state ?? ""),
      `Terminal ${row.address} ${row.status?.state ?? row.state}; no final reply. Inspect it; do not replay or replace an uncertain writer`,
    );
    const remaining = deadline - now();
    if (id && remaining <= 0) break;
    await sleep(id ? Math.min(2000, remaining) : 2000);
  }
  if (id)
    return {
      terminal: bound.address,
      assignment: id,
      working: true,
      head: await git(run, cwd, "rev-parse", "HEAD"),
      uncommitted: (await git(run, cwd, "status", "--porcelain"))
        .split("\n")
        .filter(Boolean).length,
      next: `Still working. Tell the user if they asked, then observe again: follow-up ${bound.address} --assignment ${id}`,
    };
  throw new Error(
    `Wait for ${bound.address} expired; observe the existing terminal and Git, do not replay or replace an uncertain writer`,
  );
}

const send = async (
  context: Context,
  row: Terminal,
  brief: string,
  binding?: Binding,
) => {
  const id = randomUUID();
  requireThat(
    brief.trim() && !brief.includes("\0"),
    "A nonempty text brief is required",
  );
  await verifyBinding(context, binding);
  const header = `AX assignment: ${id}${binding ? ` ${binding.head} ${binding.base}` : ""}`;
  const instructions = binding
    ? `Exact head ${binding.head}, target base ${binding.base}. Verify both before reviewing and before replying. Use git diff --no-ext-diff --no-textconv ${binding.base}...${binding.head}.\n\n`
    : "";
  const current = await terminal(context.run, row.address);
  requireThat(
    current.state === "live" &&
      quiet(current) &&
      current.turn === row.turn &&
      current.cwd === row.cwd &&
      JSON.stringify(current.argv) === JSON.stringify(row.argv),
    `Assignment not delivered: terminal ${row.address} changed or is not quiet`,
  );
  context.line(`Assignment for ${row.address}: ${id}`);
  try {
    await context.run("hc", [
      "send",
      // hc can enforce idle, but does not accept done as a send condition.
      ...(current.status?.state === "idle" ? ["--if", "idle"] : []),
      "--json",
      row.address,
      `${header}\n\n${instructions}${brief}`,
    ]);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    // hc documents these as refusal codes, not transport failures.
    const outcome =
      typeof code === "number" && [3, 7, 9, 10, 11].includes(code)
        ? "Assignment not delivered to"
        : "Delivery is uncertain for";
    throw new Error(
      `${outcome} ${row.address} (assignment ${id}); inspect the existing terminal and Git. Do not resend or start a new writer`,
      { cause: error },
    );
  }
  return id;
};

export async function start(
  context: Context,
  input: {
    role: string;
    brief: string;
    route?: string;
    head?: string;
    base?: string;
  },
) {
  const { role, brief, route, head, base } = input;
  const { run, cwd, caller, directory, state, line } = context;
  requireThat(
    role === "implementer" || role === "reviewer",
    "Start accepts implementer or reviewer",
  );
  requireThat(
    brief.trim() && !brief.includes("\0"),
    "A nonempty text brief is required",
  );
  requireThat(
    (head === undefined && base === undefined) ||
      (role === "reviewer" && isOid(head) && isOid(base)),
    "Code review needs both full head and base IDs",
  );
  requireThat(
    caller && (await realpath((await terminal(run, caller)).cwd)) === cwd,
    "Start requires a Herdr caller in the exact worktree",
  );
  const table = readRoutes(join(directory, "routes.json"))[role];
  const index =
    role === "reviewer" && route ? (table?.aliases ?? []).indexOf(route) : -1;
  requireThat(
    role === "reviewer" ? index >= 0 : !route,
    "Select a configured reviewer route; implementer stays fixed",
  );
  const { provider, model, thinking } = parseRoute(
    table.routes[Math.max(0, index)],
  );
  const binding = head && base ? { head, base } : undefined;
  await verifyBinding(context, binding);
  const sessions = join(state, "delivery-sessions");
  const launcher = launcherFor(context);
  const launch = async () => {
    if (role === "implementer") await requireWriterSlot(run, cwd, launcher);
    await mkdir(sessions, { recursive: true, mode: 0o700 });
    const session = join(
      await mkdtemp(join(sessions, `${role}-`)),
      "session.jsonl",
    );
    const argv = [
      "node",
      launcher,
      role,
      provider,
      model,
      thinking,
      "--session",
      session,
    ];
    let id: string;
    try {
      id = JSON.parse(
        await run(
          "hc",
          [
            "run",
            "--bg",
            "--json",
            "--cwd",
            cwd,
            "--parent",
            caller,
            "--outlive-parent",
            "--no-notify",
            "--label",
            `ax.role=${role}`,
            "--",
            ...argv,
          ],
          60_000,
        ),
      ).address;
      requireThat(id, "Missing terminal address");
    } catch (error) {
      throw new Error(
        "Launch result is uncertain; inspect hc ls and Git. Do not replace a writer unless proven ended or unable to act",
        { cause: error },
      );
    }
    line(`Started ${role}: ${id}`);
    const row = await terminal(run, id);
    requireThat(
      (await realpath(row.cwd)) === cwd &&
        row.parent === caller &&
        JSON.stringify(row.argv) === JSON.stringify(argv),
      `Unexpected terminal identity for ${id}; no brief sent`,
    );
    await awaitTerminal(context, row);
    const idle = await terminal(run, id);
    requireThat(
      idle.turn === row.turn && quiet(idle),
      `Terminal ${id} unexpectedly started; no brief sent`,
    );
    const assignment = await send(context, row, brief, binding);
    return { row, assignment };
  };
  const { row, assignment } =
    role === "implementer"
      ? await withWorktreeLock(cwd, state, launch)
      : await launch();
  return observe(context, row, assignment);
}

async function observe(context: Context, row: Terminal, assignment: string) {
  const result = await awaitTerminal(context, row, assignment);
  requireThat(result, `No reply for assignment ${assignment}`);
  return result;
}

export async function followUp(
  context: Context,
  id: string,
  input: { brief: string } | { assignment: string },
  { canAssignImplementer = true } = {},
) {
  const row = await terminal(context.run, id);
  const role = roleOf(row, launcherFor(context));
  requireThat(
    (await realpath(row.cwd)) === context.cwd &&
      (role === "reviewer" || role === "implementer"),
    "Follow-up needs the exact managed session in this worktree",
  );
  sessionFile(row, context);
  if ("assignment" in input) {
    requireThat(
      new RegExp(`^${assignmentId}$`, "u").test(input.assignment),
      "Observe with the assignment ID printed before send",
    );
    return observe(context, row, input.assignment);
  }
  requireThat(
    canAssignImplementer || role === "reviewer",
    "Only the Standard orchestrator may send an implementer another assignment",
  );
  requireThat(
    row.state === "live" && quiet(row),
    `Terminal ${id} is not confirmed idle; observe it instead of sending again`,
  );
  const deliver = async () => {
    if (role === "implementer")
      await requireWriterSlot(
        context.run,
        context.cwd,
        launcherFor(context),
        id,
      );
    const current = await terminal(context.run, id);
    requireThat(
      current.state === "live" &&
        quiet(current) &&
        current.cwd === row.cwd &&
        current.turn === row.turn &&
        JSON.stringify(current.argv) === JSON.stringify(row.argv),
      "Session changed before delivery; no brief sent",
    );
    const text = await readSession(row, context);
    requireThat(
      !text || text.endsWith("\n"),
      "Session log is still being written; no brief sent",
    );
    const previous = messages(text).reverse().map(assignmentOf).find(Boolean);
    return send(context, row, input.brief, previous?.binding);
  };
  const assignment =
    role === "implementer"
      ? await withWorktreeLock(context.cwd, context.state, deliver)
      : await deliver();
  return observe(context, row, assignment);
}
