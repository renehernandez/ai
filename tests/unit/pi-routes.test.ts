import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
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
import {
  packagesForRoutes,
  resolvePiRoutes,
} from "../../scripts/ax/pi-routes.ts";

const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
const personal = config.profiles.personal.configs;
const routes = resolvePiRoutes("personal");

test("work Claude roles use the gateway without the bridge and keep AWS tool settings", () => {
  const work = resolvePiRoutes("work");
  assert.deepEqual(packagesForRoutes(work), []);
  assert.equal(
    work.coordinator.routes[0],
    "fs-gateway/global.anthropic.claude-opus-5-5:medium",
  );
  for (const [role, entry] of Object.entries(routes)) {
    assert.deepEqual(
      work[role].routes,
      entry.routes.map((spec) =>
        spec.replace("claude-bridge/", "fs-gateway/global.anthropic."),
      ),
    );
  }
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

const shellGuard = "~/.agents/hooks/pi/enforcement.ts";
const retiredSide = "~/.agents/hooks/pi/side.ts";

test("both profiles replace the retired Pi side entry and preserve unrelated extensions", () => {
  for (const profile of ["personal", "work"]) {
    const leaves = resolveJsonPaths(
      "pi",
      config.profiles[profile].configs.pi,
      "/home/me",
    );
    const existing = {
      extensions: ["-builtin:mcp", retiredSide, "~/my/own.ts", retiredSide],
      packages: ["npm:my-tools@1.0.0", "npm:pi-mcp-adapter@6.0.0"],
      defaultProvider: "workstation-provider",
    };
    const merged = JSON.parse(updateJsonDocument(existing, leaves));
    assert.deepEqual(merged.extensions, [
      "-builtin:mcp",
      "~/my/own.ts",
      shellGuard,
    ]);
    assert.ok(merged.packages.includes("npm:my-tools@1.0.0"));
    assert.ok(merged.packages.includes("npm:pi-mcp-adapter@7.0.0"));
    assert.ok(!merged.packages.includes("npm:pi-mcp-adapter@6.0.0"));
    assert.deepEqual(JSON.parse(updateJsonDocument(merged, leaves)), merged);
    if (profile === "work")
      assert.equal(merged.defaultProvider, "workstation-provider");
    assert.deepEqual(JSON.parse(updateJsonDocument({}, leaves)).extensions, [
      shellGuard,
    ]);
  }
});

test("delivery roles resolve only the requested families and effort", () => {
  const roles: Record<string, { label: string; routes: string[] }> = JSON.parse(
    readFileSync("hooks/pi/routes/roles.json", "utf8"),
  );
  assert.deepEqual(
    Object.fromEntries(
      Object.entries(roles).map(([role, entry]) => [role, entry.routes]),
    ),
    {
      coordinator: ["opus:medium", "fable:medium"],
      implementer: ["sol:high"],
      worker: ["sol:high"],
      reviewer: ["sol:medium", "opus:medium", "terra:high", "astra:medium"],
    },
  );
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
  assert.ok(pi.packages.includes("npm:pi-claude-bridge@0.13.0"));
  assert.deepEqual(packagesForRoutes(routes), ["npm:pi-claude-bridge@0.13.0"]);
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
  const env = launchEnvironment("claude-bridge", {
    ANTHROPIC_API_KEY: "secret",
    ANTHROPIC_BASE_URL: "https://gateway.example",
    CLAUDE_CODE_USE_BEDROCK: "1",
    SAFE: "kept",
  });
  assert.equal(env.SAFE, "kept");
  assert.equal(env.ANTHROPIC_API_KEY, undefined);
  assert.equal(env.ANTHROPIC_BASE_URL, undefined);
  assert.equal(env.CLAUDE_CODE_USE_BEDROCK, undefined);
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
