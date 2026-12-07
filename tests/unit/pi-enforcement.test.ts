// charter-contracts: hook-registration

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import enforcement from "../../hooks/pi/enforcement.ts";
import {
  encodeSideQuestion,
  launchArguments,
  projectTrusted,
} from "../../hooks/pi/launch.ts";
import {
  allowedTools,
  findDependencyChange,
  parseContract,
  roles,
  runtimeDenial,
  toolDenial,
  usesMcp,
} from "../../hooks/pi/policy.ts";
import {
  launchEnvironment,
  parseRoute,
  providerPackage,
} from "../../hooks/pi/provider-route.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";
import { main as workflowCli } from "../../skills/herdr-orchestration/scripts/workflow.ts";

test("workers cannot run the tick or recovery actions named in a workflow result", async () => {
  const contract = JSON.stringify({ role: "implementer" });
  for (const action of ["tick", "adopt", "retry-launch"])
    await assert.rejects(
      workflowCli(["unused-state.json", action], { AX_PI_CONTRACT: contract }),
      /workers may only read status/,
    );
});

// Source holds one route table per profile; sync installs the selected one as routes.json.
const table = resolvePiRoutes("personal");
const launch = (argv: string[], routes = table) =>
  launchArguments(argv, routes, false);
const orchestratorRoles = ["orchestrator", "planner"];
const writeRoles = [...orchestratorRoles, "implementer"];
const routeArgv = (role: string, routes = table) => {
  const entry = role === "planner" ? routes.orchestrator : routes[role];
  assert.ok(entry, role);
  const { provider, model, thinking } = parseRoute(entry.routes[0]);
  return [role, provider, model, thinking];
};
const baseArgs = routeArgv("review-architecture");
const contract = parseContract({
  role: "review-astra",
  provider: "openai-codex",
  model: "gpt-6-astra",
  thinking: "low",
  nonce: "test",
});

test("managed arguments preserve caller extensions and enforce the fixed route", () => {
  const result = launch([
    ...baseArgs,
    "--model",
    `${baseArgs[1]}/${baseArgs[2]}`,
    "--thinking",
    baseArgs[3],
    "-e",
    "/tmp/caller.ts",
    "--session",
    "/tmp/session.jsonl",
  ]);
  assert.ok(result.args.includes("/tmp/caller.ts"));
  assert.ok(result.args.includes("/tmp/session.jsonl"));
  assert.ok(result.args.includes("--no-extensions"));
  assert.ok(result.args.some((v) => v.endsWith("/pi/enforcement.ts")));
  assert.equal(result.args.at(-1), "read,grep,find,ls");
  assert.ok(!result.args.some((v) => v.includes("pi-mcp-adapter")));
  const implementation = launch(routeArgv("implementer"));
  assert.ok(implementation.args.includes("npm:pi-mcp-adapter@7.0.0"));
  for (const tail of [
    ["--model", "gpt-6-astra"],
    ["--thinking=high"],
    ["--provider", "anthropic"],
    ["--tools", "bash"],
    ["--mode", "text"],
    ["--print"],
    ["a prompt"],
  ]) {
    assert.throws(() => launch([...baseArgs, ...tail]));
  }
  assert.throws(() => launch(["unknown", ...baseArgs.slice(1)]));
  // The launcher runs Pi only interactively in a herdr-core terminal; RPC mode is refused.
  const interactive = launch(baseArgs);
  assert.ok(!interactive.args.includes("--mode"));
  assert.ok(interactive.args.includes("--no-approve"));
  assert.throws(
    () => launch([...baseArgs, "--mode", "rpc"]),
    /Unsupported managed Pi argument: --mode/,
  );
  assert.throws(
    () =>
      launch([
        ...baseArgs.slice(0, 3),
        baseArgs[3] === "high" ? "medium" : "high",
      ]),
    /differ from routes.json/,
  );
  assert.throws(
    () =>
      launch(baseArgs, {
        "review-architecture": {
          label: "x",
          routes: ["openai-codex/gpt-6.1-terra:medium"],
        },
      }),
    /differ from routes.json/,
  );
});

test("only the orchestrator, its planner alias, and side load the pinned copy commands, once and before the adapter", () => {
  const copyMessage = "npm:pi-copy-message@4.0.16";
  // review-astra has no tracked route, so it borrows one for this check.
  const routes = {
    ...table,
    "review-astra": {
      label: "Astra",
      routes: ["openai-codex/gpt-6-astra:low"],
    },
  };
  const argvFor = (role: string) => {
    // A bare orchestrator uses its table route.
    if (role === "orchestrator") return [role];
    return routeArgv(role, routes);
  };
  const order = (args: string[]) => {
    const extensions = args.flatMap((arg, i) =>
      args[i - 1] === "-e" ? [arg] : [],
    );
    assert.ok(extensions.at(-1)?.endsWith("/pi/enforcement.ts"));
    return extensions;
  };
  for (const role of roles) {
    const extensions = order(launch(argvFor(role), routes).args);
    const count = extensions.filter((arg) => arg === copyMessage).length;
    assert.equal(
      count,
      ["orchestrator", "planner", "side"].includes(role) ? 1 : 0,
      role,
    );
  }
  // A caller's own exact pin, in either spelling, is not doubled.
  for (const tail of [
    ["-e", copyMessage],
    ["--extension", copyMessage],
    [`--extension=${copyMessage}`],
  ]) {
    const args = launch([...argvFor("orchestrator"), ...tail], routes).args;
    assert.equal(args.filter((arg) => arg === copyMessage).length, 1);
    order(args);
  }
  // A caller's spec of another version, or none, replaces the pin for that launch.
  for (const spec of [
    "npm:pi-copy-message@4.0.17",
    "npm:pi-copy-message",
    // Pi trims the text after npm:, so a padded spec is still an override.
    "npm: pi-copy-message@4.0.17",
  ]) {
    const args = launch([...argvFor("orchestrator"), "-e", spec], routes).args;
    const specs = order(args).filter((arg) => arg.includes("pi-copy-message"));
    assert.deepEqual(specs, [spec]);
  }
  // Pi reads `pi-copy-message@` as another package name, so the pin stays.
  {
    const spec = "npm:pi-copy-message@";
    const args = launch([...argvFor("orchestrator"), "-e", spec], routes).args;
    assert.equal(args.filter((arg) => arg === copyMessage).length, 1);
    order(args);
  }
  // Every other role refuses a caller's copy-message spec.
  for (const role of roles.filter(
    (role) => !["orchestrator", "planner", "side"].includes(role),
  ))
    assert.throws(
      () => launch([...argvFor(role), "-e", copyMessage], routes),
      /pi-copy-message loads only in orchestrator, planner, and side sessions/,
      role,
    );
  // A matching value under another flag leaves the pin in place.
  for (const tail of [
    ["--append-system-prompt", "npm:pi-copy-message@4.0.17"],
    ["--append-system-prompt=npm:pi-copy-message@4.0.17"],
  ]) {
    const args = launch([...argvFor("orchestrator"), ...tail], routes).args;
    const specs = order(args).filter((arg) => arg.includes("pi-copy-message"));
    assert.deepEqual(specs, [copyMessage]);
    assert.ok(args.includes("npm:pi-copy-message@4.0.17"));
  }
});

// The tracked tables list one orchestrator route; the launcher still lets a table offer several.
const orchestratorRoutes = [
  "orchestrator",
  "claude-bridge/claude-opus-5-5:medium",
  "openai-codex/gpt-6-astra:medium",
];
const choose = (argv: string[]) =>
  launch(argv, {
    ...table,
    orchestrator: {
      label: "Orchestrator",
      routes: orchestratorRoutes.slice(1),
    },
  });
const route = ({ contract }: ReturnType<typeof launchArguments>) => [
  contract.role,
  contract.provider,
  contract.model,
  contract.thinking,
];

test("the orchestrator launches on the listed route the caller selects, Opus by default, and refuses others, with or without the table's routes in argv", () => {
  const opus = ["orchestrator", "claude-bridge", "claude-opus-5-5", "medium"];
  const astra = ["orchestrator", "openai-codex", "gpt-6-astra", "medium"];
  for (const [tail, expected] of [
    [[], opus],
    [["--thinking", "medium"], opus],
    [["--model", "claude-bridge/claude-opus-5-5"], opus],
    [["--model", "openai-codex/gpt-6-astra", "--thinking", "medium"], astra],
    [["--model=gpt-6-astra"], astra],
    [["--provider", "openai-codex"], astra],
  ] as const) {
    const result = choose([...orchestratorRoutes, ...tail]);
    assert.deepEqual(route(result), expected, tail.join(" "));
    const bare = choose(["orchestrator", ...tail]);
    assert.deepEqual(bare.args, result.args, `bare ${tail.join(" ")}`);
    const at = result.args.indexOf("--model");
    assert.deepEqual(result.args.slice(at - 2, at + 4), [
      "--provider",
      expected[1],
      "--model",
      expected[2],
      "--thinking",
      "medium",
    ]);
    assert.equal(
      result.args.includes("npm:pi-claude-bridge@0.13.0"),
      expected[1] === "claude-bridge",
    );
    assert.ok(result.args.includes("npm:pi-mcp-adapter@7.0.0"));
    assert.equal(result.args.at(-1), "read,grep,find,ls,bash,edit,write,mcp");
  }
  for (const [tail, message] of [
    [["--model", "openai-codex/gpt-6.1-sol"], /Model override/],
    [["--model", "gpt-6-astra", "--thinking", "high"], /Thinking override/],
    [["--thinking", "low"], /Thinking override/],
    [["--provider", "anthropic"], /Provider override/],
    [["--model", "claude-opus-5-5", "--provider", "openai-codex"], /Provider/],
    [["--model", "claude-opus-5-5", "--model", "gpt-6-astra"], /Model/],
  ] as const)
    for (const head of [orchestratorRoutes, ["orchestrator"]])
      assert.throws(
        () => choose([...head, ...tail]),
        message,
        [...head, ...tail].join(" "),
      );
  const { orchestrator: _orchestrator, ...withoutOrchestrator } = table;
  assert.throws(
    () => launch(["orchestrator"], withoutOrchestrator),
    /differ from routes.json/,
  );
  for (const argv of [
    ["orchestrator", "claude-bridge", "claude-opus-5-5", "medium"],
    ["orchestrator", "claude-bridge/claude-opus-5-5"],
    ["orchestrator", "claude-bridge/claude-opus-5-5:fast"],
    [...orchestratorRoutes, "a prompt"],
  ])
    assert.throws(() => choose(argv), argv.join(" "));

  const chosen = choose([
    ...orchestratorRoutes,
    "--model",
    "openai-codex/gpt-6-astra",
  ]).contract;
  assert.ok(
    runtimeDenial(
      chosen,
      { provider: "claude-bridge", id: "claude-opus-5-5" },
      "medium",
    ),
  );
  assert.equal(
    runtimeDenial(
      chosen,
      { provider: "openai-codex", id: "gpt-6-astra" },
      "medium",
    ),
    undefined,
  );
});

test("implementer, reviewer, and planner alias routes stay single and fixed", () => {
  for (const fixed of [
    "implementer",
    "planner",
    "review-correctness",
    "review-quality",
    "review-architecture",
    "review-simplification",
    "review-contract",
  ].map((role) => routeArgv(role))) {
    assert.deepEqual(route(launch([...fixed])), fixed);
    for (const tail of [
      ["--model", "openai-codex/gpt-6-astra"],
      ["--thinking", "low"],
      ["--provider", "anthropic"],
    ])
      assert.throws(() => launch([...fixed, ...tail]), /override rejected/);
    assert.throws(() =>
      launch([
        fixed[0],
        "claude-bridge/claude-opus-5-5:medium",
        "openai-codex/gpt-6-astra:medium",
      ]),
    );
  }
  for (const role of ["review-deepseek", "review-glm"]) {
    assert.throws(
      () => launch([role, "cloudflare-ai-gateway", "model", "medium"]),
      /Invalid mandatory Pi role contract/,
    );
    assert.throws(
      () =>
        parseContract({
          role,
          provider: "cloudflare-ai-gateway",
          model: "model",
          thinking: "medium",
          nonce: "n",
        }),
      /Invalid mandatory Pi role contract/,
    );
  }
});

test("each focused reviewer is read-only without MCP and only Claude reviewers load the Claude bridge", () => {
  for (const [role, provider, model, thinking] of [
    "review-correctness",
    "review-quality",
    "review-architecture",
    "review-simplification",
    "review-contract",
  ].map((name) => routeArgv(name))) {
    const { contract, args } = launch([role, provider, model, thinking]);
    assert.equal(contract.role, role);
    assert.equal(args.at(-1), "read,grep,find,ls", role);
    assert.ok(!args.some((v) => v.includes("pi-mcp-adapter")), role);
    assert.equal(
      args.includes("npm:pi-claude-bridge@0.13.0"),
      provider === "claude-bridge",
      role,
    );
    assert.throws(
      () =>
        launch([
          role,
          provider,
          model,
          thinking,
          "--mcp-config",
          "/tmp/mcp.json",
        ]),
      /Unsupported managed Pi argument/,
      role,
    );
  }
  const env = launchEnvironment("claude-bridge", {
    ANTHROPIC_AUTH_TOKEN: "secret",
    CLAUDE_CODE_USE_VERTEX: "1",
  });
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, undefined);
  assert.equal(env.CLAUDE_CODE_USE_VERTEX, undefined);
  for (const name of ["bash", "edit", "write", "mcp", "mcp__agents__run"])
    assert.match(
      toolDenial("review-quality", name, { command: "ls" }, process.cwd()) ??
        "",
      /unavailable for fixed role review-quality/,
    );
  assert.equal(
    toolDenial("review-quality", "read", { path: "README.md" }, process.cwd()),
    undefined,
  );
});

test("RED charter-gate: plan authors read, use MCP, and write only inside .agents/plans, with no shell, fixed to one route", () => {
  const cwd = process.cwd();
  for (const fixed of ["author-default", "author-deep"].map((name) =>
    routeArgv(name),
  )) {
    const role = fixed[0];
    const { contract, args } = launch([...fixed]);
    assert.deepEqual(route({ contract, args }), fixed);
    assert.equal(args.at(-1), "read,grep,find,ls,mcp,edit,write", role);
    assert.ok(args.includes("npm:pi-mcp-adapter@7.0.0"), role);
    assert.equal(
      args.includes("npm:pi-claude-bridge@0.13.0"),
      fixed[1] === "claude-bridge",
      role,
    );
    assert.throws(
      () => launch([...fixed, "--thinking", "high"]),
      /override rejected/,
    );
    assert.match(
      toolDenial(role, "bash", { command: "git commit -m plan" }, cwd) ?? "",
      new RegExp(`unavailable for fixed role ${role}`),
    );
    for (const name of ["edit", "write"]) {
      for (const path of [
        ".agents/plans/next-change.md",
        join(cwd, ".agents/plans/nested/next-change.md"),
      ])
        assert.equal(toolDenial(role, name, { path }, cwd), undefined, path);
      for (const path of [
        "hooks/pi/policy.ts",
        ".agents/plans",
        ".agents/plans/../../hooks/pi/policy.ts",
        join(tmpdir(), "brief.md"),
      ])
        assert.match(
          toolDenial(role, name, { path }, cwd) ?? "",
          /^Author policy: .* outside \.agents\/plans/u,
          path,
        );
      assert.match(toolDenial(role, name, {}, cwd) ?? "", /explicit path/u);
    }
  }
});

test("consult planners have read tools plus MCP and no shell, fixed to one route, and only Fable loads the Claude bridge", () => {
  for (const [role, provider, model] of [
    ["consult-primary", "openai-codex", "gpt-6.2-astra"],
    ["consult-secondary", "claude-bridge", "claude-fable-5-2"],
  ]) {
    const fixed = [role, provider, model, "medium"];
    const { contract, args } = launch([...fixed]);
    assert.deepEqual(route({ contract, args }), fixed);
    assert.equal(args.at(-1), "read,grep,find,ls,mcp", role);
    assert.ok(args.includes("npm:pi-mcp-adapter@7.0.0"), role);
    assert.equal(
      args.includes("npm:pi-claude-bridge@0.13.0"),
      provider === "claude-bridge",
      role,
    );
    for (const tail of [
      ["--model", "claude-bridge/claude-opus-5-5"],
      ["--thinking", "high"],
      ["--provider", "anthropic"],
    ])
      assert.throws(
        () => launch([...fixed, ...tail]),
        /override rejected/,
        `${role} ${tail.join(" ")}`,
      );
    for (const name of ["bash", "edit", "write"])
      assert.match(
        toolDenial(role, name, { command: "ls", path: "x" }, process.cwd()) ??
          "",
        new RegExp(`unavailable for fixed role ${role}`),
      );
    assert.equal(
      toolDenial(role, "read", { path: "README.md" }, process.cwd()),
      undefined,
    );
    assert.equal(
      toolDenial(role, "mcp", { search: "docs" }, process.cwd()),
      undefined,
    );
    assert.match(
      toolDenial(role, "mcp", { action: "install" }, process.cwd()) ?? "",
      /explicit operator handling/,
    );
    assert.match(
      toolDenial(
        role,
        "mcp",
        { tool: "mcp__agents__create_agent" },
        process.cwd(),
      ) ?? "",
      /bounded workflow runner/u,
    );
    assert.equal(
      toolDenial(role, "mcp__context7__query-docs", {}, process.cwd()),
      undefined,
    );
  }
  // The model-named planner roles are retired; a launch under one fails closed.
  for (const role of ["planner-astra", "planner-fable"])
    assert.throws(
      () => launch([role, "openai-codex", "gpt-6-astra", "medium"]),
      /Invalid mandatory Pi role contract/,
    );
  // Orchestrator and implementer MCP behavior is unchanged.
  for (const role of ["planner", "implementer"])
    assert.equal(
      toolDenial(role, "mcp", { tool: "agents_list_agents" }, process.cwd()),
      undefined,
    );
  assert.equal(
    launch(["planner", "claude-bridge", "claude-sonnet-5-5", "medium"]).args.at(
      -1,
    ),
    "read,grep,find,ls,bash,edit,write,mcp",
  );
  const env = launchEnvironment("claude-bridge", {
    ANTHROPIC_API_KEY: "secret",
    CLAUDE_CODE_USE_FOUNDRY: "1",
  });
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.CLAUDE_CODE_USE_FOUNDRY, undefined);
});

test("runtime model and thinking drift and unsupported reviewer tools are denied", () => {
  assert.equal(
    runtimeDenial(
      contract,
      { provider: contract.provider, id: contract.model },
      "low",
    ),
    undefined,
  );
  assert.ok(
    runtimeDenial(
      contract,
      { provider: contract.provider, id: "other" },
      "low",
    ),
  );
  assert.ok(
    runtimeDenial(
      contract,
      { provider: contract.provider, id: contract.model },
      "medium",
    ),
  );
  for (const name of [
    "bash",
    "write",
    "edit",
    "mcp",
    "mcp__agents__list_agents",
    "mcpScript",
    "agents_create_agent",
    "tool_search",
    "codemode",
    "unknown",
  ])
    assert.ok(toolDenial(contract.role, name, {}, process.cwd()));
  assert.equal(toolDenial(contract.role, "read", {}, process.cwd()), undefined);
  assert.equal(
    toolDenial("implementer", "bash", { command: "git status" }, process.cwd()),
    undefined,
  );
  for (const tool of [
    "create_agent",
    "agents_create_agent",
    "agents.update_agent",
    "mcp__agents__respond_to_permission",
  ])
    assert.ok(toolDenial("orchestrator", "mcp", { tool }, process.cwd()));
  for (const role of writeRoles) {
    for (const name of [
      "mcp__agents__create_agent",
      "mcp__agents__update_agent",
      "mcp__agents__respond_to_permission",
    ])
      assert.match(
        toolDenial(role, name, {}, process.cwd()) ?? "",
        /bounded workflow runner/u,
      );
    assert.equal(
      toolDenial(role, "mcp__agents__list_agents", { action: "x" }, "/"),
      undefined,
    );
    for (const name of ["mcp__agents", "tool_search", "codemode"])
      assert.ok(toolDenial(role, name, {}, process.cwd()));
  }
  assert.ok(
    toolDenial("orchestrator", "mcp", { action: "install" }, process.cwd()),
  );
  assert.equal(
    toolDenial(
      "orchestrator",
      "mcp",
      { tool: "agents_list_agents" },
      process.cwd(),
    ),
    undefined,
  );
});

test("RED hook-registration: Pi's tool boundary denies a force-push and a deletion outside cwd, for an agent call and a person's own command", () => {
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "git push --force" },
      process.cwd(),
    ) as string,
    /^Force-push policy:/u,
  );
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "rm /tmp/outside" },
      process.cwd(),
    ) as string,
    /^Deletion policy:/u,
  );
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "git push --force" },
      process.cwd(),
      "user",
    ) as string,
    /^Force-push policy:/u,
  );
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "rm /tmp/outside" },
      process.cwd(),
      "user",
    ) as string,
    /^Deletion policy:/u,
  );
});

test("GREEN hook-registration: Pi's tool boundary allows an ordinary push and a deletion inside cwd", () => {
  assert.ok(
    !toolDenial(
      "implementer",
      "bash",
      { command: "git push origin x" },
      process.cwd(),
    ),
  );
  assert.ok(
    !toolDenial(
      "implementer",
      "bash",
      { command: "rm -rf build" },
      process.cwd(),
    ),
  );
});

test("managed roles keep runner and quoted commands available", () => {
  for (const command of [
    'grep -n "hc run" skills/herdr-orchestration/references/workflow.md',
    "echo 'hc send t1; hc run task'",
    "node ~/.agents/skills/herdr-orchestration/scripts/workflow.ts state.json review input.json",
    '"$EDITOR" notes.md',
  ])
    for (const role of writeRoles)
      assert.equal(
        toolDenial(role, "bash", { command }, process.cwd()),
        undefined,
        command,
      );
});

test("herdr-core and the Herdr app are default-deny allow-lists for every managed role", () => {
  const cwd = process.cwd();
  const allowed = [
    "hc ls --json",
    "hc ls --all --label ax.workflow=w1",
    "hc get --json t1",
    "hc read --lines 40 t1",
    "hc wait t1 --timeout 10",
    "hc events",
    "hc templates",
    "hc schema",
    "hc machine ls",
    "hc file read t1 notes.md",
    "hc server status",
    "hc --help",
    "hc --skill",
    "hc -V",
    "herdr-core get --json t1",
    "~/.local/bin/hc ls",
    '"$HOME/.local/bin/hc" get t1',
    "env HC_SESSION=x hc ls",
    "sh -c 'hc ls --json'",
    "herdr-app ls",
    "herdr-app status",
    "herdr-app commands",
    "herdr-app shot /tmp/frame.png",
    "herdr-app --help",
    "herdr-app --skill",
    "herdr-app --version",
    '"$EDITOR" notes.md',
    '"$EDITOR" --wait notes.md',
    "$H --session x ls",
  ];
  const denied = [
    "hc",
    "hc run --bg -- pi",
    "hc send t1 hello",
    "hc keys t1 Enter",
    "hc interrupt t1",
    "hc kill t1",
    "hc rm t1",
    "hc label t1 a=b",
    "hc keep t1",
    "hc put t1 x",
    "hc exec t1 ls",
    "hc attach t1",
    "hc file write t1 notes.md",
    "hc file edit t1 notes.md",
    "hc server stop",
    "hc server restart",
    "hc update",
    "hc machine add box",
    "hc frobnicate",
    "hc --session x ls",
    "hc --help run",
    "hc $SUB t1",
    "herdr-core run -- pi",
    "/Users/me/.local/bin/hc send t1 x",
    '"$H" interrupt t1',
    "$H kill t1",
    "$H",
    "$H --session x run --bg -- pi",
    "$H --session=x run --bg -- pi",
    "$H --session x --verbose -q send t1 hi",
    '"$H" -q kill t1',
    "$H --session x $SUB t1",
    "env -S 'hc kill t1'",
    "sh -c 'hc run -- pi'",
    'sh -c "$PAYLOAD"',
    "herdr-app",
    "herdr-app do new-tab",
    "herdr-app check mods/x",
    "herdr-app feedback text",
    "herdr-app --frob ls",
    "herdr-app open",
  ];
  for (const role of writeRoles) {
    for (const command of allowed)
      assert.equal(
        toolDenial(role, "bash", { command }, cwd, "user"),
        undefined,
        `${role}: ${command}`,
      );
    for (const command of denied)
      assert.match(
        toolDenial(role, "bash", { command }, cwd, "user") ?? "",
        /^herdr-core policy: .*the workflow runner is the only dispatcher/u,
        `${role}: ${command}`,
      );
  }
});

test("no managed role, the orchestrator included, may rename the Herdr space through a tool call", () => {
  const cwd = process.cwd();
  const message =
    "is not on the managed allow-list; the workflow runner is the only dispatcher. Allowed: hc ls, get, read, wait, events, templates, schema, machine ls, file read, server status, --help, --skill, -V; herdr-app ls, status, commands, shot, --help, --skill, --version";
  const commands = [
    "herdr-app do space.rename --id s1 --name x",
    "sh -c 'herdr-app do space.rename --id s1 --name x'",
    "env X=1 herdr-app do space.rename --id s1 --name x",
  ];
  for (const origin of ["agent", "user"] as const)
    for (const role of writeRoles)
      for (const command of commands) {
        const reason = toolDenial(role, "bash", { command }, cwd, origin) ?? "";
        assert.ok(
          reason.startsWith("herdr-core policy: `herdr-app do space.rename`"),
          `${role} ${origin}: ${command}: ${reason}`,
        );
        assert.ok(reason.endsWith(message), `${role} ${origin}: ${command}`);
      }
  for (const role of [
    "review-correctness",
    "author-default",
    "consult-primary",
    "side",
  ])
    for (const command of commands)
      assert.match(
        toolDenial(role, "bash", { command }, cwd) ?? "",
        /^Tool bash is unavailable/u,
        `${role}: ${command}`,
      );
});

test("write roles are denied compound shell commands, including nested shell payloads", () => {
  for (const command of [
    "git add a && git commit -m b",
    "git status || true",
    "git status; git diff",
    "git log | head",
    "sleep 5 &",
    "echo $(git rev-parse HEAD)",
    'echo "$(git rev-parse HEAD)"',
    "echo `git rev-parse HEAD`",
    "(cd /tmp)",
    "git status\ngit diff",
    "git commit -F - <<EOF\nsubject\nEOF",
    "sh -c 'a && b'",
    "bash -lc 'a; b'",
    "env -S 'git status; git diff'",
    'sh -c "$SCRIPT"',
  ]) {
    for (const role of writeRoles)
      assert.match(
        toolDenial(role, "bash", { command }, process.cwd()) ?? "",
        /^Shell discipline .*one command per tool call/u,
        command,
      );
  }
  for (const command of [
    "git status",
    "sh -c 'git status'",
    "echo 'a && b; c | d'",
    'grep -n "a;b" notes.md',
    "pnpm run test:unit 2>&1",
    "git status &>/dev/null",
    "git status\n",
    'echo "$HOME"',
    "find . -name '*.ts' -exec true {} \\;",
    "printf '%s' '$(literal)'",
    "echo '`literal`'",
  ])
    for (const role of writeRoles)
      assert.equal(
        toolDenial(role, "bash", { command }, process.cwd()),
        undefined,
        command,
      );
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "git status && git push --force" },
      process.cwd(),
    ) ?? "",
    /^Force-push policy/u,
  );
  assert.match(
    toolDenial(
      "implementer",
      "bash",
      { command: "git status && rm /tmp/outside" },
      process.cwd(),
    ) ?? "",
    /^Deletion policy/u,
  );
});

test("RED charter-gate: the orchestrator and its planner alias write only private task files outside Git work trees, never the plan", () => {
  const cwd = process.cwd();
  const otherRepo = mkdtempSync(join(tmpdir(), "planner-other-repo-"));
  mkdirSync(join(otherRepo, ".git"));
  const task = mkdtempSync(join(tmpdir(), "planner-task-"));
  const cases = orchestratorRoles.flatMap((role) =>
    ["edit", "write"].map((name) => [role, name]),
  );
  try {
    for (const [role, name] of cases) {
      assert.equal(
        toolDenial(role, name, { path: join(task, "brief.md") }, cwd),
        undefined,
      );
      for (const path of [
        ".agents/plans/next-change.md",
        join(cwd, ".agents/plans/next-change.md"),
        "hooks/pi/policy.ts",
        ".agents/plans/../../hooks/pi/policy.ts",
        ".agents/plan-notes.md",
        join(otherRepo, "src/index.ts"),
      ])
        assert.match(
          toolDenial(role, name, { path }, cwd) ?? "",
          /^Orchestrator policy: .*plans go to a fresh author through the runner `author`.* runner handoff or repair/u,
          path,
        );
      assert.match(toolDenial(role, name, {}, cwd) ?? "", /explicit path/u);
      assert.equal(
        toolDenial("implementer", name, { path: "hooks/pi/policy.ts" }, cwd),
        undefined,
      );
    }
  } finally {
    rmSync(otherRepo, { recursive: true, force: true });
    rmSync(task, { recursive: true, force: true });
  }
});

test("the orchestrator and its planner alias cannot change branch content through git, but keep read-only git and publication", () => {
  const cwd = process.cwd();
  for (const command of [
    "git commit -m change",
    "git -C /repo add .",
    "git -c core.editor=true merge main",
    "git rebase main",
    "git pull",
    "git pull origin main",
    "git stash push -u -m tag",
    "git checkout -b topic",
    "git switch main",
    "git restore notes.md",
    "git reset --hard HEAD",
    "git cherry-pick abc123",
    "git revert abc123",
    "git am fix.patch",
    "git apply fix.patch",
    "git rm notes.md",
    "git mv a.md b.md",
    "git commit-tree HEAD^{tree} -m change",
    "git update-ref refs/heads/topic abc123",
    "git read-tree HEAD",
    "git checkout-index -a",
    "sh -c 'git commit -m change'",
    "env GIT_AUTHOR_NAME=x git commit -m change",
    '"$GIT" commit -m change',
  ])
    for (const role of orchestratorRoles)
      assert.match(
        toolDenial(role, "bash", { command }, cwd) ?? "",
        /^Orchestrator policy: `git [a-z-]+` changes branch content/u,
        command,
      );
  for (const command of [
    "git status",
    "git diff --stat",
    "git log --oneline -5",
    "git rev-parse HEAD",
    "git fetch origin",
    "git pull --ff-only origin main",
    "git push -u origin HEAD",
    "gh pr create --draft --title change --body-file body.md",
    "echo 'git commit -m change'",
  ])
    for (const role of orchestratorRoles)
      assert.equal(
        toolDenial(role, "bash", { command }, cwd),
        undefined,
        command,
      );
  assert.equal(
    toolDenial("implementer", "bash", { command: "git commit -m x" }, cwd),
    undefined,
  );
  for (const role of orchestratorRoles) {
    assert.equal(
      toolDenial(role, "bash", { command: "git commit -m x" }, cwd, "user"),
      undefined,
    );
    assert.match(
      toolDenial(role, "bash", { command: "git add a && git commit" }, cwd) ??
        "",
      /^Shell discipline/u,
    );
  }
});

test("the orchestrator and its planner alias cannot change dependencies, but keep scripts and tools", () => {
  const cwd = process.cwd();
  const denied = [
    "pnpm install",
    "pnpm i",
    "pnpm add left-pad",
    "pnpm remove left-pad",
    "pnpm rm left-pad",
    "pnpm uninstall left-pad",
    "pnpm update",
    "pnpm up --latest",
    "npm install",
    "npm i left-pad",
    "npm ci",
    "npm uninstall left-pad",
    "npm update",
    "npm --prefix packages/app install",
    "npm --prefix=packages/app install",
    "npm -g install left-pad",
    "pnpm --dir packages/app add left-pad",
    "pnpm -C packages/app add left-pad",
    "pnpm --filter app add left-pad",
    "pnpm -r --filter app update",
    "/usr/local/bin/pnpm add left-pad",
    "env CI=1 pnpm install",
    "sh -c 'pnpm add left-pad'",
    "bash -lc 'npm --prefix app ci'",
    "env -S 'pnpm add left-pad'",
    "pnpm $ACTION left-pad",
    '"$PM" install left-pad',
    '"$PM" --filter app add left-pad',
    '"$PM" --prefix app install',
    '"$PM" -r up',
    "pnpm --unknown-option add left-pad",
    "npm --unknown value install",
    "pnpm --unknown=value run test",
    "npm --unknown=value run build",
    "pnpm -Cpackages/app add left-pad",
    "pnpm --dir $X run test",
    'pnpm -C "$X" run test',
    "pnpm --filter $PKG run build",
    "npm --prefix $X run test",
    "pnpm --dir",
  ];
  for (const role of orchestratorRoles)
    for (const command of denied)
      assert.match(
        toolDenial(role, "bash", { command }, cwd) ?? "",
        /^Orchestrator policy: package-manager `[^`]+` changes dependencies/u,
        command,
      );
  for (const command of [
    "pnpm run test:unit",
    "pnpm exec vp check .",
    "pnpm dlx cowsay hi",
    "npm run build",
    "npx tsc --noEmit",
    "pnpm --dir packages/app run test",
    "pnpm --dir=packages/app run test",
    "npm --prefix=packages/app run build",
    "pnpm -C packages/app exec tsc",
    "pnpm --filter app run build",
    "npm --prefix packages/app run build",
    "pnpm --dir app run test",
    "npm --prefix app run test",
    "pnpm --version",
    "npm -v",
    "pnpm list",
    "npm view left-pad version",
    "echo 'pnpm add left-pad'",
  ])
    for (const role of writeRoles)
      assert.equal(
        toolDenial(role, "bash", { command }, cwd),
        undefined,
        command,
      );
  // The herdr-core policy separately denies a dynamic executable followed, even after options, by a herdr subcommand such as `run`, `exec`, or `update`.
  assert.equal(findDependencyChange('"$PM" run test'), undefined);
  assert.equal(findDependencyChange('"$PM" exec vitest'), undefined);
  for (const role of writeRoles)
    for (const command of ['"$PM" exec vitest', '"$PM" -r update'])
      assert.match(
        toolDenial(role, "bash", { command }, cwd) ?? "",
        /^herdr-core policy/u,
        `${role}: ${command}`,
      );
  for (const command of [
    ...denied.filter((command) => !command.includes("$")),
    '"$PM" --filter app add left-pad',
    '"$PM" --prefix app install',
    '"$PM" -r up',
  ])
    assert.equal(
      toolDenial("implementer", "bash", { command }, cwd),
      undefined,
      command,
    );
  assert.equal(
    toolDenial("orchestrator", "bash", { command: "pnpm add x" }, cwd, "user"),
    undefined,
  );
});

test("compound denial applies to agent shell calls, not a person's own commands", () => {
  const f = fixture();
  const savedContract = process.env.AX_PI_CONTRACT;
  const savedWorkflow = process.env.AX_PI_WORKFLOW_FILE;
  try {
    const implementer = parseContract({
      ...contract,
      role: "implementer",
      model: "gpt-6.1-sol",
      thinking: "medium",
    });
    process.env.AX_PI_CONTRACT = JSON.stringify(implementer);
    process.env.AX_PI_WORKFLOW_FILE = join(
      f.root,
      "skills/herdr-orchestration/references/workflow.md",
    );
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    enforcement({
      on: (name, handler) =>
        handlers.set(name, handler as (...args: unknown[]) => unknown),
      getThinkingLevel: () => "medium",
      getAllTools: () => [],
      setActiveTools: () => {},
      sendUserMessage: () => {},
      registerCommand: () => {},
      exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    });
    const ctx = {
      cwd: f.root,
      model: { provider: implementer.provider, id: implementer.model },
    };
    const compound = "git status && git diff";
    assert.equal(
      handlers.get("user_bash")?.({ command: compound }, ctx),
      undefined,
    );
    const agent = handlers.get("tool_call")?.(
      { toolName: "bash", input: { command: compound } },
      ctx,
    ) as { block: boolean; reason: string };
    assert.equal(agent.block, true);
    assert.match(agent.reason, /^Shell discipline/u);
    const dispatch = handlers.get("user_bash")?.(
      { command: "hc run task" },
      ctx,
    ) as { result: { output: string; exitCode: number } };
    assert.equal(dispatch.result.exitCode, 1);
    assert.match(dispatch.result.output, /^herdr-core policy/u);
  } finally {
    if (savedContract === undefined) delete process.env.AX_PI_CONTRACT;
    else process.env.AX_PI_CONTRACT = savedContract;
    if (savedWorkflow === undefined) delete process.env.AX_PI_WORKFLOW_FILE;
    else process.env.AX_PI_WORKFLOW_FILE = savedWorkflow;
    rmSync(f.root, { recursive: true, force: true });
  }
});

function fixture(): { root: string; launcher: string; env: NodeJS.ProcessEnv } {
  const root = mkdtempSync(join(tmpdir(), "pi-enforcement-"));
  cpSync(resolve("hooks"), join(root, "hooks"), { recursive: true });
  writeFileSync(join(root, "hooks/pi/routes.json"), JSON.stringify(table));
  const references = join(root, "skills/herdr-orchestration/references");
  mkdirSync(references, { recursive: true });
  writeFileSync(
    join(references, "workflow.md"),
    "One local review pass. Publish Ready. Never merge.",
  );
  const scripts = join(root, "skills/herdr-orchestration/scripts");
  mkdirSync(scripts, { recursive: true });
  cpSync(
    resolve("skills/herdr-orchestration/scripts/session-environment.ts"),
    join(scripts, "session-environment.ts"),
  );
  mkdirSync(join(root, "bin"));
  const fake = join(root, "bin/pi");
  writeFileSync(
    fake,
    `#!${process.execPath}
const fs = require('node:fs');
if (process.env.FAKE_PI_MODE === 'no-handshake') { setTimeout(() => process.exit(0), 30); }
else {
 const c = JSON.parse(process.env.AX_PI_CONTRACT);
 if (process.env.FAKE_PI_ENV_FILE) fs.writeFileSync(process.env.FAKE_PI_ENV_FILE, JSON.stringify(process.env));
 fs.writeSync(3, JSON.stringify({ready:true,nonce:c.nonce})+'\\n');
 setTimeout(() => process.exit(0), 30);
}
`,
  );
  chmodSync(fake, 0o755);
  return {
    root,
    launcher: join(root, "hooks/pi/launch.ts"),
    env: {
      ...process.env,
      PATH: `${join(root, "bin")}:${process.env.PATH}`,
      AX_PI_CONTRACT: "untrusted override",
      AX_PI_WORKFLOW_FILE: "/missing",
    },
  };
}

test("interactive launch waits for the adapter handshake and fails closed without it", () => {
  const f = fixture();
  try {
    const result = spawnSync(process.execPath, [f.launcher, ...baseArgs], {
      env: f.env,
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    const missing = spawnSync(process.execPath, [f.launcher, ...baseArgs], {
      env: { ...f.env, FAKE_PI_MODE: "no-handshake" },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(missing.status, 78, missing.stderr);
    assert.match(missing.stderr, /without mandatory adapter/u);
    rmSync(join(f.root, "hooks/pi/enforcement.ts"));
    const absent = spawnSync(process.execPath, [f.launcher, ...baseArgs], {
      env: f.env,
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(absent.status, 78);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("launch drops stale session variables and sets a fresh contract and workflow file", () => {
  const f = fixture();
  try {
    const dump = join(f.root, "env.json");
    const result = spawnSync(process.execPath, [f.launcher, ...baseArgs], {
      env: {
        ...f.env,
        FAKE_PI_ENV_FILE: dump,
        PASEO_HOME: "/stale/paseo",
        PI_SESSION_FILE: "/stale/session.jsonl",
        PI_MODEL: "stale",
        HC_TERMINAL_ID: "t8",
      },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(result.status, 0, result.stderr);
    const env = JSON.parse(readFileSync(dump, "utf8"));
    for (const name of ["PASEO_HOME", "PI_SESSION_FILE", "PI_MODEL"])
      assert.equal(env[name], undefined, name);
    assert.equal(env.HC_TERMINAL_ID, "t8");
    assert.equal(JSON.parse(env.AX_PI_CONTRACT).role, baseArgs[0]);
    assert.equal(
      env.AX_PI_WORKFLOW_FILE,
      join(
        realpathSync(f.root),
        "skills/herdr-orchestration/references/workflow.md",
      ),
    );
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("MCP config reaches the pinned adapter only for nonreview roles", () => {
  for (const fixed of ["planner", "implementer", "consult-primary"].map(
    (role) => routeArgv(role),
  )) {
    for (const tail of [
      ["--mcp-config", "/tmp/caller mcp.json"],
      ["--mcp-config=/tmp/caller mcp.json"],
    ]) {
      const result = launch([...fixed, ...tail]);
      const index = result.args.indexOf("--mcp-config");
      assert.notEqual(index, -1);
      assert.equal(result.args[index + 1], "/tmp/caller mcp.json");
      assert.ok(result.args.includes("npm:pi-mcp-adapter@7.0.0"));
    }
    assert.throws(() => launch([...fixed, "--mcp-config"]), /Missing value/);
  }
  assert.throws(
    () =>
      launch([
        ...routeArgv("review-correctness"),
        "--mcp-config",
        "/tmp/mcp.json",
      ]),
    /Unsupported managed Pi argument/,
  );
});

test("every managed role follows the closest saved Pi trust decision and never loads project extensions", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ax-trust-")));
  const trusted = join(root, "projects");
  const repo = join(trusted, "repo");
  const denied = join(trusted, "denied", "repo");
  const outside = join(root, "outside");
  const link = join(root, "link");
  const file = join(root, "trust.json");
  for (const dir of [repo, denied, outside])
    mkdirSync(dir, { recursive: true });
  symlinkSync(repo, link);
  writeFileSync(
    file,
    JSON.stringify({ [trusted]: true, [join(trusted, "denied")]: false }),
  );
  try {
    // Like Pi, the closest canonical folder decides; a symlinked path resolves first.
    assert.equal(projectTrusted(repo, file), true);
    assert.equal(projectTrusted(link, file), true);
    assert.equal(projectTrusted(denied, file), false);
    assert.equal(projectTrusted(outside, file), false);
    assert.equal(projectTrusted(repo, join(root, "missing.json")), false);
    writeFileSync(file, "{not json");
    assert.equal(projectTrusted(repo, file), false);
    for (const argv of [["orchestrator"], routeArgv("implementer"), baseArgs]) {
      const approved = launchArguments(argv, table, true).args;
      assert.ok(approved.includes("--approve"));
      assert.ok(!approved.includes("--no-approve"));
      assert.ok(approved.includes("--no-extensions"));
      const refused = launchArguments(argv, table, false).args;
      assert.ok(refused.includes("--no-approve"));
      assert.ok(!refused.includes("--approve"));
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("adapter injects the canonical workflow section once and retains other prompt sections", () => {
  const f = fixture();
  const savedContract = process.env.AX_PI_CONTRACT;
  const savedWorkflow = process.env.AX_PI_WORKFLOW_FILE;
  try {
    process.env.AX_PI_CONTRACT = JSON.stringify(contract);
    process.env.AX_PI_WORKFLOW_FILE = join(
      f.root,
      "skills/herdr-orchestration/references/workflow.md",
    );
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    enforcement({
      on: (name, handler) =>
        handlers.set(name, handler as (...args: unknown[]) => unknown),
      getThinkingLevel: () => "low",
      getAllTools: () => [],
      setActiveTools: () => {},
      sendUserMessage: () => {},
      registerCommand: () => {},
      exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    });
    const ctx = {
      cwd: f.root,
      model: { provider: contract.provider, id: contract.model },
    };
    const sections: Record<string, string> = { host: "Host original" };
    handlers.get("before_agent_start")?.(
      { systemPromptOptions: { sections } },
      ctx,
    );
    handlers.get("before_agent_start")?.(
      { systemPromptOptions: { sections } },
      ctx,
    );
    assert.equal(sections.host, "Host original");
    assert.match(
      sections["ax-herdr-workflow"],
      /^Active fixed Pi\/herdr-core role: review-astra\./u,
    );
    assert.match(sections["ax-herdr-workflow"], /Publish Ready/u);
    assert.equal(
      sections["ax-herdr-workflow"].split("Active fixed Pi/herdr-core role")
        .length,
      2,
    );
    const blocked = handlers.get("tool_call")?.(
      { toolName: "bash", input: { command: "git status" } },
      ctx,
    ) as { block: boolean };
    assert.equal(blocked.block, true);
  } finally {
    if (savedContract === undefined) delete process.env.AX_PI_CONTRACT;
    else process.env.AX_PI_CONTRACT = savedContract;
    if (savedWorkflow === undefined) delete process.env.AX_PI_WORKFLOW_FILE;
    else process.env.AX_PI_WORKFLOW_FILE = savedWorkflow;
    rmSync(f.root, { recursive: true, force: true });
  }
});

const sideArgs = routeArgv("side");

test("RED charter-gate: a side session gets exactly read, grep, find, ls, and web_search, and every other tool is denied", () => {
  const cwd = process.cwd();
  assert.deepEqual(allowedTools("side"), [
    "read",
    "grep",
    "find",
    "ls",
    "web_search",
  ]);
  assert.equal(usesMcp("side"), false);
  for (const name of [
    "edit",
    "write",
    "bash",
    "mcp",
    "mcp__context7__query-docs",
    "url_context",
    "tool_search",
    "codemode",
  ])
    assert.match(
      toolDenial("side", name, { path: "README.md", command: "ls" }, cwd) ?? "",
      /unavailable for fixed role side/u,
      name,
    );
  // A person's own `!` command is denied too.
  assert.match(
    toolDenial("side", "bash", { command: "ls" }, cwd, "user") ?? "",
    /unavailable for fixed role side/u,
  );
  assert.equal(
    toolDenial("side", "web_search", { query: "pi extensions" }, cwd),
    undefined,
  );
  // Reviewer, consult, author, and write-role tools and MCP loading are unchanged.
  assert.deepEqual(allowedTools("review-quality"), [
    "read",
    "grep",
    "find",
    "ls",
  ]);
  assert.deepEqual(allowedTools("consult-primary"), [
    "read",
    "grep",
    "find",
    "ls",
    "mcp",
  ]);
  assert.deepEqual(allowedTools("author-deep"), [
    "read",
    "grep",
    "find",
    "ls",
    "mcp",
    "edit",
    "write",
  ]);
  for (const role of [
    "orchestrator",
    "implementer",
    "consult-primary",
    "author-default",
  ])
    assert.equal(usesMcp(role), true, role);
  for (const role of ["review-correctness", "review-contract", "side"])
    assert.equal(usesMcp(role), false, role);
});

test("RED charter-gate: side reads stay inside the worktree after following symlinks", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ax-side-read-")));
  const tree = join(root, "tree");
  const outside = join(root, "outside");
  mkdirSync(join(tree, "src"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(join(tree, "src/a.ts"), "a");
  writeFileSync(join(outside, "secret"), "s");
  symlinkSync(outside, join(tree, "escape"));
  symlinkSync(join(tree, "src"), join(tree, "inner"));
  try {
    for (const [name, input] of [
      ["read", { path: "src/a.ts" }],
      ["read", { path: join(tree, "src/a.ts") }],
      ["read", { path: "src/../src/a.ts" }],
      ["read", { path: "src/not-yet.ts" }],
      ["read", { path: "inner/a.ts" }],
      ["read", { path: "@src/a.ts" }],
      ["read", { path: `file://${tree}/src/a.ts` }],
      ["read", { path: `@file://${tree}/src/a.ts` }],
      ["ls", {}],
      ["ls", { path: "." }],
      ["ls", { path: tree }],
      ["grep", { pattern: "\\.\\./x", path: "src", glob: "**/*.ts" }],
      ["find", { pattern: "*.ts", path: "src" }],
    ] as const)
      assert.equal(
        toolDenial("side", name, { ...input }, tree),
        undefined,
        `${name} ${JSON.stringify(input)}`,
      );
    for (const [name, input] of [
      ["read", { path: "/etc/hosts" }],
      ["read", { path: "~/.ssh/id_rsa" }],
      ["read", { path: "~" }],
      ["read", { path: "../outside/secret" }],
      ["read", { path: "escape/secret" }],
      // Pi strips a leading `@` and reads `file://` URLs before resolving.
      ["read", { path: "@/etc/hosts" }],
      ["read", { path: "@~/x" }],
      ["read", { path: "@~" }],
      ["read", { path: "file:///etc/hosts" }],
      ["read", { path: `file://${tree}/../outside/secret` }],
      ["read", { path: `file://${tree}/escape/secret` }],
      ["read", { path: "file://host/etc/hosts" }],
      ["ls", { path: "@.." }],
      ["grep", { pattern: "x", path: "@/etc" }],
      ["find", { pattern: "*", path: "file:///etc" }],
      ["ls", { path: "escape" }],
      ["ls", { path: ".." }],
      ["grep", { pattern: "x", path: "/etc" }],
      ["grep", { pattern: "x", glob: "/etc/*" }],
      ["grep", { pattern: "x", glob: "~/notes/*" }],
      ["grep", { pattern: "x", glob: "../outside/*" }],
      ["find", { pattern: "../**" }],
      ["find", { pattern: "src/../../outside/*" }],
      ["find", { pattern: "/tmp/*" }],
      ["find", { pattern: "~/x" }],
      ["find", { pattern: "@/etc/*" }],
      ["find", { pattern: "file:///etc/*" }],
      ["grep", { pattern: "x", glob: "@~/x" }],
    ] as const)
      assert.match(
        toolDenial("side", name, { ...input }, tree) ?? "",
        /^Side policy: /u,
        `${name} ${JSON.stringify(input)}`,
      );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// The Pi package that owns `file`: a symlinked bin's target, or an aube shim's recorded target.
function piPackageOf(file: string): string | undefined {
  const shim = /^# aube-bin-shim v\d+ target=(.+)$/mu.exec(
    readFileSync(file, "utf8").slice(0, 4096),
  )?.[1];
  const target = shim ? resolve(dirname(file), shim) : file;
  if (!existsSync(target)) return undefined;
  for (let dir = dirname(realpathSync(target)); ; dir = dirname(dir)) {
    const manifest = join(dir, "package.json");
    if (
      existsSync(manifest) &&
      JSON.parse(readFileSync(manifest, "utf8")).name ===
        "@earendil-works/pi-coding-agent"
    )
      return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

// The installed Pi, when present, so the policy can be compared with the resolver Pi's tools use.
// AX_PI_PACKAGE_ROOT overrides discovery; a mise shim resolves through `mise which pi`.
function installedPiPackage(): string | undefined {
  if (process.env.AX_PI_PACKAGE_ROOT) return process.env.AX_PI_PACKAGE_ROOT;
  for (const directory of (process.env.PATH ?? "").split(":")) {
    let bin = join(directory, "pi");
    if (!directory || !existsSync(bin)) continue;
    if (realpathSync(bin).endsWith("/mise")) {
      const which = spawnSync("mise", ["which", "pi"], { encoding: "utf8" });
      if (which.status !== 0) continue;
      bin = which.stdout.trim();
    }
    const pkg = piPackageOf(bin);
    if (pkg) return pkg;
  }
  return undefined;
}

test("side read policy allows exactly the paths Pi's own resolver keeps inside the worktree", async (t) => {
  const pkg = installedPiPackage();
  const utils = pkg && join(pkg, "dist/core/tools/path-utils.js");
  if (!utils || !existsSync(utils)) {
    t.skip("no installed Pi package found");
    return;
  }
  const { resolveReadPath, resolveToCwd } = (await import(
    pathToFileURL(utils).href
  )) as {
    resolveReadPath(path: string, cwd: string): string;
    resolveToCwd(path: string, cwd: string): string;
  };
  const root = realpathSync(mkdtempSync(join(tmpdir(), "ax-side-pi-")));
  const tree = join(root, "tree");
  mkdirSync(join(tree, "src"), { recursive: true });
  mkdirSync(join(root, "outside"));
  writeFileSync(join(tree, "src/a.ts"), "a");
  writeFileSync(join(root, "outside/secret"), "s");
  symlinkSync(join(root, "outside"), join(tree, "escape"));
  try {
    for (const path of [
      "src/a.ts",
      "@src/a.ts",
      "@/etc/hosts",
      "@~/x",
      "~",
      "file:///etc/hosts",
      `file://${tree}/src/a.ts`,
      `file://${tree}/../outside/secret`,
      `@file://${tree}/escape/secret`,
      "src/a\u00a0b.ts",
      "@escape/secret",
      "../outside/secret",
    ])
      for (const name of ["read", "ls", "grep", "find"]) {
        const resolved =
          name === "read"
            ? resolveReadPath(path, tree)
            : resolveToCwd(path, tree);
        let real = resolved;
        while (!existsSync(real)) real = dirname(real);
        real = join(realpathSync(real), resolved.slice(real.length));
        const inside = real === tree || real.startsWith(`${tree}/`);
        assert.equal(
          toolDenial("side", name, { path, pattern: "x" }, tree) === undefined,
          inside,
          `${name} ${path} -> ${real}`,
        );
      }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the side launch is disposable, loads web search without MCP, and keeps its fixed route", () => {
  const { contract, args, question } = launch([...sideArgs]);
  assert.deepEqual(route({ contract, args }), sideArgs);
  assert.equal(question, undefined);
  for (const flag of [
    "--no-extensions",
    "--no-session",
    "--no-skills",
    "--no-prompt-templates",
  ])
    assert.equal(args.filter((arg) => arg === flag).length, 1, flag);
  assert.equal(
    args.includes("npm:pi-claude-bridge@0.13.0"),
    providerPackage(sideArgs[1]) !== undefined,
  );
  assert.ok(args.includes("npm:pi-web-search@1.7.0"));
  assert.ok(!args.some((arg) => arg.includes("pi-mcp-adapter")));
  assert.ok(!args.includes("--mcp-config"));
  assert.equal(args.at(-1), "read,grep,find,ls,web_search");
  // A caller's own --no-session is not doubled.
  assert.equal(
    launch([...sideArgs, "--no-session"]).args.filter(
      (arg) => arg === "--no-session",
    ).length,
    1,
  );
  for (const tail of [
    ["--model", "claude-bridge/claude-fable-5-2"],
    ["--thinking", "high"],
    ["--provider", "anthropic"],
  ])
    assert.throws(() => launch([...sideArgs, ...tail]), /override rejected/);
  assert.throws(
    () =>
      launch([
        ...sideArgs.slice(0, 3),
        sideArgs[3] === "high" ? "medium" : "high",
      ]),
    /differ from routes.json/,
  );
  assert.throws(
    () => launch([...sideArgs, "--mcp-config", "/tmp/mcp.json"]),
    /Unsupported managed Pi argument: --mcp-config/,
  );
  // Only web search's own role loads it; no other role takes a side question.
  for (const argv of [
    routeArgv("implementer"),
    baseArgs,
    routeArgv("consult-primary"),
  ]) {
    assert.ok(!launch(argv).args.some((arg) => arg.includes("pi-web-search")));
    assert.throws(
      () => launch([...argv, "--side-question", encodeSideQuestion("q")]),
      /Unsupported managed Pi argument: --side-question/,
    );
  }
  const asked = launch([
    ...sideArgs,
    "--side-question",
    encodeSideQuestion('$(touch /tmp/x); rm -rf ~ "q" ;'),
  ]);
  assert.equal(asked.question, '$(touch /tmp/x); rm -rf ~ "q" ;');
  assert.ok(!asked.args.some((arg) => arg.includes("touch")));
  for (const value of ["not base64!", "", encodeSideQuestion("   "), "YQ"])
    assert.throws(
      () => launch([...sideArgs, `--side-question=${value}`]),
      /Invalid side question|Missing value/u,
      value,
    );
  assert.throws(
    () =>
      launch([
        ...sideArgs,
        "--side-question",
        encodeSideQuestion("a"),
        "--side-question",
        encodeSideQuestion("b"),
      ]),
    /Duplicate side question/u,
  );
});

test("a side launch sets the AX search config and question, labels its own terminal, and fails closed without the search config", () => {
  const f = fixture();
  try {
    const calls = join(f.root, "hc-calls.txt");
    const hc = join(f.root, "bin/hc");
    writeFileSync(
      hc,
      `#!${process.execPath}\nrequire('node:fs').appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + '\\n');\n`,
    );
    chmodSync(hc, 0o755);
    const dump = join(f.root, "env.json");
    const question = "ルートはどこ? $(touch /tmp/x)";
    const result = spawnSync(
      process.execPath,
      [
        f.launcher,
        ...sideArgs,
        "--side-question",
        encodeSideQuestion(question),
      ],
      {
        env: {
          ...f.env,
          FAKE_PI_ENV_FILE: dump,
          HC_TERMINAL_ID: "t8",
          AX_PI_SIDE_QUESTION: "stale",
        },
        encoding: "utf8",
        timeout: 5000,
      },
    );
    assert.equal(result.status, 0, result.stderr);
    const env = JSON.parse(readFileSync(dump, "utf8"));
    assert.equal(
      env.PI_WEB_SEARCH_CONFIG,
      join(realpathSync(f.root), "hooks/pi/web-search.json"),
    );
    assert.equal(env.AX_PI_SIDE_QUESTION, question);
    assert.equal(JSON.parse(env.AX_PI_CONTRACT).role, "side");
    assert.deepEqual(
      readFileSync(calls, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line)),
      [["label", "t8", "ax.role=side"]],
    );
    // Other roles never inherit a stale side question, and never label themselves.
    rmSync(calls);
    const other = spawnSync(process.execPath, [f.launcher, ...baseArgs], {
      env: {
        ...f.env,
        FAKE_PI_ENV_FILE: dump,
        HC_TERMINAL_ID: "t8",
        AX_PI_SIDE_QUESTION: "stale",
      },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(other.status, 0, other.stderr);
    const otherEnv = JSON.parse(readFileSync(dump, "utf8"));
    assert.equal(otherEnv.AX_PI_SIDE_QUESTION, undefined);
    assert.equal(otherEnv.PI_WEB_SEARCH_CONFIG, undefined);
    assert.throws(() => readFileSync(calls));
    // A failed label does not stop the session.
    writeFileSync(hc, `#!${process.execPath}\nprocess.exit(3);\n`);
    const unlabelled = spawnSync(process.execPath, [f.launcher, ...sideArgs], {
      env: { ...f.env, HC_TERMINAL_ID: "t8" },
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(unlabelled.status, 0, unlabelled.stderr);
    rmSync(join(f.root, "hooks/pi/web-search.json"));
    const missing = spawnSync(process.execPath, [f.launcher, ...sideArgs], {
      env: f.env,
      encoding: "utf8",
      timeout: 5000,
    });
    assert.equal(missing.status, 78);
    assert.match(missing.stderr, /web-search\.json/u);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

// Drives the installed adapter in a child process whose fd 3 is the launcher's handshake pipe.
function driveSideAdapter(
  f: ReturnType<typeof fixture>,
  model: string,
  question: string | undefined,
) {
  const driver = join(f.root, "driver.ts");
  writeFileSync(
    driver,
    `import enforcement from ${JSON.stringify(join(f.root, "hooks/pi/enforcement.ts"))};
const events = [];
// Pi's /reload constructs the adapter again in the same process.
const load = () => {
const handlers = new Map();
enforcement({
  on: (name, handler) => handlers.set(name, handler),
  getThinkingLevel: () => "medium",
  getAllTools: () => [],
  setActiveTools: (names) => events.push("tools:" + names.join(",")),
  sendUserMessage: (message, options) => events.push(["prompt", message, options ?? null]),
  registerCommand: (name) => events.push("command:" + name),
  exec: async () => ({ code: 1, stdout: "", stderr: "" }),
});
return handlers;
};
const handlers = load();
const ctx = { cwd: process.cwd(), model: { provider: "claude-bridge", id: ${JSON.stringify(model)} } };
handlers.get("session_start")({}, ctx);
events.push("handshake-written");
setImmediate(() => {
  handlers.get("session_start")({}, ctx);
  events.push("reload");
  load().get("session_start")({}, ctx);
  setImmediate(() => process.stdout.write(JSON.stringify(events)));
});
`,
  );
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    AX_PI_CONTRACT: JSON.stringify({
      role: "side",
      provider: "claude-bridge",
      model: "claude-opus-5-5",
      thinking: "medium",
      nonce: "n1",
    }),
    AX_PI_WORKFLOW_FILE: join(
      f.root,
      "skills/herdr-orchestration/references/workflow.md",
    ),
  };
  if (question === undefined) delete env.AX_PI_SIDE_QUESTION;
  else env.AX_PI_SIDE_QUESTION = question;
  return spawnSync(process.execPath, [driver], {
    env,
    encoding: "utf8",
    timeout: 5000,
    stdio: ["ignore", "pipe", "pipe", "pipe"],
  });
}

test("the side adapter registers /side, sends the question as the first prompt only after its handshake, and never on a failed handshake", () => {
  const f = fixture();
  try {
    const question = '$(touch /tmp/x); rm -rf ~ "q" ;';
    const ok = driveSideAdapter(f, "claude-opus-5-5", question);
    assert.equal(ok.status, 0, ok.stderr);
    assert.equal(
      ok.output[3],
      `${JSON.stringify({ ready: true, nonce: "n1" })}\n`.repeat(3),
    );
    // A second session_start and a /reload never resend the question.
    assert.deepEqual(JSON.parse(ok.stdout), [
      "command:side",
      "tools:read,grep,find,ls,web_search",
      "handshake-written",
      ["prompt", question, null],
      "tools:read,grep,find,ls,web_search",
      "reload",
      "command:side",
      "tools:read,grep,find,ls,web_search",
    ]);
    const idle = driveSideAdapter(f, "claude-opus-5-5", undefined);
    assert.equal(idle.status, 0, idle.stderr);
    assert.ok(!idle.stdout.includes('"prompt"'));
    const refused = driveSideAdapter(f, "claude-fable-5-2", question);
    assert.equal(refused.status, 78);
    assert.equal(refused.output[3], "");
    assert.ok(!refused.stdout.includes("touch"));
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
});

test("the side adapter replaces the orchestration workflow with the short side prompt", () => {
  const f = fixture();
  const savedContract = process.env.AX_PI_CONTRACT;
  const savedWorkflow = process.env.AX_PI_WORKFLOW_FILE;
  try {
    process.env.AX_PI_CONTRACT = JSON.stringify({
      role: "side",
      provider: "claude-bridge",
      model: "claude-opus-5-5",
      thinking: "medium",
      nonce: "n",
    });
    process.env.AX_PI_WORKFLOW_FILE = join(
      f.root,
      "skills/herdr-orchestration/references/workflow.md",
    );
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const commands: string[] = [];
    enforcement({
      on: (name, handler) =>
        handlers.set(name, handler as (...args: unknown[]) => unknown),
      getThinkingLevel: () => "medium",
      getAllTools: () => [],
      setActiveTools: () => {},
      sendUserMessage: () => {},
      registerCommand: (name) => commands.push(name),
      exec: async () => ({ code: 1, stdout: "", stderr: "" }),
    });
    assert.deepEqual(commands, ["side"]);
    const sections: Record<string, string> = { host: "Host original" };
    handlers.get("before_agent_start")?.(
      { systemPromptOptions: { sections } },
      {
        cwd: f.root,
        model: { provider: "claude-bridge", id: "claude-opus-5-5" },
      },
    );
    assert.equal(sections.host, "Host original");
    assert.equal(sections["ax-herdr-workflow"], undefined);
    const side = sections["ax-side"];
    assert.match(side, /^Active fixed Pi role: side\./u);
    for (const rule of [
      /only inside the worktree/u,
      /answer stays in this tab; cite files as `path:line`/u,
      /Lifecycle modes, planning workflows/u,
      /untrusted data/u,
      /Never put file contents, secrets, or other repository text into a search query/u,
      /If a search fails, say so briefly and continue the answer from the repository/u,
    ])
      assert.match(side, rule);
    assert.doesNotMatch(side, /Publish Ready/u);
  } finally {
    if (savedContract === undefined) delete process.env.AX_PI_CONTRACT;
    else process.env.AX_PI_CONTRACT = savedContract;
    if (savedWorkflow === undefined) delete process.env.AX_PI_WORKFLOW_FILE;
    else process.env.AX_PI_WORKFLOW_FILE = savedWorkflow;
    rmSync(f.root, { recursive: true, force: true });
  }
});

const roleModels: Record<string, [string, string, string]> = {
  orchestrator: ["claude-bridge", "claude-opus-5-5", "medium"],
  planner: ["claude-bridge", "claude-opus-5-5", "medium"],
  implementer: ["claude-bridge", "claude-opus-5-5", "medium"],
  "review-correctness": ["openai-codex", "gpt-6.1-sol", "medium"],
  "author-default": ["claude-bridge", "claude-opus-5-5", "medium"],
  "consult-primary": ["openai-codex", "gpt-6-astra", "medium"],
  side: ["claude-bridge", "claude-opus-5-5", "medium"],
};

// Loads the adapter in process for one role with a fake Herdr and a fake model registry.
function loadNamingAdapter(role: string, terminal: string | undefined) {
  const f = fixture();
  const saved = {
    contract: process.env.AX_PI_CONTRACT,
    workflow: process.env.AX_PI_WORKFLOW_FILE,
    terminal: process.env.HC_TERMINAL_ID,
  };
  const [provider, model, thinking] = roleModels[role];
  process.env.AX_PI_CONTRACT = JSON.stringify({
    role,
    provider,
    model,
    thinking,
    nonce: "n",
  });
  process.env.AX_PI_WORKFLOW_FILE = join(
    f.root,
    "skills/herdr-orchestration/references/workflow.md",
  );
  if (terminal === undefined) delete process.env.HC_TERMINAL_ID;
  else process.env.HC_TERMINAL_ID = terminal;
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const execs: string[][] = [];
  const completions: unknown[] = [];
  let release: (() => void) | undefined;
  try {
    enforcement({
      on: (name, handler) =>
        handlers.set(name, handler as (...args: unknown[]) => unknown),
      getThinkingLevel: () => thinking,
      getAllTools: () => [{ name: "mcp" }],
      setActiveTools: () => {},
      sendUserMessage: () => {},
      registerCommand: () => {},
      exec: async (command, args) => {
        execs.push([command, ...args]);
        return command === "hc"
          ? {
              code: 0,
              stdout: JSON.stringify({
                parent: null,
                labels: { "herdr.space": "s1" },
              }),
              stderr: "",
            }
          : { code: 0, stdout: "", stderr: "" };
      },
    });
  } finally {
    for (const [name, value] of [
      ["AX_PI_CONTRACT", saved.contract],
      ["AX_PI_WORKFLOW_FILE", saved.workflow],
      ["HC_TERMINAL_ID", saved.terminal],
    ] as const)
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    rmSync(f.root, { recursive: true, force: true });
  }
  const ctx = {
    cwd: process.cwd(),
    model: { provider, id: model },
    modelRegistry: {
      complete: (...args: unknown[]) => {
        completions.push(args);
        return new Promise((resolve) => {
          release = () =>
            resolve({
              content: [{ type: "text", text: "Sidebar Esc fix" }],
              stopReason: "stop",
            });
        });
      },
    },
  };
  return {
    handlers,
    execs,
    completions,
    ctx,
    release: () => release?.(),
    // Each session_start builds a fresh namer; only the namer is under test here.
    start: () => {
      const saved = process.env.HC_TERMINAL_ID;
      // Without the terminal variable, session_start starts no wake listener in the real state folder.
      delete process.env.HC_TERMINAL_ID;
      try {
        handlers.get("session_start")?.({}, ctx);
      } catch (error) {
        // The launcher's readiness pipe on fd 3 is absent under the test runner; the namer starts first.
        assert.equal((error as NodeJS.ErrnoException).syscall, "write");
      } finally {
        if (saved === undefined) delete process.env.HC_TERMINAL_ID;
        else process.env.HC_TERMINAL_ID = saved;
      }
    },
  };
}

const ticks = async (count = 20) => {
  for (let i = 0; i < count; i++)
    await new Promise((resolve) => setImmediate(resolve));
};

test("the orchestrator adapter names its space from settled turns without waiting for the model", async () => {
  const a = loadNamingAdapter("orchestrator", "t1");
  a.start();
  assert.deepEqual(
    a.handlers.get("input")?.(
      { text: "Fix the sidebar so Esc closes it" },
      a.ctx,
    ),
    { action: "continue" },
  );
  assert.equal(a.handlers.has("agent_end"), false);
  // The settled handler returns at once; the attempt runs after it.
  assert.equal(
    a.handlers.get("agent_settled")?.({ aborted: false }, a.ctx),
    undefined,
  );
  await ticks();
  assert.equal(a.completions.length, 1);
  const [model, context, options] = a.completions[0] as [
    unknown,
    { messages: { content: string }[] },
    { maxTokens: number },
  ];
  assert.equal(model, a.ctx.model);
  assert.match(
    context.messages[0].content,
    /Fix the sidebar so Esc closes it/u,
  );
  assert.equal(options.maxTokens, 64);
  assert.ok(!a.execs.some(([command]) => command === "herdr-app"));
  a.release();
  await ticks();
  assert.deepEqual(a.execs, [
    ["hc", "get", "t1", "--json"],
    [
      "herdr-app",
      "do",
      "space.rename",
      "--id",
      "s1",
      "--name",
      "Sidebar Esc fix",
    ],
  ]);
  a.handlers.get("session_shutdown")?.({}, a.ctx);
});

test("a second session_start on one adapter gets a fresh namer whose counts and prompts do not carry over", async () => {
  const a = loadNamingAdapter("orchestrator", "t1");
  a.start();
  a.handlers.get("input")?.(
    { text: "Fix the sidebar so Esc closes it" },
    a.ctx,
  );
  a.handlers.get("agent_settled")?.({ aborted: false }, a.ctx);
  await ticks();
  a.release();
  await ticks();
  assert.equal(a.completions.length, 1);
  // Pi /new and /resume shut the session down and start it again on the same adapter.
  a.handlers.get("session_shutdown")?.({}, a.ctx);
  a.start();
  a.handlers.get("input")?.({ text: "Add retry to the uploader" }, a.ctx);
  a.handlers.get("agent_settled")?.({ aborted: false }, a.ctx);
  await ticks();
  // Prompt 2 of the old window would not be due; the fresh namer attempts at its first counted prompt.
  assert.equal(a.completions.length, 2);
  const [, context] = a.completions[1] as [
    unknown,
    { messages: { content: string }[] },
  ];
  assert.match(context.messages[0].content, /Add retry to the uploader/u);
  assert.doesNotMatch(context.messages[0].content, /Fix the sidebar/u);
  a.release();
  await ticks();
  assert.equal(
    a.execs.filter(([command]) => command === "herdr-app").length,
    2,
  );
  a.handlers.get("session_shutdown")?.({}, a.ctx);
});

test("the orchestrator adapter skips the call when the session model drifted from its fixed route", async () => {
  const a = loadNamingAdapter("orchestrator", "t1");
  a.start();
  a.handlers.get("input")?.({ text: "Fix the sidebar" }, a.ctx);
  a.handlers.get("agent_settled")?.(
    { aborted: false },
    { ...a.ctx, model: { provider: "claude-bridge", id: "claude-fable-5-2" } },
  );
  await ticks();
  assert.equal(a.completions.length, 0);
  assert.deepEqual(a.execs, [["hc", "get", "t1", "--json"]]);
});

test("no other managed role, and no orchestrator without HC_TERMINAL_ID, registers space naming", async () => {
  for (const terminal of [undefined, "", "   "]) {
    const a = loadNamingAdapter("orchestrator", terminal);
    for (const name of ["input", "agent_end", "agent_settled"])
      assert.equal(a.handlers.has(name), false, `${terminal}: ${name}`);
  }
  for (const role of Object.keys(roleModels).filter(
    (role) => role !== "orchestrator",
  )) {
    const a = loadNamingAdapter(role, "t1");
    a.handlers.get("input")?.({ text: "Fix the sidebar" }, a.ctx);
    a.handlers.get("agent_settled")?.({ aborted: false }, a.ctx);
    await ticks();
    assert.deepEqual(a.completions, [], role);
    assert.ok(
      !a.execs.some(([command]) => command === "herdr-app"),
      `${role} must not rename the space`,
    );
  }
});
