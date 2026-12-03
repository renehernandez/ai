import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { accessSync, constants, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { withoutSessionEnvironment } from "../../skills/herdr-orchestration/scripts/session-environment.ts";
import {
  allowedTools,
  type Contract,
  parseContract,
  roles,
  usesMcp,
} from "./policy.ts";

const directory = dirname(fileURLToPath(import.meta.url));
const mcpPackage = "npm:pi-mcp-adapter@7.0.0";
const claudeBridgePackage = "npm:pi-claude-bridge@0.13.0";
// Only the side role loads web search.
const webSearchPackage = "npm:pi-web-search@1.7.0";
// Only the sessions a person talks to load the copy commands.
const copyMessagePackage = "npm:pi-copy-message@4.0.16";
const copyMessageRoles = new Set(["orchestrator", "planner", "side"]);
// A caller-supplied pi-copy-message spec of any version replaces the pin.
// Pi trims the text after `npm:` and reads a version only when one follows `@`.
function isCopyMessageSpec(value: string): boolean {
  if (!value.startsWith("npm:")) return false;
  const spec = value.slice("npm:".length).trim();
  return /^pi-copy-message(@.+)?$/u.test(spec);
}
function providerPackage(provider: string): string | undefined {
  return provider === "claude-bridge" ? claudeBridgePackage : undefined;
}
// The side session's search backend; the package re-reads it on every search.
const webSearchConfig = join(directory, "web-search.json");
// A side question travels as base64 in argv and reaches the adapter, never a shell, as this variable.
export const sideQuestionVariable = "AX_PI_SIDE_QUESTION";
const sideQuestionFlag = "--side-question";

export function encodeSideQuestion(question: string): string {
  return Buffer.from(question, "utf8").toString("base64");
}

export function decodeSideQuestion(encoded: string): string {
  const question = Buffer.from(encoded, "base64").toString("utf8");
  if (
    encodeSideQuestion(question) !== encoded ||
    !question.trim() ||
    question.includes("\0")
  )
    throw new Error("Invalid side question");
  return question;
}
const alternateBillingEnvironment = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_OAUTH_TOKEN",
  "ANTHROPIC_BASE_URL",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
];

export function launchEnvironment(
  provider: string,
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  // A dirty herdr-core holder can carry another session's variables; prepare sets this launch's own.
  const env = withoutSessionEnvironment(source);
  delete env[sideQuestionVariable];
  if (provider === "claude-bridge")
    for (const name of alternateBillingEnvironment) delete env[name];
  return env;
}

type Route = { provider: string; model: string; thinking: string };
export type RouteTable = Record<string, { label: string; routes: string[] }>;

export function packagesForRoutes(table: RouteTable): string[] {
  const packages = Object.values(table)
    .flatMap(({ routes }) =>
      routes.map((spec) => providerPackage(parseRoute(spec).provider)),
    )
    .filter((pkg) => pkg !== undefined);
  return [
    ...new Set([...packages, mcpPackage, webSearchPackage, copyMessagePackage]),
  ];
}

// The tracked route table installed beside the launcher; every launch must name a route it lists.
export function readRoutes(path = join(directory, "routes.json")): RouteTable {
  const table = JSON.parse(readFileSync(path, "utf8")) as RouteTable;
  return validateRoutes(table);
}

export function validateRoutes(table: RouteTable): RouteTable {
  for (const [role, entry] of Object.entries(table ?? {})) {
    if (
      !roles.includes(role) ||
      typeof entry?.label !== "string" ||
      !Array.isArray(entry.routes) ||
      entry.routes.length === 0 ||
      (role !== "orchestrator" && entry.routes.length !== 1)
    )
      throw new Error(`Invalid managed route table entry: ${role}`);
    entry.routes.forEach(parseRoute);
  }
  return table;
}

export function routeSpec(route: Route): string {
  return `${route.provider}/${route.model}:${route.thinking}`;
}

export function parseRoute(spec: string): Route {
  const slash = spec.indexOf("/");
  const colon = spec.lastIndexOf(":");
  if (slash <= 0 || colon <= slash + 1 || colon === spec.length - 1)
    throw new Error(`Invalid managed route: ${spec}`);
  return {
    provider: spec.slice(0, slash),
    model: spec.slice(slash + 1, colon),
    thinking: spec.slice(colon + 1),
  };
}

// Only the orchestrator lists `provider/model:thinking` routes, the first being the default, and may omit them to use the table's; every other role has one route.
function launchRoutes(role: string, rest: string[], table: RouteTable) {
  let routes: Route[];
  let tail: string[];
  if (role !== "orchestrator") {
    const [provider, model, thinking, ...remaining] = rest;
    routes = [{ provider, model, thinking }];
    tail = remaining;
  } else {
    const count = rest.findIndex((token) => token.startsWith("-"));
    const specs = count < 0 ? rest : rest.slice(0, count);
    // Herdr spaces start a bare `orchestrator`, so the route follows the selected profile's table.
    routes = (
      specs.length > 0 ? specs : (table.orchestrator?.routes ?? [])
    ).map(parseRoute);
    tail = rest.slice(specs.length);
  }
  // The `planner` alias names one of the orchestrator's routes.
  const expected =
    role === "planner"
      ? table.orchestrator?.routes.filter(
          (spec) => spec === routeSpec(routes[0]),
        )
      : table[role]?.routes;
  if (
    !expected?.length ||
    JSON.stringify(routes.map(routeSpec)) !== JSON.stringify(expected)
  )
    throw new Error(`Launch routes for ${role} differ from routes.json`);
  return { routes, tail };
}

// A launch's model and thinking select one listed route; the session then stays on it.
function selectRoute(routes: Route[], requested: Record<string, string[]>) {
  const byModel = routes.filter((route) =>
    requested["--model"].every((value) =>
      [route.model, `${route.provider}/${route.model}`].includes(value),
    ),
  );
  if (byModel.length === 0) throw new Error("Model override rejected");
  const byProvider = byModel.filter((route) =>
    requested["--provider"].every((value) => value === route.provider),
  );
  if (byProvider.length === 0) throw new Error("Provider override rejected");
  const route = byProvider.find((route) =>
    requested["--thinking"].every((value) => value === route.thinking),
  );
  if (!route) throw new Error("Thinking override rejected");
  return route;
}

const trustFile = join(
  process.env.PI_CODING_AGENT_DIR ?? join(homedir(), ".pi", "agent"),
  "trust.json",
);

// The closest folder decision saved by Pi's /trust applies, as in Pi; a missing or unreadable file trusts nothing.
export function projectTrusted(cwd: string, path = trustFile): boolean {
  let decisions: Record<string, unknown>;
  try {
    decisions = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
  let dir = realpathSync(resolve(cwd));
  while (true) {
    const decision = decisions?.[dir];
    if (typeof decision === "boolean") return decision;
    if (dirname(dir) === dir) return false;
    dir = dirname(dir);
  }
}

export function launchArguments(
  argv: string[],
  table: RouteTable = readRoutes(),
  trusted = projectTrusted(process.cwd()),
): {
  contract: Contract;
  args: string[];
  question?: string;
} {
  const [role, ...rest] = argv;
  if (!roles.includes(role))
    throw new Error("Invalid mandatory Pi role contract");
  const { routes, tail } = launchRoutes(role, rest, table);
  const requested: Record<string, string[]> = {
    "--model": [],
    "--provider": [],
    "--thinking": [],
  };
  const args: string[] = [];
  const valueFlags = new Set([
    "--session",
    "--session-dir",
    "--extension",
    "-e",
    "--append-system-prompt",
  ]);
  if (usesMcp(role)) valueFlags.add("--mcp-config");
  let question: string | undefined;
  let callerCopyMessage = false;
  const booleanFlags = new Set([
    "--offline",
    "--no-session",
    "--no-context-files",
    "--no-skills",
    "--no-prompt-templates",
  ]);
  for (let i = 0; i < tail.length; i++) {
    const token = tail[i];
    const equals = token.indexOf("=");
    const flag = equals < 0 ? token : token.slice(0, equals);
    if (booleanFlags.has(flag) && equals < 0) {
      args.push(flag);
      continue;
    }
    // Managed Pi runs only interactively in a herdr-core terminal, so --mode is unsupported.
    if (
      !Object.hasOwn(requested, flag) &&
      !valueFlags.has(flag) &&
      !(role === "side" && flag === sideQuestionFlag)
    )
      throw new Error(`Unsupported managed Pi argument: ${flag}`);
    const value = equals < 0 ? tail[++i] : token.slice(equals + 1);
    if (!value || value.startsWith("--"))
      throw new Error(`Missing value for ${flag}`);
    if (flag === sideQuestionFlag) {
      if (question !== undefined) throw new Error("Duplicate side question");
      question = decodeSideQuestion(value);
    } else if (Object.hasOwn(requested, flag)) requested[flag].push(value);
    else {
      if (
        (flag === "-e" || flag === "--extension") &&
        isCopyMessageSpec(value)
      ) {
        if (!copyMessageRoles.has(role))
          throw new Error(
            "pi-copy-message loads only in orchestrator, planner, and side sessions",
          );
        callerCopyMessage = true;
      }
      args.push(flag, value);
    }
  }
  const { provider, model, thinking } = selectRoute(routes, requested);
  const contract = parseContract({
    role,
    provider,
    model,
    thinking,
    nonce: randomUUID(),
  });
  args.push(
    "--provider",
    provider,
    "--model",
    model,
    "--thinking",
    thinking,
    // Project extensions never load, so a trusted project cannot bypass enforcement.
    "--no-extensions",
    // The launcher decides trust because a worker cannot answer Pi's trust prompt.
    trusted ? "--approve" : "--no-approve",
  );
  // A side session is disposable: no saved session, skills, or prompt templates.
  if (role === "side")
    for (const flag of ["--no-session", "--no-skills", "--no-prompt-templates"])
      if (!args.includes(flag)) args.push(flag);
  const extension = providerPackage(provider);
  if (extension) args.push("-e", extension);
  if (usesMcp(role)) args.push("-e", mcpPackage);
  if (role === "side") args.push("-e", webSearchPackage);
  if (copyMessageRoles.has(role) && !callerCopyMessage)
    args.push("-e", copyMessagePackage);
  args.push(
    "-e",
    join(directory, "enforcement.ts"),
    "--tools",
    allowedTools(role).join(","),
  );
  return { contract, args, question };
}

function prepare(argv: string[]) {
  const launch = launchArguments(argv);
  const workflow = resolve(
    directory,
    "../../skills/herdr-orchestration/references/workflow.md",
  );
  accessSync(join(directory, "enforcement.ts"), constants.R_OK);
  if (!readFileSync(workflow, "utf8").trim())
    throw new Error("Mandatory Pi workflow is empty");
  const env: NodeJS.ProcessEnv = {
    ...launchEnvironment(launch.contract.provider),
    AX_PI_CONTRACT: JSON.stringify(launch.contract),
    AX_PI_WORKFLOW_FILE: workflow,
  };
  if (launch.contract.role === "side") {
    // Without its config the package would search with the conversation model.
    accessSync(webSearchConfig, constants.R_OK);
    env.PI_WEB_SEARCH_CONFIG = webSearchConfig;
    if (launch.question) env[sideQuestionVariable] = launch.question;
  }
  return { ...launch, env };
}

// `tab.new` takes no labels, so a side session labels its own terminal; a failure does not stop it.
function labelSideTerminal(env: NodeJS.ProcessEnv): void {
  const terminal = env.HC_TERMINAL_ID?.trim();
  if (terminal)
    spawnSync("hc", ["label", terminal, "ax.role=side"], {
      env,
      stdio: "ignore",
      timeout: 5000,
    });
}

// Interactive Pi owns the herdr-core terminal; the launcher only enforces the adapter handshake and relays signals.
export function launch(argv: string[]): void {
  const { contract, args, env } = prepare(argv);
  if (contract.role === "side") labelSideTerminal(env);
  const child = spawn("pi", args, {
    env,
    stdio: ["inherit", "inherit", "inherit", "pipe"],
  });
  let ready = false;
  let failed = false;
  const timer = setTimeout(
    () => fail("Mandatory Pi adapter initialization timed out"),
    60_000,
  );
  function fail(message: string): void {
    if (failed) return;
    failed = true;
    clearTimeout(timer);
    process.stderr.write(`${message}\n`);
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), 1000).unref();
    process.exitCode = 78;
  }
  const handshake = child.stdio[3];
  if (!handshake || !("readable" in handshake))
    throw new Error("Pi handshake channel unavailable");
  createInterface({ input: handshake }).on("line", (line) => {
    if (failed || ready) return;
    try {
      const message = JSON.parse(line);
      if (message.ready !== true || message.nonce !== contract.nonce)
        throw new Error("Invalid handshake");
      ready = true;
      clearTimeout(timer);
    } catch {
      fail("Mandatory Pi adapter initialization failed");
    }
  });
  child.on("error", () => fail("Could not start managed Pi"));
  child.on("exit", (code, signal) => {
    clearTimeout(timer);
    if (!ready && !failed)
      fail("Pi exited without mandatory adapter initialization");
    process.exitCode = failed ? 78 : (code ?? (signal ? 1 : 0));
  });
  // The terminal delivers Ctrl+C to Pi directly; hangup and termination are relayed.
  process.on("SIGINT", () => {});
  for (const signal of ["SIGHUP", "SIGTERM"] as const)
    process.on(signal, () => child.kill(signal));
}

if (import.meta.main) {
  try {
    launch(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 78;
  }
}
