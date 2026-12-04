import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "./nitro-feedback-gate.ts";

const gateScript =
  "skills/nitro-review-feedback/scripts/nitro-feedback-gate.ts";
const executeGate = spawnSync;

export function runNitroGateCli(
  command: string,
  content = "",
  transport: "file" | "stdin" = "file",
): SpawnSyncReturns<string> {
  if (transport === "stdin") {
    return executeGate(
      process.execPath,
      [...process.execArgv, gateScript, command],
      {
        encoding: "utf8",
        input: content,
      },
    );
  }
  // Run the documented --file command from the checkout, where pnpm resolves tsx.
  const args = ["exec", "tsx", gateScript, command];
  const directory = content
    ? mkdtempSync(join(tmpdir(), "nitro-feedback-gate-"))
    : undefined;
  try {
    if (directory) {
      const path = join(directory, "input.yaml");
      writeFileSync(path, content, "utf8");
      args.push("--file", path);
    }
    return executeGate("pnpm", args, {
      cwd: process.cwd(),
      encoding: "utf8",
    });
  } finally {
    if (directory) rmSync(directory, { force: true, recursive: true });
  }
}

export function runNitroGate(command: string, content = "") {
  let stdout = "";
  let stderr = "";
  const status = main([command], {
    out: (text) => {
      stdout += text;
    },
    err: (text) => {
      stderr += text;
    },
    readStdin: () => content,
  });
  return { status, stdout, stderr };
}
