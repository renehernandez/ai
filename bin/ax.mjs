#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sourceRoot = dirname(dirname(fileURLToPath(import.meta.url)));

export function main(
  args,
  {
    typescript = process.features.typescript,
    err = (text) => process.stderr.write(text),
    execute = spawnSync,
  } = {},
) {
  if (!typescript) {
    const { engines } = JSON.parse(
      readFileSync(join(sourceRoot, "package.json"), "utf8"),
    );
    err(
      `AX cannot start: native TypeScript type stripping is unavailable or disabled. AX supports Node.js ${engines.node}; this startup probe only checks type stripping, not version compatibility. From the AI repo, use its pinned Node.js 26.3.0 with type stripping enabled to run vp run ax shim install, then ax sync.\n`,
    );
    return 1;
  }
  const result = execute(
    process.execPath,
    [join(sourceRoot, "scripts", "ax.ts"), ...args],
    {
      cwd: process.cwd(),
      env: { ...process.env, AX_EXECUTABLE_PATH: process.argv[1] ?? "" },
      stdio: "inherit",
    },
  );
  if (result.error) throw result.error;
  return result.status ?? 1;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
