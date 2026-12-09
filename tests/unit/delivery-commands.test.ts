import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cleanup } from "../../hooks/pi/delivery-cleanup.ts";
import {
  finalReply,
  followUp,
  start,
  type Run,
} from "../../hooks/pi/delivery-session.ts";
import { waitHosted } from "../../hooks/pi/delivery-wait.ts";
import { logProblem } from "../../hooks/pi/delivery.ts";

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
const message = (role: string, content: string, stopReason = "stop") =>
  JSON.stringify({ type: "message", message: { role, content, stopReason } }) +
  "\n";

test("session log replies never reuse a partial, failed, or earlier turn", () => {
  const reply = message("assistant", "done");
  assert.equal(finalReply(reply), "done");
  assert.equal(finalReply(reply + "{"), undefined);
  assert.equal(finalReply(reply + message("user", "repair")), undefined);
  assert.equal(finalReply(message("assistant", "", "toolUse")), undefined);
  assert.throws(
    () => finalReply(message("assistant", "", "error")),
    /did not complete/,
  );
});

async function fixture(
  t: { after: (cleanup: () => Promise<void>) => void },
  lose?: "start" | "send",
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
    status: { state: turn ? "done" : "idle" },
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
      case "send":
        sends++;
        notes.push(args.at(-1) ?? "");
        turn++;
        await writeFile(
          argv.at(-1) as string,
          message("user", "brief") + message("assistant", `reply ${turn}`),
        );
        if (lose === "send" && sends === 2)
          throw new Error("lost follow-up receipt");
        return "opaque receipt";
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
    },
    launches: () => launches,
    sends: () => sends,
    setAfter: (value: string) => {
      after = value;
    },
  };
}

test("start and follow-up return the exact session's final reply and can observe without sending", async (t) => {
  const context = await fixture(t);
  assert.deepEqual(
    await start(context, {
      role: "implementer",
      brief: "Implement from the plan",
    }),
    { terminal: "tchild", reply: "reply 1" },
  );
  assert.deepEqual(await followUp(context, "tchild", "Repair a finding"), {
    terminal: "tchild",
    reply: "reply 2",
  });
  assert.equal((await followUp(context, "tchild")).reply, "reply 2");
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
        followUp(context, "tchild", "Repair"),
        /Do not resend/,
      );
      assert.equal((await followUp(context, "tchild")).reply, "reply 2");
    }
    await assert.rejects(start(context, input), /Existing writer.*tchild/);
    assert.equal(context.launches(), 1);
    assert.equal(context.sends(), loss === "start" ? 0 : 2);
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
  assert.deepEqual(await start(context, input), {
    terminal: "tchild",
    reply: "reply 1",
    head,
    base,
  });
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

test("wait reads the MR each minute, snapshots on change, and never accepts stale evidence", async () => {
  let time = 0;
  let snapshots = 0;
  const reads: number[] = [];
  const lines: string[] = [];
  const light = {
    head,
    pipelineStatus: "running",
    updatedAt: "now",
    noteCount: 1,
  };
  const result = await waitHosted(
    { ...policy, deadline: 240_000 },
    {
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      line: (line) => lines.push(line),
      snapshot: () => {
        snapshots++;
        return {
          head,
          status: snapshots === 1 ? "waiting" : "completed",
          evidence: "receipt",
          findings: [],
          lightweight: light,
        };
      },
      lightweight: () => {
        reads.push(time);
        return { lightweight: { ...light, noteCount: time > 60_000 ? 2 : 1 } };
      },
    },
  );
  assert.equal(result.status, "completed");
  assert.equal(result.head, head);
  assert.equal(snapshots, 2);
  assert.deepEqual(reads, [60_000, 120_000]);
  assert.equal(lines.length, 3);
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

test("wait emits rate-limit resume and status without more provider reads", async () => {
  let time = 0;
  let reads = 0;
  const lines: string[] = [];
  const result = await waitHosted(
    { ...policy, deadline: 180_000 },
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
  assert.equal(lines.length, 4);
  assert.equal(result.status, "not-passed");
  assert.equal(
    "resumeAt" in result && result.resumeAt,
    "1970-01-01T00:15:00.000Z",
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
      if (args[0] === "ls") return JSON.stringify({ terminals: [] });
      return JSON.stringify({
        address: "tworker",
        cwd: worktree,
        argv: [],
        state: "live",
        turn: 1,
        labels: {},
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
    cwd: "/different",
    caller: "",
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
