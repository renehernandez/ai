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
  "review-correctness",
  "review-quality",
  "review-architecture",
  "review-simplification",
  "review-contract",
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
  routes?: Route[];
};
export const readTools = ["read", "grep", "find", "ls"];
export const writeTools = [...readTools, "bash", "edit", "write", "mcp"];
// Consult roles get no shell, edit, or write tools; their user-configured MCP stays available.
export const consultTools = [...readTools, "mcp"];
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
  if (role === "side") return sideTools;
  if (role === "planner") return [...writeTools, "web_search", "orchestrate"];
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

export const isOrchestratorRole = (role: string): boolean =>
  role === "orchestrator";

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

export function shellDenial(
  command: unknown,
  cwd: string,
  restrictHerdr: boolean,
): string | undefined {
  if (typeof command !== "string") return "Shell command must be a string";
  const force = findForcePush(command);
  if (force) return `Force-push policy: ${force.detail}`;
  const deletion = evaluateCommand(command, cwd);
  if (deletion) return `Deletion policy: ${deletion.detail}`;
  const herdr = restrictHerdr && findHerdrDenial(command);
  if (herdr)
    return `herdr-core policy: \`${herdr}\` is not on the managed allow-list; the workflow runner is the only dispatcher. Allowed: hc ls, get, read, wait, events, templates, schema, machine ls, file read, server status, --help, --skill, -V; herdr-app ls, status, commands, shot, --help, --skill, --version`;
}

export function toolDenial(
  role: string,
  name: string,
  input: Record<string, unknown>,
  cwd: string,
  // The Herdr allow-list applies to implementer agent calls, not a person's `!` commands.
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
      origin === "agent" && role === "implementer",
    );
    if (denial || origin !== "agent") return denial;
    const form = findNewSpaceCreation(input.command as string);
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
    return "Agent orchestration must use the bounded workflow runner";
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
