import assert from "node:assert/strict";
import { ChildProcess, execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import {
  newWorktree,
  ORCHESTRATOR_ARGV,
} from "../../herdr-app/mods/projects-edit/edit.js";
import {
  expandPath,
  resolveProjects,
} from "../../herdr-app/mods/projects-edit/model.js";
import enforcement from "../../hooks/pi/enforcement.ts";
import {
  CREATE_TIMEOUT,
  registerNewSpace,
  runNewSpace,
} from "../../hooks/pi/new-space.ts";
import { toolDenial } from "../../hooks/pi/policy.ts";
import {
  BUDGET,
  createIo,
  createProcessRunner,
  main,
  type RunOptions,
  type RunResult,
  resolveProject,
  runProcess,
  shellQuote,
} from "../../skills/herdr-new-space/scripts/new-space.ts";

const HOME = "/Users/me";
const ODD = "/srv/my proj; $(touch x) 'q'";
const PROJECTS = {
  projects: [
    { path: "~/src/ai" },
    { path: "~/src/ai-tools" },
    { path: ODD },
    { path: "/a/dup/x" },
    { path: "/b/dup/x" },
  ],
};
const MOD = join(import.meta.dirname, "../../herdr-app/mods/projects-edit");

// A Herdr app home holding copies of the repository's projects-edit files and the given projects.json.
function appHome(
  projects: unknown = PROJECTS,
  files: string[] = ["edit.js", "model.js"],
) {
  const home = mkdtempSync(join(tmpdir(), "herdr-new-space-"));
  const mod = join(home, "mods", "projects-edit");
  mkdirSync(mod, { recursive: true });
  for (const file of files) copyFileSync(join(MOD, file), join(mod, file));
  if (projects !== undefined)
    writeFileSync(
      join(home, "projects.json"),
      typeof projects === "string" ? projects : JSON.stringify(projects),
    );
  return home;
}

type Call = { command: string; args: string[]; options?: RunOptions };
const ok = (stdout = ""): RunResult => ({ code: 0, stdout, stderr: "" });
const TIMEOUT: RunResult = {
  code: null,
  stdout: "",
  stderr: "",
  failure: "timed out after 600000 ms",
};
const SPAWN: RunResult = {
  code: null,
  stdout: "",
  stderr: "",
  failure: "spawn git ENOENT",
};

// A fake runner over a repository with origin/main; `answer` overrides any call it returns a result for.
function runner(
  answer: (command: string, args: string[]) => RunResult | undefined = () =>
    undefined,
) {
  const calls: Call[] = [];
  const run = async (command: string, args: string[], options?: RunOptions) => {
    calls.push({ command, args, options });
    const given = answer(command, args);
    if (given) return given;
    if (command === "test") return { code: 1, stdout: "", stderr: "" };
    if (command === "git" && args[0] === "symbolic-ref")
      return ok("origin/main\n");
    if (command === "git" && args[0] === "rev-parse")
      return {
        code: args[3] === "refs/remotes/origin/main" ? 0 : 1,
        stdout: "",
        stderr: "",
      };
    return ok();
  };
  const adds = () =>
    calls.filter((c) => c.command === "git" && c.args[0] === "worktree");
  const spaces = () =>
    calls.filter((c) => c.command === "herdr-app" && c.args[0] === "do");
  return { calls, run, adds, spaces };
}

async function cli(
  args: string[],
  {
    home = appHome(),
    answer,
    now,
  }: {
    home?: string;
    answer?: Parameters<typeof runner>[0];
    now?: () => number;
  } = {},
) {
  const r = runner(answer);
  let out = "";
  let err = "";
  try {
    const code = await main(args, {
      env: { HERDR_APP_HOME: home },
      home: HOME,
      runner: r.run,
      ...(now && { now }),
      out: (text) => {
        out += text;
      },
      err: (text) => {
        err += text;
      },
    });
    return { code, out, err, ...r };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

const isGit = (word: string) => (command: string, args: string[]) =>
  command === "git" && args[0] === word;

test("script: help, list, and argument errors", async () => {
  for (const flag of ["--help", "-h"]) {
    const help = await cli([flag]);
    assert.equal(help.code, 0);
    assert.match(help.out, /^Usage: /u);
  }
  const list = await cli(["--list"]);
  assert.equal(list.code, 0);
  assert.equal(
    list.out,
    `ai\t~/src/ai\nai-tools\t~/src/ai-tools\n${ODD.split("/").pop()}\t${ODD}\nx\t/a/dup/x\nx\t/b/dup/x\n`,
  );
  assert.deepEqual(list.calls, []);
  const empty = await cli(["--list"], { home: appHome({ projects: [] }) });
  assert.equal(empty.code, 0);
  assert.equal(empty.out, "");
  assert.match(empty.err, /^herdr-new-space: no projects in .*projects\.json/u);
  for (const args of [
    [],
    [""],
    ["   "],
    ["ai", "more"],
    ["--bogus"],
    ["--list", "ai"],
  ]) {
    const bad = await cli(args, {
      home: appHome({ projects: [{ path: "~/src/ai" }] }),
    });
    assert.equal(bad.code, 2, args.join(" "));
    assert.match(bad.err, /^Usage: /u);
    assert.equal(bad.out, "");
    assert.deepEqual(bad.calls, []);
  }
});

test("script: resolution by exact name, unique part, ~/ path, or absolute path", () => {
  const { projects } = resolveProjects(PROJECTS, HOME);
  const name = (query: string) => {
    const found = resolveProject(projects, query, HOME, expandPath);
    return "project" in found ? found.project.dir : found;
  };
  assert.equal(name("ai"), "/Users/me/src/ai", "exact beats the substring");
  assert.equal(name(" TOOLS "), "/Users/me/src/ai-tools");
  assert.equal(name("~/src/ai"), "/Users/me/src/ai");
  assert.equal(name("/a/dup/x/"), "/a/dup/x");
  assert.equal(name(ODD), ODD);
  assert.equal(
    (name("x") as { ambiguous: unknown[] }).ambiguous.length,
    2,
    "two projects named x",
  );
  assert.equal((name("A") as { ambiguous: unknown[] }).ambiguous.length, 2);
  assert.deepEqual(name("zzz"), { unknown: true });
});

test("script: an unknown or ambiguous project exits 2 and runs nothing", async () => {
  const unknown = await cli(["zzz"]);
  assert.equal(unknown.code, 2);
  assert.match(
    unknown.err,
    /^herdr-new-space: no project matches "zzz"\. Projects:\n {2}ai\t~\/src\/ai\n/u,
  );
  assert.deepEqual(unknown.calls, []);
  for (const query of ["x", "a"]) {
    const ambiguous = await cli([query]);
    assert.equal(ambiguous.code, 2);
    assert.match(
      ambiguous.err,
      new RegExp(
        `^herdr-new-space: "${query}" matches more than one project:\n {2}`,
        "u",
      ),
    );
    assert.deepEqual(ambiguous.calls, []);
  }
});

test("script: a missing or old mod and a bad projects.json fail before any call", async () => {
  const missing = await cli(["ai"], { home: appHome(PROJECTS, ["model.js"]) });
  assert.equal(missing.code, 1);
  assert.match(
    missing.err,
    /the Herdr projects-edit mod is not installed at .*mods\/projects-edit \(missing edit\.js\)/u,
  );
  const old = appHome();
  writeFileSync(
    join(old, "mods/projects-edit/edit.js"),
    'export const branchName = () => "x";\n',
  );
  const stale = await cli(["--list"], { home: old });
  assert.equal(stale.code, 1);
  assert.match(
    stale.err,
    /has no newProjectSpace; update the installed Herdr app files/u,
  );
  const bad = await cli(["--list"], { home: appHome("{ nope") });
  assert.equal(bad.code, 1);
  assert.match(bad.err, /projects\.json is not valid JSON/u);
  for (const run of [missing, stale, bad]) assert.deepEqual(run.calls, []);
});

test("script: an unreachable Herdr app stops before git", async () => {
  for (const result of [
    { code: 2, stdout: "", stderr: "herdr-app: no Herdr window at /x.sock" },
    { ...SPAWN, failure: "spawn herdr-app ENOENT" },
  ]) {
    const run = await cli(["ai"], {
      answer: (command, args) =>
        command === "herdr-app" && args[0] === "status" ? result : undefined,
    });
    assert.equal(run.code, 1);
    assert.match(
      run.err,
      /the Herdr desktop app is not reachable on this Mac: .+\. Nothing was created\./u,
    );
    assert.deepEqual(
      run.calls.map((c) => c.command),
      ["herdr-app"],
    );
    assert.equal(run.calls[0].options?.timeout, 10_000);
  }
});

test("script: definite git and space failures say what exists", async () => {
  const fetch = await cli(["ai"], {
    answer: (command, args) =>
      isGit("fetch")(command, args)
        ? { code: 128, stdout: "", stderr: "fatal: could not read from remote" }
        : undefined,
  });
  assert.equal(fetch.code, 1);
  assert.match(
    fetch.err,
    /herdr-new-space: fatal: could not read from remote Nothing was created\./u,
  );
  assert.equal(fetch.adds().length, 0);
  const refused = await cli(["ai"], {
    answer: (command, args) =>
      command === "herdr-app" && args[0] === "do"
        ? {
            code: 1,
            stdout: '{ "error": "unknown folder\\nmore" }',
            stderr: "",
          }
        : undefined,
  });
  assert.equal(refused.code, 1);
  assert.match(
    refused.err,
    /created worktree \/Users\/me\/\.herdr\/worktrees\/ai\/[a-z]+-[a-z]+ on [a-z]+-[a-z]+, but Herdr refused to open a space: unknown folder\n$/u,
  );
});

test("script: a probe or fetch that did not complete stops before the add", async () => {
  const probes = {
    "rev-parse": isGit("rev-parse"),
    "test -e": (command: string) => command === "test",
    fetch: isGit("fetch"),
  };
  for (const [name, when] of Object.entries(probes))
    for (const result of [TIMEOUT, SPAWN]) {
      const run = await cli(["ai"], {
        answer: (command, args) => (when(command, args) ? result : undefined),
      });
      assert.equal(run.code, 1, name);
      assert.match(
        run.err,
        /did not complete: .+; stopped before git worktree add, so no worktree was created\. Nothing was retried\./u,
      );
      assert.ok(run.err.includes(result.failure as string));
      assert.doesNotMatch(run.err, /not found|outcome unknown/u);
      assert.equal(run.adds().length, 0, name);
      assert.equal(run.spaces().length, 0, name);
    }
});

test("script: a failed add names what it attempted and quotes the inspection commands", async () => {
  const run = await cli([ODD], {
    answer: (command, args) =>
      isGit("worktree")(command, args)
        ? { code: 1, stdout: "", stderr: "error: post-checkout hook failed" }
        : undefined,
  });
  assert.equal(run.code, 1);
  const [, branch] = /for ([a-z]+-[a-z]+) at /u.exec(run.err) ?? [];
  assert.ok(branch);
  const dir = shellQuote(ODD);
  assert.equal(dir, `'/srv/my proj; $(touch x) '\\''q'\\'''`);
  const unset = "(unset $(git rev-parse --local-env-vars); git -C";
  assert.ok(
    run.err.includes(
      `git worktree add for ${branch} at /Users/me/.herdr/worktrees/my proj; $(touch x) 'q'/${branch} failed: error: post-checkout hook failed. It may have left the branch or a partial checkout behind; inspect it with \`${unset} ${dir} worktree list)\` and \`${unset} ${dir} branch --list ${branch})\`. Nothing was retried.`,
    ),
    run.err,
  );
  assert.doesNotMatch(run.err, /Nothing was created/u);
  assert.equal(run.adds().length, 1);
  assert.equal(run.spaces().length, 0);
});

test("script: quoting keeps plain words and makes any other word one shell word", () => {
  assert.equal(shellQuote("/Users/me/src/ai"), "/Users/me/src/ai");
  assert.equal(shellQuote("brave-otter"), "brave-otter");
  assert.equal(shellQuote("a b"), "'a b'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
});

function processFixture(
  t: TestContext,
  signal?: (child: ChildProcess, name: NodeJS.Signals | 0) => void,
) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let elapsed = 0;
  const child = Object.assign(new ChildProcess(), {
    stdin: null,
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    pid: 4242,
  });
  const signals: (NodeJS.Signals | 0)[] = [];
  const run = createProcessRunner({
    groups: true,
    start: () => child,
    now: () => elapsed,
    signalGroup: (pid, name) => {
      assert.equal(pid, child.pid);
      signals.push(name);
      signal?.(child, name);
      if (name === 0) throw Object.assign(new Error("gone"), { code: "ESRCH" });
      return true;
    },
  });
  return {
    child,
    signals,
    run,
    elapsed: () => elapsed,
    advance(ms: number) {
      elapsed += ms;
      t.mock.timers.tick(ms);
    },
  };
}

test("script: the runner resolves timeouts, signals and spawn failures, and the io passes them through", async (t) => {
  const f = processFixture(t, (child, name) => {
    if (name === "SIGTERM") child.emit("close", null, "SIGTERM");
  });
  const pending = f.run("fixture", [], { timeout: 200 });
  f.advance(200);
  const timeout = await pending;
  assert.equal(timeout.code, null);
  assert.equal(timeout.failure, "timed out after 200 ms");
  const signalResult = f.run("fixture", []);
  f.child.emit("close", null, "SIGKILL");
  const signal = await signalResult;
  assert.equal(signal.code, null);
  assert.equal(signal.failure, "killed by SIGKILL");
  const spawn = await runProcess("herdr-new-space-missing-binary", []);
  assert.equal(spawn.code, null);
  assert.match(spawn.failure ?? "", /ENOENT/u);
  const exited = f.run("fixture", []);
  f.child.emit("close", 3, null);
  assert.deepEqual(await exited, { code: 3, stdout: "", stderr: "" });
  for (const result of [TIMEOUT, SPAWN, ok("x")]) {
    const io = createIo("/nowhere", {
      env: {},
      home: HOME,
      runner: async () => result,
      now: Date.now,
      out: () => {},
      err: () => {},
    });
    assert.equal(await io.exec("anything", ["at", "all"]), result);
  }
});

test("script: one end-to-end budget cuts each call and keeps time to report partial state", async () => {
  const cutoff = BUDGET.total - BUDGET.reserve;
  // A clock that a call moves to `at` ms after the run started, answering ok.
  const clock = () => {
    let t = 0;
    return {
      now: () => t,
      at: (ms: number) => {
        t = ms;
        return ok();
      },
    };
  };
  // The fetch uses everything: the next probe does not start, so nothing is added.
  let c = clock();
  const probe = await cli(["ai"], {
    now: c.now,
    answer: (command, args) =>
      isGit("fetch")(command, args) ? c.at(cutoff) : undefined,
  });
  assert.equal(probe.code, 1);
  assert.match(
    probe.err,
    /did not complete: not started: the 1200000 ms end-to-end budget ran out; stopped before git worktree add, so no worktree was created\. Nothing was retried\./u,
  );
  assert.equal(probe.adds().length, 0);
  // The last probe before the add uses everything: git worktree add never starts, nothing exists.
  c = clock();
  const unstarted = await cli(["ai"], {
    now: c.now,
    answer: (command) =>
      command === "test" ? { ...c.at(cutoff), code: 1 } : undefined,
  });
  assert.equal(unstarted.code, 1);
  assert.match(
    unstarted.err,
    /git worktree add .* did not complete: not started: the 1200000 ms end-to-end budget ran out; stopped before git worktree add, so no worktree was created\. Nothing was retried\./u,
  );
  assert.doesNotMatch(unstarted.err, /outcome unknown|may exist/u);
  assert.equal(unstarted.adds().length, 0);
  assert.equal(unstarted.spaces().length, 0);
  // The fetch leaves 5 s: the add gets them, and its cut-short timeout is an unknown outcome.
  c = clock();
  const add = await cli(["ai"], {
    now: c.now,
    answer: (command, args) => {
      if (isGit("fetch")(command, args)) return c.at(cutoff - 5_000);
      if (isGit("worktree")(command, args))
        return { ...TIMEOUT, failure: "timed out after 5000 ms" };
      return undefined;
    },
  });
  assert.equal(add.code, 3);
  assert.equal(add.adds()[0].options?.timeout, 5_000);
  assert.match(
    add.err,
    /outcome unknown: git worktree add for ([a-z]+-[a-z]+) at \/Users\/me\/\.herdr\/worktrees\/ai\/\1 did not finish \(timed out after 5000 ms, cut short by the 1200000 ms end-to-end budget\)\. The worktree may exist/u,
  );
  // The add uses everything: the worktree exists and Herdr is not asked for a space.
  c = clock();
  const space = await cli(["ai"], {
    now: c.now,
    answer: (command, args) =>
      isGit("worktree")(command, args) ? c.at(cutoff) : undefined,
  });
  assert.equal(space.code, 1);
  assert.match(
    space.err,
    /created worktree \/Users\/me\/\.herdr\/worktrees\/ai\/[a-z]+-[a-z]+ on [a-z]+-[a-z]+, but no space was opened: Herdr was not asked \(not started: the 1200000 ms end-to-end budget ran out\)\. Nothing was retried\./u,
  );
  assert.equal(space.spaces().length, 0);
});

test("command: Pi's creation timeout outlasts the script's budget, reserve and termination grace", () => {
  assert.ok(BUDGET.reserve > 2 * BUDGET.grace);
  assert.ok(CREATE_TIMEOUT > BUDGET.total + BUDGET.reserve + 2 * BUDGET.grace);
  assert.ok(BUDGET.total > BUDGET.status + BUDGET.space + BUDGET.reserve);
});

test("script: a timed-out process group gets SIGTERM then SIGKILL and stops writing", async (t) => {
  const f = processFixture(t, (child, name) => {
    if (name === "SIGKILL") child.emit("close", null, "SIGKILL");
  });
  const pending = f.run("fixture", [], { timeout: 1000 });
  f.child.stdout.write("grandchild output");
  f.advance(1000);
  assert.deepEqual(f.signals, ["SIGTERM"]);
  f.advance(BUDGET.grace);
  const result = await pending;
  assert.deepEqual(f.signals, ["SIGTERM", "SIGKILL", 0]);
  assert.deepEqual(result, {
    code: null,
    stdout: "grandchild output",
    stderr: "",
    failure: "timed out after 1000 ms",
  });
  f.child.stdout.write("delayed data");
  assert.equal(result.stdout, "grandchild output");
});

test("script: a child that ignores SIGTERM is killed and abandoned within two graces", async (t) => {
  const f = processFixture(t);
  const promise = f.run("fixture", [], { timeout: 300 });
  f.advance(300);
  f.advance(BUDGET.grace);
  f.advance(BUDGET.grace);
  const r = await promise;
  assert.equal(r.code, null);
  assert.match(
    r.failure ?? "",
    /^timed out after 300 ms.*did not finish within 2000 ms/u,
  );
  assert.deepEqual(f.signals, ["SIGTERM", "SIGKILL"]);
  assert.equal(f.child.stdout.destroyed, true);
  assert.equal(f.child.stderr.destroyed, true);
  assert.ok(f.elapsed() < 300 + 2 * BUDGET.grace + 500);
});

test("script: git acts on the selected project even when the caller's Git environment points at another repository", async () => {
  const root = mkdtempSync(join(tmpdir(), "herdr-new-space-git-"));
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_")),
  );
  const config = "-c core.hooksPath=/dev/null -c user.name=t -c user.email=t@t";
  const git = (cwd: string, args: string) =>
    execFileSync("git", `${config} ${args}`.split(" "), {
      cwd,
      env,
      encoding: "utf8",
    });
  const repo = (name: string) => {
    const dir = join(root, name);
    mkdirSync(dir);
    git(dir, "init -q -b main");
    git(dir, "-c commit.gpgsign=false commit -q --allow-empty -m init");
    return dir;
  };
  const saved = {
    GIT_DIR: process.env.GIT_DIR,
    GIT_WORK_TREE: process.env.GIT_WORK_TREE,
    GIT_COMMON_DIR: process.env.GIT_COMMON_DIR,
    GIT_INDEX_FILE: process.env.GIT_INDEX_FILE,
  };
  try {
    const caller = repo("a");
    const project = repo("b");
    const origin = join(root, "origin.git");
    git(root, "init -q --bare -b main origin.git");
    git(project, `remote add origin ${origin}`);
    git(project, "push -q origin main");
    const seed = repo("seed");
    git(seed, "-c commit.gpgsign=false commit -q --allow-empty -m next");
    git(seed, `push -q -f ${origin} main`);
    const next = git(seed, "rev-parse HEAD").trim();
    const stray = join(root, "stray-index");
    process.env.GIT_DIR = join(caller, ".git");
    process.env.GIT_WORK_TREE = caller;
    process.env.GIT_COMMON_DIR = join(caller, ".git");
    process.env.GIT_INDEX_FILE = stray;
    const made = await newWorktree(
      {
        exec: runProcess,
        home: root,
        settings: async () =>
          JSON.stringify({ worktrees: { directory: join(root, "wt") } }),
      },
      project,
      "b",
    );
    assert.equal(made.path, join(root, "wt", "b", made.branch));
    assert.match(git(project, "worktree list"), new RegExp(made.branch, "u"));
    assert.equal(git(project, "rev-parse origin/main").trim(), next);
    assert.equal(git(made.path, "rev-parse HEAD").trim(), next);
    assert.equal(git(caller, "for-each-ref refs/remotes"), "");
    assert.equal(git(caller, `branch --list ${made.branch}`), "");
    assert.equal(git(caller, "worktree list").trim().split("\n").length, 1);
    assert.equal(existsSync(stray), false);
  } finally {
    for (const [key, value] of Object.entries(saved))
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    rmSync(root, { recursive: true, force: true });
  }
});

test("script: a fetch that ignores SIGTERM near the deadline still reports within the reserve and adds nothing", async (testContext) => {
  const f = processFixture(testContext);
  let t = 0;
  let reported = 0;
  const r = runner();
  let err = "";
  const home = appHome();
  try {
    const code = await main(["ai"], {
      env: { HERDR_APP_HOME: home },
      home: HOME,
      now: () => t,
      runner: async (command, args, options) => {
        if (command === "herdr-app" && args[0] === "status")
          t = BUDGET.total - BUDGET.reserve - 300;
        if (!isGit("fetch")(command, args))
          return r.run(command, args, options);
        r.calls.push({ command, args, options });
        const result = f.run("git", args, options);
        f.advance(options?.timeout ?? 0);
        f.advance(BUDGET.grace);
        f.advance(BUDGET.grace);
        t += f.elapsed();
        return result;
      },
      out: () => {},
      err: (text) => {
        err += text;
        reported = t;
      },
    });
    assert.equal(code, 1);
    assert.match(
      err,
      /timed out after 300 ms.*cut short by the 1200000 ms end-to-end budget; stopped before git worktree add/u,
    );
    assert.ok(reported < BUDGET.total, `${reported}`);
    assert.equal(r.adds().length, 0);
    assert.equal(r.spaces().length, 0);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("script: the default clock is monotonic, so a wall-clock jump does not spend the budget", async () => {
  const realNow = Date.now;
  try {
    const run = await cli(["ai"], {
      answer: (command, args) => {
        if (command === "herdr-app" && args[0] === "status")
          Date.now = () => realNow() + 10 * BUDGET.total;
        return undefined;
      },
    });
    assert.equal(run.code, 0, run.err);
    assert.equal(run.adds().length, 1);
    assert.equal(run.adds()[0].options?.timeout, 600_000);
    assert.equal(run.spaces().length, 1);
  } finally {
    Date.now = realNow;
  }
});

test("script: a timed-out add or space, or a lost space response, is an unknown outcome", async () => {
  const add = await cli(["ai"], {
    answer: (command, args) =>
      isGit("worktree")(command, args) ? TIMEOUT : undefined,
  });
  assert.equal(add.code, 3);
  assert.match(
    add.err,
    /outcome unknown: git worktree add for ([a-z]+-[a-z]+) at \/Users\/me\/\.herdr\/worktrees\/ai\/\1 did not finish \(timed out after 600000 ms\)\. The worktree may exist; inspect it with `\(unset \$\(git rev-parse --local-env-vars\); git -C \/Users\/me\/src\/ai worktree list\)`\. Nothing was retried\./u,
  );
  assert.equal(add.adds().length, 1);
  assert.equal(add.spaces().length, 0);
  for (const result of [
    { ...TIMEOUT, failure: "timed out after 30000 ms" },
    { code: 1, stdout: "", stderr: "connection reset" },
  ]) {
    const space = await cli(["ai"], {
      answer: (command, args) =>
        command === "herdr-app" && args[0] === "do" ? result : undefined,
    });
    assert.equal(space.code, 3);
    assert.match(
      space.err,
      /outcome unknown: created worktree \/Users\/me\/\.herdr\/worktrees\/ai\/[a-z]+-[a-z]+ on [a-z]+-[a-z]+, but Herdr did not confirm the space \(.+\)\. A space may have opened; inspect it with `herdr-app ls`\. Nothing was retried\./u,
    );
    assert.equal(space.spaces().length, 1);
  }
});

test("script: success opens one planner space in the new worktree", async () => {
  const run = await cli(["ai"]);
  assert.equal(run.code, 0, run.err);
  const [, path, branch] =
    /^worktree: (\S+)\nbranch: (\S+)\n$/u.exec(run.out) ?? [];
  assert.equal(path, `/Users/me/.herdr/worktrees/ai/${branch}`);
  const [space] = run.spaces();
  assert.deepEqual(space.args.slice(0, 2), ["do", "space.new"]);
  assert.deepEqual(JSON.parse(space.args[2]), {
    folder: path,
    argv: ORCHESTRATOR_ARGV,
  });
  assert.equal(space.options?.timeout, 30_000);
  assert.match(run.err, /Fetching origin/u);
});

// ---- the /new-space command ----

function scriptFile() {
  const dir = mkdtempSync(join(tmpdir(), "new-space-script-"));
  const script = join(dir, "new-space.ts");
  writeFileSync(script, "");
  return { dir, script };
}

type Exec = Parameters<typeof runNewSpace>[0]["exec"];
async function command(
  args: string,
  answer: Awaited<ReturnType<Exec>> | (() => Promise<never>),
  script?: string,
) {
  const file = scriptFile();
  const calls: { args: string[]; timeout?: number; cwd?: string }[] = [];
  const notices: [string, string][] = [];
  try {
    await runNewSpace({
      args,
      cwd: "/work",
      script: script ?? file.script,
      exec: async (cmd, argv, options) => {
        assert.equal(cmd, process.execPath);
        calls.push({ args: argv, ...options });
        return typeof answer === "function" ? answer() : answer;
      },
      notify: (message, level) => notices.push([message, level]),
    });
    return { calls, notices, script: file.script };
  } finally {
    rmSync(file.dir, { recursive: true, force: true });
  }
}
const exit = (code: number, stdout = "", stderr = "") => ({
  code,
  stdout,
  stderr,
  killed: false,
});

test("command: only planner registers /new-space", () => {
  const dir = mkdtempSync(join(tmpdir(), "new-space-enforcement-"));
  const saved = {
    contract: process.env.AX_PI_CONTRACT,
    terminal: process.env.HC_TERMINAL_ID,
  };
  try {
    delete process.env.HC_TERMINAL_ID;
    for (const role of [
      "orchestrator",
      "planner",
      "implementer",
      "reviewer",
      "worker",
      "side",
    ]) {
      process.env.AX_PI_CONTRACT = JSON.stringify({
        role,
        provider: "p",
        model: "m",
        thinking: "medium",
        nonce: "n",
      });
      const commands: string[] = [];
      const tools: string[] = [];
      enforcement({
        on: () => {},
        getThinkingLevel: () => "medium",
        getAllTools: () => [],
        setActiveTools: () => {},
        sendUserMessage: () => {},
        registerCommand: (name) => commands.push(name),
        registerTool: ({ name }) => tools.push(name),
        exec: async () => ({ code: 1, stdout: "", stderr: "" }),
      });
      assert.deepEqual(
        commands,
        role === "planner" ? ["side", "new-space", "orchestrate"] : ["side"],
        role,
      );
      assert.deepEqual(tools, role === "planner" ? ["orchestrate"] : [], role);
    }
  } finally {
    for (const [name, value] of [
      ["AX_PI_CONTRACT", saved.contract],
      ["HC_TERMINAL_ID", saved.terminal],
    ] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("command: no project lists the projects with the type-the-command hint", async () => {
  const listed = await command("  ", exit(0, "ai\t~/src/ai\n"));
  assert.deepEqual(listed.calls, [
    { args: [listed.script, "--list"], timeout: 30_000, cwd: "/work" },
  ]);
  assert.deepEqual(listed.notices, [
    [
      "ai\t~/src/ai\nType /new-space <project> to create a worktree and space.",
      "info",
    ],
  ]);
  const empty = await command(
    "",
    exit(0, "", "herdr-new-space: no projects in /x/projects.json\n"),
  );
  assert.deepEqual(empty.notices, [
    ["herdr-new-space: no projects in /x/projects.json", "warning"],
  ]);
});

test("command: a project runs the script once with the whole trimmed text", async () => {
  const run = await command(
    "  my proj  ",
    exit(0, "worktree: /w\nbranch: b\n"),
  );
  assert.deepEqual(run.calls, [
    { args: [run.script, "my proj"], timeout: 1_260_000, cwd: "/work" },
  ]);
  assert.deepEqual(run.notices, [
    [
      "Creating a worktree and space for my proj; fetching can take minutes.",
      "info",
    ],
    ["worktree: /w\nbranch: b", "info"],
  ]);
  const option = await command("--list", exit(0));
  assert.deepEqual(option.calls, []);
  assert.deepEqual(option.notices, [
    ["/new-space takes one project name or path", "warning"],
  ]);
});

test("command: exit codes map to their levels, and anything else is an unknown outcome", async () => {
  for (const [code, level] of [
    [2, "warning"],
    [1, "error"],
    [3, "error"],
  ] as const) {
    const run = await command(
      "ai",
      exit(code, "", `herdr-new-space: e${code}\n`),
    );
    assert.deepEqual(run.notices.at(-1), [`herdr-new-space: e${code}`, level]);
  }
  for (const result of [{ ...exit(143), killed: true }, exit(7, "", "boom")]) {
    const run = await command("ai", result);
    assert.equal(run.calls.length, 1);
    const [message, level] = run.notices.at(-1) ?? [];
    assert.equal(level, "error");
    assert.match(
      message ?? "",
      /^\/new-space: outcome unknown: the script did not finish \(.+\)\. Inspect `git -C <project dir> worktree list` in the project and `herdr-app ls`\. Nothing was retried\.$/u,
    );
  }
});

test("command: a missing script runs nothing", async () => {
  const run = await command("ai", exit(0), "/nowhere/new-space.ts");
  assert.deepEqual(run.calls, []);
  assert.deepEqual(run.notices, [
    [
      "/new-space: the herdr-new-space skill is not installed at /nowhere/new-space.ts; run `ax sync`",
      "error",
    ],
  ]);
});

test("command: a throwing exec is reported and a second run while one is in flight is refused", async () => {
  const handlers = new Map<
    string,
    (args: string, ctx: unknown) => Promise<void>
  >();
  let release: () => void = () => {};
  const execs: string[][] = [];
  const pi = {
    exec: async (_command: string, args: string[]) => {
      execs.push(args);
      await new Promise<void>((done) => {
        release = done;
      });
      throw new Error("boom");
    },
    registerCommand: (
      name: string,
      options: { handler: (args: string, ctx: unknown) => Promise<void> },
    ) => handlers.set(name, options.handler),
  };
  const notices: [string, string | undefined][] = [];
  const ctx = {
    cwd: "/w",
    ui: {
      notify: (message: string, level?: string) =>
        notices.push([message, level]),
    },
  };
  registerNewSpace(pi, "implementer");
  assert.equal(handlers.size, 0);
  registerNewSpace(pi, "planner");
  const handler = handlers.get("new-space");
  assert.ok(handler);
  const first = handler("ai", ctx);
  await new Promise((done) => setImmediate(done));
  await handler("ai", ctx);
  assert.deepEqual(notices.at(-1), [
    "/new-space is already running",
    "warning",
  ]);
  release();
  await first;
  assert.equal(execs.length, 1);
  assert.deepEqual(notices.at(-1), ["/new-space: boom", "error"]);
});

// ---- the agent shell policy ----

const SCRIPT = "skills/herdr-new-space/scripts/new-space.ts";
const denial = (role: string, command: string, origin?: "agent" | "user") =>
  toolDenial(role, "bash", { command }, process.cwd(), origin);
const shellRoles = ["orchestrator", "planner", "implementer"];

test("policy: agents may not execute the creating form of new-space.ts", () => {
  for (const command of [
    `node ${SCRIPT} ai`,
    `node ${SCRIPT}`,
    `node --import tsx ${SCRIPT} ai`,
    `tsx watch ${SCRIPT} ai`,
    `pnpm exec tsx watch ${SCRIPT} ai`,
    `tsx --tsconfig x.json ${SCRIPT} ai`,
    "./new-space.ts ai",
    `/Users/me/.agents/${SCRIPT} ai`,
    `node "$HOME/.agents/${SCRIPT}" ai`,
    `pnpm exec tsx ${SCRIPT} ai`,
    `pnpm --dir . exec -- tsx ${SCRIPT} ai`,
    `pnpm tsx ${SCRIPT} ai`,
    `npx tsx ${SCRIPT} ai`,
    `npm exec -- tsx ${SCRIPT} ai`,
    `npx -y tsx ${SCRIPT} ai`,
    `npx --yes tsx ${SCRIPT} ai`,
    `npx --yes -- tsx ${SCRIPT} ai`,
    `npx --package=tsx tsx ${SCRIPT} ai`,
    `npm exec -y tsx ${SCRIPT} ai`,
    `npm exec --yes -- tsx ${SCRIPT} ai`,
    `pnpm dlx -p tsx tsx ${SCRIPT} ai`,
    `pnpm dlx --package tsx tsx ${SCRIPT} ai`,
    `npx -c 'node ${SCRIPT} ai'`,
    `pnpm exec --shell-mode node ${SCRIPT} ai`,
    `npx --unknown-option tsx ${SCRIPT} ai`,
    `npx "$R" ${SCRIPT} ai`,
    `vp exec tsx ${SCRIPT} ai`,
    `vp -C . dlx tsx ${SCRIPT} ai`,
    `vp node --import tsx ${SCRIPT} ai`,
    `vp env exec node ${SCRIPT} ai`,
    `vp env exec --node 22 node ${SCRIPT} ai`,
    `vpx tsx ${SCRIPT} ai`,
    `vpr space ${SCRIPT} ai`,
    `vp run space ${SCRIPT} ai`,
    `vp --unknown-option exec tsx ${SCRIPT} ai`,
    `vp "$OPTION" exec tsx ${SCRIPT} ai`,
    `env X=1 node ${SCRIPT} ai`,
    `env -S 'node ${SCRIPT} ai'`,
    `env -S node ${SCRIPT} ai`,
    `env -Snode ${SCRIPT} ai`,
    `env --split-string='node --import tsx' ${SCRIPT} ai`,
    `env -S 'node ${SCRIPT}' ai`,
    `sh -c 'node ${SCRIPT} ai'`,
    `"$N" ${SCRIPT} ai`,
    `node ${SCRIPT} --list ai`,
    `node ${SCRIPT} "$P"`,
  ])
    for (const role of shellRoles)
      assert.match(
        denial(role, command) ?? "",
        /^New-space policy: `new-space\.ts.*` creates a worktree and opens a Herdr space; agents may run only `new-space\.ts --list` or `--help`\. Ask the user to type `\/new-space <project>`\.$/u,
        `${role}: ${command}`,
      );
  assert.match(
    denial("implementer", `node ${SCRIPT} ai`) ?? "",
    /`new-space\.ts ai`/u,
  );
});

test("policy: compound commands still apply new-space denial", () => {
  for (const role of shellRoles)
    assert.match(
      denial(role, `node ${SCRIPT} ai; echo done`) ?? "",
      /^New-space policy:/u,
      role,
    );
});

test("policy: listing, help, and commands that only name the file stay available", () => {
  for (const command of [
    `node ${SCRIPT} --list`,
    `node ${SCRIPT} --help`,
    `node ${SCRIPT} -h`,
    `tsx watch ${SCRIPT} --list`,
    `pnpm exec tsx ${SCRIPT} --list`,
    `vp exec tsx ${SCRIPT} --list`,
    `vp node --import tsx ${SCRIPT} --help`,
    "vp env exec node -v",
    `vpr space ${SCRIPT} -h`,
    `npx -y tsx ${SCRIPT} --list`,
    `npm exec --yes -- tsx ${SCRIPT} --help`,
    `pnpm dlx -p tsx tsx ${SCRIPT} -h`,
    `env -S node ${SCRIPT} --list`,
    `env -S 'node ${SCRIPT} --list'`,
  ])
    for (const role of shellRoles)
      assert.equal(denial(role, command), undefined, `${role}: ${command}`);
  for (const command of [
    `git add ${SCRIPT}`,
    `git diff -- ${SCRIPT}`,
    `cat ${SCRIPT}`,
    `grep -n main ${SCRIPT}`,
    `pnpm exec prettier --write ${SCRIPT}`,
    `npx -y prettier --write ${SCRIPT}`,
    `npx -- prettier --check ${SCRIPT}`,
    `vp exec --filter ai prettier --write ${SCRIPT}`,
    "vp --unknown-option run test",
    'vp "$OPTION" run test',
    "node --test tests/unit/herdr-new-space.test.ts",
    // The residual gap: a dynamic script path cannot be resolved as this script.
    'node "$S" ai',
  ])
    assert.equal(denial("implementer", command), undefined, command);
  for (const role of shellRoles)
    assert.equal(denial(role, `node ${SCRIPT} ai`, "user"), undefined, role);
  assert.match(
    denial("reviewer", `node ${SCRIPT} ai`) ?? "",
    /Reviewer shell is read-only/,
  );
  assert.equal(
    denial("side", `node ${SCRIPT} ai`),
    "Tool bash is unavailable for fixed role side",
  );
});
