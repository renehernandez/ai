import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  launchArguments,
  launchEnvironment,
  readRoutes,
} from "../../hooks/pi/launch.ts";

const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
const personal = config.profiles.personal.configs;
const routes = readRoutes("hooks/pi/routes/personal.json");

test("every profile has a route table with the same roles and labels", () => {
  const tables = readdirSync("hooks/pi/routes").sort();
  assert.deepEqual(
    tables,
    Object.keys(config.profiles)
      .sort()
      .map((name) => `${name}.json`),
  );
  const roles = (table: ReturnType<typeof readRoutes>) =>
    Object.entries(table).map(([role, entry]) => [role, entry.label]);
  for (const table of tables)
    assert.deepEqual(
      roles(readRoutes(`hooks/pi/routes/${table}`)),
      roles(routes),
      table,
    );
});

test("only the personal profile manages Pi settings; work leaves them to the workstation", () => {
  assert.equal(config.runtime.configs.pi, undefined);
  assert.equal(config.runtime.configs.piClaudeBridge, undefined);
  assert.deepEqual(Object.keys(personal).sort(), ["pi", "piClaudeBridge"]);
  assert.equal(config.profiles.work.configs, undefined);
});

test("Opus is the subscription-backed default and five focused reviewers span Sol, Sonnet, and Terra", () => {
  const pi = Object.fromEntries(
    personal.pi.managedPaths.map((entry) => [
      entry.path.join("."),
      entry.value,
    ]),
  );
  assert.equal(pi.defaultProvider, "claude-bridge");
  assert.equal(pi.defaultModel, "claude-opus-5-5");
  assert.equal(pi.defaultThinkingLevel, "medium");
  assert.equal(pi.packages, "npm:pi-claude-bridge@0.13.0");
  const bridge = personal.piClaudeBridge.managedPaths;
  assert.equal(
    bridge.find((entry) => entry.path.join(".") === "askClaude.enabled")?.value,
    false,
  );
  assert.equal(
    bridge.find(
      (entry) => entry.path.join(".") === "provider.longContextExtraUsage",
    )?.value,
    false,
  );
  assert.deepEqual(
    bridge.find((entry) => entry.path.join(".") === "provider.forceTwoHundredK")
      ?.value,
    [],
  );
  assert.equal(
    bridge.find((entry) => entry.path.join(".") === "provider.plan")?.value,
    "max",
  );
  assert.deepEqual(
    Object.entries(routes)
      .filter(([role]) => role.startsWith("review-"))
      .map(([role, route]) => [role, route.label, route.routes]),
    [
      [
        "review-correctness",
        "Sol · Correctness Review",
        ["openai-codex/gpt-6.1-sol:medium"],
      ],
      [
        "review-quality",
        "Sonnet · Risk & Quality Review",
        ["claude-bridge/claude-sonnet-5-5:medium"],
      ],
      [
        "review-architecture",
        "Sol · Architecture Review",
        ["openai-codex/gpt-6.1-sol:medium"],
      ],
      [
        "review-simplification",
        "Terra · Simplification Review",
        ["openai-codex/gpt-6.1-terra:medium"],
      ],
      [
        "review-contract",
        "Sonnet · Contract Review",
        ["claude-bridge/claude-sonnet-5-5:medium"],
      ],
    ],
  );

  const launch = launchArguments(
    ["implementer", "claude-bridge", "claude-opus-5-5", "medium"],
    routes,
  );
  assert.ok(launch.args.includes("npm:pi-claude-bridge@0.13.0"));
  assert.ok(launch.args.includes("--no-extensions"));
  const env = launchEnvironment("claude-bridge", {
    ANTHROPIC_API_KEY: "secret",
    ANTHROPIC_BASE_URL: "https://gateway.example",
    CLAUDE_CODE_USE_BEDROCK: "1",
    PASEO_HOME: "/stale/paseo",
    PI_SESSION_FILE: "/stale/session.jsonl",
    SAFE: "kept",
  });
  assert.equal(env.SAFE, "kept");
  assert.equal(env.PASEO_HOME, undefined);
  assert.equal(env.PI_SESSION_FILE, undefined);
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, undefined);
});

test("plan authors have purpose names: Opus writes by default and Fable is the deep author", () => {
  for (const table of ["personal", "work"]) {
    const profile = readRoutes(`hooks/pi/routes/${table}.json`);
    assert.deepEqual(profile["author-default"], {
      label: "Opus · Default Author",
      routes: ["claude-bridge/claude-opus-5-5:medium"],
    });
    assert.deepEqual(profile["author-deep"], {
      label: "Fable · Deep Author",
      routes: ["claude-bridge/claude-fable-5-2:medium"],
    });
  }
});

test("primary and secondary consult planners have purpose names and fixed medium routes", () => {
  assert.equal(routes["planner-astra"], undefined);
  assert.equal(routes["planner-fable"], undefined);
  assert.deepEqual(routes["consult-primary"], {
    label: "Astra · Primary Consult",
    routes: ["openai-codex/gpt-6-astra:medium"],
  });
  assert.deepEqual(routes["consult-secondary"], {
    label: "Fable · Secondary Consult",
    routes: ["claude-bridge/claude-fable-5-2:medium"],
  });
});

test("the Orchestrator is always Opus and worker roles keep one fixed model", () => {
  const [first, ...workers] = Object.entries(routes);
  assert.deepEqual(first, [
    "orchestrator",
    {
      label: "Orchestrator",
      routes: ["claude-bridge/claude-opus-5-5:medium"],
    },
  ]);
  const orchestrator = ["orchestrator", ...first[1].routes];
  const template = launchArguments(orchestrator, routes);
  assert.equal(template.contract.model, "claude-opus-5-5");
  // Herdr spaces launch a bare `orchestrator`; it matches the template apart from the nonce.
  const space = launchArguments(["orchestrator"], routes);
  assert.deepEqual(space.args, template.args);
  assert.deepEqual(
    { ...space.contract, nonce: "" },
    { ...template.contract, nonce: "" },
  );
  assert.throws(
    () => launchArguments([...orchestrator, "--model=gpt-6-astra"], routes),
    /Model override rejected/,
  );
  assert.equal(workers.length, 10);
  for (const spec of Object.values(routes).flatMap((route) => route.routes)) {
    assert.match(spec, /^(?:claude-bridge|openai-codex)\//u);
  }
  for (const [, route] of workers) {
    assert.equal(route.routes.length, 1);
    assert.match(route.routes[0], /^[^/]+\/.+:medium$/u);
  }
  assert.ok(config.runtime.skillSymlinkTargets.includes("~/.pi/agent/skills"));
  assert.equal(config.runtime.instructionSymlinkTargets.pi, "~/.pi/agent");
});

test("AX manages no Paseo config target or relay identity", () => {
  assert.equal(config.runtime.configs.paseo, undefined);
  assert.ok(
    Object.values(config.runtime.configs).every(
      (tool) => !tool.target.includes(".paseo"),
    ),
  );
});

test("AX declares no Pi model overrides and manages no credentials", () => {
  const declared = [
    config.runtime.configs,
    ...Object.values(config.profiles).map((profile) => profile.configs ?? {}),
  ];
  for (const configs of declared) assert.equal(configs.piModels, undefined);
  for (const tool of declared.flatMap((configs) => Object.values(configs))) {
    assert.notEqual(tool.target, "~/.pi/agent/auth.json");
  }
});
