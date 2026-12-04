import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { launchArguments, packagesForRoutes } from "../../hooks/pi/launch.ts";
import {
  launchEnvironment,
  parseRoute,
  providerPackage,
} from "../../hooks/pi/provider-route.ts";
import {
  resolveJsonPaths,
  updateJsonDocument,
} from "../../scripts/ax/json-config.ts";
import { resolvePiFamily } from "../../scripts/ax/pi-families.ts";
import { resolvePiRoutes } from "../../scripts/ax/pi-routes.ts";

const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
const personal = config.profiles.personal.configs;
const routes = resolvePiRoutes("personal");

test("work Claude roles use the gateway without the bridge and keep AWS tool settings", () => {
  const work = resolvePiRoutes("work");
  assert.deepEqual(packagesForRoutes(work), [
    "npm:pi-mcp-adapter@7.0.0",
    "npm:pi-web-search@1.7.0",
    "npm:pi-copy-message@4.0.16",
  ]);
  for (const [role, entry] of Object.entries(routes)) {
    const spec = entry.routes[0];
    if (!spec.startsWith("claude-bridge/")) {
      assert.deepEqual(work[role], entry);
      continue;
    }
    const expected = spec.replace(
      "claude-bridge/",
      "fs-gateway/global.anthropic.",
    );
    assert.deepEqual(work[role].routes, [expected]);
  }
  const launch = launchArguments(["orchestrator"], work);
  assert.equal(launch.contract.model, "global.anthropic.claude-sonnet-5-5");
  assert.ok(!launch.args.some((arg) => arg.includes("pi-claude-bridge")));
  assert.deepEqual(
    launchEnvironment("fs-gateway", {
      AWS_PROFILE: "work",
      AWS_REGION: "us-east-1",
    }),
    { AWS_PROFILE: "work", AWS_REGION: "us-east-1" },
  );
});

test("every profile has a route table with the same roles and labels", () => {
  const tables = readdirSync("hooks/pi/routes")
    .filter((file) => file !== "roles.json")
    .sort();
  assert.deepEqual(
    tables,
    Object.keys(config.profiles)
      .sort()
      .map((name) => `${name}.json`),
  );
  const roles = (table: ReturnType<typeof resolvePiRoutes>) =>
    Object.entries(table).map(([role, entry]) => [role, entry.label]);
  for (const table of tables)
    assert.deepEqual(
      roles(resolvePiRoutes(table.replace(/\.json$/, ""))),
      roles(routes),
      table,
    );
});

const sideExtension = {
  path: ["extensions"],
  value: "~/.agents/hooks/pi/side.ts",
  merge: "append-unique",
};

test("only the personal profile manages Pi provider settings; work manages only the /side extension, hidden thinking, and header-only startup", () => {
  assert.equal(config.runtime.configs.pi, undefined);
  assert.equal(config.runtime.configs.piClaudeBridge, undefined);
  assert.deepEqual(Object.keys(personal).sort(), ["pi", "piClaudeBridge"]);
  // The person chose to have AX manage the plain-Pi `/side` entry on work too.
  const work = config.profiles.work.configs;
  assert.deepEqual(Object.keys(work), ["pi"]);
  assert.deepEqual(work.pi, {
    target: "~/.pi/agent/settings.json",
    managedPaths: [
      sideExtension,
      { path: ["hideThinkingBlock"], value: true },
      { path: ["quietStartup"], value: "header" },
    ],
  });
  assert.deepEqual(
    personal.pi.managedPaths.filter(
      (entry: { path: string[] }) => entry.path.join(".") === "extensions",
    ),
    [sideExtension],
  );
});

test("both profiles append the /side extension to Pi settings without removing other entries", () => {
  for (const profile of ["personal", "work"]) {
    const leaves = resolveJsonPaths(
      "pi",
      config.profiles[profile].configs.pi,
      "/home/me",
    );
    const existing = {
      extensions: ["-builtin:mcp", "~/my/own.ts"],
      defaultProvider: "workstation-provider",
    };
    const merged = JSON.parse(updateJsonDocument(existing, leaves));
    assert.deepEqual(
      merged.extensions,
      ["-builtin:mcp", "~/my/own.ts", "~/.agents/hooks/pi/side.ts"],
      profile,
    );
    // A repeated sync appends nothing.
    assert.deepEqual(
      JSON.parse(updateJsonDocument(merged, leaves)).extensions,
      merged.extensions,
      profile,
    );
    if (profile === "work")
      assert.equal(merged.defaultProvider, "workstation-provider");
    assert.deepEqual(
      JSON.parse(updateJsonDocument({}, leaves)).extensions,
      ["~/.agents/hooks/pi/side.ts"],
      profile,
    );
  }
});

test("roles.json assigns each role one family route and labels name that family", () => {
  const roles: Record<string, { label: string; routes: string[] }> = JSON.parse(
    readFileSync("hooks/pi/routes/roles.json", "utf8"),
  );
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(roles).map(([role, entry]) => [role, entry.routes]),
    ),
    {
      orchestrator: ["sonnet:medium"],
      implementer: ["sol:medium"],
      "author-default": ["sol:medium"],
      "author-deep": ["fable:medium"],
      "review-correctness": ["opus:medium"],
      "review-quality": ["terra:high"],
      "review-architecture": ["sol:medium"],
      "review-simplification": ["terra:high"],
      "review-contract": ["sonnet:high"],
      "consult-primary": ["astra:medium"],
      "consult-secondary": ["fable:medium"],
      side: ["sol:medium"],
    },
  );
  for (const [role, entry] of Object.entries(roles)) {
    if (role === "orchestrator") continue;
    const family = entry.routes[0].split(":")[0];
    assert.equal(
      entry.label.split(" · ")[0],
      family[0].toUpperCase() + family.slice(1),
      role,
    );
  }
});

test("the shipped web search config names a fixed provider and model", () => {
  const search = JSON.parse(readFileSync("hooks/pi/web-search.json", "utf8"));
  assert.deepEqual(search, {
    provider: "openai-codex",
    model: "gpt-6.1-terra",
  });
});

test("Opus is the subscription-backed default and Claude bridge settings disable paid fallbacks", () => {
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
  // The orchestrator takes a route spec rather than a tuple, so pick a worker role.
  const bridgeEntry = Object.entries(routes).find(
    ([role, route]) =>
      role !== "orchestrator" && route.routes[0].startsWith("claude-bridge/"),
  );
  assert.ok(bridgeEntry);
  const [bridgeRole, bridgeRoute] = bridgeEntry;
  const bridgeSpec = parseRoute(bridgeRoute.routes[0]);
  const launch = launchArguments(
    [bridgeRole, bridgeSpec.provider, bridgeSpec.model, bridgeSpec.thinking],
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

test("primary and secondary consult planners have purpose names and one fixed route", () => {
  assert.equal(routes["planner-astra"], undefined);
  assert.equal(routes["planner-fable"], undefined);
  for (const table of ["personal", "work"]) {
    const profile = resolvePiRoutes(table);
    for (const role of ["consult-primary", "consult-secondary"]) {
      assert.equal(profile[role]?.routes.length, 1, `${table}/${role}`);
      parseRoute(profile[role].routes[0]);
    }
  }
});

test("the Orchestrator follows the route table and worker roles keep one fixed model", () => {
  const [first, ...workers] = Object.entries(routes);
  assert.equal(first[0], "orchestrator");
  assert.equal(first[1].label, "Orchestrator");
  assert.ok(first[1].routes.length > 0);
  const orchestrator = ["orchestrator", ...first[1].routes];
  const template = launchArguments(orchestrator, routes);
  assert.equal(
    `${template.contract.provider}/${template.contract.model}:${template.contract.thinking}`,
    first[1].routes[0],
  );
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
  assert.equal(workers.length, 11);
  for (const spec of Object.values(routes).flatMap((route) => route.routes)) {
    assert.match(spec, /^(?:claude-bridge|openai-codex)\//u);
  }
  for (const [, route] of workers) {
    assert.equal(route.routes.length, 1);
    assert.match(route.routes[0], /^[^/]+\/.+:(?:medium|high)$/u);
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

const gptRouteModels = [
  ...new Set(
    ["personal", "work"]
      .flatMap((table) => Object.values(resolvePiRoutes(table)))
      .flatMap((route) => route.routes.map(parseRoute))
      .filter((route) => route.provider === "openai-codex")
      .map((route) => route.model),
  ),
].sort();

test("AX sets only the GPT route models' context window in Pi models and manages no credentials", () => {
  const piModels = config.runtime.configs.piModels;
  assert.deepEqual(piModels, {
    target: "~/.pi/agent/models.json",
    managedPaths: gptRouteModels.map((id) => ({
      path: [
        "providers",
        "openai-codex",
        "modelOverrides",
        id,
        "contextWindow",
      ],
      value: 840000,
    })),
  });
  const profiles = Object.values(config.profiles).map(
    (profile) => profile.configs ?? {},
  );
  for (const configs of profiles) assert.equal(configs.piModels, undefined);
  for (const tool of [config.runtime.configs, ...profiles].flatMap((configs) =>
    Object.values(configs),
  )) {
    assert.notEqual(tool.target, "~/.pi/agent/auth.json");
  }

  const seed = {
    workstation: { keep: true },
    providers: {
      "fs-gateway": {
        baseUrl: "https://gateway.example",
        models: [
          { id: "global.anthropic.claude-opus-5-5", contextWindow: 1000000 },
        ],
      },
      "openai-codex": {
        modelOverrides: {
          "gpt-5-mini": { contextWindow: 200000 },
          "gpt-6.2-sol": { reasoning: true },
        },
      },
    },
  };
  const merged = JSON.parse(
    updateJsonDocument(
      structuredClone(seed),
      resolveJsonPaths("piModels", piModels, "/home/me"),
    ),
  );
  const overrides = merged.providers["openai-codex"].modelOverrides;
  for (const id of gptRouteModels) {
    assert.equal(overrides[id].contextWindow, 840000, id);
    assert.equal(overrides[id].maxTokens, undefined, id);
  }
  assert.equal(overrides["gpt-6.2-sol"].reasoning, true);
  assert.deepEqual(
    overrides["gpt-5-mini"],
    seed.providers["openai-codex"].modelOverrides["gpt-5-mini"],
  );
  assert.deepEqual(
    merged.providers["fs-gateway"],
    seed.providers["fs-gateway"],
  );
  assert.deepEqual(merged.workstation, seed.workstation);
});

test("a model family resolves through the same profile tables and provider packages the Pi roles use", () => {
  assert.deepEqual(resolvePiFamily("work", "sonnet:off"), {
    provider: "fs-gateway",
    model: "global.anthropic.claude-sonnet-5-5",
    thinking: "off",
  });
  assert.deepEqual(resolvePiFamily("personal", "sonnet:off"), {
    provider: "claude-bridge",
    model: "claude-sonnet-5-5",
    thinking: "off",
  });
  assert.throws(
    () => resolvePiFamily("work", "nofamily:off"),
    /Invalid Pi model mapping: work\/nofamily/u,
  );
  for (const malformed of ["Sonnet:off", "sonnet"])
    assert.throws(
      () => resolvePiFamily("work", malformed),
      /Invalid Pi family assignment/u,
    );
  assert.equal(providerPackage("claude-bridge"), "npm:pi-claude-bridge@0.13.0");
  assert.equal(providerPackage("fs-gateway"), undefined);
});
