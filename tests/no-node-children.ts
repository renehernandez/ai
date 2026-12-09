import childProcess from "node:child_process";
import {
  accessSync,
  closeSync,
  constants,
  openSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, delimiter, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const node = /^(?:node(?:js|\d[\d.]*)?)(?:\.exe)?$/iu;
const executable = realpathSync(process.execPath);

function resolveTarget(
  command: string,
  cwd: string,
  path: string,
): string | undefined {
  const candidates = command.includes("/")
    ? [resolve(cwd, command)]
    : path.split(delimiter).map((dir) => resolve(cwd, dir, command));
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return realpathSync(candidate);
    } catch {
      // Continue PATH lookup, or let the real spawn report ENOENT.
    }
  }
}

function isNodeTarget(path: string): boolean {
  if (path === executable) return true;
  let fd: number | undefined;
  try {
    fd = openSync(path, "r");
    const buffer = Buffer.alloc(512);
    const firstLine = buffer
      .subarray(0, readSync(fd, buffer))
      .toString("utf8")
      .split("\n", 1)[0];
    if (!firstLine.startsWith("#!")) return node.test(basename(path));
    return firstLine
      .slice(2)
      .trim()
      .split(/\s+/u)
      .some((word) => node.test(basename(word)));
  } catch {
    return false;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function forbid(target: string): never {
  throw new Error(`Node child process forbidden in tests: ${target}`);
}

// This guards direct calls, not subprocesses started from Git hooks or shells.
for (const method of [
  "execFile",
  "execFileSync",
  "spawn",
  "spawnSync",
] as const) {
  const original = childProcess[method] as (...params: unknown[]) => unknown;
  const wrap =
    (invoke: typeof original) =>
    (command: string, ...rest: unknown[]) => {
      const options = rest[Array.isArray(rest[0]) ? 1 : 0] as
        | { cwd?: string | URL; env?: NodeJS.ProcessEnv }
        | undefined;
      const cwd =
        options?.cwd instanceof URL
          ? fileURLToPath(options.cwd)
          : (options?.cwd ?? process.cwd());
      const target = resolveTarget(
        command,
        cwd,
        options?.env
          ? (options.env.PATH ?? "/usr/bin:/bin")
          : (process.env.PATH ?? "/usr/bin:/bin"),
      );
      if (target && isNodeTarget(target)) forbid(command);
      return invoke(command, ...rest);
    };
  const guarded = wrap(original);
  if (method === "execFile")
    Object.defineProperty(guarded, promisify.custom, {
      value: wrap(promisify(original)),
    });
  Object.assign(childProcess, { [method]: guarded });
}
childProcess.fork = (modulePath) => forbid(String(modulePath));
syncBuiltinESMExports();
