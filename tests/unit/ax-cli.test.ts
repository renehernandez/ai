import assert from "node:assert/strict";
import test from "node:test";
import { createProgram, main } from "../../scripts/ax.ts";
import { cliOutput } from "../fixtures/cli.ts";

type Parsed = {
  scope?: string;
  command: string;
  configPath: string;
  runtimeRoot?: string;
  profile?: string;
  recoveryFile?: string;
  contextFile?: string;
};

function parse(args: string[]): Parsed[] {
  const parsed: Parsed[] = [];
  const program = createProgram((input) => parsed.push(input), cliOutput());
  program.parse(["node", "ax", ...args], { from: "node" });
  return parsed;
}

function parseError(args: string[]): Error {
  const program = createProgram(() => undefined, cliOutput());
  try {
    program.parse(["node", "ax", ...args], { from: "node" });
  } catch (error) {
    assert.ok(error instanceof Error);
    return error;
  }
  assert.fail("Expected command parsing to fail");
}

test("AX main captures subcommand usage errors and returns status 1", (t) => {
  const exit = t.mock.method(process, "exit", () =>
    assert.fail("main must not exit the process"),
  );
  for (const args of [
    ["sync", "--bogus"],
    ["openspec", "sync", "--bogus"],
    ["shim"],
  ]) {
    const io = cliOutput();
    assert.equal(main(args, io), 1);
    assert.equal(io.result.stdout, "");
    assert.match(
      io.result.stderr,
      args[0] === "shim" ? /Usage: ax shim/ : /unknown option '--bogus'/,
    );
  }
  assert.equal(exit.mock.callCount(), 0);
});

test("AX main captures subcommand help and returns status 0", (t) => {
  const exit = t.mock.method(process, "exit", () =>
    assert.fail("main must not exit the process"),
  );
  for (const [args, usage] of [
    [["sync", "--help"], /Usage: ax sync/],
    [["openspec", "sync", "--help"], /Usage: ax openspec sync/],
  ] as const) {
    const io = cliOutput();
    assert.equal(main([...args], io), 0);
    assert.match(io.result.stdout, usage);
    assert.equal(io.result.stderr, "");
  }
  assert.equal(exit.mock.callCount(), 0);
});

test("AX exposes sync/status/validate surfaces and keeps workflow commands absent", () => {
  const program = createProgram(() => undefined);
  const help = program.helpInformation();
  assert.match(help, /sync/);
  assert.match(help, /status/);
  assert.match(help, /validate/);
  assert.doesNotMatch(help, /\binstall\b/);
  assert.doesNotMatch(help, /\bupdate\b/);
  assert.doesNotMatch(help, /\bcommit\b/);
  assert.doesNotMatch(help, /review-gate/);
  assert.doesNotMatch(help, /plans artifact/);
});

test("top-level sync accepts one machine profile selection", () => {
  const [parsed] = parse([
    "--config",
    "/tmp/config.json",
    "--runtime-root",
    "/tmp/runtime",
    "sync",
    "--profile",
    "personal",
  ]);
  assert.equal(parsed.command, "sync");
  assert.equal(parsed.scope, undefined);
  assert.equal(parsed.runtimeRoot, "/tmp/runtime");
  assert.equal(parsed.profile, "personal");
  for (const option of [
    "--all-profiles",
    "--policy-profile",
    "--profile-selection-file",
    "--adoption-file",
    "--recovery-file",
  ]) {
    assert.match(
      parseError(["sync", option, "value"]).message,
      /unknown option/,
    );
  }
});

test("scoped runtime sync exposes no ownership or selection flags", () => {
  const error = parseError(["skills", "sync", "--profile", "personal"]);
  assert.match(error.message, /unknown option '--profile'/);
  assert.match(
    parseError(["instructions", "sync", "--adoption-file", "/tmp/adopt.json"])
      .message,
    /unknown option '--adoption-file'/,
  );
  const [parsed] = parse(["instructions", "sync"]);
  assert.equal(parsed.scope, "instructions");
  assert.equal(parsed.command, "sync");
});

test("configs is a scoped managed-tool surface", () => {
  const [parsed] = parse(["configs", "validate"]);
  assert.equal(parsed.scope, "configs");
  assert.equal(parsed.command, "validate");
  assert.match(
    parseError(["configs", "install"]).message,
    /Use ax configs sync/,
  );
});

test("organizational runtime commands are unavailable", () => {
  assert.match(parseError(["agents", "validate"]).message, /unknown command/);
  assert.match(
    parseError(["coordinators", "validate"]).message,
    /unknown command/,
  );
});

test("OpenSpec sync parses convergence and config-review inputs", () => {
  const [parsed] = parse([
    "openspec",
    "sync",
    "--context-file",
    "/tmp/context.md",
    "--review-config",
    "--accept-config-changes",
    "--recovery-file",
    "/tmp/recovery.json",
  ]);
  assert.equal(parsed.scope, "openspec");
  assert.equal(parsed.command, "sync");
  assert.equal(parsed.contextFile, "/tmp/context.md");
  assert.equal(parsed.recoveryFile, "/tmp/recovery.json");
});

test("legacy runtime mutation verbs fail with sync guidance", () => {
  assert.match(parseError(["install"]).message, /Use ax sync/);
  assert.match(parseError(["skills", "update"]).message, /Use ax skills sync/);
  assert.match(
    parseError(["openspec", "install"]).message,
    /Use ax openspec sync/,
  );
});

test("removed workflow commands are unavailable", () => {
  assert.match(
    parseError(["commit", "-m", "message"]).message,
    /unknown command/,
  );
  assert.match(
    parseError(["review-gate", "status"]).message,
    /unknown command/,
  );
  assert.match(
    parseError(["plans", "artifact", "list"]).message,
    /unknown command/,
  );
});
