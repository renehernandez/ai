import { execFileSync } from "node:child_process";

// Provider choice belongs to the publication skill. This read-only helper validates the actual push destination.
export function pushDestination(
  cwd: string,
  remote: string,
  selected?: string,
): string {
  if (!remote || remote.startsWith("-"))
    throw new Error("Name the configured push remote");
  const env = { ...process.env };
  for (const name of [
    "GIT_DIR",
    "GIT_COMMON_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
  ])
    delete env[name];
  const urls = [
    ...new Set(
      execFileSync(
        "git",
        ["-C", cwd, "remote", "get-url", "--push", "--all", remote],
        { encoding: "utf8", timeout: 10_000, env },
      )
        .trim()
        .split("\n")
        .filter(Boolean),
    ),
  ];
  if (selected && urls.includes(selected)) return selected;
  if (selected)
    throw new Error(
      "Selected URL does not match a configured push URL; no push performed",
    );
  if (urls.length !== 1)
    throw new Error(
      `Remote ${remote} has ${urls.length} push URLs. Select one exact URL from the authorized provider or stop; no push performed`,
    );
  return urls[0];
}

if (import.meta.main) {
  try {
    const [remote, selected, extra] = process.argv.slice(2);
    if (!remote || extra)
      throw new Error("Usage: push-destination.ts <remote> [selected-url]");
    console.log(pushDestination(process.cwd(), remote, selected));
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
