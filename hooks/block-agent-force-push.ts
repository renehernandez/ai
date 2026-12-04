import {
  basename,
  isShellCommandFlag,
  SHELLS,
  type ShellWord,
  tokenize,
  unwrap,
} from "./shell-command.ts";

type BlockMatch = {
  argument: string;
  detail: string;
};

function forcePushMatch(words: ShellWord[]): BlockMatch | undefined {
  const { words: unwrapped, splitCommand } = unwrap(words);
  if (splitCommand?.dynamic) {
    return {
      argument: splitCommand.value || "<dynamic split command>",
      detail:
        "A dynamic env split-string command could conceal a force-push operation.",
    };
  }
  if (splitCommand) return findForcePush(splitCommand.value);
  if (unwrapped.length === 0) return undefined;

  const executable = basename(unwrapped[0].value);
  if (SHELLS.has(executable)) {
    const commandIndex = unwrapped.findIndex((word) =>
      isShellCommandFlag(word.value),
    );
    const nested = commandIndex >= 0 ? unwrapped[commandIndex + 1] : undefined;
    if (nested) return findForcePush(nested.value);
    return undefined;
  }
  const stackIndex =
    executable === "glab"
      ? unwrapped.findIndex(
          (word, index) => index > 0 && word.value === "stack",
        )
      : -1;
  if (
    stackIndex >= 0 &&
    (unwrapped[stackIndex + 1]?.value === "sync" ||
      unwrapped[stackIndex + 1]?.dynamic)
  ) {
    return {
      argument: unwrapped[stackIndex + 1].value || "<dynamic stack action>",
      detail:
        "glab stack sync can force-push amended branches and rebase descendants.",
    };
  }
  if (executable !== "git") return undefined;

  const pushIndex = unwrapped.findIndex(
    (word, index) => index > 0 && word.value === "push",
  );
  if (pushIndex < 0) return undefined;

  for (const word of unwrapped.slice(pushIndex + 1)) {
    if (word.dynamic) {
      return {
        argument: word.value || "<dynamic argument>",
        detail:
          "A dynamic git-push argument could conceal a force option or force refspec.",
      };
    }
    if (
      word.value === "--force" ||
      word.value.startsWith("--force=") ||
      word.value === "--force-with-lease" ||
      word.value.startsWith("--force-with-lease=") ||
      word.value === "--mirror" ||
      /^-[^-]*f/u.test(word.value)
    ) {
      return {
        argument: word.value,
        detail: "Force options rewrite the published branch history.",
      };
    }
    if (word.value.startsWith("+") && word.value.length > 1) {
      return {
        argument: word.value,
        detail: "A leading-plus push refspec forces the remote ref update.",
      };
    }
  }
  return undefined;
}

export function findForcePush(command: string): BlockMatch | undefined {
  for (const words of tokenize(command)) {
    const match = forcePushMatch(words);
    if (match) return match;
  }
  return undefined;
}
