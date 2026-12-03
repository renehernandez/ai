import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { herdrTerminal } from "../../hooks/pi/herdr-terminal.ts";
import {
  attemptRename,
  buildNamePrompt,
  createSpaceNamer,
  isCountedPrompt,
  refreshEvery,
  sanitizeSpaceName,
} from "../../hooks/pi/space-name.ts";
import { tickPromptPrefix } from "../../hooks/pi/wake.ts";

type Model = { provider: string; id: string };
type ExecResult = { code: number; stdout: string; stderr: string };
type Call = {
  command: string;
  args: string[];
  timeout?: number;
  signal?: AbortSignal;
};
type Reply = {
  content: { type: string; text?: string }[];
  stopReason: string;
  errorMessage?: string;
};
type Context = ReturnType<typeof buildNamePrompt>;

const sessionModel: Model = { provider: "fs-gateway", id: "sonnet" };
const answer = (text: string): Reply => ({
  content: [{ type: "text", text }],
  stopReason: "stop",
});
const spaceJson = JSON.stringify({
  parent: null,
  labels: { "herdr.space": "s1" },
});
const ok = (stdout = "{}"): ExecResult => ({ code: 0, stdout, stderr: "" });
const tick = () => new Promise((resolve) => setImmediate(resolve));

function manual<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// A fake Herdr and model. A reply may be a promise the test settles; it never sees the abort signal.
function harness(
  options: {
    lookup?: () => ExecResult | Promise<ExecResult>;
    rename?: (name: string) => ExecResult | Promise<ExecResult>;
    replies?: (Reply | Error | Promise<Reply>)[];
    guard?: (model: Model) => string | undefined;
  } = {},
) {
  const calls: Call[] = [];
  const completions: {
    model: Model;
    context: Context;
    options: { maxTokens: number; signal: AbortSignal };
  }[] = [];
  const replies = [...(options.replies ?? [])];
  const deadlines: { ms: number; controller: AbortController }[] = [];
  const namer = createSpaceNamer<Model>({
    terminal: "t1",
    exec: async (command, args, execOptions) => {
      calls.push({ command, args, ...execOptions });
      if (command === "hc") return (options.lookup ?? (() => ok(spaceJson)))();
      return (options.rename ?? (() => ok()))(args[5]);
    },
    guard: options.guard ?? (() => undefined),
    deadline: (ms) => {
      const controller = new AbortController();
      deadlines.push({ ms, controller });
      return controller.signal;
    },
  });
  const complete = (
    model: Model,
    context: Context,
    callOptions: { maxTokens: number; signal: AbortSignal },
  ) => {
    completions.push({ model, context, options: callOptions });
    const next = replies.shift() ?? answer("NONE");
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next);
  };
  const renames = () =>
    calls.filter((call) => call.command === "herdr-app").map((c) => c.args[5]);
  const settle = (
    model: Model | null = sessionModel,
    aborted = false,
  ): Promise<void> | undefined =>
    namer.settled({ aborted, model: model ?? undefined, complete });
  async function turn(text: string, model: Model | null = sessionModel) {
    namer.input(text);
    await settle(model);
  }
  const body = (index: number) =>
    completions[index]?.context.messages[0].content ?? "";
  return {
    namer,
    calls,
    completions,
    complete,
    deadlines,
    renames,
    settle,
    turn,
    body,
  };
}

test("ticks and slash text are not counted; the first counted prompt makes an attempt", async () => {
  assert.equal(isCountedPrompt(`${tickPromptPrefix}x workflow.ts`), false);
  assert.equal(isCountedPrompt(`  ${tickPromptPrefix}x`), false);
  assert.equal(isCountedPrompt("/skill:review"), false);
  assert.equal(isCountedPrompt(" /side what?"), false);
  assert.equal(isCountedPrompt("Fix the sidebar"), true);
  const h = harness({ replies: [answer("Sidebar Esc fix")] });
  h.namer.input(`${tickPromptPrefix}x`);
  h.namer.input("/skill:review");
  assert.equal(h.settle(), undefined);
  assert.equal(h.completions.length, 0);
  await h.turn("Fix the sidebar so Esc closes it");
  assert.equal(h.completions.length, 1);
  assert.deepEqual(h.renames(), ["Sidebar Esc fix"]);
});

test("after an applied name, prompts 2 to 5 make no attempt and prompt 6 does", async () => {
  assert.equal(refreshEvery, 5);
  const h = harness({
    replies: [answer("Sidebar Esc fix"), answer("Sidebar focus trap")],
  });
  await h.turn("Fix the sidebar");
  for (let prompt = 2; prompt <= 5; prompt++) await h.turn(`More ${prompt}`);
  assert.equal(h.completions.length, 1);
  await h.turn("More 6");
  assert.equal(h.completions.length, 2);
  assert.deepEqual(h.renames(), ["Sidebar Esc fix", "Sidebar focus trap"]);
});

test("NONE, empty, thrown, error, and aborted answers skip the rename and retry at the next counted prompt", async () => {
  for (const failure of [
    answer("NONE"),
    answer("   "),
    new Error("provider down"),
    { content: [], stopReason: "error", errorMessage: "401" },
    { content: [{ type: "text", text: "Sidebar" }], stopReason: "aborted" },
  ]) {
    const label = JSON.stringify(failure);
    const h = harness({ replies: [failure, answer("Sidebar Esc fix")] });
    await h.turn("hi everyone");
    assert.deepEqual(h.renames(), [], label);
    await h.turn("Fix the sidebar");
    assert.equal(h.completions.length, 2, label);
    assert.deepEqual(h.renames(), ["Sidebar Esc fix"], label);
  }
});

test("an unchanged name runs no exec and resets the refresh count", async () => {
  const h = harness({
    replies: [
      answer("Sidebar Esc fix"),
      answer("Sidebar Esc fix"),
      answer("Pipeline retry"),
    ],
  });
  await h.turn("Fix the sidebar");
  for (let prompt = 2; prompt <= 6; prompt++) await h.turn(`More ${prompt}`);
  assert.equal(h.completions.length, 2);
  assert.equal(h.renames().length, 1);
  // The confirmed name restarts the count, so prompts 7 to 10 make no attempt.
  for (let prompt = 7; prompt <= 10; prompt++) await h.turn(`More ${prompt}`);
  assert.equal(h.completions.length, 2);
  await h.turn("More 11");
  assert.equal(h.completions.length, 3);
  assert.equal(h.renames().length, 2);
});

test("an aborted settle makes no attempt, and the next normal settle does", async () => {
  const h = harness({ replies: [answer("Sidebar Esc fix")] });
  h.namer.input("Fix the sidebar");
  assert.equal(h.settle(sessionModel, true), undefined);
  assert.equal(h.completions.length, 0);
  await h.settle();
  assert.equal(h.completions.length, 1);
});

test("a due settle during an attempt is deferred to exactly one follow-up from its snapshot", async () => {
  for (const firstName of ["Sidebar Esc fix", "NONE"]) {
    const first = manual<Reply>();
    const second = manual<Reply>();
    const h = harness({ replies: [first.promise, second.promise] });
    h.namer.input("prompt 1");
    const settled = h.settle();
    assert.ok(settled);
    let done = false;
    void settled.then(() => {
      done = true;
    });
    for (let prompt = 2; prompt <= 6; prompt++) {
      h.namer.input(`prompt ${prompt}`);
      assert.equal(h.settle(), undefined);
    }
    await tick();
    assert.equal(h.completions.length, 1, firstName);
    first.resolve(answer(firstName));
    await tick();
    await tick();
    assert.equal(h.completions.length, 2, firstName);
    assert.match(h.body(1), /prompt 4[\s\S]*prompt 5[\s\S]*prompt 6/u);
    assert.doesNotMatch(h.body(1), /prompt 3/u);
    assert.equal(done, false, "the first settle waits for the follow-up");
    second.resolve(answer("Sidebar focus trap"));
    await settled;
    assert.equal(h.completions.length, 2, firstName);
    assert.equal(h.deadlines.length, 2);
    assert.deepEqual(
      h.deadlines.map(({ ms }) => ms),
      [20_000, 20_000],
    );
  }
});

test("an aborted or not-yet-due overlapping settle defers nothing", async () => {
  const aborted = manual<Reply>();
  const a = harness({ replies: [aborted.promise] });
  a.namer.input("prompt 1");
  const first = a.settle();
  a.namer.input("prompt 2");
  assert.equal(a.settle(sessionModel, true), undefined);
  aborted.resolve(answer("NONE"));
  await first;
  assert.equal(a.completions.length, 1);

  const pending = manual<Reply>();
  const b = harness({ replies: [pending.promise] });
  b.namer.input("prompt 1");
  const applied = b.settle();
  b.namer.input("prompt 2");
  assert.equal(b.settle(), undefined);
  pending.resolve(answer("Sidebar Esc fix"));
  await applied;
  // Prompt 2 is not due after the name applied at prompt 1.
  assert.equal(b.completions.length, 1);
  assert.deepEqual(b.renames(), ["Sidebar Esc fix"]);
});

test("a deferred attempt runs from its settle snapshot, so later queued prompts stay pending", async () => {
  const first = manual<Reply>();
  const h = harness({
    replies: [
      first.promise,
      answer("Sidebar focus trap"),
      answer("Sidebar docs"),
    ],
  });
  h.namer.input("prompt 1");
  const settled = h.settle();
  for (let prompt = 2; prompt <= 6; prompt++) {
    h.namer.input(`prompt ${prompt}`);
    h.settle();
  }
  // Prompt 7 arrives as queued input and its settle is aborted.
  h.namer.input("prompt 7");
  assert.equal(h.settle(sessionModel, true), undefined);
  first.resolve(answer("Sidebar Esc fix"));
  await settled;
  assert.equal(h.completions.length, 2);
  assert.match(h.body(1), /prompt 6/u);
  assert.doesNotMatch(h.body(1), /prompt 7/u);
  assert.deepEqual(h.renames(), ["Sidebar Esc fix", "Sidebar focus trap"]);
  // Prompt 7 is pending, but 7 - 6 < 5.
  assert.equal(h.settle(), undefined);
  for (let prompt = 8; prompt <= 10; prompt++) await h.turn(`prompt ${prompt}`);
  assert.equal(h.completions.length, 2);
  await h.turn("prompt 11");
  assert.equal(h.completions.length, 3, "appliedAt is 6, not 7");
});

test("the naming input holds only counted prompt text, never a tick or a reply", async () => {
  const h = harness({ replies: [answer("Sidebar Esc fix")] });
  h.namer.input("Fix the sidebar so Esc closes it");
  h.namer.input(`${tickPromptPrefix}TICK-STATUS-MARKER workflow.ts tick`);
  await h.settle();
  assert.match(h.body(0), /Fix the sidebar so Esc closes it/u);
  assert.doesNotMatch(h.body(0), /TICK-STATUS-MARKER/u);
  assert.deepEqual(Object.keys(h.namer).sort(), [
    "input",
    "settled",
    "shutdown",
  ]);
});

test("a provider that ignores the abort cannot hold the namer: the deadline releases it and the late result never renames", async () => {
  const ignored = manual<Reply>();
  const h = harness({
    replies: [ignored.promise, answer("Pipeline retry")],
  });
  h.namer.input("prompt 1");
  const settled = h.settle();
  for (let prompt = 2; prompt <= 6; prompt++) {
    h.namer.input(`prompt ${prompt}`);
    h.settle();
  }
  await tick();
  h.deadlines[0].controller.abort();
  await settled;
  assert.equal(h.completions.length, 2);
  assert.deepEqual(h.renames(), ["Pipeline retry"]);
  ignored.resolve(answer("Sidebar Esc fix"));
  await tick();
  assert.deepEqual(h.renames(), ["Pipeline retry"]);
});

test("a late completion after the deadline or shutdown makes no rename and leaves the attempt due", async () => {
  const late = manual<Reply>();
  const h = harness({ replies: [late.promise, answer("Sidebar Esc fix")] });
  h.namer.input("prompt 1");
  const settled = h.settle();
  await tick();
  h.deadlines[0].controller.abort();
  await settled;
  late.resolve(answer("Pipeline retry"));
  await tick();
  assert.deepEqual(h.renames(), []);
  await h.turn("prompt 2");
  assert.deepEqual(h.renames(), ["Sidebar Esc fix"]);

  const afterShutdown = manual<Reply>();
  const s = harness({ replies: [afterShutdown.promise] });
  s.namer.input("prompt 1");
  const running = s.settle();
  for (let prompt = 2; prompt <= 6; prompt++) {
    s.namer.input(`prompt ${prompt}`);
    s.settle();
  }
  await tick();
  s.namer.shutdown();
  await running;
  afterShutdown.resolve(answer("Pipeline retry"));
  await tick();
  assert.deepEqual(s.renames(), []);
  // Shutdown cleared the deferred settle.
  assert.equal(s.completions.length, 1);
});

test("a cancellation after the lookup settles but before the model call never calls the model", async () => {
  for (const cancel of ["deadline", "shutdown"] as const) {
    let cancelAttempt = () => {};
    const h = harness({
      // The guard runs after the lookup settled and immediately before the model call.
      guard: () => {
        cancelAttempt();
        return undefined;
      },
      replies: [answer("Sidebar Esc fix")],
    });
    cancelAttempt = () =>
      cancel === "deadline"
        ? h.deadlines[0].controller.abort()
        : h.namer.shutdown();
    h.namer.input("prompt 1");
    await h.settle();
    assert.equal(h.completions.length, 0, cancel);
    assert.deepEqual(h.renames(), [], cancel);
  }
});

test("a throwing deadline factory yields a skipped outcome inside the one failure boundary, and the namer stays retryable", async () => {
  const exec = async (command: string): Promise<ExecResult> =>
    command === "hc" ? ok(spaceJson) : ok();
  const throwing = () => {
    throw new Error("no timers");
  };
  const complete = async () => answer("Sidebar Esc fix");
  const outcome = await attemptRename<Model>(
    { terminal: "t1", exec, guard: () => undefined, deadline: throwing },
    {
      model: sessionModel,
      complete,
      prompts: ["Fix the sidebar"],
      lastName: undefined,
      shutdown: new AbortController().signal,
      rename: async () => ok(),
    },
  );
  assert.deepEqual(outcome, { status: "skipped", reason: "error" });
  let calls = 0;
  const renames: string[] = [];
  const namer = createSpaceNamer<Model>({
    terminal: "t1",
    exec: async (command, args) => {
      if (command === "herdr-app") renames.push(args[5]);
      return exec(command);
    },
    guard: () => undefined,
    deadline: (ms) => {
      calls += 1;
      if (calls === 1) throwing();
      return AbortSignal.timeout(ms);
    },
  });
  namer.input("Fix the sidebar");
  await namer.settled({ aborted: false, model: sessionModel, complete });
  assert.deepEqual(renames, []);
  namer.input("Still the sidebar");
  await namer.settled({ aborted: false, model: sessionModel, complete });
  assert.deepEqual(renames, ["Sidebar Esc fix"]);
});

test("one 20-second deadline bounds the lookup and the rename of each attempt", async () => {
  const lookup = manual<ExecResult>();
  let first = true;
  const l = harness({
    lookup: () => {
      if (!first) return ok(spaceJson);
      first = false;
      return lookup.promise;
    },
    replies: [answer("Sidebar Esc fix")],
  });
  l.namer.input("prompt 1");
  const looking = l.settle();
  await tick();
  assert.deepEqual(
    l.deadlines.map(({ ms }) => ms),
    [20_000],
  );
  l.deadlines[0].controller.abort();
  await looking;
  assert.equal(l.completions.length, 0);
  await l.turn("prompt 2");
  assert.equal(l.deadlines.length, 2);
  assert.deepEqual(l.renames(), ["Sidebar Esc fix"]);

  const exec = manual<ExecResult>();
  let renaming = true;
  const r = harness({
    rename: () => {
      if (!renaming) return ok();
      renaming = false;
      return exec.promise;
    },
    replies: [answer("Sidebar Esc fix"), answer("Sidebar Esc fix")],
  });
  r.namer.input("prompt 1");
  const pending = r.settle();
  await tick();
  await tick();
  assert.deepEqual(r.renames(), ["Sidebar Esc fix"]);
  r.deadlines[0].controller.abort();
  await pending;
  exec.resolve(ok());
  // The name was not recorded, so the next counted prompt retries it.
  await r.turn("prompt 2");
  assert.equal(r.completions.length, 2);
  assert.deepEqual(r.renames(), ["Sidebar Esc fix", "Sidebar Esc fix"]);
});

test("a timed-out rename that lands late never leaves the sidebar on the older name", async () => {
  const older = manual<ExecResult>();
  const landed: string[] = [];
  const h = harness({
    rename: async (name) => {
      if (name === "Older name") await older.promise;
      landed.push(name);
      return ok();
    },
    replies: [answer("Older name"), answer("Newer name")],
  });
  h.namer.input("prompt 1");
  const first = h.settle();
  await tick();
  await tick();
  h.deadlines[0].controller.abort();
  await first;
  h.namer.input("prompt 2");
  const second = h.settle();
  await tick();
  await tick();
  // The newer exec waits for the abandoned one instead of running before it.
  assert.deepEqual(h.renames(), ["Older name"]);
  older.resolve(ok());
  await second;
  assert.deepEqual(h.renames(), ["Older name", "Newer name"]);
  assert.deepEqual(landed, ["Older name", "Newer name"]);
});

test("after Pi /reload, a replacement namer's rename waits behind the old namer's slow write", async () => {
  const older = manual<ExecResult>();
  const landed: string[] = [];
  const write = async (name: string) => {
    if (name === "Older name") await older.promise;
    landed.push(name);
    return ok();
  };
  const old = harness({ rename: write, replies: [answer("Older name")] });
  old.namer.input("prompt 1");
  const first = old.settle();
  await tick();
  await tick();
  assert.deepEqual(old.renames(), ["Older name"]);
  // Reload: the old adapter shuts down while its exec ignores the abort and is still writing.
  old.namer.shutdown();
  await first;
  const replacement = harness({
    rename: write,
    replies: [answer("Newer name")],
  });
  replacement.namer.input("prompt 1");
  const second = replacement.settle();
  await tick();
  await tick();
  assert.deepEqual(replacement.renames(), []);
  older.resolve(ok());
  await second;
  assert.deepEqual(replacement.renames(), ["Newer name"]);
  assert.deepEqual(landed, ["Older name", "Newer name"]);
});

test("a parent, an unknown parent, a missing space label, a failed lookup, or unparsable JSON skips with no model call", async () => {
  for (const stdout of [
    JSON.stringify({ parent: "t0", labels: { "herdr.space": "s1" } }),
    // A missing or malformed parent is unknown, never a confirmed top level.
    JSON.stringify({ labels: { "herdr.space": "s1" } }),
    JSON.stringify({ parent: "", labels: { "herdr.space": "s1" } }),
    JSON.stringify({ parent: 7, labels: { "herdr.space": "s1" } }),
    JSON.stringify({ parent: null, labels: {} }),
    "",
    "{not json",
  ]) {
    const h = harness({
      lookup: () => ({ code: stdout ? 0 : 3, stdout, stderr: "" }),
    });
    await h.turn("Fix the sidebar");
    assert.equal(h.completions.length, 0, stdout);
    assert.deepEqual(h.renames(), [], stdout);
    assert.deepEqual(
      h.calls.map((call) => [call.command, ...call.args, call.timeout]),
      [["hc", "get", "t1", "--json", 10_000]],
    );
    assert.ok(h.calls[0].signal instanceof AbortSignal);
  }
});

test("the core imports only the tick prefix and the Herdr lookup, which imports nothing", () => {
  const imports = (path: string) =>
    [...readFileSync(path, "utf8").matchAll(/from\s+"([^"]+)"/gu)]
      .map((match) => match[1])
      .sort();
  assert.deepEqual(imports("hooks/pi/space-name.ts"), [
    "./herdr-terminal.ts",
    "./wake.ts",
  ]);
  assert.deepEqual(imports("hooks/pi/herdr-terminal.ts"), []);
});

test("herdrTerminal returns the space and parent and forwards the exec options it is given", async () => {
  const seen: unknown[][] = [];
  const exec = async (...args: unknown[]) => {
    seen.push(args);
    return ok(
      JSON.stringify({ parent: "t0", labels: { "herdr.space": "s1" } }),
    );
  };
  assert.deepEqual(await herdrTerminal(exec, "t1"), {
    space: "s1",
    parent: "t0",
  });
  const signal = new AbortController().signal;
  await herdrTerminal(exec, "t1", { timeout: 10_000, signal });
  assert.deepEqual(seen, [
    ["hc", ["get", "t1", "--json"], undefined],
    ["hc", ["get", "t1", "--json"], { timeout: 10_000, signal }],
  ]);
  for (const result of [{ code: 1, stdout: "{}", stderr: "" }, ok("{not json")])
    assert.equal(await herdrTerminal(async () => result, "t1"), undefined);
  for (const [parent, expected] of [
    [null, null],
    [undefined, undefined],
    ["", undefined],
    [7, undefined],
  ] as const)
    assert.equal(
      (await herdrTerminal(async () => ok(JSON.stringify({ parent })), "t1"))
        ?.parent,
      expected,
      String(parent),
    );
});

test("a model-guard denial skips the call, and the call receives exactly the session model", async () => {
  const denied = harness({ guard: () => "drift" });
  await denied.turn("Fix the sidebar");
  assert.equal(denied.completions.length, 0);
  assert.deepEqual(denied.renames(), []);
  const allowed = harness({ replies: [answer("Sidebar Esc fix")] });
  await allowed.turn("Fix the sidebar");
  assert.equal(allowed.completions[0].model, sessionModel);
  assert.equal(allowed.completions[0].options.maxTokens, 64);
});

test("an undefined session model skips with no call and no rename, and the next counted prompt retries", async () => {
  const h = harness({ replies: [answer("Sidebar Esc fix")] });
  await h.turn("Fix the sidebar", null);
  assert.equal(h.completions.length, 0);
  assert.deepEqual(h.renames(), []);
  await h.turn("Fix the sidebar");
  assert.equal(h.completions.length, 1);
  assert.equal(h.renames().length, 1);
});

test("no exported path sends a prompt over the 1,000-character cap", async () => {
  const long = `${"x".repeat(1_000)}TAIL`;
  const direct = buildNamePrompt([long]).messages[0].content;
  assert.doesNotMatch(direct, /TAIL/u);
  assert.match(
    direct,
    new RegExp(`<prompt>\\n${"x".repeat(1_000)}\\n</prompt>`, "u"),
  );
  const sent: Context[] = [];
  await attemptRename<Model>(
    {
      terminal: "t1",
      exec: async () => ok(spaceJson),
      guard: () => undefined,
      deadline: (ms) => AbortSignal.timeout(ms),
    },
    {
      model: sessionModel,
      complete: async (_model, context) => {
        sent.push(context);
        return answer("Sidebar Esc fix");
      },
      prompts: [long, long],
      lastName: undefined,
      shutdown: new AbortController().signal,
      rename: async () => ok(),
    },
  );
  assert.equal(sent.length, 1);
  assert.doesNotMatch(sent[0].messages[0].content, /TAIL/u);
});

test("prompts are clipped to their bound at ingress, and only the last 3 counted prompts are sent", async () => {
  const prompts = ["one", "two", "three", "four", "five"];
  const context = buildNamePrompt(prompts);
  assert.match(context.systemPrompt, /NONE/u);
  assert.match(context.systemPrompt, /data/u);
  assert.equal(context.messages.length, 1);
  assert.equal(context.messages[0].role, "user");
  const body = context.messages[0].content;
  assert.doesNotMatch(body, /\bone\b|\btwo\b/u);
  assert.match(body, /three[\s\S]*four[\s\S]*five/u);
  const long = harness();
  // Classification reads the original text: a long slash or tick prompt past the bound is still not counted.
  long.namer.input(`/${"s".repeat(1_200)}`);
  long.namer.input(`${tickPromptPrefix}${"t".repeat(1_200)}`);
  await long.turn(`${"x".repeat(1_000)}TAIL`);
  assert.equal(long.completions.length, 1);
  assert.equal(
    long.body(0),
    `Recent user prompts, oldest first:\n<prompt>\n${"x".repeat(1_000)}\n</prompt>`,
  );
  const h = harness();
  for (const text of ["alpha", "/skill:x", "beta", "gamma", "delta"])
    await h.turn(text);
  assert.doesNotMatch(h.body(-1 + h.completions.length), /alpha|skill:x/u);
  assert.match(
    h.body(h.completions.length - 1),
    /beta[\s\S]*gamma[\s\S]*delta/u,
  );
});

test("a nonzero herdr-app exit throws nothing and leaves the attempt due", async () => {
  const h = harness({
    rename: () => ({ code: 1, stdout: "", stderr: "no" }),
    replies: [answer("Sidebar Esc fix"), answer("Sidebar Esc fix")],
  });
  await h.turn("Fix the sidebar");
  await h.turn("Still the sidebar");
  assert.equal(h.completions.length, 2);
  assert.equal(h.renames().length, 2);
});

test("an attempt runs the exact rename argv with bounded timeouts and the attempt signal", async () => {
  const h = harness({ replies: [answer("`- Retry backoff`")] });
  await h.turn("Add retry");
  assert.deepEqual(
    h.calls.map((call) => [call.command, ...call.args, call.timeout]),
    [
      ["hc", "get", "t1", "--json", 10_000],
      [
        "herdr-app",
        "do",
        "space.rename",
        "--id",
        "s1",
        "--name",
        "Retry backoff",
        10_000,
      ],
    ],
  );
  for (const call of h.calls) assert.ok(call.signal instanceof AbortSignal);
});

test("sanitizeSpaceName keeps one short, safe line that never starts with -", () => {
  assert.equal(sanitizeSpaceName('"Sidebar Esc fix"'), "Sidebar Esc fix");
  assert.equal(sanitizeSpaceName("“Sidebar Esc fix”"), "Sidebar Esc fix");
  assert.equal(sanitizeSpaceName('  "Sidebar Esc fix"  '), "Sidebar Esc fix");
  assert.equal(sanitizeSpaceName("\n\nFirst line\nSecond line"), "First line");
  assert.equal(
    sanitizeSpaceName(
      "Add retry with exponential backoff to the GitLab pipeline poller",
    ),
    "Add retry with exponential backoff to",
  );
  assert.equal(sanitizeSpaceName("x".repeat(60)), "x".repeat(40));
  // The cap never splits a surrogate pair.
  assert.equal(sanitizeSpaceName(`${"a".repeat(39)}🎉`), "a".repeat(39));
  assert.equal(
    sanitizeSpaceName(`${"a".repeat(38)}🎉tail`),
    `${"a".repeat(38)}🎉`,
  );
  assert.equal(sanitizeSpaceName("--force --id evil"), "force --id evil");
  assert.equal(sanitizeSpaceName("Fix\u0007 the\tbar\u001b"), "Fix the bar");
  assert.equal(sanitizeSpaceName("Done."), "Done");
  for (const input of ["- -x", "-  -x", '"-- x"'])
    assert.equal(sanitizeSpaceName(input), "x", input);
  assert.equal(sanitizeSpaceName("`--force`"), "force");
  for (const none of [
    "NONE",
    "none.",
    " None ",
    "",
    "   \n\t ",
    "-",
    "- -",
    '"-"',
    '"NONE"  ',
    '"NONE".',
    '"NONE."',
    "'none.'",
    "“None!”",
  ])
    assert.equal(sanitizeSpaceName(none), undefined, JSON.stringify(none));
  assert.equal(sanitizeSpaceName('"Sidebar Esc fix".'), "Sidebar Esc fix");
  for (const input of [
    "-x",
    "'-'-x",
    '"`-"`-',
    "\u0001-x",
    " -\t-'\"x",
    `- ${"y".repeat(50)}`,
    "“-”-z",
  ]) {
    const name = sanitizeSpaceName(input);
    assert.ok(name === undefined || !name.startsWith("-"), input);
  }
});
