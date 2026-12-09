// A fresh worktree and a Herdr space for a project, as cmd-k cmd-s does on the desktop.
// It runs the installed projects-edit mod's newProjectSpace with this file's process runner, so
// the desktop and this script share one worktree algorithm.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

// `failure` names why a process did not run to a normal exit; `code` is then null.
// `notStarted` marks a call the end-to-end budget left no time to start.
export type RunResult = {
  code: number | null;
  stdout: string;
  stderr: string;
  failure?: string;
  notStarted?: true;
};
export type RunOptions = { cwd?: string; timeout?: number };
export type Runner = (
  command: string,
  args: string[],
  options?: RunOptions,
) => Promise<RunResult>;
export type Project = {
  index: number;
  path: string;
  dir: string;
  name: string;
};
type Mod = {
  CONFIG_FILE: string;
  expandPath(path: string, home: string): string;
  loadConfig(text: string | null): { doc: unknown; error: string | null };
  resolveProjects(
    doc: unknown,
    home: string,
  ): { projects: Project[]; errors: string[] };
  newProjectSpace(
    io: unknown,
    dir: string,
    name: string,
  ): Promise<{ path: string; branch: string }>;
};
type Deps = {
  env: NodeJS.ProcessEnv;
  home: string;
  runner: Runner;
  now(): number;
  out(text: string): void;
  err(text: string): void;
};

const PREFIX = "herdr-new-space: ";
// Every limit of a run, in ms, on a monotonic clock. Each call's timeout is its own limit cut to
// what is left of `total` less `reserve`, the time kept to report a partial or uncertain state.
// A timed-out child's process group gets SIGTERM, SIGKILL `grace` later, and is abandoned `grace`
// after that, so
// a call overruns its timeout by at most two `grace`s, inside `reserve`. Pi's /new-space timeout
// (hooks/pi/new-space.ts) is a longer backstop. Herdr's fetch and add ask for 10 minutes each; a
// probe that asks for nothing gets `probe`.
export const BUDGET = {
  total: 1_200_000,
  reserve: 15_000,
  grace: 1_000,
  status: 10_000,
  space: 30_000,
  probe: 60_000,
};
const USAGE = `Usage: node new-space.ts <project>   a fresh worktree and a Herdr space for the project
       node new-space.ts --list      one name<TAB>path line per project
       node new-space.ts --help
<project> is a folder name from projects.json, a unique part of one, or its path.
`;

// One process, never thrown: a normal exit has a numeric code, anything else names its failure.
// On POSIX the child leads its own process group, and the runner owns that group's termination:
// at the timeout it signals the group SIGTERM, a grace later SIGKILL, and settles once the group
// is gone, or a grace after SIGKILL at the latest, even if a descendant that left the group
// still holds the output open. Elsewhere (Windows) only the child itself is signalled.
const GROUPS = process.platform !== "win32";
const MAX_BUFFER = 16 * 1024 * 1024;
// `git rev-parse --local-env-vars`: the repository-local variables git itself clears at a
// repository boundary. Transport, authentication and the rest of the environment stay.
const GIT_LOCAL_ENV =
  "GIT_ALTERNATE_OBJECT_DIRECTORIES GIT_CONFIG GIT_CONFIG_PARAMETERS GIT_CONFIG_COUNT GIT_OBJECT_DIRECTORY GIT_DIR GIT_WORK_TREE GIT_IMPLICIT_WORK_TREE GIT_GRAFT_FILE GIT_INDEX_FILE GIT_NO_REPLACE_OBJECTS GIT_REPLACE_REF_BASE GIT_PREFIX GIT_SHALLOW_FILE GIT_COMMON_DIR".split(
    " ",
  );
// The caller's environment without its repository-local Git variables, so git acts on `cwd` alone.
function childEnv() {
  const env = { ...process.env };
  for (const name of GIT_LOCAL_ENV) delete env[name];
  return env;
}
const processIo = {
  groups: GROUPS,
  start: (command: string, args: string[], cwd?: string) =>
    spawn(command, args, {
      cwd,
      env: childEnv(),
      detached: GROUPS,
      stdio: ["ignore", "pipe", "pipe"],
    }),
  signalGroup: (pid: number, signal: NodeJS.Signals | 0) =>
    process.kill(-pid, signal),
  now: () => performance.now(),
};

export function createProcessRunner(io = processIo): Runner {
  return (command, args, options = {}) => {
    const timeout = options.timeout ?? BUDGET.probe;
    return new Promise((resolveRun) => {
      let timer: NodeJS.Timeout | undefined;
      let settled = false;
      let stopping: string | undefined;
      let closed = false;
      let size = 0;
      const chunks = { stdout: [] as Buffer[], stderr: [] as Buffer[] };
      const output = () => ({
        stdout: Buffer.concat(chunks.stdout).toString("utf8"),
        stderr: Buffer.concat(chunks.stderr).toString("utf8"),
      });
      const done = (result: RunResult) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveRun(result);
      };
      // execFile drops `detached`, so the runner spawns and buffers the output itself.
      const child = io.start(command, args, options.cwd);
      for (const name of ["stdout", "stderr"] as const)
        child[name].on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BUFFER) return stop("output exceeded the buffer");
          chunks[name].push(chunk);
        });
      child.on("error", (error) => {
        if (!stopping)
          done({ code: null, ...output(), failure: error.message });
      });
      child.on("close", (code, signalName) => {
        closed = true;
        if (stopping) return;
        if (signalName)
          return done({
            code: null,
            ...output(),
            failure: `killed by ${signalName}`,
          });
        done({ code: code ?? 1, ...output() });
      });
      // A signal to the child's group; true while the group (or, without groups, the child) exists.
      const signal = (name: NodeJS.Signals | 0) => {
        if (!io.groups || child.pid === undefined) {
          if (name) child.kill(name);
          return child.exitCode === null && child.signalCode === null;
        }
        try {
          io.signalGroup(child.pid, name);
          return true;
        } catch (e) {
          return (e as NodeJS.ErrnoException).code !== "ESRCH";
        }
      };
      // Polls until the group is gone and the output has closed, or `limit` ms pass.
      const wait = (limit: number, next: () => void) => {
        const until = io.now() + limit;
        const poll = () => {
          if (closed && !signal(0))
            return done({ code: null, ...output(), failure: stopping });
          if (io.now() >= until) return next();
          timer = setTimeout(poll, 20);
        };
        poll();
      };
      // Ends the run with `failure`: SIGTERM, SIGKILL a grace later, abandoned a grace after that.
      function stop(failure: string) {
        if (stopping || settled) return;
        stopping = failure;
        clearTimeout(timer);
        signal("SIGTERM");
        wait(BUDGET.grace, () => {
          signal("SIGKILL");
          wait(BUDGET.grace, () => {
            child.stdout.destroy();
            child.stderr.destroy();
            child.unref();
            done({
              code: null,
              stdout: "",
              stderr: "",
              failure: `${failure} and did not finish within ${2 * BUDGET.grace} ms of being stopped`,
            });
          });
        });
      }
      timer = setTimeout(() => stop(`timed out after ${timeout} ms`), timeout);
    });
  };
}

export const runProcess = createProcessRunner();

// A word as one POSIX shell word, so a printed command can be pasted as is.
export function shellQuote(word: string): string {
  return /^[\w@%+=:,./-]+$/u.test(word)
    ? word
    : `'${word.replace(/'/gu, `'\\''`)}'`;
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
    return undefined;
  }
}

const detail = (r: RunResult) =>
  r.failure ??
  firstLine(`${r.stderr}\n${r.stdout}`) ??
  `exited with code ${r.code}`;

// The first matching rule wins: exact folder name, unique case-insensitive part of one, then its path.
export function resolveProject(
  projects: Project[],
  query: string,
  home: string,
  expandPath: Mod["expandPath"],
): { project: Project } | { ambiguous: Project[] } | { unknown: true } {
  const q = query.trim();
  const pick = (matches: Project[]) =>
    matches.length === 1 ? { project: matches[0] } : { ambiguous: matches };
  const exact = projects.filter((p) => p.name === q);
  if (exact.length) return pick(exact);
  const part = projects.filter((p) =>
    p.name.toLowerCase().includes(q.toLowerCase()),
  );
  if (part.length) return pick(part);
  const dir = expandPath(q, home);
  const byPath = projects.filter((p) => p.dir === dir);
  return byPath.length ? pick(byPath) : { unknown: true };
}

async function loadMod(appHome: string): Promise<Mod | string> {
  const dir = join(appHome, "mods", "projects-edit");
  for (const file of ["edit.js", "model.js"])
    if (!existsSync(join(dir, file)))
      return `the Herdr projects-edit mod is not installed at ${dir} (missing ${file})`;
  const edit = await import(pathToFileURL(join(dir, "edit.js")).href);
  const model = await import(pathToFileURL(join(dir, "model.js")).href);
  if (typeof edit.newProjectSpace !== "function")
    return `the installed projects-edit mod at ${dir} has no newProjectSpace; update the installed Herdr app files`;
  return { ...model, newProjectSpace: edit.newProjectSpace } as Mod;
}

const readOrNull = (path: string) =>
  existsSync(path) ? readFileSync(path, "utf8") : null;

// The runner cut to one end-to-end deadline: each call ends `BUDGET.reserve` before it, and a
// call with no time left does not start.
function budgeted(runner: Runner, deadline: number, now: () => number): Runner {
  return async (command, args, options = {}) => {
    const left = deadline - BUDGET.reserve - now();
    const budget = `the ${BUDGET.total} ms end-to-end budget`;
    if (left <= 0)
      return {
        code: null,
        stdout: "",
        stderr: "",
        failure: `not started: ${budget} ran out`,
        notStarted: true,
      };
    const wanted = options.timeout ?? BUDGET.probe;
    const timeout = Math.min(wanted, left);
    const result = await runner(command, args, { ...options, timeout });
    return result.failure && timeout < wanted
      ? { ...result, failure: `${result.failure}, cut short by ${budget}` }
      : result;
  };
}

// The Herdr-shaped io for newProjectSpace. exec passes each result through unchanged.
export function createIo(appHome: string, deps: Deps) {
  return {
    home: deps.home,
    exec: deps.runner,
    settings: async () => readOrNull(join(appHome, "settings.json")),
    step: (text: string) => deps.err(`${text}\n`),
    newSpace: async (args: unknown) => {
      const r = await deps.runner(
        "herdr-app",
        ["do", "space.new", JSON.stringify(args)],
        { timeout: BUDGET.space },
      );
      if (r.code === 0 && !r.failure) return;
      if (r.notStarted)
        throw Object.assign(new Error(detail(r)), { notStarted: true });
      const refused = r.failure ? undefined : jsonError(r.stdout);
      if (refused) throw new Error(refused);
      throw Object.assign(new Error(detail(r)), { uncertain: true });
    },
  };
}

type Outcome = { code: number; message: string };

function failureOutcome(
  e: {
    message?: string;
    attempted?: { branch: string; path: string };
    failure?: string;
    notStarted?: boolean;
    operational?: boolean;
    uncertain?: boolean;
    worktree?: { branch: string; path: string };
  },
  project: Project,
): Outcome {
  const message = String(e?.message ?? e);
  // Recovery commands clear the same variables, so they inspect the project and not the caller's repository.
  const inspect = (args: string) =>
    `(unset $(git rev-parse --local-env-vars); git -C ${shellQuote(project.dir)} ${args})`;
  const list = inspect("worktree list");
  if (e.worktree) {
    const { path, branch } = e.worktree;
    if (e.notStarted)
      return {
        code: 1,
        message: `created worktree ${path} on ${branch}, but no space was opened: Herdr was not asked (${message}). Nothing was retried.`,
      };
    return e.uncertain
      ? {
          code: 3,
          message: `outcome unknown: created worktree ${path} on ${branch}, but Herdr did not confirm the space (${message}). A space may have opened; inspect it with \`herdr-app ls\`. Nothing was retried.`,
        }
      : {
          code: 1,
          message: `created worktree ${path} on ${branch}, but Herdr refused to open a space: ${message}`,
        };
  }
  if (e.attempted) {
    const { branch, path } = e.attempted;
    return e.operational
      ? {
          code: 3,
          message: `outcome unknown: git worktree add for ${branch} at ${path} did not finish (${e.failure ?? message}). The worktree may exist; inspect it with \`${list}\`. Nothing was retried.`,
        }
      : {
          code: 1,
          message: `git worktree add for ${branch} at ${path} failed: ${message}. It may have left the branch or a partial checkout behind; inspect it with \`${list}\` and \`${inspect(`branch --list ${shellQuote(branch)}`)}\`. Nothing was retried.`,
        };
  }
  if (e.operational)
    return {
      code: 1,
      message: `${message}; stopped before git worktree add, so no worktree was created. Nothing was retried.`,
    };
  return { code: 1, message: `${message} Nothing was created.` };
}

// Runs the CLI and resolves its exit code.
export async function main(
  args: string[],
  overrides: Partial<Deps> = {},
): Promise<number> {
  const deps: Deps = {
    env: process.env,
    home: homedir(),
    runner: runProcess,
    now: () => performance.now(),
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
    ...overrides,
  };
  const fail = (code: number, message: string) => {
    deps.err(`${PREFIX}${message}\n`);
    return code;
  };
  const [arg] = args;
  if (args.length === 1 && (arg === "--help" || arg === "-h")) {
    deps.out(USAGE);
    return 0;
  }
  if (
    args.length !== 1 ||
    !arg.trim() ||
    (arg.startsWith("-") && arg !== "--list")
  ) {
    deps.err(USAGE);
    return 2;
  }
  const appHome =
    deps.env.HERDR_APP_HOME || join(deps.home, ".config", "herdr-app");
  let mod: Mod | string;
  try {
    mod = await loadMod(appHome);
  } catch (error) {
    return fail(1, (error as Error).message);
  }
  if (typeof mod === "string") return fail(1, mod);
  const configPath = join(appHome, mod.CONFIG_FILE);
  const { doc, error } = mod.loadConfig(readOrNull(configPath));
  if (error) return fail(1, error);
  const { projects, errors } = mod.resolveProjects(doc, deps.home);
  for (const warning of errors) deps.err(`${PREFIX}${warning}\n`);
  const lines = (list: Project[]) =>
    list.map((p) => `  ${p.name}\t${p.path}\n`).join("");
  if (arg === "--list") {
    if (!projects.length) deps.err(`${PREFIX}no projects in ${configPath}\n`);
    for (const p of projects) deps.out(`${p.name}\t${p.path}\n`);
    return 0;
  }
  const query = arg.trim();
  const found = resolveProject(projects, query, deps.home, mod.expandPath);
  if ("unknown" in found)
    return fail(
      2,
      `no project matches "${query}". Projects:\n${lines(projects)}`.trimEnd(),
    );
  if ("ambiguous" in found)
    return fail(
      2,
      `"${query}" matches more than one project:\n${lines(found.ambiguous)}`.trimEnd(),
    );
  const { project } = found;
  const run = budgeted(deps.runner, deps.now() + BUDGET.total, deps.now);
  const status = await run("herdr-app", ["status"], {
    timeout: BUDGET.status,
  });
  if (status.code !== 0 || status.failure)
    return fail(
      1,
      `the Herdr desktop app is not reachable on this Mac: ${detail(status)}. Nothing was created.`,
    );
  try {
    const made = await mod.newProjectSpace(
      createIo(appHome, { ...deps, runner: run }),
      project.dir,
      project.name,
    );
    deps.out(`worktree: ${made.path}\nbranch: ${made.branch}\n`);
    return 0;
  } catch (e) {
    const outcome = failureOutcome(
      e as Parameters<typeof failureOutcome>[0],
      project,
    );
    return fail(outcome.code, outcome.message);
  }
}

if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`${PREFIX}${(error as Error).message}\n`);
      process.exitCode = 1;
    },
  );
}
