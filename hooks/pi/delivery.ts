import { appendFile, mkdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { cleanup } from "./delivery-cleanup.ts";
import {
  followUp,
  git,
  hooks,
  requireThat,
  run,
  start,
  stateRoot,
} from "./delivery-session.ts";
import { waitHosted } from "./delivery-wait.ts";
import { parseContract } from "./policy.ts";

const usage = `node delivery.ts start <implementer|reviewer> '<brief>' [--route <family:effort>] [--head <oid> --base <oid>]
node delivery.ts follow-up <terminal> '<brief>'
node delivery.ts follow-up <terminal> --assignment <id>  # observe without sending
# start, follow-up and wait observe in 15-second slices; on working or waiting, observe again
# on quiet with no reply, check the same assignment once more; if still quiet, report unconfirmed delivery and stop
node delivery.ts wait <artifact-url> <head> <required|not-required|none> --policy '<evidence>' --deadline <ISO timestamp> [--resume-at <ISO timestamp>] [--reviewer nitro|genie --bot <login>] [--draft] [--target <merged-branch>]
node delivery.ts cleanup <worktree> <branch> <head> <space> --tab <id> [--tab <id> ...] --authorized '<user authorization>'  # user shell outside target space/worktree
node delivery.ts problem '<short non-sensitive description>'`;

export async function logProblem(root: string, problem: string) {
  const text = problem.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  requireThat(
    text && text.length <= 1000,
    "Give one short non-sensitive problem description",
  );
  await mkdir(root, { recursive: true, mode: 0o700 });
  const path = join(root, "problems.log");
  await appendFile(path, `${new Date().toISOString()} ${text}\n`, {
    mode: 0o600,
  });
  return { logged: path };
}

const cliIo = { env: process.env, out: console.log, err: console.error, run };

export async function main(args: string[], io = cliIo): Promise<number> {
  try {
    await execute(args, io);
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

async function execute(args: string[], { env, out, err, run }: typeof cliIo) {
  if (args[0] === "--help" || !args.length) return out(usage);
  const {
    positionals: [command, ...params],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      route: { type: "string" },
      assignment: { type: "string" },
      head: { type: "string" },
      base: { type: "string" },
      policy: { type: "string" },
      reviewer: { type: "string" },
      bot: { type: "string" },
      deadline: { type: "string" },
      "resume-at": { type: "string" },
      draft: { type: "boolean" },
      target: { type: "string" },
      tab: { type: "string", multiple: true },
      authorized: { type: "string" },
    },
  });
  const contract = env.AX_PI_CONTRACT?.trim();
  const role = contract ? parseContract(JSON.parse(contract)).role : undefined;
  const cwd = await realpath(process.cwd());
  const context = {
    cwd,
    caller: env.HC_TERMINAL_ID?.trim() ?? "",
    run,
    directory: hooks,
    state: stateRoot(),
    line: err,
  };
  const assertFlags = (...allowed: string[]) =>
    requireThat(
      Object.keys(values).every((flag) => allowed.includes(flag)),
      `Unexpected option for ${command}`,
    );
  const [a, b, c, d] = params;
  if (command === "start" || command === "follow-up") {
    requireThat(
      !context.caller || role,
      "Herdr dispatch requires the managed Pi role contract",
    );
    requireThat(
      role === undefined ||
        ["planner", "orchestrator", "worker"].includes(role),
      "This role cannot dispatch or send follow-ups",
    );
    const canAssignImplementer = role === undefined || role === "orchestrator";
    requireThat(
      command !== "start" || a !== "implementer" || canAssignImplementer,
      "Only the Standard orchestrator starts an implementer",
    );
    requireThat(
      (await realpath(await git(run, cwd, "rev-parse", "--show-toplevel"))) ===
        cwd,
      "Start sessions from the worktree root",
    );
    if (command === "start") {
      assertFlags("route", "head", "base");
      requireThat(params.length === 2, usage);
      return out(
        JSON.stringify(
          await start(context, {
            role: a,
            brief: b,
            route: values.route,
            head: values.head,
            base: values.base,
          }),
        ),
      );
    }
    assertFlags("assignment");
    requireThat(
      values.assignment === undefined
        ? params.length === 2
        : params.length === 1,
      usage,
    );
    return out(
      JSON.stringify(
        await followUp(
          context,
          a,
          values.assignment === undefined
            ? { brief: b }
            : { assignment: values.assignment },
          { canAssignImplementer },
        ),
      ),
    );
  }
  if (command === "wait") {
    assertFlags(
      "policy",
      "reviewer",
      "bot",
      "deadline",
      "resume-at",
      "draft",
      "target",
    );
    requireThat(params.length === 3 && values.policy && values.deadline, usage);
    requireThat(
      !values.target || (c === "required" && !values.reviewer && !values.draft),
      "Target pipeline observation requires CI and no source reviewer or draft flag",
    );
    return out(
      JSON.stringify(
        await waitHosted(
          {
            artifactUrl: a,
            head: b,
            ciPolicy: c as "required" | "not-required" | "none",
            policyEvidence: values.policy,
            reviewer: values.reviewer as "nitro" | "genie" | undefined,
            botLogin: values.bot,
            deadline: Date.parse(values.deadline),
            resumeAt: values["resume-at"]
              ? Date.parse(values["resume-at"])
              : undefined,
            target: values.target,
            draft: values.draft,
          },
          { line: context.line },
        ),
      ),
    );
  }
  if (command === "cleanup") {
    assertFlags("tab", "authorized");
    requireThat(
      !role,
      "Cleanup runs from a user shell outside the target Herdr space and worktree",
    );
    requireThat(params.length === 4 && values.tab && values.authorized, usage);
    return out(
      JSON.stringify(
        await cleanup(context, {
          cwd: a,
          branch: b,
          head: c,
          space: d,
          tabs: values.tab,
          authorization: values.authorized,
        }),
      ),
    );
  }
  if (command === "problem") {
    assertFlags();
    requireThat(params.length === 1, usage);
    return out(JSON.stringify(await logProblem(context.state, a)));
  }
  throw new Error(usage);
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
