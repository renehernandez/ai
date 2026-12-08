// charter-contracts: pi-workflow
import assert from "node:assert/strict";
import { execFileSync, type spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rmdir,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { parseRoute } from "../../hooks/pi/provider-route.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";
import { gitRepositoryEnv } from "../../scripts/charter-validator-git.ts";
import { read } from "../../scripts/charter-validator-reader.ts";
import { snapshotBudgetMs } from "../../skills/finish/scripts/hosted-probe.ts";
import {
  sessionNames,
  sessionPrefixes,
  withoutSessionEnvironment,
} from "../../skills/herdr-orchestration/scripts/session-environment.ts";
import {
  type RetiringMarker,
  spawnEvents,
  type WakeRequest,
  wakeRoot,
  watchedAddresses,
  watchIntervalMs,
} from "../../skills/herdr-orchestration/scripts/watch.ts";
import {
  adopt,
  assertActionGateDisposition,
  bindOrchestrator,
  cleanup,
  continuation,
  createWatcher,
  dispatchConsult,
  dispatchReview,
  envelopeContracts,
  followEvents,
  initialize,
  lightweightHosted,
  main,
  parseConsult,
  parseReport,
  parseReview,
  probeCapMs,
  probeClaimMs,
  retryLaunch,
  retryMisroutedHandoff,
  routesFromTable,
  dispatchRepair as runnerDispatchRepair,
  handoff as runnerHandoff,
  syncWatcher,
  type Transport,
  tick,
  tickPrompt,
  transition,
  type Workflow,
  type WorktreeReader,
  watcherStatus,
} from "../../skills/herdr-orchestration/scripts/workflow.ts";
import {
  herdrTransport,
  lastReply,
  readProbe,
  sessionCommand,
  UnsettledProbeError,
} from "../../skills/herdr-orchestration/scripts/workflow-io.ts";
import {
  assignReviewLenses,
  gates,
  type Input,
  latestHead,
  locked,
  nextStep,
  outcomeContract,
  settled,
  workflowNotes,
} from "../../skills/herdr-orchestration/scripts/workflow-state.ts";

// Runner calls bind the caller's wake directory, so they never read or prune the person's own state.
process.env.XDG_STATE_HOME = await mkdtemp(join(tmpdir(), "herdr-wake-state-"));

// Each fixture's fake worktree stands in for `git rev-parse` when a round binds its head.
const worktrees = new Map<string, WorktreeReader>();
const fixtureTransition = (path: string, action: string, input: Input) =>
  transition(path, action, input, undefined, worktrees.get(path));
async function fixturePlan(cwd: string) {
  const folder = join(cwd, ".agents/plans");
  await mkdir(folder, { recursive: true });
  const plan = join(folder, "plan.md");
  await writeFile(
    plan,
    "Objective: test the accepted behavior. Exact target evidence: fixture.",
  );
  return plan;
}
const dispatchFixtureReview = async (
  path: string,
  input: {
    phase: "planning" | "implementation";
    artifactPath: string;
    head?: string;
  },
  transport: Transport,
) => {
  return dispatchReview(path, input, transport, worktrees.get(path));
};
const handoff = (
  path: string,
  input: Parameters<typeof runnerHandoff>[1],
  transport?: Transport,
) => runnerHandoff(path, input, transport, worktrees.get(path));
const dispatchRepair = (
  path: string,
  input: Parameters<typeof runnerDispatchRepair>[1],
  transport?: Transport,
) => runnerDispatchRepair(path, input, transport, worktrees.get(path));

const policySourceFingerprint = "a".repeat(64);
const targetBase = "b".repeat(40);
const orchestrator = { terminalId: "t0" };
const startupReply = "Ready. Awaiting a verified follow-up assignment.";
const hex = (digit: number) => String(digit).repeat(40);
const heads = {
  first: hex(1),
  second: hex(2),
  repaired: hex(3),
  headA: hex(4),
  headB: hex(5),
  other: hex(6),
  unreported: hex(7),
};
const reportEnvelope = (report: Record<string, unknown>) =>
  `AX_REPORT_BEGIN${JSON.stringify(report)}AX_REPORT_END`;
const consultAdvice = {
  summary: "Two viable shapes.",
  recommendation: "Prefer the smaller change.",
  options: ["Small change", "Larger refactor"],
  risks: ["Scope creep"],
  questions: [],
};
const consultEnvelope = (
  fingerprint: string,
  advice: Record<string, unknown> = consultAdvice,
) =>
  `AX_CONSULT_BEGIN${JSON.stringify({ fingerprint, ...advice })}AX_CONSULT_END`;
const implementerReport = (head: string) => ({
  branch: "feature",
  head,
  commits: [`${head} Implement the fixture`],
  verification: ["Fixture unit tests pass."],
  deviations: [],
  risks: [],
});

// A scripted herdr-core: terminals keyed by address, each with the Pi session JSONL its replies are read from.
type FakeTerminal = {
  name: string;
  cwd: string;
  argv: string[];
  parent: string | null;
  labels: Record<string, string>;
  // Fake vocabulary mapped onto herdr-core status: running, idle, closed, error, or any unknown status.
  status: string;
  prompt: string;
  session?: string;
  removed?: boolean;
};
const inertPrompt = "Start inertly.";
const sessionLine = (role: string, text: string) =>
  JSON.stringify({
    type: "message",
    message: { role, content: [{ type: "text", text }] },
  });
// Rewrites the text of the last assistant message in a session JSONL read.
const editReply = (jsonl: string, edit: (text: string) => string) => {
  const lines = jsonl.split("\n");
  for (let index = lines.length - 1; index >= 0; index--) {
    if (!lines[index].trim()) continue;
    const entry = JSON.parse(lines[index]);
    if (entry.message?.role !== "assistant") continue;
    entry.message.content = [
      { type: "text", text: edit(entry.message.content[0].text) },
    ];
    lines[index] = JSON.stringify(entry);
    break;
  }
  return lines.join("\n");
};
// The `--label` values a launch carries in Herdr's own namespace.
const herdrLabels = (args: string[]) =>
  args.filter(
    (value, index) =>
      args[index - 1] === "--label" && value.startsWith("herdr."),
  );
const notFound = (id: string) =>
  Object.assign(new Error(`Command failed: hc get --json ${id}`), {
    stdout: '{"error":{"kind":"not_found"}}',
  });
const fakeRoles = [
  "implementer",
  "review-correctness",
  "review-quality",
  "review-architecture",
  "review-simplification",
  "review-contract",
  "consult-primary",
  "consult-secondary",
];
const fakeRouteTable = () =>
  Object.fromEntries(
    fakeRoles.map((role) => [
      role,
      { label: role, routes: [`openai-codex/model-${role}:low`] },
    ]),
  );

test("additional review lenses do not leak between workflows", async () => {
  const dir = await mkdtemp(join(tmpdir(), "herdr-lens-isolation-"));
  const routesPath = join(dir, "routes.json");
  await writeFile(routesPath, JSON.stringify(fakeRouteTable()));
  const first = join(dir, "first.json");
  const second = join(dir, "second.json");
  const extra = {
    id: "fixture-lens",
    objective: "Inspect only the first workflow.",
  };
  const input = { cwd: dir, routesPath, planPath: await fixturePlan(dir) };
  await initialize(first, {
    ...input,
    additionalLenses: { planning: [extra] },
  });
  await initialize(second, input);
  const firstLenses = (JSON.parse(await readFile(first, "utf8")) as Workflow)
    .lenses;
  const secondLenses = (JSON.parse(await readFile(second, "utf8")) as Workflow)
    .lenses;
  assert.deepEqual(firstLenses.planning, [...secondLenses.planning, extra]);
  assert.ok(!secondLenses.planning.some(({ id }) => id === extra.id));
  assert.deepEqual(firstLenses.implementation, secondLenses.implementation);
});

async function fixture(
  gates: {
    ci: "required" | "not-required" | "none" | "unknown";
    reviewer: "required" | "not-required" | "unknown";
    provider?: "github" | "gitlab";
  } = {
    ci: "required",
    reviewer: "required",
  },
  throughMain = false,
  overlap = false,
) {
  const dir = await mkdtemp(join(tmpdir(), "herdr-workflow-"));
  const path = join(dir, "state.json");
  const routesPath = join(dir, "routes.json");
  const table: Record<string, { label: string; routes: string[] }> =
    fakeRouteTable();
  await writeFile(routesPath, JSON.stringify(table));
  const artifactPath = await fixturePlan(dir);
  const init = { cwd: dir, routesPath, planPath: artifactPath };
  if (throughMain) {
    const input = join(dir, "init.json");
    await writeFile(input, JSON.stringify(init));
    const started = JSON.parse(
      await captureStdout(() => main([path, "init", input], {})),
    );
    assert.equal(actionOf(started), "review");
  } else await initialize(path, init);
  if (!overlap)
    await locked(path, (state) => {
      delete state.deliveryOrder;
    });
  const provider = gates.provider ?? "github";
  await fixtureTransition(path, "policy", {
    deliveryPolicy: {
      provider,
      repository: "owner/repo",
      ci: gates.ci,
      reviewer: gates.reviewer,
      ...(gates.reviewer === "required"
        ? {
            reviewerKind: provider === "gitlab" ? "nitro" : "genie",
            botLogin: provider === "gitlab" ? "nitro" : "genie[bot]",
          }
        : {}),
      source: "fixture policy",
      sourceFingerprint: policySourceFingerprint,
    },
  });
  const calls: string[][] = [];
  const watcherCalls: string[][] = [];
  const sessions = new Map<string, FakeTerminal>();
  const watchers = new Map<string, FakeTerminal>();
  let reportedHead = heads.first;
  let implementerReply: string | undefined;
  // Per-terminal last replies, as a session that stopped without reporting would show.
  const replies = new Map<string, string>();
  const tree: { branch: string; head?: string; uncommitted: string[] } = {
    branch: "feature",
    uncommitted: [],
  };
  const worktree: WorktreeReader = async () => ({
    branch: tree.branch,
    head: tree.head ?? reportedHead,
    uncommitted: tree.uncommitted,
  });
  worktrees.set(path, worktree);
  let addresses = 0;
  let maxWatchers = 0;
  const liveWatchers = () =>
    [...watchers.values()].filter((terminal) => terminal.status !== "closed");
  const replyOf = async (id: string, terminal: FakeTerminal) => {
    const override = replies.get(id);
    if (override !== undefined) return override;
    const role = terminal.labels["ax.role"];
    if (role === "implementer")
      return (
        implementerReply ??
        `Implemented and committed through native hooks. Head: ${reportedHead}.\n${reportEnvelope(implementerReport(reportedHead))}`
      );
    const state = JSON.parse(await readFile(path, "utf8")) as Workflow;
    if (role.startsWith("consult-"))
      return consultEnvelope(state.consult?.fingerprint ?? "");
    const phase = Object.values(state.rounds.planning?.reviews ?? {}).some(
      (review) => review.agentId === id,
    )
      ? "planning"
      : "implementation";
    const assigned = state.rounds[phase]?.lensAssignments[role]?.lensIds ?? [];
    return `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: state.rounds[phase]?.fingerprint, outcomes: Object.fromEntries(assigned.map((id) => [id, { status: "passed", evidence: "Inspected exact fixture behavior; no scoped issue.", findings: [] }])) })}AX_REVIEW_END`;
  };
  // A terminal that never received its assignment, or replies with the startup reply, has not finished a turn.
  const begun = (id: string, terminal: FakeTerminal) =>
    !terminal.prompt.startsWith(inertPrompt) &&
    replies.get(id) !== startupReply;
  const lookup = (id: string) => {
    const terminal = sessions.get(id) ?? watchers.get(id);
    if (!terminal || terminal.removed) throw notFound(id);
    return terminal;
  };
  const transport: Transport = async (args, _timeout, _env) => {
    const watcher =
      args.includes("ax.role=watcher") ||
      (["kill", "rm"].includes(args[0]) && watchers.has(args.at(-1) ?? ""));
    (watcher ? watcherCalls : calls).push(args);
    if (args[0] === "-V") return "hc 0.1.21\n";
    if (args[0] === sessionCommand) {
      const entry = [...sessions.entries()].find(
        ([, terminal]) => terminal.session === args[1],
      );
      if (!entry || entry[1].prompt.startsWith(inertPrompt)) return "";
      const [id, terminal] = entry;
      const header = JSON.stringify({ type: "session", version: 3, id });
      const user = sessionLine("user", terminal.prompt);
      if (!begun(id, terminal)) return `${header}\n${user}\n`;
      return `${header}\n${user}\n${sessionLine("assistant", await replyOf(id, terminal))}\n`;
    }
    if (args[0] === "run") {
      const id = `t${++addresses}`;
      const flag = (name: string) => args[args.indexOf(name) + 1];
      const labels = Object.fromEntries(
        args.flatMap((value, index) =>
          args[index - 1] === "--label"
            ? [
                [
                  value.slice(0, value.indexOf("=")),
                  value.slice(value.indexOf("=") + 1),
                ],
              ]
            : [],
        ),
      );
      const argv = args.slice(args.indexOf("--") + 1);
      const terminal: FakeTerminal = {
        name: flag("--name"),
        cwd: flag("--cwd"),
        argv,
        parent: flag("--parent"),
        labels,
        status: "idle",
        prompt: inertPrompt,
        ...(argv.includes("--session")
          ? { session: argv[argv.indexOf("--session") + 1] }
          : {}),
      };
      if (watcher) {
        watchers.set(id, terminal);
        maxWatchers = Math.max(maxWatchers, liveWatchers().length);
      } else sessions.set(id, terminal);
      return JSON.stringify({
        address: id,
        agent: "pi",
        cwd: terminal.cwd,
        name: terminal.name,
        state: "live",
        turn: 0,
      });
    }
    if (args[0] === "ls") {
      // Like herdr-core 0.1.21: rows carry no labels, and the `--label` filter matches nothing.
      assert.ok(!args.includes("--label"), "hc ls --label matches nothing");
      return JSON.stringify({
        hidden_finished: 0,
        terminals: [
          {
            address: orchestrator.terminalId,
            cwd: dir,
            name: "orchestrator",
            state: "live",
          },
          ...[...sessions.entries(), ...watchers.entries()]
            .filter(
              ([, terminal]) =>
                !terminal.removed && terminal.status !== "closed",
            )
            .map(([address, terminal]) => ({
              address,
              cwd: terminal.cwd,
              name: terminal.name,
              parent: terminal.parent,
              state: "live",
            })),
        ],
      });
    }
    const id = args.at(-1) ?? "";
    if (args[0] === "send") {
      const terminal = lookup(args[4]);
      terminal.prompt = args[5];
      return JSON.stringify({ started: true, status: "working", turn: 1 });
    }
    if (args[0] === "get" && id === orchestrator.terminalId)
      return JSON.stringify({
        address: id,
        argv: ["node", "launch.ts", "orchestrator"],
        cwd: dir,
        labels: { "herdr.space": "space-1", "herdr.tab": "tab-1" },
        name: "orchestrator",
        parent: null,
        state: "live",
        status: { app: "pi", state: "idle" },
        reported: true,
        turn: 3,
      });
    const terminal = lookup(id);
    if (args[0] === "kill") {
      terminal.status = "closed";
      // A --rm watcher is removed once killed.
      if (watchers.has(id)) watchers.delete(id);
      return "{}";
    }
    if (args[0] === "rm") {
      terminal.removed = true;
      return "";
    }
    if (args[0] === "wait")
      return JSON.stringify({ status: "idle", terminal: id, turn: 0 });
    assert.equal(args[0], "get", args.join(" "));
    const state =
      terminal.status === "running"
        ? "working"
        : terminal.status === "closed"
          ? "idle"
          : terminal.status;
    return JSON.stringify({
      address: id,
      argv: terminal.argv,
      cwd: terminal.cwd,
      labels: terminal.labels,
      name: terminal.name,
      parent: terminal.parent,
      state: terminal.status === "closed" ? "exited" : "live",
      status: { app: "pi", state },
      reported: true,
      turn: begun(id, terminal) ? 1 : 0,
    });
  };
  await bindOrchestrator(path, orchestrator.terminalId, transport);
  const read = async () => JSON.parse(await readFile(path, "utf8")) as Workflow;
  const step = (
    via: Transport = transport,
    probe?: Transport,
    now?: () => number,
  ) => tick(path, orchestrator, via, probe, now, worktree);
  const review = async (phase: "planning" | "implementation") => {
    await step();
    await dispatchFixtureReview(path, { phase, artifactPath }, transport);
    await step();
    await fixtureTransition(path, "triage", { phase, decisions: [] });
  };
  const accept = async (planResolution = "Settled.") => {
    await handoff(path, { briefPath: artifactPath, planResolution }, transport);
    await step();
  };
  const repairBrief = join(dir, "repair-brief.md");
  await writeFile(repairBrief, "Repair the triaged findings only.");
  const repair = async (
    phase: "implementation" | "hosted",
    head: string,
    verification = "Focused regression passes.",
  ) => {
    reportedHead = head;
    await dispatchRepair(path, { phase, briefPath: repairBrief }, transport);
    await step();
    assertStoppedOnce(
      { calls, sessions },
      (await read()).repairs[phase]?.session?.agentId ?? "",
    );
    await fixtureTransition(path, "repair", {
      phase,
      stage: "complete",
      head,
      verification,
    });
  };
  return {
    path,
    dir,
    table,
    routesPath,
    artifactPath,
    repairBrief,
    calls,
    watcherCalls,
    sessions,
    watchers: liveWatchers,
    maxWatchers: () => maxWatchers,
    reportHead: (head: string) => {
      reportedHead = head;
    },
    replyWith: (text: string) => {
      implementerReply = text;
    },
    replies,
    tree,
    transport,
    read,
    step,
    review,
    accept,
    repair,
  };
}

const hostedReceipt = {
  artifactUrl: "https://github.com/owner/repo/pull/1",
  head: heads.first,
  targetBase,
  reviewer: "genie" as const,
  ready: true as const,
  evidence: "Observed source.",
  policySourceFingerprint,
  probeCommand: [
    "finish-probe",
    "--ci-policy",
    "required",
    "--reviewer",
    "genie",
  ],
};
test("the verified handoff head may be published before local triage", async () => {
  const f = await fixture(undefined, false, true);
  await f.review("planning");
  await f.accept();
  const { probeCommand: _, ...receipt } = hostedReceipt;
  await fixtureTransition(f.path, "publication", receipt);
  const state = await f.read();
  assert.equal(state.publication?.head, heads.first);
  assert.equal(actionOf(nextStep(state)), "review");
  assert.deepEqual(state.hostedMonitor?.probeCommand.slice(-2), [
    "--bot-login",
    "genie[bot]",
  ]);
  assert.match(
    state.hostedMonitor?.probeCommand[1] ?? "",
    /finish\/scripts\/hosted-probe\.ts$/u,
  );
});

test("carried acceptance works only for the reviewed digest without questions or material change", async () => {
  const f = await fixture(undefined, false, true);
  const plan = await readFile(f.artifactPath);
  const statement = "Ship it, but do not merge.";
  const matching = createHash("sha256").update(plan).digest("hex");
  // Init records the planner tool's two independently attributed inputs.
  const initPath = join(f.dir, "carried.json");
  await initialize(initPath, {
    cwd: f.dir,
    planPath: f.artifactPath,
    routesPath: f.routesPath,
    carriedAcceptance: { statement, planSha: matching },
    standingOrders: [
      {
        id: "merge",
        constraint: "Do not merge",
        authorizationSource: statement,
      },
    ],
  });
  const carried = JSON.parse(await readFile(initPath, "utf8")) as Workflow;
  assert.equal(carried.standingOrders?.[0].authorizationSource, statement);
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step(
    withReviewOutcome(f.transport, "code-simplifier", {
      status: "finding",
      findings: [
        { id: "simplify", evidence: "Remove the duplicate mechanism." },
      ],
      evidence: "One question.",
    }),
  );
  const assign = { briefPath: f.repairBrief };
  const triage = (action: "question" | "fix") =>
    fixtureTransition(f.path, "triage", {
      phase: "planning",
      decisions: [
        {
          id: "simplify",
          action,
          reason: "Grounded in the accepted objective",
        },
      ],
    });
  await locked(f.path, (state) => {
    state.carriedAcceptance = carried.carriedAcceptance;
  });
  await triage("question");
  await assert.rejects(handoff(f.path, assign, f.transport), /User acceptance/);
  await triage("fix");
  await assert.rejects(
    handoff(f.path, { ...assign, materialChange: true }, f.transport),
    /User acceptance/,
  );
  await locked(f.path, (state) => {
    state.carriedAcceptance = { statement, planSha: "0".repeat(64) };
  });
  await assert.rejects(handoff(f.path, assign, f.transport), /User acceptance/);
  await locked(f.path, (state) => {
    state.carriedAcceptance = carried.carriedAcceptance;
  });
  await handoff(f.path, assign, f.transport);
  const state = await f.read();
  assert.ok(state.handoff);
  assert.equal(
    await readFile(state.handoff.planResolution.path, "utf8"),
    statement,
  );
});

async function exactFixtureDiff(
  f: Awaited<ReturnType<typeof fixture>>,
  contents = "visible to shell-less reviewers\n",
) {
  // A native hook exports the caller's Git directory and index. Use neither for the fixture.
  const env = gitRepositoryEnv(f.dir, "");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-C",
        f.dir,
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=fixture@example.test",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8", env },
    ).trim();
  git("init", "--quiet");
  git("commit", "--quiet", "--allow-empty", "-m", "Base");
  const base = git("rev-parse", "HEAD");
  await writeFile(join(f.dir, "change.txt"), contents);
  git("add", "change.txt");
  git("commit", "--quiet", "-m", "Change");
  return { targetBase: base, head: git("rev-parse", "HEAD") };
}

test("implementation review embeds diffs above 1 MiB and rejects diffs above 8 MiB", async () => {
  for (const size of [2, 9]) {
    const f = await fixture(undefined, false, true);
    const pair = await exactFixtureDiff(
      f,
      `${"x".repeat(size * 1024 * 1024)}\nend of diff fixture\n`,
    );
    await f.review("planning");
    f.reportHead(pair.head);
    await f.accept();
    const review = dispatchReview(
      f.path,
      { phase: "implementation", artifactPath: f.artifactPath, ...pair },
      f.transport,
      worktrees.get(f.path),
    );
    if (size === 9) {
      await assert.rejects(review, /Effective review diff exceeds 8 MiB/u);
      assert.equal((await f.read()).rounds.implementation, undefined);
    } else {
      await review;
      const artifact = (await f.read()).rounds.implementation?.artifact;
      assert.ok(artifact);
      assert.match(
        await readFile(artifact.path, "utf8"),
        /\+end of diff fixture/u,
      );
    }
  }
});

test("overlapped implementation triage waits for an ambiguous reviewer to settle", async () => {
  const f = await fixture(undefined, false, true);
  const pair = await exactFixtureDiff(f);
  const { probeCommand: _, ...receipt } = hostedReceipt;
  await f.review("planning");
  f.reportHead(pair.head);
  await f.accept();
  await fixtureTransition(f.path, "publication", { ...receipt, ...pair });
  await dispatchReview(
    f.path,
    { phase: "implementation", artifactPath: f.artifactPath, ...pair },
    f.transport,
    worktrees.get(f.path),
  );
  await f.step();
  const mark = (status: "ambiguous" | "complete") =>
    locked(f.path, (state) => {
      const review = Object.values(
        state.rounds.implementation?.reviews ?? {},
      )[0];
      if (!review) throw new Error("Missing implementation reviewer fixture");
      review.status = status;
      review.sentAt = new Date().toISOString();
    });
  const triage = () =>
    fixtureTransition(f.path, "triage", {
      phase: "implementation",
      decisions: [],
    });
  await mark("ambiguous");
  const pending = nextStep(await f.read());
  assert.equal(pending.result, "unchanged");
  assert.ok(!pending.triage?.some(({ phase }) => phase === "implementation"));
  await assert.rejects(triage(), /settled review round/u);
  await mark("complete");
  const settled = nextStep(await f.read());
  assert.equal(actionOf(settled), "triage");
  assert.ok(settled.triage?.some(({ phase }) => phase === "implementation"));
  await triage();
});

test("early publication and local review share the real diff; the first repair combines fixes and caps at three", async () => {
  const f = await fixture(undefined, false, true);
  const pair = await exactFixtureDiff(f);
  const { probeCommand: _, ...data } = hostedReceipt;
  let receipt = { ...data, ...pair };
  await f.review("planning");
  f.reportHead(pair.head);
  await f.accept();
  await dispatchReview(
    f.path,
    { phase: "implementation", artifactPath: f.artifactPath, ...pair },
    f.transport,
    worktrees.get(f.path),
  );
  const artifact = (await f.read()).rounds.implementation?.artifact;
  assert.ok(artifact);
  assert.match(
    await readFile(artifact.path, "utf8"),
    /\+visible to shell-less reviewers/u,
  );
  await assert.rejects(
    fixtureTransition(f.path, "publication", { ...receipt, targetBase }),
    /differs from the reviewed base/,
  );
  await fixtureTransition(f.path, "publication", receipt);
  const start = () =>
    dispatchRepair(
      f.path,
      { phase: "hosted", briefPath: f.repairBrief },
      f.transport,
    );
  await assert.rejects(start(), /waits for the current probe/);
  const hostedFinding = [
    { id: "review-feedback:1:0", evidence: "Prevent duplicate requests" },
  ];
  const probe = async () =>
    JSON.stringify({
      ...receipt,
      status: "completed",
      findings: hostedFinding,
    });
  const reviews = withReviewOutcome(f.transport, "diff-review", regression);
  const inspected = await f.step(reviews, probe);
  assert.ok(
    inspected.triage?.some(({ decisions }) =>
      decisions.some(({ id }) => id === fixRegression.decisions[0].id),
    ),
  );
  await assert.rejects(start(), /requires recorded implementation triage/);
  await fixtureTransition(f.path, "triage", {
    ...fixRegression,
    decisions: [
      {
        ...fixRegression.decisions[0],
        id: fixRegression.decisions[0].id.replace(/^.*:/u, ""),
      },
    ],
  });
  const triageHosted = () =>
    fixtureTransition(f.path, "triage", {
      phase: "hosted",
      decisions: [
        {
          id: hostedFinding[0].id,
          action: "fix",
          reason: "Prevent duplicate requests",
        },
      ],
    });
  for (const head of [heads.second, heads.repaired, heads.other]) {
    await triageHosted();
    assert.equal(actionOf(nextStep(await f.read())), "repair");
    await start();
    if (head === heads.second) {
      const brief = (await f.read()).repairs.hosted?.session?.brief;
      assert.ok(brief);
      const text = await readFile(brief.path, "utf8");
      assert.match(text, /Prevent duplicate requests/);
      assert.ok(text.includes(fixRegression.decisions[0].id));
    }
    f.reportHead(head);
    await f.step();
    await fixtureTransition(f.path, "repair", {
      phase: "hosted",
      stage: "complete",
      head,
      verification: "Native hooks passed",
    });
    receipt = { ...receipt, head };
    await fixtureTransition(f.path, "publication", receipt);
    await f.step(f.transport, probe);
  }
  await triageHosted();
  const capped = nextStep(await f.read());
  assert.equal(capped.result, "awaiting-user");
  await assert.rejects(start(), /awaiting-user.*three repair rounds/);
  await assert.rejects(
    fixtureTransition(f.path, "finish", receipt),
    /hosted:awaiting-user/,
  );
  await fixtureTransition(f.path, "waiver", {
    phase: "hosted",
    target: receipt.head,
    requestedAction: "finish",
    failedGates: ["hosted:awaiting-user"],
    reason: "User accepted the remaining review finding",
  });
  await fixtureTransition(f.path, "finish", receipt);
  assert.equal((await f.read()).repairRounds, 3);
});

test("GitLab posts once, probes only after change or five minutes, and shares the 429 cooldown", async () => {
  const f = await fixture(
    { ci: "none", reviewer: "required", provider: "gitlab" },
    false,
    true,
  );
  await f.review("planning");
  await f.accept();
  const { probeCommand: _, ...data } = hostedReceipt;
  const receipt = {
    ...data,
    artifactUrl: "https://git.fullscript.io/owner/repo/-/merge_requests/1",
    reviewer: "nitro" as const,
  };
  await fixtureTransition(f.path, "publication", receipt);
  let now = Date.now();
  let posts = 0;
  let reads = 0;
  let requestArgv: string[] = [];
  const light = {
    head: receipt.head,
    pipelineStatus: null,
    noteCount: 1,
    updatedAt: "unchanged",
  };
  const probe: Transport = async (argv) => {
    if (argv.includes("--request-nitro")) {
      requestArgv = argv;
      posts++;
      return JSON.stringify({ posted: true });
    }
    reads++;
    return JSON.stringify({
      ...receipt,
      artifactRead: true,
      status: "waiting",
      findings: [],
      lightweight: light,
    });
  };
  const run = () => f.step(f.transport, probe, () => now);
  await run();
  assert.equal(requestArgv.includes("--target-base"), false);
  assert.equal((await f.read()).publication?.targetBase, receipt.targetBase);
  now += 299_999;
  await run();
  assert.deepEqual([posts, reads], [1, 1]);
  assert.equal(
    await lightweightHosted(
      f.path,
      () => now,
      async () => JSON.stringify({ lightweight: { ...light, noteCount: 2 } }),
    ),
    true,
  );
  await run();
  assert.deepEqual([posts, reads], [1, 2]);
  now += 60_000;
  await lightweightHosted(
    f.path,
    () => now,
    async () =>
      JSON.stringify({
        error: "HTTP 429",
        transient: { kind: "rate-limited" },
      }),
  );
  const fail = async () => {
    assert.fail("must not read during a cooldown");
  };
  assert.equal(await lightweightHosted(f.path, () => now, fail), false);
  assert.equal((await f.read()).providerCooldown?.host, "git.fullscript.io");
  await f.step(f.transport, fail, () => now);
  assert.deepEqual([posts, reads], [1, 2]);
});

const probeReturning =
  (status: string, findings: { id: string; evidence: string }[] = []) =>
  async () =>
    JSON.stringify({ ...hostedReceipt, status, findings });

function withReviewOutcome(
  transport: Transport,
  lens: string,
  outcome: {
    status: string;
    evidence: string;
    findings?: { id: string; evidence: string }[];
  },
): Transport {
  return async (args, timeout, env) => {
    const output = await transport(args, timeout, env);
    if (args[0] !== sessionCommand) return output;
    return editReply(output, (text) => {
      const report = JSON.parse(
        text.replace("AX_REVIEW_BEGIN", "").replace("AX_REVIEW_END", ""),
      );
      if (report.outcomes[lens]) report.outcomes[lens] = outcome;
      return `AX_REVIEW_BEGIN${JSON.stringify(report)}AX_REVIEW_END`;
    });
  };
}

test("light-v1 dry run: one local round per phase, one repair, no hosted gate and explicit missing evidence", async () => {
  const f = await fixture(
    { ci: "not-required", reviewer: "not-required" },
    true,
  );
  const env = {
    AX_PI_CONTRACT: '{"role":"orchestrator"}',
    HC_TERMINAL_ID: "t0",
  };
  const inputPath = join(f.dir, "action.json");
  const run = async (action: string, input?: object) => {
    if (input) await writeFile(inputPath, JSON.stringify(input));
    return JSON.parse(
      await captureStdout(() =>
        main(
          [f.path, action, ...(input ? [inputPath] : [])],
          env,
          f.transport,
          worktrees.get(f.path),
        ),
      ),
    );
  };
  const review = (phase: "planning" | "implementation") =>
    run("review", { phase, artifactPath: f.artifactPath });
  await review("planning");
  assert.equal(actionOf(await run("tick")), "triage");
  await run("triage", { phase: "planning", decisions: [] });
  const original = await readFile(f.artifactPath, "utf8");
  const handoff = () =>
    run("handoff", {
      briefPath: f.artifactPath,
      planResolution: "User accepted the plan.",
    });
  await writeFile(f.artifactPath, `${original}\nUnreviewed change`);
  await assert.rejects(handoff(), /unchanged plan/);
  await writeFile(f.artifactPath, original);
  await handoff();
  await run("tick");
  await review("implementation");
  const rejected = (await f.read()).rounds.implementation?.reviews[
    "review-simplification"
  ];
  assert.ok(rejected?.agentId);
  f.replies.set(rejected.agentId, "No review envelope.");
  const correctness = (await f.read()).rounds.implementation;
  const lens = "diff-review";
  const role = "review-correctness";
  const agentId = correctness?.reviews[role].agentId;
  assert.ok(correctness && agentId);
  f.replies.set(
    agentId,
    `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: correctness.fingerprint, outcomes: Object.fromEntries(correctness.lensAssignments[role].lensIds.map((id) => [id, id === lens ? regression : { status: "passed", evidence: "Inspected", findings: [] }])) })}AX_REVIEW_END`,
  );
  const retry = await run("tick");
  assert.equal(actionOf(retry), "retry-launch");
  await run("retry-launch", {
    worker: "implementation:review-simplification",
    agentId: rejected.agentId,
  });
  const retried = (await f.read()).rounds.implementation?.reviews[
    "review-simplification"
  ];
  assert.ok(retried?.agentId);
  f.replies.set(retried.agentId, "Still no review envelope.");
  const triage = await run("tick");
  assert.equal(actionOf(triage), "triage");
  assert.match(triage.notes.join(" "), /code-simplifier/);
  await run("triage", fixRegression);
  await run("repair", {
    phase: "implementation",
    stage: "start",
    briefPath: f.repairBrief,
  });
  f.reportHead(heads.repaired);
  await run("tick");
  assert.equal(
    actionOf(
      await run("repair", {
        phase: "implementation",
        stage: "complete",
        head: heads.repaired,
        verification: "Regression passes",
      }),
    ),
    "publication",
  );
  await assert.rejects(review("implementation"), /allows one round/);
  const receipt = {
    ...hostedReceipt,
    head: heads.repaired,
    reviewer: undefined,
    probeCommand: undefined,
  };
  await assert.rejects(
    run("publication", { ...receipt, targetBase: undefined }),
    /exact target-base SHA/,
  );
  await assert.rejects(
    run("publication", { ...receipt, head: heads.first }),
    /reviewed or verified repair head/,
  );
  f.tree.head = heads.other;
  await assert.rejects(run("publication", receipt), /workflow worktree head/);
  delete f.tree.head;
  assert.equal(actionOf(await run("publication", receipt)), "finish");
  assert.equal((await run("finish", receipt)).result, "finished");
  const status = await run("status");
  assert.deepEqual(status.waivers, []);
  assert.equal(status.batchId, "initial");
  assert.equal(status.hostedMonitor, undefined);
  assert.match(status.notes.join(" "), /code-simplifier/);
});

test("GREEN pi-workflow: deliberate focused handoff reaches Ready once without review loops", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    {
      briefPath: f.artifactPath,
      planResolution: "All reviewer outcomes inspected; no findings.",
    },
    f.transport,
  );
  await f.review("implementation");
  const reviewed = await f.read();
  for (const phase of ["planning", "implementation"] as const) {
    const round = reviewed.rounds[phase];
    assert.ok(round);
    const assigned = Object.values(round.lensAssignments).flatMap(
      (group) => group.lensIds,
    );
    assert.deepEqual(
      [...assigned].sort(),
      reviewed.lenses[phase].map((lens) => lens.id).sort(),
    );
    assert.ok(
      round.lensAssignments["review-simplification"].lensIds.includes(
        "code-simplifier",
      ),
    );
  }
  await writeFile(f.artifactPath, "Original edited after review and handoff.");
  const receipt = {
    ...hostedReceipt,
    evidence: "Finish inspected provider head and Ready state.",
  };
  await fixtureTransition(f.path, "publication", receipt);
  const probed = await f.step(f.transport, probeReturning("completed"));
  assert.deepEqual(probed.recorded, ["hosted: completed"]);
  assert.equal(probed.result, "changed");
  assert.equal(probed.result === "changed" && probed.next.action, "finish");
  const finished = await transition(f.path, "finish", receipt);
  assert.equal(
    finished.finished,
    "Finish inspected provider head and Ready state.",
  );
  assert.deepEqual(
    finished.rounds.planning?.artifact,
    reviewed.rounds.planning?.artifact,
  );
  assert.deepEqual(
    finished.rounds.implementation?.artifact,
    reviewed.rounds.implementation?.artifact,
  );
  assert.deepEqual(finished.handoff?.brief, reviewed.handoff?.brief);
  assert.equal((await f.read()).finished, receipt.evidence);
  assert.equal(f.calls.filter((args) => args[0] === "run").length, 11);
  assert.equal(new Set(f.sessions.keys()).size, 11);
  assert.ok(
    f.calls
      .filter((args) => args[0] === "run")
      .every((args) => !args.includes("--output-schema")),
  );
  assert.equal((await f.step()).result, "finished");
  assert.equal(f.watchers().length, 0);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    /already finished/,
  );
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "No rerun." },
      f.transport,
    ),
    /already finished/,
  );
});

test("GREEN pi-workflow: no hosted gates publishes without a fabricated reviewer", async () => {
  const f = await fixture({ ci: "not-required", reviewer: "not-required" });
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  await f.review("implementation");
  const publication = {
    artifactUrl: "https://github.com/owner/repo/pull/2",
    head: heads.first,
    ready: true as const,
    evidence: "Observed open Ready PR at exact head.",
    policySourceFingerprint,
  };
  await assert.rejects(
    fixtureTransition(f.path, "publication", publication),
    /exact target-base SHA/,
  );
  const published = await transition(
    f.path,
    "publication",
    {
      ...publication,
      targetBase,
    },
    undefined,
    worktrees.get(f.path),
  );
  assert.equal(published.publication?.reviewer, undefined);
  assert.equal(published.hosted?.status, "completed");
  delete published.hosted;
  assert.deepEqual(workflowNotes(published), []);
});

test("RED pi-workflow: unknown policy blocks handoff", async () => {
  const f = await fixture({ ci: "unknown", reviewer: "not-required" });
  await f.review("planning");
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Settled." },
      f.transport,
    ),
    /Resolved delivery policy/,
  );
  await assert.rejects(
    dispatchReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    /already dispatched/,
  );
});

test("GREEN pi-workflow: authorized continuation preserves prior evidence", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  await f.review("implementation");
  const continuation = {
    batchId: "follow-up-1",
    authorizationSource: "User requested one follow-up implementation batch.",
    purpose: "Repair the current task only.",
    allowedPhases: ["implementation" as const],
    expectedHead: heads.first,
  };
  await fixtureTransition(f.path, "continuation", continuation);
  await fixtureTransition(f.path, "continuation", continuation);
  const state = await f.read();
  assert.equal(state.history?.length, 1);
  assert.equal(state.history?.[0].rounds.implementation?.head, heads.first);
  assert.equal(state.history?.[0].authorization, undefined);
  assert.equal(state.rounds.implementation, undefined);
  await assert.rejects(
    fixtureTransition(f.path, "continuation", {
      ...continuation,
      allowedPhases: ["hosted"],
    }),
    /explicit bounded authorization/,
  );
  await assert.rejects(
    fixtureTransition(f.path, "continuation", {
      batchId: "follow-up-2",
      authorizationSource: "User",
      purpose: "Retry",
      allowedPhases: ["implementation"],
      expectedHead: "stale",
    }),
    /Bookkeeping mismatch/,
  );
});

test("GREEN pi-workflow: dispatch binds the caller's live terminal, and workers start as its hidden children with no herdr labels", async () => {
  const f = await fixture();
  const bound = await f.read();
  assert.deepEqual(bound.orchestrator, { id: orchestrator.terminalId });
  await assert.rejects(
    bindOrchestrator(f.path, undefined, f.transport),
    /HC_TERMINAL_ID/,
  );
  await assert.rejects(
    bindOrchestrator(f.path, "t404", f.transport),
    /not_found|Command failed/,
  );
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const state = await f.read();
  const launches = f.calls.filter((args) => args[0] === "run");
  assert.equal(launches.length, 5);
  for (const args of launches) {
    assert.equal(args[args.indexOf("--parent") + 1], orchestrator.terminalId);
    assert.equal(args[args.indexOf("--cwd") + 1], state.cwd);
    assert.ok(args.includes(`ax.workflow=${state.workflowId}`), "ax.workflow");
    assert.ok(
      args.some((arg) => /^ax\.role=review-[a-z]+$/.test(arg)),
      "ax.role",
    );
    assert.deepEqual(herdrLabels(args), []);
    const argv = args.slice(args.indexOf("--") + 1);
    assert.deepEqual(argv.slice(0, 2), ["node", join(f.dir, "launch.ts")]);
    assert.match(
      argv.at(-1) ?? "",
      /\/sessions\/ax-review-[a-z-]+-[0-9a-f]{4}\d+\.jsonl$/,
    );
  }
  // Each reviewer is sent its assignment only once it is an idle child of the orchestrator.
  for (const review of Object.values(state.rounds.planning?.reviews ?? {})) {
    assert.equal(review.status, "running");
    assert.equal(review.startupTurn, 0);
    assert.equal(review.hcVersion, "hc 0.1.21");
  }
  assert.match(
    read("rules/session-startup.md"),
    /space automatically for the `planner` role only/,
  );
  assert.match(
    read("skills/herdr-orchestration/references/workflow.md"),
    /new-space creation/,
  );
});

test("RED pi-workflow: a worker that is not the orchestrator's idle child is never sent its assignment", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    async (args, timeout, env) => {
      const output = await f.transport(args, timeout, env);
      if (args[0] !== "get" || args.at(-1) === orchestrator.terminalId)
        return output;
      return JSON.stringify({ ...JSON.parse(output), parent: "t99" });
    },
  );
  assert.equal(f.calls.filter((args) => args[0] === "send").length, 0);
  assert.deepEqual(
    Object.values((await f.read()).rounds.planning?.reviews ?? {}).map(
      (review) => review.status,
    ),
    ["degraded", "degraded", "degraded", "degraded", "degraded"],
  );
});

test("RED pi-workflow: a Paseo-era state stays readable through status but every other action refuses it", async () => {
  const f = await fixture();
  const legacy = await f.read();
  delete legacy.transport;
  await writeFile(f.path, JSON.stringify(legacy));
  const status = await captureStdout(() => main([f.path, "status"], {}));
  assert.equal(JSON.parse(status).workflowId, legacy.workflowId);
  const refusal = /written by the Paseo runner/;
  await assert.rejects(f.step(), refusal);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    refusal,
  );
  await assert.rejects(
    cleanup(
      f.path,
      { authorizationSource: "User: clean up.", head: heads.first },
      { terminalId: orchestrator.terminalId },
      f.transport,
    ),
    refusal,
  );
  const tickInput = join(f.dir, "empty.json");
  await writeFile(tickInput, "{}");
  await assert.rejects(
    main(
      [f.path, "order", tickInput],
      {
        AX_PI_CONTRACT: JSON.stringify({ role: "orchestrator" }),
        HC_TERMINAL_ID: "t0",
      },
      f.transport,
    ),
    refusal,
  );
  assert.equal(f.calls.filter((args) => args[0] === "run").length, 0);
});

test("legacy mixed-model workflow state remains inspectable but cannot continue", async () => {
  const f = await fixture();
  const legacy = await f.read();
  delete legacy.reviewMode;
  await writeFile(f.path, JSON.stringify(legacy));
  assert.equal(
    (JSON.parse(await readFile(f.path, "utf8")) as Workflow).version,
    1,
  );
  await assert.rejects(
    fixtureTransition(f.path, "policy", {
      deliveryPolicy: legacy.deliveryPolicy,
    }),
    /Legacy workflow state is read-only/,
  );
});

test("GREEN pi-workflow: init reads the installed route table of the selected profile and launches beside it", async () => {
  const home = await mkdtemp(join(tmpdir(), "herdr-home-"));
  const installed = join(home, ".agents/hooks/pi");
  await mkdir(installed, { recursive: true });
  await writeFile(
    join(installed, "routes.json"),
    JSON.stringify(fakeRouteTable()),
  );
  const previousHome = process.env.HOME;
  process.env.HOME = home;
  try {
    const path = join(home, "state.json");
    await initialize(path, { cwd: home, planPath: await fixturePlan(home) });
    const state = JSON.parse(await readFile(path, "utf8"));
    assert.equal(state.launcher, join(installed, "launch.ts"));
    assert.equal(state.routes["review-quality"].model, "model-review-quality");
    for (const profile of ["personal", "work"]) {
      await writeFile(
        join(installed, "routes.json"),
        JSON.stringify(resolvePiRoutes(profile)),
      );
      const tracked = join(home, `${profile}.json`);
      await initialize(tracked, {
        cwd: home,
        planPath: await fixturePlan(home),
      });
      const { routes } = JSON.parse(await readFile(tracked, "utf8"));
      const shipped = resolvePiRoutes(profile);
      for (const role of [
        "implementer",
        "review-correctness",
        "review-architecture",
        "consult-primary",
      ])
        assert.equal(
          routes[role].model,
          parseRoute(shipped[role].routes[0]).model,
          `${profile}/${role}`,
        );
    }
  } finally {
    process.env.HOME = previousHome;
  }
  assert.match(
    read("skills/herdr-orchestration/references/workflow.md").replace(
      /\s+/g,
      " ",
    ),
    /`hooks\/pi\/routes\/<profile>\.json` into `~\/\.agents\/hooks\/pi\/routes\.json`/,
  );
});

test("GREEN pi-workflow: init records the five-reviewer roster and assigns both canonical catalogs to it", async () => {
  const f = await fixture();
  const state = await f.read();
  assert.equal(state.reviewMode, "focused-v3");
  assert.deepEqual(state.routes["review-quality"], {
    provider: "openai-codex",
    model: "model-review-quality",
    thinking: "low",
  });
  assert.equal(state.transport, "herdr-core");
  assert.match(state.workflowId ?? "", /^[0-9a-f]{8}$/);
  assert.equal(state.launcher, join(f.dir, "launch.ts"));
  const ids = (phase: "planning" | "implementation") =>
    Object.fromEntries(
      Object.entries(assignReviewLenses(phase, state.lenses[phase])).map(
        ([role, lenses]) => [role, lenses.map((lens) => lens.id)],
      ),
    );
  assert.deepEqual(ids("planning"), {
    "review-correctness": ["implementation-readiness"],
    "review-quality": ["edge-cases-and-risk"],
    "review-architecture": ["refactoring-opportunities"],
    "review-simplification": ["code-simplifier"],
    "review-contract": ["delivery-shape"],
  });
  assert.deepEqual(ids("implementation"), {
    "review-correctness": ["diff-review"],
    "review-quality": ["deslop"],
    "review-architecture": ["code-quality-review"],
    "review-simplification": ["code-simplifier"],
    "review-contract": ["scrutinize"],
  });
  // The normative contract points to the route table and states the runner's lens assignments.
  const contract = read(
    "skills/herdr-orchestration/references/workflow.md",
  ).replace(/\s+/g, " ");
  assert.match(
    contract,
    /\[`roles\.json`\]\(\.\.\/\.\.\/\.\.\/hooks\/pi\/routes\/roles\.json\)/,
  );
  assert.match(
    contract,
    /five reviewers' distinct lens assignments, including `code-simplifier`/,
  );
  const { "review-quality": _, ...missing } = f.table;
  assert.throws(
    () => routesFromTable(missing),
    /Route table lacks the single review-quality route/,
  );
  assert.throws(
    () =>
      routesFromTable({
        ...f.table,
        "review-quality": { label: "x", routes: ["openai-codex/model"] },
      }),
    /Invalid review-quality route/,
  );
});

async function assertLegacyRosterRefused(
  reviewMode: "sol-focused-v1" | "focused-v2",
) {
  const f = await fixture();
  const legacy = await f.read();
  legacy.reviewMode = reviewMode;
  await writeFile(f.path, JSON.stringify(legacy));
  const status = await captureStdout(() => main([f.path, "status"], {}));
  assert.equal(JSON.parse(status).reviewMode, reviewMode);
  const roster = /current five-reviewer roster \(focused-v3\)/;
  await assert.rejects(f.step(), roster);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    roster,
  );
  assert.equal(runs(f), 0);
}

test("RED pi-workflow: a three-Sol roster state stays readable through status but tick and dispatch refuse it", () =>
  assertLegacyRosterRefused("sol-focused-v1"));

test("RED pi-workflow: a four-reviewer roster state stays readable through status but tick and dispatch refuse it", () =>
  assertLegacyRosterRefused("focused-v2"));

async function captureStdout(run: () => Promise<void>) {
  const write = process.stdout.write;
  let output = "";
  process.stdout.write = ((chunk: string) => {
    output += chunk;
    return true;
  }) as typeof process.stdout.write;
  try {
    await run();
  } finally {
    process.stdout.write = write;
  }
  return output;
}

test("GREEN pi-workflow: pre-orchestration state stays readable while tick is the only orchestrated advancement path", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const legacy = await f.read();
  delete legacy.orchestration;
  await writeFile(f.path, JSON.stringify(legacy));
  const status = await captureStdout(() =>
    main([f.path, "status"], { AX_PI_CONTRACT: '{"role":"implementer"}' }),
  );
  assert.equal(
    JSON.parse(status).rounds.planning.fingerprint,
    legacy.rounds.planning?.fingerprint,
  );
  await assert.rejects(f.step(), /predates light-v1/);
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Settled." },
      f.transport,
    ),
    /predates light-v1/,
  );
});

test("RED pi-workflow: an untriaged round cannot be replaced by another review of the phase", async () => {
  const f = await fixture();
  const originalArtifact = await readFile(f.artifactPath, "utf8");
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const reserved = (await f.read()).rounds.planning?.artifact;
  assert.ok(reserved);
  await writeFile(
    f.artifactPath,
    "A different artifact cannot replace the reserved review.",
  );
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    /already dispatched for this phase/,
  );
  assert.deepEqual((await f.read()).rounds.planning?.artifact, reserved);
  assert.equal(await readFile(reserved.path, "utf8"), originalArtifact);
  assert.equal(f.calls.filter((args) => args[0] === "run").length, 5);
});

test("parallel phase callers reserve each reviewer only once", async () => {
  const f = await fixture();
  const results = await Promise.allSettled(
    [1, 2].map(() =>
      dispatchFixtureReview(
        f.path,
        { phase: "planning", artifactPath: f.artifactPath },
        f.transport,
      ),
    ),
  );
  assert.equal(results.filter((item) => item.status === "rejected").length, 1);
  assert.equal(f.calls.filter((args) => args[0] === "run").length, 5);
  assert.ok(
    Object.values((await f.read()).rounds.planning?.reviews ?? {}).every(
      (review) => review.status === "running",
    ),
  );
});

test("scoped waivers preserve failed evidence, bind the current target, and do not widen authority", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step(
    withReviewOutcome(f.transport, "edge-cases-and-risk", {
      status: "blocked",
      evidence: "A material risk remains unresolved.",
      findings: [],
    }),
  );
  const state = await f.read();
  const target = state.rounds.planning?.fingerprint;
  assert.ok(target);
  const blocked = ["review-quality:edge-cases-and-risk:blocked"];
  await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: blocked.map((id) => ({
      id,
      action: "question",
      reason: "Only the user may accept this risk.",
    })),
  });
  await assert.rejects(
    fixtureTransition(f.path, "waiver", {
      phase: "planning",
      target: "stale-target",
      requestedAction: "handoff",
      failedGates: blocked,
      reason: "Proceed despite the recorded blockers.",
    }),
    /target differs/,
  );
  await fixtureTransition(f.path, "waiver", {
    phase: "planning",
    target,
    requestedAction: "handoff",
    failedGates: blocked,
    reason: "Proceed despite the recorded blockers.",
  });
  await assert.rejects(
    fixtureTransition(f.path, "publication", {
      artifactUrl: "https://github.com/owner/repo/pull/1",
      head: target,
      reviewer: "genie",
      ready: true,
      evidence: "A handoff waiver cannot authorize publication.",
    }),
    /implementation review|publication|Review has not run/i,
  );
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Blocked evidence waived." },
    f.transport,
  );
  const waived = await f.read();
  assert.deepEqual(waived.waivers?.[0]?.failedGates, blocked);
  assert.equal(
    waived.rounds.planning?.reviews["review-quality"].outcomes?.[
      "edge-cases-and-risk"
    ].status,
    "blocked",
  );
});

test("uncertain implementer launch remains a hard blocker without retry", async () => {
  const f = await fixture();
  await f.review("planning");
  let attempts = 0;
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Planning is settled." },
      async (args, timeout, env) => {
        if (args[0] === "run") {
          attempts++;
          throw new Error("lost implementer launch response");
        }
        return f.transport(args, timeout, env);
      },
    ),
    /lost implementer launch response/,
  );
  assert.equal(attempts, 1);
  assert.equal((await f.read()).handoff?.status, "failed");
});

// Fails every send; `deliver` first lets the fake session receive the assignment, as a late herdr-core write would.
const failingSend =
  (f: { transport: Transport }, deliver: boolean): Transport =>
  async (args, timeout, env) => {
    if (args[0] !== "send") return f.transport(args, timeout, env);
    if (deliver) await f.transport(args, timeout, env);
    throw new Error("Command failed: hc send timed out");
  };
const sends = (f: { calls: string[][] }, agentId?: string) =>
  f.calls.filter((args) => args[0] === "send" && args[4] === agentId).length;
const later = (ms: number) => () => Date.now() + ms;
const gateOf = (step: { result: string; gate?: string }) =>
  step.result === "awaiting-user" ? (step.gate ?? "") : "";
const actionOf = (step: { result: string; next?: { action: string } }) =>
  step.result === "changed" ? step.next?.action : step.result;
const statuses = (state: Workflow) =>
  Object.values(state.rounds.planning?.reviews ?? {}).map(
    (review) => review.status,
  );

test("GREEN pi-workflow: a zero send exit releases the worker whatever herdr-core returns", async () => {
  for (const body of [undefined, '{"status":"sent"}', "unrecognized body"]) {
    const f = await fixture();
    await dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      async (args, timeout, env) => {
        const output = await f.transport(args, timeout, env);
        return args[0] === "send" && body ? body : output;
      },
    );
    const reviews = Object.values(
      (await f.read()).rounds.planning?.reviews ?? {},
    );
    assert.deepEqual(
      reviews.map((review) => review.status),
      ["running", "running", "running", "running", "running"],
    );
    // `status` shows what herdr-core returned and which hc version took the dispatch.
    for (const review of reviews) {
      assert.match(review.sendOutput ?? "", /started|sent|unrecognized/);
      assert.equal(review.hcVersion, "hc 0.1.21");
    }
    assert.equal(actionOf(await f.step()), "triage");
  }
});

test("RED pi-workflow: an ambiguous send is decided only by delivery evidence and never re-sent", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    failingSend(f, true),
  );
  const ambiguous = await f.read();
  const agentId = ambiguous.handoff?.agentId;
  assert.equal(ambiguous.handoff?.status, "ambiguous");
  assert.deepEqual(nextStep(ambiguous), {
    result: "unchanged",
    inFlight: ["handoff"],
  });
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Do not resend." },
      f.transport,
    ),
  );
  // Evidence of receipt returns the worker to monitoring, and its report then completes it.
  await f.step();
  assert.equal((await f.read()).handoff?.status, "running");
  assert.equal(actionOf(await f.step()), "review");
  assert.equal((await f.read()).handoff?.report?.head, heads.first);
  assert.equal(sends(f, agentId), 1);

  const g = await fixture();
  await g.review("planning");
  await handoff(
    g.path,
    { briefPath: g.artifactPath, planResolution: "Settled." },
    failingSend(g, false),
  );
  const lost = (await g.read()).handoff?.agentId;
  const session = g.sessions.get(lost ?? "");
  assert.ok(lost && session);
  // Inside the queue window nothing is decided.
  await g.step(g.transport, undefined, later(59_000));
  assert.equal((await g.read()).handoff?.status, "ambiguous");
  // An unknown lifecycle status never decides; past the timeout the gate names its recoveries.
  session.status = "paused";
  const unknown = await g.step(g.transport, undefined, later(601_000));
  assert.equal((await g.read()).handoff?.status, "ambiguous");
  assert.match(gateOf(unknown), /`tick`.*`retry-launch`/);
  assert.equal(workerStops(g, lost), 0);
  // A closed session counts as quiet: past the window it is undelivered and stopped.
  session.status = "closed";
  const undelivered = await g.step(g.transport, undefined, later(61_000));
  assert.equal((await g.read()).handoff?.status, "undelivered");
  assert.equal(actionOf(undelivered), "retry-launch");
  assert.ok(g.calls.some((args) => args[0] === "kill" && args.at(-1) === lost));
  await retryLaunch(
    g.path,
    { worker: "handoff", agentId: lost },
    g.transport,
    worktrees.get(g.path),
  );
  const relaunched = await g.read();
  assert.equal(relaunched.handoff?.status, "running");
  assert.notEqual(relaunched.handoff?.agentId, lost);
  assert.equal(relaunched.handoff?.attempts?.[0].agentId, lost);
  // The only send to the lost session failed before reaching herdr-core; nothing was re-sent.
  assert.equal(sends(g, lost), 0);
});

test("RED pi-workflow: a released reviewer that never began is retried once, then reports the missing evidence", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  // Each session stays at its startup reply with no received assignment.
  const neverBegan = () => {
    for (const [id, session] of f.sessions) {
      session.prompt = "Start inertly.";
      f.replies.set(id, startupReply);
    }
  };
  neverBegan();
  const first = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(statuses(await f.read()), [
    "undelivered",
    "undelivered",
    "undelivered",
    "undelivered",
    "undelivered",
  ]);
  assert.equal(actionOf(first), "retry-launch");
  for (const role of [
    "review-correctness",
    "review-quality",
    "review-architecture",
    "review-simplification",
    "review-contract",
  ]) {
    const agentId = (await f.read()).rounds.planning?.reviews[role].agentId;
    await retryLaunch(
      f.path,
      { worker: `planning:${role}`, agentId: agentId ?? "" },
      f.transport,
    );
  }
  assert.deepEqual(statuses(await f.read()), [
    "running",
    "running",
    "running",
    "running",
    "running",
  ]);
  neverBegan();
  const second = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(statuses(await f.read()), [
    "degraded",
    "degraded",
    "degraded",
    "degraded",
    "degraded",
  ]);
  // The undelivered retry spent the automatic retry, so the degraded reviewers stop for the user.
  assert.equal(actionOf(second), "triage");
  assert.ok(second.notes.some((note) => note.includes("review-")));
  assert.equal(runs(f), 10);
});

test("RED pi-workflow: an ended reviewer that received its assignment but wrote no reply degrades, while an undelivered one keeps its retry", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const [received, ...others] = [...f.sessions.entries()];
  // Every terminal ends at its startup turn; only the first received its assignment.
  for (const [id, session] of f.sessions) {
    f.replies.set(id, startupReply);
    session.status = "closed";
  }
  for (const [, session] of others) session.prompt = "Start inertly.";
  const first = await f.step();
  const reviewOf = (state: Workflow, agentId: string) =>
    Object.values(state.rounds.planning?.reviews ?? {}).find(
      (review) => review.agentId === agentId,
    );
  assert.equal(reviewOf(await f.read(), received[0])?.status, "degraded");
  assert.equal(first.recorded.length, 1);
  assert.match(first.recorded[0], /degraded \(reduced independence\)/);
  const second = await f.step(f.transport, undefined, later(601_000));
  const settled = await f.read();
  assert.equal(reviewOf(settled, received[0])?.status, "degraded");
  for (const [id] of others)
    assert.equal(reviewOf(settled, id)?.status, "undelivered");
  assert.equal(actionOf(second), "retry-launch");
  // A settled worker is not re-recorded on later ticks.
  const third = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(third.recorded, []);
});

test("RED pi-workflow: an ended implementer that received its assignment but wrote no reply fails at the adopt gate", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  const agentId = (await f.read()).handoff?.agentId ?? "";
  const session = f.sessions.get(agentId);
  assert.ok(session);
  f.replies.set(agentId, startupReply);
  session.status = "closed";
  const ended = await f.step();
  assert.deepEqual(ended.recorded, ["handoff: failed"]);
  const state = await f.read();
  assert.equal(state.handoff?.status, "failed");
  assert.match(state.handoff?.error ?? "", /received its assignment/);
  assert.equal(ended.result, "awaiting-user");
  assert.match(
    ended.result === "awaiting-user" ? ended.gate : "",
    /handoff failed;.*`tick`.*`adopt`/,
  );
  const again = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(again.recorded, []);
  assert.equal((await f.read()).handoff?.status, "failed");
});

async function proveAbsentDelivery(
  mode: "undelivered" | "implementer" | "reviewer" | "errored",
) {
  const f = await fixture();
  const delivered = mode === "implementer" || mode === "reviewer";
  const via = failingSend(f, delivered);
  if (mode === "reviewer") {
    await dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      via,
    );
    for (const terminal of f.sessions.values()) terminal.removed = true;
    const step = await f.step(f.transport, undefined, later(61_000));
    assert.deepEqual(statuses(await f.read()), Array(5).fill("degraded"));
    assert.equal(actionOf(step), "retry-launch");
    return;
  }
  await f.review("planning");
  await startFixtureHandoff(f, via);
  const agentId = (await f.read()).handoff?.agentId ?? "";
  const terminal = f.sessions.get(agentId);
  assert.ok(terminal);
  if (mode === "errored") terminal.status = "error";
  else terminal.removed = true;
  const step = await f.step(
    f.transport,
    undefined,
    later(mode === "errored" ? 601_000 : 61_000),
  );
  const slot = (await f.read()).handoff;
  if (mode === "errored") {
    assert.equal(slot?.status, "ambiguous");
    assert.match(
      gateOf(step),
      /errored or unknown terminal.*`tick`.*`retry-launch`/,
    );
  } else if (delivered) {
    assert.equal(slot?.status, "failed");
    assert.deepEqual(step.recorded, ["handoff: failed"]);
  } else {
    assert.equal(slot?.status, "undelivered");
    assert.deepEqual(step.recorded, ["handoff: undelivered"]);
    assert.equal(actionOf(step), "retry-launch");
    await retryLaunch(
      f.path,
      { worker: "handoff", agentId },
      f.transport,
      worktrees.get(f.path),
      later(61_000),
    );
    assert.equal((await f.read()).handoff?.status, "running");
  }
  assert.equal(workerStops(f, agentId), 0);
}

for (const mode of [
  "undelivered",
  "implementer",
  "reviewer",
  "errored",
] as const)
  test(`pi-workflow: ambiguous delivery evaluates a ${mode} terminal`, () =>
    proveAbsentDelivery(mode));

async function proveAmbiguousReport(recoverBy: "adopt" | "retry-launch") {
  const f = await fixture();
  await f.review("planning");
  await startFixtureHandoff(f, failingSend(f, false));
  const agentId = (await f.read()).handoff?.agentId ?? "";
  const terminal = f.sessions.get(agentId);
  assert.ok(terminal);
  const via: Transport = (args, timeout, env) =>
    args[0] === sessionCommand && args[1] === terminal.session
      ? Promise.resolve(
          sessionLine(
            "assistant",
            reportEnvelope(implementerReport(heads.first)),
          ),
        )
      : f.transport(args, timeout, env);
  const step = await f.step(via);
  assert.equal((await f.read()).handoff?.status, "ambiguous");
  assert.equal(step.result, "changed");
  assert.equal(step.next.action, "adopt");
  assert.deepEqual(step.recorded, [`handoff: adoptable at ${heads.first}`]);
  assert.ok(step.next.input);
  if (recoverBy === "adopt") {
    assert.equal(
      (await adopt(f.path, step.next.input, via, worktrees.get(f.path))).handoff
        ?.status,
      "complete",
    );
  } else {
    assert.deepEqual((await f.read()).handoff?.adoptable, {
      agentId,
      branch: "feature",
      head: heads.first,
    });
    const relaunched = await retryLaunch(
      f.path,
      { worker: "handoff", agentId },
      f.transport,
      worktrees.get(f.path),
      later(61_000),
    );
    assert.equal(relaunched.handoff?.status, "running");
    assert.equal(relaunched.handoff?.adoptable, undefined);
    assert.equal(relaunched.handoff?.attempts?.at(-1)?.adoptable, undefined);
  }
}

for (const recoverBy of ["adopt", "retry-launch"] as const)
  test(`pi-workflow: a verified still-ambiguous report can be resolved with ${recoverBy}`, () =>
    proveAmbiguousReport(recoverBy));

test("RED pi-workflow: retry-launch needs established non-delivery and an unchanged worktree, and a spent retry needs user authorization", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    failingSend(f, false),
  );
  const first = (await f.read()).handoff?.agentId ?? "";
  const relaunch = (
    input: { agentId: string; authorizationSource?: string },
    transport = f.transport,
  ) =>
    retryLaunch(
      f.path,
      { worker: "handoff", ...input },
      transport,
      worktrees.get(f.path),
      later(61_000),
    );
  // Still ambiguous inside the queue window: no relaunch.
  await assert.rejects(
    retryLaunch(
      f.path,
      { worker: "handoff", agentId: first },
      f.transport,
      worktrees.get(f.path),
    ),
  );
  await f.step(f.transport, undefined, later(61_000));
  f.tree.uncommitted = ["?? stray.ts"];
  await assert.rejects(relaunch({ agentId: first }));
  f.tree.uncommitted = [];
  assert.equal(runs(f), 6);
  await relaunch({ agentId: first }, failingSend(f, false));
  const second = (await f.read()).handoff?.agentId ?? "";
  const spent = await f.step(f.transport, undefined, later(61_000));
  assert.match(gateOf(spent), /`retry-launch`.*authorizationSource/);
  await assert.rejects(relaunch({ agentId: second }));
  await relaunch({
    agentId: second,
    authorizationSource: "User: relaunch the handoff once more.",
  });
  const authorized = await f.read();
  assert.equal(authorized.handoff?.status, "running");
  assert.deepEqual(
    authorized.handoff?.attempts?.map((item) => item.agentId),
    [first, second],
  );
});

// Strands a handoff whose first session receives its assignment after the replacement completed.
async function conflictFixture(withLatePeer = false) {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    failingSend(f, false),
  );
  await f.step(f.transport, undefined, later(61_000));
  const first = (await f.read()).handoff?.agentId ?? "";
  const retry = (agentId: string, via: Transport) =>
    retryLaunch(
      f.path,
      {
        worker: "handoff",
        agentId,
        authorizationSource: "User authorized one fresh attempt.",
      },
      via,
      worktrees.get(f.path),
      later(61_000),
    );
  if (withLatePeer) {
    await retry(first, failingSend(f, false));
    await f.step(f.transport, undefined, later(61_000));
  }
  const old = (await f.read()).handoff?.agentId ?? "";
  await retry(old, f.transport);
  const replacement = (await f.read()).handoff?.agentId ?? "";
  assert.equal(actionOf(await f.step()), "review");
  const session = f.sessions.get(old);
  const assignment = (await f.read()).handoff?.attempts?.find(
    (attempt) => attempt.agentId === old,
  )?.assignment?.path;
  assert.ok(session && assignment);
  session.prompt = await readFile(assignment, "utf8");
  session.status = "running";
  // While either session is active the conflict stays in flight and blocks new dispatch.
  const conflicted = await f.step();
  assert.equal((await f.read()).handoff?.status, "conflict");
  assert.deepEqual(conflicted.result === "unchanged" && conflicted.inFlight, [
    "handoff",
  ]);
  assert.ok((await f.read()).watcher);
  // The watcher follows both conflicted attempts, whichever finishes first.
  assert.ok(watchedAddresses(await f.read()).has(old));
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "implementation", artifactPath: f.artifactPath },
      f.transport,
    ),
  );
  session.status = "idle";
  return { f, old, replacement, first };
}
const withoutReport = (f: { replies: Map<string, string> }, ids: string[]) => {
  for (const id of ids) f.replies.set(id, "Stopped without a report.");
};

test("RED pi-workflow: a superseded attempt that receives its assignment conflicts until adopt or an authorized retry-launch resolves it", async () => {
  const both = await conflictFixture();
  const bothGate = gateOf(await both.f.step());
  assert.match(bothGate, /`adopt`.*authorizationSource/);
  assert.ok(bothGate.includes(both.old) && bothGate.includes(both.replacement));
  const adoptOld = {
    worker: "handoff",
    agentId: both.old,
    branch: "feature",
    head: heads.first,
  };
  await assert.rejects(
    adopt(both.f.path, adoptOld, both.f.transport, worktrees.get(both.f.path)),
  );
  await adopt(
    both.f.path,
    { ...adoptOld, authorizationSource: "User: keep the first session." },
    both.f.transport,
    worktrees.get(both.f.path),
  );
  const adopted = (await both.f.read()).handoff;
  assert.equal(adopted?.agentId, both.old);
  assert.equal(adopted?.status, "complete");
  assert.deepEqual(
    adopted?.attempts?.map((item) => item.status),
    ["superseded"],
  );
  assert.equal(actionOf(await both.f.step()), "review");

  const one = await conflictFixture();
  withoutReport(one.f, [one.old]);
  const oneStep = await one.f.step();
  assert.equal(oneStep.result, "changed");
  assert.equal(oneStep.next.action, "adopt");
  assert.deepEqual(oneStep.next.input, {
    worker: "handoff",
    agentId: one.replacement,
    branch: "feature",
    head: heads.first,
  });
  assert.ok(oneStep.next.input);
  await adopt(
    one.f.path,
    oneStep.next.input,
    one.f.transport,
    worktrees.get(one.f.path),
  );
  assert.equal(actionOf(await one.f.step()), "review");

  const none = await conflictFixture();
  withoutReport(none.f, [none.replacement]);
  none.f.replies.set(none.old, reportEnvelope(implementerReport(heads.second)));
  assert.match(gateOf(await none.f.step()), /`retry-launch`/);
  const restart = {
    worker: "handoff",
    agentId: none.replacement,
    authorizationSource: "User: restart from the observed worktree.",
  };
  await assert.rejects(
    retryLaunch(
      none.f.path,
      { ...restart, authorizationSource: undefined },
      none.f.transport,
      worktrees.get(none.f.path),
    ),
  );
  none.f.tree.uncommitted = ["M partial.ts"];
  await refusesUnchanged(
    none.f,
    () =>
      retryLaunch(
        none.f.path,
        restart,
        none.f.transport,
        worktrees.get(none.f.path),
      ),
    /`tick`/,
  );
  await none.f.step();
  const tree = (await none.f.read()).handoff?.conflict?.tree;
  let reads = 0;
  await retryLaunch(none.f.path, restart, none.f.transport, async () => {
    reads++;
    return {
      branch: "feature",
      head: heads.first,
      uncommitted: ["M partial.ts"],
    };
  });
  assert.equal(reads, 1);
  assert.deepEqual((await none.f.read()).handoff?.baseline, tree);
  const restarted = await none.f.read();
  assert.equal(restarted.handoff?.status, "running");
  // The fresh attempt receives the original brief plus the observed worktree.
  const sent =
    none.f.sessions.get(restarted.handoff?.agentId ?? "")?.prompt ?? "";
  const prompt = await readFile(
    /assignment is (\S+?); /.exec(sent)?.[1] ?? "",
    "utf8",
  );
  assert.match(prompt, /Implementation brief snapshot/);
  assert.ok(
    prompt.includes(
      `Observed worktree at relaunch, after an unresolved delivery conflict: ${JSON.stringify(tree)}`,
    ),
  );

  // An adjudicated report is not a new conflict when a failed replacement leaves its head.
  const failed = restarted.handoff?.agentId ?? "";
  withoutReport(none.f, [failed]);
  none.f.tree.head = heads.second;
  await none.f.step();
  assert.equal((await none.f.read()).handoff?.status, "failed");
  for (const id of [failed, none.old, none.replacement])
    await none.f.transport(["kill", "--json", id], 1000);
  const input = await continuationInput(none.f, "planning");
  await refuseContinuation(
    none.f,
    input,
    /`tick`.*terminal address/i,
    async (args, timeout, env) => {
      const text = await none.f.transport(args, timeout, env);
      return args[0] === "get" && args.at(-1) === none.old
        ? JSON.stringify({ ...JSON.parse(text), address: none.replacement })
        : text;
    },
  );
  await continuation(
    none.f.path,
    input,
    none.f.transport,
    worktrees.get(none.f.path),
  );
  assert.equal((await none.f.read()).handoff, undefined);
});

test("RED pi-workflow: conflict recovery records reports when the killed original has ended", async () => {
  const ended = await conflictFixture();
  // The undelivered original was killed before its replacement launched, so herdr-core reports it finished.
  await ended.f.transport(["kill", "--json", ended.old], 1000);
  // The replacement's completion stop did not release its PTY.
  const replacement = ended.f.sessions.get(ended.replacement);
  const digest = (await ended.f.read()).handoff?.assignmentDigest;
  assert.ok(replacement && digest);
  assert.ok(replacement.prompt.startsWith(`Assignment digest: ${digest}`));
  replacement.status = "idle";
  const gate = gateOf(await ended.f.step());
  assert.match(gate, /`adopt`.*authorizationSource/);
  assert.deepEqual(
    [...((await ended.f.read()).handoff?.conflict?.reports ?? [])].sort(),
    [ended.old, ended.replacement].sort(),
  );
  const ids = [ended.old, ended.replacement];
  const before = ended.f.calls.length;
  const atStop: Workflow["handoff"][] = [];
  const transport: Transport = async (args, timeout, env) => {
    if (args[0] === "kill" && args.at(-1) === ended.replacement)
      atStop.push((await ended.f.read()).handoff);
    return ended.f.transport(args, timeout, env);
  };
  const input = {
    worker: "handoff",
    agentId: ended.old,
    branch: "feature",
    head: heads.first,
    authorizationSource: "User: adopt the ended original.",
  };
  const worktree = worktrees.get(ended.f.path);
  const adopted = await adopt(ended.f.path, input, transport, worktree);
  assert.equal(adopted.handoff?.report?.head, heads.first);
  assert.equal(adopted.handoff?.attempts?.[0]?.status, "superseded");
  assert.deepEqual(
    await adopt(ended.f.path, input, transport, worktree),
    adopted,
  );
  assert.equal(atStop.length, 1);
  assert.deepEqual(atStop[0], adopted.handoff);
  assert.deepEqual(
    ended.f.calls
      .slice(before)
      .filter(
        ([verb, , id]) =>
          (verb === "kill" || verb === "rm") && ids.includes(id),
      ),
    [["kill", "--json", ended.replacement]],
  );
});

test("pi-workflow: conflict adoption leaves active and delivery-ambiguous superseded terminals alone", async () => {
  for (const status of ["active", "delivery-ambiguous"] as const) {
    const { f, old, replacement } = await conflictFixture();
    const terminal = f.sessions.get(replacement);
    assert.ok(terminal);
    terminal.status = "idle";
    if (status === "delivery-ambiguous") {
      // A zero send exit marked this attempt released, but it stayed on its startup turn without a receipt.
      assert.equal((await f.read()).handoff?.launchStatus, "released");
      terminal.prompt = inertPrompt;
    }
    const observed = await f.step();
    if (status === "active") assert.match(gateOf(observed), /`adopt`/);
    else assert.equal(actionOf(observed), "adopt");
    const via: Transport = (args, timeout, env) => {
      if (status === "active" && args[0] === "kill" && args.at(-1) === old)
        terminal.status = "running";
      return f.transport(args, timeout, env);
    };
    const before = workerStops(f, replacement);
    const adopted = await adopt(
      f.path,
      {
        worker: "handoff",
        agentId: old,
        branch: "feature",
        head: heads.first,
        authorizationSource: "User: adopt the original.",
      },
      via,
      worktrees.get(f.path),
    );
    assert.equal(adopted.handoff?.report?.head, heads.first);
    assert.equal(adopted.handoff?.attempts?.[0]?.status, "superseded");
    assert.equal(workerStops(f, replacement), before, status);
  }
});

type ConflictAction = "adopt" | "retry-launch";

function recoverConflict(
  f: Flow,
  action: ConflictAction,
  agentId: string,
  via = f.transport,
) {
  const input = { worker: "handoff", agentId };
  const worktree = worktrees.get(f.path);
  return action === "adopt"
    ? adopt(
        f.path,
        { ...input, branch: "feature", head: heads.first },
        via,
        worktree,
      )
    : retryLaunch(
        f.path,
        { ...input, authorizationSource: "User approved relaunch." },
        via,
        worktree,
      );
}

async function proveConflictAdmission(action: ConflictAction) {
  const { f, old, replacement } = await conflictFixture();
  withoutReport(f, action === "adopt" ? [old] : [old, replacement]);
  await f.step();
  const recover = (via?: Transport) =>
    recoverConflict(f, action, replacement, via);
  const terminal = f.sessions.get(old);
  assert.ok(terminal);
  await locked(f.path, (state) => {
    const slot = state.handoff;
    if (!slot?.conflict) throw new Error("Missing conflict evidence fixture");
    slot.conflictReports = slot.conflict.reports;
    delete slot.conflict;
    delete slot.adoptable;
  });
  assert.deepEqual(nextStep(await f.read()), {
    result: "unchanged",
    inFlight: ["handoff"],
  });
  await refusesUnchanged(f, recover, /`tick`/);
  const refreshed = await f.step();
  if (action === "adopt") assert.equal(actionOf(refreshed), "adopt");
  else assert.match(gateOf(refreshed), /`retry-launch`/);
  assert.equal((await f.read()).handoff?.conflictReports, undefined);

  if (action === "adopt") {
    f.replies.delete(old);
    await refusesUnchanged(f, recover, /`tick`/);
    withoutReport(f, [old]);
  } else {
    await refusesUnchanged(
      f,
      () =>
        recover((args, timeout, env) => {
          if (args[0] === sessionCommand && args[1] === terminal.session)
            throw new Error("EACCES reading conflict session");
          return f.transport(args, timeout, env);
        }),
      /`tick`/,
    );
  }
  await locked(f.path, (state) => {
    if (!state.handoff) throw new Error("Missing conflict fixture");
    state.handoff.conflictReports = [];
  });
  terminal.status = "running";
  await refusesUnchanged(f, recover, /`tick`/);
  const cleared = await f.step();
  assert.deepEqual(cleared.recorded, ["handoff: conflict evidence cleared"]);
  assert.equal(cleared.result, "unchanged");
  assert.deepEqual(cleared.inFlight, ["handoff"]);
  const slot = (await f.read()).handoff;
  assert.equal(slot?.conflict, undefined);
  assert.equal(slot?.adoptable, undefined);
  assert.equal(slot?.conflictReports, undefined);

  if (action === "adopt") {
    terminal.status = "idle";
    assert.equal(actionOf(await f.step()), "adopt");
    await locked(f.path, (state) => {
      if (!state.handoff) throw new Error("Missing conflict fixture");
      state.handoff.conflictReports = [replacement];
    });
    await recover();
    const adopted = (await f.read()).handoff;
    assert.equal(adopted?.status, "complete");
    assert.equal(adopted?.conflictReports, undefined);
  }
}

async function proveConflictCommit(
  action: ConflictAction,
  change: "active" | "head" | "late-peer",
) {
  const { f, old, replacement, first } = await conflictFixture(
    change === "late-peer",
  );
  withoutReport(f, action === "adopt" ? [old] : [old, replacement]);
  await f.step();
  const original = (await f.read()).handoff;
  const oldTerminal = f.sessions.get(old);
  const lastRead = f.sessions.get(
    action === "adopt" ? replacement : old,
  )?.session;
  assert.ok(original?.conflict && oldTerminal && lastRead);
  const launches = runs(f);
  let recorded: string | undefined;
  let reads = 0;
  const via: Transport = async (args, timeout, env) => {
    const captured = await f.transport(args, timeout, env);
    if (
      args[0] === sessionCommand &&
      args[1] === lastRead &&
      ++reads === (action === "adopt" ? 2 : 1)
    ) {
      if (change === "active") oldTerminal.status = "running";
      if (change === "head") {
        f.tree.head = heads.other;
        if (action === "adopt")
          f.replies.set(
            replacement,
            reportEnvelope(implementerReport(heads.other)),
          );
      }
      if (change === "late-peer") {
        const peer = f.sessions.get(first);
        const assignment = original.attempts?.find(
          (attempt) => attempt.agentId === first,
        )?.assignment;
        assert.ok(peer && assignment);
        peer.prompt = await readFile(assignment.path, "utf8");
        withoutReport(f, [first]);
        const changed = await f.step();
        assert.match(
          changed.recorded.join("\n"),
          /conflict: superseded session/,
        );
        assert.equal((await f.read()).handoff?.conflict, undefined);
      }
      await f.step();
      const current = (await f.read()).handoff;
      assert.equal(current?.status, original.status);
      assert.equal(current?.agentId, original.agentId);
      if (change !== "active")
        assert.deepEqual(
          current?.conflict?.reports,
          original.conflict?.reports,
        );
      if (change === "late-peer") {
        assert.deepEqual(current?.conflict?.tree, original.conflict?.tree);
        assert.ok(current?.conflict?.roster.includes(first));
      }
      recorded = await readFile(f.path, "utf8");
    }
    return captured;
  };
  await assert.rejects(recoverConflict(f, action, replacement, via), /`tick`/);
  assert.ok(recorded);
  assert.equal(await readFile(f.path, "utf8"), recorded);
  assert.equal(runs(f), launches);
}

for (const action of ["adopt", "retry-launch"] as const) {
  test(`pi-workflow: ${action} refuses stale conflict admission and tick clears it`, () =>
    proveConflictAdmission(action));
  for (const change of ["active", "head", "late-peer"] as const)
    test(`pi-workflow: ${action} refuses a concurrent conflict update (${change})`, () =>
      proveConflictCommit(action, change));
}

test("pi-workflow: one conflict observation verifies every attempt against one worktree snapshot", async () => {
  const { f, old, replacement } = await conflictFixture();
  f.replies.set(old, reportEnvelope(implementerReport(heads.second)));
  let reads = 0;
  const before = f.calls.length;
  await tick(
    f.path,
    orchestrator,
    f.transport,
    undefined,
    Date.now,
    async () => ({
      branch: "feature",
      head: ++reads === 1 ? heads.first : heads.second,
      uncommitted: [],
    }),
  );
  const slot = (await f.read()).handoff;
  assert.equal(reads, 1);
  assert.equal(slot?.conflict?.tree.head, heads.first);
  assert.deepEqual(slot?.conflict?.reports, [replacement]);
  // The watcher subsequently lists and inspects live rows to stop its own terminal.
  const calls = f.calls.slice(before);
  assert.deepEqual(
    calls
      .slice(
        0,
        calls.findIndex(([verb]) => verb === "ls"),
      )
      .filter(
        ([verb, , id]) => verb === "get" && [old, replacement].includes(id),
      )
      .map((args) => args.at(-1))
      .sort(),
    [old, replacement].sort(),
  );
  const terminal = f.sessions.get(replacement);
  assert.ok(terminal);
  terminal.argv = ["wrong-route"];
  assert.match(gateOf(await f.step()), /no session reported/);
});

test("GREEN pi-workflow: adopt records a falsely failed handoff once and refuses mismatched evidence", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  // A runner can record a delivered handoff as failed when its send result is lost.
  await locked(f.path, (state) => {
    Object.assign(state.handoff ?? {}, {
      status: "failed",
      error: "Error: herdr-core did not confirm assignment delivery",
    });
  });
  const agentId = (await f.read()).handoff?.agentId ?? "";
  const input = {
    worker: "handoff",
    agentId,
    branch: "feature",
    head: heads.first,
  };
  const inspected =
    (change: Record<string, unknown>): Transport =>
    async (args, timeout, env) => {
      const output = await f.transport(args, timeout, env);
      return args[0] === "get"
        ? JSON.stringify({ ...JSON.parse(output), ...change })
        : output;
    };
  const before = await f.read();
  const refusals: [Partial<typeof input>, Transport][] = [
    [{ head: heads.second }, f.transport],
    [{ branch: "other" }, f.transport],
    [{ agentId: "agent-unknown" }, f.transport],
    [{ worker: "planning:review-correctness" }, f.transport],
    [{}, inspected({ cwd: "/elsewhere" })],
    [{}, inspected({ argv: ["other"] })],
    [{}, inspected({ status: { app: "pi", state: "working" } })],
  ];
  for (const [change, transport] of refusals)
    await assert.rejects(
      adopt(f.path, { ...input, ...change }, transport, worktrees.get(f.path)),
    );
  const envelope = reportEnvelope(implementerReport(heads.first));
  for (const reply of [
    "AX_REPORT_BEGIN{}AX_REPORT_END",
    `${envelope}\n${envelope}`,
  ]) {
    f.replyWith(reply);
    await assert.rejects(
      adopt(f.path, input, f.transport, worktrees.get(f.path)),
    );
  }
  // Every refusal records nothing and does not stop the worker.
  assert.deepEqual(await f.read(), before);
  assert.equal(workerStops(f, agentId), 0);
  f.replyWith(`Done.\n${envelope}`);
  const atStop: Workflow["handoff"][] = [];
  const transport: Transport = async (args, timeout, env) => {
    if (args[0] === "kill" && args.at(-1) === agentId)
      atStop.push((await f.read()).handoff);
    return f.transport(args, timeout, env);
  };
  const adopted = await adopt(f.path, input, transport, worktrees.get(f.path));
  assert.equal(adopted.handoff?.status, "complete");
  assert.equal(adopted.handoff?.report?.head, heads.first);
  assert.equal(adopted.history?.at(-1)?.adoption?.prior.status, "failed");
  assert.deepEqual(nextStep(adopted), {
    result: "changed",
    next: {
      action: "review",
      detail: "Dispatch the implementation review round on the worktree head",
    },
  });
  await adopt(f.path, input, transport, worktrees.get(f.path));
  assert.deepEqual(await f.read(), adopted);
  assert.deepEqual(atStop, [adopted.handoff]);
  assertStoppedOnce(f, agentId);
});

test("RED pi-workflow: a missing inspect field stops the launch before any send, naming the field and version", async () => {
  const f = await fixture();
  await f.review("planning");
  const before = f.calls.length;
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Settled." },
      async (args, timeout, env) => {
        const output = await f.transport(args, timeout, env);
        if (args[0] !== "get") return output;
        const { reported: _reported, ...rest } = JSON.parse(output);
        return JSON.stringify(rest);
      },
    ),
    (error: Error) =>
      /required field reported/.test(error.message) &&
      /hc 0\.1\.21/.test(error.message),
  );
  assert.equal(
    f.calls.slice(before).filter((args) => args[0] === "send").length,
    0,
  );
  assert.equal((await f.read()).handoff?.status, "failed");
});

test("GREEN pi-workflow: a planning-bound continuation binds the planning fingerprint before any implementation head", async () => {
  const f = await fixture();
  await f.review("planning");
  const fingerprint = (await f.read()).rounds.planning?.fingerprint;
  const input = {
    batchId: "planning-2",
    authorizationSource: "User: revise the plan.",
    purpose: "Another planning batch",
    allowedPhases: ["planning" as const],
  };
  await assert.rejects(
    fixtureTransition(f.path, "continuation", {
      ...input,
      expectedHead: heads.first,
    }),
  );
  await fixtureTransition(f.path, "continuation", {
    ...input,
    expectedHead: fingerprint,
  });
  assert.equal((await f.read()).batchId, "planning-2");
  assert.equal(actionOf(await f.step()), "review");
});

test("RED pi-workflow: implementation review follows a planning-only continuation", async () => {
  const f = await fixture();
  await f.review("planning");
  await fixtureTransition(f.path, "continuation", {
    batchId: "planning-2",
    authorizationSource: "User: reopen planning.",
    purpose: "Revisit the plan",
    allowedPhases: ["planning"],
    expectedHead: (await f.read()).rounds.planning?.fingerprint,
  });
  await f.review("planning");
  await startFixtureHandoff(f);
  await assert.rejects(
    dispatchReview(
      f.path,
      { phase: "implementation", artifactPath: f.artifactPath },
      f.transport,
      worktrees.get(f.path),
    ),
    /while an implementer or repair is in flight/,
  );
  await f.step();
  await refuseContinuation(
    f,
    await continuationInput(f, "planning"),
    /completed handoff.*`continuation` without planning/,
  );
  await findingRound(f);
  assert.equal((await f.read()).rounds.implementation?.head, heads.first);
  await f.repair("implementation", heads.second);
});

test("GREEN pi-workflow: a transient wait error during inert startup still releases the round", async () => {
  const f = await fixture();
  const failedOnce = new Set<string>();
  await dispatchReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    async (args, timeout, env) => {
      const agentId = args.at(-1) ?? "";
      if (args[0] === "wait" && !failedOnce.has(agentId)) {
        failedOnce.add(agentId);
        throw new Error("connect ECONNRESET");
      }
      return f.transport(args, timeout, env);
    },
  );
  await f.step();
  const triaged = await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  assert.equal(
    triaged.rounds.planning?.reviews["review-contract"].status,
    "complete",
  );
  assert.equal(runs(f), 5);
});

test("RED pi-workflow: a reviewer still at its startup reply keeps its round in flight until the timeout", async () => {
  const f = await fixture();
  const dispatch = () =>
    dispatchReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
      worktrees.get(f.path),
    );
  await dispatch();
  for (const [id, session] of f.sessions) {
    session.prompt = "Start inertly.";
    f.replies.set(id, startupReply);
  }
  const waiting = await f.step(f.transport, undefined, later(300_000));
  assert.equal(waiting.result, "unchanged");
  await assert.rejects(dispatch());
  assert.deepEqual(statuses(await f.read()), [
    "running",
    "running",
    "running",
    "running",
    "running",
  ]);
});

test("wrong-cwd inert launch never receives the task assignment", async () => {
  const f = await fixture();
  await f.review("planning");
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Planning is settled." },
      async (args, timeout, env) => {
        const output = await f.transport(args, timeout, env);
        return args[0] === "get"
          ? JSON.stringify({ ...JSON.parse(output), cwd: "/wrong/worktree" })
          : output;
      },
    ),
    /Terminal cwd, identity, route/,
  );
  const failed = await f.read();
  assert.equal(failed.handoff?.launchStatus, "blocked");
  assert.equal(
    f.calls.filter(
      (args) => args[0] === "send" && args[4] === failed.handoff?.agentId,
    ).length,
    0,
  );
});

test("authorized known-misroute recovery archives history and launches once", async () => {
  const f = await fixture();
  const gitEnv = {
    ...process.env,
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_INDEX_FILE: undefined,
  };
  const git = (args: string[]) =>
    execFileSync("git", args, {
      cwd: f.dir,
      env: gitEnv,
      encoding: "utf8",
    });
  git(["init", "-b", "recovery"]);
  git(["config", "user.email", "fixture@example.test"]);
  git(["config", "user.name", "Fixture"]);
  git(["add", "."]);
  git(["commit", "-m", "fixture"]);
  await f.review("planning");
  await assert.rejects(
    handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Planning is settled." },
      async (args, timeout, env) => {
        const output = await f.transport(args, timeout, env);
        return args[0] === "get"
          ? JSON.stringify({ ...JSON.parse(output), cwd: "/wrong/worktree" })
          : output;
      },
    ),
    /Terminal cwd, identity, route/,
  );
  const failed = await f.read();
  const previousAgentId = failed.handoff?.agentId;
  assert.ok(previousAgentId);
  const head = git(["rev-parse", "HEAD"]).trim();
  const dirtyStatus = git(["status", "--porcelain=v1"])
    .trimEnd()
    .split("\n")
    .filter(Boolean);
  const input = {
    previousAgentId,
    authorizationSource:
      "User authorized retry of this exact no-write misroute.",
    branch: "recovery",
    head,
    dirtyStatus,
    noWritesEvidence:
      "The original session stopped after cwd verification and made no writes.",
  };
  const recoveryTransport: Transport = async (args, timeout, env) => {
    const output = await f.transport(args, timeout, env);
    return args[0] === "get" && args[args.length - 1] === previousAgentId
      ? JSON.stringify({ ...JSON.parse(output), cwd: "/wrong/worktree" })
      : output;
  };
  const launchesBeforeRace = f.calls.filter((args) => args[0] === "run").length;
  await assert.rejects(
    retryMisroutedHandoff(f.path, input, async (args, timeout) => {
      const output = await recoveryTransport(args, timeout);
      if (args[0] === "get" && args[args.length - 1] === previousAgentId)
        await locked(f.path, (state) => {
          state.repairs.implementation = { status: "started" };
        });
      return output;
    }),
    /eligibility changed before recovery reservation/,
  );
  assert.equal(
    f.calls.filter((args) => args[0] === "run").length,
    launchesBeforeRace,
  );
  await locked(f.path, (state) => {
    delete state.repairs.implementation;
  });
  const recovered = await retryMisroutedHandoff(
    f.path,
    input,
    recoveryTransport,
  );
  assert.equal(recovered.handoffRecovery?.status, "complete");
  assert.notEqual(recovered.handoff?.agentId, previousAgentId);
  assert.equal(recovered.handoff?.launchStatus, "released");
  assert.equal(
    recovered.history?.at(-1)?.failedHandoff?.previousAgentId,
    previousAgentId,
  );
  assert.equal(
    recovered.rounds.planning?.fingerprint,
    failed.rounds.planning?.fingerprint,
  );
  const launches = f.calls.filter((args) => args[0] === "run").length;
  await retryMisroutedHandoff(f.path, input, recoveryTransport);
  assert.equal(f.calls.filter((args) => args[0] === "run").length, launches);
});

test("actual session model mismatch records degraded evidence", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step(async (args, timeout, env) => {
    const output = await f.transport(args, timeout, env);
    return args[0] === "get"
      ? JSON.stringify({ ...JSON.parse(output), argv: ["other"] })
      : output;
  });
  assert.ok(
    Object.values((await f.read()).rounds.planning?.reviews ?? {}).every(
      (review) => review.status === "degraded",
    ),
  );
  for (const id of f.sessions.keys()) assert.equal(workerStops(f, id), 0);
});

test("review envelope accepts harmless surrounding prose", () => {
  const lenses = [
    { id: "diff-review", objective: "Inspect the exact implementation diff." },
  ];
  const envelope = `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "diff-review": { status: "passed", evidence: "Inspected the exact diff.", findings: [] } } })}AX_REVIEW_END`;

  assert.deepEqual(
    parseReview(
      `I completed the requested review after inspecting the immutable snapshots.\n\n${envelope}`,
      "target",
      lenses,
    ),
    {
      "diff-review": {
        status: "passed",
        evidence: "Inspected the exact diff.",
        findings: [],
      },
    },
  );
  assert.doesNotThrow(() =>
    parseReview(`${envelope}\n\nReview complete.`, "target", lenses),
  );
});

test("review envelope remains fail-closed for missing, ambiguous, malformed, and stale evidence", () => {
  const lenses = [
    { id: "diff-review", objective: "Inspect the exact implementation diff." },
  ];
  const envelope = `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "diff-review": { status: "passed", evidence: "Inspected the exact diff.", findings: [] } } })}AX_REVIEW_END`;

  assert.throws(
    () => parseReview("Review complete without an envelope.", "target", lenses),
    /Missing or ambiguous/,
  );
  assert.throws(
    () => parseReview(`${envelope}\n${envelope}`, "target", lenses),
    /Missing or ambiguous/,
  );
  assert.throws(
    () =>
      parseReview("AX_REVIEW_BEGIN{not-json}AX_REVIEW_END", "target", lenses),
    /JSON/,
  );
  assert.throws(
    () => parseReview(envelope, "new-target", lenses),
    /fingerprint mismatch/,
  );
});

test("canonical lenses cannot be omitted and incomplete report is rejected", async () => {
  const f = await fixture();
  const lenses = (await f.read()).lenses.planning;
  assert.ok(lenses.length >= 5);
  assert.throws(
    () =>
      parseReview(
        'AX_REVIEW_BEGIN{"fingerprint":"target","outcomes":{}}AX_REVIEW_END',
        "target",
        lenses,
      ),
    /Incomplete/,
  );
});

test("review reports reject duplicate findings and contradictory pass outcomes", () => {
  const lenses = [
    { id: "code-simplifier", objective: "Simplify without changing behavior." },
  ];
  const report = (
    status: string,
    findings: { id: string; evidence: string }[],
  ) =>
    `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "code-simplifier": { status, evidence: "Inspected source.", findings } } })}AX_REVIEW_END`;
  const finding = { id: "same-id", evidence: "Concrete defect." };
  assert.throws(
    () => parseReview(report("finding", [finding, finding]), "target", lenses),
    /Invalid outcome/,
  );
  assert.throws(
    () => parseReview(report("finding", []), "target", lenses),
    /Invalid outcome/,
  );
  assert.throws(
    () => parseReview(report("passed", [finding]), "target", lenses),
    /Invalid outcome/,
  );
});

test("RED pi-workflow: a non-object review outcome value names its lens", () => {
  const lenses = [{ id: "diff-review", objective: "Review the diff." }];
  for (const outcome of ["passed", null])
    assert.throws(
      () =>
        parseReview(
          `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { "diff-review": outcome } })}AX_REVIEW_END`,
          "target",
          lenses,
        ),
      { message: "Invalid outcome for diff-review: missing outcome" },
      String(outcome),
    );
});

test("review outcomes store an absent findings list as [], reject near-miss keys, and name each failed check", () => {
  const lens = "code-simplifier";
  const lenses = [
    { id: lens, objective: "Simplify without changing behavior." },
  ];
  const report = (outcome: Record<string, unknown>) =>
    `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { [lens]: outcome } })}AX_REVIEW_END`;
  const evidence = "Inspected source.";
  const finding = { id: "same-id", evidence: "Concrete defect." };
  for (const status of ["passed", "blocked"])
    assert.deepEqual(
      parseReview(report({ status, evidence }), "target", lenses),
      { [lens]: { status, evidence, findings: [] } },
      status,
    );
  assert.deepEqual(
    parseReview(
      report({ status: "passed", evidence, findings: [], note: "extra" }),
      "target",
      lenses,
    )[lens].findings,
    [],
  );
  assert.deepEqual(
    parseReview(
      report({ status: "blocked", evidence, findings: [finding] }),
      "target",
      lenses,
    )[lens].findings,
    [finding],
  );
  for (const [outcome, problem] of [
    [
      { status: "passed", evidence, issues: [finding] },
      "findings is absent and unrecognized keys are present: issues",
    ],
    [
      { status: "finding", evidence, findings: [finding, finding] },
      "finding ids must be unique",
    ],
    [
      { status: "finding", evidence, findings: [] },
      "finding outcomes require at least one finding",
    ],
    [
      { status: "finding", evidence },
      "finding outcomes require at least one finding",
    ],
    [
      { status: "passed", evidence, findings: [finding] },
      "passed outcomes require no findings",
    ],
    [{ status: "passed", evidence, findings: null }, "findings must be a list"],
    [
      { status: "passed", evidence, findings: "none" },
      "findings must be a list",
    ],
    [
      { status: "finding", evidence, findings: [{ id: "a:b", evidence }] },
      "finding ids must not contain ':'",
    ],
    [
      { status: "finding", evidence, findings: [{ id: "a", evidence: " " }] },
      "each finding needs a nonempty id and evidence",
    ],
    [
      { status: "unknown", evidence },
      "status must be passed, finding, or blocked",
    ],
    [{ status: "passed", evidence: "" }, "evidence must be a nonempty string"],
  ] as const)
    assert.throws(() => parseReview(report(outcome), "target", lenses), {
      message: `Invalid outcome for ${lens}: ${problem}`,
    });
  assert.throws(
    () =>
      parseReview(
        `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { other: { status: "passed", evidence, findings: [] } } })}AX_REVIEW_END`,
        "target",
        lenses,
      ),
    {
      message: `Incomplete review lens outcomes: expected ${lens}; received other`,
    },
  );
  const rooted = (root: Record<string, unknown>, outcome: object) =>
    `AX_REVIEW_BEGIN${JSON.stringify({ fingerprint: "target", outcomes: { [lens]: outcome }, ...root })}AX_REVIEW_END`;
  for (const key of ["findings", "issues", "finding", "note"])
    assert.throws(
      () =>
        parseReview(
          rooted({ [key]: [finding] }, { status: "passed", evidence }),
          "target",
          lenses,
        ),
      {
        message: `Invalid outcome for ${lens}: findings is absent and the envelope root carries unrecognized keys: ${key}`,
      },
    );
  assert.throws(
    () =>
      parseReview(
        rooted(
          { note: "extra" },
          { status: "passed", evidence, issues: [finding] },
        ),
        "target",
        lenses,
      ),
    {
      message: `Invalid outcome for ${lens}: findings is absent and unrecognized keys are present: issues`,
    },
  );
  assert.deepEqual(
    parseReview(
      rooted(
        { findings: [finding], note: "extra" },
        { status: "passed", evidence, findings: [] },
      ),
      "target",
      lenses,
    )[lens].findings,
    [],
  );
  assert.throws(
    () =>
      parseReview(
        `AX_REVIEW_BEGIN${JSON.stringify({ outcomes: {} })}AX_REVIEW_END`,
        "target",
        lenses,
      ),
    { message: "Malformed review: fingerprint must be a nonempty string" },
  );
});

test("no-CI policy rejects GitHub even when Genie is required", async () => {
  await assert.rejects(
    fixture({ ci: "none", reviewer: "required", provider: "github" }),
    /Invalid delivery policy/,
  );
});

test("publication requires the Finish probe argv to match recorded delivery policy", async () => {
  for (const [ci, wrongCi] of [
    ["required", "none"],
    ["none", "required"],
  ] as const) {
    const f = await fixture({ ci, reviewer: "required", provider: "gitlab" });
    await f.review("planning");
    await f.accept("No findings.");
    await f.review("implementation");
    const publication = {
      ...hostedReceipt,
      artifactUrl: "https://git.fullscript.io/owner/repo/-/merge_requests/1",
      reviewer: "nitro" as const,
    };
    const publish = (...args: string[]) =>
      fixtureTransition(f.path, "publication", {
        ...publication,
        probeCommand: ["node", "finish-probe.ts", ...args],
      });
    await assert.rejects(
      publish("--ci-policy", wrongCi, "--reviewer", "nitro"),
      new RegExp(`--ci-policy ${wrongCi} does not match recorded policy ${ci}`),
    );
    await assert.rejects(
      publish("--reviewer", "nitro"),
      new RegExp(
        `--ci-policy \\(missing\\) does not match recorded policy ${ci}`,
      ),
    );
    await assert.rejects(
      publish(`--ci-policy=${ci}`, "--reviewer=none"),
      /--reviewer none does not match recorded policy nitro/,
    );
    await publish(`--ci-policy=${ci}`, "--reviewer", "nitro");
    assert.equal((await f.read()).hosted?.status, "waiting");
  }
});

test("GREEN pi-workflow: no-CI Nitro findings reach repair and finish without a waiver", async () => {
  const f = await fixture({
    ci: "none",
    reviewer: "required",
    provider: "gitlab",
  });
  const policy = (await f.read()).deliveryPolicy;
  assert.ok(policy);
  assert.equal(policy.ci, "none");
  for (const reviewer of ["none", "not-required"]) {
    await assert.rejects(
      fixtureTransition(f.path, "policy", {
        deliveryPolicy: { ...policy, reviewer, reviewerKind: undefined },
      }),
      /Invalid delivery policy/,
    );
  }

  await f.review("planning");
  await f.accept("No findings.");
  await f.review("implementation");
  const publication = {
    ...hostedReceipt,
    artifactUrl: "https://git.fullscript.io/owner/repo/-/merge_requests/1",
    reviewer: "nitro" as const,
    probeCommand: [
      "finish-probe",
      "--ci-policy",
      "none",
      "--reviewer",
      "nitro",
    ],
  };
  await assert.rejects(
    fixtureTransition(f.path, "publication", {
      ...publication,
      probeCommand: undefined,
    }),
    /read-only probe argv/,
  );
  await fixtureTransition(f.path, "publication", publication);
  assert.equal((await f.read()).hosted?.status, "waiting");

  const finding = { id: "review-feedback:1:0", evidence: "Concrete defect." };
  const completed =
    (head: string, findings = [finding]): Transport =>
    async () =>
      JSON.stringify({ ...publication, head, status: "completed", findings });
  const collected = await f.step(f.transport, completed(heads.first));
  assert.equal(actionOf(collected), "triage");
  const observed = await f.read();
  assert.equal(observed.hosted?.status, "completed");
  assert.deepEqual(observed.hosted?.findings, [finding]);
  // Triage requires a decision for every gate, so this also excludes a status gate.
  await fixtureTransition(f.path, "triage", {
    phase: "hosted",
    decisions: [{ id: finding.id, action: "fix", reason: "Reproduced." }],
  });
  await f.repair("hosted", heads.second, "Unit regression passes.");
  assert.equal(await nextAction(f), "publication");
  assert.equal((await f.read()).rounds.implementation?.head, heads.first);
  const repaired = { ...publication, head: heads.second };
  await fixtureTransition(f.path, "publication", repaired);
  assert.equal((await f.read()).hosted?.status, "waiting");
  const finalProbe = await f.step(f.transport, undefined, later(31 * 60_000));
  assert.deepEqual(finalProbe.recorded, ["hosted: timed-out"]);
  assert.match(finalProbe.notes.join(" "), /Hosted timed-out/);
  assert.equal((await f.read()).hosted?.head, heads.second);
  assert.equal(await nextAction(f), "finish");
  await fixtureTransition(f.path, "finish", repaired);
  const finished = await f.read();
  assert.equal(finished.hosted?.status, "timed-out");
  assert.deepEqual(finished.waivers, []);
  assert.equal(finished.currentAuthorization, undefined);
});

test("hosted ticks probe once each and expire without inferring success", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept("No findings.");
  await f.review("implementation");
  await assert.rejects(
    fixtureTransition(f.path, "publication", {
      ...hostedReceipt,
      probeCommand: undefined,
    }),
    /read-only probe argv/,
  );
  await fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    deadlineMs: 60_000,
  });
  let probes = 0;
  const waiting: Transport = async () => {
    probes++;
    return JSON.stringify({
      ...hostedReceipt,
      status: "waiting",
      findings: [],
    });
  };
  for (let index = 0; index < 2; index++)
    assert.equal((await f.step(f.transport, waiting)).result, "unchanged");
  assert.equal(probes, 2);
  assert.equal(f.watchers().length, 1);
  const expired = await f.step(
    f.transport,
    waiting,
    () => Date.now() + 120_000,
  );
  assert.equal(probes, 2);
  assert.deepEqual(expired.recorded, ["hosted: timed-out"]);
  assert.equal(expired.result === "changed" && expired.next.action, "finish");
  assert.equal(f.watchers().length, 0);
  assert.equal(
    (await f.read()).hosted?.evidence,
    "Hosted monitor deadline elapsed; no pass inferred",
  );
  assert.match(expired.notes.join(" "), /Hosted timed-out/);
  await fixtureTransition(f.path, "triage", {
    phase: "hosted",
    decisions: [
      {
        id: "hosted:timed-out",
        action: "dismiss",
        reason: "No usable hosted result.",
      },
    ],
  });
  await fixtureTransition(f.path, "finish", hostedReceipt);
  assert.equal((await f.read()).hosted?.status, "timed-out");
});

async function hostedGateFixture(
  status:
    | "missing"
    | "waiting"
    | "timed-out"
    | "failed"
    | "awaiting-user"
    | "completed",
  findings: { id: string; evidence: string }[] = [],
) {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await f.review("implementation");
  await fixtureTransition(f.path, "publication", hostedReceipt);
  if (status === "missing")
    await locked(f.path, (state) => {
      delete state.hosted;
    });
  else if (status === "timed-out")
    await f.step(f.transport, undefined, () => Date.now() + 31 * 60_000);
  else if (status !== "waiting")
    await f.step(f.transport, probeReturning(status, findings));
  return f;
}

async function lensGateFixture(
  phase: "planning" | "implementation",
  status: "blocked" | "finding" = "blocked",
) {
  const f = await fixture();
  if (phase === "implementation") {
    await f.review("planning");
    await f.accept();
  }
  await dispatchFixtureReview(
    f.path,
    { phase, artifactPath: f.artifactPath },
    f.transport,
  );
  const evidence = "Observed the exact fixture.";
  await f.step(
    withReviewOutcome(f.transport, "code-simplifier", {
      status,
      evidence,
      findings: status === "finding" ? [{ id: "blocked", evidence }] : [],
    }),
  );
  return f;
}

const blockedLens = "review-simplification:code-simplifier:blocked";
const finalAction = {
  planning: "handoff",
  implementation: "publication",
  hosted: "finish",
} as const;

test("planning triage carries kept fixes and conversation answers to handoff without another round", async () => {
  for (const action of ["fix", "question", "dismiss"] as const) {
    const f = await lensGateFixture("planning");
    await fixtureTransition(f.path, "triage", {
      phase: "planning",
      decisions: [
        { id: blockedLens, action, reason: "Discussed with the user." },
      ],
    });
    const planned = await f.step();
    if (action === "question")
      assert.match(gateOf(planned), /carry the answer in the handoff brief/);
    else assert.equal(actionOf(planned), "handoff");
    const briefPath = join(f.dir, "handoff.md");
    await writeFile(
      briefPath,
      "User answered the planning question. Carry the agreed scope into implementation.",
    );
    await handoff(
      f.path,
      { briefPath, planResolution: "User accepted." },
      f.transport,
    );
    assert.equal((await f.read()).handoff?.status, "running");
    assert.equal(runs(f), 6);
    const completed = await f.step();
    assert.equal((await f.read()).handoff?.status, "complete");
    assert.equal(actionOf(completed), "review");
    assert.equal(completed.result, "changed");
    assert.match(completed.next.detail, /implementation review/);
  }
});

test("ordinary findings that resemble protected gates remain dismissible", async () => {
  for (const [phase, f, id] of [
    ["planning", await lensGateFixture("planning", "finding"), blockedLens],
    [
      "hosted",
      await hostedGateFixture("completed", [
        { id: "hosted:note-12", evidence: "Ordinary note." },
      ]),
      "hosted:note-12",
    ],
  ] as const) {
    if (phase === "hosted")
      assert.deepEqual(
        (await f.read()).hosted?.findings.map((item) => item.id),
        [id],
      );
    await fixtureTransition(f.path, "triage", {
      phase,
      decisions: [{ id, action: "dismiss", reason: "No defect." }],
    });
    settled(await f.read(), phase, finalAction[phase]);
  }
});

test("reserved hosted finding IDs stay out of state and timeout remains noted", async (t) => {
  for (const status of [
    "missing",
    "waiting",
    "completed",
    "awaiting-user",
    "failed",
    "timed-out",
  ]) {
    const verify = async () => {
      const id = `hosted:${status}`;
      const f = await hostedGateFixture(
        status === "failed" ? "failed" : "completed",
        [{ id, evidence: "Invalid reserved ID." }],
      );
      const invalid = await f.read();
      assert.equal(invalid.hosted?.status, "waiting");
      assert.deepEqual(invalid.hosted?.findings, []);
      assert.match(
        invalid.hostedMonitor?.lastError ?? "",
        /Reserved hosted gate id:/,
      );
      assert.ok(invalid.hostedMonitor?.lastError?.includes(id));
      const expired = await f.step(f.transport, undefined, () =>
        Date.parse(invalid.hostedMonitor?.deadline ?? ""),
      );
      assert.deepEqual(expired.recorded, ["hosted: timed-out"]);
      assert.match(expired.notes.join(" "), /Hosted timed-out/);
      await fixtureTransition(f.path, "finish", hostedReceipt);
    };
    await t.test(status, verify);
  }
});

const minute = 60_000;
const hostedIso = (time: number) => new Date(time).toISOString();
const providerHost = "github.com";
const observed = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({
    ...hostedReceipt,
    status: "waiting",
    findings: [],
    ...overrides,
  });
const transientObservation = (
  kind = "read-failed",
  retryAt?: string,
  artifactRead?: boolean,
) =>
  observed({
    transient: { kind, retryAt },
    artifactRead,
    ready: null,
    evidence: `Probe: ${kind}`,
  });
function heldProbe() {
  const entered = Promise.withResolvers<undefined>();
  const result = Promise.withResolvers<string>();
  return {
    entered: entered.promise,
    resolve: result.resolve,
    reject: result.reject,
    probe: async () => {
      entered.resolve(undefined);
      return result.promise;
    },
  };
}
async function resilienceFixture() {
  const f = await hostedGateFixture("waiting");
  const deadline = Date.parse((await f.read()).hostedMonitor?.deadline ?? "");
  let time = deadline - 30 * minute;
  const step = (probe?: Transport) => f.step(f.transport, probe, () => time);
  return {
    ...f,
    deadline,
    step,
    at: (next: number) => {
      time = next;
    },
    now: () => time,
  };
}
const unexpectedProbe: Transport = async () => {
  assert.fail("unexpected hosted probe");
};

test("hosted observations retry once per eligible tick and retain diagnostics until a valid snapshot", async () => {
  const f = await resilienceFixture();
  const launches = () =>
    f.calls.filter((argv) => ["run", "send"].includes(argv[0])).length;
  const before = launches();
  let calls = 0;
  for (const [probe, message] of [
    [async () => transientObservation(), /read-failed/],
    [
      async () => {
        throw new Error("process failed");
      },
      /process failed/,
    ],
    [
      async () => {
        throw new Error("process timed out");
      },
      /timed out/,
    ],
    [async () => "not JSON", /JSON/],
    [async () => observed({ findings: [null] }), /Invalid hosted probe output/],
    [
      async () => observed({ artifactRead: "true" }),
      /Invalid hosted probe output/,
    ],
    [
      async () =>
        transientObservation("rate-limited", "+275760-09-13T00:00:00.000Z"),
      /Invalid transient hosted probe output/,
    ],
    [async () => observed({ ready: false }), /observed Ready/],
  ] as const) {
    const line = await f.step(async () => {
      calls++;
      return probe();
    });
    assert.equal(line.result, "unchanged");
    assert.equal(line.hosted?.errorCount, calls);
    assert.match(line.hosted?.lastError ?? "", message);
    assert.deepEqual(line.recorded, [
      `hosted: probe error ${calls}: ${line.hosted?.lastError}`,
    ]);
    assert.equal((await f.read()).hosted?.evidence, line.hosted?.lastError);
    assert.equal(line.providerProbe, undefined);
    assert.equal(f.watchers().length, 1);
  }
  const recovered = await f.step(async () => {
    calls++;
    return observed({ status: "completed" });
  });
  assert.equal(calls, 9);
  assert.equal(
    recovered.result === "changed" && recovered.next.action,
    "finish",
  );
  assert.deepEqual(recovered.recorded, ["hosted: completed"]);
  assert.equal(recovered.hosted, undefined);
  assert.equal((await f.read()).hostedMonitor?.errorCount, 0);
  assert.equal((await f.read()).hostedMonitor?.lastError, undefined);
  assert.equal(launches(), before); // The watcher has its own transport-call log.
});

test("hosted input and valid mismatches fail closed without retrying", async (t) => {
  for (const [label, output] of [
    ["input", { status: "awaiting-user", ready: null }],
    ["head", { head: heads.second }],
    ["artifact", { artifactUrl: `${hostedReceipt.artifactUrl}0` }],
    ["reviewer", { reviewer: "nitro" }],
  ] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const line = await f.step(async () =>
        observed({ status: "completed", ...output }),
      );
      assert.deepEqual(line.recorded, [
        `hosted: ${label === "input" ? "awaiting-user" : "failed"}`,
      ]);
      const gate = label === "input" ? "hosted:awaiting-user" : "hosted:failed";
      assert.equal(line.result, "awaiting-user");
      assert.ok(gateOf(line).includes(gate));
      await assert.rejects(
        fixtureTransition(f.path, "finish", hostedReceipt),
        new RegExp(gate),
      );
      if (label === "input") {
        assert.match(line.notes.join(" "), /Hosted awaiting-user/);
        await assert.rejects(
          fixtureTransition(f.path, "triage", {
            phase: "hosted",
            decisions: [
              { id: gate, action: "dismiss", reason: "Not a finding." },
            ],
          }),
          /Every finding needs one explicit decision/,
        );
        await fixtureTransition(f.path, "waiver", {
          phase: "hosted",
          target: heads.first,
          requestedAction: "finish",
          failedGates: [gate],
          reason: "User accepted the failed evidence for finish only.",
        });
        assert.equal(await nextAction(f), "finish");
        const finished = await fixtureTransition(
          f.path,
          "finish",
          hostedReceipt,
        );
        assert.equal(finished.hosted?.status, "awaiting-user");
      } else
        assert.match(
          (await f.read()).hosted?.evidence ?? "",
          /does not match published head/,
        );
    };
    await t.test(label, verify);
  }
});

test("hosted deadline at commit beats completion and retains transient or unsettled evidence", async (t) => {
  const groupId = 1234;
  t.mock.method(process, "kill", (pid: number, signal: number) => {
    if (pid !== -groupId || signal !== 0) throw new Error("unexpected signal");
    return true;
  });
  for (const result of ["completed", "transient", "unsettled"] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const held = heldProbe();
      f.at(f.deadline - 1);
      const ticking = f.step(held.probe);
      await held.entered;
      f.at(f.deadline);
      if (result === "unsettled")
        held.reject(new UnsettledProbeError("group still present", groupId));
      else
        held.resolve(
          result === "transient"
            ? transientObservation()
            : observed({ status: "completed" }),
        );
      const line = await ticking;
      const state = await f.read();
      assert.equal(line.result === "changed" && line.next.action, "finish");
      assert.ok(line.recorded.includes("hosted: timed-out"));
      assert.match(state.hosted?.evidence ?? "", /no pass inferred/);
      assert.equal(state.hosted?.status, "timed-out");
      assert.equal(state.providerProbe !== undefined, result === "unsettled");
      assert.equal(line.providerProbe !== undefined, result === "unsettled");
      if (result !== "completed")
        assert.match(state.hosted?.evidence ?? "", /last probe error \(1\): /);
      if (result === "transient")
        assert.match(state.hosted?.evidence ?? "", /read-failed/);
    };
    await t.test(result, verify);
  }
});

test("late hosted results cannot land on a newer claim or on an unclaimed gate", async (t) => {
  for (const result of ["completed", "rate-limited", "unclaimed"] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const a = heldProbe();
      const tickA = f.step(a.probe);
      await a.entered;
      const claimA = (await f.read()).providerProbe;
      assert.ok(claimA);
      const overlapping = await f.step(unexpectedProbe);
      assert.deepEqual(overlapping.recorded, []);
      assert.deepEqual(overlapping.providerProbe, {
        host: providerHost,
        expires: claimA.expires,
      });
      f.at(Date.parse(claimA.expires));
      let tokenB: string | undefined;
      const second = await f.step(async () => {
        tokenB = (await f.read()).providerProbe?.token;
        return observed();
      });
      assert.equal(second.providerProbe, undefined);
      const c = heldProbe();
      const tickC = result === "unclaimed" ? undefined : f.step(c.probe);
      if (tickC) await c.entered;
      const claimC = (await f.read()).providerProbe;
      a.resolve(
        result === "rate-limited"
          ? transientObservation("rate-limited")
          : observed({ status: "completed" }),
      );
      await tickA;
      const after = await f.read();
      assert.equal(after.hosted?.status, "waiting");
      assert.equal(after.hostedMonitor?.lastError, undefined);
      assert.equal(after.hostedMonitor?.errorCount, 0);
      assert.deepEqual(after.providerProbe, claimC);
      assert.equal(
        after.providerCooldown !== undefined,
        result === "rate-limited",
      );
      if (tickC) {
        assert.equal(new Set([claimA.token, tokenB, claimC?.token]).size, 3);
        c.resolve(observed({ status: "completed" }));
        assert.deepEqual((await tickC).recorded, ["hosted: completed"]);
        assert.equal((await f.read()).providerProbe, undefined);
      }
    };
    await t.test(result, verify);
  }
});

function priorCooldown(now: number, consecutive = 1, host = providerHost) {
  return {
    host,
    consecutive,
    until: hostedIso(now),
    recordedAt: hostedIso(now - minute),
  };
}

test("a running recovery probe owns its host across timeout until settlement or expiry", async (t) => {
  for (const result of ["rate-limited", "successful-read", "expiry"] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const held = heldProbe();
      f.at(f.deadline - 1);
      await locked(f.path, (state) => {
        state.providerCooldown = priorCooldown(f.now());
      });
      const tickA = f.step(held.probe);
      await held.entered;
      f.at(f.deadline);
      const expired = await f.step(unexpectedProbe);
      assert.deepEqual(expired.recorded, ["hosted: timed-out"]);
      assert.equal(expired.providerCooldown, undefined);
      const claim = (await f.read()).providerProbe;
      assert.ok(claim);
      assert.deepEqual(expired.providerProbe, {
        host: providerHost,
        expires: claim.expires,
      });
      assert.equal(f.watchers().length, 0);
      if (result === "expiry") {
        f.at(Date.parse(claim.expires));
        const line = await f.step(unexpectedProbe);
        assert.equal(line.providerProbe, undefined);
        assert.equal(line.providerCooldown, undefined);
        assert.deepEqual((await f.read()).providerProbe, claim);
        held.reject(new Error("probe failed without known surviving group"));
      } else {
        held.resolve(
          result === "rate-limited"
            ? transientObservation("rate-limited")
            : observed({ status: "completed", artifactRead: true }),
        );
      }
      const late = await tickA;
      assert.deepEqual(late.recorded, []);
      const state = await f.read();
      assert.equal(state.hosted?.status, "timed-out");
      assert.equal(state.hostedMonitor?.errorCount, undefined);
      const line = await f.step(unexpectedProbe);
      assert.equal(line.providerProbe, undefined);
      if (result === "rate-limited") {
        assert.equal(state.providerCooldown?.consecutive, 2);
        assert.deepEqual(line.providerCooldown, {
          host: providerHost,
          until: hostedIso(f.now() + 30 * minute),
        });
      } else {
        assert.equal(line.providerCooldown, undefined);
        if (result === "successful-read")
          assert.equal(state.providerCooldown, undefined);
      }
    };
    await t.test(result, verify);
  }
});

test("429 cooldown uses reset floors and consecutive fallback; deadline takes precedence", async (t) => {
  for (const resetIn of [1, 10]) {
    const verify = async () => {
      const f = await resilienceFixture();
      let calls = 0;
      const limited: Transport = async () => {
        calls++;
        return transientObservation(
          "rate-limited",
          hostedIso(f.now() + resetIn * minute),
        );
      };
      const line = await f.step(limited);
      const until = f.now() + Math.max(5, resetIn + 1) * minute;
      assert.deepEqual(line.providerCooldown, {
        host: providerHost,
        until: hostedIso(until),
      });
      f.at(until - 1);
      assert.deepEqual((await f.step(limited)).recorded, []);
      assert.equal(calls, 1);
      f.at(until);
      assert.equal((await f.step(limited)).hosted?.errorCount, 2);
      assert.equal(calls, 2);
    };
    await t.test(`header +${resetIn}m`, verify);
  }
  const f = await resilienceFixture();
  await locked(f.path, (state) => {
    if (!state.hostedMonitor) throw new Error("Missing fixture monitor");
    state.hostedMonitor.deadline = hostedIso(f.now() + 55 * minute);
  });
  for (const [index, minutes] of [15, 30, 60].entries()) {
    const result = await f.step(async () =>
      transientObservation("rate-limited"),
    );
    const until = f.now() + minutes * minute;
    assert.deepEqual(result.providerCooldown, {
      host: providerHost,
      until: hostedIso(until),
    });
    assert.equal((await f.read()).providerCooldown?.consecutive, index + 1);
    if (index < 2) f.at(until);
  }
  const record = (await f.read()).providerCooldown;
  f.at(f.now() + 10 * minute - 1);
  assert.deepEqual((await f.step(unexpectedProbe)).recorded, []);
  f.at(f.now() + 1);
  const expired = await f.step(unexpectedProbe);
  assert.deepEqual(expired.recorded, ["hosted: timed-out"]);
  assert.deepEqual(expired.providerCooldown, {
    host: record?.host,
    until: record?.until,
  });
  const state = await f.read();
  assert.deepEqual(state.providerCooldown, record);
  assert.match(
    state.hosted?.evidence ?? "",
    /no pass inferred; last probe error \(3\): Probe: rate-limited/,
  );
  assert.deepEqual(
    nextStep(await f.read(), f.now()).providerCooldown,
    expired.providerCooldown,
  );
  assert.equal(f.watchers().length, 0);
});

test("cooldown escalation follows artifactRead, not snapshot status", async (t) => {
  for (const [kind, artifactRead, count, minutes] of [
    ["rate-limited", true, 1, 15],
    ["rate-limited", false, 3, 60],
    ["rate-limited", undefined, 3, 60],
    ["read-failed", true, undefined, 0],
    ["read-failed", false, 2, 0],
    ["invalid", "yes", 2, 0],
  ] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      await locked(f.path, (state) => {
        state.providerCooldown = priorCooldown(f.now(), 2);
      });
      const line = await f.step(async () =>
        kind === "invalid"
          ? observed({ artifactRead })
          : transientObservation(
              kind,
              undefined,
              artifactRead as boolean | undefined,
            ),
      );
      assert.equal(line.result, "unchanged");
      const cooldown = (await f.read()).providerCooldown;
      assert.equal(cooldown?.consecutive, count);
      if (count)
        assert.equal(cooldown?.until, hostedIso(f.now() + minutes * minute));
    };
    await t.test(`${kind}/${artifactRead}`, verify);
  }
  const f = await resilienceFixture();
  const elsewhere = {
    ...priorCooldown(f.now(), 2, "other.example"),
    until: hostedIso(f.now() + minute),
  };
  await locked(f.path, (state) => {
    state.providerCooldown = elsewhere;
  });
  const line = await f.step(async () =>
    observed({ status: "completed", artifactRead: true }),
  );
  assert.deepEqual(line.recorded, ["hosted: completed"]);
  assert.deepEqual((await f.read()).providerCooldown, elsewhere);
  f.at(Date.parse(elsewhere.until));
  assert.equal((await f.step(unexpectedProbe)).providerCooldown, undefined);
  assert.deepEqual((await f.read()).providerCooldown, elsewhere);
});

test("stale hosted evidence cannot clear, shorten, or escalate a newer cooldown", async (t) => {
  for (const stale of [
    "no header",
    "later header",
    "successful read",
  ] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const held = heldProbe();
      const first = f.step(held.probe);
      await held.entered;
      f.at(f.now() + probeClaimMs);
      await f.step(async () =>
        transientObservation("rate-limited", hostedIso(f.now() + 60 * minute)),
      );
      const saved = (await f.read()).providerCooldown;
      assert.ok(saved);
      const later = f.now() + 120 * minute;
      held.resolve(
        stale === "successful read"
          ? observed({ status: "completed", artifactRead: true })
          : transientObservation(
              "rate-limited",
              stale === "later header" ? hostedIso(later) : undefined,
              true,
            ),
      );
      await first;
      assert.deepEqual((await f.read()).providerCooldown, {
        ...saved,
        until:
          stale === "later header" ? hostedIso(later + minute) : saved.until,
      });
    };
    await t.test(stale, verify);
  }
});

test("an unsettled hosted read retains its claim across expiry until its group settles", async (t) => {
  const f = await resilienceFixture();
  const groupId = 1234;
  let present = true;
  t.mock.method(process, "kill", (pid: number, signal: number) => {
    if (pid !== -groupId || signal !== 0) throw new Error("unexpected signal");
    if (!present) throw Object.assign(new Error("no group"), { code: "ESRCH" });
    return true;
  });
  const line = await f.step(async () => {
    throw new UnsettledProbeError("group still present", groupId);
  });
  assert.match(line.hosted?.lastError ?? "", /group still present/);
  assert.ok(line.providerProbe);
  assert.deepEqual(
    (await f.step(unexpectedProbe)).providerProbe,
    line.providerProbe,
  );
  f.at(Date.parse(line.providerProbe.expires));
  const held = await f.step(unexpectedProbe);
  assert.deepEqual(held.recorded, []);
  assert.deepEqual(held.providerProbe, line.providerProbe);
  present = false;
  const retried = await f.step(async () => observed({ status: "completed" }));
  assert.deepEqual(retried.recorded, ["hosted: completed"]);
  assert.equal(retried.providerProbe, undefined);
});

test("continuation and its publication preserve host ownership and cooldown after timeout", async () => {
  const f = await resilienceFixture();
  await locked(f.path, (state) => {
    if (!state.hostedMonitor) throw new Error("Missing fixture monitor");
    state.hostedMonitor.deadline = hostedIso(f.now() + probeClaimMs / 2);
  });
  const held = heldProbe();
  const old = f.step(held.probe);
  await held.entered;
  const claim = (await f.read()).providerProbe;
  assert.ok(claim);
  const continueBatch = (batchId: string) =>
    fixtureTransition(f.path, "continuation", {
      batchId,
      expectedHead: heads.first,
      artifactUrl: hostedReceipt.artifactUrl,
      authorizationSource: "Fixture authorization",
      purpose: "Continue while the host remains reserved",
      allowedPhases: ["implementation"],
    });
  const continueAndPublish = async (batchId: string, deadlineMs: number) => {
    const monitor = (await f.read()).hostedMonitor;
    assert.ok(monitor);
    f.at(Date.parse(monitor.deadline));
    assert.deepEqual((await f.step(unexpectedProbe)).recorded, [
      "hosted: timed-out",
    ]);
    const continued = await continueBatch(batchId);
    assert.equal(continued.hostedMonitor, undefined);
    await f.review("implementation");
    const published = await fixtureTransition(f.path, "publication", {
      ...hostedReceipt,
      deadlineMs,
    });
    assert.deepEqual((await f.step(unexpectedProbe)).recorded, []);
    return [continued, published] as const;
  };
  const [continued, published] = await continueAndPublish(
    "first batch",
    5 * minute,
  );
  for (const state of [continued, published])
    assert.equal(
      nextStep(state, f.now()).providerProbe?.expires,
      claim.expires,
    );
  held.resolve(transientObservation("rate-limited"));
  const late = await old;
  const state = await f.read();
  assert.equal(late.providerProbe, undefined);
  assert.deepEqual(state.hostedMonitor, published.hostedMonitor);
  assert.equal(state.providerCooldown?.consecutive, 1);
  assert.ok(late.providerCooldown);
  for (const stateAfter of await continueAndPublish(
    "second batch",
    55 * minute,
  ))
    assert.deepEqual(stateAfter.providerCooldown, state.providerCooldown);
  f.at(Date.parse(late.providerCooldown.until));
  const completed = await f.step(async () =>
    observed({ status: "completed", artifactRead: true }),
  );
  assert.deepEqual(completed.recorded, ["hosted: completed"]);
  assert.equal((await f.read()).providerCooldown, undefined);
});

async function republishAfterTimeout(
  f: Awaited<ReturnType<typeof resilienceFixture>>,
) {
  f.reportHead(heads.second);
  const movedBase = hex(8);
  await dispatchRepair(
    f.path,
    { phase: "hosted", briefPath: f.repairBrief, targetBase: movedBase },
    f.transport,
  );
  await f.step(unexpectedProbe);
  await fixtureTransition(f.path, "repair", {
    phase: "hosted",
    stage: "complete",
    head: heads.second,
    verification: "Fixture repair evidence.",
  });
  return fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    head: heads.second,
    targetBase: movedBase,
    deadlineMs: 55 * minute,
  });
}

test("republication preserves an active cooldown or an expired cooldown with a live claim", async (t) => {
  for (const kind of ["active", "expired", "held"] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const held = heldProbe();
      const now = Date.now();
      const earlyDeadline = now + 500;
      await locked(f.path, (state) => {
        if (!state.hostedMonitor) throw new Error("Missing fixture monitor");
        state.hostedMonitor.deadline = hostedIso(earlyDeadline);
        state.providerCooldown = priorCooldown(
          kind === "active" ? now + 10 * minute : now - 500,
        );
      });
      f.at(now);
      const old = kind === "held" ? f.step(held.probe) : undefined;
      if (old) await held.entered;
      const prior = (await f.read()).providerCooldown;
      f.at(earlyDeadline);
      assert.deepEqual((await f.step(unexpectedProbe)).recorded, [
        "hosted: timed-out",
      ]);
      const published = await republishAfterTimeout(f);
      if (kind === "expired") {
        assert.equal(published.providerCooldown, undefined);
        return;
      }
      assert.deepEqual(published.providerCooldown, prior);
      assert.deepEqual((await f.step(unexpectedProbe)).recorded, []);
      if (old) {
        assert.ok(nextStep(published, f.now()).providerProbe);
        held.resolve(transientObservation("rate-limited"));
        assert.ok((await old).providerCooldown);
        assert.deepEqual(
          (await f.read()).hostedMonitor,
          published.hostedMonitor,
        );
        assert.equal((await f.read()).providerProbe, undefined);
      }
      f.at(Date.parse((await f.read()).providerCooldown?.until ?? ""));
      const line = await f.step(async () =>
        observed({
          head: heads.second,
          ready: null,
          evidence: "429 again",
          transient: { kind: "rate-limited" },
        }),
      );
      assert.equal(line.hosted?.errorCount, 1);
      assert.equal((await f.read()).providerCooldown?.consecutive, old ? 3 : 2);
    };
    await t.test(kind, verify);
  }
});

test("a 429 that cannot commit twice fails closed and reports the recovery time", async (t) => {
  for (const kind of [
    "lock",
    "save",
    "no header",
    "consecutive",
    "completed",
  ] as const) {
    const verify = async () => {
      const f = await resilienceFixture();
      const held = heldProbe();
      if (kind === "consecutive")
        await locked(f.path, (state) => {
          state.providerCooldown = priorCooldown(f.now());
        });
      const ticking = f.step(held.probe);
      await held.entered;
      const lock = `${f.path}.lock`;
      const blocked =
        kind === "lock" || kind === "completed"
          ? lock
          : `${f.path}.${process.pid}.tmp`;
      const before = await readFile(f.path, "utf8");
      await mkdir(blocked);
      try {
        const retryAt =
          kind === "no header" || kind === "consecutive"
            ? undefined
            : hostedIso(f.now() + 10 * minute);
        const until = retryAt
          ? hostedIso(f.now() + 11 * minute)
          : hostedIso(f.now() + (kind === "consecutive" ? 30 : 15) * minute);
        held.resolve(
          kind === "completed"
            ? observed({ status: "completed" })
            : transientObservation("rate-limited", retryAt),
        );
        await assert.rejects(ticking, (error: Error) => {
          if (kind === "completed") {
            assert.match(error.message, /EEXIST/);
            assert.doesNotMatch(error.message, /HTTP 429/);
          } else
            assert.ok(
              error.message.includes(
                `${providerHost}: HTTP 429 cooldown could not be recorded (${retryAt ?? "no reset header"}); resume at ${until}`,
              ),
            );
          return true;
        });
        assert.equal(await readFile(f.path, "utf8"), before);
        if (kind !== "completed") {
          let reads = 0;
          await assert.rejects(
            f.step(async () => {
              reads++;
              return observed();
            }),
            /EEXIST|EISDIR/,
          );
          assert.equal(reads, 0);
        }
      } finally {
        await rmdir(blocked);
      }
      const after = await f.step(unexpectedProbe);
      assert.deepEqual(after.recorded, []);
      assert.ok(after.providerProbe);
    };
    await t.test(kind, verify);
  }
});

test("an unrecorded 429 outranks an earlier consult save failure", async (t) => {
  const f = await resilienceFixture();
  await dispatchConsult(
    f.path,
    { briefPath: f.artifactPath, roles: ["consult-primary"] },
    f.transport,
  );
  const retryAt = hostedIso(f.now() + 10 * minute);
  const resume = hostedIso(f.now() + 11 * minute);
  const workerSave = Promise.withResolvers<undefined>();
  const attempts: string[] = [];
  const original = fs.writeFile;
  const save = t.mock.method(
    fs,
    "writeFile",
    async (...args: Parameters<typeof original>) => {
      const [path, data] = args;
      if (path === `${f.path}.${process.pid}.tmp`) {
        const state = JSON.parse(String(data)) as Workflow;
        if (state.consult?.sessions["consult-primary"]?.status === "complete") {
          attempts.push("consult");
          workerSave.resolve(undefined);
          throw new Error("consult save failed");
        }
        if (state.providerCooldown) {
          attempts.push("cooldown");
          throw new Error("cooldown save failed");
        }
      }
      return original(...args);
    },
  );
  syncBuiltinESMExports();
  try {
    await assert.rejects(
      f.step(async () => {
        await workerSave.promise;
        return transientObservation("rate-limited", retryAt);
      }),
      {
        message: `${providerHost}: HTTP 429 cooldown could not be recorded (${retryAt}); resume at ${resume}; Error: cooldown save failed`,
      },
    );
    assert.deepEqual(attempts, ["consult", "cooldown", "cooldown"]);
    assert.equal((await f.read()).providerCooldown, undefined);
  } finally {
    save.mock.restore();
    syncBuiltinESMExports();
  }
});

test("a 429 is retained when the second state commit can take the lock", async () => {
  const f = await resilienceFixture();
  const held = heldProbe();
  const ticking = f.step(held.probe);
  await held.entered;
  const lock = `${f.path}.lock`;
  await mkdir(lock);
  held.resolve(transientObservation("rate-limited"));
  await delay(3_000);
  await rmdir(lock);
  const line = await ticking;
  assert.ok(line.providerCooldown);
  assert.equal(line.providerProbe, undefined);
  assert.equal((await f.read()).providerCooldown?.consecutive, 1);
});

async function hangingProbe(dir: string) {
  const script = join(dir, "provider");
  const pidPath = join(dir, "provider.pid");
  await writeFile(
    script,
    `#!/bin/sh\necho $$ > '${pidPath}'\nexec /bin/sleep 600\n`,
    { mode: 0o700 },
  );
  const argv = [
    process.execPath,
    "-e",
    `require("node:child_process").spawnSync(${JSON.stringify(script)})`,
  ];
  return {
    argv,
    pid: async () => Number((await readFile(pidPath, "utf8")).trim()),
  };
}

test("real probe cap kills the process group and settles before releasing the claim", async () => {
  assert.ok(snapshotBudgetMs + 5_000 <= probeCapMs);
  assert.equal(probeClaimMs, probeCapMs + 30_000);
  const dir = await mkdtemp(join(tmpdir(), "hosted-cap-"));
  const capped = await hangingProbe(dir);
  await assert.rejects(readProbe(capped.argv, 750), (error: Error) => {
    assert.match(error.message, /Hosted probe timed out/);
    assert.ok(!(error instanceof UnsettledProbeError));
    return true;
  });
  const cappedPid = await capped.pid();
  assert.throws(() => process.kill(cappedPid, 0), { code: "ESRCH" });
  const f = await hostedGateFixture("waiting");
  const throughTick = await hangingProbe(f.dir);
  await locked(f.path, (state) => {
    state.hostedMonitor = {
      probeCommand: throughTick.argv,
      deadline: hostedIso(Date.now() + 950),
    };
  });
  const line = await f.step(f.transport, readProbe);
  assert.ok(line.recorded.includes("hosted: timed-out"));
  assert.equal(line.providerProbe, undefined);
  const state = await f.read();
  assert.equal(state.providerProbe, undefined);
  assert.equal(state.hosted?.status, "timed-out");
  const tickPid = await throughTick.pid();
  assert.throws(() => process.kill(tickPid, 0), { code: "ESRCH" });
});

test("a real provider child surviving the probe leader holds the claim across expiry and hosted timeout", async () => {
  const f = await resilienceFixture();
  const pidPath = join(f.dir, "probe-group.pid");
  await locked(f.path, (state) => {
    if (!state.hostedMonitor) throw new Error("expected hosted monitor");
    state.hostedMonitor.probeCommand = [
      process.execPath,
      "-e",
      `require("node:fs").writeFileSync(${JSON.stringify(pidPath)}, String(process.pid));
       require("node:child_process").spawn("/bin/sleep", ["10"], { stdio: "ignore" }).unref();`,
    ];
  });
  try {
    const unsettled = await f.step(readProbe);
    assert.match(
      unsettled.hosted?.lastError ?? "",
      /process group still exists/,
    );
    assert.ok(unsettled.providerProbe);
    f.at(Date.parse(unsettled.providerProbe.expires) + 1);
    const afterExpiry = await f.step(unexpectedProbe);
    assert.deepEqual(afterExpiry.recorded, []);
    assert.deepEqual(afterExpiry.providerProbe, unsettled.providerProbe);
    f.at(f.deadline);
    const timedOut = await f.step(unexpectedProbe);
    assert.deepEqual(timedOut.recorded, ["hosted: timed-out"]);
    assert.deepEqual(timedOut.providerProbe, unsettled.providerProbe);
    assert.equal(f.watchers().length, 0);
  } finally {
    const groupId = Number(await readFile(pidPath, "utf8").catch(() => ""));
    if (groupId > 0) {
      try {
        process.kill(-groupId, "SIGKILL");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
      }
    }
  }
});

test("terminal gate disposition rejects an A-to-B stale waiver and consumes an exact-current deployment waiver", async () => {
  const f = await fixture();
  await f.review("planning");
  f.reportHead(heads.headA);
  await f.accept("No planning findings.");
  await dispatchFixtureReview(
    f.path,
    {
      phase: "implementation",
      artifactPath: f.artifactPath,
      head: heads.headA,
    },
    f.transport,
  );
  await f.step(
    withReviewOutcome(f.transport, "diff-review", {
      status: "finding",
      evidence: "One repair and one user-owned risk decision remain.",
      findings: [
        { id: "repair", evidence: "The implementation needs a repair." },
        {
          id: "risk",
          evidence: "Deployment requires explicit risk acceptance.",
        },
      ],
    }),
  );
  const decisions = [
    {
      id: "review-correctness:diff-review:repair",
      action: "fix" as const,
      reason: "Repair in the one authorized batch.",
    },
    {
      id: "review-correctness:diff-review:risk",
      action: "question" as const,
      reason: "Only the user can accept this deployment risk.",
    },
  ];
  const riskGates = decisions
    .filter((decision) => decision.action === "question")
    .map((decision) => decision.id);
  const actionGates = decisions.map((decision) => decision.id);
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions,
  });
  await fixtureTransition(f.path, "waiver", {
    phase: "implementation",
    target: heads.headA,
    requestedAction: "deployment",
    failedGates: actionGates,
    reason: "Deploy head A despite the named repair and risk gates.",
  });
  const headA = await f.read();
  assert.doesNotThrow(() =>
    assertActionGateDisposition(
      headA,
      "implementation",
      "deployment",
      heads.headA,
    ),
  );
  await fixtureTransition(f.path, "waiver", {
    phase: "implementation",
    target: heads.headA,
    requestedAction: "publication",
    failedGates: riskGates,
    reason: "Permit the one repair batch despite the user-owned risk gates.",
  });
  await f.repair(
    "implementation",
    heads.headB,
    "Focused behavior regression passes.",
  );
  const repaired = await f.read();
  assert.throws(
    () =>
      assertActionGateDisposition(
        repaired,
        "implementation",
        "deployment",
        heads.headB,
      ),
    /Action target differs/,
  );
  await continuation(f.path, await continuationInput(f, "implementation"));
  await f.review("implementation");
  const reviewed = await f.read();
  assert.equal(reviewed.rounds.implementation?.head, heads.headB);
  assert.throws(
    () =>
      assertActionGateDisposition(
        reviewed,
        "implementation",
        "deployment",
        heads.headA,
      ),
    /Action target differs/,
  );
  assert.doesNotThrow(() =>
    assertActionGateDisposition(
      reviewed,
      "implementation",
      "deployment",
      heads.headB,
    ),
  );
});

test("large plan, implementation and handoff use private snapshots with bounded argv", async () => {
  const f = await fixture();
  const large = "Source evidence.\n".repeat(20_000);
  assert.ok(Buffer.byteLength(large) > 200 * 1024);
  const transport: Transport = async (args, timeout, env) => {
    if (args[0] === "run") {
      assert.ok(Buffer.byteLength(args.join("\0")) < 8 * 1024);
      assert.ok(!args.join("\0").includes(large));
      await writeFile(f.artifactPath, "Original changed after reservation.");
    }
    return f.transport(args, timeout, env);
  };
  const verify = async (
    snapshot: { path: string; sha256: string },
    content: string,
  ) => {
    assert.equal(await readFile(snapshot.path, "utf8"), content);
    assert.equal(
      snapshot.sha256,
      createHash("sha256").update(content).digest("hex"),
    );
    assert.equal((await stat(snapshot.path)).mode & 0o777, 0o400);
    assert.equal((await stat(dirname(snapshot.path))).mode & 0o777, 0o700);
  };
  const review = async (phase: "planning" | "implementation") => {
    const content = `${phase}\n${large}`;
    await writeFile(f.artifactPath, content);
    await dispatchFixtureReview(
      f.path,
      { phase, artifactPath: f.artifactPath, head: heads.first },
      transport,
    );
    const round = (await f.read()).rounds[phase];
    assert.ok(round);
    await verify(round.artifact, content);
    await verify(round.lenses, JSON.stringify((await f.read()).lenses[phase]));
    await f.step(transport);
    await fixtureTransition(f.path, "triage", { phase, decisions: [] });
  };
  await review("planning");
  // Handoff needs the reviewed plan back in place; the brief is a separate file.
  await writeFile(f.artifactPath, `planning\n${large}`);
  const brief = `Accepted implementation brief\n${large}`;
  const planResolution = `Plan decisions\n${large}`;
  const briefPath = join(f.dir, "implementation-brief.md");
  await writeFile(briefPath, brief);
  await handoff(f.path, { briefPath, planResolution }, transport);
  const handed = (await f.read()).handoff;
  assert.ok(handed);
  await verify(handed.brief, brief);
  await verify(handed.planResolution, planResolution);
  await f.step(transport);
  await review("implementation");
  assert.equal(f.calls.filter((args) => args[0] === "run").length, 11);
  await assert.rejects(
    handoff(f.path, { briefPath: f.artifactPath, planResolution }, transport),
    /already dispatched/,
  );
});

const runs = (f: { calls: string[][] }) =>
  f.calls.filter((args) => args[0] === "run").length;

const workerStops = (f: { calls: string[][] }, id: string) =>
  f.calls.filter((args) => args[0] === "kill" && args.at(-1) === id).length;

function assertStoppedOnce(
  f: { calls: string[][]; sessions: Map<string, FakeTerminal> },
  id: string,
) {
  assert.equal(workerStops(f, id), 1, id);
  assert.equal(f.sessions.get(id)?.status, "closed", id);
}

test("pi-workflow: concurrent ticks save the verified report before stopping its terminal once", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  const worker = (await f.read()).handoff;
  assert.ok(worker?.agentId);
  const replyBefore = await f.transport([sessionCommand, worker.session], 1000);
  const atStop: Workflow["handoff"][] = [];
  const bothReading = Promise.withResolvers<undefined>();
  let readers = 0;
  const transport: Transport = async (args, timeout, env) => {
    if (args[0] === sessionCommand && args[1] === worker.session) {
      if (++readers === 2) bothReading.resolve(undefined);
      await bothReading.promise;
    }
    if (args[0] === "kill" && args.at(-1) === worker.agentId)
      atStop.push((await f.read()).handoff);
    return f.transport(args, timeout, env);
  };
  const ticks = await Promise.all([f.step(transport), f.step(transport)]);
  assert.deepEqual(
    ticks.flatMap((tick) => tick.recorded),
    [`handoff: complete at ${heads.first}`],
  );
  assert.equal(atStop.length, 1);
  assert.equal(atStop[0]?.status, "complete");
  assert.equal(atStop[0]?.report?.head, heads.first);
  const ended = JSON.parse(
    await f.transport(["get", "--json", worker.agentId], 1000),
  );
  assert.equal(ended.state, "exited");
  assert.equal(
    await f.transport([sessionCommand, worker.session], 1000),
    replyBefore,
  );
  const again = await f.step(transport);
  assert.deepEqual(again.recorded, []);
  assert.equal(again.result === "changed" && again.next.action, "review");
  assert.equal(atStop.length, 1);
  assert.ok(
    !f.calls.some((args) => args[0] === "rm" && args.at(-1) === worker.agentId),
  );
});

test("pi-workflow: a handoff that fails in tick stays live for a corrected report and adoption", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  const agentId = (await f.read()).handoff?.agentId;
  assert.ok(agentId);
  f.replies.set(agentId, "AX_REPORT_BEGIN{}AX_REPORT_END");

  assert.match(gateOf(await f.step()), /handoff failed;.*`tick`.*`adopt`/);
  assert.equal((await f.read()).handoff?.status, "failed");
  assert.equal(workerStops(f, agentId), 0);
  assert.equal(f.sessions.get(agentId)?.status, "idle");

  f.replies.set(agentId, reportEnvelope(implementerReport(heads.first)));
  const adopted = await adopt(
    f.path,
    { worker: "handoff", agentId, branch: "feature", head: heads.first },
    f.transport,
    worktrees.get(f.path),
  );
  assert.equal(adopted.handoff?.status, "complete");
  assert.equal(adopted.handoff?.report?.head, heads.first);
  assertStoppedOnce(f, agentId);
});

test("pi-workflow: a degraded report remains recorded when stopping its terminal fails", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const id = (await f.read()).rounds.planning?.reviews["review-correctness"]
    .agentId;
  assert.ok(id);
  const terminal = f.sessions.get(id);
  assert.ok(terminal);
  f.replies.set(id, "Malformed report");
  terminal.status = "error";
  const atStop: (string | undefined)[] = [];
  const transport: Transport = async (args, timeout, env) => {
    if (args[0] === "kill" && args.at(-1) === id) {
      atStop.push(
        (await f.read()).rounds.planning?.reviews["review-correctness"].status,
      );
      throw notFound(id);
    }
    return f.transport(args, timeout, env);
  };
  assert.equal(actionOf(await f.step(transport)), "retry-launch");
  const report = (await f.read()).rounds.planning?.reviews[
    "review-correctness"
  ];
  assert.equal(report?.status, "degraded");
  assert.match(report?.error ?? "", /Malformed|report|envelope/i);
  assert.equal(actionOf(await f.step(transport)), "retry-launch");
  assert.deepEqual(
    (await f.read()).rounds.planning?.reviews["review-correctness"],
    report,
  );
  assert.deepEqual(atStop, ["degraded"]);
});

test("pi-workflow contract retains worker evidence after post-record stops", () => {
  const contract = read(
    "skills/herdr-orchestration/references/workflow.md",
  ).replace(/\s+/g, " ");
  assert.match(contract, /`--outlive-parent`, so in-flight workers survive/);
  assert.match(
    contract,
    /After a worker outcome is saved, the winning recorder makes one best-effort `hc kill`/,
  );
  assert.match(contract, /The terminal row and session JSONL are retained/);
  assert.match(
    contract,
    /After saving an adoption, the runner makes one best-effort stop for the quiet, live adopted terminal/,
  );
});

test("GREEN pi-workflow: ticks carry an unattended run from implementation report to triage", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  const reported = await f.step();
  assert.deepEqual(reported.recorded, [`handoff: complete at ${heads.first}`]);
  assert.equal(reported.result, "changed");
  assert.equal(reported.result === "changed" && reported.next.action, "review");
  assert.deepEqual(reported.watcher, { status: "stopped" });
  assert.ok((await f.read()).handoff?.report);
  await dispatchFixtureReview(
    f.path,
    {
      phase: "implementation",
      artifactPath: f.artifactPath,
      head: heads.first,
    },
    f.transport,
  );
  const launches = runs(f);
  const reviewed = await f.step();
  assert.equal(reviewed.recorded.length, 5);
  assert.equal(reviewed.result === "changed" && reviewed.next.action, "triage");
  assert.equal(runs(f), launches);
  assert.equal(f.watchers().length, 0);
  for (const id of f.sessions.keys()) assertStoppedOnce(f, id);
  assert.equal(workerStops(f, orchestrator.terminalId), 0);
});

test("GREEN pi-workflow: a tick with busy workers is quiet and never dispatches", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  for (const session of f.sessions.values()) session.status = "running";
  const launches = runs(f);
  const quiet = await f.step();
  assert.deepEqual(quiet, {
    result: "unchanged",
    inFlight: [
      "planning:review-correctness",
      "planning:review-quality",
      "planning:review-architecture",
      "planning:review-simplification",
      "planning:review-contract",
    ],
    recorded: [],
    notes: [],
    watcher: { status: "started", generation: 1 },
  });
  assert.equal(runs(f), launches);
  for (const id of f.sessions.keys()) assert.equal(workerStops(f, id), 0);
  assert.match(
    tickPrompt(f.path, await f.read()),
    /When the result is `unchanged`, end the turn with no user-visible message/,
  );
});

test("GREEN pi-workflow: a state with stale orchestrator herdr labels launches no herdr label, and a rebind drops them", async () => {
  const f = await fixture();
  const stale = await f.read();
  stale.orchestrator = {
    id: orchestrator.terminalId,
    labels: { "herdr.space": "stale", "herdr.tab": "stale" },
  } as Workflow["orchestrator"];
  await writeFile(f.path, JSON.stringify(stale));
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const launches = f.calls.filter((args) => args[0] === "run");
  assert.equal(launches.length, 5);
  for (const args of launches) assert.deepEqual(herdrLabels(args), []);
  for (const session of f.sessions.values()) session.status = "running";
  const quiet = await f.step();
  assert.deepEqual(quiet.watcher, { status: "started", generation: 1 });
  const [started] = f.watcherCalls.filter((args) => args[0] === "run");
  assert.deepEqual(herdrLabels(started), []);
  // The next dispatch rebinds the orchestrator, replacing the whole stale object.
  await bindOrchestrator(f.path, orchestrator.terminalId, f.transport);
  assert.deepEqual((await f.read()).orchestrator, {
    id: orchestrator.terminalId,
  });
});

test("GREEN pi-workflow: one watcher on the caller is started, kept, replaced after loss, a caller change, retirement, or 12 hours, and stopped when nothing is in flight", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  for (const session of f.sessions.values()) session.status = "running";
  await Promise.all([f.step(), f.step(), f.step()]);
  assert.equal(f.watchers().length, 1);
  assert.equal(f.maxWatchers(), 1);
  const first = (await f.read()).watcher;
  assert.equal(first?.generation, 1);
  assert.equal(first?.parent, orchestrator.terminalId);
  assert.ok((await f.read()).lastTickAt);
  // The watcher runs in the scratch folder as the orchestrator's child and dies with it.
  const [started] = f.watcherCalls.filter((args) => args[0] === "run");
  assert.equal(started[started.indexOf("--cwd") + 1], f.dir);
  assert.equal(started[started.indexOf("--parent") + 1], "t0");
  for (const label of ["ax.role=watcher", "ax.generation=1"])
    assert.ok(started.includes(label), label);
  assert.deepEqual(herdrLabels(started), []);
  for (const flag of ["--rm", "--no-notify"])
    assert.ok(started.includes(flag), flag);
  assert.ok(!started.includes("--outlive-parent"));
  assert.match(started.at(-4) ?? "", /watch\.ts$/);
  assert.deepEqual(started.slice(-3), [f.path, "t0", "1"]);
  // Workers outlive the orchestrator, and herdr-core types no note about them into it.
  for (const role of ["implementer", "review-correctness"]) {
    const worker = f.calls.find(
      (args) => args[0] === "run" && args.includes(`ax.role=${role}`),
    );
    assert.ok(worker?.includes("--outlive-parent"), role);
    assert.ok(worker?.includes("--no-notify"), role);
  }

  const old = () => Date.now() + 13 * 60 * 60_000;
  const replaced = await syncWatcher(
    f.path,
    orchestrator.terminalId,
    f.transport,
    old,
  );
  assert.deepEqual(replaced, {
    status: "started",
    generation: 2,
    reason: "watcher older than 12 hours",
  });
  assert.equal(f.watchers().length, 1);
  assert.equal(f.maxWatchers(), 1);
  // The stop generation silences every older watcher before the replacement starts.
  assert.equal(
    (await readFile(join(f.dir, "watcher-stop"), "utf8")).trim(),
    "2",
  );

  // A failed start leaves no live watcher, and the next tick starts one.
  await assert.rejects(
    syncWatcher(
      f.path,
      orchestrator.terminalId,
      async (args, timeout, env) => {
        if (args[0] === "run") throw new Error("hc core unavailable");
        return f.transport(args, timeout, env);
      },
      () => Date.now() + 26 * 60 * 60_000,
    ),
    /hc core unavailable/,
  );
  assert.equal(f.watchers().length, 0);
  const restarted = await f.step();
  assert.equal(restarted.result, "unchanged");
  assert.equal(
    restarted.watcher.status === "started" && restarted.watcher.reason,
    "no live watcher",
  );
  assert.equal(f.watchers().length, 1);

  assert.equal(
    await watcherStatus(
      f.path,
      await f.read(),
      () => Date.now() + 25 * 60 * 60_000,
    ),
    "expired",
  );
  assert.equal(await watcherStatus(f.path, await f.read()), "watching");
  await assert.rejects(
    syncWatcher(f.path, undefined, f.transport),
    /HC_TERMINAL_ID/,
  );
  const changed = await syncWatcher(f.path, "t9", f.transport);
  assert.equal(
    changed.status === "started" && changed.reason,
    "orchestrator terminal changed",
  );
  await f.step();
  assert.equal((await f.read()).watcher?.parent, orchestrator.terminalId);

  // A watcher that hung up while current leaves a marker; status reports it and the next tick replaces it.
  const current = (await f.read()).watcher;
  assert.ok(current);
  const marker: RetiringMarker = {
    generation: current.generation,
    terminal: current.terminal,
    recoveryPending: true,
  };
  await writeFile(
    join(f.dir, `watcher-retiring-${current.generation}.json`),
    JSON.stringify(marker),
  );
  assert.equal(
    await watcherStatus(f.path, await f.read()),
    "missing (recovery pending)",
  );
  const recovered = await f.step();
  assert.equal(
    recovered.watcher.status === "started" && recovered.watcher.reason,
    "watcher retired with recovery pending",
  );
  assert.equal(f.watchers().length, 1);
  assert.equal(f.maxWatchers(), 1);

  const generation = (await f.read()).watcher?.generation ?? 0;
  for (const session of f.sessions.values()) session.status = "idle";
  const stopped = await f.step();
  assert.deepEqual(stopped.watcher, { status: "stopped" });
  assert.equal(f.watchers().length, 0);
  assert.equal((await f.read()).watcher, undefined);
  assert.equal(await watcherStatus(f.path, await f.read()), "idle");
  assert.equal(
    (await readFile(join(f.dir, "watcher-stop"), "utf8")).trim(),
    String(generation + 1),
  );
});

// Scripts one watcher against a fixture workflow with its handoff in flight, on a manual clock.
async function watcherRun(
  options: {
    orchestrator?: () => string;
    refuseSend?: () => boolean;
    nonce?: () => string | undefined;
  } = {},
) {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  for (const session of f.sessions.values()) session.status = "running";
  await f.step();
  const state = await f.read();
  const worker = state.handoff?.agentId ?? "";
  assert.ok(worker);
  let clock = Date.parse(state.lastTickAt ?? "");
  const sends: WakeRequest[] = [];
  const hc: string[][] = [];
  const markers: RetiringMarker[] = [];
  let stop = 0;
  const watcher = createWatcher(
    { state: f.path, orchestrator: "t0", generation: 1 },
    {
      readNonce: async () => (options.nonce ? options.nonce() : "nonce-1"),
      writeRequest: async (_state, request) => {
        if (options.refuseSend?.()) throw new Error("EACCES");
        sends.push(request);
      },
      hc: async (args) => {
        hc.push(args);
        if (args.at(-1) === "t0")
          return JSON.stringify({
            state: "live",
            status: { state: options.orchestrator?.() ?? "working" },
          });
        return JSON.stringify({ state: "live", status: { state: "done" } });
      },
      now: () => clock,
      readState: async () => structuredClone(state),
      readStop: async () => stop,
      writeRetiring: async (marker) => {
        markers.push(marker);
      },
      terminal: "t8",
    },
  );
  const event = (terminal: string, type: string, status?: string) =>
    watcher.onLine(
      JSON.stringify({
        jsonrpc: "2.0",
        method: "event",
        params: {
          terminal,
          type,
          data: status ? { status: { state: status } } : {},
        },
      }),
    );
  // Advances the clock in one-second steps, as the watcher process does.
  const advance = async (ms: number) => {
    for (const end = clock + ms; clock < end;) {
      clock += 1000;
      const ended = await watcher.step();
      if (ended) return ended;
    }
    return undefined;
  };
  return {
    f,
    state,
    worker,
    sends,
    hc,
    markers,
    watcher,
    event,
    advance,
    consume: () => {
      state.lastTickAt = new Date(clock).toISOString();
    },
    stopAt: (generation: number) => {
      stop = generation;
    },
  };
}

test("RED pi-workflow: worker changes and an interval during one long orchestrator turn queue exactly one tick prompt", async () => {
  const w = await watcherRun();
  await w.event(w.worker, "status", "done");
  await w.event(w.worker, "turn");
  await w.advance(4000);
  assert.equal(w.sends.length, 0, "a burst coalesces for five seconds");
  await w.advance(2000);
  assert.equal(w.sends.length, 1);
  const [send] = w.sends;
  assert.deepEqual(
    { ...send, prompt: undefined },
    {
      workflow: w.state.workflowId,
      nonce: "nonce-1",
      generation: 1,
      n: 1,
      prompt: undefined,
    },
  );
  assert.match(send.prompt, /^AX orchestration tick\. Run `node /);
  // Nothing is typed into any terminal.
  assert.ok(w.hc.every((args) => args[0] === "get"));
  // The orchestrator is still in its turn: further changes and the interval send nothing more.
  await w.event(w.worker, "status", "blocked");
  await w.advance(10_000);
  await w.event(w.worker, "finished");
  await w.advance(watchIntervalMs + 10_000);
  assert.equal(w.sends.length, 1);
  // Unrelated terminals and the orchestrator's own turns are not worker changes.
  await w.event("t42", "turn");
  await w.event("t0", "turn");
  // An unconsumed prompt counts as dropped after 15 minutes.
  await w.advance(10 * 60_000);
  assert.equal(w.sends.length, 2);
  // Once a tick consumes the prompt, the next change sends again.
  w.consume();
  await w.event(w.worker, "status", "error");
  await w.advance(6000);
  assert.equal(w.sends.length, 3);
});

test("pi-workflow: a stopped worker's finish event does not wake the watcher or retry the worker", async () => {
  const w = await watcherRun();
  await dispatchConsult(
    w.f.path,
    { briefPath: w.f.artifactPath, roles: ["consult-primary"] },
    w.f.transport,
  );
  const consult = consultAgent(await w.f.read(), "consult-primary");
  const consultTerminal = w.f.sessions.get(consult);
  const handoffTerminal = w.f.sessions.get(w.worker);
  assert.ok(consultTerminal && handoffTerminal);
  consultTerminal.status = "running";
  handoffTerminal.status = "idle";
  const completion = await w.f.step();
  assert.deepEqual(completion.recorded, [
    `handoff: complete at ${heads.first}`,
  ]);
  assertStoppedOnce(w.f, w.worker);
  Object.assign(w.state, await w.f.read());
  assert.deepEqual([...watchedAddresses(w.state)], [consult]);
  const launches = runs(w.f);
  await w.event(w.worker, "finished");
  await w.advance(6000);
  assert.deepEqual(w.sends, []);
  assert.equal(actionOf(await w.f.step()), "review");
  assert.equal(runs(w.f), launches);
  assertStoppedOnce(w.f, w.worker);
});

test("GREEN pi-workflow: a person who restarts Pi in the orchestrator terminal keeps automatic ticks bound to the new session nonce", async () => {
  let nonce: string | undefined = "nonce-1";
  const w = await watcherRun({ nonce: () => nonce });
  await w.event(w.worker, "turn");
  await w.advance(6000);
  assert.deepEqual(
    w.sends.map((request) => request.nonce),
    ["nonce-1"],
  );
  w.consume();
  // Between sessions no nonce is readable, so no request is written and the tick stays owed.
  nonce = undefined;
  await w.event(w.worker, "turn");
  await w.advance(6000);
  assert.equal(w.sends.length, 1);
  // The restarted Pi wrote a fresh nonce; the watcher re-reads it before its next request.
  nonce = "nonce-2";
  await w.event("t0", "status", "idle");
  await w.advance(6000);
  assert.deepEqual(
    w.sends.map((request) => request.nonce),
    ["nonce-1", "nonce-2"],
  );
});

test("GREEN pi-workflow: the watcher skips a periodic prompt within the interval of the last tick and sends one after it", async () => {
  const w = await watcherRun();
  await w.advance(watchIntervalMs / 2);
  w.consume();
  await w.advance(watchIntervalMs / 2 + 1000);
  assert.equal(w.sends.length, 0);
  await w.advance(watchIntervalMs);
  assert.equal(w.sends.length, 1);
  // The prompt carries the effective standing orders read from the state at send time.
  assert.match(w.sends[0].prompt, /Standing orders/);
});

test("RED pi-workflow: the watcher never types into a blocked orchestrator and sends once it unblocks", async () => {
  let orchestratorState = "blocked";
  let refuse = false;
  const w = await watcherRun({
    orchestrator: () => orchestratorState,
    refuseSend: () => refuse,
  });
  await w.event(w.worker, "turn");
  await w.advance(watchIntervalMs + 60_000);
  assert.equal(w.sends.length, 0);
  // A status change on the orchestrator other than blocked releases the owed prompt.
  orchestratorState = "idle";
  await w.event("t0", "status", "idle");
  await w.advance(6000);
  assert.equal(w.sends.length, 1);
  // A request that cannot be written stays owed.
  w.consume();
  refuse = true;
  await w.event(w.worker, "turn");
  await w.advance(6000);
  assert.equal(w.sends.length, 1);
  refuse = false;
  await w.event("t0", "status", "working");
  await w.advance(6000);
  assert.equal(w.sends.length, 2);
  assert.deepEqual(
    w.sends.map((request) => request.n),
    [1, 3],
  );
  assert.ok(w.hc.every((args) => args[0] === "get"));
});

test("RED pi-workflow: a watcher stops at a newer stop generation and its lifetime, and a hang-up leaves a retiring marker", async () => {
  const stopped = await watcherRun();
  stopped.stopAt(1);
  assert.equal(await stopped.advance(2000), undefined);
  stopped.stopAt(2);
  assert.equal(await stopped.advance(2000), "stopped");
  assert.equal(await stopped.watcher.retire(), "stopped");
  assert.deepEqual(stopped.markers, []);

  const expired = await watcherRun();
  expired.consume();
  assert.equal(await expired.advance(25 * 60 * 60_000), "expired");

  const retired = await watcherRun();
  assert.equal(await retired.watcher.retire(), "retired");
  assert.deepEqual(retired.markers, [{ generation: 1, terminal: "t8" }]);
  assert.equal(retired.sends.length, 1);

  const pending = await watcherRun({ orchestrator: () => "blocked" });
  assert.equal(await pending.watcher.retire(), "recovery-pending");
  assert.deepEqual(pending.markers.at(-1), {
    generation: 1,
    terminal: "t8",
    recoveryPending: true,
  });
  assert.equal(pending.sends.length, 0);
});

test("RED pi-workflow: while the event stream is down the watcher polls watched workers and reopens the stream with backoff", async () => {
  const w = await watcherRun();
  let status = "working";
  let clock = Date.parse(w.state.lastTickAt ?? "");
  const polled = createWatcher(
    { state: w.f.path, orchestrator: "t0", generation: 1 },
    {
      readNonce: async () => "nonce-1",
      writeRequest: async (_state, request) => {
        w.sends.push(request);
      },
      hc: async (args) => {
        return JSON.stringify({
          state: "live",
          status: { state: args.at(-1) === "t0" ? "idle" : status },
          turn: status === "done" ? 2 : 1,
        });
      },
      now: () => clock,
      readState: async () => structuredClone(w.state),
      readStop: async () => 0,
      writeRetiring: async () => {},
      terminal: "t8",
    },
  );
  const advance = async (ms: number) => {
    for (const end = clock + ms; clock < end;) {
      clock += 1000;
      await polled.step();
    }
  };
  polled.setPolling(true);
  await advance(20_000);
  assert.equal(w.sends.length, 0);
  status = "done";
  await advance(25_000);
  assert.equal(w.sends.length, 1);

  const slept: number[] = [];
  const polling: boolean[] = [];
  const lines: string[] = [];
  let opened = 0;
  let opens = 0;
  await followEvents(
    () => {
      opens++;
      if (opens <= 2) throw new Error("hc events unavailable");
      return (async function* () {
        yield `${opens}`;
      })();
    },
    {
      onOpen: async () => {
        opened++;
      },
      onLine: async (line) => {
        lines.push(line);
      },
      setPolling: (value) => {
        polling.push(value);
      },
    },
    async (ms) => {
      slept.push(ms);
    },
    () => opens < 4,
  );
  assert.deepEqual(lines, ["3", "4"]);
  assert.deepEqual(slept, [1000, 2000, 1000]);
  assert.deepEqual(polling, [true, true, false, true, false]);
  // Each stream that opens runs one catch-up sweep.
  assert.equal(opened, 2);
});

test("RED pi-workflow: a worker that finished before the watcher's stream opened still queues one tick prompt", async () => {
  const w = await watcherRun();
  // The scripted worker already reports done, as reviewers finishing during their own dispatch do.
  await w.watcher.onOpen();
  await w.advance(6000);
  assert.equal(w.sends.length, 1);
  assert.ok(w.hc.some((args) => args[0] === "get" && args.at(-1) === w.worker));
  // A busy worker at stream open is not a change.
  const busy = await watcherRun();
  const quiet = createWatcher(
    { state: busy.f.path, orchestrator: "t0", generation: 1 },
    {
      readNonce: async () => "nonce-1",
      writeRequest: async (_state, request) => {
        busy.sends.push(request);
      },
      hc: async () =>
        JSON.stringify({ state: "live", status: { state: "working" } }),
      now: () => Date.parse(busy.state.lastTickAt ?? "") + 6000,
      readState: async () => structuredClone(busy.state),
      readStop: async () => 0,
      writeRetiring: async () => {},
      terminal: "t8",
    },
  );
  await quiet.onOpen();
  await quiet.step();
  assert.equal(busy.sends.length, 0);
});

test("RED pi-workflow: a session JSONL with a truncated trailing line yields the last complete reply, and earlier damage fails closed", async () => {
  const header = JSON.stringify({ type: "session", version: 3, id: "t1" });
  const reply = sessionLine("assistant", "Complete reply.");
  const cut = sessionLine("assistant", "Cut short").slice(0, 30);
  const jsonl =
    (text: string): Transport =>
    async (args) => {
      assert.deepEqual(args, [sessionCommand, "/s.jsonl"]);
      return text;
    };
  assert.equal(
    await lastReply("/s.jsonl", jsonl(`${header}\n${reply}\n${cut}`)),
    "Complete reply.",
  );
  await assert.rejects(
    lastReply("/s.jsonl", jsonl(`${header}\n${cut}\n${reply}\n`)),
    /line 2 is unreadable/,
  );
});

test("RED pi-workflow: managed workers cannot run orchestrator actions", async () => {
  const f = await fixture();
  const input = join(f.dir, "review-input.json");
  await writeFile(
    input,
    JSON.stringify({ phase: "planning", artifactPath: f.artifactPath }),
  );
  for (const role of [
    "implementer",
    "review-correctness",
    "consult-primary",
    "consult-secondary",
    "unknown",
  ])
    await assert.rejects(
      main([f.path, "review", input], {
        AX_PI_CONTRACT: JSON.stringify({ role }),
        HC_TERMINAL_ID: "worker",
      }),
      /cannot run orchestrator actions/,
    );
  await assert.rejects(
    main([f.path, "tick"], {
      AX_PI_CONTRACT: "not json",
      HC_TERMINAL_ID: "worker",
    }),
    /cannot run orchestrator actions/,
  );
  const cleanupInput = join(f.dir, "cleanup-input.json");
  await writeFile(
    cleanupInput,
    JSON.stringify({ authorizationSource: "Worker claim", head: heads.first }),
  );
  await assert.rejects(
    main([f.path, "cleanup", cleanupInput], {
      AX_PI_CONTRACT: JSON.stringify({ role: "implementer" }),
      HC_TERMINAL_ID: "worker",
    }),
    /cannot run orchestrator actions/,
  );
  assert.equal((await f.read()).rounds.planning, undefined);
  // Only the fixture's own orchestrator binding reached herdr-core.
  assert.deepEqual(f.calls, [["get", "--json", orchestrator.terminalId]]);
  const status = await captureStdout(() =>
    main([f.path, "status"], {
      AX_PI_CONTRACT: JSON.stringify({ role: "implementer" }),
    }),
  );
  assert.equal(JSON.parse(status).orchestration, "light-v1");
});

const regression = {
  status: "finding",
  evidence: "A regression needs repair.",
  findings: [{ id: "regression", evidence: "The guard is inverted." }],
};
const fixRegression = {
  phase: "implementation" as const,
  decisions: [
    {
      id: "review-correctness:diff-review:regression",
      action: "fix" as const,
      reason: "Reproduced.",
    },
  ],
};
const nextAction = async (f: Flow) => {
  const step = await f.step();
  return step.result === "changed" ? step.next.action : step.result;
};
async function refusesUnchanged(
  f: Flow,
  action: () => Promise<unknown>,
  reason: RegExp,
) {
  const before = await readFile(f.path, "utf8");
  const launches = f.calls.filter(([cmd]) => cmd === "run").length;
  await assert.rejects(action, reason);
  assert.equal(await readFile(f.path, "utf8"), before);
  assert.equal(f.calls.filter(([cmd]) => cmd === "run").length, launches);
}
async function findingRound(f: Flow) {
  await dispatchFixtureReview(
    f.path,
    { phase: "implementation", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step(withReviewOutcome(f.transport, "diff-review", regression));
  await fixtureTransition(f.path, "triage", fixRegression);
}
test("implementation triage cannot change after its repair is dispatched", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await findingRound(f);
  f.reportHead(heads.repaired);
  await dispatchRepair(f.path, repairInput(f, "implementation"), f.transport);
  const revised = {
    ...fixRegression,
    decisions: fixRegression.decisions.map((decision) => ({
      ...decision,
      reason: "A different fix after dispatch.",
    })),
  };
  const retriage = () => fixtureTransition(f.path, "triage", revised);
  await refusesUnchanged(f, retriage, /Triage is already consumed/);
  await f.step();
  await finishRepair(f, "implementation", heads.repaired);
  await refusesUnchanged(f, retriage, /Triage is already consumed/);
});

const hostedProbe =
  (head: string, findings: { id: string; evidence: string }[] = []) =>
  async () =>
    JSON.stringify({ ...hostedReceipt, head, status: "completed", findings });

async function continuationInput(
  f: Flow,
  phase: "planning" | "implementation" | "hosted",
  expectedHead?: string,
) {
  const state = await f.read();
  return {
    batchId: `${state.batchId}-next`,
    authorizationSource: "User: open another bounded batch.",
    purpose: "Continue work at the recorded head.",
    allowedPhases: [phase],
    expectedHead:
      expectedHead ??
      latestHead(state) ??
      state.handoff?.report?.head ??
      state.rounds.planning?.fingerprint,
    artifactUrl: state.publication?.artifactUrl,
  };
}
async function refuseContinuation(
  f: Flow,
  input: Awaited<ReturnType<typeof continuationInput>>,
  reason: RegExp,
  via = f.transport,
  worktree = worktrees.get(f.path),
) {
  const before = await readFile(f.path, "utf8");
  await assert.rejects(continuation(f.path, input, via, worktree), reason);
  assert.equal(await readFile(f.path, "utf8"), before);
}
const repairInput = (f: Flow, phase: "implementation" | "hosted") => ({
  phase,
  briefPath: f.repairBrief,
});
const finishRepair = (
  f: Flow,
  phase: "implementation" | "hosted",
  head: string,
) =>
  fixtureTransition(f.path, "repair", {
    phase,
    stage: "complete",
    head,
    verification: "Focused regression passes.",
  });
const userFeedback = {
  statement:
    "  Please keep the old label, ‘Preview’.\nAlso keep its spacing!  ",
  authorizationSource: "  User message 42  ",
};
const feedbackInput = (f: Flow, phase: "implementation" | "hosted") => ({
  ...repairInput(f, phase),
  userFeedback,
});
async function feedbackFixture() {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await dispatchFixtureReview(
    f.path,
    { phase: "implementation", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step();
  return f;
}
test("base-only reconciliation requires republication before hosted continuation", async () => {
  const f = await hostedGateFixture("completed");
  const movedBase = hex(8);
  await dispatchRepair(
    f.path,
    { ...repairInput(f, "hosted"), targetBase: movedBase },
    f.transport,
  );
  await f.step();
  await finishRepair(f, "hosted", heads.first);
  assert.equal(await nextAction(f), "publication");
  await refuseContinuation(
    f,
    await continuationInput(f, "hosted"),
    /not republished; run `publication`/,
  );
  await fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    targetBase: movedBase,
  });
  assert.equal((await f.read()).publication?.targetBase, movedBase);
  await continuation(f.path, await continuationInput(f, "implementation"));
  await f.review("implementation");
  await assert.rejects(
    fixtureTransition(f.path, "publication", hostedReceipt),
    /differs from the reconciled base/,
  );
  await fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    targetBase: movedBase,
  });
  assert.equal((await f.read()).publication?.targetBase, movedBase);
});

test("republication preserves a base-only repair archived by an implementation continuation", async () => {
  const f = await hostedGateFixture("completed");
  await continuation(f.path, await continuationInput(f, "implementation"));
  const movedBase = hex(8);
  await locked(f.path, (state) => {
    // Reproduce an archive written when continuation compared only heads.
    const archived = state.history?.at(-1);
    if (!archived?.publication) throw new Error("Missing archived publication");
    archived.repairs.hosted = {
      status: "complete",
      head: heads.first,
      targetBase: movedBase,
    };
  });
  await f.review("implementation");
  await assert.rejects(
    fixtureTransition(f.path, "publication", hostedReceipt),
    /differs from the reconciled base/,
  );
  await fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    targetBase: movedBase,
  });
  assert.equal((await f.read()).publication?.targetBase, movedBase);
});

async function refuseFeedback(
  f: Flow,
  input: ReturnType<typeof repairInput> & {
    userFeedback: unknown;
    targetBase?: string;
  },
  reason: RegExp,
) {
  const { repairs } = await f.read();
  const launches = f.sessions.size;
  await assert.rejects(dispatchRepair(f.path, input, f.transport), reason);
  assert.deepEqual((await f.read()).repairs, repairs);
  assert.equal(f.sessions.size, launches);
}

async function verifyFeedbackRepair(phase: "implementation" | "hosted") {
  const f = await feedbackFixture();
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [],
  });
  if (phase === "hosted") {
    await fixtureTransition(f.path, "publication", hostedReceipt);
    await f.step(f.transport, hostedProbe(heads.first));
  }
  const before = await f.read();
  const launches = f.sessions.size;
  const input = feedbackInput(f, phase);
  const supplied = {
    ...input,
    userFeedback: { ...userFeedback, extra: "not saved" },
  };
  await dispatchRepair(f.path, supplied, f.transport);
  assert.equal(f.sessions.size, launches + 1);
  const started = await f.read();
  assert.deepEqual(started.decisions, before.decisions);
  assert.deepEqual(started.rounds, before.rounds);
  assert.deepEqual(started.hosted, before.hosted);
  const repair = started.repairs[phase];
  assert.deepEqual(repair?.userFeedback, userFeedback);
  assert.ok(
    repair?.session?.assignment &&
      repair.session.brief &&
      repair.session.agentId,
  );
  assert.equal(
    f.sessions.get(repair.session.agentId)?.labels["ax.role"],
    "implementer",
  );
  const assignment = await readFile(repair.session.assignment.path, "utf8");
  assert.ok(
    assignment.includes(
      `User feedback (verbatim):\n${userFeedback.statement}\n`,
    ),
  );
  assert.ok(
    assignment.includes(
      `Repair brief snapshot: ${JSON.stringify(repair.session.brief)}`,
    ),
  );
  await refuseFeedback(f, input, /One repair per review round or hosted batch/);
  if (phase === "implementation")
    await assert.rejects(
      fixtureTransition(f.path, "publication", hostedReceipt),
      /active implementation repair/,
    );
  f.reportHead(heads.second);
  await f.step();
  await finishRepair(f, phase, heads.second);
  assert.equal(await nextAction(f), "publication");
  assert.equal((await f.read()).rounds.implementation?.head, heads.first);
  if (phase === "hosted")
    await assert.rejects(
      fixtureTransition(f.path, "finish", hostedReceipt),
      /republication before finish/,
    );
  await assert.rejects(
    fixtureTransition(f.path, "publication", hostedReceipt),
    /reviewed or verified repair head/,
  );
  await fixtureTransition(f.path, "publication", {
    ...hostedReceipt,
    head: heads.second,
  });
  const published = await f.read();
  assert.equal(published.publication?.head, heads.second);
  assert.equal(published.publication?.artifactUrl, hostedReceipt.artifactUrl);
  assert.equal(published.publication?.targetBase, hostedReceipt.targetBase);
  assert.equal(published.publication?.ready, true);
}

for (const phase of ["implementation", "hosted"] as const) {
  test(`user feedback starts an ordinary ${phase} repair with no reviewer finding`, () =>
    verifyFeedbackRepair(phase));
}

test("user feedback refuses malformed input or any supplied target base without reserving a repair", async () => {
  const f = await feedbackFixture();
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [],
  });
  const input = feedbackInput(f, "implementation");
  for (const malformed of [
    null,
    [],
    "feedback",
    {},
    ...Object.keys(userFeedback).flatMap((key) =>
      [undefined, "  \n", 42].map((value) => ({
        ...userFeedback,
        [key]: value,
      })),
    ),
  ])
    await refuseFeedback(
      f,
      { ...input, userFeedback: malformed },
      /userFeedback must contain/,
    );
  await refuseFeedback(
    f,
    { ...input, targetBase: hex(8) },
    /userFeedback.*targetBase/,
  );
});

test("user feedback requires the correct publication phase and settled triage", async () => {
  const f = await feedbackFixture();
  const local = feedbackInput(f, "implementation");
  const hosted = feedbackInput(f, "hosted");
  await refuseFeedback(f, hosted, /userFeedback.*after publication/);
  await refuseFeedback(f, local, /requires recorded implementation triage/);
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [],
  });
  await fixtureTransition(f.path, "publication", hostedReceipt);
  await refuseFeedback(f, local, /userFeedback.*before publication/);
  await refuseFeedback(f, hosted, /Hosted repair waits for the current probe/);
  await f.step(
    f.transport,
    hostedProbe(heads.first, [
      { id: "unresolved", evidence: "Needs a decision." },
    ]),
  );
  await fixtureTransition(f.path, "triage", {
    phase: "hosted",
    decisions: [
      { id: "unresolved", action: "question", reason: "Ask the user." },
    ],
  });
  await refuseFeedback(f, hosted, /hosted findings need user input/);
});

test("hosted user feedback requires recorded implementation triage", async () => {
  const f = await feedbackFixture();
  assert.equal((await f.read()).decisions.implementation, undefined);
  await fixtureTransition(f.path, "publication", hostedReceipt);
  await f.step(f.transport, hostedProbe(heads.first));
  await refuseFeedback(
    f,
    feedbackInput(f, "hosted"),
    /requires recorded implementation triage/,
  );
});

for (const phase of ["implementation", "hosted"] as const) {
  test(`user feedback does not bypass the ${phase} repair budget`, async () => {
    const f = await feedbackFixture();
    await fixtureTransition(f.path, "triage", {
      phase: "implementation",
      decisions: [],
    });
    if (phase === "hosted")
      await fixtureTransition(f.path, "publication", hostedReceipt);
    const input = feedbackInput(f, phase);
    if (phase === "hosted") await f.step(f.transport, hostedProbe(heads.first));
    await dispatchRepair(f.path, input, f.transport);
    f.reportHead(heads.second);
    await f.step();
    await finishRepair(f, phase, heads.second);
    if (phase === "hosted") {
      await fixtureTransition(f.path, "publication", {
        ...hostedReceipt,
        head: heads.second,
      });
      await f.step(f.transport, hostedProbe(heads.second));
    }
    await refuseFeedback(
      f,
      input,
      /One repair per review round or hosted batch/,
    );
  });
}

test("user feedback and the brief survive a fresh repair launch after non-delivery", async () => {
  const f = await feedbackFixture();
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [],
  });
  await dispatchRepair(
    f.path,
    feedbackInput(f, "implementation"),
    failingSend(f, false),
  );
  const original = (await f.read()).repairs.implementation?.session;
  assert.ok(original?.agentId && original.brief);
  await writeFile(f.repairBrief, "Not the reserved repair brief.");
  await f.step(f.transport, undefined, later(61_000));
  await retryLaunch(
    f.path,
    { worker: "implementation-repair", agentId: original.agentId },
    f.transport,
    worktrees.get(f.path),
    later(61_000),
  );
  const repair = (await f.read()).repairs.implementation;
  assert.deepEqual(repair?.userFeedback, userFeedback);
  const replacement = repair?.session;
  assert.ok(replacement?.assignment && replacement.agentId);
  assert.notEqual(replacement.agentId, original.agentId);
  const assignment = await readFile(replacement.assignment.path, "utf8");
  assert.ok(
    assignment.includes(
      `User feedback (verbatim):\n${userFeedback.statement}\n`,
    ),
  );
  assert.ok(
    assignment.includes(
      `Repair brief snapshot: ${JSON.stringify(original.brief)}`,
    ),
  );
});

async function queueHostedFix(f: Flow, head: string) {
  await f.step(
    f.transport,
    hostedProbe(head, [{ id: "hosted-defect", evidence: "Reproduced." }]),
  );
  await fixtureTransition(f.path, "triage", {
    phase: "hosted",
    decisions: [{ id: "hosted-defect", action: "fix", reason: "Reproduced." }],
  });
}
const startFixtureHandoff = (f: Flow, transport = f.transport) =>
  handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    transport,
  );

async function proveFailedSlotReset(
  phase: "planning" | "implementation" | "hosted",
) {
  const f = await fixture();
  await f.review("planning");
  const worker = phase === "planning" ? "handoff" : `${phase}-repair`;
  if (phase === "planning") await startFixtureHandoff(f);
  else {
    await f.accept();
    if (phase === "implementation") await findingRound(f);
    else {
      await f.review("implementation");
      await fixtureTransition(f.path, "publication", hostedReceipt);
      await queueHostedFix(f, heads.first);
    }
    await dispatchRepair(f.path, repairInput(f, phase), f.transport);
  }
  const state = await f.read();
  const agentId =
    (phase === "planning" ? state.handoff : state.repairs[phase]?.session)
      ?.agentId ?? "";
  const terminal = f.sessions.get(agentId);
  assert.ok(terminal);
  const slot = (state: Workflow) =>
    phase === "planning" ? state.handoff : state.repairs[phase]?.session;
  const input = await continuationInput(f, phase);
  // Running work wins even over invalid caller input.
  await refuseContinuation(
    f,
    { ...input, expectedHead: undefined },
    new RegExp(`${worker}.*in flight.*tick`),
  );
  withoutReport(f, [agentId]);
  assert.deepEqual((await f.step()).recorded, [`${worker}: failed`]);
  const failed = await f.read();
  assert.equal(slot(failed)?.status, "failed");
  const fromSession =
    (read: () => string | Promise<string>): Transport =>
    (args, timeout, env) =>
      args[0] === sessionCommand && args[1] === terminal.session
        ? Promise.resolve(read())
        : f.transport(args, timeout, env);
  const malformed = sessionLine("assistant", "AX_REPORT_BEGIN{}AX_REPORT_END");
  const reportHead = phase === "planning" ? heads.first : heads.second;
  f.tree.head = reportHead;
  const valid = sessionLine(
    "assistant",
    reportEnvelope(implementerReport(reportHead)),
  );
  const variants = [
    malformed,
    sessionLine("assistant", reportEnvelope(implementerReport(heads.other))),
    JSON.stringify({
      type: "message",
      message: {
        role: "assistant",
        stopReason: "error",
        errorMessage: "engine unavailable",
      },
    }),
  ];
  const settledVariants =
    phase === "planning"
      ? [
          ...variants,
          "",
          '{"partial',
          sessionLine("assistant", "AX_REPORT_BEGIN{"),
        ]
      : variants;
  const liveError = /`tick`.*terminal must end/;
  const unknown: Transport = async (args, timeout, env) => {
    const text = await f.transport(args, timeout, env);
    return args[0] === "get" && args.at(-1) === agentId
      ? JSON.stringify({ ...JSON.parse(text), status: null })
      : text;
  };
  await refuseContinuation(f, input, /`tick`.*not quiet/, unknown);
  const transient: Transport = (args, timeout, env) => {
    if (args[0] === "get" && args.at(-1) === agentId)
      throw new Error("ECONNRESET from not_found.proxy");
    return f.transport(args, timeout, env);
  };
  await refuseContinuation(f, input, /`tick`.*ECONNRESET/, transient);
  for (const text of settledVariants)
    await refuseContinuation(
      f,
      input,
      liveError,
      fromSession(() => text),
    );
  if (phase === "planning") {
    await refuseContinuation(
      f,
      input,
      /`tick`.*incomplete or pending/,
      fromSession(
        () => `${malformed}\n${sessionLine("user", "Still waiting")}`,
      ),
    );
    await refuseContinuation(
      f,
      input,
      /`tick`.*EACCES/,
      fromSession(() => {
        throw new Error("EACCES reading session");
      }),
    );
    terminal.cwd = `${f.dir}/wrong`;
    await refuseContinuation(
      f,
      input,
      /`tick`.*differs from its verified launch/,
    );
    terminal.cwd = f.dir;
    await continuation(
      f.path,
      await continuationInput(f, "implementation"),
      transient,
    );
    assert.deepEqual((await f.read()).handoff, failed.handoff);
    await writeFile(f.path, JSON.stringify(failed));
    const before = await readFile(f.path, "utf8");
    await assert.rejects(
      fixtureTransition(f.path, "continuation", input),
      /`tick`.*continuation entrypoint/,
    );
    assert.equal(await readFile(f.path, "utf8"), before);
  } else if (phase === "implementation") {
    await continuation(f.path, await continuationInput(f, "hosted"), transient);
    assert.deepEqual(
      (await f.read()).repairs.implementation,
      failed.repairs.implementation,
    );
    await writeFile(f.path, JSON.stringify(failed));
  }
  terminal.status = "closed";
  const wrongAddress: Transport = async (args, timeout, env) => {
    const text = await f.transport(args, timeout, env);
    return args[0] === "get" && args.at(-1) === agentId
      ? JSON.stringify({ ...JSON.parse(text), address: "different-terminal" })
      : text;
  };
  await refuseContinuation(f, input, /`tick`.*terminal address/i, wrongAddress);
  let treeReads = 0;
  await refuseContinuation(
    f,
    input,
    /`tick`.*Git unavailable/,
    fromSession(() => malformed),
    async () => {
      treeReads++;
      throw new Error("Git unavailable");
    },
  );
  assert.equal(treeReads, 3);
  const assertReset = async (via: Transport) => {
    const before = await f.read();
    await continuation(f.path, input, via, worktrees.get(f.path));
    const after = await f.read();
    assert.equal(
      phase === "planning" ? after.handoff : after.repairs[phase],
      undefined,
    );
    assert.deepEqual(after.history?.at(-1)?.handoff, before.handoff);
    assert.deepEqual(after.history?.at(-1)?.repairs, before.repairs);
    await writeFile(f.path, JSON.stringify(before));
  };
  for (const text of settledVariants)
    await assertReset(fromSession(() => text));
  terminal.removed = true;
  await assertReset(f.transport);
  terminal.removed = false;
  if (phase === "planning") {
    await locked(f.path, (current) => {
      delete current.handoff?.agentId;
    });
    await assertReset(transient);
    await writeFile(f.path, JSON.stringify(failed));
  }
  terminal.status = "idle";
  const fresh =
    phase === "planning"
      ? fromSession(async () => {
          const locked = await stat(`${f.path}.lock`).then(
            () => true,
            () => false,
          );
          return locked ? valid : malformed;
        })
      : fromSession(() => valid);
  await refuseContinuation(
    f,
    input,
    new RegExp(`adopt.*${worker}.*${agentId}.*feature@${reportHead}`),
    fresh,
  );
  f.replies.set(agentId, reportEnvelope(implementerReport(reportHead)));
  const record = { worker, agentId, branch: "feature", head: reportHead };
  const recovered = await f.step();
  assert.deepEqual(recovered.recorded, [
    `${worker}: adoptable at ${reportHead}`,
  ]);
  assert.equal(recovered.result, "changed");
  assert.equal(recovered.next.action, "adopt");
  assert.deepEqual(recovered.next.input, record);
  assert.deepEqual((await f.step()).recorded, []);
  await refuseContinuation(f, input, /`adopt`/);
  if (phase === "planning") {
    assert.deepEqual((await f.step(transient)).recorded, []);
    assert.equal(actionOf(await f.step(transient)), "adopt");
    for (const stale of ["head", "active", "absent"]) {
      if (stale === "head") f.tree.head = heads.other;
      if (stale === "active") terminal.status = "running";
      if (stale === "absent") terminal.removed = true;
      const cleared = await f.step();
      assert.deepEqual(cleared.recorded, [
        `${worker}: adoptable evidence cleared`,
      ]);
      assert.match(gateOf(cleared), /handoff failed/);
      f.tree.head = reportHead;
      terminal.status = "idle";
      terminal.removed = false;
      assert.equal(actionOf(await f.step()), "adopt");
    }
  }
  assert.ok(recovered.next.input);
  await adopt(f.path, recovered.next.input, f.transport, worktrees.get(f.path));
  const adopted = await f.read();
  assert.equal(slot(adopted)?.adoptable, undefined);
  assert.equal(
    adopted.history?.at(-1)?.adoption?.prior.adoptable?.head,
    reportHead,
  );
  if (phase === "planning")
    assert.equal(adopted.handoff?.report?.head, reportHead);
  else {
    await refuseContinuation(f, input, /`repair` with stage `complete`/);
    await finishRepair(f, phase, reportHead);
    if (phase === "implementation") {
      await continuation(f.path, await continuationInput(f, phase));
      await f.review("implementation");
      assert.equal((await f.read()).rounds.implementation?.head, reportHead);
    }
  }
}
for (const phase of ["planning", "implementation", "hosted"] as const)
  test(`pi-workflow: continuation preserves failed ${phase} attempts until verified safe`, () =>
    proveFailedSlotReset(phase));

async function proveDelayedDelivery(
  timing: "before-get" | "during-get" | "both-reported" | "removed-row",
) {
  const f = await fixture();
  await f.review("planning");
  await startFixtureHandoff(f, failingSend(f, false));
  const old = (await f.read()).handoff?.agentId ?? "";
  await f.step(f.transport, undefined, later(61_000));
  await retryLaunch(
    f.path,
    { worker: "handoff", agentId: old },
    f.transport,
    worktrees.get(f.path),
    later(61_000),
  );
  const replacement = (await f.read()).handoff?.agentId ?? "";
  withoutReport(f, [replacement]);
  await f.step();
  const failed = await f.read();
  assert.equal(failed.handoff?.status, "failed");
  const previous = f.sessions.get(old);
  const current = f.sessions.get(replacement);
  const assignment = failed.handoff.attempts?.[0].assignment?.path;
  if (!previous || !current || !assignment)
    throw new Error("Missing attempt fixture");
  current.status = "closed";
  previous.status = "idle";
  const input = await continuationInput(f, "planning");
  await refuseContinuation(
    f,
    input,
    new RegExp(`tick.*Superseded session ${old}.*terminal must end`),
  );
  const digestLine = await readFile(assignment, "utf8");
  withoutReport(f, [old]);
  if (timing === "both-reported") {
    f.tree.head = heads.first;
    for (const id of [old, replacement])
      f.replies.set(id, reportEnvelope(implementerReport(heads.first)));
  }
  const deliverAndEnd = () => {
    previous.prompt = digestLine;
    previous.status = "closed";
  };
  if (timing !== "during-get") deliverAndEnd();
  if (timing === "removed-row") {
    previous.removed = true;
    // A retained report cannot be adopted without its terminal row.
    f.replies.set(
      old,
      reportEnvelope(implementerReport(f.tree.head ?? heads.first)),
    );
  }
  const via: Transport = (args, timeout, env) => {
    if (timing === "during-get" && args[0] === "get" && args.at(-1) === old)
      deliverAndEnd();
    return f.transport(args, timeout, env);
  };
  await refuseContinuation(f, input, /tick.*received its assignment/, via);
  assert.match(
    (await f.step()).recorded.join("\n"),
    /conflict: superseded session .* received its assignment/,
  );
  const observed = await f.step();
  assert.match(
    gateOf(observed),
    timing === "both-reported"
      ? /`adopt`.*authorizationSource/
      : /`retry-launch`/,
  );
  if (timing === "removed-row") {
    assert.match(observed.recorded.join("\n"), /conflict quiet with 0 report/);
    await retryLaunch(
      f.path,
      {
        worker: "handoff",
        agentId: replacement,
        authorizationSource: "User: retry the delivery conflict.",
      },
      f.transport,
      worktrees.get(f.path),
    );
    assert.equal((await f.read()).handoff?.status, "running");
  }
}
for (const timing of [
  "before-get",
  "during-get",
  "both-reported",
  "removed-row",
] as const)
  test(`pi-workflow: failed replacement preserves late delivery (${timing})`, () =>
    proveDelayedDelivery(timing));

async function proveConsumedRepairPreservesAttempt(adjudicated: boolean) {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await findingRound(f);
  await dispatchRepair(
    f.path,
    repairInput(f, "implementation"),
    failingSend(f, false),
  );
  const original = (await f.read()).repairs.implementation?.session;
  assert.ok(original?.agentId && original.assignment);
  const { agentId, assignment } = original;
  await f.step(f.transport, undefined, later(61_000));
  await retryLaunch(
    f.path,
    { worker: "implementation-repair", agentId },
    f.transport,
    worktrees.get(f.path),
    later(61_000),
  );
  f.reportHead(heads.second);
  await f.step();
  const terminal = f.sessions.get(agentId);
  assert.ok(terminal);
  assert.equal(terminal.status, "closed");
  if (adjudicated) terminal.status = "idle"; // Model a kill that did not release the PTY.
  terminal.prompt = await readFile(assignment.path, "utf8");
  withoutReport(f, [agentId]);
  if (!adjudicated) {
    await finishRepair(f, "implementation", heads.second);
    await refuseContinuation(
      f,
      await continuationInput(f, "implementation"),
      /tick.*received its assignment/,
    );
  }
  assert.match(
    (await f.step()).recorded.join("\n"),
    /implementation-repair: conflict: superseded session/,
  );
  if (!adjudicated) return;

  const prior = (await f.read()).repairs.implementation?.session?.agentId;
  assert.ok(prior);
  withoutReport(f, [prior]);
  assert.match(gateOf(await f.step()), /`retry-launch`/);
  await retryLaunch(
    f.path,
    {
      worker: "implementation-repair",
      agentId: prior,
      authorizationSource: "User: retry the delivery conflict.",
    },
    f.transport,
    worktrees.get(f.path),
  );
  await f.step();
  await finishRepair(f, "implementation", heads.second);
  const slot = (await f.read()).repairs.implementation?.session;
  assert.equal(
    slot?.attempts?.find((attempt) => attempt.agentId === agentId)?.status,
    "superseded",
  );
  const input = await continuationInput(f, "implementation");
  await refuseContinuation(
    f,
    input,
    new RegExp(`tick.*${agentId}.*terminal must end`),
  );
  terminal.status = "closed";
  await continuation(f.path, input, f.transport, worktrees.get(f.path));
  assert.equal((await f.read()).repairs.implementation, undefined);
}

async function proveRemovedRepairPeer(phase: "implementation" | "hosted") {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  if (phase === "implementation") await findingRound(f);
  else {
    await f.review("implementation");
    await fixtureTransition(f.path, "publication", hostedReceipt);
    await queueHostedFix(f, heads.first);
  }
  await dispatchRepair(f.path, repairInput(f, phase), failingSend(f, false));
  const worker = `${phase}-repair`;
  const original = (await f.read()).repairs[phase]?.session;
  assert.ok(original?.agentId && original.assignment);
  await f.step(f.transport, undefined, later(61_000));
  await retryLaunch(
    f.path,
    { worker, agentId: original.agentId },
    f.transport,
    worktrees.get(f.path),
    later(61_000),
  );
  const old = f.sessions.get(original.agentId);
  assert.ok(old);
  old.prompt = await readFile(original.assignment.path, "utf8");
  old.removed = true;
  const current = (await f.read()).repairs[phase]?.session;
  assert.ok(current?.agentId);
  await f.step();
  const observed = await f.step();
  assert.match(
    gateOf(observed),
    /no session reported.*`retry-launch`.*authorizationSource/,
  );
  const conflict = (await f.read()).repairs[phase]?.session;
  assert.deepEqual(conflict?.conflict?.reports, []);
  assert.equal(conflict?.conflict?.tree.head, heads.first);
  const input = { worker, agentId: current.agentId };
  const retry = (authorizationSource?: string) =>
    retryLaunch(
      f.path,
      { ...input, authorizationSource },
      f.transport,
      worktrees.get(f.path),
    );
  await refusesUnchanged(f, () => retry(), /authorizationSource/);
  await retry("User authorized restarting the conflicted repair.");
  const restarted = (await f.read()).repairs[phase]?.session;
  assert.equal(restarted?.status, "running");
  assert.notEqual(restarted?.agentId, current.agentId);
  assert.deepEqual(restarted?.baseline, conflict?.conflict?.tree);
  assert.deepEqual(restarted?.attempts?.at(-1)?.conflict, conflict?.conflict);
}

for (const phase of ["implementation", "hosted"] as const)
  test(`pi-workflow: a removed ${phase} repair peer and unchanged reviewed head allow only authorized relaunch`, () =>
    proveRemovedRepairPeer(phase));

test("pi-workflow: continuation cannot discard late delivery after consuming a replacement repair report", () =>
  proveConsumedRepairPreservesAttempt(false));

test("pi-workflow: continuation keeps a consumed repair while an adjudicated attempt is live", () =>
  proveConsumedRepairPreservesAttempt(true));

test("continuation waits for a pending reviewer launch before abandoning the round", async () => {
  const f = await fixture();
  const entered = Promise.withResolvers<undefined>();
  const release = Promise.withResolvers<undefined>();
  const launch = dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    async (args, timeout) => {
      if (args[0] === "send") {
        entered.resolve(undefined);
        await release.promise;
      }
      return f.transport(args, timeout);
    },
  );
  try {
    await entered.promise;
    await refuseContinuation(
      f,
      await continuationInput(f, "planning"),
      /planning:review.*in flight.*tick/,
    );
  } finally {
    release.resolve(undefined);
    await launch;
  }
  const reset = await continuation(
    f.path,
    await continuationInput(f, "planning"),
  );
  assert.match(
    reset.notes?.join(" ") ?? "",
    /Continuation left.*planning:review/,
  );
});

test("pi-workflow: continuation records active review but protects unresolved writers", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const readOnlyReset = await continuation(
    f.path,
    await continuationInput(f, "planning"),
  );
  assert.match(
    readOnlyReset.notes?.join(" ") ?? "",
    /Continuation left.*planning:review/,
  );
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step();
  await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f) },
    f.transport,
  );
  const input = await continuationInput(f, "planning");
  await continuation(f.path, input);
  assert.equal(
    (await f.read()).consult?.sessions["consult-primary"]?.status,
    "running",
  );
  await f.step();
  await f.review("planning");
  await startFixtureHandoff(f, failingSend(f, false));
  const pending = await continuationInput(f, "planning");
  await refuseContinuation(f, pending, /handoff.*in flight.*tick/);
  // Exact repeat short-circuits even while another worker is in flight.
  const inFlight = await f.read();
  await continuation(f.path, input);
  assert.deepEqual(await f.read(), inFlight);
  await locked(f.path, (state) => {
    if (!state.handoff) throw new Error("Missing handoff fixture");
    state.handoff.sentAt = new Date(0).toISOString();
  });
  await refuseContinuation(
    f,
    pending,
    /ambiguous past the reviewer timeout.*`tick`.*`retry-launch`/,
  );
  const cases = [[], ["one"], ["one", "two"]];
  for (const reports of cases) {
    await locked(f.path, (state) => {
      if (!state.handoff) throw new Error("Missing handoff fixture");
      state.handoff.status = "conflict";
      state.handoff.conflict = { reports, tree: f.tree, roster: reports };
    });
    const reason = gates.conflict("handoff", reports);
    await refuseContinuation(f, pending, new RegExp(RegExp.escape(reason)));
  }
  await locked(f.path, (state) => {
    delete state.handoff;
    state.repairs.implementation = {
      status: "started",
      session: { status: "undelivered" },
    };
  });
  await refuseContinuation(f, pending, /`retry-launch`.*implementation-repair/);
  await locked(f.path, (state) => {
    const session = state.repairs.implementation?.session;
    if (!session) throw new Error("Missing repair fixture");
    session.attempts = [{ status: "undelivered" }];
  });
  await refuseContinuation(
    f,
    pending,
    /implementation-repair.*`retry-launch` needs an authorizationSource/,
  );
});

test("pi-workflow: continuation binds to the handoff, carried head, and latest review in order", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  const fingerprint = (await f.read()).rounds.planning?.fingerprint;
  const input = await continuationInput(f, "implementation");
  await refuseContinuation(
    f,
    { ...input, expectedHead: fingerprint },
    /head or artifact identity/,
  );
  await continuation(f.path, input);
  await locked(f.path, (state) => {
    if (!state.currentAuthorization || !fingerprint)
      throw new Error("Missing planning authorization fixture");
    state.currentAuthorization.expectedHead = fingerprint;
  });
  await continuation(
    f.path,
    await continuationInput(f, "implementation", heads.first),
  );
  await continuation(
    f.path,
    await continuationInput(f, "implementation", heads.first),
  );
  await findingRound(f);
  await f.repair("implementation", heads.second);
  const newer = await continuationInput(f, "implementation");
  await refuseContinuation(
    f,
    { ...newer, expectedHead: heads.first },
    /head or artifact identity/,
  );
  await continuation(f.path, newer);
  await continuation(
    f.path,
    await continuationInput(f, "implementation", heads.second),
  );
  assert.equal(actionOf(nextStep(await f.read())), "review");
  await findingRound(f);
  await f.repair("implementation", heads.second);
  assert.match((await f.step()).notes.join(" "), /reported no new head/);
  await continuation(f.path, await continuationInput(f, "implementation"));
  await f.review("implementation");
  assert.equal((await f.read()).rounds.implementation?.head, heads.second);
});

test("RED pi-workflow: a round waits for in-flight writers and records uncommitted files as evidence", async () => {
  const f = await fixture();
  await f.review("planning");
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "implementation", artifactPath: f.artifactPath },
      f.transport,
    ),
    /while an implementer or repair is in flight/,
  );
  await f.step();
  f.tree.uncommitted = ["?? scratch.txt"];
  await dispatchFixtureReview(
    f.path,
    { phase: "implementation", artifactPath: f.artifactPath },
    f.transport,
  );
  const round = (await f.read()).rounds.implementation;
  assert.equal(round?.head, heads.first);
  assert.deepEqual(round?.uncommitted, ["?? scratch.txt"]);
});

test("RED pi-workflow: older state stays readable but cannot advance", async () => {
  const f = await fixture();
  const legacy = await f.read();
  legacy.orchestration = "planner-v2";
  await writeFile(f.path, JSON.stringify(legacy));
  const status = await captureStdout(() =>
    main([f.path, "status"], { AX_PI_CONTRACT: '{"role":"implementer"}' }),
  );
  assert.equal(JSON.parse(status).orchestration, "planner-v2");
  await assert.rejects(f.step(), /predates light-v1/);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    /predates light-v1/,
  );
});

test("GREEN pi-workflow: assignments and tick prompts carry only the effective standing orders", async () => {
  const f = await fixture();
  const order = (input: Record<string, string>) =>
    fixtureTransition(f.path, "order", {
      authorizationSource: "User message in this task",
      ...input,
    });
  await order({
    op: "add",
    id: "visibility",
    constraint: "Keep the repository private.",
  });
  await order({
    op: "add",
    id: "delivery",
    constraint: "Publish to the feature branch only.",
  });
  await assert.rejects(
    order({ op: "add", id: "visibility", constraint: "Duplicate." }),
    /Standing order changes/,
  );
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const planning = await f.read();
  const assignment = await readFile(
    planning.rounds.planning?.reviews["review-contract"].assignment?.path ?? "",
    "utf8",
  );
  assert.match(assignment, /- visibility: Keep the repository private\./);
  assert.match(assignment, /- delivery: Publish to the feature branch only\./);
  assert.match(
    tickPrompt(f.path, planning),
    /- visibility: Keep the repository private\./,
  );
  await f.step();
  await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  await order({
    op: "amend",
    id: "visibility",
    constraint: "Repository visibility may be public after review.",
  });
  await order({ op: "retire", id: "delivery" });
  await assert.rejects(
    order({ op: "retire", id: "delivery" }),
    /Standing order changes/,
  );
  await f.accept();
  const handed = await f.read();
  const brief = await readFile(handed.handoff?.assignment?.path ?? "", "utf8");
  assert.match(brief, /- visibility: Repository visibility may be public/);
  assert.doesNotMatch(brief, /Keep the repository private/);
  assert.doesNotMatch(brief, /feature branch only/);
  assert.doesNotMatch(tickPrompt(f.path, handed), /feature branch only/);
  assert.deepEqual(
    handed.standingOrders?.map((change) => `${change.op}:${change.id}`),
    ["add:visibility", "add:delivery", "amend:visibility", "retire:delivery"],
  );
});

test("GREEN pi-workflow: a repair batch launches one new verified implementer session", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await dispatchFixtureReview(
    f.path,
    {
      phase: "implementation",
      artifactPath: f.artifactPath,
      head: heads.first,
    },
    f.transport,
  );
  await f.step(
    withReviewOutcome(f.transport, "diff-review", {
      status: "finding",
      evidence: "A regression needs repair.",
      findings: [{ id: "regression", evidence: "The guard is inverted." }],
    }),
  );
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [
      {
        id: "review-correctness:diff-review:regression",
        action: "fix",
        reason: "Reproduced.",
      },
    ],
  });
  const next = await f.step();
  assert.equal(next.result === "changed" && next.next.action, "repair");
  const before = await f.read();
  const launches = runs(f);
  await dispatchRepair(
    f.path,
    { phase: "implementation", briefPath: f.repairBrief },
    f.transport,
  );
  const repairing = await f.read();
  const session = repairing.repairs.implementation?.session;
  assert.equal(runs(f), launches + 1);
  assert.equal(session?.launchStatus, "released");
  assert.ok(session?.agentId);
  assert.notEqual(session.agentId, before.handoff?.agentId);
  assert.equal(
    f.calls.filter(
      (args) => args[0] === "send" && args[4] === before.handoff?.agentId,
    ).length,
    1,
  );
  assert.match(
    await readFile(session.assignment?.path ?? "", "utf8"),
    /repair brief snapshot[\s\S]*do not dispatch reviewers, start workers, push, publish, or merge/,
  );
  for (const assignment of [session.assignment, before.handoff?.assignment]) {
    const text = await readFile(assignment?.path ?? "", "utf8");
    assert.match(text, /one shell command per tool call/);
    assert.match(text, /never issue git mutations as parallel tool calls/);
    assert.match(text, /AX_REPORT_BEGIN[\s\S]*"head"[\s\S]*AX_REPORT_END/);
  }
  await assert.rejects(
    fixtureTransition(f.path, "repair", {
      phase: "implementation",
      stage: "complete",
      head: heads.repaired,
      verification: "Focused regression passes.",
    }),
    /started batch/,
  );
  const reported = await f.step();
  assert.deepEqual(reported.recorded, [
    `implementation-repair: complete at ${heads.first}`,
  ]);
  assert.equal(reported.result === "changed" && reported.next.action, "repair");
});

test("RED pi-workflow: ticks never start another review round or repair batch and time out busy reviewers as degraded evidence", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  for (const session of f.sessions.values()) session.status = "running";
  const launches = runs(f);
  const timedOut = await f.step(
    f.transport,
    undefined,
    () => Date.now() + 601_000,
  );
  assert.equal(timedOut.recorded.length, 5);
  assert.equal(
    timedOut.result === "changed" && timedOut.next.action,
    "retry-launch",
  );
  assert.equal(runs(f), launches);
  assert.equal(f.calls.filter((args) => args[0] === "kill").length, 5);
  const degraded = await f.read();
  assert.ok(
    Object.values(degraded.rounds.planning?.reviews ?? {}).every(
      (review) =>
        review.status === "degraded" && /timeout/.test(review.error ?? ""),
    ),
  );
  await f.step();
  assert.equal(runs(f), launches);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      { phase: "planning", artifactPath: f.artifactPath },
      f.transport,
    ),
    /already dispatched for this phase/,
  );
});

test("RED pi-workflow: an idle worker that has not begun its assignment stays in flight", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  // Still at the startup turn with no reply: the assignment has not begun.
  for (const id of f.sessions.keys()) f.replies.set(id, startupReply);
  const waiting = await f.step();
  f.replies.clear();
  assert.equal(waiting.result, "unchanged");
  assert.deepEqual(waiting.recorded, []);
  assert.ok(
    Object.values((await f.read()).rounds.planning?.reviews ?? {}).every(
      (review) => review.status === "running",
    ),
  );
  assert.equal((await f.step()).recorded.length, 5);
});

test("RED pi-workflow: review binds the worktree head and repair completion binds the repair report head", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      {
        phase: "implementation",
        artifactPath: f.artifactPath,
        head: heads.other,
      },
      f.transport,
    ),
    /differs from the workflow worktree head/,
  );
  await dispatchFixtureReview(
    f.path,
    {
      phase: "implementation",
      artifactPath: f.artifactPath,
      head: heads.first,
    },
    f.transport,
  );
  await f.step(
    withReviewOutcome(f.transport, "diff-review", {
      status: "finding",
      evidence: "A regression needs repair.",
      findings: [{ id: "regression", evidence: "The guard is inverted." }],
    }),
  );
  await fixtureTransition(f.path, "triage", {
    phase: "implementation",
    decisions: [
      {
        id: "review-correctness:diff-review:regression",
        action: "fix",
        reason: "Reproduced.",
      },
    ],
  });
  f.reportHead(heads.repaired);
  await dispatchRepair(
    f.path,
    { phase: "implementation", briefPath: f.repairBrief },
    f.transport,
  );
  await f.step();
  const complete = (head: string) =>
    fixtureTransition(f.path, "repair", {
      phase: "implementation",
      stage: "complete",
      head,
      verification: "Focused regression passes.",
    });
  await assert.rejects(
    complete(heads.unreported),
    /verified head from the repair report/,
  );
  await complete(heads.repaired);
  assert.equal((await f.read()).repairs.implementation?.head, heads.repaired);
});

test("GREEN pi-workflow: inspection errors degrade reviewers and keep implementers in flight", async () => {
  const f = await fixture();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const unavailable: Transport = async (args, timeout, env) => {
    if (args[0] === "get") throw new Error("daemon unavailable");
    return f.transport(args, timeout, env);
  };
  const degraded = await f.step(unavailable);
  assert.equal(degraded.recorded.length, 5);
  assert.ok(
    Object.values((await f.read()).rounds.planning?.reviews ?? {}).every(
      (review) =>
        review.status === "degraded" &&
        /daemon unavailable/.test(review.error ?? ""),
    ),
  );

  const g = await fixture();
  await g.review("planning");
  await handoff(
    g.path,
    { briefPath: g.artifactPath, planResolution: "Settled." },
    g.transport,
  );
  const flaky = await g.step(async (args, timeout, env) => {
    if (args[0] === "get") throw new Error("daemon unavailable");
    return g.transport(args, timeout, env);
  });
  assert.equal(flaky.result, "unchanged");
  // An unreadable terminal list never starts a possibly duplicate watcher.
  assert.equal(flaky.watcher?.status, "missing");
  assert.match(
    flaky.recorded[0],
    /handoff: inspect failed: .*daemon unavailable/,
  );
  assert.equal((await g.read()).handoff?.status, "running");
  assert.equal(
    (await g.step()).recorded[0],
    `handoff: complete at ${heads.first}`,
  );
});

test("GREEN pi-workflow: runner actions print one compact line and status stays the full read", async () => {
  const f = await fixture();
  const env = {
    AX_PI_CONTRACT: JSON.stringify({ role: "orchestrator" }),
    HC_TERMINAL_ID: orchestrator.terminalId,
  };
  const orderInput = join(f.dir, "order.json");
  await writeFile(
    orderInput,
    JSON.stringify({
      op: "add",
      id: "visibility",
      constraint: "Keep the repository private.",
      authorizationSource: "User message in this task",
    }),
  );
  const ordered = await captureStdout(() =>
    main([f.path, "order", orderInput], env, f.transport),
  );
  assert.equal(ordered.trimEnd().split("\n").length, 1);
  assert.deepEqual(JSON.parse(ordered), {
    action: "order",
    recorded: ["standingOrders"],
    ids: { order: "visibility" },
    result: "changed",
    next: {
      action: "review",
      detail: "Dispatch the planning review round",
    },
    watcher: { status: "stopped" },
  });
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step();
  const triageInput = join(f.dir, "triage.json");
  await writeFile(
    triageInput,
    JSON.stringify({ phase: "planning", decisions: [] }),
  );
  const triaged = await captureStdout(() =>
    main([f.path, "triage", triageInput], env, f.transport),
  );
  assert.equal(triaged.trimEnd().split("\n").length, 1);
  assert.deepEqual(JSON.parse(triaged), {
    action: "triage",
    recorded: ["decisions"],
    ids: {},
    result: "changed",
    next: {
      action: "handoff",
      detail:
        "After user acceptance, pass the planning resolutions in the handoff brief",
    },
    watcher: { status: "stopped" },
  });
  assert.doesNotMatch(triaged, /code-simplifier|outcomes|lenses/);
  const ticked = await captureStdout(() =>
    main([f.path, "tick"], env, f.transport),
  );
  assert.equal(JSON.parse(ticked).action, "tick");
  const status = JSON.parse(
    await captureStdout(() => main([f.path, "status"], env, f.transport)),
  );
  assert.ok(status.lenses.planning.length > 0);
  assert.ok(status.rounds.planning.reviews["review-architecture"].outcomes);
});

test("RED pi-workflow: only the worktree head binds review, never a prose or short SHA", async () => {
  const f = await fixture();
  await f.review("planning");
  f.replyWith(
    `Started from ${heads.second}; committed ${heads.first}.\n${reportEnvelope(implementerReport(heads.first))}`,
  );
  await f.accept();
  assert.deepEqual((await f.read()).handoff?.report, {
    ...implementerReport(heads.first),
    uncommitted: [],
  });
  for (const head of [heads.second, heads.first.slice(0, 7)])
    await assert.rejects(
      dispatchFixtureReview(
        f.path,
        { phase: "implementation", artifactPath: f.artifactPath, head },
        f.transport,
      ),
      /differs from the workflow worktree head/,
    );
  await dispatchFixtureReview(
    f.path,
    {
      phase: "implementation",
      artifactPath: f.artifactPath,
      head: heads.first,
    },
    f.transport,
  );
  assert.equal((await f.read()).rounds.implementation?.head, heads.first);
});

test("RED pi-workflow: missing, duplicate, malformed, or mismatched reports fail the session for the user", async () => {
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  const valid = reportEnvelope(implementerReport(heads.first));
  const headProblem =
    /Malformed implementer report: head must be a full 40- or 64-character object ID$/;
  const cases: [string, (f: Fixture) => void, RegExp][] = [
    [
      "missing",
      (f) => f.replyWith(`Committed ${heads.first}.`),
      /Missing or ambiguous final implementer report envelope/,
    ],
    [
      "duplicate",
      (f) => f.replyWith(`${valid}\n${valid}`),
      /Missing or ambiguous/,
    ],
    [
      "malformed",
      (f) => f.replyWith("AX_REPORT_BEGIN{not-json}AX_REPORT_END"),
      /JSON/,
    ],
    [
      "short head",
      (f) =>
        f.replyWith(reportEnvelope(implementerReport(heads.first.slice(0, 7)))),
      headProblem,
    ],
    [
      "41-character head",
      (f) => f.replyWith(reportEnvelope(implementerReport(`${heads.first}a`))),
      headProblem,
    ],
    [
      "63-character head",
      (f) =>
        f.replyWith(
          reportEnvelope(implementerReport(`${heads.first}${"a".repeat(23)}`)),
        ),
      headProblem,
    ],
    [
      "null list",
      (f) =>
        f.replyWith(
          reportEnvelope({
            ...implementerReport(heads.first),
            verification: null,
          }),
        ),
      /Malformed implementer report: verification must be a list of nonempty strings$/,
    ],
    [
      "nonstring list",
      (f) =>
        f.replyWith(
          reportEnvelope({ ...implementerReport(heads.first), commits: [1] }),
        ),
      /Malformed implementer report: commits must be a list of nonempty strings$/,
    ],
    [
      "near-miss list key",
      (f) =>
        f.replyWith(
          reportEnvelope({
            ...implementerReport(heads.first),
            risks: undefined,
            risk: ["x"],
          }),
        ),
      /Malformed implementer report: risks is absent and unrecognized keys are present: risk$/,
    ],
    [
      "head mismatch",
      (f) => {
        f.tree.head = heads.second;
      },
      /differs from worktree/,
    ],
    [
      "branch mismatch",
      (f) => {
        f.tree.branch = "main";
      },
      /differs from worktree/,
    ],
  ];
  for (const [name, arrange, error] of cases) {
    const f = await fixture();
    await f.review("planning");
    arrange(f);
    await handoff(
      f.path,
      { briefPath: f.artifactPath, planResolution: "Settled." },
      f.transport,
    );
    const failed = await f.step();
    assert.deepEqual(failed.recorded, ["handoff: failed"], name);
    assert.equal(failed.result, "awaiting-user", name);
    const state = await f.read();
    assert.equal(state.handoff?.report, undefined, name);
    assert.match(state.handoff?.error ?? "", error, name);
  }
});

test("GREEN pi-workflow: a matching report records uncommitted files as evidence", async () => {
  const f = await fixture();
  await f.review("planning");
  f.tree.uncommitted = [" M notes.md", "?? scratch.txt"];
  await f.accept();
  const handed = (await f.read()).handoff;
  assert.equal(handed?.status, "complete");
  assert.deepEqual(handed?.report?.uncommitted, [
    " M notes.md",
    "?? scratch.txt",
  ]);
});

test("GREEN pi-workflow: an implementer report records absent lists as [] and ignores an unrelated extra key", async () => {
  const lists = ["commits", "verification", "deviations", "risks"] as const;
  for (const omitted of lists) {
    const f = await fixture();
    await f.review("planning");
    f.replyWith(
      reportEnvelope({
        ...implementerReport(heads.first),
        [omitted]: undefined,
      }),
    );
    await f.accept();
    const handed = (await f.read()).handoff;
    assert.equal(handed?.status, "complete", omitted);
    assert.deepEqual(handed?.report?.[omitted], [], omitted);
  }
  const g = await fixture();
  await g.review("planning");
  g.replyWith(
    reportEnvelope({ ...implementerReport(heads.first), note: "extra" }),
  );
  await g.accept();
  assert.equal((await g.read()).handoff?.status, "complete");
  assert.deepEqual(
    parseReport(
      reportEnvelope({
        branch: "feature",
        head: heads.first,
      }),
    ),
    {
      branch: "feature",
      head: heads.first,
      commits: [],
      verification: [],
      deviations: [],
      risks: [],
    },
  );
});

const sessionBriefDeliveryScript =
  "Objective: typed deletion outcomes. Dispatch with hc run --bg. Reviewers, and only these: Astra, Sol, Opus. Publish a draft PR.";

test("RED pi-workflow: a session brief's reviewer roster cannot start implementation review before a verified implementer report", async () => {
  const f = await fixture();
  await writeFile(f.artifactPath, sessionBriefDeliveryScript);
  await assert.rejects(
    dispatchFixtureReview(
      f.path,
      {
        phase: "implementation",
        artifactPath: f.artifactPath,
        head: heads.first,
      },
      f.transport,
    ),
    /Implementation review requires a completed implementation handoff/,
  );
});

test("GREEN pi-workflow: brief delivery text reaches the implementer only as its snapshot, never as standing orders", async () => {
  const f = await fixture();
  await writeFile(f.artifactPath, sessionBriefDeliveryScript);
  await f.step();
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  await f.step();
  await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  await f.accept();
  const state = await f.read();
  assert.equal(state.standingOrders?.length ?? 0, 0);
  assert.match(tickPrompt(f.path, state), /Standing orders: none recorded\./);
  assert.equal(
    await readFile(state.handoff?.brief.path ?? "", "utf8"),
    sessionBriefDeliveryScript,
  );
});

type CleanupTerminal = {
  address: string;
  cwd: string;
  labels: Record<string, string>;
  parent: string | null;
  killed?: boolean;
  removed?: boolean;
};
async function cleanupFixture(
  options: {
    linked?: boolean;
    scratch?: "temp" | "repository" | "symlink";
  } = {},
) {
  const base = await realpath(await mkdtemp(join(tmpdir(), "herdr-cleanup-")));
  const gitEnv = {
    ...process.env,
    GIT_DIR: undefined,
    GIT_WORK_TREE: undefined,
    GIT_INDEX_FILE: undefined,
  };
  const git = (cwd: string, args: string[]) =>
    execFileSync("git", args, {
      cwd,
      env: gitEnv,
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  const repository = join(base, "repository");
  const tree = join(base, "tree");
  await mkdir(repository);
  git(repository, ["init", "-b", "main"]);
  git(repository, ["config", "user.email", "fixture@example.test"]);
  git(repository, ["config", "user.name", "Fixture"]);
  git(repository, ["commit", "--allow-empty", "-m", "fixture"]);
  git(repository, ["worktree", "add", "-b", "feature", tree]);
  const cwd = options.linked === false ? repository : tree;
  const temp = join(base, "tmp");
  await mkdir(temp);
  let scratch = join(temp, "scratch");
  if (options.scratch === "repository") scratch = join(repository, "scratch");
  if (options.scratch === "symlink") {
    await mkdir(join(base, "outside"));
    await symlink(join(base, "outside"), scratch);
  } else await mkdir(scratch);
  const routesPath = join(base, "routes.json");
  await writeFile(routesPath, JSON.stringify(fakeRouteTable()));
  const path = join(scratch, "state.json");
  const planPath = await fixturePlan(cwd);
  await writeFile(join(repository, ".git/info/exclude"), ".agents/plans/\n");
  await initialize(path, { cwd, routesPath, planPath });
  const workflowId = JSON.parse(await readFile(path, "utf8")).workflowId;
  await locked(path, (state) => {
    state.finished = "Observed final Ready state.";
  });
  const label = { "ax.workflow": workflowId };
  // The caller carries the workflow label too, as an orchestrator started from a workflow template would.
  const terminals: CleanupTerminal[] = [
    { address: "t0", cwd: base, labels: label, parent: null },
    { address: "t1", cwd, labels: label, parent: "t0" },
    { address: "t2", cwd, labels: label, parent: "t1" },
    { address: "t5", cwd: base, labels: {}, parent: null },
  ];
  const calls: string[][] = [];
  const fail: {
    kill?: boolean;
    killAddress?: string;
    rmAddress?: string;
    removedOnKill?: string;
    // This 1-based `ls --all` read still shows removed terminals live, as herdr-core did right after a kill.
    staleAllRead?: number;
  } = {};
  // Until the next `ls`, `get` agrees with a stale `ls --all` read.
  let stale = false;
  let allReads = 0;
  const transport: Transport = async (args) => {
    calls.push(args);
    if (args[0] === "ls") {
      // Like herdr-core 0.1.21: rows carry no labels, the `--label` filter matches nothing, and plain `ls` hides finished terminals.
      assert.ok(!args.includes("--label"), "hc ls --label matches nothing");
      const all = args.includes("--all");
      if (all) allReads++;
      stale = all && allReads === fail.staleAllRead;
      const rows = terminals.filter((terminal) =>
        stale ? true : !terminal.removed && (all || !terminal.killed),
      );
      return JSON.stringify({
        hidden_finished: all
          ? 0
          : terminals.filter((item) => item.killed && !item.removed).length,
        terminals: rows.map(({ address, cwd, parent, killed, removed }) => ({
          address,
          cwd,
          parent,
          state: killed && !removed && !stale ? "finished" : "live",
        })),
      });
    }
    const terminal = terminals.find((item) => item.address === args.at(-1));
    if (args[0] === "get" && terminal?.removed && stale)
      return JSON.stringify({
        address: terminal.address,
        cwd: terminal.cwd,
        labels: terminal.labels,
        parent: terminal.parent,
        state: "live",
      });
    if (!terminal || terminal.removed)
      throw Object.assign(new Error("Command failed"), {
        stdout: '{"error":{"kind":"not_found"}}',
      });
    if (args[0] === "get")
      return JSON.stringify({
        address: terminal.address,
        cwd: terminal.cwd,
        labels: terminal.labels,
        parent: terminal.parent,
        state: terminal.killed ? "finished" : "live",
      });
    if (args[0] === "kill") {
      if (fail.kill || terminal.address === fail.killAddress)
        throw new Error("hc core unavailable");
      // A --rm terminal is removed as it dies, so hc kill itself reports not_found.
      if (terminal.address === fail.removedOnKill) {
        terminal.removed = true;
        throw Object.assign(new Error("Command failed"), {
          stdout: `{"error":{"kind":"not_found","message":"${terminal.address} was removed"}}`,
        });
      }
      terminal.killed = true;
      return "{}";
    }
    assert.equal(args[0], "rm", args.join(" "));
    if (terminal.address === fail.rmAddress)
      throw new Error("hc core unavailable");
    terminal.removed = true;
    return "";
  };
  const head = git(cwd, ["rev-parse", "HEAD"]);
  const present = (target: string) =>
    stat(target).then(
      () => true,
      () => false,
    );
  const run = (
    overrides: Record<string, unknown> = {},
    roots = [temp],
    caller: { terminalId?: string; cwd?: string } = {
      terminalId: "t0",
      cwd: base,
    },
  ) =>
    cleanup(
      path,
      {
        authorizationSource: "User: clean up this workflow.",
        head,
        ...overrides,
      },
      caller,
      transport,
      roots,
    );
  const killed = () =>
    calls.filter((args) => args[0] === "kill").map((args) => args.at(-1));
  const untouched = async () => {
    assert.deepEqual(killed(), []);
    assert.ok(await present(tree));
    assert.ok(await present(path));
    assert.equal(JSON.parse(await readFile(path, "utf8")).cleanup, undefined);
  };
  return {
    base,
    repository,
    tree,
    scratch,
    path,
    workflowId,
    git,
    transport,
    calls,
    terminals,
    fail,
    killed,
    present,
    run,
    untouched,
  };
}
type CleanupFixture = Awaited<ReturnType<typeof cleanupFixture>>;

test("cleanup refuses an unresolved writer but may abandon a running reviewer with a note", async () => {
  const c = await cleanupFixture();
  await locked(c.path, (state) => {
    state.handoff = {
      status: "running",
      brief: { path: "b", sha256: "b" },
      planResolution: { path: "p", sha256: "p" },
    };
  });
  await assert.rejects(c.run(), /in flight: handoff/);
  await c.untouched();
  await locked(c.path, (state) => {
    delete state.handoff;
    const snapshot = { path: "fixture", sha256: "fixture" };
    state.rounds.planning = {
      fingerprint: "fixture",
      artifact: snapshot,
      lenses: snapshot,
      lensAssignments: {},
      reviews: { "review-quality": { status: "running" } },
    };
  });
  const result = await c.run();
  assert.equal(result.targets.scratch.status, "removed");
  assert.match(
    result.notes?.join(" ") ?? "",
    /Cleanup abandoned.*planning:review-quality/,
  );
});

async function proveLegacyAuthorCleanup(status: "ambiguous" | "conflict") {
  const c = await cleanupFixture();
  const author = { session: { status, sentAt: new Date().toISOString() } };
  await locked(c.path, (state) => {
    Object.assign(state, { orchestration: "planner-v2", author });
  });
  await assert.rejects(c.run(), /in flight: legacy plan writer/);
  await c.untouched();
  await locked(c.path, (state) => {
    const session =
      status === "ambiguous"
        ? { ...author.session, sentAt: new Date(0).toISOString() }
        : { ...author.session, conflict: { reports: [], roster: [] } };
    Object.assign(state, { author: { session } });
  });
  assert.equal((await c.run()).targets.scratch.status, "removed");
}

test("legacy cleanup ignores an author past its delivery timeout", () =>
  proveLegacyAuthorCleanup("ambiguous"));
test("legacy cleanup ignores an author with conflict evidence", () =>
  proveLegacyAuthorCleanup("conflict"));

test("cleanup waits for a timed-out gate's live probe to record its late 429", async () => {
  const c = await cleanupFixture();
  const now = Date.now();
  const deadline = now + 1_000;
  await locked(c.path, (state) => {
    state.publication = hostedReceipt;
    state.hosted = { ...hostedReceipt, status: "waiting", findings: [] };
    state.hostedMonitor = {
      deadline: hostedIso(deadline),
      probeCommand: ["probe"],
    };
  });
  const held = heldProbe();
  const running = tick(c.path, {}, c.transport, held.probe, () => now);
  await held.entered;
  const timedOut = await tick(
    c.path,
    {},
    c.transport,
    unexpectedProbe,
    () => deadline,
  );
  assert.deepEqual(timedOut.recorded, ["hosted: timed-out"]);
  assert.equal(timedOut.watcher.status, "stopped");
  try {
    await assert.rejects(c.run(), /Cleanup.*probe/);
    await c.untouched();
  } finally {
    held.resolve(transientObservation("rate-limited"));
    await running;
  }
  const state = JSON.parse(await readFile(c.path, "utf8")) as Workflow;
  assert.equal(state.hosted?.status, "timed-out");
  assert.equal(state.providerCooldown?.consecutive, 1);
  assert.equal(state.providerProbe, undefined);
  await assert.rejects(c.run(), /host cooldown/);
  await c.untouched();
  await locked(c.path, (state) => {
    if (state.providerCooldown)
      state.providerCooldown.until = hostedIso(now - 1);
  });
  assert.equal((await c.run()).targets.scratch.status, "removed");
});

test("GREEN pi-workflow: authorized cleanup removes labelled terminals children first, never the caller, then the clean linked worktree and the scratch folder", async () => {
  const c = await cleanupFixture();
  // A stale watcher is stopped by its stop generation and label before any other removal.
  c.terminals.push({
    address: "t3",
    cwd: c.scratch,
    labels: { "ax.workflow": c.workflowId, "ax.role": "watcher" },
    parent: "t0",
  });
  await locked(c.path, (state) => {
    state.watcherGenerations = 1;
    state.watcher = {
      generation: 1,
      terminal: "t3",
      parent: "t0",
      startedAt: new Date().toISOString(),
    };
  });
  // Runner-owned snapshots may quote workflow state without counting as another workflow.
  await mkdir(join(c.scratch, ".ax-snapshot-fixture"));
  await writeFile(
    join(c.scratch, ".ax-snapshot-fixture", "artifact.md"),
    await readFile(c.path, "utf8"),
  );
  const { targets } = await c.run();
  // The watcher stop leaves t3 finished; terminal removal then removes it without a second kill.
  assert.deepEqual(targets, {
    terminals: {
      status: "removed",
      target: `ax.workflow=${c.workflowId}`,
      reason: "t2, t1, t3",
    },
    worktree: { status: "removed", target: c.tree },
    scratch: { status: "removed", target: c.scratch },
  });
  assert.deepEqual(c.killed(), ["t3", "t2", "t1"]);
  // The caller and the unlabelled t5 are read for their labels but never killed or removed.
  for (const untouchedTerminal of ["t0", "t5"])
    assert.ok(
      !c.calls.some(
        (args) =>
          args.at(-1) === untouchedTerminal && ["kill", "rm"].includes(args[0]),
      ),
    );
  assert.equal(await c.present(c.tree), false);
  assert.equal(await c.present(c.scratch), false);
  assert.doesNotMatch(c.git(c.repository, ["worktree", "list"]), /tree/);
  assert.match(c.git(c.repository, ["branch", "--list", "feature"]), /feature/);
  assert.ok(c.calls.every((args) => !args.includes("--force")));
});

test("RED pi-workflow: cleanup counts a not_found kill of a terminal removed as it dies as success", async () => {
  const c = await cleanupFixture();
  c.terminals.push({
    address: "t3",
    cwd: c.scratch,
    labels: { "ax.workflow": c.workflowId, "ax.role": "watcher" },
    parent: "t0",
  });
  c.fail.removedOnKill = "t3";
  const { targets } = await c.run();
  assert.deepEqual(targets.terminals, {
    status: "removed",
    target: `ax.workflow=${c.workflowId}`,
    reason: "t2, t1, t3",
  });
  assert.deepEqual(c.killed(), ["t2", "t1", "t3"]);
  assert.equal(targets.scratch.status, "removed");
});

test("RED pi-workflow: cleanup removes a finished labelled worker that plain hc ls hides, kills only live workers, and never touches the caller", async () => {
  const c = await cleanupFixture();
  // An exited worker or a reviewer killed at timeout: finished, hidden from plain `ls`, labels still visible through `get`.
  c.terminals.push({
    address: "t4",
    cwd: c.scratch,
    labels: { "ax.workflow": c.workflowId },
    parent: "t0",
    killed: true,
  });
  const { targets } = await c.run();
  assert.equal(targets.terminals.status, "removed");
  assert.match(targets.terminals.reason ?? "", /\bt4\b/);
  assert.ok(c.terminals.find((item) => item.address === "t4")?.removed);
  // Finished t4 gets rm without kill; live t1 and t2 keep kill then rm.
  assert.deepEqual(c.killed(), ["t2", "t1"]);
  for (const address of ["t1", "t2"]) {
    const order = c.calls
      .filter((args) => args.at(-1) === address)
      .map((args) => args[0])
      .filter((verb) => verb === "kill" || verb === "rm");
    assert.deepEqual(order, ["kill", "rm"], address);
  }
  assert.ok(
    c.calls.some((args) => args[0] === "rm" && args.at(-1) === "t4"),
    "finished t4 is removed",
  );
  assert.ok(
    !c.calls.some(
      (args) => args.at(-1) === "t0" && ["kill", "rm"].includes(args[0]),
    ),
    "the caller is excluded",
  );
  // Enumeration and the final residual check include finished terminals.
  const allReads = c.calls.filter(
    (args) => args[0] === "ls" && args.includes("--all"),
  );
  assert.ok(allReads.length >= 2, "cleanup enumerates with hc ls --all");
  assert.equal(targets.scratch.status, "removed");
});

test("RED pi-workflow: a just-removed terminal still read live once is re-read before cleanup reports it remaining", async () => {
  const c = await cleanupFixture();
  // The first `ls --all` read enumerates; the second, the residual check, is stale once.
  c.fail.staleAllRead = 2;
  const { targets } = await c.run();
  assert.deepEqual(targets.terminals, {
    status: "removed",
    target: `ax.workflow=${c.workflowId}`,
    reason: "t2, t1",
  });
  const allReads = c.calls.filter(
    (args) => args[0] === "ls" && args.includes("--all"),
  );
  assert.equal(allReads.length, 3, "the stale residual read is retried once");
  assert.equal(targets.scratch.status, "removed");
});

test("RED pi-workflow: a runner call deletes wake requests bound to another session's nonce, and cleanup deletes only this workflow's request", async () => {
  const c = await cleanupFixture();
  const directory = join(wakeRoot(), "t0");
  await mkdir(directory, { recursive: true });
  const request = (workflow: string, nonce: string): WakeRequest => ({
    workflow,
    nonce,
    generation: 1,
    n: 1,
    prompt: "AX orchestration tick. Run `node runner`",
  });
  const files = {
    own: join(directory, `${c.workflowId}.json`),
    concurrent: join(directory, "other-workflow.json"),
    stale: join(directory, "abandoned-workflow.json"),
    malformed: join(directory, "broken.json"),
  };
  await writeFile(join(directory, "session.json"), '{"nonce":"current"}');
  await writeFile(files.own, JSON.stringify(request(c.workflowId, "current")));
  await writeFile(
    files.concurrent,
    JSON.stringify(request("other-workflow", "current")),
  );
  // Left by a crashed Pi session at this address, it would never be delivered, so the runner removes it.
  await writeFile(
    files.stale,
    JSON.stringify(request("abandoned-workflow", "previous")),
  );
  await writeFile(files.malformed, "{");
  await syncWatcher(c.path, "t0", c.transport);
  assert.deepEqual(JSON.parse(await readFile(c.path, "utf8")).wake, {
    root: wakeRoot(),
    address: "t0",
    nonce: "current",
  });
  assert.equal(await c.present(files.stale), false);
  assert.ok(await c.present(files.own));
  await c.run();
  assert.equal(await c.present(files.stale), false);
  assert.equal(await c.present(files.malformed), false);
  assert.equal(await c.present(files.own), false);
  // Another workflow ticking the same orchestrator keeps its pending request.
  assert.ok(await c.present(files.concurrent));
  assert.ok(await c.present(join(directory, "session.json")));
});

test("RED pi-workflow: a refused cleanup leaves a live watcher, its stop file, and wake requests untouched", async () => {
  const refusals: [string, (c: CleanupFixture) => Promise<unknown>, RegExp][] =
    [
      [
        "unfinished without a reason",
        async (c) => {
          await locked(c.path, (state) => {
            delete state.finished;
          });
          return c.run();
        },
        /requires a reason/,
      ],
      [
        "an invalid scratch folder",
        async (c) => {
          await mkdir(join(c.base, "elsewhere"));
          return c.run({}, [join(c.base, "elsewhere")]);
        },
        /outside the temporary roots/,
      ],
    ];
  for (const [name, act, message] of refusals) {
    const c = await cleanupFixture();
    c.terminals.push({
      address: "t3",
      cwd: c.scratch,
      labels: { "ax.workflow": c.workflowId, "ax.role": "watcher" },
      parent: "t0",
    });
    await locked(c.path, (state) => {
      state.watcherGenerations = 1;
      state.watcher = {
        generation: 1,
        terminal: "t3",
        parent: "t0",
        startedAt: new Date().toISOString(),
      };
      state.wake = { root: wakeRoot(), address: "t0", nonce: "current" };
    });
    const directory = join(wakeRoot(), "t0");
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "session.json"), '{"nonce":"current"}');
    const own = join(directory, `${c.workflowId}.json`);
    const stale = join(directory, `stale-${c.workflowId}.json`);
    await writeFile(
      own,
      JSON.stringify({ workflow: c.workflowId, nonce: "current" }),
    );
    await writeFile(
      stale,
      JSON.stringify({ workflow: "stale", nonce: "previous" }),
    );
    await assert.rejects(act(c), message, name);
    await c.untouched();
    assert.equal(await c.present(join(c.scratch, "watcher-stop")), false, name);
    assert.ok(await c.present(own), name);
    assert.ok(await c.present(stale), name);
    const saved = JSON.parse(await readFile(c.path, "utf8"));
    assert.equal(saved.watcher?.terminal, "t3", name);
  }
});

test("RED pi-workflow: cleanup refuses unsafe targets and removes nothing", async () => {
  const refusals: [
    string,
    Parameters<typeof cleanupFixture>[0],
    (c: CleanupFixture) => Promise<unknown>,
    RegExp,
  ][] = [
    [
      "work in flight",
      {},
      async (c) => {
        await locked(c.path, (state) => {
          const snapshot = { path: c.path, sha256: "d".repeat(64) };
          state.handoff = {
            status: "running",
            brief: snapshot,
            planResolution: snapshot,
          };
        });
        return c.run();
      },
      /in flight: handoff/,
    ],
    [
      "unfinished without a reason",
      {},
      async (c) => {
        await locked(c.path, (state) => {
          delete state.finished;
        });
        return c.run();
      },
      /requires a reason/,
    ],
    [
      "a short head",
      {},
      (c) => c.run({ head: "abc1234" }),
      /expected full worktree head/,
    ],
    [
      "a scratch folder outside the temporary roots",
      {},
      async (c) => {
        await mkdir(join(c.base, "elsewhere"));
        return c.run({}, [join(c.base, "elsewhere")]);
      },
      /outside the temporary roots/,
    ],
    [
      "a symlinked scratch path resolving outside the temporary roots",
      { scratch: "symlink" },
      (c) => c.run(),
      /resolves to .*outside, outside the temporary roots/,
    ],
    [
      "a scratch folder inside a Git work tree",
      { scratch: "repository" },
      (c) => c.run({}, [c.base]),
      /inside a Git repository/,
    ],
    [
      "a scratch folder holding another workflow's state",
      {},
      async (c) => {
        await mkdir(join(c.scratch, "other"));
        await writeFile(
          join(c.scratch, "other", "state.json"),
          await readFile(c.path, "utf8"),
        );
        return c.run();
      },
      /another workflow's runner state/,
    ],
    [
      "a scratch folder holding another workflow's extensionless state",
      {},
      async (c) => {
        await writeFile(
          join(c.scratch, "other-state"),
          await readFile(c.path, "utf8"),
        );
        return c.run();
      },
      /another workflow's runner state at .*other-state/,
    ],
  ];
  for (const [name, options, act, message] of refusals) {
    const c = await cleanupFixture(options);
    await assert.rejects(act(c), message, name);
    await c.untouched();
  }
});

test("GREEN pi-workflow: cleanup skips a worktree it cannot safely remove and reports why", async () => {
  const skips: [
    string,
    Parameters<typeof cleanupFixture>[0],
    (c: CleanupFixture) => Promise<{ targets: Record<string, unknown> }>,
    RegExp,
  ][] = [
    ["a main checkout", { linked: false }, (c) => c.run(), /^main checkout$/],
    [
      "a dirty worktree",
      {},
      async (c) => {
        await writeFile(join(c.tree, "unsaved.txt"), "work");
        return c.run();
      },
      /uncommitted changes: \?\? unsaved\.txt/,
    ],
    [
      "a head mismatch",
      {},
      (c) => c.run({ head: "f".repeat(40) }),
      /not the expected f{40}/,
    ],
    [
      "an unlabelled live terminal working inside it",
      {},
      async (c) => {
        c.terminals.push({
          address: "t6",
          cwd: join(c.tree, "sub"),
          labels: {},
          parent: null,
        });
        return c.run();
      },
      /live terminals work inside it: t6/,
    ],
    [
      "a caller whose cwd is inside it",
      {},
      (c) => c.run({}, undefined, { terminalId: "t0", cwd: c.tree }),
      /caller's working directory is inside the worktree/,
    ],
  ];
  for (const [name, options, act, reason] of skips) {
    const c = await cleanupFixture(options);
    const { targets } = await act(c);
    const worktree = targets.worktree as { status: string; reason: string };
    assert.equal(worktree.status, "skipped", name);
    assert.match(worktree.reason, reason, name);
    assert.ok(
      await c.present(options?.linked === false ? c.repository : c.tree),
    );
    assert.equal(
      (targets.scratch as { status: string }).status,
      "removed",
      name,
    );
  }

  const unbound = await cleanupFixture();
  await locked(unbound.path, (state) => {
    delete state.scratch;
  });
  const skippedScratch = await unbound.run();
  assert.equal(skippedScratch.targets.worktree.status, "removed");
  assert.deepEqual(skippedScratch.targets.scratch, {
    status: "skipped",
    target: unbound.scratch,
    reason: "state has no recorded scratch binding",
  });
  assert.ok(await unbound.present(unbound.path));
});

test("RED pi-workflow: once cleanup starts, every orchestrator action except status refuses", async () => {
  const c = await cleanupFixture();
  // A locked worktree stops cleanup after it is recorded and before the scratch folder goes.
  c.git(c.repository, ["worktree", "lock", c.tree]);
  await assert.rejects(c.run(), /stopped at worktree removal/);
  const artifactPath = join(c.base, "artifact.md");
  await writeFile(artifactPath, "Plan artifact");
  await assert.rejects(
    dispatchReview(c.path, { phase: "planning", artifactPath }, c.transport),
    /Cleanup already started/,
  );
  await assert.rejects(
    fixtureTransition(c.path, "order", {
      op: "add",
      id: "late-order",
      constraint: "Keep going.",
      authorizationSource: "User message in this task",
    }),
    /Cleanup already started/,
  );
  await assert.rejects(
    tick(c.path, { terminalId: "t0" }, c.transport),
    /Cleanup already started/,
  );
  await assert.rejects(c.run(), /already started/);
  const state = JSON.parse(await readFile(c.path, "utf8")) as Workflow;
  assert.equal(state.rounds.planning, undefined);
  assert.equal(state.standingOrders.length, 0);
  assert.ok(state.cleanup);
});

test("RED pi-workflow: a failed cleanup step stops without retry and reports removed and remaining targets", async () => {
  const receiptOf = (error: unknown) =>
    JSON.parse(
      String((error as Error).message)
        .split("\n")
        .at(-1) ?? "",
    ).targets;

  // The reservation is saved before the first kill, so a later kill or rm failure leaves a receipt and a refusing state.
  for (const failure of ["killAddress", "rmAddress"] as const) {
    const partial = await cleanupFixture();
    partial.fail[failure] = "t1";
    const error = await partial.run().catch((caught) => caught);
    assert.match(String(error), /stopped at terminal removal/, failure);
    assert.match(String(error), /hc core unavailable/, failure);
    const receipt = receiptOf(error);
    assert.equal(receipt.terminals.status, "remaining", failure);
    assert.match(receipt.terminals.reason, /removed: t2; remaining: t1/);
    assert.equal(receipt.worktree.status, "remaining", failure);
    assert.equal(receipt.scratch.status, "remaining", failure);
    assert.ok(await partial.present(partial.tree));
    const saved = JSON.parse(await readFile(partial.path, "utf8")) as Workflow;
    assert.ok(saved.cleanup?.startedAt, failure);
    assert.deepEqual(saved.cleanup?.receipt, receipt, failure);
    await assert.rejects(
      tick(partial.path, { terminalId: "t0" }, partial.transport),
      /Cleanup already started/,
    );
    await assert.rejects(partial.run(), /already started/);
  }

  const unkillable = await cleanupFixture();
  unkillable.fail.kill = true;
  const killError = await unkillable.run().catch((caught) => caught);
  assert.match(String(killError), /stopped at terminal removal/);
  assert.equal(receiptOf(killError).terminals.status, "remaining");
  assert.ok(await unkillable.present(unkillable.tree));
  assert.ok(await unkillable.present(unkillable.path));

  const locked_ = await cleanupFixture();
  locked_.git(locked_.repository, ["worktree", "lock", locked_.tree]);
  const lockError = await locked_.run().catch((error) => error);
  assert.match(String(lockError), /stopped at worktree removal/);
  assert.equal(receiptOf(lockError).terminals.status, "removed");
  assert.equal(receiptOf(lockError).worktree.status, "remaining");
  assert.equal(receiptOf(lockError).scratch.status, "remaining");
  assert.ok(await locked_.present(locked_.path));

  const scratch = await cleanupFixture();
  const sealed = join(scratch.scratch, "sealed");
  await mkdir(sealed);
  await writeFile(join(sealed, "note.md"), "kept");
  await chmod(sealed, 0o500);
  try {
    const scratchError = await scratch.run().catch((error) => error);
    assert.match(String(scratchError), /stopped at scratch deletion/);
    assert.deepEqual(
      Object.values(receiptOf(scratchError)).map(
        (target) => (target as { status: string }).status,
      ),
      ["removed", "removed", "remaining"],
    );
  } finally {
    await chmod(sealed, 0o700);
  }
});

const consultWorkers = ["consult:consult-primary", "consult:consult-secondary"];
async function consultBrief(f: { dir: string }) {
  const path = join(f.dir, "consult-brief.md");
  await writeFile(
    path,
    "Question: which delivery shape fits? Read skills/herdr-orchestration.",
  );
  return path;
}
const consultAgent = (
  state: Workflow,
  role: "consult-primary" | "consult-secondary",
) => state.consult?.sessions[role]?.agentId ?? "";
const consultStatuses = (state: Workflow) =>
  Object.values(state.consult?.sessions ?? {}).map((session) => session.status);

test("GREEN pi-workflow: consult launches both roles concurrently on a sorted fingerprint and tick records their advice", async () => {
  const f = await fixture();
  const briefPath = await consultBrief(f);
  await fixtureTransition(f.path, "order", {
    op: "add",
    id: "scope",
    constraint: "Stay inside the runner.",
    authorizationSource: "User said so.",
  });
  await dispatchConsult(
    f.path,
    { briefPath, roles: ["consult-secondary", "consult-primary"] },
    f.transport,
  );
  const state = await f.read();
  const brief = await readFile(briefPath, "utf8");
  assert.ok(state.consult);
  assert.equal(Object.hasOwn(state.consult, "planners"), false);
  assert.equal(Object.hasOwn(state.consult, "roles"), false);
  assert.deepEqual(Object.keys(state.consult.sessions), [
    "consult-primary",
    "consult-secondary",
  ]);
  assert.equal(
    state.consult?.fingerprint,
    createHash("sha256")
      .update(
        JSON.stringify({
          brief,
          roles: ["consult-primary", "consult-secondary"],
        }),
      )
      .digest("hex"),
  );
  assert.equal(await readFile(state.consult?.brief.path ?? "", "utf8"), brief);
  assert.deepEqual(consultStatuses(state), ["running", "running"]);
  assert.equal(runs(f), 2);
  for (const role of ["consult-primary", "consult-secondary"] as const) {
    const session = f.sessions.get(consultAgent(state, role));
    assert.equal(session?.labels["ax.role"], role);
    assert.deepEqual(session?.argv.slice(2, 6), [
      role,
      "openai-codex",
      `model-${role}`,
      "low",
    ]);
    assert.match(session?.prompt ?? "", /^Assignment digest: [a-f0-9]{64}/);
    const assignment = await readFile(
      /assignment is (\S+?); /.exec(session?.prompt ?? "")?.[1] ?? "",
      "utf8",
    );
    assert.ok(assignment.includes(state.consult?.brief.path ?? "-"));
    assert.match(assignment, /AX_CONSULT_BEGIN/);
    assert.match(assignment, /- scope: Stay inside the runner\./);
  }
  const ticked = await f.step();
  assert.deepEqual(ticked.recorded.sort(), [
    "consult:consult-primary: complete",
    "consult:consult-secondary: complete",
  ]);
  const recorded = await f.read();
  for (const role of ["consult-primary", "consult-secondary"] as const) {
    assert.deepEqual(recorded.consult?.sessions[role]?.advice, consultAdvice);
    assertStoppedOnce(f, consultAgent(recorded, role));
  }
  // Complete advice never yields triage or a user gate.
  assert.equal(actionOf(ticked), "review");
  assert.equal("consulting" in ticked, false);
  assert.equal(f.watchers().length, 0);

  // A second consult archives the first.
  await dispatchConsult(
    f.path,
    { briefPath, roles: ["consult-secondary"] },
    f.transport,
  );
  const second = await f.read();
  assert.equal(second.priorConsults?.length, 1);
  assert.equal(
    second.priorConsults?.[0].fingerprint,
    recorded.consult?.fingerprint,
  );
  assert.deepEqual(Object.keys(second.consult?.sessions ?? {}), [
    "consult-secondary",
  ]);
  await assert.rejects(
    adopt(
      f.path,
      {
        worker: "consult:consult-secondary",
        agentId: consultAgent(second, "consult-secondary"),
        branch: "feature",
        head: heads.first,
      },
      f.transport,
      worktrees.get(f.path),
    ),
    /not an adoptable worker/,
  );
});

test("pi-workflow: a legacy consult roster does not override the session keys", async () => {
  const f = await fixture();
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f), roles: ["consult-secondary"] },
    f.transport,
  );
  const state = await f.read();
  assert.ok(state.consult);
  Object.assign(state.consult, { planners: ["consult-primary"] });
  await writeFile(f.path, JSON.stringify(state));
  assert.deepEqual((await f.step()).recorded, [
    "consult:consult-secondary: complete",
  ]);
  const settled = (await f.read()).consult;
  assert.ok(settled);
  assert.deepEqual(
    settled.sessions["consult-secondary"]?.advice,
    consultAdvice,
  );
  assert.equal(Object.hasOwn(settled, "planners"), false);
});

test("RED pi-workflow: a consult recorded under a retired consult ID still settles, and a new consult on that state names init", async () => {
  const f = await fixture();
  const briefPath = await consultBrief(f);
  await dispatchConsult(
    f.path,
    { briefPath, roles: ["consult-secondary"] },
    f.transport,
  );
  // Rewrite the saved state and the session label as the runner wrote them before the rename.
  const agent = consultAgent(await f.read(), "consult-secondary");
  const session = f.sessions.get(agent);
  assert.ok(session);
  session.labels["ax.role"] = "planner-fable";
  session.argv[2] = "planner-fable";
  f.replies.set(
    agent,
    consultEnvelope((await f.read()).consult?.fingerprint ?? ""),
  );
  const legacy = (await readFile(f.path, "utf8"))
    .replaceAll('"consult-primary"', '"planner-astra"')
    .replaceAll('"consult-secondary"', '"planner-fable"');
  await writeFile(f.path, legacy);
  const running = nextStep(await f.read());
  assert.deepEqual(running.result === "changed" && running.consulting, [
    "consult:planner-fable",
  ]);
  const ticked = await f.step();
  assert.deepEqual(ticked.recorded, ["consult:planner-fable: complete"]);
  await assert.rejects(
    dispatchConsult(f.path, { briefPath }, f.transport),
    /no consult routes; run `init` on a new state/,
  );
});

test("RED pi-workflow: consult refusals record nothing", async () => {
  const f = await fixture();
  const briefPath = await consultBrief(f);
  const before = await readFile(f.path, "utf8");
  const legacyInput = { briefPath, planners: ["consult-primary"] };
  await assert.rejects(
    dispatchConsult(f.path, legacyInput, f.transport),
    /Use `roles`, not `planners`, for consult input/,
  );
  for (const [roles, message] of [
    [[], /nonempty list of distinct names/],
    [["consult-primary", "consult-primary"], /distinct names/],
    [["planner-sol"], /consult-primary, consult-secondary/],
    [["planner-astra"], /consult-primary, consult-secondary/],
    [["planner"], /distinct names/],
  ] as const)
    await assert.rejects(
      dispatchConsult(f.path, { briefPath, roles: [...roles] }, f.transport),
      message,
    );
  assert.equal(await readFile(f.path, "utf8"), before);
  assert.equal(runs(f), 0);

  await dispatchConsult(f.path, { briefPath }, f.transport);
  for (const session of f.sessions.values()) session.status = "running";
  const running = await readFile(f.path, "utf8");
  await assert.rejects(
    dispatchConsult(f.path, { briefPath }, f.transport),
    /has not settled: consult:consult-primary \(running; run `tick`\), consult:consult-secondary/,
  );
  assert.equal(await readFile(f.path, "utf8"), running);
  assert.equal(runs(f), 2);

  const g = await fixture();
  const finished = await g.read();
  finished.finished = "Finished elsewhere.";
  await writeFile(g.path, JSON.stringify(finished));
  await assert.rejects(
    dispatchConsult(g.path, { briefPath }, g.transport),
    /already finished/,
  );
  assert.equal(runs(g), 0);
});

test("GREEN pi-workflow: a state initialized before consult routes keeps working and only consult refuses, naming init", async () => {
  const f = await fixture();
  const legacy = await f.read();
  const routes = legacy.routes as Partial<Workflow["routes"]>;
  delete routes["consult-primary"];
  delete routes["consult-secondary"];
  await writeFile(f.path, JSON.stringify(legacy));
  const status = await captureStdout(() => main([f.path, "status"], {}));
  assert.equal(JSON.parse(status).routes["consult-primary"], undefined);
  assert.equal("kind" in (JSON.parse(status).handoff ?? {}), false);
  await f.review("planning");
  await f.accept();
  assert.equal(actionOf(await f.step()), "review");
  const launches = runs(f);
  const before = await readFile(f.path, "utf8");
  await assert.rejects(
    dispatchConsult(f.path, { briefPath: await consultBrief(f) }, f.transport),
    /no consult routes; run `init`/,
  );
  assert.equal(await readFile(f.path, "utf8"), before);
  assert.equal(runs(f), launches);
  // Persisted workers carry no kind; it is derived on every read.
  assert.ok(!JSON.stringify(await f.read()).includes('"kind"'));
});

test("GREEN pi-workflow: a consult role launches on the route recorded at init, and a route change applies only to a new init", async () => {
  const f = await fixture();
  const routesPath = join(f.dir, "routes.json");
  const changed = fakeRouteTable();
  changed["consult-secondary"].routes = [
    "claude-bridge/claude-fable-5-2:medium",
  ];
  await writeFile(routesPath, JSON.stringify(changed));
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f), roles: ["consult-secondary"] },
    f.transport,
  );
  const state = await f.read();
  assert.deepEqual(
    f.sessions.get(consultAgent(state, "consult-secondary"))?.argv.slice(2, 6),
    ["consult-secondary", "openai-codex", "model-consult-secondary", "low"],
  );
  const renewed = join(f.dir, "renewed.json");
  await initialize(renewed, {
    cwd: f.dir,
    routesPath,
    planPath: f.artifactPath,
  });
  assert.equal(
    JSON.parse(await readFile(renewed, "utf8")).routes["consult-secondary"]
      .model,
    "claude-fable-5-2",
  );
});

test("RED pi-workflow: init fails naming a missing consult route", async () => {
  const f = await fixture();
  const { "consult-secondary": _, ...missing } = f.table;
  await writeFile(f.routesPath, JSON.stringify(missing));
  await assert.rejects(
    initialize(join(f.dir, "next", "state.json"), {
      cwd: f.dir,
      planPath: f.artifactPath,
      routesPath: f.routesPath,
    }),
    /Route table lacks the single consult-secondary route/,
  );
});

// A person's `/side` command starts the side role in a Herdr tab; the runner never launches or reviews it.
const sideRoute = resolvePiRoutes("personal").side;

test("GREEN pi-workflow: a route table that lists the person-started side role leaves the runner's roles unchanged", async () => {
  const f = await fixture();
  await writeFile(
    f.routesPath,
    JSON.stringify({ ...f.table, side: sideRoute }),
  );
  const path = join(f.dir, "side", "state.json");
  await mkdir(dirname(path), { recursive: true });
  await initialize(path, {
    cwd: f.dir,
    routesPath: f.routesPath,
    planPath: f.artifactPath,
  });
  const state = await fixtureTransition(path, "policy", {
    deliveryPolicy: {
      provider: "github",
      repository: "owner/repo",
      ci: "not-required",
      reviewer: "not-required",
      source: "fixture policy",
      sourceFingerprint: policySourceFingerprint,
    },
  });
  assert.equal(Object.hasOwn(state.routes, "side"), false);
  assert.equal(
    Object.keys(state.routes).sort().join(","),
    [...fakeRoles].sort().join(","),
  );
});

test("RED pi-workflow: the runner has no side phase, so a review naming side is refused and launches nothing", async () => {
  const f = await fixture();
  await writeFile(
    f.routesPath,
    JSON.stringify({ ...f.table, side: sideRoute }),
  );
  const before = f.calls.length;
  await assert.rejects(
    dispatchReview(
      f.path,
      { phase: "side" as never, artifactPath: f.artifactPath },
      f.transport,
      worktrees.get(f.path),
    ),
    /Expected planning or implementation phase/,
  );
  assert.equal(
    f.calls.slice(before).some((args) => args[0] === "run"),
    false,
  );
});

test("RED pi-workflow: malformed, mismatched, timed-out, and erroring consults degrade without gating", async () => {
  const f = await fixture();
  const briefPath = await consultBrief(f);
  await dispatchConsult(f.path, { briefPath }, f.transport);
  const state = await f.read();
  f.replies.set(
    consultAgent(state, "consult-primary"),
    "Advice without an envelope.",
  );
  f.replies.set(
    consultAgent(state, "consult-secondary"),
    consultEnvelope("0".repeat(64)),
  );
  const ticked = await f.step();
  assert.deepEqual(ticked.recorded.sort(), [
    "consult:consult-primary: degraded (advice unavailable)",
    "consult:consult-secondary: degraded (advice unavailable)",
  ]);
  const degraded = await f.read();
  assert.match(
    degraded.consult?.sessions["consult-primary"]?.error ?? "",
    /Missing or ambiguous final consult envelope/,
  );
  assert.match(
    degraded.consult?.sessions["consult-secondary"]?.error ?? "",
    /fingerprint mismatch/,
  );
  assert.equal(actionOf(ticked), "review");

  const g = await fixture();
  await dispatchConsult(g.path, { briefPath }, g.transport);
  const running = await g.read();
  const astra = consultAgent(running, "consult-primary");
  const fable = consultAgent(running, "consult-secondary");
  const session = g.sessions.get(astra);
  assert.ok(session);
  session.status = "running";
  const erroring: Transport = async (args, timeout, env) => {
    if (args[0] === "get" && args.at(-1) === fable)
      throw new Error("provider unavailable");
    return g.transport(args, timeout, env);
  };
  const timedOut = await g.step(erroring, undefined, later(601_000));
  assert.deepEqual(timedOut.recorded.sort(), [
    "consult:consult-primary: degraded (advice unavailable)",
    "consult:consult-secondary: degraded (advice unavailable)",
  ]);
  const after = await g.read();
  assert.match(
    after.consult?.sessions["consult-primary"]?.error ?? "",
    /Consult role exceeded the 600s timeout/,
  );
  assert.match(
    after.consult?.sessions["consult-secondary"]?.error ?? "",
    /provider unavailable/,
  );
  assert.ok(
    g.calls.some((args) => args[0] === "kill" && args.at(-1) === astra),
  );
  assert.equal(actionOf(timedOut), "review");
});

test("RED pi-workflow: an undelivered consult gets one retry-launch, and a second non-delivery degrades it", async () => {
  const f = await fixture();
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f), roles: ["consult-secondary"] },
    f.transport,
  );
  const neverBegan = () => {
    for (const [id, session] of f.sessions) {
      session.prompt = "Start inertly.";
      f.replies.set(id, startupReply);
    }
  };
  neverBegan();
  // Inside the timeout a consult still at its startup reply stays in flight.
  const waiting = await f.step();
  assert.deepEqual(consultStatuses(await f.read()), ["running"]);
  assert.deepEqual(waiting.result === "changed" && waiting.consulting, [
    "consult:consult-secondary",
  ]);
  const first = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(first.recorded, ["consult:consult-secondary: undelivered"]);
  assert.equal(actionOf(first), "retry-launch");
  const lost = consultAgent(await f.read(), "consult-secondary");
  // An undelivered consult, before or after its automatic retry, is never replaced or abandoned.
  const refusesUndelivered = async () => {
    const unsettled =
      /consult:consult-secondary \(undelivered; run `retry-launch`\)/;
    await assert.rejects(
      dispatchConsult(
        f.path,
        { briefPath: await consultBrief(f) },
        f.transport,
      ),
      unsettled,
    );
    await assert.rejects(
      fixtureTransition(f.path, "finish", hostedReceipt),
      unsettled,
    );
  };
  await refusesUndelivered();
  const saved = await readFile(f.path, "utf8");
  const spent = await f.read();
  const fable = spent.consult?.sessions["consult-secondary"];
  assert.ok(fable);
  fable.attempts = [{ ...fable }];
  await writeFile(f.path, JSON.stringify(spent));
  await refusesUndelivered();
  await writeFile(f.path, saved);
  await retryLaunch(
    f.path,
    { worker: "consult:consult-secondary", agentId: lost },
    f.transport,
    async () => {
      throw new Error("Consults have no worktree baseline");
    },
  );
  const relaunched = await f.read();
  assert.deepEqual(consultStatuses(relaunched), ["running"]);
  assert.notEqual(consultAgent(relaunched, "consult-secondary"), lost);
  neverBegan();
  const second = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(second.recorded, [
    "consult:consult-secondary: degraded (advice unavailable)",
  ]);
  assert.equal(actionOf(second), "review");
  assert.equal(runs(f), 2);
});

test("GREEN pi-workflow: running consults never block review, handoff, or repair, but keep the watcher running", async () => {
  const f = await fixture();
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f) },
    f.transport,
  );
  const consultAgents = [...f.sessions.keys()];
  for (const id of consultAgents) {
    const session = f.sessions.get(id);
    if (session) session.status = "running";
  }
  await dispatchFixtureReview(
    f.path,
    { phase: "planning", artifactPath: f.artifactPath },
    f.transport,
  );
  const reviewed = await f.step();
  assert.equal(reviewed.recorded.length, 5);
  assert.equal(actionOf(reviewed), "triage");
  assert.deepEqual(
    reviewed.result === "changed" && reviewed.consulting,
    consultWorkers,
  );
  assert.equal(f.watchers().length, 1);
  assert.ok(reviewed.watcher);
  await fixtureTransition(f.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  const acceptance = nextStep(await f.read());
  assert.equal(actionOf(acceptance), "handoff");
  assert.deepEqual(
    acceptance.result === "changed" && acceptance.consulting,
    consultWorkers,
  );
  await handoff(
    f.path,
    { briefPath: f.artifactPath, planResolution: "Settled." },
    f.transport,
  );
  const implementer = (await f.read()).handoff?.agentId ?? "";
  const implementing = f.sessions.get(implementer);
  assert.ok(implementing);
  implementing.status = "running";
  const busy = await f.step();
  assert.equal(busy.result, "unchanged");
  assert.deepEqual(busy.result === "unchanged" && busy.inFlight, ["handoff"]);
  implementing.status = "idle";
  assert.equal(actionOf(await f.step()), "review");
  await findingRound(f);
  f.reportHead(heads.repaired);
  await dispatchRepair(
    f.path,
    { phase: "implementation", briefPath: f.repairBrief },
    f.transport,
  );
  assert.equal(
    (await f.read()).repairs.implementation?.session?.status,
    "running",
  );
  assert.deepEqual(consultStatuses(await f.read()), ["running", "running"]);
});

test("RED pi-workflow: a running consult holds finish until an ambiguous one is stopped and degraded past the timeout", async () => {
  const f = await fixture();
  await f.review("planning");
  await f.accept();
  await f.review("implementation");
  await fixtureTransition(f.path, "publication", hostedReceipt);
  assert.equal(
    actionOf(await f.step(f.transport, probeReturning("completed"))),
    "finish",
  );
  await dispatchConsult(
    f.path,
    { briefPath: await consultBrief(f), roles: ["consult-primary"] },
    failingSend(f, false),
  );
  const ambiguous = await f.read();
  assert.deepEqual(consultStatuses(ambiguous), ["ambiguous"]);
  const agent = consultAgent(ambiguous, "consult-primary");
  // Within the timeout the monitored consult holds the finish step, which would refuse it.
  assert.deepEqual(nextStep(ambiguous), {
    result: "unchanged",
    inFlight: ["consult:consult-primary"],
  });
  await assert.rejects(
    fixtureTransition(f.path, "finish", hostedReceipt),
    /Finish waits for the current consult to settle: consult:consult-primary/,
  );
  // Past the timeout but before a tick settles it, the ambiguous consult still holds finish and consult.
  const pastDue = await f.read();
  const astra = pastDue.consult?.sessions["consult-primary"];
  assert.ok(astra);
  astra.sentAt = new Date(Date.now() - 601_000).toISOString();
  await writeFile(f.path, JSON.stringify(pastDue));
  assert.equal(actionOf(nextStep(pastDue)), "tick");
  const unticked = /consult:consult-primary \(ambiguous; run `tick`\)/;
  await assert.rejects(
    fixtureTransition(f.path, "finish", hostedReceipt),
    unticked,
  );
  await assert.rejects(
    dispatchConsult(f.path, { briefPath: await consultBrief(f) }, f.transport),
    unticked,
  );
  // Past the timeout, an undecidable delivery is not a gate: tick stops the consult and records degraded.
  const session = f.sessions.get(agent);
  assert.ok(session);
  session.status = "paused";
  const stopped = await f.step(f.transport, undefined, later(601_000));
  assert.deepEqual(stopped.recorded, [
    "consult:consult-primary: degraded (advice unavailable)",
  ]);
  assert.ok(
    f.calls.some((args) => args[0] === "kill" && args.at(-1) === agent),
  );
  assert.equal(actionOf(stopped), "finish");
  assert.equal(
    (await fixtureTransition(f.path, "finish", hostedReceipt)).finished,
    hostedReceipt.evidence,
  );
  await assert.rejects(
    dispatchConsult(f.path, { briefPath: await consultBrief(f) }, f.transport),
    /already finished/,
  );
});

test("consult envelope requires summary, recommendation, and string lists, keeps an optional draft, and binds the fingerprint", () => {
  const fingerprint = "c".repeat(64);
  assert.deepEqual(
    parseConsult(
      `Prose first.\n${consultEnvelope(fingerprint)}\nThanks.`,
      fingerprint,
    ),
    consultAdvice,
  );
  assert.equal(
    parseConsult(
      consultEnvelope(fingerprint, { ...consultAdvice, draft: "# Plan" }),
      fingerprint,
    ).draft,
    "# Plan",
  );
  assert.deepEqual(
    parseConsult(
      consultEnvelope(fingerprint, { ...consultAdvice, options: undefined }),
      fingerprint,
    ).options,
    [],
  );
  for (const [advice, problem] of [
    [{ ...consultAdvice, summary: "" }, "summary must be a nonempty string"],
    [
      { ...consultAdvice, recommendation: undefined },
      "recommendation must be a nonempty string",
    ],
    [
      { ...consultAdvice, options: null },
      "options must be a list of nonempty strings",
    ],
    [
      { ...consultAdvice, options: "none" },
      "options must be a list of nonempty strings",
    ],
    [
      { ...consultAdvice, risks: [""] },
      "risks must be a list of nonempty strings",
    ],
    [
      { ...consultAdvice, questions: "none" },
      "questions must be a list of nonempty strings",
    ],
    [
      { ...consultAdvice, questions: undefined, question: ["Which?"] },
      "questions is absent and unrecognized keys are present: question",
    ],
    [
      { ...consultAdvice, draft: " " },
      "draft must be a nonempty string when present",
    ],
  ] as const)
    assert.throws(
      () => parseConsult(consultEnvelope(fingerprint, advice), fingerprint),
      { message: `Malformed consult advice: ${problem}` },
    );
  assert.throws(
    () => parseConsult(consultEnvelope("d".repeat(64)), fingerprint),
    /fingerprint mismatch/,
  );
  assert.throws(
    () =>
      parseConsult(
        `${consultEnvelope(fingerprint)}${consultEnvelope(fingerprint)}`,
        fingerprint,
      ),
    /ambiguous final consult envelope/,
  );
});

// herdr-core's holder keeps the environment of the `hc` call that started it and hands it to every terminal.
const staleSession = {
  AX_PI_CONTRACT: '{"role":"orchestrator"}',
  PASEO_HOME: "/stale/paseo",
  PI_SESSION_FILE: "/stale/session.jsonl",
};
const passedThrough = {
  HC_TERMINAL_ID: "t8",
  HOME: "/home/person",
  XDG_STATE_HOME: "/home/person/.state",
  PATH: "/usr/bin",
};

test("herdr transport: hc calls never receive Pi session variables", async () => {
  const seen: NodeJS.ProcessEnv[] = [];
  const transport = herdrTransport(
    async (_file, _args, options) => {
      seen.push(options.env);
      return { stdout: "ok" };
    },
    { ...staleSession, HC_TERMINAL_ID: "t8", HOME: "/home/person" },
  );
  assert.equal(await transport(["ls"], 1000), "ok");
  assert.equal(
    await transport(["send", "t9"], 1000, { PI_SESSION_ID: "overlay" }),
    "ok",
  );
  assert.equal(seen.length, 2);
  for (const env of seen) {
    for (const name of [...Object.keys(staleSession), "PI_SESSION_ID"])
      assert.equal(env[name], undefined, name);
    assert.equal(env.HC_TERMINAL_ID, "t8");
    assert.equal(env.HOME, "/home/person");
  }
});

test("the session filter removes every listed prefix and name and keeps everything else", () => {
  const session = Object.fromEntries([
    ...sessionPrefixes.map((prefix) => [`${prefix}X`, "stale"]),
    ...sessionNames.map((name) => [name, "stale"]),
  ]);
  const other = {
    ...passedThrough,
    ANTHROPIC_API_KEY: "kept",
    PI_OTHER: "kept",
  };
  assert.deepEqual(withoutSessionEnvironment({ ...session, ...other }), other);
  assert.equal(Object.keys(session).length, 8);
});

test("the watcher's hc calls and event stream use the filtered environment", () => {
  let options: { env?: NodeJS.ProcessEnv } | undefined;
  const start = ((_file: string, _args: string[], given: typeof options) => {
    options = given;
    return {};
  }) as unknown as typeof spawn;
  spawnEvents(start, { ...staleSession, ...passedThrough });
  assert.deepEqual(options?.env, passedThrough);
  const watch = read("skills/herdr-orchestration/scripts/watch.ts");
  assert.match(watch, /hc: herdr,/u);
  assert.doesNotMatch(watch, /(?:execFile|execute|spawn)\("hc"/u);
});

function promptExample(prompt: string, marker: string) {
  const open = `${marker}_BEGIN followed by JSON `;
  const close = ` followed by ${marker}_END`;
  assert.equal(prompt.split(open).length, 2, `${marker} example opening`);
  assert.equal(prompt.split(close).length, 2, `${marker} example closing`);
  const start = prompt.indexOf(open) + open.length;
  return JSON.parse(prompt.slice(start, prompt.indexOf(close, start)));
}

const listRuleText = (keys: readonly string[]) =>
  `Include every list key (${keys.map((key) => `\`${key}\``).join(", ")}); each MUST be present, and use [] when a list is empty.`;
const nonemptyEntryText = "Each list entry MUST be a nonempty string.";
const stringListRuleText = (keys: readonly string[]) =>
  `${listRuleText(keys)} ${nonemptyEntryText}`;

// Parses one prompt's example with its role's real parser and compares its keys with the contract metadata.
async function assertAligned(
  kind: keyof typeof envelopeContracts,
  prompt: string,
  fingerprint: string,
) {
  const contract = envelopeContracts[kind];
  const example = promptExample(prompt, contract.marker);
  const wrapped = `${contract.marker}_BEGIN${JSON.stringify(example)}${contract.marker}_END`;
  assert.ok(!prompt.includes("Minimal example"), kind);
  if (kind === "review") {
    const lenses = [{ id: "lens-id", objective: "Example lens." }];
    const parsed = parseReview(wrapped, fingerprint, lenses);
    assert.deepEqual(Object.keys(example), [
      ...contract.required,
      ...contract.records,
    ]);
    assert.deepEqual(Object.keys(example.outcomes["lens-id"]), [
      ...outcomeContract.keys,
    ]);
    assert.deepEqual(parsed["lens-id"], {
      status: "passed",
      evidence: example.outcomes["lens-id"].evidence,
      findings: [],
    });
    assert.ok(prompt.includes(listRuleText(outcomeContract.lists)));
    assert.ok(!prompt.includes(nonemptyEntryText), "object lists");
    return;
  }
  assert.deepEqual(Object.keys(example), [
    ...contract.required,
    ...contract.lists,
  ]);
  assert.ok(prompt.includes(stringListRuleText(contract.lists)), kind);
  assert.equal(prompt.split(nonemptyEntryText).length, 2, kind);
  assert.ok(
    prompt.indexOf(listRuleText(contract.lists)) <
      prompt.indexOf(nonemptyEntryText),
    kind,
  );
  if (kind === "report") {
    const parsed = parseReport(wrapped);
    assert.equal(parsed.branch, example.branch);
    assert.equal(parsed.head, example.head);
    for (const key of contract.lists)
      assert.deepEqual(parsed[key], example[key], key);
    const prose = prompt.indexOf("prose report");
    const final = prompt.indexOf("exactly one final AX_REPORT envelope");
    assert.ok(prose !== -1 && prose < final, "prose report comes first");
    assert.ok(final < prompt.indexOf("AX_REPORT_BEGIN followed by JSON "));
    return;
  }
  for (const key of contract.lists) assert.deepEqual(example[key], [], key);
  if (kind === "consult") {
    const parsed = parseConsult(wrapped, fingerprint);
    for (const key of contract.lists) assert.deepEqual(parsed[key], [], key);
    return;
  }
}

test("GREEN pi-workflow: every worker prompt's one example parses through its real parser and matches its contract keys", async () => {
  const assignment = (worker?: { assignment?: { path: string } }) =>
    readFile(worker?.assignment?.path ?? "-", "utf8");
  const a = await fixture();
  await dispatchConsult(
    a.path,
    { briefPath: await consultBrief(a) },
    a.transport,
  );
  const authored = await a.read();
  const consult = await assignment(
    authored.consult?.sessions["consult-primary"],
  );
  await assertAligned("consult", consult, authored.consult?.fingerprint ?? "");
  const b = await fixture();
  await b.step();
  await dispatchFixtureReview(
    b.path,
    { phase: "planning", artifactPath: b.artifactPath },
    b.transport,
  );
  const review = await assignment(
    (await b.read()).rounds.planning?.reviews["review-quality"],
  );
  const fingerprint = (await b.read()).rounds.planning?.fingerprint ?? "";
  await assertAligned("review", review, fingerprint);
  assert.ok(
    review.includes(
      'Per status: passed carries "findings":[]; finding carries one or more findings with unique ids; blocked carries either "findings":[] or valid findings with unique ids.',
    ),
  );
  assert.ok(!review.includes("Passed outcomes require empty findings"));
  await b.step();
  await fixtureTransition(b.path, "triage", {
    phase: "planning",
    decisions: [],
  });
  await b.accept();
  const handed = await assignment((await b.read()).handoff);
  await assertAligned("report", handed, "");
  await findingRound(b);
  await dispatchRepair(
    b.path,
    { phase: "implementation", briefPath: b.repairBrief },
    b.transport,
  );
  await assertAligned(
    "report",
    await assignment((await b.read()).repairs.implementation?.session),
    "",
  );

  // Drift: a mutated example fails alignment even where the parser alone would accept it.
  const drift = (
    prompt: string,
    marker: string,
    change: (example: Record<string, unknown>) => object,
  ) => {
    const example = promptExample(prompt, marker);
    const mutated = prompt.replace(
      JSON.stringify(example),
      JSON.stringify(change(example)),
    );
    assert.notEqual(mutated, prompt);
    return mutated;
  };
  await assert.rejects(
    assertAligned(
      "report",
      drift(handed, "AX_REPORT", ({ risks: _, ...rest }) => ({
        ...rest,
        risk: [],
      })),
      "",
    ),
  );
  await assert.rejects(
    assertAligned(
      "consult",
      drift(consult, "AX_CONSULT", ({ questions: _, ...rest }) => rest),
      authored.consult?.fingerprint ?? "",
    ),
  );
  await assert.rejects(
    assertAligned(
      "review",
      drift(review, "AX_REVIEW", (example) => ({
        ...example,
        outcomes: Object.values(example.outcomes as object),
      })),
      fingerprint,
    ),
  );
});

test("herdr-orchestration ships no Codex adapter metadata", () => {
  assert.throws(
    () => read("skills/herdr-orchestration/agents/openai.yaml"),
    /staged repository path is unavailable/u,
  );
});
