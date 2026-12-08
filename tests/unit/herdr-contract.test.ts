import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { launchArguments } from "../../hooks/pi/launch.ts";
import { parseRoute } from "../../hooks/pi/provider-route.ts";
import {
  wakeDirectory as extensionWakeDirectory,
  wakeRoot as extensionWakeRoot,
  sessionFile,
  startWake,
  tickPromptPrefix,
} from "../../hooks/pi/wake.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";
import {
  createWatcher,
  readSessionNonce,
  wakeDirectory as runnerWakeDirectory,
  wakeRoot as runnerWakeRoot,
  wakeSessionFile,
  watchIntervalMs,
  writeWakeRequest,
} from "../../skills/herdr-orchestration/scripts/watch.ts";
import { launchArgv } from "../../skills/herdr-orchestration/scripts/workflow.ts";
import { tickPrompt } from "../../skills/herdr-orchestration/scripts/workflow-io.ts";
import {
  roles,
  routesFromTable,
  type Workflow,
} from "../../skills/herdr-orchestration/scripts/workflow-state.ts";

// The runner skill installs apart from hooks/pi, so it mirrors the extension's wake protocol and the launcher's route parsing; these tests hold both sides equal.
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("the runner and the Pi wake extension agree on the wake root, directory, session file, and tick prompt", () => {
  for (const env of [
    { XDG_STATE_HOME: "/x/state", HOME: "/h" },
    { XDG_STATE_HOME: "   ", HOME: "/h" },
    { XDG_STATE_HOME: "", HOME: "/h" },
    { XDG_STATE_HOME: "relative/state", HOME: "/h" },
    { HOME: "/h" },
  ])
    assert.equal(
      runnerWakeRoot(env),
      extensionWakeRoot(env),
      JSON.stringify(env),
    );
  for (const address of ["t8", "T_8-x", "t12"])
    assert.equal(
      runnerWakeDirectory("/r", address),
      extensionWakeDirectory("/r", address),
    );
  for (const address of ["../t8", "t8/x", "", "t 8", "t8.json"]) {
    assert.throws(
      () => runnerWakeDirectory("/r", address),
      /Invalid herdr-core/u,
    );
    assert.throws(
      () => extensionWakeDirectory("/r", address),
      /Invalid herdr-core/u,
    );
  }
  assert.equal(wakeSessionFile, sessionFile);
  const state = { standingOrders: [] } as unknown as Workflow;
  assert.ok(
    tickPrompt("/tmp/wf/state.json", state).startsWith(tickPromptPrefix),
  );
});

test("a tick request the watcher writes is accepted and delivered once by the Pi wake extension", async () => {
  const root = mkdtempSync(join(tmpdir(), "ax-wake-parity-"));
  const directory = runnerWakeDirectory(root, "t8");
  const delivered: string[] = [];
  const wake = startWake({
    directory: extensionWakeDirectory(root, "t8"),
    pollMs: 60_000,
    deliver: (prompt) => {
      delivered.push(prompt);
    },
  });
  try {
    const statePath = join(root, "state.json");
    const state = {
      workflowId: "wf1",
      standingOrders: [{ op: "add", id: "single-pr", constraint: "One PR." }],
    } as unknown as Workflow;
    let now = 1_000_000;
    const watcher = createWatcher(
      { state: statePath, orchestrator: "t8", generation: 1 },
      {
        hc: async () =>
          JSON.stringify({ state: "live", status: { state: "idle" } }),
        readNonce: () => readSessionNonce(directory),
        writeRequest: (_state, request) => writeWakeRequest(directory, request),
        now: () => now,
        readState: async () => state,
        readStop: async () => 0,
        writeRetiring: async () => {},
        terminal: "w1",
      },
    );
    now += watchIntervalMs - 1_000;
    state.lastTickAt = new Date(now).toISOString();
    now += 1_000;
    await watcher.step();
    assert.equal(watcher.lastSentAt(), undefined);
    now += watchIntervalMs - 1_000;
    await watcher.step();
    assert.equal(
      watcher.lastSentAt(),
      now,
      "the watcher wrote exactly five minutes after the last tick",
    );
    wake.scan();
    wake.scan();
    await settle();
    assert.deepEqual(delivered, [tickPrompt(statePath, state)]);
  } finally {
    wake.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("native Node starts the watcher with runner arguments, including through a symlink", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ax-watch-main-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const state = join(dir, "state.json");
  const script = fileURLToPath(
    new URL(
      "../../skills/herdr-orchestration/scripts/watch.ts",
      import.meta.url,
    ),
  );
  const link = join(dir, "watch.ts");
  symlinkSync(script, link);
  writeFileSync(state, "{}");
  writeFileSync(join(dir, "watcher-stop"), "2");
  writeFileSync(
    join(dir, "hc"),
    '#!/bin/sh\nprintf "%s\\n" "$*" >> "$EVENT_LOG"\n',
    {
      mode: 0o700,
    },
  );
  for (const entry of [script, link]) {
    const log = join(dir, entry === script ? "direct.log" : "symlink.log");
    const result = spawnSync(process.execPath, [entry, state, "t1", "1"], {
      encoding: "utf8",
      env: { ...process.env, PATH: dir, NODE_OPTIONS: "", EVENT_LOG: log },
      timeout: 5_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(readFileSync(log, "utf8"), /^events --json$/mu);
  }
});

test("the watcher coalesces reviewer completions but wakes on a terminal failure", async () => {
  for (const fail of [false, true]) {
    let now = 1_000_000;
    let requests = 0;
    const addresses = ["r1", "r2"];
    const state = {
      workflowId: "wf1",
      timeoutSeconds: 600,
      repairs: {},
      rounds: {
        implementation: {
          reviews: Object.fromEntries(
            addresses.map((agentId, index) => [
              ["review-correctness", "review-quality"][index],
              { agentId, status: "running", startupTurn: 1 },
            ]),
          ),
        },
      },
    } as unknown as Workflow;
    const watcher = createWatcher(
      { state: "/tmp/state.json", orchestrator: "t0", generation: 1 },
      {
        hc: async () =>
          JSON.stringify({ state: "live", status: { state: "done" }, turn: 2 }),
        readNonce: async () => "nonce",
        writeRequest: async () => {
          requests++;
        },
        now: () => now,
        readState: async () => state,
        readStop: async () => 0,
        writeRetiring: async () => {},
        terminal: "w1",
      },
    );
    const event = (terminal: string, status: string) =>
      watcher.onLine(
        JSON.stringify({
          method: "event",
          params: {
            terminal,
            type: "status",
            data: { status: { state: status } },
          },
        }),
      );
    await event("r1", "done");
    now += 5_000;
    await watcher.step();
    assert.equal(requests, 0);
    await event("r2", fail ? "error" : "done");
    now += 5_000;
    await watcher.step();
    assert.equal(requests, 1);
  }
});

test("GitLab lightweight updates wake within a minute plus coalescing and skip cooldowns", async () => {
  let now = 1_000_000;
  let requests = 0;
  let reads = 0;
  const state = {
    deliveryOrder: "overlap",
    workflowId: "wf1",
    rounds: {},
    repairs: {},
    publication: { reviewer: "nitro", head: "head" },
    hosted: { status: "waiting" },
    hostedMonitor: { lastSnapshotAt: now },
  } as unknown as Workflow;
  const watcher = createWatcher(
    { state: "/tmp/state.json", orchestrator: "t0", generation: 1 },
    {
      hc: async () =>
        JSON.stringify({ state: "live", status: { state: "idle" } }),
      readNonce: async () => "nonce",
      writeRequest: async () => {
        requests++;
      },
      now: () => now,
      readState: async () => state,
      readStop: async () => 0,
      writeRetiring: async () => {},
      terminal: "w1",
      lightweight: async () => ++reads === 2,
    },
  );
  await watcher.step();
  now += 59_999;
  await watcher.step();
  assert.deepEqual([reads, requests], [1, 0]);
  now++;
  await watcher.step();
  now += 5_000;
  await watcher.step();
  assert.deepEqual([reads, requests], [2, 1]);
  state.providerCooldown = {
    host: "git.fullscript.io",
    until: new Date(now + 300_000).toISOString(),
    consecutive: 1,
    recordedAt: new Date(now).toISOString(),
  };
  now += 65_000;
  await watcher.step();
  assert.deepEqual([reads, requests], [2, 1]);
});

test("the runner reads every routes.json route as the launcher does, and the launcher accepts each worker launch argv", () => {
  const table = resolvePiRoutes("personal");
  for (const [role, entry] of Object.entries(table))
    for (const spec of entry.routes)
      assert.doesNotThrow(() => parseRoute(spec), `${role}: ${spec}`);
  const parsed = routesFromTable(table);
  const state = {
    routes: parsed,
    launcher: "/installed/hooks/pi/launch.ts",
  } as unknown as Workflow;
  for (const role of roles) {
    assert.deepEqual(parsed[role], parseRoute(table[role].routes[0]), role);
    const session = `/tmp/sessions/${role}.jsonl`;
    const argv = launchArgv(state, role, session);
    assert.deepEqual(argv.slice(0, 2), ["node", state.launcher], role);
    const { contract, args } = launchArguments(argv.slice(2), table);
    assert.deepEqual(
      {
        role: contract.role,
        provider: contract.provider,
        model: contract.model,
        thinking: contract.thinking,
      },
      { role, ...parsed[role] },
      role,
    );
    assert.equal(args[args.indexOf("--session") + 1], session, role);
  }
});
