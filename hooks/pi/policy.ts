import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { findForcePush } from "../block-agent-force-push.ts";
import { evaluateCommand } from "../block-delete-outside-cwd.ts";
import {
  basename,
  isShellCommandFlag,
  SHELLS,
  type ShellWord,
  tokenize,
  unwrap,
} from "../shell-command.ts";
import { findNewSpaceCreation } from "./new-space-policy.ts";
import type { Route } from "./provider-route.ts";

export const roles = [
  "planner",
  "orchestrator",
  "implementer",
  "worker",
  "reviewer",
  "side",
];
export type Contract = {
  role: string;
  provider: string;
  model: string;
  thinking: string;
  nonce: string;
  routes?: Route[];
};
export const readTools = ["read", "grep", "find", "ls"];
export const writeTools = [...readTools, "bash", "edit", "write", "mcp"];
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
  if (role === "reviewer") return [...readTools, "bash"];
  if (role === "side") return sideTools;
  if (role === "planner") return [...writeTools, "web_search", "orchestrate"];
  if (role === "orchestrator") return [...readTools, "bash", "mcp"];
  return writeTools;
}

// Only roles whose tool list holds `mcp` load the pinned MCP adapter or accept an MCP config.
export function usesMcp(role: string): boolean {
  return allowedTools(role).includes("mcp");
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

export function shellDenial(command: unknown, cwd: string): string | undefined {
  if (typeof command !== "string") return "Shell command must be a string";
  const force = findForcePush(command);
  if (force) return `Force-push policy: ${force.detail}`;
  const deletion = evaluateCommand(command, cwd);
  if (deletion) return `Deletion policy: ${deletion.detail}`;
}

// Reviewers have a narrow Git shell. No redirects, arbitrary programs, pathspecs or Git options
// that can write, invoke commands, load config or hand off to an external diff driver.
function reviewerGit(command: string): boolean {
  const [git, action, ...args] = command.trim().split(/[ \t]+/u);
  if (git !== "git") return false;
  if (action === "rev-parse") return args.length === 1 && args[0] === "HEAD";
  return (
    action === "diff" &&
    args.includes("--no-ext-diff") &&
    args.includes("--no-textconv") &&
    args.every((arg) =>
      /^(?:--no-ext-diff|--no-textconv|--stat|--name-only|--name-status|[a-f0-9]{40}(?:\.{2,3}[a-f0-9]{40})?|[a-f0-9]{64}(?:\.{2,3}[a-f0-9]{64})?)$/u.test(
        arg,
      ),
    )
  );
}

const coreInspection = new Set([
  "ls",
  "get",
  "read",
  "wait",
  "events",
  "templates",
  "schema",
  "--help",
  "-h",
  "--skill",
  "--version",
  "-V",
  "--licenses",
]);
const controlWords = new Set([
  "run",
  "send",
  "keys",
  "interrupt",
  "kill",
  "rm",
  "attach",
  "keep",
  "label",
  "put",
  "connect",
  "exec",
  "file",
  "server",
  "machine",
  "update",
  "do",
]);
const couldControl = (word: ShellWord) =>
  word.dynamic || controlWords.has(word.value);
const scriptRunners = new Set([
  "node",
  "tsx",
  "ts-node",
  "bun",
  "deno",
  "npx",
  "npm",
  "pnpm",
  "yarn",
  "vp",
  "mise",
]);

// A glob can expand to delivery.ts, so its file name is compared as a pattern.
function namesDelivery({ value }: ShellWord): boolean {
  const name = basename(value);
  if (!/[*?[{]/u.test(name)) return name === "delivery.ts";
  const pattern = name
    .replace(/[.+^$()|\\]/gu, "\\$&")
    .replace(/\*/gu, ".*")
    .replace(/\?/gu, ".")
    .replace(
      /\{([^{}]*)\}/gu,
      (_, choices: string) => `(?:${choices.split(",").join("|")})`,
    );
  try {
    return new RegExp(`^${pattern}$`, "u").test("delivery.ts");
  } catch {
    return true;
  }
}

const herdrCli = new Set(["hc", "herdr-core", "herdr-app"]);

// The words after a Herdr CLI name: true when they start, type into or change a terminal.
function herdrControls(executable: string, args: ShellWord[], bare: boolean) {
  const [action, subcommand] = args.filter(
    ({ value }) => !["--json", "--table", "--"].includes(value),
  );
  if (executable === "herdr-app")
    return action?.dynamic === true || action?.value === "do";
  if (!action) return bare; // Alone, the CLI opens its interactive picker.
  if (action.dynamic) return true;
  if (coreInspection.has(action.value)) return false;
  return !(
    subcommand &&
    !subcommand.dynamic &&
    ((action.value === "file" && subcommand.value === "read") ||
      (action.value === "server" && subcommand.value === "status") ||
      (action.value === "machine" && subcommand.value === "ls"))
  );
}

// Any program can run another: find -exec, watch, xargs, an unknown wrapper. So a Herdr CLI
// or a runner followed by delivery.ts counts wherever it appears in the command.
function controlsAnywhere(words: ShellWord[], stdinArgs: boolean): boolean {
  let runner = false;
  for (const [index, word] of words.entries()) {
    const name = basename(word.value);
    if (herdrCli.has(name)) {
      if (stdinArgs) return true;
      if (index > 0 && herdrControls(name, words.slice(index + 1), false))
        return true;
    }
    if (runner && namesDelivery(word)) return true;
    runner ||= scriptRunners.has(name);
  }
  return stdinArgs && runner; // The script name can arrive on stdin.
}

function controlsTerminal(words: ShellWord[]): boolean {
  const {
    words: unwrapped,
    splitCommand,
    splitArgs = [],
    stdinArgs = false,
  } = unwrap(words);
  if (splitCommand) {
    const commands = tokenize(splitCommand.value);
    const last = commands.pop() ?? [];
    return [...commands, [...last, ...splitArgs]].some(controlsTerminal);
  }
  if (controlsAnywhere(words, stdinArgs)) return true;
  const [program, ...args] = unwrapped;
  if (!program) return false;
  const executable = basename(program.value);
  // Runners can put options and subcommands before the script, so any later word may be it.
  // Other programs, such as git or cat, only read the file.
  if (
    namesDelivery(program) ||
    ((scriptRunners.has(executable) || program.dynamic) &&
      args.some(namesDelivery))
  )
    return true;
  const actions = args.filter(
    ({ value }) => !["--json", "--table", "--"].includes(value),
  );
  const [action] = actions;
  if (herdrCli.has(executable)) return herdrControls(executable, args, true);
  if (SHELLS.has(executable)) {
    const flag = args.findIndex(({ value }) => isShellCommandFlag(value));
    const nested = flag < 0 ? undefined : args[flag + 1];
    return !!nested && tokenize(nested.value).some(controlsTerminal);
  }
  // A variable executable may name either CLI; flags can shift its action word.
  return (
    program.dynamic &&
    (!action ||
      couldControl(action) ||
      (action.value.startsWith("-") && actions.slice(1).some(couldControl)))
  );
}

export function toolDenial(
  role: string,
  name: string,
  input: Record<string, unknown>,
  cwd: string,
  origin: "agent" | "user" = "agent",
): string | undefined {
  // pi-mcp-adapter runs each `mcp({ tool })` call as a nested `mcp__<server>__<tool>` call.
  const nestedMcp = /^mcp__.+__.+$/u.test(name);
  if (!allowedTools(role).includes(nestedMcp ? "mcp" : name))
    return `Tool ${name} is unavailable for fixed role ${role}`;
  if (name === "bash") {
    const denial = shellDenial(input.command, cwd);
    if (denial) return denial;
    if (
      role === "reviewer" &&
      (typeof input.command !== "string" || !reviewerGit(input.command))
    )
      return "Reviewer shell is read-only: use git rev-parse HEAD or git diff --no-ext-diff --no-textconv with full object IDs";
    if (origin !== "agent") return undefined;
    const command = input.command as string;
    if (role === "implementer" && tokenize(command).some(controlsTerminal))
      return "Implementer policy: only the orchestrator dispatches and controls delivery terminals; use read-only Herdr inspection";
    const form = findNewSpaceCreation(command);
    return form
      ? `New-space policy: \`${form}\` creates a worktree and opens a Herdr space; agents may run only \`new-space.ts --list\` or \`--help\`. Ask the user to type \`/new-space <project>\`.`
      : undefined;
  }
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
    return "Use the managed session commands for agent launches";
}

export function runtimeDenial(
  c: Contract,
  model: { provider: string; id: string } | undefined,
  thinking: string,
): string | undefined {
  if (
    !model ||
    !(c.role === "planner" && c.routes ? c.routes : [c]).some(
      (route) =>
        model.provider === route.provider &&
        model.id === route.model &&
        thinking === route.thinking,
    )
  )
    return "Active Pi model or thinking level does not match the fixed role";
}
