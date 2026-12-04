import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { findForcePush } from "../block-agent-force-push.ts";
import { evaluateCommand } from "../block-delete-outside-cwd.ts";
import {
  basename,
  isCompoundCommand,
  isShellCommandFlag,
  SHELLS,
  type ShellWord,
  tokenize,
  unwrap,
} from "../shell-command.ts";

// `planner` is the orchestrator's earlier name; it keeps identical policy so sessions launched under it still work.
export const roles = [
  "orchestrator",
  "planner",
  "implementer",
  "author-default",
  "author-deep",
  "review-correctness",
  "review-quality",
  "review-architecture",
  "review-simplification",
  "review-contract",
  "review-astra",
  "consult-primary",
  "consult-secondary",
  // A person's `/side` command starts this role in a Herdr tab; the workflow runner never launches it.
  "side",
];
export type Contract = {
  role: string;
  provider: string;
  model: string;
  thinking: string;
  nonce: string;
};
export const readTools = ["read", "grep", "find", "ls"];
export const writeTools = [...readTools, "bash", "edit", "write", "mcp"];
// Consult planners get no shell, edit, or write tools; their user-configured MCP stays available.
export const consultTools = [...readTools, "mcp"];
// Plan authors write only inside .agents/plans and get no shell, so the implementer commits the plan.
export const authorTools = [...consultTools, "edit", "write"];
// Side sessions read only inside their worktree and search the web through pi-web-search; no shell, edits, or MCP.
export const sideTools = [...readTools, "web_search"];

export function parseContract(value: unknown): Contract {
  const c = value as Contract;
  if (
    !c ||
    !roles.includes(c.role) ||
    ![c.provider, c.model, c.thinking, c.nonce].every(
      (v) => typeof v === "string" && v.length > 0,
    )
  ) {
    throw new Error("Invalid mandatory Pi role contract");
  }
  if (
    !["off", "minimal", "low", "medium", "high", "xhigh", "max"].includes(
      c.thinking,
    )
  )
    throw new Error("Invalid fixed thinking level");
  return c;
}

export function allowedTools(role: string): string[] {
  if (role.startsWith("review-")) return readTools;
  if (role.startsWith("author-")) return authorTools;
  if (role === "side") return sideTools;
  return role.startsWith("consult-") ? consultTools : writeTools;
}

// Only roles whose tool list holds `mcp` load the pinned MCP adapter or accept an MCP config.
export function usesMcp(role: string): boolean {
  return allowedTools(role).includes("mcp");
}

// herdr-core and the Herdr app are default-deny: only these read-only forms run for managed roles.
const herdrAllowed: Record<string, string[][]> = {
  hc: [
    ["ls"],
    ["get"],
    ["read"],
    ["wait"],
    ["events"],
    ["templates"],
    ["schema"],
    ["machine", "ls"],
    ["file", "read"],
    ["server", "status"],
    ["--help"],
    ["--skill"],
    ["-V"],
  ],
  "herdr-app": [
    ["ls"],
    ["status"],
    ["commands"],
    ["shot"],
    ["--help"],
    ["--skill"],
    ["--version"],
  ],
};
herdrAllowed["herdr-core"] = herdrAllowed.hc;
// Command words of either CLI outside its allow-list; a variable executable followed by one could conceal it.
const herdrDeniedWords = new Set([
  "run",
  "attach",
  "kill",
  "rm",
  "label",
  "keep",
  "send",
  "keys",
  "interrupt",
  "put",
  "exec",
  "file",
  "server",
  "update",
  "machine",
  "do",
  "check",
  "feedback",
]);

function herdrForm(words: ShellWord[]): string | undefined {
  const { words: unwrapped, splitCommand } = unwrap(words);
  if (splitCommand)
    return splitCommand.dynamic
      ? "<dynamic split command>"
      : findHerdrDenial(splitCommand.value);
  if (unwrapped.length === 0) return undefined;
  const executable = basename(unwrapped[0].value);
  // A variable executable such as `$H run` could conceal either CLI.
  if (unwrapped[0].dynamic && /[$`]/u.test(executable)) {
    const next = unwrapped[1];
    const concealed = (word: ShellWord) =>
      word.dynamic || herdrDeniedWords.has(word.value);
    // Leading options such as `$H --session x run` can push the subcommand to any later word, so every word must be provably harmless.
    const denied =
      !next ||
      concealed(next) ||
      (next.value.startsWith("-") && unwrapped.slice(2).some(concealed));
    return denied
      ? `${unwrapped[0].value} ${next?.value || ""}`.trim()
      : undefined;
  }
  if (SHELLS.has(executable)) {
    const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
    const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
    if (!nested) return undefined;
    return nested.dynamic
      ? "<dynamic shell payload>"
      : findHerdrDenial(nested.value);
  }
  const forms = herdrAllowed[executable];
  if (!forms) return undefined;
  const args = unwrapped.slice(1);
  const allowed = forms.some(
    (form) =>
      form.length <= args.length &&
      form.every(
        (word, index) => !args[index].dynamic && args[index].value === word,
      ) &&
      // Global flags stand alone; subcommands accept their own arguments.
      (!form[0].startsWith("-") || args.length === form.length),
  );
  if (allowed) return undefined;
  const shown = args
    .slice(0, 2)
    .map((word) => word.value || "<dynamic>")
    .join(" ");
  return shown ? `${executable} ${shown}` : executable;
}

export function findHerdrDenial(command: string): string | undefined {
  for (const words of tokenize(command)) {
    const denied = herdrForm(words);
    if (denied) return denied;
  }
  return undefined;
}

// Nested shell `-c` and `env -S` payloads are checked like the outer command; an uninspectable one counts as compound.
function compoundPayload(words: ShellWord[]): boolean {
  const { words: unwrapped, splitCommand } = unwrap(words);
  if (splitCommand)
    return splitCommand.dynamic || findCompoundCommand(splitCommand.value);
  if (!SHELLS.has(basename(unwrapped[0]?.value ?? ""))) return false;
  const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
  const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
  return (
    nested !== undefined &&
    (nested.dynamic || findCompoundCommand(nested.value))
  );
}

export function findCompoundCommand(command: string): boolean {
  return isCompoundCommand(command) || tokenize(command).some(compoundPayload);
}

const orchestratorRoles = new Set(["orchestrator", "planner"]);
// The session a person talks to: the orchestrator and its planner alias.
export const isOrchestratorRole = (role: string): boolean =>
  orchestratorRoles.has(role);
const compoundRoles = new Set([...orchestratorRoles, "implementer"]);

// Git subcommands that change branch content; the orchestrator delegates them to a runner-launched implementer.
const orchestratorGitMutations = new Set([
  "add",
  "am",
  "apply",
  "checkout",
  "checkout-index",
  "cherry-pick",
  "commit",
  "commit-tree",
  "merge",
  "mv",
  "read-tree",
  "rebase",
  "reset",
  "restore",
  "revert",
  "rm",
  "stash",
  "switch",
  "update-ref",
]);
const gitValueOptions = new Set([
  "-C",
  "-c",
  "--git-dir",
  "--work-tree",
  "--namespace",
]);

function gitMutation(words: ShellWord[]): string | undefined {
  const { words: unwrapped, splitCommand } = unwrap(words);
  if (splitCommand)
    return splitCommand.dynamic
      ? "<dynamic split command>"
      : findOrchestratorGitMutation(splitCommand.value);
  if (unwrapped.length === 0) return undefined;
  const next = unwrapped[1]?.value ?? "";
  if (unwrapped[0].dynamic && orchestratorGitMutations.has(next)) return next;
  const executable = basename(unwrapped[0].value);
  if (SHELLS.has(executable)) {
    const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
    const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
    return nested ? findOrchestratorGitMutation(nested.value) : undefined;
  }
  if (executable !== "git") return undefined;
  let index = 1;
  while (index < unwrapped.length) {
    const word = unwrapped[index];
    if (word.dynamic) return word.value || "<dynamic subcommand>";
    if (!word.value.startsWith("-")) break;
    index += gitValueOptions.has(word.value) ? 2 : 1;
  }
  const subcommand = unwrapped[index]?.value;
  if (!subcommand) return undefined;
  if (orchestratorGitMutations.has(subcommand)) return subcommand;
  // A pull that may merge creates an orchestrator-authored commit; a fast-forward only moves to published history.
  if (
    subcommand === "pull" &&
    !unwrapped.slice(index + 1).some((word) => word.value === "--ff-only")
  )
    return subcommand;
  return undefined;
}

export function findOrchestratorGitMutation(
  command: string,
): string | undefined {
  for (const words of tokenize(command)) {
    const match = gitMutation(words);
    if (match) return match;
  }
  return undefined;
}

// Package-manager subcommands, with their aliases, that change dependencies; the orchestrator delegates them to an implementer.
const dependencyChanges = new Set([
  "add",
  "ci",
  "cit",
  "clean-install",
  "i",
  "ic",
  "in",
  "ins",
  "inst",
  "insta",
  "instal",
  "install",
  "install-ci-test",
  "install-clean",
  "install-test",
  "isnt",
  "isnta",
  "isntal",
  "isntall",
  "it",
  "r",
  "remove",
  "rm",
  "udpate",
  "un",
  "uninstall",
  "unlink",
  "up",
  "update",
  "upgrade",
]);
// Leading global options each manager accepts before its subcommand; any other option fails closed.
const packageManagerOptions = new Map([
  [
    "npm",
    {
      values: new Set([
        "--prefix",
        "-C",
        "--workspace",
        "-w",
        "--registry",
        "--userconfig",
        "--globalconfig",
        "--cache",
        "--loglevel",
        "--location",
      ]),
      flags: new Set([
        "--help",
        "-h",
        "--version",
        "-v",
        "--global",
        "-g",
        "--silent",
        "-s",
        "--quiet",
        "-q",
        "--verbose",
        "-d",
        "--json",
        "--workspaces",
        "-ws",
        "--include-workspace-root",
        "--yes",
        "-y",
        "--offline",
        "--prefer-offline",
        "--ignore-scripts",
        "--foreground-scripts",
      ]),
    },
  ],
  [
    "pnpm",
    {
      values: new Set([
        "--dir",
        "-C",
        "--filter",
        "-F",
        "--filter-prod",
        "--reporter",
        "--loglevel",
        "--workspace-concurrency",
      ]),
      flags: new Set([
        "--help",
        "-h",
        "--version",
        "-v",
        "--recursive",
        "-r",
        "--workspace-root",
        "-w",
        "--global",
        "-g",
        "--silent",
        "-s",
        "--stream",
        "--parallel",
        "--aggregate-output",
        "--if-present",
        "--offline",
        "--prefer-offline",
        "--color",
        "--no-color",
      ]),
    },
  ],
]);

type PackageManagerOptions = { values: Set<string>; flags: Set<string> };

// The index of a package manager's subcommand after its leading global options, or why it cannot be found.
function packageSubcommand(
  words: ShellWord[],
  options: PackageManagerOptions,
): { index: number } | { error: string } {
  let index = 1;
  while (index < words.length) {
    const word = words[index];
    if (word.dynamic) return { error: word.value || "<dynamic subcommand>" };
    if (!word.value.startsWith("-")) break;
    const equals = /^(--[^=]+)=/u.exec(word.value);
    if (equals ? options.values.has(equals[1]) : options.flags.has(word.value))
      index += 1;
    else if (options.values.has(word.value)) {
      // A missing or dynamic separate value could word-split into the subcommand, so it fails closed.
      const value = words[index + 1];
      if (!value) return { error: `<missing value for ${word.value}>` };
      if (value.dynamic)
        return { error: value.value || "<dynamic subcommand>" };
      index += 2;
    } else return { error: `<unclassified option ${word.value}>` };
  }
  return { index };
}

function dependencyChange(words: ShellWord[]): string | undefined {
  const { words: unwrapped, splitCommand } = unwrap(words);
  if (splitCommand)
    return splitCommand.dynamic
      ? "<dynamic split command>"
      : findDependencyChange(splitCommand.value);
  if (unwrapped.length === 0) return undefined;
  if (unwrapped[0].dynamic) {
    // A dynamic executable may be a package manager with any options, so any later dependency subcommand or dynamic word fails closed.
    const match = unwrapped
      .slice(1)
      .find((word) => word.dynamic || dependencyChanges.has(word.value));
    return match && (match.value || "<dynamic subcommand>");
  }
  const executable = basename(unwrapped[0].value);
  if (SHELLS.has(executable)) {
    const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
    const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
    return nested ? findDependencyChange(nested.value) : undefined;
  }
  const options = packageManagerOptions.get(executable);
  if (!options) return undefined;
  const found = packageSubcommand(unwrapped, options);
  if ("error" in found) return found.error;
  const subcommand = unwrapped[found.index]?.value;
  return subcommand && dependencyChanges.has(subcommand)
    ? subcommand
    : undefined;
}

export function findDependencyChange(command: string): string | undefined {
  for (const words of tokenize(command)) {
    const match = dependencyChange(words);
    if (match) return match;
  }
  return undefined;
}

// Script runner options that consume the next word, and those that run inline code instead of a script.
const runnerValueOptions = new Set([
  "--import",
  "--require",
  "-r",
  "--loader",
  "--experimental-loader",
  "--conditions",
  "-C",
]);
const inlineCodeOptions = new Set(["-e", "--eval", "-p", "--print"]);
const newSpaceReadOnly = new Set(["--list", "--help", "-h"]);
const concealing = (value: string) => /[$`]/u.test(value);

// The script word's index after a node or tsx runner's options; undefined for inline code or no script.
function scriptPosition(words: ShellWord[]): number | undefined {
  let index = 1;
  while (index < words.length) {
    const word = words[index];
    if (word.dynamic || !word.value.startsWith("-")) return index;
    if (inlineCodeOptions.has(word.value)) return undefined;
    index +=
      !word.value.includes("=") && runnerValueOptions.has(word.value) ? 2 : 1;
  }
  return undefined;
}

// A tsx subcommand such as `watch` or an unlisted value option shifts the script, so a word naming
// new-space.ts other than the picked one fails closed, as in execRunnerCreation.
function runnerScriptPosition(words: ShellWord[]): number | undefined {
  const picked = scriptPosition(words);
  const named = words.findIndex(
    (word, index) => index > 0 && basename(word.value) === "new-space.ts",
  );
  return named > 0 && named !== picked ? named : picked;
}

// The shown form when the word at index executes new-space.ts with anything but a read-only argument.
function newSpaceForm(words: ShellWord[], index: number | undefined) {
  const script = index === undefined ? undefined : words[index];
  const name = basename(script?.value ?? "");
  // A path such as "$HOME/…/new-space.ts" still names the script; `node "$S"` cannot be resolved.
  if (!script || concealing(name) || name !== "new-space.ts") return undefined;
  const rest = words.slice((index ?? 0) + 1);
  if (
    rest.length === 1 &&
    !rest[0].dynamic &&
    newSpaceReadOnly.has(rest[0].value)
  )
    return undefined;
  return ["new-space.ts", ...rest.map((word) => word.value || "<dynamic>")]
    .join(" ")
    .trim();
}

// Options npx, npm exec, and pnpm exec or dlx accept before the program word; `-c` and `--call`
// run the rest as one shell command.
const execRunnerOptions: PackageManagerOptions = {
  values: new Set(["--package", "-p"]),
  flags: new Set(["--yes", "-y", "--no", "--quiet", "-q", "--silent", "-s"]),
};
const execShellOptions = new Set(["-c", "--call", "--shell-mode"]);

// The program an npx-style runner executes, after its own options. A dynamic or unclassified
// option fails closed: any later word naming new-space.ts then counts as executing it.
function execRunnerCreation(words: ShellWord[]): string | undefined {
  const { values, flags } = execRunnerOptions;
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (word.value === "--") return newSpaceCreation(words.slice(index + 1));
    if (!word.dynamic && !word.value.startsWith("-"))
      return newSpaceCreation(words.slice(index));
    const [name, attached] = word.value.split(/=(.*)/su);
    if (!word.dynamic && execShellOptions.has(name))
      return findNewSpaceCreation(
        [attached, ...words.slice(index + 1).map((w) => w.value)]
          .filter((value) => value !== undefined)
          .join(" "),
      );
    if (word.dynamic) break;
    if (attached !== undefined ? values.has(name) : flags.has(word.value))
      index += 1;
    else if (values.has(word.value) && words[index + 1]?.dynamic === false)
      index += 2;
    else break;
  }
  const script = words.findIndex(
    (word) => basename(word.value) === "new-space.ts",
  );
  return script < 0 ? undefined : newSpaceForm(words, script);
}

function newSpaceCreation(words: ShellWord[]): string | undefined {
  const { words: unwrapped, splitCommand, splitArgs = [] } = unwrap(words);
  if (splitCommand) {
    if (splitCommand.dynamic) return undefined;
    // env passes its trailing words to the last command of the split string.
    const commands = tokenize(splitCommand.value);
    const last = commands.pop() ?? [];
    for (const command of [...commands, [...last, ...splitArgs]]) {
      const form = newSpaceCreation(command);
      if (form) return form;
    }
    return undefined;
  }
  const first = unwrapped[0];
  if (!first) return undefined;
  const executable = basename(first.value);
  // A variable executable could be a script runner, as herdrForm treats it.
  if (
    executable === "node" ||
    executable === "tsx" ||
    (first.dynamic && concealing(executable))
  )
    return newSpaceForm(unwrapped, runnerScriptPosition(unwrapped));
  if (executable === "new-space.ts") return newSpaceForm(unwrapped, 0);
  if (SHELLS.has(executable)) {
    const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
    const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
    return nested && !nested.dynamic
      ? findNewSpaceCreation(nested.value)
      : undefined;
  }
  if (executable === "npx") return execRunnerCreation(unwrapped.slice(1));
  const options = packageManagerOptions.get(executable);
  if (!options) return undefined;
  const found = packageSubcommand(unwrapped, options);
  if ("error" in found) return undefined;
  const subcommand = unwrapped[found.index]?.value;
  const runs =
    executable === "pnpm"
      ? ["exec", "dlx"].includes(subcommand)
      : subcommand === "exec";
  if (runs) return execRunnerCreation(unwrapped.slice(found.index + 1));
  if (executable === "pnpm" && (subcommand === "node" || subcommand === "tsx"))
    return newSpaceCreation(unwrapped.slice(found.index));
  return undefined;
}

// Agents may list or ask for help, but only a person's `/new-space` creates a worktree and space.
export function findNewSpaceCreation(command: string): string | undefined {
  for (const words of tokenize(command)) {
    const form = newSpaceCreation(words);
    if (form) return form;
  }
  return undefined;
}

function insideGitWorkTree(path: string): boolean {
  for (let directory = dirname(path); ; directory = dirname(directory)) {
    if (existsSync(join(directory, ".git"))) return true;
    if (dirname(directory) === directory) return false;
  }
}

// Pi's tools normalize Unicode spaces, strip one leading `@`, then expand `~` or a `file://` URL
// (Pi `resolveToCwd`); the policy resolves the same way so it judges the path the tool opens.
function piPath(raw: string): string {
  const path = raw
    .replace(/[\u00a0\u2000-\u200a\u202f\u205f\u3000]/gu, " ")
    .replace(/^@/u, "");
  if (path === "~" || path.startsWith("~/"))
    return join(homedir(), path.slice(2));
  return /^file:\/\//u.test(path) ? fileURLToPath(path) : path;
}

function writeTarget(input: Record<string, unknown>, cwd: string) {
  const raw = input.path ?? input.file_path;
  if (typeof raw !== "string" || raw.length === 0) return undefined;
  return resolve(cwd, piPath(raw));
}

// Pi's `read` retries macOS filename variants when the resolved path is missing (Pi `resolveReadPath`).
function readVariant(path: string): string {
  const nfd = path.normalize("NFD");
  const curly = (value: string) => value.replace(/'/gu, "\u2019");
  return (
    [
      path,
      path.replace(/ (AM|PM)\./giu, "\u202f$1."),
      nfd,
      curly(path),
      curly(nfd),
    ].find((candidate) => existsSync(candidate)) ?? path
  );
}

// The orchestrator writes only private task files; plans belong to a fresh author and implementation to a fresh implementer.
function orchestratorWriteDenial(
  input: Record<string, unknown>,
  cwd: string,
): string | undefined {
  const target = writeTarget(input, cwd);
  if (!target) return "Orchestrator writes require an explicit path";
  if (!insideGitWorkTree(target)) return undefined;
  return `Orchestrator policy: ${target} is inside a Git work tree; the orchestrator writes only private task files outside every Git work tree, plans go to a fresh author through the runner \`author\`, and implementation goes to a fresh implementer through the runner handoff or repair`;
}

// The realpath of a target that may not exist yet: its deepest existing ancestor, resolved, plus the rest.
function realTarget(path: string): string {
  let existing = path;
  while (!existsSync(existing) && dirname(existing) !== existing)
    existing = dirname(existing);
  return join(realpathSync(existing), path.slice(existing.length));
}

function escapingPattern(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const pattern = value.replace(/^@/u, "");
  return (
    pattern.startsWith("/") ||
    pattern.startsWith("~") ||
    pattern.startsWith("file:") ||
    pattern.split(/[\\/]/u).includes("..")
  );
}

// A side session reads only its worktree: the session cwd or below it, after following symlinks.
function sideReadDenial(
  name: string,
  input: Record<string, unknown>,
  cwd: string,
): string | undefined {
  if (!readTools.includes(name)) return undefined;
  const root = realpathSync(cwd);
  let path: string | undefined;
  try {
    path = writeTarget(input, cwd);
  } catch (error) {
    // Pi's tools reject the same malformed `file://` URL.
    return `Side policy: unreadable path: ${(error as Error).message}`;
  }
  const target = realTarget(
    path && name === "read" ? readVariant(path) : (path ?? root),
  );
  if (target !== root && !target.startsWith(`${root}${sep}`))
    return `Side policy: ${target} is outside the worktree ${root}; side sessions read only inside it`;
  if (
    (name === "grep" && escapingPattern(input.glob)) ||
    (name === "find" && escapingPattern(input.pattern))
  )
    return "Side policy: a pattern that is absolute, starts with `~` or `file:`, or has a `..` segment can leave the worktree";
}

function authorWriteDenial(
  input: Record<string, unknown>,
  cwd: string,
): string | undefined {
  const target = writeTarget(input, cwd);
  if (!target) return "Author writes require an explicit path";
  if (target.startsWith(`${resolve(cwd, ".agents/plans")}${sep}`))
    return undefined;
  return `Author policy: ${target} is outside .agents/plans; plan authors write only plan files there`;
}

export function shellDenial(
  command: unknown,
  cwd: string,
  denyCompound: boolean,
  orchestrator = false,
): string | undefined {
  if (typeof command !== "string") return "Shell command must be a string";
  const force = findForcePush(command);
  if (force) return `Force-push policy: ${force.detail}`;
  const deletion = evaluateCommand(command, cwd);
  if (deletion) return `Deletion policy: ${deletion.detail}`;
  if (denyCompound && findCompoundCommand(command))
    return "Shell discipline (rules/command-and-tools.md): compound commands are denied; issue one command per tool call without `&&`, `||`, `;`, pipes, background `&`, subshells, command substitution, or newline-separated commands";
  const herdr = findHerdrDenial(command);
  if (herdr)
    return `herdr-core policy: \`${herdr}\` is not on the managed allow-list; the workflow runner is the only dispatcher. Allowed: hc ls, get, read, wait, events, templates, schema, machine ls, file read, server status, --help, --skill, -V; herdr-app ls, status, commands, shot, --help, --skill, --version`;
  if (!orchestrator) return undefined;
  const mutation = findOrchestratorGitMutation(command);
  if (mutation)
    return `Orchestrator policy: \`git ${mutation}\` changes branch content; the orchestrator delegates code, merges, and conflict resolution to a fresh implementer through the runner handoff or repair`;
  const dependency = findDependencyChange(command);
  if (dependency)
    return `Orchestrator policy: package-manager \`${dependency}\` changes dependencies; the orchestrator delegates dependency changes to a fresh implementer through the runner handoff or repair, and \`pnpm run\`, \`pnpm exec\`, \`pnpm dlx\`, \`npm run\`, and \`npx\` remain available`;
}

export function toolDenial(
  role: string,
  name: string,
  input: Record<string, unknown>,
  cwd: string,
  // Shell discipline governs agent tool calls; a person's own `!` commands skip only the compound check.
  origin: "agent" | "user" = "agent",
): string | undefined {
  // pi-mcp-adapter runs each `mcp({ tool })` call as a nested `mcp__<server>__<tool>` call.
  const nestedMcp = /^mcp__.+__.+$/u.test(name);
  if (!allowedTools(role).includes(nestedMcp ? "mcp" : name))
    return `Tool ${name} is unavailable for fixed role ${role}`;
  if (name === "bash") {
    const denial = shellDenial(
      input.command,
      cwd,
      origin === "agent" && compoundRoles.has(role),
      origin === "agent" && orchestratorRoles.has(role),
    );
    if (denial || origin !== "agent") return denial;
    const form = findNewSpaceCreation(input.command as string);
    return form
      ? `New-space policy: \`${form}\` creates a worktree and opens a Herdr space; agents may run only \`new-space.ts --list\` or \`--help\`. Ask the user to type \`/new-space <project>\`.`
      : undefined;
  }
  if (orchestratorRoles.has(role) && (name === "edit" || name === "write"))
    return orchestratorWriteDenial(input, cwd);
  if (role.startsWith("author-") && (name === "edit" || name === "write"))
    return authorWriteDenial(input, cwd);
  if (role === "side") return sideReadDenial(name, input, cwd);
  if (name === "mcp" && input.action !== undefined)
    return "MCP configuration and authentication actions require explicit operator handling";
  const mcpTool = nestedMcp ? name : name === "mcp" ? input.tool : undefined;
  if (
    typeof mcpTool === "string" &&
    /(?:^|[^a-z])(?:create_agent|update_agent|respond_to_permission)$/u.test(
      mcpTool,
    )
  )
    return "Agent orchestration must use the bounded workflow runner";
}

export function runtimeDenial(
  c: Contract,
  model: { provider: string; id: string } | undefined,
  thinking: string,
): string | undefined {
  if (
    !model ||
    model.provider !== c.provider ||
    model.id !== c.model ||
    thinking !== c.thinking
  )
    return "Active Pi model or thinking level does not match the fixed role";
}
