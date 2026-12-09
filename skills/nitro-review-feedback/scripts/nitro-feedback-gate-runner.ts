import { type SpawnSyncReturns, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "./nitro-feedback-gate.ts";

const gateScript = join(import.meta.dirname, "nitro-feedback-gate.ts");

export function runNitroGateCli(
  command: string,
  content = "",
  transport: "file" | "stdin" = "file",
): SpawnSyncReturns<string> {
  if (transport === "stdin") {
    return spawnSync(process.execPath, [gateScript, command], {
      encoding: "utf8",
      input: content,
    });
  }
  const args = [gateScript, command];
  const directory = content
    ? mkdtempSync(join(tmpdir(), "nitro-feedback-gate-"))
    : undefined;
  try {
    if (directory) {
      const path = join(directory, "input.yaml");
      writeFileSync(path, content, "utf8");
      args.push("--file", path);
    }
    return spawnSync(process.execPath, args, {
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
