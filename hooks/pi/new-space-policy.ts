import {
  basename,
  isShellCommandFlag,
  SHELLS,
  type ShellWord,
  tokenize,
  unwrap,
} from "../shell-command.ts";
import {
  packageManagerOptions,
  type PackageManagerOptions,
  packageSubcommand,
} from "./package-manager.ts";

// Script runner options that consume the next word, and those that run inline code instead of a script.
const runnerValueOptions = new Set([
  "--import",
  "--require",
  "-r",
  "--loader",
  "--experimental-loader",
  "--conditions",
  "-C",
]);
const inlineCodeOptions = new Set(["-e", "--eval", "-p", "--print"]);
const newSpaceReadOnly = new Set(["--list", "--help", "-h"]);
const concealing = (value: string) => /[$`]/u.test(value);

// The script word's index after a node or tsx runner's options; undefined for inline code or no script.
function scriptPosition(words: ShellWord[]): number | undefined {
  let index = 1;
  while (index < words.length) {
    const word = words[index];
    if (word.dynamic || !word.value.startsWith("-")) return index;
    if (inlineCodeOptions.has(word.value)) return undefined;
    index +=
      !word.value.includes("=") && runnerValueOptions.has(word.value) ? 2 : 1;
  }
  return undefined;
}

// A tsx subcommand such as `watch` or an unlisted value option shifts the script, so a word naming
// new-space.ts other than the picked one fails closed.
function runnerScriptPosition(words: ShellWord[]): number | undefined {
  const picked = scriptPosition(words);
  const named = words.findIndex(
    (word, index) => index > 0 && basename(word.value) === "new-space.ts",
  );
  return named > 0 && named !== picked ? named : picked;
}

// The shown form when the word at index executes new-space.ts with anything but a read-only argument.
function newSpaceForm(words: ShellWord[], index: number | undefined) {
  const script = index === undefined ? undefined : words[index];
  const name = basename(script?.value ?? "");
  if (!script || concealing(name) || name !== "new-space.ts") return undefined;
  const rest = words.slice((index ?? 0) + 1);
  if (
    rest.length === 1 &&
    !rest[0].dynamic &&
    newSpaceReadOnly.has(rest[0].value)
  )
    return undefined;
  return ["new-space.ts", ...rest.map((word) => word.value || "<dynamic>")]
    .join(" ")
    .trim();
}

// Options npx, npm exec, and pnpm exec or dlx accept before the program word; `-c` and `--call`
// run the rest as one shell command.
const execRunnerOptions: PackageManagerOptions = {
  values: new Set(["--package", "-p"]),
  flags: new Set(["--yes", "-y", "--no", "--quiet", "-q", "--silent", "-s"]),
};
const execShellOptions = new Set(["-c", "--call", "--shell-mode"]);

// A dynamic or unclassified runner option fails closed when a later word names the script.
function execRunnerCreation(words: ShellWord[]): string | undefined {
  const { values, flags } = execRunnerOptions;
  let index = 0;
  while (index < words.length) {
    const word = words[index];
    if (word.value === "--") return newSpaceCreation(words.slice(index + 1));
    if (!word.dynamic && !word.value.startsWith("-"))
      return newSpaceCreation(words.slice(index));
    const [name, attached] = word.value.split(/=(.*)/su);
    if (!word.dynamic && execShellOptions.has(name))
      return walk(
        [attached, ...words.slice(index + 1).map((w) => w.value)]
          .filter((value) => value !== undefined)
          .join(" "),
      );
    if (word.dynamic) break;
    if (attached !== undefined ? values.has(name) : flags.has(word.value))
      index += 1;
    else if (values.has(word.value) && words[index + 1]?.dynamic === false)
      index += 2;
    else break;
  }
  const script = words.findIndex(
    (word) => basename(word.value) === "new-space.ts",
  );
  return script < 0 ? undefined : newSpaceForm(words, script);
}

function newSpaceCreation(words: ShellWord[]): string | undefined {
  const { words: unwrapped, splitCommand, splitArgs = [] } = unwrap(words);
  if (splitCommand) {
    if (splitCommand.dynamic) return undefined;
    // env passes its trailing words to the last command of the split string.
    const commands = tokenize(splitCommand.value);
    const last = commands.pop() ?? [];
    for (const command of [...commands, [...last, ...splitArgs]]) {
      const form = newSpaceCreation(command);
      if (form) return form;
    }
    return undefined;
  }
  const first = unwrapped[0];
  if (!first) return undefined;
  const executable = basename(first.value);
  if (
    executable === "node" ||
    executable === "tsx" ||
    (first.dynamic && concealing(executable))
  )
    return newSpaceForm(unwrapped, runnerScriptPosition(unwrapped));
  if (executable === "new-space.ts") return newSpaceForm(unwrapped, 0);
  if (SHELLS.has(executable)) {
    const flag = unwrapped.findIndex((word) => isShellCommandFlag(word.value));
    const nested = flag >= 0 ? unwrapped[flag + 1] : undefined;
    return nested && !nested.dynamic ? walk(nested.value) : undefined;
  }
  if (executable === "npx") return execRunnerCreation(unwrapped.slice(1));
  const options = packageManagerOptions.get(executable);
  if (!options) return undefined;
  const found = packageSubcommand(unwrapped, options);
  if ("error" in found) return undefined;
  const subcommand = unwrapped[found.index]?.value;
  const runs =
    executable === "pnpm"
      ? ["exec", "dlx"].includes(subcommand)
      : subcommand === "exec";
  if (runs) return execRunnerCreation(unwrapped.slice(found.index + 1));
  if (executable === "pnpm" && (subcommand === "node" || subcommand === "tsx"))
    return newSpaceCreation(unwrapped.slice(found.index));
  return undefined;
}

function walk(payload: string): string | undefined {
  for (const words of tokenize(payload)) {
    const form = newSpaceCreation(words);
    if (form) return form;
  }
  return undefined;
}

// Agents may list or ask for help, but only a person's `/new-space` creates a worktree and space.
export function findNewSpaceCreation(command: string): string | undefined {
  return walk(command);
}
