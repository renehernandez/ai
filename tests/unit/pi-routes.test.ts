import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import {
  managedArrayMatches,
  resolveJsonPaths,
  updateJsonDocument,
} from "../../scripts/ax/json-config.ts";
import {
  parseRoute,
  providerPackage,
  resolvePiFamily,
} from "../../scripts/ax/pi-families.ts";
import {
  packagesForRoutes,
  resolvePiRoutes,
} from "../../scripts/ax/pi-routes.ts";

const config = JSON.parse(readFileSync("ax.config.json", "utf8"));
const personal = config.profiles.personal.configs;
const routes = resolvePiRoutes("personal");
const routeSpecs = (table: ReturnType<typeof resolvePiRoutes>) =>
  Object.values(table)
    .flatMap(Object.values)
    .flatMap(Object.values)
    .map(({ route }) => route);
const routeAliases = (table: ReturnType<typeof resolvePiRoutes>) =>
  Object.fromEntries(
    Object.entries(table).map(([mode, roles]) => [
      mode,
      Object.fromEntries(
        Object.entries(roles).map(([role, slots]) => [
          role,
          Object.fromEntries(
            Object.entries(slots).map(([slot, { alias }]) => [slot, alias]),
          ),
        ]),
      ),
    ]),
  );

test("work Claude roles use the gateway without the bridge", () => {
  const work = resolvePiRoutes("work");
  assert.deepEqual(packagesForRoutes(work), []);
  assert.equal(
    work.standard.coordinator.default.route,
    "fs-gateway/global.anthropic.claude-opus-5-5:medium",
  );
  assert.deepEqual(
    routeSpecs(work),
    routeSpecs(routes).map((spec) =>
      spec.replace("claude-bridge/", "fs-gateway/global.anthropic."),
    ),
  );
});

test("every profile has the same mode, role, and slot assignments", () => {
  const tables = readdirSync("hooks/pi/routes")
    .filter((file) => file !== "roles.json")
    .sort();
  assert.deepEqual(
    tables,
    Object.keys(config.profiles)
      .sort()
      .map((name) => `${name}.json`),
  );
  for (const table of tables)
    assert.deepEqual(
      routeAliases(resolvePiRoutes(table.replace(/\.json$/, ""))),
      routeAliases(routes),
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
      theme: "workstation-theme",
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
    assert.equal(merged.theme, "workstation-theme");
    assert.deepEqual(JSON.parse(updateJsonDocument({}, leaves)).extensions, [
      shellGuard,
    ]);
  }
});

test("delivery roles resolve only the requested families and effort", () => {
  assert.deepEqual(routeAliases(routes), {
    standard: {
      coordinator: { default: "opus:medium", alternate: "astra:medium" },
      implementer: { default: "sol:high", requested: "astra:high" },
      "plan-review": { anthropic: "astra:medium", openai: "opus:medium" },
      "code-review": { correctness: "opus:medium", quality: "terra:high" },
      "security-review": { default: "sonnet:high" },
    },
    fast: {
      coordinator: { default: "sonnet:high" },
      implementer: { default: "sol:high" },
      "code-review": { correctness: "opus:medium" },
      "security-review": { default: "sonnet:high" },
    },
    toil: {
      coordinator: { default: "sonnet:high" },
      implementer: { default: "sol:high" },
      "code-review": { diff: "sonnet:high" },
    },
    shared: {
      reviewer: { requested: "sol:medium" },
      "second-opinion": { default: "fable:medium" },
    },
  });
  for (const profile of ["work", "personal"]) {
    assert.deepEqual(resolvePiFamily(profile, "astra:high"), {
      provider: "openai-codex",
      model: "gpt-6.3-astra",
      thinking: "high",
    });
  }
  assert.equal(
    routes.shared["second-opinion"].default.route,
    "claude-bridge/claude-fable-5-2:medium",
  );
});

test("Opus is the default and Claude bridge settings disable Extra Usage", () => {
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
      .flatMap((profile) => routeSpecs(resolvePiRoutes(profile)))
      .map(parseRoute)
      .filter((route) => route.provider === "openai-codex")
      .map((route) => route.model),
  ),
].sort();

test("AX adds GPT-6.3 Astra and only overrides the built-in GPT route models' context windows", () => {
  const piModels = config.runtime.configs.piModels;
  const [terra, sol, astra] = gptRouteModels;
  assert.deepEqual(gptRouteModels, [
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6.3-astra",
  ]);
  const leaves = resolveJsonPaths("piModels", piModels, "/home/me");
  assert.equal(piModels.target, "~/.pi/agent/models.json");
  assert.deepEqual(
    leaves.map(({ path }) => path),
    [
      ["providers", "openai-codex", "modelOverrides", terra, "contextWindow"],
      ["providers", "openai-codex", "modelOverrides", sol, "contextWindow"],
      ["providers", "openai-codex", "models"],
    ],
  );
  const modelLeaf = leaves[2];
  assert.equal(modelLeaf.merge, "append-unique");
  assert.equal(modelLeaf.key, "id");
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
        models: [
          { id: "local-model", name: "Keep me" },
          { id: astra, contextWindow: 272000 },
          { id: astra },
        ],
      },
    },
  };
  assert.equal(
    managedArrayMatches(seed.providers["openai-codex"].models, modelLeaf),
    false,
  );
  const merged = JSON.parse(updateJsonDocument(seed, leaves));
  const codex = merged.providers["openai-codex"];
  assert.deepEqual(Object.keys(codex).sort(), ["modelOverrides", "models"]);
  assert.deepEqual(
    codex.models.map(({ id }) => id),
    ["local-model", astra],
  );
  assert.deepEqual(codex.models[0], seed.providers["openai-codex"].models[0]);
  const model = codex.models[1];
  assert.equal(model.api, "openai-codex-responses");
  assert.equal(model.contextWindow, 840000);
  assert.equal(model.maxTokens, 128000);
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.input, ["text", "image"]);
  assert.equal(managedArrayMatches(codex.models, modelLeaf), true);
  assert.deepEqual(JSON.parse(updateJsonDocument(merged, leaves)), merged);

  const overrides = codex.modelOverrides;
  for (const id of [terra, sol]) {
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
