import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rmdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { readRoutes } from "./launch.ts";
import { parseRoute, withoutSessionEnvironment } from "./provider-route.ts";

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
  foreground?: { argv?: string[]; cwd?: string } | null;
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
    // Compare physical paths, including the foreground cwd of shells invoked elsewhere.
    const actual = await realpath(row.cwd).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code === "ENOENT") return resolve(row.cwd);
        throw error;
      },
    );
    if (within(cwd, actual)) matches.push(await terminal(run, row.address));
  }
  return matches.filter((row) => row.state === "live");
}
const quiet = (row: Terminal) =>
  row.reported && ["idle", "done"].includes(row.status?.state ?? "");
const roleOf = (row: Terminal, launcher: string) => {
  for (const argv of [row.argv, row.foreground?.argv ?? []]) {
    if (argv[1] === launcher) return argv[2];
    // The default planner tab wraps the launcher in the login shell.
    if (
      argv.some(
        (arg: unknown) =>
          arg === 'exec node "$HOME/.agents/hooks/pi/launch.ts" planner',
      )
    )
      return "planner";
  }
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
    if (
      row.reported ||
      role ||
      row.labels["ax.role"] ||
      !row.foreground ||
      !/(?:^|\/)(?:zsh|bash|fish|sh)$/u.test(row.foreground.argv?.[0] ?? "")
    )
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

export function finalReply(text: string): string | undefined {
  // A partial trailing write is not a completion. Check the last complete message, not a previous turn.
  if (!text.endsWith("\n")) return undefined;
  const message = text
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line))
    .findLast((entry) => entry.type === "message")?.message;
  if (message?.role !== "assistant") return undefined;
  if (["error", "aborted"].includes(message.stopReason) || message.errorMessage)
    throw new Error(
      `Session did not complete: ${message.errorMessage ?? message.stopReason}`,
    );
  if (message.stopReason === "toolUse") return undefined;
  const answer =
    typeof message.content === "string"
      ? message.content
      : message.content
          ?.filter((part: { type: string }) => part.type === "text")
          .map((part: { text: string }) => part.text)
          .join("");
  return answer?.trim() || undefined;
}

async function awaitTerminal(
  context: Context,
  bound: Terminal,
  after: number,
  startup = false,
): Promise<string> {
  const { run, sleep = delay, now = Date.now } = context;
  const deadline = now() + (startup ? 60_000 : 45 * 60_000);
  while (now() < deadline) {
    const row = await terminal(run, bound.address);
    requireThat(
      row.cwd === bound.cwd &&
        JSON.stringify(row.argv) === JSON.stringify(bound.argv),
      `Terminal ${row.address} identity changed`,
    );
    if (startup && row.state === "live" && quiet(row)) return "";
    if (
      !startup &&
      row.turn > after &&
      (quiet(row) || row.state === "finished")
    ) {
      const text = await readFile(sessionFile(row, context), "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code === "ENOENT") return "";
          throw error;
        },
      );
      const reply = finalReply(text);
      if (reply) return reply;
    }
    requireThat(
      row.state === "live" &&
        !["error", "blocked"].includes(row.status?.state ?? ""),
      `Terminal ${row.address} ${row.status?.state ?? row.state}; no final reply. Inspect it; do not replay or replace an uncertain writer`,
    );
    await sleep(2000);
  }
  throw new Error(
    `Wait for ${bound.address} expired; observe the existing terminal and Git, do not replay or replace an uncertain writer`,
  );
}

const send = async (run: Run, id: string, brief: string) => {
  requireThat(
    brief.trim() && !brief.includes("\0"),
    "A nonempty text brief is required",
  );
  try {
    await run("hc", ["send", "--if", "idle", "--json", id, brief]);
  } catch (error) {
    throw new Error(
      `Delivery to ${id} is uncertain; inspect the existing terminal and Git. Do not resend or start a new writer`,
      { cause: error },
    );
  }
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
    (!head && !base) || (role === "reviewer" && isOid(head) && isOid(base)),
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
  const verifyHead = async () => {
    if (head)
      requireThat(
        (await git(run, cwd, "rev-parse", "HEAD")) === head &&
          (await git(run, cwd, "rev-parse", "--verify", `${base}^{commit}`)) ===
            base,
        `Void review: the live worktree does not match ${head} and base ${base}`,
      );
  };
  await verifyHead();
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
    await awaitTerminal(context, row, row.turn, true);
    const idle = await terminal(run, id);
    requireThat(
      idle.turn === row.turn && quiet(idle),
      `Terminal ${id} unexpectedly started; no brief sent`,
    );
    await verifyHead();
    await send(
      run,
      id,
      head
        ? `Exact head ${head}, target base ${base}. Verify both before reviewing and before replying. Use git diff --no-ext-diff --no-textconv ${base}...${head}.\n\n${brief}`
        : brief,
    );
    return row;
  };
  const row =
    role === "implementer"
      ? await withWorktreeLock(cwd, state, launch)
      : await launch();
  const reply = await awaitTerminal(context, row, row.turn);
  await verifyHead();
  return { terminal: row.address, reply, ...(head ? { head, base } : {}) };
}

export async function followUp(
  context: Context,
  id: string,
  brief?: string,
  readOnly = false,
) {
  const row = await terminal(context.run, id);
  const role = roleOf(row, launcherFor(context));
  requireThat(
    (await realpath(row.cwd)) === context.cwd &&
      (role === "reviewer" || role === "implementer"),
    "Follow-up needs the exact managed session in this worktree",
  );
  sessionFile(row, context);
  if (brief !== undefined) {
    requireThat(
      !readOnly || role === "reviewer",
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
        current.turn === row.turn &&
          JSON.stringify(current.argv) === JSON.stringify(row.argv),
        "Session changed before delivery; no brief sent",
      );
      await send(context.run, id, brief);
    };
    if (role === "implementer")
      await withWorktreeLock(context.cwd, context.state, deliver);
    else await deliver();
  }
  const reply = await awaitTerminal(
    context,
    row,
    brief === undefined ? -1 : row.turn,
  );
  return { terminal: id, reply };
}
