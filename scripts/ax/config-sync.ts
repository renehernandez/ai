import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  HERDR_TEMPLATES_TARGET,
  readHerdrTemplates,
} from "./herdr-templates.ts";
import {
  isScalar,
  mergedArrayContains,
  parseJsonDocument,
  resolveJsonPaths,
  updateJsonDocument,
  valueAtPath,
} from "./json-config.ts";
import { effectiveProfile } from "./profile-state.ts";
import {
  type AxRuntimeConfig,
  profileInitializationFinding,
  sourceIsVerifiedForLiveMutation,
} from "./runtime-sync.ts";
import { hashPath, type ObservedHash } from "./source-snapshot.ts";
import {
  flattenManagedLeaves,
  parseToml,
  runCodexConfigValidator,
  runMiseConfigValidator,
  updateTomlDocument,
  validateTomlCandidate,
} from "./toml-config.ts";
import {
  applyTransaction,
  type TransactionOperationInput,
} from "./transaction-engine.ts";

const HERDR_APP_TARGET = "~/.config/herdr-app";
const HERDR_KEYS_TARGET = "~/.config/herdr-app/keys.json";
const HERDR_PROGRAMS_TARGET = "~/.config/herdr-app/programs.json";
// Shipped with Herdr 0.1.16; Herdr owns and upgrades these, so AX never does.
const SHIPPED_HERDR_MODS = new Set([
  "agents",
  "changes",
  "confirm",
  "files",
  "help",
  "machine-add",
  "menu",
  "new-menu",
  "pane",
  "peek",
  "picker",
  "prompt",
  "spaces",
  "tabs",
  "terminals-bar",
  "terminals-pane",
  "toast",
  "win98",
  "workspace-chrome",
  "workspace-status",
  "worktree",
]);
const SHIPPED_HERDR_LAYOUTS = new Set(["main", "terminals", "win98"]);
// Herdr writes these into every mod folder.
const HERDR_WRITTEN = new Set(["jsconfig.json", "gpui-kit.d.ts", "herdr.d.ts"]);

// A path, relative to the Herdr app home, that AX may own: a file in a
// non-shipped mod folder or a non-shipped layout. Never settings, keys,
// shared state, project data, hidden files or Herdr-written mod files.
export function herdrAppPathAllowed(file: string): boolean {
  const parts = file.split("/");
  if (
    posix.normalize(file) !== file ||
    parts.some((part) => !part || part.startsWith("."))
  )
    return false;
  if (parts[0] === "layouts")
    return (
      parts.length === 2 &&
      parts[1].endsWith(".json") &&
      !SHIPPED_HERDR_LAYOUTS.has(parts[1].slice(0, -5))
    );
  return (
    parts[0] === "mods" &&
    parts.length >= 3 &&
    !SHIPPED_HERDR_MODS.has(parts[1]) &&
    !HERDR_WRITTEN.has(parts.at(-1) ?? "")
  );
}

// Every file under herdr-app/ in source, relative to it, sorted.
export function readHerdrAppFiles(
  sourceRoot: string,
): Array<{ file: string; content: string }> {
  const root = join(sourceRoot, "herdr-app");
  const files: Array<{ file: string; content: string }> = [];
  const walk = (relativeDir: string): void => {
    for (const name of readdirSync(join(root, relativeDir)).sort()) {
      const file = relativeDir ? `${relativeDir}/${name}` : name;
      const stats = lstatSync(join(root, file));
      if (stats.isDirectory()) walk(file);
      else if (stats.isFile() && herdrAppPathAllowed(file))
        files.push({ file, content: readFileSync(join(root, file), "utf-8") });
      else throw new Error(`herdr_app_source_invalid: herdr-app/${file}`);
    }
  };
  walk("");
  if (files.length === 0) throw new Error("herdr_app_source_empty");
  return files;
}

export type ManagedConfigScalar = string | number | boolean;
export type ManagedJsonValue =
  | ManagedConfigScalar
  | null
  | ManagedJsonValue[]
  | { [key: string]: ManagedJsonValue };
export type ManagedConfigDeclaration = {
  target: string;
  managed?: Record<string, unknown>;
  managedPaths?: Array<{
    path: string[];
    value: ManagedJsonValue;
    expandHome?: boolean;
    merge?: "append-unique";
  }>;
};

export type ManagedConfigDrift = {
  path: string;
  expected: ManagedJsonValue;
  actual?: unknown;
  reason: "missing" | "different" | "stale";
};

export type ManagedConfigToolReport = {
  target: string;
  managedPaths: string[];
  drift: ManagedConfigDrift[];
  validator: "not_run" | "passed";
};

export type ManagedConfigReport = {
  ok: boolean;
  tools: Record<string, ManagedConfigToolReport>;
  findings: string[];
};

export type ManagedConfigSyncResult = {
  status: "synchronized";
  changedPaths: string[];
  tools: Record<string, ManagedConfigToolReport>;
};

export type TomlConfigValidator = (candidateHome: string) => {
  status: number | null;
  stdout?: string;
  stderr?: string;
  error?: string;
};

export type ManagedConfigOptions = {
  sourceRoot: string;
  config: AxRuntimeConfig;
  // A profile `ax sync --profile` is selecting; otherwise the persisted one applies.
  profile?: string;
  runtimeRoot?: string;
  home?: string;
  liveHome?: string;
  sourceVerified?: boolean;
  validator?: TomlConfigValidator;
  miseValidator?: TomlConfigValidator;
};

export type ManagedLeaf = {
  path: string[];
  value: ManagedJsonValue;
  merge?: "append-unique";
};

type ResolvedToolConfig = {
  name:
    | "codex"
    | "mise"
    | "pi"
    | "piModels"
    | "piClaudeBridge"
    | "herdrTemplates"
    | "herdrApp"
    | "herdrKeys"
    | "herdrPrograms";
  // Report and asset key; a generated file target adds its file name.
  key: string;
  target: string;
  home: string;
  leaves: ManagedLeaf[];
  // A generated file AX owns whole, instead of managed leaves.
  content?: string;
  // Where a whole-file target's content comes from, for drift reports.
  source?: string;
  // Sync leaves a missing target missing; status and validate report drift.
  existingOnly?: boolean;
  // An owned file that is no longer generated; sync deletes it.
  stale?: boolean;
};

type PreparedCandidate = {
  tool: ResolvedToolConfig;
  original?: string;
  originalMode?: number;
  originalHash: ObservedHash;
  // Undefined leaves the target absent.
  candidate?: string;
  report: ManagedConfigToolReport;
};

export type PreparedManagedConfigs = {
  candidates: PreparedCandidate[];
  report: ManagedConfigReport;
  runtimeRoot: string;
};

const CODEX_TARGET = "~/.codex/config.toml";
const CONFIG_TARGETS = {
  codex: CODEX_TARGET,
  mise: "~/.config/mise/config.toml",
  pi: "~/.pi/agent/settings.json",
  piModels: "~/.pi/agent/models.json",
  piClaudeBridge: "~/.pi/agent/claude-bridge.json",
  herdrTemplates: HERDR_TEMPLATES_TARGET,
  herdrApp: HERDR_APP_TARGET,
  herdrKeys: HERDR_KEYS_TARGET,
  herdrPrograms: HERDR_PROGRAMS_TARGET,
} as const;
const DIRECTORY_TARGETS: string[] = [HERDR_TEMPLATES_TARGET, HERDR_APP_TARGET];
const TEMPLATE_FILE = /^ax-[a-z0-9.-]+\.md$/;

export function inspectManagedConfigs(
  input: ManagedConfigOptions,
): ManagedConfigReport {
  const tools: Record<string, ManagedConfigToolReport> = {};
  const findings: string[] = [];
  try {
    for (const tool of resolveToolConfigs(input)) {
      const observed = readObserved(tool);
      const drift = compareTool(observed.content, tool);
      tools[tool.key] = {
        target: tool.target,
        managedPaths: managedPaths(tool),
        drift,
        validator: "not_run",
      };
      for (const entry of drift) {
        findings.push(
          `managed_config_drift: ${tool.key}.${entry.path} is ${entry.reason}`,
        );
      }
    }
  } catch (error) {
    findings.push(errorMessage(error));
  }
  return { ok: findings.length === 0, tools, findings };
}

export function validateManagedConfigs(
  input: ManagedConfigOptions,
): ManagedConfigReport {
  const report = inspectManagedConfigs(input);
  if (!report.ok) {
    return report;
  }
  const prepared = prepareCore(input, false);
  return prepared.report;
}

export function prepareManagedConfigs(
  input: ManagedConfigOptions,
): PreparedManagedConfigs {
  return prepareCore(input, true);
}

export function applyPreparedManagedConfigs(
  prepared: PreparedManagedConfigs,
  hooks: { beforeApply?: (target: string) => void } = {},
): ManagedConfigSyncResult {
  mkdirSync(prepared.runtimeRoot, { recursive: true });
  const staging = mkdtempSync(join(prepared.runtimeRoot, ".configs-"));
  try {
    for (const entry of prepared.candidates)
      if (entry.candidate !== entry.original)
        hooks.beforeApply?.(entry.tool.target);
    const operations = stageManagedConfigs(prepared, staging);
    if (operations.length > 0)
      applyTransaction({
        domain: `runtime:${prepared.runtimeRoot}`,
        root: prepared.runtimeRoot,
        lockPath: join(prepared.runtimeRoot, "mutation.lock"),
        transactionsRoot: join(prepared.runtimeRoot, "transactions"),
        backupsRoot: join(prepared.runtimeRoot, "backups"),
        operations,
        exactTargetPaths: operations.map((operation) => operation.path),
      });
    return {
      status: "synchronized",
      changedPaths: operations.map((operation) => operation.path),
      tools: prepared.report.tools,
    };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function stageManagedConfigs(
  prepared: PreparedManagedConfigs,
  staging: string,
): TransactionOperationInput[] {
  const operations: TransactionOperationInput[] = [];
  for (const [index, entry] of prepared.candidates.entries()) {
    assertOriginalUnchanged(entry);
    if (entry.candidate === entry.original) continue;
    if (entry.candidate === undefined) {
      operations.push({
        path: entry.tool.target,
        asset: `config/${entry.tool.key}`,
        delete: true,
        expectedPreviousHash: entry.originalHash,
      });
      continue;
    }
    const candidatePath = join(staging, `managed-config-${index}`);
    writeFileSync(candidatePath, entry.candidate, {
      mode: entry.originalMode ?? 0o600,
    });
    chmodSync(candidatePath, entry.originalMode ?? 0o600);
    operations.push({
      path: entry.tool.target,
      asset: `config/${entry.tool.key}`,
      candidatePath,
      expectedPreviousHash: entry.originalHash,
    });
  }
  return operations;
}

export function syncManagedConfigs(
  input: ManagedConfigOptions,
): ManagedConfigSyncResult {
  return applyPreparedManagedConfigs(prepareManagedConfigs(input));
}

function prepareCore(
  input: ManagedConfigOptions,
  mutation: boolean,
): PreparedManagedConfigs {
  const candidates: PreparedCandidate[] = [];
  const tools: Record<string, ManagedConfigToolReport> = {};
  const configs = resolveToolConfigs(input);
  if (mutation && configs.length > 0) {
    assertConfigMutationSource(input, configs);
  }
  for (const tool of configs) {
    const observed = readObserved(tool);
    const drift = compareTool(observed.content, tool);
    let candidate = observed.content;
    const leaveMissing = tool.existingOnly && observed.content === undefined;
    if (tool.stale) candidate = undefined;
    else if (tool.content !== undefined) candidate = tool.content;
    else if (drift.length > 0 && !leaveMissing) {
      const source = candidate ?? "";
      const parsed = parseDocument(source, tool);
      candidate = isToml(tool.name)
        ? updateTomlDocument(source, parsed, tool.leaves)
        : updateJsonDocument(parsed, tool.leaves);
    }
    const candidateDrift = leaveMissing ? [] : compareTool(candidate, tool);
    if (candidateDrift.length > 0) {
      throw new Error(
        `managed_config_candidate_drift: ${candidateDrift
          .map((entry) => entry.path)
          .join(", ")}`,
      );
    }
    if (tool.name === "codex")
      validateTomlCandidate(
        candidate ?? "",
        input.validator ?? runCodexConfigValidator,
      );
    if (tool.name === "mise")
      validateTomlCandidate(
        candidate ?? "",
        input.miseValidator ?? runMiseConfigValidator,
      );
    const report: ManagedConfigToolReport = {
      target: tool.target,
      managedPaths: managedPaths(tool),
      drift,
      validator: "passed",
    };
    tools[tool.key] = report;
    candidates.push({
      tool,
      original: observed.content,
      originalMode: observed.mode,
      originalHash: hashPath(tool.target),
      candidate,
      report,
    });
  }
  return {
    candidates,
    report: { ok: true, tools, findings: [] },
    runtimeRoot: resolve(
      input.runtimeRoot ??
        join(
          input.home ?? process.env.HOME ?? userInfo().homedir,
          ".agents/runtime",
        ),
    ),
  };
}

// Global declarations plus the selected profile's. A tool belongs to one owner.
function declaredConfigs(input: ManagedConfigOptions): {
  declarations: Record<string, ManagedConfigDeclaration>;
  profile?: string;
} {
  const global = input.config.runtime.configs ?? {};
  const needsProfile =
    Object.hasOwn(global, "herdrTemplates") ||
    Object.values(input.config.profiles).some((profile) => profile.configs);
  if (!needsProfile) return { declarations: global };
  const profile = effectiveProfile(
    input.config,
    input.runtimeRoot,
    input.profile,
  );
  if (!profile) throw new Error(profileInitializationFinding(input.config));
  const own = input.config.profiles[profile].configs ?? {};
  for (const name of Object.keys(own))
    if (Object.hasOwn(global, name))
      throw new Error(
        `managed_config_duplicate: ${name} is declared by runtime.configs and profiles.${profile}.configs`,
      );
  return { declarations: { ...global, ...own }, profile };
}

function resolveToolConfigs(input: ManagedConfigOptions): ResolvedToolConfig[] {
  const { declarations: configured, profile } = declaredConfigs(input);
  const home = resolve(input.home ?? process.env.HOME ?? userInfo().homedir);
  const resolved: ResolvedToolConfig[] = [];
  for (const [name, declaration] of Object.entries(configured).sort(
    ([left], [right]) => left.localeCompare(right),
  )) {
    if (!Object.hasOwn(CONFIG_TARGETS, name)) {
      throw new Error(`managed_config_tool_unsupported: ${name}`);
    }
    if (!declaration || typeof declaration !== "object") {
      throw new Error(`managed_config_invalid: ${name} declaration`);
    }
    const supportedName = name as ResolvedToolConfig["name"];
    const expectedTarget = CONFIG_TARGETS[supportedName];
    if (declaration.target !== expectedTarget) {
      throw new Error(
        `managed_config_target_invalid: ${name} must target ${expectedTarget}`,
      );
    }
    if (supportedName === "herdrTemplates" && profile) {
      const directory = join(home, expectedTarget.slice(2));
      const source = `generated from hooks/pi/routes/${profile}.json`;
      const generated = new Map(
        readHerdrTemplates(input.sourceRoot, profile).map((template) => [
          template.file,
          template.content,
        ]),
      );
      const stale = (
        lstatIfExists(directory)?.isDirectory() ? readdirSync(directory) : []
      ).filter((file) => TEMPLATE_FILE.test(file) && !generated.has(file));
      for (const file of [...generated.keys(), ...stale].sort()) {
        const target = join(directory, file);
        assertTargetSafe(target, home);
        resolved.push({
          name: supportedName,
          key: `${name}/${file}`,
          target,
          home,
          leaves: [],
          content: generated.get(file),
          source,
          stale: !generated.has(file),
        });
      }
      continue;
    }
    if (supportedName === "herdrApp") {
      for (const file of readHerdrAppFiles(input.sourceRoot)) {
        const target = join(home, expectedTarget.slice(2), file.file);
        assertTargetSafe(target, home);
        resolved.push({
          name: supportedName,
          key: `${name}/${file.file}`,
          target,
          home,
          leaves: [],
          content: file.content,
          source: `copied from herdr-app/${file.file}`,
        });
      }
      continue;
    }
    const target = join(home, expectedTarget.slice(2));
    assertTargetSafe(target, home);
    const leaves = isToml(name)
      ? flattenManagedLeaves(name, declaration.managed)
      : resolveJsonPaths(name, declaration, home);
    if (leaves.length === 0) {
      throw new Error(`managed_config_empty: ${name}`);
    }
    resolved.push({
      name: supportedName,
      key: name,
      target,
      home,
      leaves,
      // A minimal keys.json would replace Herdr's whole default key table.
      existingOnly: supportedName === "herdrKeys",
    });
  }
  return resolved;
}

function parseDocument(
  content: string,
  tool: ResolvedToolConfig,
): Record<string, unknown> {
  return isToml(tool.name)
    ? parseToml(content, tool.target)
    : parseJsonDocument(content, tool.target);
}

function managedPaths(tool: ResolvedToolConfig): string[] {
  return tool.content === undefined && !tool.stale
    ? tool.leaves.map((leaf) => leaf.path.join("."))
    : ["content"];
}

// A generated file drifts whenever its whole content differs; a stale one while it exists.
function compareTool(
  content: string | undefined,
  tool: ResolvedToolConfig,
): ManagedConfigDrift[] {
  if (tool.stale)
    return content === undefined
      ? []
      : [{ path: "content", expected: "absent", reason: "stale" }];
  if (tool.content === undefined)
    return compareLeaves(parseDocument(content ?? "", tool), tool.leaves);
  if (content === tool.content) return [];
  return [
    {
      path: "content",
      expected: tool.source ?? "generated",
      reason: content === undefined ? "missing" : "different",
    },
  ];
}

function isToml(name: string): boolean {
  return name === "codex" || name === "mise";
}

function compareLeaves(
  parsed: Record<string, unknown>,
  leaves: ManagedLeaf[],
): ManagedConfigDrift[] {
  const drift: ManagedConfigDrift[] = [];
  for (const leaf of leaves) {
    const observed = valueAtPath(parsed, leaf.path);
    if (!observed.found) {
      drift.push({
        path: leaf.path.join("."),
        expected: leaf.value,
        reason: "missing",
      });
    } else if (
      leaf.merge === "append-unique"
        ? !Array.isArray(observed.value) ||
          !mergedArrayContains(observed.value, leaf.value)
        : !isDeepStrictEqual(observed.value, leaf.value)
    ) {
      drift.push({
        path: leaf.path.join("."),
        expected: leaf.value,
        actual: isScalar(observed.value) ? observed.value : null,
        reason: "different",
      });
    }
  }
  return drift;
}

function assertConfigMutationSource(
  input: ManagedConfigOptions,
  configs: ResolvedToolConfig[],
): void {
  const verified =
    input.sourceVerified ?? sourceIsVerifiedForLiveMutation(input.sourceRoot);
  if (verified) {
    return;
  }
  const effectiveHome = resolve(
    input.home ?? process.env.HOME ?? userInfo().homedir,
  );
  const liveHome = resolve(input.liveHome ?? userInfo().homedir);
  const runtimeRoot = resolve(
    input.runtimeRoot ?? join(effectiveHome, ".agents", "runtime"),
  );
  const liveRuntimeRoot = join(liveHome, ".agents", "runtime");
  const physicalLiveHome = physicalConfiguredPath(liveHome);
  const targetsLiveHome = configs.some((config) =>
    pathWithin(physicalLiveHome, physicalConfiguredPath(config.target)),
  );
  if (
    targetsLiveHome ||
    physicalConfiguredPath(runtimeRoot) ===
      physicalConfiguredPath(liveRuntimeRoot)
  ) {
    throw new Error(
      "unverified_live_source: config sync requires isolated HOME and runtime roots",
    );
  }
}

function assertTargetSafe(target: string, home: string): void {
  const absoluteHome = resolve(home);
  const expected = resolve(target);
  const templates = join(absoluteHome, HERDR_TEMPLATES_TARGET.slice(2));
  const generatedTemplate =
    dirname(expected) === templates && TEMPLATE_FILE.test(basename(expected));
  const herdrApp = relative(
    join(absoluteHome, HERDR_APP_TARGET.slice(2)),
    expected,
  ).replaceAll("\\", "/");
  if (
    !generatedTemplate &&
    !herdrAppPathAllowed(herdrApp) &&
    !Object.values(CONFIG_TARGETS).some(
      (path) =>
        !DIRECTORY_TARGETS.includes(path) &&
        expected === join(absoluteHome, path.slice(2)),
    )
  ) {
    throw new Error(`managed_config_target_invalid: ${target}`);
  }
  for (
    let parent = dirname(expected);
    parent !== absoluteHome;
    parent = dirname(parent)
  ) {
    const stats = lstatIfExists(parent);
    if (!stats) continue;
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`managed_config_parent_invalid: ${parent}`);
    }
    const physicalHome = lstatIfExists(absoluteHome)
      ? realpathSync(absoluteHome)
      : absoluteHome;
    if (!pathWithin(physicalHome, realpathSync(parent))) {
      throw new Error(`managed_config_parent_escape: ${parent}`);
    }
  }
  const targetStats = lstatIfExists(expected);
  if (!targetStats) {
    return;
  }
  const stats = targetStats;
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`managed_config_target_unsafe: ${expected}`);
  }
}

function readObserved({ target, home }: ResolvedToolConfig): {
  content?: string;
  mode?: number;
} {
  assertTargetSafe(target, home);
  const stats = lstatIfExists(target);
  if (!stats) {
    return {};
  }
  return {
    content: readFileSync(target, "utf-8"),
    mode: stats.mode & 0o777,
  };
}

function assertOriginalUnchanged(entry: PreparedCandidate): void {
  const observed = readObserved(entry.tool);
  if (
    observed.content !== entry.original ||
    observed.mode !== entry.originalMode ||
    hashPath(entry.tool.target) !== entry.originalHash
  ) {
    throw new Error(`managed_config_target_changed: ${entry.tool.target}`);
  }
}

function pathWithin(root: string, candidate: string): boolean {
  const rel = relative(resolve(root), resolve(candidate));
  return (
    rel === "" ||
    (rel !== ".." &&
      !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`))
  );
}

function physicalConfiguredPath(path: string): string {
  let existing = resolve(path);
  const suffix: string[] = [];
  while (!lstatIfExists(existing)) {
    const parent = dirname(existing);
    if (parent === existing) {
      return resolve(path);
    }
    suffix.unshift(basename(existing));
    existing = parent;
  }
  return join(realpathSync(existing), ...suffix);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function lstatIfExists(path: string): ReturnType<typeof lstatSync> | undefined {
  try {
    return lstatSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}
