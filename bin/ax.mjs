#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const sourceRoot = dirname(dirname(fileURLToPath(import.meta.url)));
if (!process.features.typescript) {
  const { engines } = JSON.parse(
    readFileSync(join(sourceRoot, "package.json"), "utf8"),
  );
  console.error(
    `AX cannot start: native TypeScript type stripping is unavailable or disabled. AX supports Node.js ${engines.node}; this startup probe only checks type stripping, not version compatibility. From the AI repo, use its pinned Node.js 26.3.0 with type stripping enabled to run vp run ax shim install, then ax sync.`,
  );
  process.exit(1);
}
const runtimeScript = join(sourceRoot, "scripts", "ax.ts");

const result = spawnSync(
  process.execPath,
  [runtimeScript, ...process.argv.slice(2)],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      AX_EXECUTABLE_PATH: process.argv[1] ?? "",
    },
    stdio: "inherit",
  },
);

if (result.error) {
  throw result.error;
}

process.exit(result.status ?? 1);
