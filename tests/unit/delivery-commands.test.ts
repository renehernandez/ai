import assert from "node:assert/strict";
import {
  appendFile,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import test from "node:test";
import { main as parseGitLabPage } from "../../skills/nitro-review-feedback/scripts/gitlab-evidence-collect.ts";
import { cliOutput } from "../fixtures/cli.ts";
import { cleanup } from "../../hooks/pi/delivery-cleanup.ts";
import {
  finalReply,
  followUp,
  requireWriterSlot,
  start,
  type Run,
} from "../../hooks/pi/delivery-session.ts";
import { waitHosted } from "../../hooks/pi/delivery-wait.ts";
import { logProblem, main as deliveryMain } from "../../hooks/pi/delivery.ts";

const head = "a".repeat(40);
const base = "b".repeat(40);
const artifactUrl = "https://git.fullscript.io/org/repo/-/merge_requests/1";
const policy = {
  artifactUrl,
  head,
  ciPolicy: "required",
  reviewer: "nitro",
  botLogin: "nitro",
  policyEvidence: "fixture",
} as const;
const message = (
  entry: number,
  role: string,
  content: string,
  stopReason = "stop",
  parent = entry - 1,
) =>
  JSON.stringify({
    type: "message",
    id: String(entry),
    parentId: parent ? String(parent) : null,
    message: { role, content, stopReason },
  }) + "\n";

test("the delivery CLI authorizes roles and rejects unexpected flags", async () => {
  // Unexpected options stop allowed callers before the CLI can invoke Herdr.
  const startImplementer = [
    "start",
    "implementer",
    "brief",
    "--assignment",
    "x",
  ];
  const startReviewer = ["start", "reviewer", "brief", "--assignment", "x"];
  const followUp = ["follow-up", "tchild", "brief", "--route", "x"];
  const contract = (role: string) =>
    JSON.stringify({
      role,
      provider: "test",
      model: "sol",
      thinking: "high",
      nonce: "test",
    });
  const attempt = async (
    args: string[],
    caller?: string,
    roleContract?: string,
  ) => {
    const io = cliOutput();
    const cwd = await realpath(process.cwd());
    assert.equal(
      await deliveryMain(args, {
        out: io.out,
        err: io.err,
        env: { HC_TERMINAL_ID: caller, AX_PI_CONTRACT: roleContract },
        run: async (command, flags) => {
          assert.equal(command, "git");
          assert.deepEqual(flags, ["-C", cwd, "rev-parse", "--show-toplevel"]);
          return cwd;
        },
      }),
      1,
    );
    assert.equal(io.result.stdout, "");
    return io.result.stderr;
  };
  for (const args of [startImplementer, followUp]) {
    for (const value of [undefined, "", "null"])
      assert.match(
        await attempt(args, "timplementer", value),
        /Pi role contract/u,
      );
    assert.match(
      await attempt(args, "timplementer", contract("implementer")),
      /cannot dispatch or send follow-ups/u,
    );
    assert.match(await attempt(args), /Unexpected option/u);
    assert.match(
      await attempt(args, "torchestrator", contract("orchestrator")),
      /Unexpected option/u,
    );
  }
  assert.match(
    await attempt(startImplementer, "tworker", contract("worker")),
    /Only the Standard orchestrator/u,
  );
  for (const args of [startReviewer, followUp])
    assert.match(
      await attempt(args, "tworker", contract("worker")),
      /Unexpected option/u,
    );
  // Each wait call is one short slice, so the caller must carry the overall deadline.
  assert.match(
    await attempt(["wait", artifactUrl, head, "none", "--policy", "fixture"]),
    /--deadline <ISO timestamp>/u,
  );
});

test("session log replies require the matching user turn, including wrapped Herdr prompts", () => {
  const id = "0a726ac9-32ac-40e4-a38f-bfcdd2eca51a";
  const user = message(
    1,
    "user",
    `<hc from="tcaller">AX assignment: ${id}\n\nbrief</hc>`,
  );
  const reply = message(2, "assistant", "done");
  assert.equal(finalReply(user + reply, id)?.reply, "done");
  assert.equal(
    finalReply(message(1, "assistant", "older reply"), id),
    undefined,
  );
  assert.equal(
    finalReply(
      user + reply + message(3, "assistant", "separate branch", "stop", 0),
      id,
    ),
    undefined,
  );
  assert.equal(finalReply(user + reply + "{", id), undefined);
  assert.equal(
    finalReply(user + reply + message(3, "user", "repair"), id),
    undefined,
  );
  for (const stopReason of ["toolUse", "length", "pending", "deferred"])
    assert.equal(
      finalReply(
        user + message(2, "assistant", "not complete", stopReason),
        id,
      ),
      undefined,
    );
  assert.throws(
    () => finalReply(user + message(2, "assistant", "", "error"), id),
    /did not complete/,
  );
});

async function fixture(
  t: { after: (cleanup: () => Promise<void>) => void },
  lose?: "start" | "send" | "undelivered" | "delayed" | "late" | "working",
) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "thin-delivery-")));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await writeFile(
    join(cwd, "routes.json"),
    JSON.stringify({
      implementer: { label: "Implementer", routes: ["test/sol:high"] },
      reviewer: {
        label: "Reviewer",
        routes: ["test/terra:high"],
        aliases: ["terra:high"],
      },
    }),
  );
  const state = join(cwd, "home/state");
  const caller = "tcaller";
  const parent = {
    address: caller,
    cwd,
    state: "live",
    reported: true,
    turn: 1,
    status: { state: "working" },
    argv: ["node", join(cwd, "launch.ts"), "orchestrator"],
    labels: {},
  };
  let launches = 0;
  let sends = 0;
  let turn = 0;
  let now = 0;
  let after = head;
  let argv: string[] = [];
  let flush: (() => Promise<void>) | undefined;
  let lateWrites = 0;
  const notes: string[] = [];
  const child = () => ({
    address: "tchild",
    cwd,
    argv,
    parent: caller,
    state: "live",
    reported: true,
    turn,
    labels: { "ax.role": argv[2] },
    status: {
      state: turn && lose === "working" ? "working" : turn ? "done" : "idle",
    },
  });
  const run: Run = async (program, args) => {
    if (program === "git") return args.includes("--verify") ? base : after;
    switch (args[0]) {
      case "ls":
        return JSON.stringify({
          terminals: [parent, ...(launches ? [child()] : [])],
        });
      case "get":
        return JSON.stringify(args[1] === caller ? parent : child());
      case "run":
        launches++;
        argv = args.slice(args.indexOf("--") + 1);
        if (lose === "start") throw new Error("connection lost after launch");
        return JSON.stringify({ address: "tchild" });
      case "send": {
        sends++;
        const prompt = args.at(-1) ?? "";
        notes.push(prompt);
        if (args.includes("--if") && child().status.state !== "idle")
          throw Object.assign(new Error("status mismatch"), { code: 10 });
        if (lose === "undelivered" && sends === 2)
          throw Object.assign(new Error("blocked"), { code: 9 });
        turn++;
        const write = () =>
          appendFile(
            argv.at(-1) as string,
            message(2 * turn - 1, "user", prompt) +
              message(2 * turn, "assistant", `reply ${turn}`),
          );
        if ((lose === "delayed" || lose === "late") && sends === 2)
          flush = write;
        else await write();
        if (lose === "send" && sends === 2)
          throw new Error("lost follow-up receipt");
        return "opaque receipt";
      }
      default:
        throw new Error(args.join(" "));
    }
  };
  return {
    run,
    cwd,
    caller,
    directory: cwd,
    state,
    line: (text: string) => notes.push(text),
    notes,
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
      if (flush && (lose !== "late" || now > 15_000)) {
        await flush();
        flush = undefined;
        lateWrites++;
      }
    },
    latestAssignment: () =>
      notes
        .findLast((line) => line.startsWith("Assignment for tchild: "))
        ?.split(" ")
        .at(-1) ?? "",
    lateWrites: () => lateWrites,
    launches: () => launches,
    sends: () => sends,
    setAfter: (value: string) => {
      after = value;
    },
  };
}

test("follow-up reaches a worker whose turn is done and can observe without sending", async (t) => {
  const context = await fixture(t);
  const initial = await start(context, {
    role: "implementer",
    brief: "Implement from the plan",
  });
  assert.equal(initial.reply, "reply 1");
  assert.equal(initial.assignment, context.latestAssignment());
  const worker = { canAssignImplementer: false };
  await assert.rejects(
    followUp(context, "tchild", { brief: "Worker cannot assign" }, worker),
    /Only the Standard orchestrator/u,
  );
  assert.deepEqual(
    await followUp(
      context,
      "tchild",
      { assignment: initial.assignment },
      worker,
    ),
    initial,
  );
  assert.equal(context.sends(), 1);
  const repair = await followUp(context, "tchild", {
    brief: "Repair a finding",
  });
  assert.equal(repair.reply, "reply 2");
  assert.deepEqual(
    await followUp(context, "tchild", { assignment: repair.assignment }),
    repair,
  );
  assert.equal(context.sends(), 2);
  assert.match(context.notes[0], /Started implementer: tchild/);
});

for (const loss of ["start", "send"] as const)
  test(`a live writer is not replaced after a lost ${loss} result`, async (t) => {
    const context = await fixture(t, loss);
    const input = { role: "implementer", brief: "Initial brief" };
    if (loss === "start")
      await assert.rejects(start(context, input), /Launch result is uncertain/);
    else {
      await start(context, input);
      await assert.rejects(
        followUp(context, "tchild", { brief: "Repair" }),
        /Do not resend/,
      );
      assert.equal(
        (
          await followUp(context, "tchild", {
            assignment: context.latestAssignment(),
          })
        ).reply,
        "reply 2",
      );
    }
    await assert.rejects(start(context, input), /Existing writer.*tchild/);
    assert.equal(context.launches(), 1);
    assert.equal(context.sends(), loss === "start" ? 0 : 2);
  });

test("a turn counter advancing before the log cannot return the old reply", async (t) => {
  const context = await fixture(t, "delayed");
  await start(context, { role: "implementer", brief: "Initial brief" });
  const repair = await followUp(context, "tchild", { brief: "Repair" });
  assert.equal(repair.reply, "reply 2");
  assert.equal(context.lateWrites(), 1);
});

test("a quiet terminal can be checked again for a late reply without resending", async (t) => {
  const context = await fixture(t, "late");
  await start(context, { role: "implementer", brief: "Initial brief" });
  const first = await followUp(context, "tchild", { brief: "Repair" });
  assert.equal(first.working, false);
  assert.match(first.next ?? "", /Do not resend/u);
  assert.ok(
    first.next?.endsWith(`follow-up tchild --assignment ${first.assignment}`),
  );
  const next = await followUp(context, "tchild", {
    assignment: first.assignment,
  });
  assert.equal(next.reply, "reply 2");
  assert.equal(context.sends(), 2);
});

test("a refused send says not delivered; a quiet terminal with no reply does not say working", async (t) => {
  const context = await fixture(t, "undelivered");
  const initial = await start(context, {
    role: "implementer",
    brief: "Initial brief",
  });
  await assert.rejects(
    followUp(context, "tchild", { brief: "Unsent repair" }),
    /not delivered/u,
  );
  const unsent = context.latestAssignment();
  assert.notEqual(unsent, initial.assignment);
  const observed = await followUp(context, "tchild", { assignment: unsent });
  assert.equal(context.now(), 15_000);
  assert.equal(observed.working, false);
  assert.equal("reply" in observed, false);
  assert.match(observed.next ?? "", /no final reply\. Do not resend/u);
  const repeated = await followUp(context, "tchild", { assignment: unsent });
  assert.equal(repeated.working, false);
  assert.match(
    repeated.next ?? "",
    /already checked once after a quiet result, report that delivery could not be confirmed and stop/u,
  );
  assert.equal(context.sends(), 2);
});

test("observation slices at 15 seconds and follow-up does not type into a working terminal", async (t) => {
  const context = await fixture(t, "working");
  const result = await start(context, { role: "implementer", brief: "Work" });
  assert.equal(result.working, true);
  assert.equal(context.now(), 15_000);
  await assert.rejects(
    followUp(context, "tchild", { brief: "Do not send" }),
    /not confirmed idle/u,
  );
  assert.equal(context.sends(), 1);
});

test("reviewer uses the requested fixed route and returns exact head/base; a changed head voids the reply", async (t) => {
  const context = await fixture(t);
  const input = {
    role: "reviewer",
    brief: "Inspect the exact patch",
    route: "terra:high",
    head,
    base,
  };
  const review = await start(context, input);
  assert.deepEqual(review, {
    terminal: "tchild",
    assignment: context.latestAssignment(),
    reply: "reply 1",
    head,
    base,
  });
  const clarification = await followUp(
    context,
    "tchild",
    { brief: "Clarify the verdict" },
    { canAssignImplementer: false },
  );
  assert.equal(clarification.head, head);
  assert.equal(clarification.base, base);
  context.setAfter(base);
  await assert.rejects(
    followUp(context, "tchild", { assignment: clarification.assignment }),
    /Void review/,
  );
  assert.ok(context.notes.some((line) => line.includes(`${base}...${head}`)));
  const invalid = await fixture(t);
  const transport = invalid.run;
  invalid.run = async (p, a) => {
    const result = await transport(p, a);
    if (p === "hc" && a[0] === "send") invalid.setAfter(base);
    return result;
  };
  await assert.rejects(start(invalid, input), /Void review/);
});

test("writer slot recognizes live ax-plan launches and checks outside terminals' foreground cwd", async (t) => {
  const { cwd } = await fixture(t);
  const launcher = join(cwd, "launch.ts");
  const details = {
    address: "tplanner",
    cwd,
    state: "live",
    reported: true,
    status: { state: "working" },
    turn: 1,
    labels: {},
  };
  const template = [
    "node",
    "~/.agents/hooks/pi/launch.ts",
    "planner",
    "--provider",
    "test",
  ];
  const shell = [
    "/bin/zsh",
    "-lic",
    '"$@"; exec "$0" -li',
    "/bin/zsh",
    "sh",
    "-c",
    template.join(" "),
  ];
  let row = { ...details, argv: template, foreground: { argv: template, cwd } };
  const run: Run = async (_, args) =>
    JSON.stringify(args[0] === "ls" ? { terminals: [row] } : row);
  await requireWriterSlot(run, cwd, launcher);
  row = {
    ...row,
    argv: shell,
    foreground: {
      cwd,
      argv: ["node", launcher, "planner", "--provider", "test"],
    },
  };
  await requireWriterSlot(run, cwd, launcher);
  row = {
    ...row,
    cwd: tmpdir(),
    foreground: { cwd, argv: ["node", launcher, "worker"] },
  };
  await assert.rejects(
    requireWriterSlot(run, cwd, launcher),
    /Existing writer.*tplanner/,
  );
});

test("writer slot ignores missing paths outside the worktree but not missing paths inside it", async (t) => {
  const { cwd } = await fixture(t);
  const launcher = join(cwd, "launch.ts");
  const outside = join(cwd, "..", "another-project", basename(cwd));
  const inside = join(cwd, "deleted-subdirectory");
  let terminalCwd = outside;
  let foregroundCwd: string | undefined;
  const run: Run = async (_, args) => {
    const row = {
      address: "tdeleted",
      cwd: terminalCwd,
      state: "live",
      argv: ["node", launcher, "worker"],
      foreground: { cwd: foregroundCwd },
      turn: 1,
      labels: {},
    };
    return JSON.stringify(args[0] === "ls" ? { terminals: [row] } : row);
  };
  await requireWriterSlot(run, cwd, launcher);
  terminalCwd = tmpdir();
  foregroundCwd = outside;
  await requireWriterSlot(run, cwd, launcher);
  foregroundCwd = inside;
  await assert.rejects(
    requireWriterSlot(run, cwd, launcher),
    /Existing writer.*tdeleted/,
  );
  terminalCwd = inside;
  foregroundCwd = undefined;
  await assert.rejects(
    requireWriterSlot(run, cwd, launcher),
    /Existing writer.*tdeleted/,
  );
  terminalCwd = tmpdir();
  foregroundCwd = join(cwd, "routes.json", "not-a-directory");
  await assert.rejects(
    requireWriterSlot(run, cwd, launcher),
    /terminal tdeleted.*ENOTDIR/,
  );
});

test("successive 15-second slices check CI and review and never accept stale evidence", async () => {
  let time = 0;
  const reads: number[] = [];
  const observe = () =>
    waitHosted(
      { ...policy, deadline: 240_000 },
      {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        line: () => {},
        snapshot: () => {
          reads.push(time);
          time += 3000;
          return {
            head,
            status: reads.length < 3 ? "waiting" : "completed",
            evidence: "receipt",
            findings: [],
          };
        },
      },
    );
  assert.equal((await observe()).status, "waiting");
  assert.equal((await observe()).status, "waiting");
  const result = await observe();
  assert.equal(result.status, "completed");
  assert.equal(result.head, head);
  assert.deepEqual(reads, [0, 15_000, 30_000]);
  const stale = await waitHosted(
    { ...policy, deadline: 60_000 },
    {
      now: () => 0,
      line: () => {},
      snapshot: () => ({
        head: base,
        status: "completed",
        evidence: "stale",
        findings: [],
      }),
    },
  );
  assert.equal(stale.status, "not-passed");
});

test("wait returns after one short slice so the caller can answer the user", async () => {
  let time = 0;
  const light = { head, pipelineStatus: "running", updatedAt: "now" };
  const result = await waitHosted(
    { ...policy, deadline: 40 * 60_000 },
    {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      line: () => {},
      snapshot: (budget) => {
        assert.equal(budget, 20_000);
        return {
          head,
          status: "waiting",
          evidence: "pending",
          findings: [],
          lightweight: light,
        };
      },
      lightweight: () => ({ lightweight: light }),
    },
  );
  assert.equal(result.status, "waiting");
  assert.match(result.next ?? "", /call wait again with the same deadline/);
  assert.equal(result.deadline, new Date(40 * 60_000).toISOString());
  assert.equal(time, 15_000);
});

test("wait emits rate-limit resume and status without more provider reads", async () => {
  let time = 0;
  let reads = 0;
  const lines: string[] = [];
  const result = await waitHosted(
    { ...policy, deadline: 12_000 },
    {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      line: (line) => lines.push(line),
      snapshot: () => {
        reads++;
        return {
          head,
          status: "waiting",
          evidence: "429",
          findings: [],
          transient: { kind: "rate-limited" },
        };
      },
    },
  );
  assert.equal(reads, 1);
  assert.equal(lines.length, 2);
  assert.equal(time, 12_000);
  assert.equal(result.status, "not-passed");
  assert.equal(
    "resumeAt" in result && result.resumeAt,
    "1970-01-01T00:15:00.000Z",
  );
});

test("wait revalidates the MR with a lightweight read after a cooldown before another snapshot", async () => {
  let time = 0;
  const reads: [string, number][] = [];
  // Each call is one slice; the caller passes the returned resume time back.
  let resumeAt: number | undefined;
  const observe = () =>
    waitHosted(
      { ...policy, deadline: 1_500_000, resumeAt },
      {
        now: () => time,
        sleep: async (ms) => {
          time += ms;
        },
        line: () => {},
        snapshot: () => {
          reads.push(["full", time]);
          return time === 0
            ? {
                head,
                status: "waiting",
                evidence: "429",
                findings: [],
                transient: { kind: "rate-limited" },
              }
            : { head, status: "completed", evidence: "settled", findings: [] };
        },
        lightweight: () => {
          reads.push(["light", time]);
          return time === 900_000
            ? {
                error: "transport unavailable",
                transient: { kind: "read-failed" },
              }
            : {
                lightweight: {
                  head,
                  pipelineStatus: "success",
                  updatedAt: "now",
                  noteCount: 1,
                },
              };
        },
      },
    );
  let result = await observe();
  assert.equal(time, 15_000);
  while (result.status === "waiting") {
    assert.match(result.next ?? "", /--resume-at/);
    resumeAt = Date.parse(result.resumeAt ?? "");
    result = await observe();
  }
  assert.equal(result.status, "completed");
  assert.deepEqual(reads, [
    ["full", 0],
    ["light", 900_000],
    ["light", 915_000],
    ["full", 915_000],
  ]);
});

test("target wait uses exact GitLab pipeline and finds failed paginated jobs downstream of a green parent", async () => {
  const calls: string[] = [];
  const result = await waitHosted(
    {
      ...policy,
      reviewer: undefined,
      botLogin: undefined,
      target: "main",
      deadline: 60_000,
    },
    {
      now: () => 0,
      line: () => {},
      command: () => (program, args, input) => {
        if (program === process.execPath) {
          assert.match(args.at(-2) ?? "", /gitlab-evidence-collect\.ts$/u);
          assert.equal(args.at(-1), "--parse-page");
          const io = cliOutput();
          parseGitLabPage(["--parse-page"], {
            out: io.out,
            readStdin: () => input ?? "",
          });
          return io.result.stdout;
        }
        assert.equal(program, "glab");
        const path = args.at(-1) ?? "";
        calls.push(path);
        if (path.includes("/pipelines?")) {
          assert.match(path, new RegExp(`sha=${head}&ref=main`));
          return JSON.stringify([
            { id: 10, sha: head, ref: "main", status: "success" },
          ]);
        }
        if (path.endsWith("/pipelines/10"))
          return JSON.stringify({ id: 10, status: "success" });
        if (path.endsWith("/pipelines/20"))
          return JSON.stringify({ id: 20, status: "failed" });
        const jobs = path.includes("/pipelines/20/jobs");
        const second = path.endsWith("page=2");
        const items = path.includes("/pipelines/10/bridges")
          ? [
              {
                status: "success",
                downstream_pipeline: { id: 20, project_id: 2 },
              },
            ]
          : jobs && second
            ? [{ id: 30, name: "downstream integration", status: "failed" }]
            : [];
        return `HTTP/2 200\r\nX-Page: ${second ? 2 : 1}\r\nX-Next-Page: ${jobs && !second ? "2" : ""}\r\n\r\n${JSON.stringify(items)}`;
      },
    },
  );
  assert.equal(result.status, "failed");
  assert.ok(
    result.findings.some(
      (finding) => finding.name === "downstream integration",
    ),
  );
  assert.ok(
    calls.some(
      (path) => path === "projects/2/pipelines/20/jobs?per_page=100&page=2",
    ),
  );
});

test("cleanup proves exact targets, refuses unrelated tabs and reports a partial result", async (t) => {
  const worktree = await realpath(
    await mkdtemp(join(tmpdir(), "delivery-cleanup-")),
  );
  t.after(() => rm(worktree, { recursive: true, force: true }));
  const path = join(worktree, "state");
  let dirty = false;
  let active = false;
  let branchDeletion = false;
  let closed = false;
  let outsideForeground: string | undefined = tmpdir();
  const calls: string[][] = [];
  const run: Run = async (program, args) => {
    calls.push([program, ...args]);
    if (program === "git") {
      if (args.includes("--git-dir"))
        return `/repo/.git/worktrees/feature\n/repo/.git\n`;
      if (args.includes("--show-toplevel")) return worktree;
      if (args.includes("status")) return dirty ? "?? file" : "";
      if (args.includes("symbolic-ref")) return "feature";
      if (args.includes("rev-parse")) return head;
      if (args.includes("branch") && !branchDeletion)
        throw new Error("not merged");
      return "";
    }
    if (program === "hc") {
      const outside = {
        address: "toutside",
        cwd: tmpdir(),
        state: "live",
        argv: ["sh"],
        turn: 0,
        reported: false,
        labels: { "herdr.space": "spother" },
        foreground: { cwd: outsideForeground, argv: ["sh"] },
      };
      if (args[0] === "ls") return JSON.stringify({ terminals: [outside] });
      if (args[1] === outside.address) return JSON.stringify(outside);
      return JSON.stringify({
        address: "tworker",
        cwd: worktree,
        argv: [],
        state: "live",
        turn: 1,
        labels: { "herdr.space": "sp1" },
        reported: true,
        status: { state: active ? "working" : "idle" },
      });
    }
    if (args[0] === "ls")
      return JSON.stringify({
        spaces: closed
          ? []
          : [
              {
                id: "sp1",
                machine: null,
                folder: worktree,
                tabs: [
                  {
                    id: "tb1",
                    terminals: [{ terminal: "tworker", sub_agents: [] }],
                  },
                ],
              },
            ],
      });
    closed = true;
    return "{}";
  };
  const context = {
    run,
    cwd: tmpdir(),
    caller: "toutside",
    state: path,
    line: () => {},
  };
  const input = {
    cwd: worktree,
    head,
    branch: "feature",
    space: "sp1",
    tabs: ["tb1"],
    authorization: "clean up",
  };
  await assert.rejects(
    cleanup(context, { ...input, tabs: ["tb2"] }),
    /unrelated tabs/,
  );
  dirty = true;
  await assert.rejects(cleanup(context, input), /dirty/);
  dirty = false;
  active = true;
  await assert.rejects(cleanup(context, input), /active/);
  active = false;
  // Even if this command changed cwd before invocation, the actual caller tab cannot be closed.
  await assert.rejects(
    cleanup({ ...context, caller: "tworker" }, input),
    /outside the target space/,
  );
  outsideForeground = worktree;
  await assert.rejects(
    cleanup({ ...context, caller: "" }, input),
    /Unrelated terminal toutside/,
  );
  outsideForeground = join(worktree, "deleted-subdirectory");
  await assert.rejects(
    cleanup({ ...context, caller: "" }, input),
    /Unrelated terminal toutside/,
  );
  outsideForeground = undefined;
  assert.equal(closed, false);
  await assert.rejects(
    cleanup(context, input),
    /Confirmed removed: sp1, .*remaining or unverified: feature/,
  );
  assert.ok(
    !calls.some((args) => args.includes("-D") || args.includes("--force")),
  );
  closed = false;
  branchDeletion = true;
  assert.deepEqual(await cleanup(context, input), {
    removed: ["sp1", worktree, "feature"],
    remaining: [],
  });
});

test("problem reports append one physical line under the AX state root", async (t) => {
  const { state } = await fixture(t);
  const { logged } = await logProblem(
    state,
    "transport error\ncontinued safely",
  );
  await logProblem(state, "another problem");
  assert.equal(logged, join(state, "problems.log"));
  assert.match(
    await readFile(logged, "utf8"),
    /^\S+ transport error continued safely\n\S+ another problem\n$/u,
  );
});
