import type { ShellWord } from "../shell-command.ts";

export type PackageManagerOptions = { values: Set<string>; flags: Set<string> };

// Leading global options each manager accepts before its subcommand; any other option fails closed.
export const packageManagerOptions = new Map([
  [
    "npm",
    {
      values: new Set([
        "--prefix",
        "-C",
        "--workspace",
        "-w",
        "--registry",
        "--userconfig",
        "--globalconfig",
        "--cache",
        "--loglevel",
        "--location",
      ]),
      flags: new Set([
        "--help",
        "-h",
        "--version",
        "-v",
        "--global",
        "-g",
        "--silent",
        "-s",
        "--quiet",
        "-q",
        "--verbose",
        "-d",
        "--json",
        "--workspaces",
        "-ws",
        "--include-workspace-root",
        "--yes",
        "-y",
        "--offline",
        "--prefer-offline",
        "--ignore-scripts",
        "--foreground-scripts",
      ]),
    },
  ],
  [
    "pnpm",
    {
      values: new Set([
        "--dir",
        "-C",
        "--filter",
        "-F",
        "--filter-prod",
        "--reporter",
        "--loglevel",
        "--workspace-concurrency",
      ]),
      flags: new Set([
        "--help",
        "-h",
        "--version",
        "-v",
        "--recursive",
        "-r",
        "--workspace-root",
        "-w",
        "--global",
        "-g",
        "--silent",
        "-s",
        "--stream",
        "--parallel",
        "--aggregate-output",
        "--if-present",
        "--offline",
        "--prefer-offline",
        "--color",
        "--no-color",
      ]),
    },
  ],
  [
    "vp",
    {
      values: new Set(["-C"]),
      flags: new Set(["--help", "-h", "--version", "-V"]),
    },
  ],
]);

// The index of a package manager's subcommand after its leading global options, or why it cannot be found.
export function packageSubcommand(
  words: ShellWord[],
  options: PackageManagerOptions,
): { index: number } | { error: string } {
  let index = 1;
  while (index < words.length) {
    const word = words[index];
    if (word.dynamic) return { error: word.value || "<dynamic subcommand>" };
    if (!word.value.startsWith("-")) break;
    const equals = /^(--[^=]+)=/u.exec(word.value);
    if (equals ? options.values.has(equals[1]) : options.flags.has(word.value))
      index += 1;
    else if (options.values.has(word.value)) {
      // A missing or dynamic separate value could word-split into the subcommand, so it fails closed.
      const value = words[index + 1];
      if (!value) return { error: `<missing value for ${word.value}>` };
      if (value.dynamic)
        return { error: value.value || "<dynamic subcommand>" };
      index += 2;
    } else return { error: `<unclassified option ${word.value}>` };
  }
  return { index };
}
