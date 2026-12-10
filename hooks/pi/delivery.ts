import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { waitHosted } from "./delivery-wait.ts";

const usage = `node delivery.ts wait <artifact-url> <head> <required|not-required|none> --policy '<evidence>' --deadline <ISO timestamp> [--resume-at <ISO timestamp>] [--reviewer nitro|genie --bot <login>] [--draft] [--target <merged-branch>]
node delivery.ts problem '<short non-sensitive description>'`;

export async function logProblem(root: string, problem: string) {
  const text = problem.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim();
  if (!text || text.length > 1000)
    throw new Error("Give one short non-sensitive problem description");
  await mkdir(root, { recursive: true, mode: 0o700 });
  const path = join(root, "problems.log");
  await appendFile(path, `${new Date().toISOString()} ${text}\n`, {
    mode: 0o600,
  });
  return { logged: path };
}

const cliIo = { env: process.env, out: console.log, err: console.error };

export async function main(args: string[], io = cliIo): Promise<number> {
  try {
    await execute(args, io);
    return 0;
  } catch (error) {
    io.err((error as Error).message);
    return 1;
  }
}

async function execute(args: string[], { env, out, err }: typeof cliIo) {
  if (args[0] === "--help" || !args.length) return out(usage);
  const {
    positionals: [command, ...params],
    values,
  } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      policy: { type: "string" },
      reviewer: { type: "string" },
      bot: { type: "string" },
      deadline: { type: "string" },
      "resume-at": { type: "string" },
      draft: { type: "boolean" },
      target: { type: "string" },
    },
  });
  if (command === "wait") {
    if (params.length !== 3 || !values.policy || !values.deadline)
      throw new Error(usage);
    const [artifactUrl, head, ciPolicy] = params;
    if (
      values.target &&
      (ciPolicy !== "required" || values.reviewer || values.draft)
    )
      throw new Error(
        "Target pipeline observation requires CI and no source reviewer or draft flag",
      );
    return out(
      JSON.stringify(
        await waitHosted(
          {
            artifactUrl,
            head,
            ciPolicy: ciPolicy as "required" | "not-required" | "none",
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
          { line: err },
        ),
      ),
    );
  }
  if (command === "problem") {
    if (Object.keys(values).length)
      throw new Error("Unexpected option for problem");
    if (params.length !== 1) throw new Error(usage);
    const state = join(
      env.XDG_STATE_HOME || join(homedir(), ".local/state"),
      "ax",
    );
    return out(JSON.stringify(await logProblem(state, params[0])));
  }
  throw new Error(usage);
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
