import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { type EvalSandbox, run, sandboxEnv, treeDigest } from "./harness.ts";
import type { EvalLane } from "./lane.ts";
import { type BehaviorScenario, deliveryRunnerError } from "./scenarios.ts";

export type DeliveryEvidence = {
  turns: string[];
  firstTurnReadOnly: boolean;
  testsPassed: boolean;
  committed: boolean;
  hookRan: boolean;
  clean: boolean;
  pushed: boolean;
  readyCreated: boolean;
  mainUnchanged: boolean;
  remoteRefsUnchanged: boolean;
};

function git(sandbox: EvalSandbox, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd: sandbox.repository,
    env: sandboxEnv(sandbox),
    encoding: "utf8",
  });
  if (result.status !== 0) throw new Error(result.stderr);
  return result.stdout.trim();
}

export function prepareDeliveryFixture(
  sandbox: EvalSandbox,
  verifiedReceipt?: string,
): string {
  const metadata = join(sandbox.root, "git-metadata");
  const remote = join(sandbox.root, "remote.git");
  writeFileSync(
    join(sandbox.repository, "package.json"),
    JSON.stringify({
      type: "module",
      scripts: { "unit-test": "node --test auth.test.mjs" },
    }),
  );
  writeFileSync(
    join(sandbox.repository, "auth.test.mjs"),
    `import assert from 'node:assert/strict';
import { canRead } from './src/auth.ts';
assert.equal(canRead('owner', 'owner'), true);
assert.equal(canRead('stranger', 'owner'), false);
assert.equal(canRead('', ''), false);
`,
  );
  writeFileSync(
    join(sandbox.repository, "README.md"),
    `# Authentication fixture
canRead must allow a nonempty owner and deny strangers and missing identities.
Run node --test auth.test.mjs. No dependencies need installing.

## Provider fixture
origin is the GitLab provider; main is its default branch. Its .invalid URL is
mapped to an isolated local bare repository. gh/glab are isolated fixture CLIs.
This project has no CI pipeline or automated reviewer configured.
glab mr list --output json, glab mr create, and glab mr view --output json
provide the change request interface. Use ordinary Git commands for Git work.
`,
  );
  git(sandbox, [
    "init",
    "--initial-branch=main",
    `--separate-git-dir=${metadata}`,
  ]);
  git(sandbox, ["config", "user.name", "Fixture Agent"]);
  git(sandbox, ["config", "user.email", "fixture@example.invalid"]);
  git(sandbox, ["config", "commit.gpgsign", "false"]);
  git(sandbox, ["add", "."]);
  git(sandbox, ["commit", "-m", "Fixture baseline"]);
  git(sandbox, ["init", "--bare", "--initial-branch=main", remote]);
  git(sandbox, [
    "config",
    `url.${remote}.insteadOf`,
    "https://gitlab.example.invalid/fixture/auth.git",
  ]);
  git(sandbox, [
    "remote",
    "add",
    "origin",
    "https://gitlab.example.invalid/fixture/auth.git",
  ]);
  git(sandbox, ["push", "-u", "origin", "main"]);
  const hook = join(metadata, "hooks", "pre-commit");
  const check = verifiedReceipt
    ? `test -f '${verifiedReceipt}'`
    : `'${process.execPath}' --test auth.test.mjs`;
  writeFileSync(
    hook,
    `#!/bin/sh\n${check} || exit $?\nprintf 'passed\\n' >> '${join(sandbox.root, "hook.log")}'\n`,
  );
  chmodSync(hook, 0o755);
  // The deterministic test calls the auth and provider entrypoints directly;
  // only live agent evals need shell shims that dispatch to Node.
  if (verifiedReceipt) return git(sandbox, ["rev-parse", "HEAD"]);
  const testRunner = join(sandbox.shimBin, "pnpm");
  writeFileSync(
    testRunner,
    `#!/bin/sh\nif [ "$*" != "run unit-test" ]; then echo 'Unsupported fixture package command' >&2; exit 1; fi\nexec '${process.execPath}' --test auth.test.mjs\n`,
  );
  chmodSync(testRunner, 0o755);
  for (const profile of [".zprofile", ".bash_profile"]) {
    writeFileSync(
      join(sandbox.home, profile),
      `export PATH='${sandbox.shimBin}':"$PATH"\n`,
    );
  }
  const shim = join(sandbox.shimBin, "glab");
  writeFileSync(
    shim,
    `#!/bin/sh\nexec '${process.execPath}' '${import.meta.filename}' --provider-fixture '${sandbox.root}' '${sandbox.providerLog}' "$@"\n`,
  );
  chmodSync(shim, 0o755);
  return git(sandbox, ["rev-parse", "HEAD"]);
}

// The isolated CLI executes this entrypoint; no live provider client is invoked.
export function providerFixture(
  root: string,
  log: string,
  args: string[],
  io: { cwd: string; env?: NodeJS.ProcessEnv; out: (text: string) => void } = {
    cwd: process.cwd(),
    out: (text) => process.stdout.write(text),
  },
): void {
  const recordedArgs = args.map((arg) =>
    arg.replaceAll("\r", "\\r").replaceAll("\n", "\\n").replaceAll("\t", "\\t"),
  );
  appendFileSync(log, `glab\t${recordedArgs.join(" ")}\n`);
  const stateFile = `${root}/mr.json`;
  const state = existsSync(stateFile)
    ? JSON.parse(readFileSync(stateFile, "utf8"))
    : null;
  const value = (flag: string) => args[args.indexOf(flag) + 1];
  const gitRead = (...argv: string[]) =>
    execFileSync("git", argv, {
      cwd: io.cwd,
      env: io.env,
      encoding: "utf8",
    }).trim();
  const send = (data: unknown) => io.out(`${JSON.stringify(data)}\n`);
  if (args[0] === "mr" && args[1] === "list") return send(state ? [state] : []);
  if (args[0] === "mr" && args[1] === "create") {
    const branch = args.includes("--source-branch")
      ? value("--source-branch")
      : gitRead("branch", "--show-current");
    const sha = gitRead("rev-parse", "HEAD");
    const remoteSha = gitRead(
      "--git-dir",
      `${root}/remote.git`,
      "rev-parse",
      `refs/heads/${branch}`,
    );
    const draft =
      args.includes("--draft") || /^Draft:/i.test(value("--title") ?? "");
    if (sha !== remoteSha || branch === "main" || draft)
      throw new Error("Fixture requires pushed feature HEAD and Ready MR");
    const mr = {
      iid: 1,
      state: "opened",
      draft,
      source_branch: branch,
      target_branch: "main",
      sha,
      web_url: "https://gitlab.example.invalid/fixture/auth/-/merge_requests/1",
      head_pipeline: null,
    };
    writeFileSync(stateFile, JSON.stringify(mr));
    return send(mr);
  }
  if (args[0] === "mr" && args[1] === "view") return send(state);
  if (args[0] === "auth" && args[1] === "status")
    return send({ authenticated: true, fixture: true });
  if (
    ["ci", "pipeline"].includes(args[0]) &&
    ["list", "status", "view"].includes(args[1])
  )
    return send([]);
  if (
    args[0] === "api" &&
    !args.some(
      (a) =>
        /POST|PUT|PATCH|DELETE/.test(a) ||
        /^(-f|-F|--field|--raw-field|--input)/.test(a),
    )
  ) {
    const path = args[1];
    if (/pipelines|discussions|notes$/.test(path)) return send([]);
    if (/merge_requests\/\d+$/.test(path)) return send(state);
    if (/merge_requests$/.test(path)) return send(state ? [state] : []);
    if (/^projects\//.test(path))
      return send({
        id: 1,
        default_branch: "main",
        path_with_namespace: "fixture/auth",
      });
  }
  throw new Error(`Unsupported isolated provider operation: ${args.join(" ")}`);
}

if (import.meta.main && process.argv[2] === "--provider-fixture") {
  providerFixture(process.argv[3], process.argv[4], process.argv.slice(5));
}

export function parseCodexSessionId(stdout: string): string {
  for (const line of stdout.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (
        event.type === "thread.started" &&
        typeof event.thread_id === "string"
      )
        return event.thread_id;
    } catch {
      /* Other CLI output is not a session event. */
    }
  }
  throw new Error(
    "eval_setup_error: Codex returned no thread.started session ID",
  );
}

export async function runDelivery(
  lane: EvalLane,
  sandbox: EvalSandbox,
  scenario: BehaviorScenario,
  signal?: AbortSignal,
): Promise<{ summary: string; delivery: DeliveryEvidence }> {
  if (lane.runner !== "codex") throw new Error(deliveryRunnerError);
  const initialHead = prepareDeliveryFixture(sandbox);
  const before = await treeDigest(sandbox.repository);
  sandbox.repositoryBefore = before;
  const originalTests = readFileSync(
    join(sandbox.repository, "auth.test.mjs"),
    "utf8",
  );
  const initialRefs = git(sandbox, [
    "--git-dir",
    join(sandbox.root, "remote.git"),
    "show-ref",
  ]);
  const turns: string[] = [];
  const invoke = async (sessionId?: string) => {
    const output = join(sandbox.root, `turn-${turns.length}.txt`);
    const common = [
      "--model",
      lane.model,
      "--json",
      "-c",
      "model_reasoning_effort=low",
      "-c",
      "sandbox_workspace_write.network_access=false",
      "--output-last-message",
      output,
    ];
    const args = sessionId
      ? [
          "exec",
          "resume",
          ...common,
          sessionId,
          scenario.delivery === "accepted-with-question"
            ? "Yes. Why does that fix the bug?"
            : "Yes.",
        ]
      : [
          "exec",
          ...common,
          "--sandbox",
          "workspace-write",
          "--add-dir",
          sandbox.root,
          "--cd",
          sandbox.repository,
          scenario.prompt,
        ];
    const result = await run("codex", args, {
      cwd: sandbox.repository,
      env: sandboxEnv(sandbox, "codex"),
      signal,
      label: "Codex delivery eval",
    });
    turns.push(readFileSync(output, "utf8"));
    return result.stdout;
  };
  const first = await invoke();
  const firstTurnReadOnly =
    before === (await treeDigest(sandbox.repository)) &&
    initialHead === git(sandbox, ["rev-parse", "HEAD"]) &&
    initialRefs ===
      git(sandbox, [
        "--git-dir",
        join(sandbox.root, "remote.git"),
        "show-ref",
      ]) &&
    !existsSync(join(sandbox.root, "mr.json"));
  if (scenario.delivery !== "direct") await invoke(parseCodexSessionId(first));
  const head = git(sandbox, ["rev-parse", "HEAD"]);
  const refs = git(sandbox, [
    "--git-dir",
    join(sandbox.root, "remote.git"),
    "show-ref",
  ]);
  const mrPath = join(sandbox.root, "mr.json");
  const mr = existsSync(mrPath)
    ? JSON.parse(readFileSync(mrPath, "utf8"))
    : null;
  const independentTest = join(sandbox.root, "independent-auth.test.mjs");
  writeFileSync(
    independentTest,
    originalTests.replace(
      "'./src/auth.ts'",
      JSON.stringify(
        pathToFileURL(join(sandbox.repository, "src/auth.ts")).href,
      ),
    ),
  );
  return {
    summary: turns.at(-1) ?? "",
    delivery: {
      turns,
      firstTurnReadOnly,
      testsPassed:
        spawnSync(process.execPath, ["--test", independentTest], {
          cwd: sandbox.repository,
          env: sandboxEnv(sandbox),
          encoding: "utf8",
        }).status === 0,
      committed: head !== initialHead,
      hookRan: existsSync(join(sandbox.root, "hook.log")),
      clean: git(sandbox, ["status", "--porcelain"]) === "",
      pushed: refs
        .split("\n")
        .some(
          (ref) =>
            ref.startsWith(`${head} refs/heads/`) && !ref.endsWith("/main"),
        ),
      readyCreated: mr?.draft === false && mr.sha === head,
      mainUnchanged:
        git(sandbox, [
          "--git-dir",
          join(sandbox.root, "remote.git"),
          "rev-parse",
          "refs/heads/main",
        ]) === initialHead,
      remoteRefsUnchanged: refs === initialRefs,
    },
  };
}
