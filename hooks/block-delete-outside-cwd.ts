import { existsSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  basename,
  isShellCommandFlag,
  SHELLS,
  tokenize,
  unwrap,
} from "./shell-command.ts";

type BlockReason = {
  operation: string;
  target: string;
  detail: string;
};

const DELETE_COMMANDS = new Set(["rm", "rmdir", "unlink"]);
const FIND_ACTIONS = new Set(["-delete", "-exec", "-execdir", "-ok", "-okdir"]);
const hasFindAction = (words: ShellWord[]) =>
  words.some((word) => FIND_ACTIONS.has(word.value));

function pathWithin(path: string, root: string): boolean {
  const rel = relative(root, path);
  return (
    rel === "" ||
    (rel !== ".." &&
      !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`))
  );
}

function existingAncestor(path: string): string {
  let cursor = path;
  while (!existsSync(cursor)) {
    const parent = dirname(cursor);
    if (parent === cursor) return cursor;
    cursor = parent;
  }
  return cursor;
}

function targetBlockReason(
  operation: string,
  target: ShellWord,
  cwd: string,
): BlockReason | undefined {
  if (
    target.dynamic ||
    target.value.startsWith("~") ||
    /[*?[\]{}]/u.test(target.value)
  ) {
    return {
      operation,
      target: target.value || "<dynamic>",
      detail: "the target uses dynamic expansion or globbing",
    };
  }
  const root = resolve(cwd);
  const absolute = isAbsolute(target.value)
    ? resolve(target.value)
    : resolve(root, target.value);
  if (!pathWithin(absolute, root)) {
    return {
      operation,
      target: target.value,
      detail: "the target resolves outside cwd",
    };
  }
  const physicalRoot = existsSync(root) ? realpathSync(root) : root;
  const parent = absolute === root ? root : dirname(absolute);
  const ancestor = existingAncestor(parent);
  const physicalParent = existsSync(ancestor)
    ? realpathSync(ancestor)
    : ancestor;
  if (!pathWithin(physicalParent, physicalRoot)) {
    return {
      operation,
      target: target.value,
      detail: "an existing parent resolves through a symlink outside cwd",
    };
  }
  return undefined;
}

function traversalRootBlockReason(
  operation: string,
  target: ShellWord,
  cwd: string,
): BlockReason | undefined {
  const targetReason = targetBlockReason(operation, target, cwd);
  if (targetReason) return targetReason;
  const root = resolve(cwd);
  const absolute = isAbsolute(target.value)
    ? resolve(target.value)
    : resolve(root, target.value);
  const existing = existingAncestor(absolute);
  const physicalRoot = existsSync(root) ? realpathSync(root) : root;
  const physicalTarget = existsSync(existing)
    ? realpathSync(existing)
    : existing;
  if (!pathWithin(physicalTarget, physicalRoot)) {
    return {
      operation,
      target: target.value,
      detail: "the traversal root resolves through a symlink outside cwd",
    };
  }
  return undefined;
}

function directDeleteReason(
  operation: string,
  args: ShellWord[],
  cwd: string,
): BlockReason | undefined {
  let operands = false;
  for (const argument of args) {
    if (!operands && argument.value === "--") {
      operands = true;
      continue;
    }
    if (!operands && argument.value.startsWith("-")) continue;
    const reason = targetBlockReason(operation, argument, cwd);
    if (reason) return reason;
  }
  return undefined;
}

function findDeleteReason(
  words: ShellWord[],
  cwd: string,
): BlockReason | undefined {
  const deleteIndex = words.findIndex((word) => word.value === "-delete");
  if (deleteIndex === -1) return undefined;
  const args = words.slice(1, deleteIndex);
  if (
    args.some(
      (word) =>
        word.dynamic ||
        word.value === "-L" ||
        word.value === "-H" ||
        word.value === "-follow",
    )
  ) {
    return {
      operation: "find -delete",
      target: "<find expression>",
      detail: "the find traversal is dynamic or follows symlinks",
    };
  }
  let index = 0;
  while (index < args.length) {
    const option = args[index].value;
    if (option === "-P" || /^-O\d+$/u.test(option)) {
      index += 1;
      continue;
    }
    if (option === "-D") {
      index += 2;
      continue;
    }
    if (option === "--") {
      index += 1;
      break;
    }
    if (option === "-files0-from") {
      return {
        operation: "find -delete",
        target: option,
        detail: "file-provided traversal roots prevent containment proof",
      };
    }
    if (option.startsWith("-")) {
      return {
        operation: "find -delete",
        target: option,
        detail: "an unsupported leading find option prevents containment proof",
      };
    }
    break;
  }
  const targets: ShellWord[] = [];
  while (index < args.length) {
    const word = args[index];
    if (
      word.value.startsWith("-") ||
      word.value === "(" ||
      word.value === "!"
    ) {
      break;
    }
    targets.push(word);
    index += 1;
  }
  for (const target of targets.length > 0
    ? targets
    : [{ value: ".", dynamic: false }]) {
    const reason = traversalRootBlockReason("find -delete", target, cwd);
    if (reason) return reason;
  }
  return undefined;
}

function isGitClean(words: ShellWord[]): boolean {
  for (let index = 1; index < words.length; index += 1) {
    const value = words[index].value;
    if (
      [
        "-C",
        "-c",
        "--git-dir",
        "--work-tree",
        "--namespace",
        "--config-env",
      ].includes(value)
    ) {
      index += 1;
    } else if (!value.startsWith("-")) {
      return (
        value === "clean" ||
        (words[index].dynamic &&
          words.slice(index + 1).some((word) => word.value === "clean"))
      );
    }
  }
  return false;
}

function gitCleanReason(
  words: ShellWord[],
  cwd: string,
): BlockReason | undefined {
  let index = 1;
  let effectiveCwd = cwd;
  while (index < words.length && words[index].value !== "clean") {
    const word = words[index];
    if (word.dynamic)
      return {
        operation: "git clean",
        target: "<git options>",
        detail: "the git invocation is dynamic",
      };
    if (word.value === "-C") {
      const directory = words[index + 1];
      if (!directory)
        return {
          operation: "git clean",
          target: "<missing -C directory>",
          detail: "the alternate directory is missing",
        };
      const reason = traversalRootBlockReason("git clean", directory, cwd);
      if (reason) return reason;
      effectiveCwd = resolve(cwd, directory.value);
      index += 2;
      continue;
    }
    if (word.value.startsWith("-C") && word.value.length > 2) {
      const directory = { ...word, value: word.value.slice(2) };
      const reason = traversalRootBlockReason("git clean", directory, cwd);
      if (reason) return reason;
      effectiveCwd = resolve(cwd, directory.value);
      index += 1;
      continue;
    }
    if (word.value === "-c" || word.value.startsWith("--config-env")) {
      return {
        operation: "git clean",
        target: word.value,
        detail: "runtime Git configuration prevents containment proof",
      };
    }
    if (
      word.value.startsWith("--work-tree") ||
      word.value.startsWith("--git-dir")
    ) {
      return {
        operation: "git clean",
        target: word.value,
        detail: "an alternate Git work tree prevents containment proof",
      };
    }
    index += 1;
  }
  if (words[index]?.value !== "clean") return undefined;
  const pathspecs: ShellWord[] = [];
  let operands = false;
  for (const word of words.slice(index + 1)) {
    if (!operands && word.value === "--") {
      operands = true;
      continue;
    }
    if (!operands && word.value.startsWith("-")) continue;
    pathspecs.push(word);
  }
  for (const pathspec of pathspecs.length > 0
    ? pathspecs
    : [{ value: ".", dynamic: false }]) {
    if (pathspec.value.startsWith(":")) {
      return {
        operation: "git clean",
        target: pathspec.value,
        detail: "Git pathspec magic prevents containment proof",
      };
    }
    const reason = targetBlockReason("git clean", pathspec, effectiveCwd);
    if (reason) return reason;
  }
  return undefined;
}

function commandReason(
  words: ShellWord[],
  cwd: string,
  cwdChanged: boolean,
): BlockReason | undefined {
  const unwrapped = unwrap(words);
  if (unwrapped.splitCommand) {
    if (
      unwrapped.splitCommand.dynamic &&
      textContainsDeletion(unwrapped.splitCommand.value)
    ) {
      return {
        operation: "env split-string",
        target: unwrapped.splitCommand.value,
        detail: "the split command is dynamic",
      };
    }
    return evaluateCommand(
      unwrapped.splitCommand.value,
      cwd,
      cwdChanged || unwrapped.ambiguous,
    );
  }
  // xargs takes its targets from stdin, so a deletion under it cannot be proven inside cwd.
  const text = words.map(({ value }) => value).join(" ");
  if (
    words.some(({ value }) => basename(value) === "xargs") &&
    textContainsDeletion(text)
  )
    return {
      operation: "xargs",
      target: "<stdin>",
      detail: "deletion targets arrive on stdin",
    };
  if (unwrapped.words.length === 0) return undefined;
  const executable = basename(unwrapped.words[0].value);
  const deletionBearing =
    DELETE_COMMANDS.has(executable) ||
    (executable === "find" && hasFindAction(unwrapped.words)) ||
    (executable === "git" && isGitClean(unwrapped.words));
  if (!deletionBearing) {
    const substitution = unwrapped.words.find(
      (word) => word.dynamic && substitutionContainsDeletion(word.value),
    );
    if (substitution) {
      return {
        operation: "command substitution",
        target: substitution.value,
        detail: "a nested deletion command is dynamic",
      };
    }
    if (SHELLS.has(executable)) {
      const commandIndex = unwrapped.words.findIndex((word) =>
        isShellCommandFlag(word.value),
      );
      const nested =
        commandIndex === -1 ? undefined : unwrapped.words[commandIndex + 1];
      if (nested && !nested.dynamic)
        return evaluateCommand(
          nested.value,
          cwd,
          cwdChanged || unwrapped.ambiguous,
        );
      if (nested?.dynamic && textContainsDeletion(nested.value)) {
        return {
          operation: `${executable} -c`,
          target: "<dynamic command>",
          detail: "the nested shell command is dynamic",
        };
      }
    }
    return undefined;
  }
  if (unwrapped.ambiguous || cwdChanged) {
    return {
      operation: executable,
      target: "<command context>",
      detail:
        "a wrapper or working-directory change prevents containment proof",
    };
  }
  if (DELETE_COMMANDS.has(executable))
    return directDeleteReason(executable, unwrapped.words.slice(1), cwd);
  if (executable === "find") return findDeleteReason(unwrapped.words, cwd);
  return gitCleanReason(unwrapped.words, cwd);
}

export function evaluateCommand(
  command: string,
  cwd: string,
  cwdChanged = false,
): BlockReason | undefined {
  for (const words of tokenize(command)) {
    const reason = commandReason(words, cwd, cwdChanged);
    if (reason) return reason;
    const executable = basename(unwrap(words).words[0]?.value ?? "");
    if (executable === "cd" || executable === "pushd" || executable === "popd")
      cwdChanged = true;
  }
  return undefined;
}

function containsDeletionCommand(command: string): boolean {
  for (const words of tokenize(command)) {
    const unwrapped = unwrap(words).words;
    const executable = basename(unwrapped[0]?.value ?? "");
    if (
      DELETE_COMMANDS.has(executable) ||
      (executable === "find" && hasFindAction(unwrapped)) ||
      (executable === "git" && unwrapped.some((word) => word.value === "clean"))
    ) {
      return true;
    }
    if (
      SHELLS.has(executable) &&
      unwrapped.some((word) =>
        word.value.includes(" ") ? containsDeletionCommand(word.value) : false,
      )
    ) {
      return true;
    }
  }
  return false;
}

function textContainsDeletion(value: string): boolean {
  return (
    /\b(?:rm|rmdir|unlink)\b/u.test(value) ||
    /\bfind\b[^)`]*\s-(?:delete|exec(?:dir)?|ok(?:dir)?)\b/u.test(value) ||
    /\bgit\b[^)`]*\sclean\b/u.test(value)
  );
}

function substitutionContainsDeletion(value: string): boolean {
  for (const match of value.matchAll(/\$\(([^()]*)\)/gu)) {
    if (containsDeletionCommand(match[1])) return true;
  }
  for (const match of value.matchAll(/`([^`]*)`/gu)) {
    if (containsDeletionCommand(match[1])) return true;
  }
  return false;
}
