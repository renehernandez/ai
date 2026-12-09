import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { main } from "./nitro-feedback-gate.ts";

export function runNitroGateCli(
  command: string,
  content = "",
  transport: "file" | "stdin" = "file",
) {
  if (transport === "stdin" || !content) return runNitroGate(command, content);
  const directory = mkdtempSync(join(tmpdir(), "nitro-feedback-gate-"));
  try {
    const path = join(directory, "input.yaml");
    writeFileSync(path, content, "utf8");
    return runGate([command, "--file", path], "");
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

export function runNitroGate(command: string, content = "") {
  return runGate([command], content);
}

function runGate(args: string[], content: string) {
  let stdout = "";
  let stderr = "";
  const status = main(args, {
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
