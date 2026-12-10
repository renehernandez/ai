import {
  chmodSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  isPlainObject,
  parseJsonDocument,
  valueAtPath,
} from "./json-config.ts";
import { hashPath } from "./source-snapshot.ts";
import type { TransactionOperationInput } from "./transaction-engine.ts";

const app = ".config/herdr-app";
const templates = ".config/herdr-core/templates";
// The exact JSON values managed at the cutover base, not just their key names.
const launch = [
  "sh",
  "-c",
  'exec node "$HOME/.agents/hooks/pi/launch.ts" planner',
];
const shortcuts = {
  "cmd-k cmd-p": "mod.open:projects-edit",
  "cmd-k cmd-s": "projects.new_space",
  "cmd-n": { command: "space.new", args: { argv: launch } },
};

export function stageHerdrRetirement(home: string, staging: string) {
  const operations: TransactionOperationInput[] = [];
  const notes: string[] = [];

  function inspect(path: string, directory: boolean) {
    const parts = path.split("/");
    let target = home;
    for (const [index, part] of parts.entries()) {
      target = join(target, part);
      const stats = lstatSync(target, { throwIfNoEntry: false });
      if (!stats) return;
      const last = index === parts.length - 1;
      if (!(last && !directory ? stats.isFile() : stats.isDirectory())) {
        notes.push(`Kept ~/${path}: unexpected path type`);
        return;
      }
      if (last) return { target, stats };
    }
  }

  function retireJson(
    path: string,
    parentPath: string[],
    entries: Record<string, unknown>,
    pruneEmptyParent = false,
  ): void {
    const observed = inspect(path, false);
    if (!observed) return;
    const { target, stats } = observed;
    const expectedPreviousHash = hashPath(target);
    const original = readFileSync(target, "utf8");
    let parsed: Record<string, unknown>;
    try {
      parsed = parseJsonDocument(original, target);
    } catch {
      notes.push(`Kept ~/${path}: invalid JSON`);
      return;
    }
    const owner = valueAtPath(parsed, parentPath.slice(0, -1)).value;
    const name = parentPath[parentPath.length - 1];
    if (!isPlainObject(owner) || !Object.hasOwn(owner, name)) return;
    const parent = owner[name];
    if (!isPlainObject(parent)) return;
    let changed = false;
    for (const [key, expected] of Object.entries(entries)) {
      if (!Object.hasOwn(parent, key)) continue;
      if (!isDeepStrictEqual(parent[key], expected)) {
        notes.push(
          `Kept ~/${path} ${[...parentPath, key].join(".")}: user-changed value`,
        );
        continue;
      }
      delete parent[key];
      changed = true;
    }
    if (!changed) return;
    if (pruneEmptyParent && Object.keys(parent).length === 0)
      delete owner[name];
    const candidatePath = join(
      staging,
      `retired-config-${operations.length}.json`,
    );
    const mode = stats.mode & 0o777;
    writeFileSync(candidatePath, `${JSON.stringify(parsed, null, 2)}\n`, {
      mode,
    });
    chmodSync(candidatePath, mode);
    operations.push({
      path: target,
      asset: `retired config ${path}`,
      candidatePath,
      expectedPreviousHash,
    });
  }

  function retirePath(path: string): void {
    const observed = inspect(path, false);
    if (observed)
      operations.push({
        path: observed.target,
        asset: `retired config ${path}`,
        delete: true,
        expectedPreviousHash: hashPath(observed.target),
      });
  }

  function retireMod(name: string, extraFile: string): void {
    const path = `${app}/mods/${name}`;
    const observed = inspect(path, true);
    if (!observed) return;
    const expectedPreviousHash = hashPath(observed.target);
    const owned = new Set([
      "LICENSE",
      "main.js",
      "mod.json",
      "model.js",
      extraFile,
      // Herdr generates these files in each mod folder.
      "jsconfig.json",
      "gpui-kit.d.ts",
      "herdr.d.ts",
    ]);
    const entries = readdirSync(observed.target, { withFileTypes: true });
    if (entries.every((entry) => entry.isFile() && owned.has(entry.name))) {
      operations.push({
        path: observed.target,
        asset: `retired config ${path}`,
        delete: true,
        expectedPreviousHash,
      });
      return;
    }
    notes.push(`Kept ~/${path}: contains files AX did not install`);
    for (const file of owned) retirePath(`${path}/${file}`);
  }

  retireJson(`${app}/keys.json`, ["global"], shortcuts);
  retireJson(`${app}/programs.json`, ["programs", "pi"], { run: launch }, true);
  retireMod("projects", "trust.js");
  retireMod("projects-edit", "edit.js");
  retirePath(`${app}/layouts/projects.json`);
  const templateDirectory = inspect(templates, true);
  if (templateDirectory)
    for (const name of readdirSync(templateDirectory.target).sort())
      if (/^ax-[a-z0-9.-]+\.md$/u.test(name))
        retirePath(`${templates}/${name}`);
  return { operations, notes };
}
