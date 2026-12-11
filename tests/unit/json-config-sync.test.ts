// charter-contracts: pi-config
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import {
  applyPreparedManagedConfigs,
  inspectManagedConfigs,
  prepareManagedConfigs,
  syncManagedConfigs,
} from "../../scripts/ax/config-sync.ts";
import { resolveJsonPaths } from "../../scripts/ax/json-config.ts";
import * as piRoutes from "../../scripts/ax/pi-routes.ts";
import { selectedProfilePayload } from "../../scripts/ax/profile-state.ts";
import * as runtimeSync from "../../scripts/ax/runtime-sync.ts";

function fixture(t: TestContext): ReturnType<typeof options> {
  const root = mkdtempSync(join(tmpdir(), "ax-json-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return options(root);
}

function options(root: string) {
  return {
    sourceRoot: join(root, "source"),
    runtimeRoot: join(root, "runtime"),
    home: join(root, "home"),
    liveHome: join(root, "live"),
    sourceVerified: false,
    miseValidator: () => ({ status: 0 }),
    config: {
      version: 1 as const,
      runtime: {
        canonicalSkillsDir: "~/.agents/skills",
        skillSymlinkTargets: [],
        configs: {
          mise: {
            target: "~/.config/mise/config.toml",
            managed: {
              tools: { "npm:@earendil-works/pi-coding-agent": "1.5.0" },
            },
          },
          pi: {
            target: "~/.pi/agent/settings.json",
            managedPaths: [
              { path: ["defaultProvider"], value: "openai-codex" },
              {
                path: ["packages"],
                value: "npm:pi-claude-bridge@0.8.0",
                merge: "append-unique" as const,
              },
              {
                path: ["extensions"],
                value: ["~/.agents/hooks/pi/index.ts"],
                expandHome: true,
              },
            ],
          },
          piClaudeBridge: {
            target: "~/.pi/agent/claude-bridge.json",
            managedPaths: [{ path: ["askClaude", "enabled"], value: false }],
          },
          piModels: {
            target: "~/.pi/agent/models.json",
            managedPaths: [
              {
                path: [
                  "providers",
                  "cloudflare-ai-gateway",
                  "modelOverrides",
                  "workers-ai/@cf/zai-org/glm-5.3",
                  "maxTokens",
                ],
                value: 16384,
              },
              {
                path: ["providers", "pi-ax"],
                value: {
                  extends: "pi",
                  command: ["pi", "--extension", "~/.agents/hooks/pi/index.ts"],
                  env: { DESCRIPTION: "literal ~/ text" },
                },
                expandHome: true,
              },
              {
                path: ["profiles"],
                value: [
                  { id: "implementer", model: "openai-codex/gpt-6.1-sol" },
                ],
              },
            ],
          },
        },
      },
      profiles: { personal: { include: [], paths: [] } },
      blocks: {},
    },
  };
}

function write(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(value));
}

test("GREEN pi-config: JSON sync preserves unowned configuration and credentials", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-json-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = options(root);
  const models = join(input.home, ".pi/agent/models.json");
  const auth = join(input.home, ".pi/agent/auth.json");
  const piSettings = join(input.home, ".pi/agent/settings.json");
  write(piSettings, {
    packages: ["npm:unowned-extension@1.0.0", "npm:pi-claude-bridge@0.7.0"],
  });
  chmodSync(piSettings, 0o600);
  write(models, {
    providers: {
      "pi-ax": { obsolete: true },
      custom: { command: ["custom"] },
    },
    daemon: { port: 1234 },
    theme: "dark",
  });
  write(auth, { sentinel: "untouched" });
  const result = syncManagedConfigs(input);
  assert.equal(result.status, "synchronized");
  const observed = JSON.parse(readFileSync(models, "utf-8"));
  assert.equal(observed.providers["pi-ax"].obsolete, undefined);
  assert.deepEqual(observed.providers.custom, { command: ["custom"] });
  assert.equal(observed.daemon.port, 1234);
  assert.equal(observed.theme, "dark");
  assert.equal(
    observed.providers["pi-ax"].command[2],
    join(input.home, ".agents/hooks/pi/index.ts"),
  );
  assert.equal(observed.providers["pi-ax"].env.DESCRIPTION, "literal ~/ text");
  assert.equal(readFileSync(auth, "utf-8"), '{"sentinel":"untouched"}');
  assert.equal(
    observed.providers["cloudflare-ai-gateway"].modelOverrides[
      "workers-ai/@cf/zai-org/glm-5.3"
    ].maxTokens,
    16384,
  );
  const pi = JSON.parse(
    readFileSync(join(input.home, ".pi/agent/settings.json"), "utf-8"),
  );
  assert.deepEqual(pi.packages, [
    "npm:unowned-extension@1.0.0",
    "npm:pi-claude-bridge@0.8.0",
  ]);
  assert.equal(
    JSON.parse(
      readFileSync(join(input.home, ".pi/agent/claude-bridge.json"), "utf-8"),
    ).askClaude.enabled,
    false,
  );
  assert.equal(
    lstatSync(join(input.home, ".pi/agent/settings.json")).mode & 0o777,
    0o600,
  );
  assert.equal(
    readFileSync(join(input.home, ".config/mise/config.toml"), "utf-8"),
    '[tools]\n"npm:@earendil-works/pi-coding-agent" = "1.5.0"\n',
  );
  assert.equal(inspectManagedConfigs(input).ok, true);
  assert.deepEqual(syncManagedConfigs(input).changedPaths, []);
});

test("append-unique replaces by an explicit key and otherwise matches objects exactly", (t) => {
  const input = fixture(t);
  const config = input.config.runtime.configs.piModels;
  const models = join(input.home, ".pi/agent/models.json");
  const previous = { id: "managed", contextWindow: 272000 };
  const desired = { id: "managed", contextWindow: 840000 };
  const unowned = { id: "local", contextWindow: 200000 };
  const entry = { merge: "append-unique", value: desired };
  Object.assign(config, {
    managedPaths: [
      { ...entry, path: ["keyed"], key: "id" },
      { ...entry, path: ["unkeyed"] },
    ],
  });
  write(models, { keyed: [previous, unowned], unkeyed: [previous, unowned] });
  assert.equal(inspectManagedConfigs(input).ok, false);
  syncManagedConfigs(input);
  assert.deepEqual(JSON.parse(readFileSync(models, "utf8")), {
    keyed: [unowned, desired],
    unkeyed: [previous, unowned, desired],
  });
  assert.equal(inspectManagedConfigs(input).ok, true);
  assert.deepEqual(syncManagedConfigs(input).changedPaths, []);
});

test("JSON array keys must be non-empty strings and require append-unique", () => {
  for (const invalid of [
    '{"key":"id"}',
    '{"merge":"append-unique","key":"  "}',
    '{"merge":"append-unique","key":1}',
  ]) {
    assert.throws(
      () =>
        resolveJsonPaths(
          "piModels",
          {
            target: "~/.pi/agent/models.json",
            managedPaths: [
              { path: ["models"], value: [], ...JSON.parse(invalid) },
            ],
          },
          "/home/me",
        ),
      /managed_config_paths_invalid: piModels/,
    );
  }
});

test("RED pi-config: invalid JSON leaves every target unchanged", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ax-json-config-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const input = options(root);
  const pi = join(input.home, ".pi/agent/settings.json");
  const models = join(input.home, ".pi/agent/models.json");
  const mise = join(input.home, ".config/mise/config.toml");
  write(pi, { defaultProvider: "old" });
  write(models, {});
  writeFileSync(models, "invalid json");
  mkdirSync(join(mise, ".."), { recursive: true });
  writeFileSync(mise, '[tools]\nruby = "3.4.1"\n');
  assert.throws(() => syncManagedConfigs(input), /json_invalid/);
  assert.equal(readFileSync(pi, "utf-8"), '{"defaultProvider":"old"}');
  assert.equal(readFileSync(mise, "utf-8"), '[tools]\nruby = "3.4.1"\n');
});

function profileOptions(t: TestContext, profile?: string) {
  const input = fixture(t);
  const { pi, piClaudeBridge, ...global } = input.config.runtime.configs;
  return {
    ...input,
    profile,
    config: {
      ...input.config,
      runtime: { ...input.config.runtime, configs: global },
      profiles: {
        personal: { include: [], paths: [], configs: { pi, piClaudeBridge } },
        work: { include: [], paths: [] },
      },
    },
  };
}

test("GREEN pi-config: Pi settings follow the selected profile and a profile without them leaves them untouched", (t) => {
  const personal = profileOptions(t, "personal");
  syncManagedConfigs(personal);
  assert.equal(
    JSON.parse(
      readFileSync(join(personal.home, ".pi/agent/settings.json"), "utf-8"),
    ).defaultProvider,
    "openai-codex",
  );

  const work = profileOptions(t, "work");
  const settings = join(work.home, ".pi/agent/settings.json");
  write(settings, { defaultProvider: "workstation" });
  syncManagedConfigs(work);
  const report = inspectManagedConfigs(work);
  assert.equal(report.ok, true);
  assert.deepEqual(Object.keys(report.tools).sort(), ["mise", "piModels"]);
  assert.equal(
    readFileSync(settings, "utf-8"),
    '{"defaultProvider":"workstation"}',
  );
  assert.equal(
    existsSync(join(work.home, ".pi/agent/claude-bridge.json")),
    false,
  );

  // Without a requested profile, the persisted selection applies; a requested one wins.
  const persisted = { ...work, profile: undefined };
  mkdirSync(persisted.runtimeRoot, { recursive: true });
  writeFileSync(
    join(persisted.runtimeRoot, "selected-profile.json"),
    selectedProfilePayload("work"),
  );
  assert.equal(inspectManagedConfigs(persisted).tools.pi, undefined);
  assert.ok(
    inspectManagedConfigs({ ...persisted, profile: "personal" }).tools.pi,
  );
});

test("RED pi-config: profile configs need a selected profile and one owner per tool", (t) => {
  const unselected = profileOptions(t);
  assert.throws(
    () => syncManagedConfigs(unselected),
    /runtime_profile_uninitialized/,
  );
  assert.deepEqual(inspectManagedConfigs(unselected).findings, [
    "runtime_profile_uninitialized: run ax sync --profile <name>. Available profiles: personal, work",
  ]);
  // effectiveProfile and runtime selection share one profile validator and its message.
  // Each moved helper has one owner: no former module re-exports it.
  assert.equal(Object.hasOwn(runtimeSync, "effectiveProfile"), false);
  assert.equal(Object.hasOwn(piRoutes, "resolvePiFamily"), false);
  const unknown = profileOptions(t, "nope");
  assert.throws(
    () => syncManagedConfigs(unknown),
    /^Error: selected_profile_unknown: 'nope'\. Available profiles: personal, work$/,
  );
  assert.equal(existsSync(join(unknown.home, ".pi")), false);
  // Inherited object names are never profiles.
  const inherited = profileOptions(t, "constructor");
  assert.throws(
    () => syncManagedConfigs(inherited),
    /^Error: selected_profile_unknown: 'constructor'\. Available profiles: personal, work$/,
  );
  assert.equal(existsSync(join(inherited.home, ".pi")), false);

  const duplicate = profileOptions(t, "personal");
  duplicate.config.runtime.configs = {
    ...duplicate.config.runtime.configs,
    pi: duplicate.config.profiles.personal.configs.pi,
  };
  assert.throws(
    () => syncManagedConfigs(duplicate),
    /managed_config_duplicate: pi is declared by runtime.configs and profiles.personal.configs/,
  );
  assert.equal(existsSync(join(duplicate.home, ".pi")), false);
});

test("Pi parent symlink escapes are rejected", (t) => {
  const input = fixture(t);
  mkdirSync(input.home, { recursive: true });
  mkdirSync(input.liveHome, { recursive: true });
  symlinkSync(input.liveHome, join(input.home, ".pi"));
  assert.throws(
    () => syncManagedConfigs(input),
    /parent_invalid|parent_escape/,
  );
});

test("create-only declarations are validated even if the file exists", (t) => {
  const input = fixture(t);
  const pi = join(input.home, ".pi/agent/settings.json");
  write(pi, { keep: true });
  Object.assign(input.config.runtime.configs.pi, {
    createOnly: true,
    managedPaths: [],
  });
  assert.throws(() => syncManagedConfigs(input), /managed_config_empty: pi/);
  assert.equal(readFileSync(pi, "utf8"), '{"keep":true}');
});

test("JSON candidate refuses concurrent changes", (t) => {
  const input = fixture(t);
  const prepared = prepareManagedConfigs(input);
  assert.throws(
    () =>
      applyPreparedManagedConfigs(prepared, {
        beforeApply: (target) => write(target, { concurrent: true }),
      }),
    /target_changed/,
  );
});

test("overlapping JSON ownership and unsafe object keys are rejected", (t) => {
  const input = fixture(t);
  input.config.runtime.configs.pi.managedPaths.push({
    path: ["extensions", "nested"],
    value: "unsafe",
  });
  assert.throws(() => syncManagedConfigs(input), /overlap/);
  input.config.runtime.configs.pi.managedPaths.pop();
  input.config.runtime.configs.pi.managedPaths.push({
    path: ["__proto__", "polluted"],
    value: "unsafe",
  });
  assert.throws(() => syncManagedConfigs(input), /key_invalid|path_invalid/);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
