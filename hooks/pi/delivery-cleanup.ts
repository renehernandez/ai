import { realpath } from "node:fs/promises";
import { basename, dirname } from "node:path";
import {
  git,
  isOid,
  liveTerminals,
  requireThat,
  type Run,
  terminal,
  within,
  withWorktreeLock,
} from "./delivery-session.ts";

type Cleanup = {
  cwd: string;
  branch: string;
  head: string;
  space: string;
  tabs: string[];
  authorization: string;
};
type Context = {
  run: Run;
  cwd: string;
  state: string;
  caller: string;
  line: (text: string) => void;
};

export async function cleanup(context: Context, input: Cleanup) {
  const { run, line, state } = context;
  requireThat(
    isOid(input.head) &&
      /^sp[\w-]+$/u.test(input.space) &&
      input.tabs.length &&
      new Set(input.tabs).size === input.tabs.length &&
      input.tabs.every((tab) => /^tb[\w-]+$/u.test(tab)) &&
      input.authorization.trim(),
    "Cleanup needs the user's explicit permission and exact head, branch, space and tab targets",
  );
  const cwd = await realpath(input.cwd);
  const branch = input.branch;
  requireThat(
    !within(cwd, context.cwd) &&
      !branch.startsWith("-") &&
      branch !== "main" &&
      branch !== "master",
    "Run cleanup outside the linked worktree; never remove a default branch",
  );
  const [gitDir, commonDir] = (
    await git(
      run,
      cwd,
      "rev-parse",
      "--path-format=absolute",
      "--git-dir",
      "--git-common-dir",
    )
  ).split("\n");
  requireThat(
    gitDir &&
      commonDir &&
      gitDir !== commonDir &&
      basename(commonDir) === ".git" &&
      (await realpath(await git(run, cwd, "rev-parse", "--show-toplevel"))) ===
        cwd,
    "Cleanup only removes an exact linked worktree, not a primary checkout",
  );
  const main = dirname(commonDir);
  const verifyWorktree = async () => {
    requireThat(
      (await git(run, cwd, "symbolic-ref", "--short", "HEAD")) === branch &&
        (await git(run, cwd, "rev-parse", "HEAD")) === input.head,
      "Worktree branch or head changed; cleanup refused",
    );
    requireThat(
      !(await git(
        run,
        cwd,
        "status",
        "--porcelain=v1",
        "--untracked-files=all",
      )),
      "Worktree is dirty; cleanup refused",
    );
  };
  return withWorktreeLock(cwd, state, async () => {
    await verifyWorktree();
    if (context.caller) {
      const caller = await terminal(run, context.caller);
      requireThat(
        caller.labels["herdr.space"] !== input.space &&
          !within(cwd, await realpath(caller.cwd)),
        "Cleanup cannot close the caller's space or worktree",
      );
    }
    const listing = JSON.parse(await run("herdr-app", ["ls"]));
    requireThat(
      Array.isArray(listing?.spaces),
      "Cannot verify the Herdr space roster",
    );
    const space = listing.spaces.find(
      ({ id }: { id: string }) => id === input.space,
    );
    requireThat(
      space?.machine === null &&
        (await realpath(space.folder)) === cwd &&
        Array.isArray(space.tabs),
      "Space does not belong to the exact local worktree",
    );
    const allowed = new Set<string>();
    const tabs: {
      id: string;
      terminals: { terminal: string; sub_agents: string[] }[];
    }[] = space.tabs;
    requireThat(
      tabs.length === input.tabs.length &&
        tabs.every(
          ({ id, terminals }) =>
            input.tabs.includes(id) &&
            Array.isArray(terminals) &&
            terminals.length > 0,
        ),
      "Space contains missing or unrelated tabs; cleanup refused",
    );
    for (const tab of tabs)
      for (const pane of tab.terminals) {
        requireThat(
          Array.isArray(pane.sub_agents),
          `Cannot verify child terminals in tab ${tab.id}`,
        );
        for (const address of [pane.terminal, ...pane.sub_agents]) {
          const row = await terminal(run, address);
          requireThat(
            within(cwd, await realpath(row.cwd)),
            `Terminal ${address} is unrelated to ${cwd}`,
          );
          requireThat(
            row.state === "finished" ||
              (row.reported &&
                ["idle", "done"].includes(row.status?.state ?? "")) ||
              (!row.reported &&
                /(?:^|\/)(?:zsh|bash|fish|sh)$/u.test(
                  row.foreground?.argv?.[0] ?? "",
                )),
            `Terminal ${address} is active or not observably idle; cleanup refused`,
          );
          allowed.add(address);
        }
      }
    for (const row of await liveTerminals(run, cwd))
      requireThat(
        allowed.has(row.address),
        `Unrelated terminal ${row.address} is in the worktree; cleanup refused`,
      );
    const targets = [input.space, cwd, branch];
    const removed: string[] = [];
    try {
      const stdout = await run("herdr-app", [
        "do",
        "space.close",
        JSON.stringify({ id: input.space, confirmed: true }),
      ]);
      const response = JSON.parse(stdout);
      requireThat(
        !response.error,
        `Herdr did not close ${input.space}: ${response.error}`,
      );
      const after = JSON.parse(await run("herdr-app", ["ls"]));
      requireThat(
        Array.isArray(after?.spaces) &&
          !after.spaces.some(({ id }: { id: string }) => id === input.space),
        `Closure of ${input.space} is unverified`,
      );
      removed.push(input.space);
      line(`Closed ${input.space}`);
      requireThat(
        !(await liveTerminals(run, cwd)).length,
        "A terminal still occupies the worktree",
      );
      await verifyWorktree();
      await git(run, main, "worktree", "remove", "--", cwd);
      removed.push(cwd);
      line(`Removed worktree ${cwd}`);
      requireThat(
        (await git(
          run,
          main,
          "rev-parse",
          "--verify",
          `refs/heads/${branch}`,
        )) === input.head,
        "Branch moved; refusing deletion",
      );
      await git(run, main, "branch", "-d", "--", branch);
      removed.push(branch);
      line(`Deleted local branch ${branch}`);
      return { removed, remaining: [] };
    } catch (error) {
      throw new Error(
        `Cleanup stopped: ${String(error)}. Confirmed removed: ${removed.join(", ") || "none"}; remaining or unverified: ${targets.filter((target) => !removed.includes(target)).join(", ")}. Nothing was forced`,
        { cause: error },
      );
    }
  });
}
