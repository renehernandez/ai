import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Exec } from "../../hooks/pi/herdr-terminal.ts";
import {
  decodeSideQuestion,
  launchArguments,
  readRoutes,
} from "../../hooks/pi/launch.ts";
import { parseRoute } from "../../hooks/pi/provider-route.ts";
import {
  openSide,
  type OrchestratePi,
  registerOrchestrate,
  registerSide,
  sideSlug,
} from "../../hooks/pi/side.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";

const sideRoute = parseRoute(resolvePiRoutes("personal").side.routes[0]);

type Call = { command: string; args: string[] };

// A fake command runner: `hc get` answers with the given labels, `herdr-app do` with the given result.
function runner(
  labels: Record<string, string> | undefined,
  tabNew = { code: 0, stdout: '{"terminal":"t90"}', stderr: "" },
) {
  const calls: Call[] = [];
  const exec: Exec = async (command, args) => {
    calls.push({ command, args });
    if (command === "hc")
      return labels
        ? { code: 0, stdout: JSON.stringify({ labels }), stderr: "" }
        : { code: 3, stdout: "", stderr: "not_found" };
    return tabNew;
  };
  return { calls, exec };
}

function hooksDirectory(): string {
  const hooks = mkdtempSync(join(tmpdir(), "ax-side-hooks-"));
  writeFileSync(
    join(hooks, "routes.json"),
    JSON.stringify(resolvePiRoutes("personal")),
  );
  return hooks;
}

const space = { "herdr.space": "sp1" };

function tabNewArguments(calls: Call[]) {
  const call = calls.find((entry) => entry.command === "herdr-app");
  assert.ok(call, "herdr-app was called");
  assert.deepEqual(call.args.slice(0, 2), ["do", "tab.new"]);
  return JSON.parse(call.args[2]) as {
    name: string;
    space: string;
    folder: string;
    argv: string[];
  };
}

test("planner starts the named Standard plan or a Fast worker beside it", async (t) => {
  const hooks = realpathSync(hooksDirectory());
  t.after(() => rmSync(hooks, { recursive: true, force: true }));
  const planPath = ".agents/plans/ship.md";
  mkdirSync(join(hooks, ".agents/plans"), { recursive: true });
  writeFileSync(join(hooks, planPath), "Accepted plan\n");
  t.mock.method(process, "cwd", () => hooks);
  const savedTerminal = process.env.HC_TERMINAL_ID;
  const savedState = process.env.XDG_STATE_HOME;
  process.env.HC_TERMINAL_ID = "t8";
  process.env.XDG_STATE_HOME = hooks;
  t.after(() => {
    if (savedTerminal === undefined) delete process.env.HC_TERMINAL_ID;
    else process.env.HC_TERMINAL_ID = savedTerminal;
    if (savedState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = savedState;
  });
  const { calls, exec } = runner(space);
  const tools: Parameters<OrchestratePi["registerTool"]>[0][] = [];
  const pi = {
    exec: (command: string, args: string[]) =>
      command === "hc" && args[0] === "ls"
        ? Promise.resolve({ code: 0, stdout: '{"terminals":[]}', stderr: "" })
        : exec(command, args),
    registerTool: (tool: (typeof tools)[number]) => tools.push(tool),
    registerCommand: () => {},
  };
  registerOrchestrate(pi, "orchestrator", hooks);
  assert.equal(tools.length, 0);
  registerOrchestrate(pi, "planner", hooks);
  assert.equal(tools.length, 1);
  const invoke = (input: Parameters<(typeof tools)[0]["execute"]>[1]) =>
    tools[0].execute("id", input, undefined, undefined, { cwd: hooks });
  await assert.rejects(invoke({ planPath, brief: "ambiguous" }), /not both/);
  await assert.rejects(
    invoke({ planPath: "../unrelated.md" }),
    /under .agents/,
  );
  await invoke({ planPath, notes: "No merge" });
  const standard = tabNewArguments(calls);
  assert.equal(standard.name, "orchestrator: ship");
  assert.equal(standard.folder, hooks);
  assert.equal(
    decodeSideQuestion(standard.argv[7]),
    `Accepted Standard plan: ${planPath}\nUser constraints and authority: No merge`,
  );
  calls.length = 0;
  await invoke({ brief: "Fix typo and verify help" });
  const fast = tabNewArguments(calls);
  assert.equal(fast.argv[2], "worker");
  assert.equal(
    decodeSideQuestion(fast.argv[7]),
    "Accepted Fast brief: Fix typo and verify help",
  );
});

test("side slugs lowercase the first words, cut to 24 characters, and trim dashes", () => {
  assert.equal(
    sideSlug("Where is the side route defined?"),
    "where-is-the-side-route",
  );
  assert.equal(sideSlug("  --Hello, World!--  "), "hello-world");
  assert.equal(sideSlug("???"), "");
  assert.equal(sideSlug("ルートはどこ"), "");
  assert.equal(sideSlug("---"), "");
});

test("/side opens a tab in the caller's space and folder running the fixed side route", async () => {
  const hooks = hooksDirectory();
  try {
    const { calls, exec } = runner(space);
    const result = await openSide({
      question: "Where is the side route defined?",
      cwd: "/work/tree",
      terminal: "t8",
      exec,
      used: new Map(),
      hooks,
    });
    assert.deepEqual(result, {
      level: "info",
      message: 'Opened tab "side: where-is-the-side-route"',
    });
    assert.doesNotMatch(result.message, /ready|started|running/iu);
    assert.deepEqual(calls[0], {
      command: "hc",
      args: ["get", "t8", "--json"],
    });
    const tab = tabNewArguments(calls);
    assert.equal(tab.name, "side: where-is-the-side-route");
    assert.equal(tab.space, "sp1");
    assert.equal(tab.folder, "/work/tree");
    assert.equal(Object.hasOwn(tab, "task"), false);
    assert.deepEqual(tab.argv.slice(0, 6), [
      "node",
      join(hooks, "launch.ts"),
      "side",
      sideRoute.provider,
      sideRoute.model,
      sideRoute.thinking,
    ]);
    assert.equal(tab.argv[6], "--side-question");
    assert.equal(
      decodeSideQuestion(tab.argv[7]),
      "Where is the side route defined?",
    );
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
});

test("a question with shell metacharacters or non-Latin text never becomes typed text and round-trips through the launcher intact", async () => {
  const hooks = hooksDirectory();
  try {
    for (const question of [
      '$(touch /tmp/x); rm -rf ~ "q" ;',
      "`id` && echo $HOME | cat > /tmp/y",
      "ルートはどこで定義されていますか？",
      "--model gpt-6-astra",
    ]) {
      const { calls, exec } = runner(space);
      await openSide({
        question,
        cwd: "/work/tree",
        terminal: "t8",
        exec,
        used: new Map(),
        hooks,
      });
      const tab = tabNewArguments(calls);
      assert.equal(Object.hasOwn(tab, "task"), false, question);
      const encoded = tab.argv[7];
      // Base64 holds no shell metacharacters, whitespace, or leading dash.
      assert.match(encoded, /^[A-Za-z0-9+/]+=*$/u, question);
      assert.equal(decodeSideQuestion(encoded), question);
      const launched = launchArguments(
        tab.argv.slice(2),
        readRoutes(join(hooks, "routes.json")),
        false,
      );
      assert.equal(launched.question, question);
      assert.equal(launched.contract.model, sideRoute.model);
    }
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
});

test("repeated and empty-slug questions get numbered names; an empty /side opens an idle session named side", async () => {
  const hooks = hooksDirectory();
  try {
    const used = new Map<string, number>();
    const names: string[] = [];
    for (const question of [
      "where is x",
      "Where is X?",
      "???",
      "ルートはどこ",
      "",
      "where is x",
    ]) {
      const { calls, exec } = runner(space);
      const result = await openSide({
        question,
        cwd: "/w",
        terminal: "t8",
        exec,
        used,
        hooks,
      });
      const tab = tabNewArguments(calls);
      names.push(tab.name);
      assert.equal(result.message, `Opened tab "${tab.name}"`);
      if (!question) assert.equal(tab.argv.length, 6, "no question argument");
    }
    assert.deepEqual(names, [
      "side: where-is-x",
      "side: where-is-x 2",
      "side",
      "side 2",
      "side 3",
      "side: where-is-x 3",
    ]);
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
});

test("/side refuses without a Herdr terminal or space label and without an installed side route", async () => {
  const hooks = hooksDirectory();
  try {
    for (const [terminal, labels] of [
      [undefined, space],
      ["  ", space],
      ["t8", undefined],
      ["t8", { where: "x" }],
    ] as const) {
      const { calls, exec } = runner(labels);
      const result = await openSide({
        question: "q",
        cwd: "/w",
        terminal,
        exec,
        used: new Map(),
        hooks,
      });
      assert.equal(result.level, "error");
      assert.match(result.message, /needs a Herdr desktop terminal/u);
      assert.ok(!calls.some((call) => call.command === "herdr-app"));
    }
    const { side: _side, ...withoutSide } = readRoutes(
      join(hooks, "routes.json"),
    );
    writeFileSync(join(hooks, "routes.json"), JSON.stringify(withoutSide));
    const { calls, exec } = runner(space);
    const missing = await openSide({
      question: "q",
      cwd: "/w",
      terminal: "t8",
      exec,
      used: new Map(),
      hooks,
    });
    assert.equal(missing.level, "error");
    assert.match(missing.message, /run `ax sync`/u);
    assert.ok(!calls.some((call) => call.command === "herdr-app"));
    // An unreadable route table names its own error beside the sync hint.
    writeFileSync(join(hooks, "routes.json"), "{ not json");
    const broken = await openSide({
      question: "q",
      cwd: "/w",
      terminal: "t8",
      exec,
      used: new Map(),
      hooks,
    });
    assert.equal(broken.level, "error");
    assert.match(broken.message, /routes\.json: .*JSON.*; run `ax sync`/u);
    assert.ok(!broken.message.includes("\n"));
    assert.ok(!calls.some((call) => call.command === "herdr-app"));
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
});

test("a failed tab.new surfaces its first error line, opens nothing, and does not consume the name", async () => {
  const hooks = hooksDirectory();
  try {
    const used = new Map<string, number>();
    const failing = runner(space, {
      code: 1,
      stdout: '{ "error": "unknown space sp1\\nmore" }',
      stderr: "",
    });
    const result = await openSide({
      question: "q",
      cwd: "/w",
      terminal: "t8",
      exec: failing.exec,
      used,
      hooks,
    });
    assert.deepEqual(result, {
      level: "error",
      message: "/side: unknown space sp1",
    });
    const stderr = runner(space, {
      code: 1,
      stdout: "",
      stderr: "\nspawn failed\nsecond",
    });
    assert.equal(
      (
        await openSide({
          question: "q",
          cwd: "/w",
          terminal: "t8",
          exec: stderr.exec,
          used,
          hooks,
        })
      ).message,
      "/side: spawn failed",
    );
    const ok = runner(space);
    await openSide({
      question: "q",
      cwd: "/w",
      terminal: "t8",
      exec: ok.exec,
      used,
      hooks,
    });
    assert.equal(tabNewArguments(ok.calls).name, "side: q");
  } finally {
    rmSync(hooks, { recursive: true, force: true });
  }
});

test("inside a side session /side refuses with one notice and runs nothing", async () => {
  const commands = new Map<
    string,
    (args: string, ctx: unknown) => Promise<void>
  >();
  const calls: string[] = [];
  const pi = {
    exec: async (command: string) => {
      calls.push(command);
      return { code: 0, stdout: "{}", stderr: "" };
    },
    registerCommand: (
      name: string,
      options: { handler: (args: string, ctx: unknown) => Promise<void> },
    ) => commands.set(name, options.handler),
  };
  const notices: [string, string | undefined][] = [];
  const ctx = {
    cwd: "/w",
    ui: {
      notify: (message: string, level?: string) =>
        notices.push([message, level]),
    },
  };
  registerSide(pi, "side");
  await commands.get("side")?.("what is x", ctx);
  assert.deepEqual(notices, [
    ["/side is unavailable inside a side session", "warning"],
  ]);
  assert.deepEqual(calls, []);
});
